$ErrorActionPreference = "Stop"
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"

$RepoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $RepoRoot
try {
    Write-Host "==> [1/6] npm run typecheck" -ForegroundColor Cyan
    npm run typecheck
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "==> [2/6] npm test" -ForegroundColor Cyan
    npm test
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "==> [3/6] npm run build" -ForegroundColor Cyan
    npm run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "==> [4/6] cargo test --workspace" -ForegroundColor Cyan
    cargo test --manifest-path src-tauri/Cargo.toml --workspace
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "==> [5/6] cargo clippy --workspace -- -D warnings" -ForegroundColor Cyan
    cargo clippy --manifest-path src-tauri/Cargo.toml --workspace --all-targets -- -D warnings
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "==> [6/6] privacy & redaction gate" -ForegroundColor Cyan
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
    Pop-Location
}
