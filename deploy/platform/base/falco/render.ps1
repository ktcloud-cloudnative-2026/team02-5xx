# Rebuild the pinned upstream Helm output. No cluster access.
# -Check compares with chart.yaml without changing it.
[CmdletBinding()]
param([switch]$Check)

$ErrorActionPreference = 'Stop'
$chartVersion = '9.2.2'
$chartSha256 = 'b8a1aa984c3d513ab1639be760e6a07a9eb203d4da77a45a1512d382b6d3687d'
$helmVersion = (& helm version --short | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $helmVersion -notmatch '^v4\.3\.1(?:\+|$)') {
    throw 'Use Helm v4.3.1 to reproduce the pinned output.'
}

$renderDirectory = Join-Path ([System.IO.Path]::GetTempPath()) ('falco-render-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $renderDirectory | Out-Null
# Keep temporary inputs for inspection; they are outside the repository.
& helm pull falco --repo https://falcosecurity.github.io/charts --version $chartVersion --destination $renderDirectory
if ($LASTEXITCODE -ne 0) { throw 'Chart download failed.' }
$archive = Join-Path $renderDirectory "falco-$chartVersion.tgz"
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $chartSha256) {
    throw 'Chart archive SHA256 mismatch. Do not regenerate chart.yaml.'
}

$rulesFile = (Join-Path $PSScriptRoot 'rules/peakorder-rules.yaml').Replace('\', '/')
if (-not (Test-Path -LiteralPath $rulesFile)) { throw 'PeakOrder rules source is missing.' }
$rendered = & helm template falco $archive --namespace falco --kube-version 1.37.0 -f (Join-Path $PSScriptRoot 'values.yaml') --set-file "customRules.peakorder-rules\.yaml=$rulesFile"
if ($LASTEXITCODE -ne 0) { throw 'Helm rendering failed.' }
$rendered = @($rendered | ForEach-Object { $_.TrimEnd() })
$header = @(
    '# Generated upstream Helm output; do not edit by hand. See render.ps1 and deploy/local/README.md.'
    '# Repository: https://falcosecurity.github.io/charts'
    '# Source: https://github.com/falcosecurity/charts/tree/falco-9.2.2/charts/falco'
    '# Chart: falco 9.2.2; appVersion: 0.45.2'
    "# Chart archive SHA256: $chartSha256"
    '# Renderer: Helm v4.3.1; releaseName: falco; namespace: falco; kubeVersion: 1.37.0'
    '# Values: values.yaml; rules/peakorder-rules.yaml via --set-file customRules.peakorder-rules\.yaml'
    '# No extra values files, API versions, or other --set overrides.'
    '# Common labels and access restrictions are applied by kustomization.yaml.'
    '# Normalization: UTF-8 without BOM, LF newlines, trailing whitespace removed.'
)
$candidate = (($header + $rendered) -join "`n").TrimEnd() + "`n"
$output = Join-Path $PSScriptRoot 'chart.yaml'
if ($Check) {
    if (-not (Test-Path -LiteralPath $output)) { throw 'chart.yaml is missing.' }
    $existing = [System.IO.File]::ReadAllText($output).Replace("`r`n", "`n")
    if ($existing -cne $candidate) {
        throw 'chart.yaml differs from the pinned chart + values.yaml + rules source. Regenerate and review the diff.'
    }
    Write-Output 'PASS: chart.yaml matches the pinned chart archive, values.yaml, and rules source.'
} else {
    [System.IO.File]::WriteAllText($output, $candidate, (New-Object System.Text.UTF8Encoding($false)))
    Write-Output 'Generated chart.yaml. Review the source diff and the final Kustomize output.'
}
