param(
    [string]$Repo = "Aw999Lab/bcm-terminal",
    [ValidatePattern('^$|^v\d+\.\d+\.\d+$')]
    [string]$Tag = "",
    [switch]$Portable,
    [switch]$Installer,
    [switch]$Force,
    [switch]$Json
)

$ErrorActionPreference = "Stop"

$usePortable = -not $Installer
$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
. (Join-Path $PSScriptRoot "lib\concurrency.ps1")

function Assert-ReleaseAssetSha256 {
    param(
        [Parameter(Mandatory = $true)][string]$Repo,
        [Parameter(Mandatory = $true)][string]$Tag,
        [Parameter(Mandatory = $true)][string]$DownloadDir,
        [Parameter(Mandatory = $true)][string]$AssetPath,
        [Parameter(Mandatory = $true)][string]$AssetName
    )
    $sumsFile = Join-Path $DownloadDir "SHA256SUMS"
    & gh release download $Tag --repo $Repo --pattern "SHA256SUMS" --dir $DownloadDir 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $sumsFile)) {
        Write-Warning "SHA256SUMS not found in release $Tag; skipping checksum verification for $AssetName."
        return
    }
    $lines = Get-Content -LiteralPath $sumsFile -ErrorAction Stop
    $expectedHash = $null
    foreach ($line in $lines) {
        if ($line -match '^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$') {
            if ($matches[2].Trim() -eq $AssetName) {
                $expectedHash = $matches[1].ToLowerInvariant()
                break
            }
        }
    }
    if (-not $expectedHash) {
        throw "SHA256SUMS for $Tag does not contain an entry for '$AssetName'"
    }
    $actualHash = (Get-FileHash -LiteralPath $AssetPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $expectedHash) {
        throw "SHA256 mismatch for ${AssetName}: expected $expectedHash, got $actualHash"
    }
    Write-Host "==> Verified SHA256 for $AssetName ($actualHash)" -ForegroundColor Green
}
$RunsDir = Join-Path $RepoRoot "dogfood-runs"
$TmpDir = Join-Path $RunsDir "tmp"
$BinDir = Join-Path $RunsDir "bin"
New-Item -ItemType Directory -Force -Path $RunsDir, $TmpDir, $BinDir | Out-Null

if ([string]::IsNullOrWhiteSpace($Tag)) {
    $relJson = gh release view --repo $Repo --json tagName | ConvertFrom-Json
    $targetTag = [string]$relJson.tagName
} else {
    $targetTag = $Tag.Trim()
}

if ([string]::IsNullOrWhiteSpace($targetTag) -or $targetTag -notmatch '^v\d+\.\d+\.\d+$') {
    throw "Failed to resolve valid target release tag for $Repo (got '$targetTag')"
}

if ($usePortable) {
    $StateFile = Join-Path $RunsDir "sandbox.json"
    $targetBinDir = Join-Path $BinDir $targetTag
    $targetExe = Join-Path $targetBinDir "binance-copy-monitor.exe"

    if (-not $Force -and (Test-Path $StateFile)) {
        try {
            $prev = Get-Content $StateFile -Raw | ConvertFrom-Json
            if ($prev.tag -eq $targetTag -and $prev.exe_path -and (Test-Path $prev.exe_path -PathType Leaf)) {
                $result = [ordered]@{
                    tag = $targetTag
                    exe_path = [string]$prev.exe_path
                    mode = "portable"
                    skipped = $true
                    downloaded_at = $prev.downloaded_at
                }
                if ($Json) { $result | ConvertTo-Json -Compress } else { Write-Output $prev.exe_path }
                exit 0
            }
        } catch {
            # Re-download if state file is corrupted
        }
    }

    New-Item -ItemType Directory -Force -Path $targetBinDir | Out-Null
    $dlDir = Join-Path $TmpDir "portable-$targetTag"
    if (Test-Path $dlDir) { Remove-Item -Recurse -Force $dlDir }
    New-Item -ItemType Directory -Force -Path $dlDir | Out-Null

    Write-Host "==> Downloading $targetTag portable Windows amd64 binary..." -ForegroundColor Cyan
    gh release download $targetTag --repo $Repo --pattern "BinanceCopyMonitor-v2-windows-amd64.exe" --dir $dlDir
    if ($LASTEXITCODE -ne 0) {
        throw "gh release download failed for $targetTag portable binary"
    }

    $dlExe = Get-ChildItem $dlDir -Filter "BinanceCopyMonitor-v2-windows-amd64.exe" | Select-Object -First 1
    if (-not $dlExe) {
        throw "No BinanceCopyMonitor-v2-windows-amd64.exe found in $dlDir"
    }
    Assert-ReleaseAssetSha256 -Repo $Repo -Tag $targetTag -DownloadDir $dlDir -AssetPath $dlExe.FullName -AssetName $dlExe.Name

    Copy-Item -LiteralPath $dlExe.FullName -Destination $targetExe -Force
    Remove-Item -LiteralPath $dlDir -Recurse -Force -ErrorAction SilentlyContinue
    $state = [ordered]@{
        tag = $targetTag
        exe_path = $targetExe
        asset = $dlExe.Name
        mode = "portable"
        downloaded_at = (Get-Date).ToUniversalTime().ToString("o")
    }
    Write-Utf8Atomic -Path $StateFile -Content ($state | ConvertTo-Json)

    $out = [ordered]@{
        tag = $targetTag
        exe_path = $targetExe
        mode = "portable"
        skipped = $false
        downloaded_at = $state.downloaded_at
    }
    if ($Json) { $out | ConvertTo-Json -Compress } else { Write-Output $targetExe }
    exit 0
}

