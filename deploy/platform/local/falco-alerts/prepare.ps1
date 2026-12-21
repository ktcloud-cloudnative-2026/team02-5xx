# Offline build only. An uncommitted sensor requires explicit source selection.
[CmdletBinding(DefaultParameterSetName='Revision')]
param(
    [Parameter(ParameterSetName='Revision')][string]$RulesRef = 'HEAD',
    [Parameter(ParameterSetName='WorkingTree', Mandatory)][switch]$WorkingTree
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../../..')).Path
if (!$WorkingTree -and !$PSBoundParameters.ContainsKey('RulesRef')) {
    git -C $root diff --quiet HEAD -- deploy/platform/base/falco deploy/platform/local/falco
    if ($LASTEXITCODE -ne 0) { throw 'Sensor differs from HEAD or comparison failed. Specify -WorkingTree or -RulesRef explicitly.' }
}
$revision = git -C $root rev-parse --verify --end-of-options "$RulesRef^{commit}"
if ($LASTEXITCODE -ne 0) { throw 'Missing sensor commit. Check RulesRef.' }
$out = Join-Path ([IO.Path]::GetTempPath()) ('po659-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $out | Out-Null
if ($WorkingTree) {
    # Keep the overlay and its relative paths isolated even for an uncommitted candidate.
    foreach ($path in 'deploy/platform/base', 'deploy/platform/local') {
        $dest = New-Item -ItemType Directory -Path (Join-Path $out $path)
        Copy-Item -LiteralPath (Join-Path $root "$path/falco") -Destination $dest.FullName -Recurse
    }
    $revision = "working tree based on $revision"
} else {
    $archive = Join-Path $out 'sensor.tar'
    git -C $root -c core.autocrlf=false -c core.eol=lf archive --format=tar "--output=$archive" $revision deploy/platform/base/falco deploy/platform/local/falco
    if ($LASTEXITCODE -ne 0) { throw 'Sensor export failed.' }
    # GNU tar interprets C: in an archive argument as a remote host.
    # A relative archive name also works with Windows bsdtar.
    Push-Location -LiteralPath $out
    try {
        tar -xf sensor.tar
        if ($LASTEXITCODE -ne 0) { throw "Sensor extraction failed (tar exit $LASTEXITCODE)." }
    } finally {
        Pop-Location
    }
}

# Compare each rendered ConfigMap literal with its source. Override entries are not new rules.
$rulesDir = Join-Path $out 'deploy/platform/base/falco/rules'
function Assert-RuleFile([string]$Render, [string]$Name, [int]$Count) {
    $source = [IO.File]::ReadAllText((Join-Path $rulesDir $Name)).Replace("`r`n", "`n").TrimEnd()
    if ([regex]::Matches($source, '(?m)^- rule: ').Count -ne $Count) {
        throw "Unexpected rule count in $Name"
    }
    $literal = "  ${Name}: |-`n" + ($source -replace '(?m)^(?=.)', '    ') + "`n"
    if (!$Render.Contains($literal)) { throw "Stale or missing $Name. Verify render.ps1 -Check." }
}
if (!(Test-Path -LiteralPath (Join-Path $rulesDir 'stable-output-overrides.yaml'))) {
    throw 'This revision predates #686. Use -WorkingTree for uncommitted changes or export the previous sensor separately.'
}
$local = Join-Path $out 'deploy/platform/local'
$overlay = New-Item -ItemType Directory -Path (Join-Path $local 'falco-alerts')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'kustomization.yaml') -Destination $overlay.FullName
function Export-LocalManifest([string]$Source, [string]$File) {
    $path = Join-Path $out $File
    kubectl kustomize $Source -o $path
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $path -PathType Leaf) -or
        (Get-Item -LiteralPath $path).Length -eq 0) { throw "Kustomize failed or empty output: $File" }
    return [IO.File]::ReadAllText($path)
}
$sidekick = Export-LocalManifest (Join-Path $PSScriptRoot '../falco-sidekick') 'sidekick.yaml'
$relay = [IO.File]::ReadAllText((Join-Path $root 'deploy/platform/base/falco-sidekick/relay.mjs')).Replace("`r`n","`n").TrimEnd()
$literal = "  relay.mjs: |`n" + ($relay -replace '(?m)^(?=.)', '    ') + "`n"
if (!$sidekick.Replace("`r`n","`n").Contains($literal) -or
    $sidekick -notmatch '(?m)name: WEBHOOK_MINIMUMPRIORITY\s+value: warning\s' -or
    $sidekick -match '(?m)^kind: Secret\s*$') { throw 'Unexpected Relay source, priority or Secret in bundle.' }
