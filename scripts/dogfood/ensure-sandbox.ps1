param(
    [string]$Tag = "",
    [string]$Exe = "",
    [int]$Port = 9333,
    [int]$Seconds = 10
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$RunsRoot = Join-Path $RepoRoot "dogfood-runs"
$TmpDir = Join-Path $RunsRoot "tmp"
New-Item -ItemType Directory -Force -Path $RunsRoot, $TmpDir | Out-Null

. (Join-Path $PSScriptRoot "lib\concurrency.ps1")
$pwshPath = Resolve-SystemPwsh
$nodePath = Resolve-SystemNode
if (-not (Ensure-DogfoodNodeDeps -RepoRoot $RepoRoot -NodePath $nodePath)) {
    Write-Host "BLOCKED: Dogfood harness dependency 'playwright-core' is missing and could not be restored." -ForegroundColor Yellow
    exit 2
}

$targetTag = if ($Tag) { $Tag } else { "local" }
$exePath = $Exe

if ([string]::IsNullOrWhiteSpace($exePath)) {
    $installArgs = @("-NoProfile", "-File", (Join-Path $PSScriptRoot "install-latest.ps1"), "-Json")
    if ($Tag) {
        $installArgs += @("-Tag", $Tag)
    }
    $installOut = & $pwshPath @installArgs
    if ($LASTEXITCODE -ne 0) {
        throw "install-latest.ps1 failed: $installOut"
    }
    $installInfo = ($installOut | Select-Object -Last 1) | ConvertFrom-Json
    $targetTag = [string]$installInfo.tag
    $exePath = [string]$installInfo.exe_path
}

$smokeScript = Join-Path $PSScriptRoot "launch-smoke.ps1"
$smokeArgs = @(
    "-NoProfile", "-File", "`"$smokeScript`"",
    "-Exe", "`"$exePath`"",
    "-Seconds", $Seconds,
    "-Port", $Port,
    "-Sandbox"
)
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$smokeOut = Join-Path $TmpDir "ensure-$stamp.stdout.log"
$smokeErr = Join-Path $TmpDir "ensure-$stamp.stderr.log"

$sp = Start-Process -FilePath $pwshPath -ArgumentList $smokeArgs `
    -RedirectStandardOutput $smokeOut -RedirectStandardError $smokeErr -NoNewWindow -PassThru
$sp.WaitForExit()
if ($sp.ExitCode -eq 2) {
    $outText = if (Test-Path $smokeOut) { Get-Content $smokeOut -Raw -ErrorAction SilentlyContinue } else { "" }
    if ($outText) { Write-Host $outText.Trim() -ForegroundColor Yellow }
    exit 2
}
if ($sp.ExitCode -ne 0) {
    $errText = if (Test-Path $smokeErr) { Get-Content $smokeErr -Raw -ErrorAction SilentlyContinue } else { "" }
    $outText = if (Test-Path $smokeOut) { Get-Content $smokeOut -Raw -ErrorAction SilentlyContinue } else { "" }
    throw "launch-smoke failed (exit=$($sp.ExitCode)): $outText`n$errText"
}

& $nodePath (Join-Path $PSScriptRoot "lib\check-cdp.mjs") --port $Port --timeout 10000 --require-sandbox | Out-Null
$cdpCode = $LASTEXITCODE
if ($cdpCode -eq 3) {
    [ordered]@{
        status = "sandbox-unsupported"
        port = $Port
        tag = $targetTag
        sandbox = $false
    } | ConvertTo-Json -Compress
    exit 0
}
if ($cdpCode -ne 0) {
    throw "check-cdp.mjs failed with exit code $cdpCode"
}

$sandboxProc = Get-SandboxProcess -RepoRoot $RepoRoot
$sandboxPid = if ($sandboxProc) { [int]$sandboxProc.Id } else { 0 }

[ordered]@{
    port = $Port
    pid = $sandboxPid
    tag = $targetTag
    sandbox = $true
} | ConvertTo-Json -Compress
exit 0
