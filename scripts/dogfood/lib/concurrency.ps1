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

function Get-ConcurrentDogfoodProcess {
    $ancestorIds = Get-BcmAncestorProcessIds -StartPid $PID
    return @(Get-CimInstance Win32_Process -Filter "Name='pwsh.exe' OR Name='powershell.exe'" -ErrorAction SilentlyContinue |
        Where-Object {
            ($ancestorIds -notcontains [int]$_.ProcessId) -and
            ($_.CommandLine -match "dogfood[\\/](run|launch-smoke)\.ps1|scripts[\\/]smoke-launch\.ps1")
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

function Get-SandboxInstancePath {
    param([string]$RepoRoot)
    return (Join-Path $RepoRoot "dogfood-runs\sandbox-instance.json")
}

function Get-SandboxProcess {
    param([string]$RepoRoot)
    $instPath = Get-SandboxInstancePath -RepoRoot $RepoRoot
    if (-not (Test-Path -LiteralPath $instPath)) {
        return $null
    }
    try {
        $rec = Get-Content -LiteralPath $instPath -Raw | ConvertFrom-Json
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
