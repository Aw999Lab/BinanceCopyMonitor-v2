param(
    [Parameter(Mandatory = $true)]
    [string]$Exe,
    [int]$Seconds = 15
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $Exe)) {
    throw "Executable not found: $Exe"
}

$resolvedExe = (Resolve-Path -LiteralPath $Exe).Path
$outLog = Join-Path $env:TEMP ("bcm_smoke_out_{0}.log" -f $PID)
$errLog = Join-Path $env:TEMP ("bcm_smoke_err_{0}.log" -f $PID)
Remove-Item $outLog, $errLog -Force -ErrorAction SilentlyContinue

$proc = Start-Process -FilePath $resolvedExe -PassThru -RedirectStandardOutput $outLog -RedirectStandardError $errLog
try {
    Start-Sleep -Seconds $Seconds
    $proc.Refresh()
    $stderrText = if (Test-Path $errLog) { Get-Content -Raw -Path $errLog } else { "" }

    if ($proc.HasExited) {
        Write-Host "FAIL: Process exited within ${Seconds}s (ExitCode=$($proc.ExitCode))" -ForegroundColor Red
        if ($stderrText) { Write-Host $stderrText }
        exit 1
    }
    if ($stderrText -match "panicked at|there is no reactor running|fatal runtime error") {
        Write-Host "FAIL: Detected panic in stderr while running:" -ForegroundColor Red
        Write-Host $stderrText
        exit 1
    }
    Write-Host "PASS: $resolvedExe stayed alive for ${Seconds}s without panic (PID=$($proc.Id))." -ForegroundColor Green
} finally {
    if ($proc -and -not $proc.HasExited) {
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 300
    }
    Remove-Item $outLog, $errLog -Force -ErrorAction SilentlyContinue
}
