param(
    [Parameter(Mandatory = $true)]
    [string]$Exe,
    [int]$Seconds = 15,
    [switch]$CheckSecondInstance
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $Exe)) {
    throw "Executable not found: $Exe"
}

$activeApp = Get-Process -Name "binance-copy-monitor" -ErrorAction SilentlyContinue
if ($activeApp) {
    Write-Host ("BLOCKED: Active binance-copy-monitor process detected (PID={0}). Wait for quiet window and retry." -f ($activeApp.Id -join ",")) -ForegroundColor Yellow
    exit 2
}

$activeWv = Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match "com\.bcm\.terminal\\EBWebView" }
if ($activeWv) {
    Write-Host ("BLOCKED: Active msedgewebview2.exe holding com.bcm.terminal\EBWebView (PID={0}). Wait for quiet window and retry." -f ($activeWv.ProcessId -join ",")) -ForegroundColor Yellow
    exit 2
}

$concurrencyLib = Join-Path $PSScriptRoot "dogfood\lib\concurrency.ps1"
if (Test-Path -LiteralPath $concurrencyLib) {
    . $concurrencyLib
}

$activeHarness = if (Get-Command Get-ConcurrentDogfoodProcess -ErrorAction SilentlyContinue) {
    Get-ConcurrentDogfoodProcess
} else {
    Get-CimInstance Win32_Process -Filter "Name='pwsh.exe' OR Name='powershell.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match "dogfood[\\/](launch-smoke|run|ensure-sandbox)\.ps1|scripts[\\/](smoke-launch|release)\.ps1" }
}
if ($activeHarness) {
    Write-Host ("BLOCKED: Active dogfood harness script detected (PID={0}). Wait for quiet window and retry." -f ($activeHarness.ProcessId -join ",")) -ForegroundColor Yellow
    exit 2
}

$resolvedExe = (Resolve-Path -LiteralPath $Exe).Path
$outLog = Join-Path $env:TEMP ("bcm_smoke_out_{0}.log" -f $PID)
$errLog = Join-Path $env:TEMP ("bcm_smoke_err_{0}.log" -f $PID)
$out2Log = Join-Path $env:TEMP ("bcm_smoke_out2_{0}.log" -f $PID)
$err2Log = Join-Path $env:TEMP ("bcm_smoke_err2_{0}.log" -f $PID)
Remove-Item $outLog, $errLog, $out2Log, $err2Log -Force -ErrorAction SilentlyContinue

$startTime = Get-Date
$proc = Start-Process -FilePath $resolvedExe -PassThru -RedirectStandardOutput $outLog -RedirectStandardError $errLog
$proc2 = $null

function Test-Interference {
    param([datetime]$Since, [int[]]$OwnedIds)
    $harness = if (Get-Command Get-ConcurrentDogfoodProcess -ErrorAction SilentlyContinue) {
        Get-ConcurrentDogfoodProcess
    } else {
        Get-CimInstance Win32_Process -Filter "Name='pwsh.exe' OR Name='powershell.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match "dogfood[\\/](launch-smoke|run|ensure-sandbox)\.ps1|scripts[\\/](smoke-launch|release)\.ps1" }
    }
    if ($harness) { return $true }

    $foreignApp = Get-Process -Name "binance-copy-monitor" -ErrorAction SilentlyContinue |
        Where-Object { ($OwnedIds -notcontains $_.Id) -and ($_.StartTime -ge $Since.AddSeconds(-1)) }
    if ($foreignApp) { return $true }
    return $false
}

function Exit-FailOrBlocked {
    param([string]$Message, [bool]$ForceBlocked = $false)
    $owned = @()
    if ($proc) { $owned += $proc.Id }
    if ($proc2) { $owned += $proc2.Id }
    if ($ForceBlocked -or (Test-Interference -Since $startTime -OwnedIds $owned)) {
        Write-Host "BLOCKED: external interference (dogfood harness / foreign instance) during run" -ForegroundColor Yellow
        exit 2
    }
    Write-Host $Message -ForegroundColor Red
    exit 1
}

try {
    Start-Sleep -Seconds $Seconds
    $proc.Refresh()
    $stderrText = if (Test-Path $errLog) { Get-Content -Raw -Path $errLog } else { "" }

    if ($proc.HasExited) {
        if ($stderrText) { Write-Host $stderrText }
        Exit-FailOrBlocked -Message ("FAIL: Process exited within {0}s (ExitCode={1})" -f $Seconds, $proc.ExitCode) -ForceBlocked:($proc.ExitCode -eq -1)
    }
    if ($stderrText -match "panicked at|there is no reactor running|fatal runtime error") {
        Write-Host $stderrText
        Exit-FailOrBlocked -Message "FAIL: Detected panic in stderr while running."
    }
    Write-Host "PASS: $resolvedExe stayed alive for ${Seconds}s without panic (PID=$($proc.Id))." -ForegroundColor Green

    if ($CheckSecondInstance) {
        $proc2 = Start-Process -FilePath $resolvedExe -PassThru -RedirectStandardOutput $out2Log -RedirectStandardError $err2Log
        $deadline = (Get-Date).AddSeconds(10)
        while (-not $proc2.HasExited -and (Get-Date) -lt $deadline) {
            Start-Sleep -Milliseconds 300
            $proc2.Refresh()
        }
        $proc.Refresh()
        $stderr2Text = if (Test-Path $err2Log) { Get-Content -Raw -Path $err2Log } else { "" }

        if (-not $proc2.HasExited) {
            Exit-FailOrBlocked -Message "FAIL: Second instance did not hand over and exit within 10s (PID=$($proc2.Id))."
        }
        if ($proc2.ExitCode -ne 0) {
            if ($stderr2Text) { Write-Host $stderr2Text }
            Exit-FailOrBlocked -Message "FAIL: Second instance exited with non-zero ExitCode=$($proc2.ExitCode)." -ForceBlocked:($proc2.ExitCode -eq -1)
        }
        if ($stderr2Text -match "panicked at|there is no reactor running|fatal runtime error") {
            Write-Host $stderr2Text
            Exit-FailOrBlocked -Message "FAIL: Detected panic in second instance stderr."
        }
        if ($proc.HasExited) {
            Exit-FailOrBlocked -Message "FAIL: First instance exited unexpectedly after second launch (ExitCode=$($proc.ExitCode))." -ForceBlocked:($proc.ExitCode -eq -1)
        }
        Write-Host "PASS: Second instance handed over cleanly (ExitCode=0) while primary PID=$($proc.Id) stayed alive." -ForegroundColor Green
    }
} finally {
    if ($proc2 -and -not $proc2.HasExited) {
        Stop-Process -Id $proc2.Id -Force -ErrorAction SilentlyContinue
    }
    if ($proc -and -not $proc.HasExited) {
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 500
    Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match "com\.bcm\.terminal\\EBWebView" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    $waitEnd = (Get-Date).AddSeconds(5)
    while ((Get-Date) -lt $waitEnd) {
        $leftWv = Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -match "com\.bcm\.terminal\\EBWebView" }
        if (-not $leftWv) { break }
        Start-Sleep -Milliseconds 250
    }
    Remove-Item $outLog, $errLog, $out2Log, $err2Log -Force -ErrorAction SilentlyContinue
}
exit 0
