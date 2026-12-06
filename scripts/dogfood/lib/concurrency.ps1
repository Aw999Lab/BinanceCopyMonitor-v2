function Get-BcmAncestorProcessIds {
    param([int]$StartPid = $PID)

    $ids = New-Object 'System.Collections.Generic.HashSet[int]'
    $currentPid = $StartPid
    for ($depth = 0; $depth -lt 16 -and $currentPid -gt 0; $depth++) {
        if (-not $ids.Add($currentPid)) { break }
        $procInfo = Get-CimInstance Win32_Process -Filter "ProcessId=$currentPid" -ErrorAction SilentlyContinue
        if (-not $procInfo -or -not $procInfo.ParentProcessId) { break }
        $currentPid = [int]$procInfo.ParentProcessId
    }
    return @($ids)
}

function Test-DogfoodProcessCommandLine {
    param([string]$CommandLine)
    if ([string]::IsNullOrWhiteSpace($CommandLine)) {
        return $false
    }
    return [bool]($CommandLine -match "dogfood[\\/](run|launch-smoke|ensure-sandbox)\.ps1|scripts[\\/](smoke-launch|release)\.ps1")
}

function Get-ConcurrentDogfoodProcess {
    $ancestorIds = Get-BcmAncestorProcessIds -StartPid $PID
    return @(Get-CimInstance Win32_Process -Filter "Name='pwsh.exe' OR Name='powershell.exe'" -ErrorAction SilentlyContinue |
        Where-Object {
            ($ancestorIds -notcontains [int]$_.ProcessId) -and
            (Test-DogfoodProcessCommandLine -CommandLine $_.CommandLine)
        })
}

function Resolve-SystemPwsh {
    $preferred = "C:\Program Files\PowerShell\7\pwsh.exe"
    if (Test-Path -LiteralPath $preferred) {
        return $preferred
    }
    $nonCodex = Get-Command pwsh -All -ErrorAction SilentlyContinue |
        Where-Object { $_.Source -notmatch 'CodexTools|OpenAI' } |
        Select-Object -First 1
    if ($nonCodex) { return $nonCodex.Source }
    $anyPwsh = Get-Command pwsh -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($anyPwsh) { return $anyPwsh.Source }
    return (Get-Command powershell).Source
}

function Resolve-SystemNode {
    $preferred = "C:\Program Files\nodejs\node.exe"
    if (Test-Path -LiteralPath $preferred) {
        return $preferred
    }
    $nonCodex = Get-Command node -All -ErrorAction SilentlyContinue |
        Where-Object { $_.Source -notmatch 'CodexTools|OpenAI' } |
        Select-Object -First 1
    if ($nonCodex) { return $nonCodex.Source }
    return (Get-Command node).Source
}

function Resolve-SystemNpm {
    param([string]$NodePath = "")
    if (-not [string]::IsNullOrWhiteSpace($NodePath)) {
        $nodeDir = Split-Path -Parent $NodePath
        $siblingNpm = Join-Path $nodeDir "npm.cmd"
        if (Test-Path -LiteralPath $siblingNpm) {
            return $siblingNpm
        }
    }
    $preferred = "C:\Program Files\nodejs\npm.cmd"
    if (Test-Path -LiteralPath $preferred) {
        return $preferred
    }
    $nonCodex = Get-Command npm.cmd -All -ErrorAction SilentlyContinue |
        Where-Object { $_.Source -notmatch 'CodexTools|OpenAI' } |
        Select-Object -First 1
    if ($nonCodex) { return $nonCodex.Source }
    $fallback = Get-Command npm -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($fallback) { return $fallback.Source }
    return $null
}

function Find-PlaywrightCoreDir {
    param([Parameter(Mandatory = $true)][string]$RepoRoot)

    $candidates = @($RepoRoot)
    if ($RepoRoot -match '[\\/]\.worktrees[\\/]') {
        $mainRoot = ($RepoRoot -split '[\\/]\.worktrees[\\/]')[0]
        if ($mainRoot -and ($candidates -notcontains $mainRoot)) {
            $candidates += $mainRoot
        }
    }

    foreach ($root in $candidates) {
        $pwDir = Join-Path $root "node_modules\playwright-core"
        $pwPkg = Join-Path $pwDir "package.json"
        if (Test-Path -LiteralPath $pwPkg) {
            return $pwDir
        }
    }
    return $null
}

function Test-NodeModuleMissingError {
    param([string]$OutputText = "")
    return [bool]($OutputText -match 'ERR_MODULE_NOT_FOUND|Cannot find package|Cannot find module')
}

