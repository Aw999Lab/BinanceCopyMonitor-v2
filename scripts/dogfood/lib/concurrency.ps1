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
