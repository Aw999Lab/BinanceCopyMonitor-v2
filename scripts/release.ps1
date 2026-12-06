param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^v\d+\.\d+\.\d+$')]
    [string]$Tag
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $RepoRoot
try {
    git fetch origin --tags
    $branch = (git branch --show-current).Trim()
    if ($branch -ne "main") {
        throw "Refusing to cut release tag '$Tag': current branch is '$branch' (must be 'main')."
    }

    $dirty = git status --porcelain
    if ($dirty) {
        throw "Refusing to cut release tag '$Tag': working tree is not clean."
    }

    $headSha = (git rev-parse HEAD).Trim()
    $originSha = (git rev-parse origin/main).Trim()
    if ($headSha -ne $originSha) {
        throw "Refusing to cut release tag '$Tag': local HEAD ($headSha) differs from origin/main ($originSha)."
    }

    $existingTagsOnHead = (git tag --points-at HEAD)
    if ($existingTagsOnHead) {
        throw "Refusing to cut release tag '$Tag': HEAD ($headSha) is already tagged with: $($existingTagsOnHead -join ', ')."
    }

    Write-Host "==> Verifying green CI Quality Gates on origin/main ($headSha)..." -ForegroundColor Cyan
    $ciRun = gh run list --repo Aw999Lab/BinanceCopyMonitor-v2 --workflow "ci.yml" --commit $headSha --limit 1 --json status,conclusion,url | ConvertFrom-Json
    if (-not $ciRun -or $ciRun.Count -eq 0) {
        throw "Refusing to cut release tag '$Tag': no completed CI Quality Gates run found for commit $headSha."
    }
    if ($ciRun[0].status -ne "completed" -or $ciRun[0].conclusion -ne "success") {
        throw "Refusing to cut release tag '$Tag': CI run for $headSha is status=$($ciRun[0].status) conclusion=$($ciRun[0].conclusion) ($($ciRun[0].url))."
    }

    Write-Host "==> CI is GREEN ($($ciRun[0].url)). Tagging and pushing $Tag..." -ForegroundColor Green
    git tag -a $Tag -m "Release $Tag"
    git push origin $Tag
    Write-Host "==> Tag $Tag pushed! Watch multi-platform release build via: gh run list --workflow release.yml" -ForegroundColor Green
} finally {
    Pop-Location
}
