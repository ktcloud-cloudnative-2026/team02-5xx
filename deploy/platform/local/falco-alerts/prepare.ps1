# Offline build only. Until #657 merges, pass its reviewed commit, not an unrelated worktree.
[CmdletBinding()]
param([string]$RulesRef = 'HEAD')
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../../..')).Path
$revision = git -C $root rev-parse --verify --end-of-options "$RulesRef^{commit}"
if ($LASTEXITCODE -ne 0) { throw 'Missing rules commit. Fetch the reviewed #657 revision.' }
$out = Join-Path ([IO.Path]::GetTempPath()) ('po659-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $out | Out-Null
$archive = Join-Path $out 'sensor.tar'
git -C $root -c core.autocrlf=false -c core.eol=lf archive --format=tar "--output=$archive" $revision deploy/platform/base/falco deploy/platform/local/falco
if ($LASTEXITCODE -ne 0) { throw 'Sensor export failed.' }
tar -xf $archive -C $out
if ($LASTEXITCODE -ne 0) { throw 'Sensor extraction failed.' }
$rules = Join-Path $out 'deploy/platform/base/falco/rules/peakorder-rules.yaml'
if (!(Test-Path $rules) -or @(Select-String -Path $rules -Pattern '^- rule: ').Count -ne 18) {
    throw 'Expected all 18 #657 rules. Do not apply a Stable-only build.'
}
$local = Join-Path $out 'deploy/platform/local'
$overlay = New-Item -ItemType Directory -Path (Join-Path $local 'falco-alerts')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'kustomization.yaml') -Destination $overlay.FullName
function Export-LocalManifest([string]$Source, [string]$File) {
    $path = Join-Path $out $File
    kubectl kustomize $Source -o $path
    if ($LASTEXITCODE -ne 0) { throw "Kustomize failed: $File" }
    return [IO.File]::ReadAllText($path)
}
$null = Export-LocalManifest (Join-Path $PSScriptRoot '../falco-sidekick') 'sidekick.yaml'
$before = Export-LocalManifest (Join-Path $local 'falco') 'rollback.yaml'
$after = Export-LocalManifest $overlay.FullName 'alerts.yaml'
foreach ($render in @($before, $after)) {
    if (!$render.Contains('name: falco-rules') -or !$render.Contains('/etc/falco/rules.d/peakorder-rules.yaml') -or
        [regex]::Matches($render, '(?m)^ +\- rule: ').Count -ne 18) {
        throw 'Rendered custom rule count or mount is incorrect.'
    }
}
if (!$after.Contains('http_output.enabled=true') -or $before.Contains('http_output.enabled=true')) {
    throw 'Unexpected HTTP output state.'
}
Write-Host "Sensor revision: $revision. Verify rollback.yaml against installed rules before applying."
Write-Output $out