# Explicit -Installer mode (never used by default sandbox dogfooding)
$StateFile = Join-Path $RunsDir "installed.json"
$tauriConfPath = Join-Path $RepoRoot "src-tauri\crates\bcm-app\tauri.conf.json"
$productName = "BCM Terminal"
if (Test-Path $tauriConfPath) {
    $tauriConf = Get-Content $tauriConfPath -Raw | ConvertFrom-Json
    if ($tauriConf.productName) {
        $productName = [string]$tauriConf.productName
    }
}

function Resolve-InstalledExe {
    param([string]$Product)
    $productNames = @($Product)
    if ($Product -ne "Binance") {
        $productNames += "Binance"
    }
    $candidates = @()
    foreach ($p in $productNames) {
        $candidates += @(
            (Join-Path $env:LOCALAPPDATA "$p\binance-copy-monitor.exe"),
            (Join-Path $env:ProgramFiles "$p\binance-copy-monitor.exe"),
            (Join-Path ${env:ProgramFiles(x86)} "$p\binance-copy-monitor.exe")
        ) | Where-Object { $_ -and (Test-Path $_ -PathType Leaf) }
    }
    if ($candidates.Count -gt 0) {
        return [string]$candidates[0]
    }
    return $null
}

if (-not $Force -and (Test-Path $StateFile)) {
    try {
        $prev = Get-Content $StateFile -Raw | ConvertFrom-Json
        if ($prev.tag -eq $targetTag -and $prev.exe_path -and (Test-Path $prev.exe_path -PathType Leaf)) {
            $result = [ordered]@{
                tag = $targetTag
                exe_path = $prev.exe_path
                mode = "installer"
                skipped = $true
                installed_at = $prev.installed_at
            }
            if ($Json) { $result | ConvertTo-Json -Compress } else { Write-Output $prev.exe_path }
            exit 0
        }
    } catch {
        # Re-install if state file is corrupted
    }
}

$dlDir = Join-Path $TmpDir $targetTag
if (Test-Path $dlDir) { Remove-Item -Recurse -Force $dlDir }
New-Item -ItemType Directory -Force -Path $dlDir | Out-Null

Write-Host "==> Downloading $targetTag Windows amd64 NSIS setup..." -ForegroundColor Cyan
gh release download $targetTag --repo $Repo --pattern "*windows-amd64-setup.exe" --dir $dlDir
if ($LASTEXITCODE -ne 0) {
    throw "gh release download failed for $targetTag"
}

$setup = Get-ChildItem $dlDir -Filter "*windows-amd64-setup.exe" | Select-Object -First 1
if (-not $setup) {
    throw "No *windows-amd64-setup.exe found in $dlDir"
}
Assert-ReleaseAssetSha256 -Repo $Repo -Tag $targetTag -DownloadDir $dlDir -AssetPath $setup.FullName -AssetName $setup.Name

Write-Host "==> Installing $($setup.Name) silently (/S)..." -ForegroundColor Cyan
$proc = Start-Process -FilePath $setup.FullName -ArgumentList "/S" -Wait -PassThru
if ($proc.ExitCode -ne 0) {
    throw "NSIS silent install failed with exit code $($proc.ExitCode)"
}

$exePath = Resolve-InstalledExe -Product $productName
Remove-Item -LiteralPath $dlDir -Recurse -Force -ErrorAction SilentlyContinue
if (-not $exePath) {
    throw "Installed binary binance-copy-monitor.exe not found under LOCALAPPDATA or ProgramFiles for product '$productName'"
}

$state = [ordered]@{
    tag = $targetTag
    exe_path = $exePath
    setup_file = $setup.Name
    mode = "installer"
    installed_at = (Get-Date).ToUniversalTime().ToString("o")
}
Write-Utf8Atomic -Path $StateFile -Content ($state | ConvertTo-Json)

$out = [ordered]@{
    tag = $targetTag
    exe_path = $exePath
    mode = "installer"
    skipped = $false
    installed_at = $state.installed_at
}
if ($Json) { $out | ConvertTo-Json -Compress } else { Write-Output $exePath }
