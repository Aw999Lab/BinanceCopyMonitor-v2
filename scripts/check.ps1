param(
    [switch]$Fast,
    [switch]$SkipRust,
    [switch]$Full
)

$ErrorActionPreference = "Stop"
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$hadCargoTargetDir = Test-Path Env:CARGO_TARGET_DIR
$prevCargoTargetDir = $env:CARGO_TARGET_DIR
$hadCargoBuildJobs = Test-Path Env:CARGO_BUILD_JOBS
$prevCargoBuildJobs = $env:CARGO_BUILD_JOBS
$hadVitestMaxWorkers = Test-Path Env:BCM_VITEST_MAX_WORKERS
$prevVitestMaxWorkers = $env:BCM_VITEST_MAX_WORKERS
$bgThrottle = ($env:BCM_BG_THROTTLE -eq "1") -or ($RepoRoot -match '[\\/]\.worktrees[\\/]')
Push-Location $RepoRoot
try {
    # Auto-reuse parent repo's src-tauri\target when running inside a git worktree
    . (Join-Path (Join-Path $PSScriptRoot "lib") "check-env.ps1")
    $sharedTarget = Resolve-SharedCargoTargetDir -RepoRoot $RepoRoot -CurrentTargetDir $env:CARGO_TARGET_DIR
    if ($sharedTarget) {
        $env:CARGO_TARGET_DIR = $sharedTarget
        Write-Host ("==> [cache] Auto-reusing shared CARGO_TARGET_DIR: {0}" -f $sharedTarget) -ForegroundColor Cyan
    }
    if ($bgThrottle -and -not $hadCargoBuildJobs) {
        $env:CARGO_BUILD_JOBS = "2"
    }
    if ($bgThrottle -and -not $hadVitestMaxWorkers) {
        $env:BCM_VITEST_MAX_WORKERS = "2"
    }

    $rustScopeArgs = @("--workspace")
    if ($Fast -and -not $Full) {
        $changedFiles = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try {
            $diffRaw = @(& git diff --name-only origin/main...HEAD 2>$null)
            if ($LASTEXITCODE -eq 0) {
                foreach ($f in $diffRaw) {
                    if (-not [string]::IsNullOrWhiteSpace($f)) { [void]$changedFiles.Add($f.Trim()) }
                }
            } else {
                Write-Warning "[-Fast] git diff origin/main...HEAD unavailable (exit=$LASTEXITCODE); falling back if status is empty."
            }
            $porcelainRaw = @(& git status --porcelain 2>$null)
            if ($LASTEXITCODE -eq 0) {
                foreach ($line in $porcelainRaw) {
                    if ($line.Length -ge 4) {
                        $p = $line.Substring(3).Trim()
                        if ($p -match ' -> (.+)$') { $p = $matches[1].Trim() }
                        if ($p) { [void]$changedFiles.Add($p.Replace('\', '/')) }
                    }
                }
            }
        } finally {
            $ErrorActionPreference = $prevEap
            $global:LASTEXITCODE = 0
        }

        if ($changedFiles.Count -gt 0) {
            $touchesRust = $false
            foreach ($cf in $changedFiles) {
                if ($cf -match '^src-tauri/|^Cargo\.toml$|^Cargo\.lock$') {
                    $touchesRust = $true
                    break
                }
            }
            if (-not $touchesRust) {
                $SkipRust = $true
                Write-Host "==> [-Fast] No src-tauri/ changes detected; skipping redundant Rust test/clippy." -ForegroundColor Yellow
            } else {
                $crateSet = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
                $onlyLeafCrates = $true
                foreach ($cf in $changedFiles) {
                    if ($cf -match '^src-tauri/crates/([^/]+)/') {
                        $cr = $matches[1]
                        if ($cr -in @('bcm-core', 'bcm-binance')) {
                            $onlyLeafCrates = $false
                            break
                        }
                        [void]$crateSet.Add($cr)
                    } elseif ($cf -match '^src-tauri/|^Cargo\.toml$|^Cargo\.lock$') {
                        $onlyLeafCrates = $false
                        break
                    }
                }
                if ($onlyLeafCrates -and $crateSet.Count -gt 0) {
                    $rustScopeArgs = @()
                    foreach ($cr in ($crateSet | Sort-Object)) {
                        $rustScopeArgs += @("-p", $cr)
                    }
                    Write-Host ("==> [-Fast] Crate-scoped Rust checks: {0}" -f (($crateSet | Sort-Object) -join ', ')) -ForegroundColor Cyan
                }
            }
        }
    }

    Write-Host "==> [1/6] npm run typecheck" -ForegroundColor Cyan
    npm run typecheck
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "==> [2/6] npm test" -ForegroundColor Cyan
    npm test
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "==> [3/6] npm run build" -ForegroundColor Cyan
    npm run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    if ($SkipRust) {
        Write-Host "==> [4/6] SKIP cargo test (-SkipRust / -Fast)" -ForegroundColor Yellow
        Write-Host "==> [5/6] SKIP cargo clippy (-SkipRust / -Fast)" -ForegroundColor Yellow
    } else {
        Write-Host ("==> [4/6] cargo test ({0})" -f ($rustScopeArgs -join ' ')) -ForegroundColor Cyan
        cargo test --manifest-path src-tauri/Cargo.toml @rustScopeArgs
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

        Write-Host ("==> [5/6] cargo clippy ({0}) -- -D warnings" -f ($rustScopeArgs -join ' ')) -ForegroundColor Cyan
        cargo clippy --manifest-path src-tauri/Cargo.toml @rustScopeArgs --all-targets -- -D warnings
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }

    Write-Host "==> [6/6] privacy, redaction & static invariants gate" -ForegroundColor Cyan
    node scripts/check-invariants.mjs
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    node scripts/dogfood/lib/redact.test.mjs
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    $privacyPattern = ('[A-Za-z]:\\\\' + 'U' + 'sers\\\\[A-Za-z0-9._-]+|/' + 'U' + 'sers/[A-Za-z0-9._-]+/|/' + 'h' + 'ome/[A-Za-z0-9._-]+/')
    $leakHits = git grep -n -I -E $privacyPattern -- . ':!src-tauri/Cargo.lock' ':!package-lock.json'
    $grepExit = $LASTEXITCODE
    if ($grepExit -gt 1) {
        throw "PRIVACY GATE ERROR: git grep exited with code $grepExit"
    }
    if ($grepExit -eq 0 -and $leakHits) {
        Write-Host "PRIVACY GATE FAILED: local user path detected in tracked files:" -ForegroundColor Red
        $leakHits | ForEach-Object { Write-Host $_ -ForegroundColor Red }
        exit 1
    }
    $global:LASTEXITCODE = 0

    Write-Host "ALL QUALITY GATES PASSED" -ForegroundColor Green
    exit 0
} finally {
    if ($hadCargoTargetDir) {
        $env:CARGO_TARGET_DIR = $prevCargoTargetDir
    } else {
        Remove-Item Env:CARGO_TARGET_DIR -ErrorAction SilentlyContinue
    }
    if ($hadCargoBuildJobs) {
        $env:CARGO_BUILD_JOBS = $prevCargoBuildJobs
    } else {
        Remove-Item Env:CARGO_BUILD_JOBS -ErrorAction SilentlyContinue
    }
    if ($hadVitestMaxWorkers) {
        $env:BCM_VITEST_MAX_WORKERS = $prevVitestMaxWorkers
    } else {
        Remove-Item Env:BCM_VITEST_MAX_WORKERS -ErrorAction SilentlyContinue
    }
    Pop-Location
}
