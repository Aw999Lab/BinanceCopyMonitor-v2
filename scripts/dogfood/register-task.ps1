param(
    [string]$TaskName = "BCM Dogfood",
    [int]$IntervalMinutes = 15
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
# Always point scheduled task at the canonical main repo checkout, not an ephemeral worktree
$MainRepoRoot = $RepoRoot
if ($RepoRoot -match '[\\/]\.worktrees[\\/]') {
    $MainRepoRoot = ($RepoRoot -split '[\\/]\.worktrees[\\/]')[0]
}

$RunScript = Join-Path $MainRepoRoot "scripts\dogfood\run.ps1"
$PwshCmd = (Get-Command pwsh -ErrorAction SilentlyContinue)
$PwshPath = if ($PwshCmd) { $PwshCmd.Source } else { (Get-Command powershell).Source }

$ActionArgs = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$RunScript`""

$action = New-ScheduledTaskAction -Execute $PwshPath -Argument $ActionArgs -WorkingDirectory $MainRepoRoot
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes)
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 12) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description "Every ${IntervalMinutes}m automated WebView2 CDP dogfooding of BinanceCopyMonitor-v2 Release builds." -Force | Out-Null

Get-ScheduledTask -TaskName $TaskName | Select-Object TaskName, State, @{N='IntervalMinutes';E={$IntervalMinutes}}, @{N='Script';E={$RunScript}}
