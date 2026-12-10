param(
    [ValidatePattern('^$|^v\d+\.\d+\.\d+$')]
    [string]$Tag = "",
    [string]$Exe = "",
    [ValidateRange(1, 65535)]
    [int]$Port = 9333,
    [ValidateRange(1, 3600)]
    [int]$Seconds = 10,
    [int]$WaitConcurrentSeconds = 90,
    [int]$PollConcurrentSeconds = 5
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$RunsRoot = Join-Path $RepoRoot "dogfood-runs"
$TmpDir = Join-Path $RunsRoot "tmp"
New-Item -ItemType Directory -Force -Path $RunsRoot, $TmpDir | Out-Null

. (Join-Path $PSScriptRoot "lib\concurrency.ps1")
$cleanupLib = Join-Path $PSScriptRoot "lib\cleanup.ps1"
if (Test-Path -LiteralPath $cleanupLib) {
    . $cleanupLib
}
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

$smokeScript = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "launch-smoke.ps1")).Path
$resolvedExePath = (Resolve-Path -LiteralPath $exePath).Path
if ($smokeScript -match '["\r\n]' -or $resolvedExePath -match '["\r\n]') {
    throw "Unsafe path characters detected in smoke invocation path"
}
$smokeArgs = @(
    "-NoProfile", "-File", ('"{0}"' -f $smokeScript),
    "-Exe", ('"{0}"' -f $resolvedExePath),
    "-Seconds", "$Seconds",
    "-Port", "$Port",
    "-Sandbox"
)
$waitDeadline = (Get-Date).AddSeconds([Math]::Max(0, $WaitConcurrentSeconds))
try {
    while ($true) {
        $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
        $smokeOut = Join-Path $TmpDir "ensure-$stamp.stdout.log"
        $smokeErr = Join-Path $TmpDir "ensure-$stamp.stderr.log"

        $sp = Start-Process -FilePath $pwshPath -ArgumentList $smokeArgs `
            -RedirectStandardOutput $smokeOut -RedirectStandardError $smokeErr -NoNewWindow -PassThru
        $sp.WaitForExit()
        $outText = if (Test-Path $smokeOut) { Get-Content $smokeOut -Raw -ErrorAction SilentlyContinue } else { "" }
        $errText = if (Test-Path $smokeErr) { Get-Content $smokeErr -Raw -ErrorAction SilentlyContinue } else { "" }
        if ($sp.ExitCode -eq 0) {
            Remove-Item -LiteralPath $smokeOut, $smokeErr -Force -ErrorAction SilentlyContinue
            break
        }
        if ($sp.ExitCode -eq 2) {
            Remove-Item -LiteralPath $smokeOut, $smokeErr -Force -ErrorAction SilentlyContinue
            $isConcurrentBlock = $outText -match 'Concurrent dogfood/smoke process detected'
            $remainingSec = ($waitDeadline - (Get-Date)).TotalSeconds
            if ($isConcurrentBlock -and $remainingSec -gt 0) {
                $sleepSec = [Math]::Max(1, [Math]::Min($PollConcurrentSeconds, [int][Math]::Ceiling($remainingSec)))
                Write-Host "WAIT: Concurrent dogfood/smoke in progress; retrying ensure-sandbox in ${sleepSec}s..." -ForegroundColor Yellow
                Start-Sleep -Seconds $sleepSec
                continue
            }
            if ($outText) { Write-Host $outText.Trim() -ForegroundColor Yellow }
            exit 2
        }
        throw "launch-smoke failed (exit=$($sp.ExitCode)): $outText`n$errText"
    }
} finally {
    if (Get-Command Clear-DogfoodStaleArtifacts -ErrorAction SilentlyContinue) {
        Clear-DogfoodStaleArtifacts -RunsRoot $RunsRoot
    }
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
