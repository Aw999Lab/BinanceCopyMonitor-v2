param(
    [Parameter(Mandatory = $true)]
    [string]$Exe,
    [int]$Seconds = 15
)

$ErrorActionPreference = "Stop"

& (Join-Path $PSScriptRoot "dogfood\launch-smoke.ps1") -Exe $Exe -Seconds $Seconds -CdpBestEffort -StopAfterSmoke
exit $LASTEXITCODE
