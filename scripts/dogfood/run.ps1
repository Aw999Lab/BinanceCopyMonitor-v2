param(
    [string]$Tag = "",
    [string]$Exe = "",
    [int]$Port = 9333,
    [int]$SmokeSeconds = 30,
    [switch]$SkipInstall,
    [switch]$SkipFileIssues,
    [switch]$ForceRestart,
    [switch]$SkipIfUserRunning,
    [switch]$StopAfterRun
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$RunsRoot = Join-Path $RepoRoot "dogfood-runs"
New-Item -ItemType Directory -Force -Path $RunsRoot | Out-Null

. (Join-Path $PSScriptRoot "lib\concurrency.ps1")
$activePeer = Get-ConcurrentDogfoodProcess
if ($activePeer.Count -gt 0) {
    Write-Host ("BLOCKED: Concurrent dogfood/smoke process detected (PID={0}). Skipping overlapping run." -f (($activePeer | ForEach-Object { $_.ProcessId }) -join ",")) -ForegroundColor Yellow
    exit 2
}

$lockFile = Join-Path $RunsRoot ".dogfood.lock"
if (Test-Path -LiteralPath $lockFile) {
    $lockPidRaw = (Get-Content -LiteralPath $lockFile -Raw -ErrorAction SilentlyContinue)
    if ($lockPidRaw -match '^\s*(\d+)\s*$') {
        $lockPid = [int]$matches[1]
        if ($lockPid -ne $PID) {
            $lockProc = Get-Process -Id $lockPid -ErrorAction SilentlyContinue
            if ($lockProc -and ($lockProc.ProcessName -match 'pwsh|powershell')) {
                Write-Host "BLOCKED: Active dogfood lock held by PID=$lockPid. Skipping overlapping run." -ForegroundColor Yellow
                exit 2
            }
        }
    }
}

Set-Content -LiteralPath $lockFile -Value "$PID" -Encoding ASCII
$startedFresh = $false
try {
if ($SkipIfUserRunning -and -not $ForceRestart) {
    $userProc = Get-Process -Name "binance-copy-monitor" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($userProc) {
        Write-Host "SKIPPED: User client is running (PID=$($userProc.Id)); leaving it untouched." -ForegroundColor Yellow
        exit 0
    }
}

$pwshPath = Resolve-SystemPwsh
$nodePath = Resolve-SystemNode
$startedFresh = -not (Get-Process -Name "binance-copy-monitor" -ErrorAction SilentlyContinue)

$RunId = Get-Date -Format "yyyyMMdd-HHmmss"
$RunDir = Join-Path $RunsRoot $RunId
New-Item -ItemType Directory -Force -Path $RunDir | Out-Null

$targetTag = if ($Tag) { $Tag } else { "unknown" }
$exePath = $Exe

if (-not $SkipInstall -and [string]::IsNullOrWhiteSpace($exePath)) {
    Write-Host "==> [1/4] Checking latest GitHub Release installation..." -ForegroundColor Cyan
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
} elseif ([string]::IsNullOrWhiteSpace($exePath)) {
    $stateFile = Join-Path $RunsRoot "installed.json"
    if (Test-Path $stateFile) {
        $st = Get-Content $stateFile -Raw | ConvertFrom-Json
        if (-not $Tag -and $st.tag) { $targetTag = [string]$st.tag }
        if ($st.exe_path -and (Test-Path $st.exe_path)) { $exePath = [string]$st.exe_path }
    }
    if ([string]::IsNullOrWhiteSpace($exePath)) {
        $fallback = Join-Path $env:LOCALAPPDATA "Binance\binance-copy-monitor.exe"
        if (Test-Path $fallback) { $exePath = $fallback }
    }
}

if ([string]::IsNullOrWhiteSpace($exePath) -or -not (Test-Path $exePath)) {
    throw "Target executable not found: '$exePath'"
}

Write-Host "==> [2/4] Running launch smoke against $exePath ($targetTag)..." -ForegroundColor Cyan
$smokeScript = Join-Path $PSScriptRoot "launch-smoke.ps1"
$smokeArgs = @(
    "-NoProfile", "-File", "`"$smokeScript`"",
    "-Exe", "`"$exePath`"",
    "-Seconds", $SmokeSeconds,
    "-Port", $Port
)
if ($ForceRestart) {
    $smokeArgs += "-ForceRestart"
}
if ($SkipIfUserRunning) {
    $smokeArgs += "-SkipIfUserRunning"
}

$smokeOut = Join-Path $RunDir "smoke.stdout.log"
$smokeErr = Join-Path $RunDir "smoke.stderr.log"
$sp = Start-Process -FilePath $pwshPath -ArgumentList $smokeArgs `
    -RedirectStandardOutput $smokeOut -RedirectStandardError $smokeErr -NoNewWindow -PassThru
$sp.WaitForExit()
$smokeExit = $sp.ExitCode
$smokeOutText = if (Test-Path $smokeOut) { Get-Content $smokeOut -Raw -ErrorAction SilentlyContinue } else { "" }
$smokeErrText = if (Test-Path $smokeErr) { Get-Content $smokeErr -Raw -ErrorAction SilentlyContinue } else { "" }
$smokeOutput = ($smokeOutText + "`n" + $smokeErrText).Trim()

$reportPath = Join-Path $RunDir "report.json"
$summaryPath = Join-Path $RunDir "summary.md"

if ($smokeExit -eq 2) {
    Write-Host "BLOCKED: Launch smoke reported concurrent interference; skipping scenario run." -ForegroundColor Yellow
    Remove-Item -LiteralPath $RunDir -Recurse -Force -ErrorAction SilentlyContinue
    exit 2
}

if ($smokeExit -ne 0) {
    Write-Warning "Launch smoke failed for $targetTag!"
    $failReport = [ordered]@{
        runId = $RunId
        version = $targetTag
        exePath = $exePath
        startedAt = (Get-Date).ToUniversalTime().ToString("o")
        finishedAt = (Get-Date).ToUniversalTime().ToString("o")
        status = "failed"
        launchFailure = $smokeOutput.Trim()
        consoleErrors = @()
        pageErrors = @()
        scenarios = @()
    }
    $failReport | ConvertTo-Json -Depth 6 | Set-Content -Path $reportPath -Encoding UTF8
    @(
        "# Dogfood Run ``$RunId``",
        "",
        "- **Version**: ``$targetTag``",
        "- **Status**: **FAILED (Launch Smoke)**",
        "- **Exe**: ``$exePath``",
        "",
        "``````text",
        $smokeOutput.Trim(),
        "``````"
    ) -join "`n" | Set-Content -Path $summaryPath -Encoding UTF8

    if (-not $SkipFileIssues) {
        Write-Host "==> [4/4] Filing/updating GitHub Issue for launch failure..." -ForegroundColor Yellow
        & $nodePath (Join-Path $PSScriptRoot "file-issues.mjs") --report $reportPath
    }
    exit 1
}

Write-Host "==> [3/4] Running full UI scenarios over CDP (port $Port)..." -ForegroundColor Cyan
Push-Location $RepoRoot
try {
    & $nodePath (Join-Path $PSScriptRoot "run-scenarios.mjs") --port $Port --out $RunDir --version $targetTag
    $scExit = $LASTEXITCODE
} finally {
    Pop-Location
}

$aliveProc = Get-Process -Name "binance-copy-monitor" -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $aliveProc -and (Test-Path $reportPath)) {
    Write-Warning "App process binance-copy-monitor is no longer running after scenarios!"
    $repObj = Get-Content $reportPath -Raw | ConvertFrom-Json
    $repObj.status = "failed"
    $aliveEntry = [PSCustomObject]@{
        name = "app-alive-after-scenarios"
        file = "runtime"
        status = "failed"
        durationMs = 0
        error = "App process exited during/after scenarios"
        screenshot = $null
        consoleErrors = @()
    }
    $repObj.scenarios = @($repObj.scenarios) + @($aliveEntry)
    $repObj | ConvertTo-Json -Depth 10 | Set-Content -Path $reportPath -Encoding UTF8
    if (Test-Path $summaryPath) {
        Add-Content -Path $summaryPath -Value "| app-alive-after-scenarios | failed | 0ms | **App process exited during/after scenarios** |" -Encoding UTF8
    }
    $scExit = 1
}

if (-not $SkipFileIssues -and (Test-Path $reportPath)) {
    $rep = Get-Content $reportPath -Raw | ConvertFrom-Json
    if ($rep.status -ne "passed") {
        Write-Host "==> [4/4] Filing/updating GitHub Issues for failed scenarios..." -ForegroundColor Yellow
        & $nodePath (Join-Path $PSScriptRoot "file-issues.mjs") --report $reportPath
    } else {
        Write-Host "==> [4/4] All scenarios passed; no issues to file." -ForegroundColor Green
    }
}

Write-Host "==> Dogfood report: $summaryPath" -ForegroundColor Cyan
if ($scExit -ne 0) { exit $scExit }
exit 0
} finally {
    if ($StopAfterRun -and $startedFresh) {
        Get-Process -Name "binance-copy-monitor" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
        Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -match ("dogfood-runs[\\/]webview2-{0}" -f $Port) } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    }
    if (Test-Path -LiteralPath $lockFile) {
        $owner = (Get-Content -LiteralPath $lockFile -Raw -ErrorAction SilentlyContinue)
        if ($owner -and $owner.Trim() -eq "$PID") {
            Remove-Item -LiteralPath $lockFile -Force -ErrorAction SilentlyContinue
        }
    }
}