function Ensure-DogfoodNodeDeps {
    param(
        [Parameter(Mandatory = $true)][string]$RepoRoot,
        [string]$NodePath = ""
    )

    if (Find-PlaywrightCoreDir -RepoRoot $RepoRoot) {
        return $true
    }

    if ($env:BCM_DOGFOOD_NO_NPM_INSTALL -eq "1") {
        return $false
    }

    $installRoot = $RepoRoot
    if ($RepoRoot -match '[\\/]\.worktrees[\\/]') {
        $mainRoot = ($RepoRoot -split '[\\/]\.worktrees[\\/]')[0]
        if ($mainRoot -and (Test-Path -LiteralPath (Join-Path $mainRoot "package.json"))) {
            $installRoot = $mainRoot
        }
    }

    if (-not (Test-Path -LiteralPath (Join-Path $installRoot "package.json"))) {
        return $false
    }

    $npmCmd = Resolve-SystemNpm -NodePath $NodePath
    if (-not $npmCmd) {
        return $false
    }

    $npmArgs = if (Test-Path -LiteralPath (Join-Path $installRoot "package-lock.json")) {
        @("ci", "--no-audit", "--no-fund")
    } else {
        @("install", "--no-audit", "--no-fund")
    }

    Write-Host "==> Restoring missing dogfood dependency 'playwright-core' via npm..." -ForegroundColor Yellow
    Push-Location $installRoot
    try {
        & $npmCmd @npmArgs | Out-Null
    } catch {
        # Handled by post-install verification below
    } finally {
        Pop-Location
    }

    return [bool](Find-PlaywrightCoreDir -RepoRoot $RepoRoot)
}

function Get-SandboxInstancePath {
    param([string]$RepoRoot)
    return (Join-Path $RepoRoot "dogfood-runs\sandbox-instance.json")
}

function Get-SandboxInstance {
    param([string]$RepoRoot)
    $instPath = Get-SandboxInstancePath -RepoRoot $RepoRoot
    if (-not (Test-Path -LiteralPath $instPath)) {
        return $null
    }
    try {
        return (Get-Content -LiteralPath $instPath -Raw | ConvertFrom-Json)
    } catch {
        return $null
    }
}

function Test-SandboxInstanceMatches {
    param(
        $Instance,
        [string]$ExePath,
        [int]$Port
    )
    if ($null -eq $Instance) { return $false }
    if ($Instance.port -and ([int]$Instance.port -ne $Port)) { return $false }
    if ([string]::IsNullOrWhiteSpace([string]$Instance.exe_path) -or [string]::IsNullOrWhiteSpace($ExePath)) {
        return $false
    }
    try {
        $normInst = [System.IO.Path]::GetFullPath([string]$Instance.exe_path).TrimEnd('\', '/')
        $normReq = [System.IO.Path]::GetFullPath($ExePath).TrimEnd('\', '/')
        return $normInst.Equals($normReq, [System.StringComparison]::OrdinalIgnoreCase)
    } catch {
        return $false
    }
}

function Get-SandboxProcess {
    param([string]$RepoRoot)
    $rec = Get-SandboxInstance -RepoRoot $RepoRoot
    if (-not $rec) { return $null }
    try {
        if (-not $rec.pid) { return $null }
        $proc = Get-Process -Id ([int]$rec.pid) -ErrorAction SilentlyContinue
        if ($proc -and -not $proc.HasExited -and $proc.ProcessName -eq "binance-copy-monitor") {
            return $proc
        }
    } catch {
        return $null
    }
    return $null
}

function Write-SandboxInstance {
    param(
        [string]$RepoRoot,
        [int]$ProcessId,
        [int]$Port,
        [string]$ExePath
    )
    $instPath = Get-SandboxInstancePath -RepoRoot $RepoRoot
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $instPath) | Out-Null
    $payload = [ordered]@{
        pid = $ProcessId
        port = $Port
        exe_path = $ExePath
        started_at = (Get-Date).ToUniversalTime().ToString("o")
    }
    $payload | ConvertTo-Json | Set-Content -LiteralPath $instPath -Encoding UTF8
}

function Stop-SandboxProcess {
    param(
        [string]$RepoRoot,
        [int]$Port = 9333
    )
    $proc = Get-SandboxProcess -RepoRoot $RepoRoot
    if ($proc) {
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 400
    }
    Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match ("dogfood-runs[\\/]webview2-{0}" -f $Port) } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
