$ErrorActionPreference = "Stop"
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"

$RepoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $RepoRoot
try {
    Write-Host "==> [1/4] cargo test --workspace" -ForegroundColor Cyan
    cargo test --manifest-path src-tauri/Cargo.toml --workspace
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "==> [2/4] cargo clippy --workspace -- -D warnings" -ForegroundColor Cyan
    cargo clippy --manifest-path src-tauri/Cargo.toml --workspace --all-targets -- -D warnings
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "==> [3/4] npm run typecheck" -ForegroundColor Cyan
    npm run typecheck
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "==> [4/4] npm test" -ForegroundColor Cyan
    npm test
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "ALL QUALITY GATES PASSED" -ForegroundColor Green
} finally {
    Pop-Location
}