$before = Export-LocalManifest (Join-Path $local 'falco') 'rollback.yaml'
$after = Export-LocalManifest $overlay.FullName 'alerts.yaml'
$loadOrder = @'
    rules_files:
    - /etc/falco/falco_rules.yaml
    - /etc/falco/rules.d/stable-output-overrides.yaml
    - /etc/falco/rules.d/peakorder-rules.yaml
'@
# The current policy has 17 custom rules. Archived sensors may include
# the UID warning (#686) and, later, the execution warning (#690).
$custom = [IO.File]::ReadAllText((Join-Path $rulesDir 'peakorder-rules.yaml'))
$hasRootUid = $custom -cmatch '(?m)^- rule: PeakOrder Root UID State After Change\r?$'
$hasRootExec = $custom -cmatch '(?m)^- rule: PeakOrder Root Process Execution\r?$'
if (($WorkingTree -and ($hasRootUid -or $hasRootExec)) -or ($hasRootExec -and !$hasRootUid)) {
    throw 'Unexpected Root warning policy. Use -RulesRef for archived sensors.'
}
$expected = 17 + [int]$hasRootUid + [int]$hasRootExec
foreach ($render in @($before, $after)) {
    $yaml = $render.Replace("`r`n", "`n")
    Assert-RuleFile $yaml 'peakorder-rules.yaml' $expected
    Assert-RuleFile $yaml 'stable-output-overrides.yaml' 25
    if (!$yaml.Contains('name: falco-rules') -or !$yaml.Contains('mountPath: /etc/falco/rules.d') -or
        $yaml -cnotmatch '(?m)^    http_output:\n(?:      [^\n]*\n)*?      enabled: false$' -or
        $yaml -cnotmatch '(?m)^    json_output: true$' -or
        !$yaml.Contains($loadOrder.Replace("`r`n", "`n")) -or !$yaml.Contains('rule_matching: all')) {
        throw 'Unexpected rule mount, matching mode or load order.'
    }
}
$httpArgs = @'
        - -o
        - http_output.enabled=true
        - -o
        - http_output.url=http://falco-falcosidekick:2801
'@
$delta = $httpArgs.Replace("`r`n", "`n") + "`n"
$enabled = $after.Replace("`r`n", "`n")
if (!$enabled.Contains($delta) -or $before.Contains('http_output.enabled=true') -or
    ([regex]::Matches($enabled, [regex]::Escape($delta))).Count -ne 1 -or
    $enabled.Replace($delta, '') -cne $before.Replace("`r`n", "`n")) {
    throw 'Expected only the Sidekick HTTP arguments to differ.'
}
$checksums = [regex]::Matches($before,'(?m)^\s*checksum/rules: ([a-f0-9]{64})\s*$')
if ($checksums.Count -ne 1) { throw 'Missing or ambiguous rules checksum.' }
$hashes = [ordered]@{}
foreach ($file in 'rollback.yaml','alerts.yaml','sidekick.yaml') {
    $hashes[$file] = (Get-FileHash -LiteralPath (Join-Path $out $file) -Algorithm SHA256).Hash
}
$metadata = [ordered]@{
    sensor = $revision
    workingTree = [bool]$WorkingTree
    customRules = $expected
    rulesChecksum = $checksums[0].Groups[1].Value
    sidekick = 'working tree'
    sha256 = $hashes
}
$metadata | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $out 'bundle.json') -Encoding UTF8
Write-Host "Sensor revision: $revision. Verify rollback.yaml against installed rules before applying."
Write-Output $out
