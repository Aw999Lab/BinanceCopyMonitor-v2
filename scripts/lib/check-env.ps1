function ConvertTo-NormalizedDirPath {
    param([string]$PathValue)

    if ([string]::IsNullOrWhiteSpace($PathValue)) {
        return $null
    }

    $full = [System.IO.Path]::GetFullPath($PathValue)
    $root = [System.IO.Path]::GetPathRoot($full)
    if ($root -and $full.Length -gt $root.Length) {
        $full = $full.TrimEnd('\', '/')
    }
    return $full
}

function Resolve-SharedCargoTargetDir {
    param(
        [Parameter(Mandatory = $true)]
        [string]$RepoRoot,
        [string]$CurrentTargetDir = $env:CARGO_TARGET_DIR
    )

    if (-not [string]::IsNullOrWhiteSpace($CurrentTargetDir)) {
        $global:LASTEXITCODE = 0
        return $null
    }

    if ([string]::IsNullOrWhiteSpace($RepoRoot) -or -not (Test-Path -LiteralPath $RepoRoot -PathType Container)) {
        $global:LASTEXITCODE = 0
        return $null
    }

    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        $global:LASTEXITCODE = 0
        return $null
    }

    $resolvedPathObj = Resolve-Path -LiteralPath $RepoRoot -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $resolvedPathObj) {
        $global:LASTEXITCODE = 0
        return $null
    }
    $resolvedRepoRoot = ConvertTo-NormalizedDirPath -PathValue $resolvedPathObj.Path

    $gitDirRaw = $null
    $commonDirRaw = $null
    $gitDirExit = 1
    $commonDirExit = 1
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $gitDirRaw = (& git -C $resolvedRepoRoot rev-parse --git-dir 2>$null)
        $gitDirExit = $LASTEXITCODE
        $commonDirRaw = (& git -C $resolvedRepoRoot rev-parse --git-common-dir 2>$null)
        $commonDirExit = $LASTEXITCODE
    } catch {
        return $null
    } finally {
        $ErrorActionPreference = $prevEap
        $global:LASTEXITCODE = 0
    }

    if ($gitDirExit -ne 0 -or $commonDirExit -ne 0 -or -not $gitDirRaw -or -not $commonDirRaw) {
        return $null
    }

    $gitDirStr = ([string]($gitDirRaw | Select-Object -First 1)).Trim()
    $commonDirStr = ([string]($commonDirRaw | Select-Object -First 1)).Trim()
    if ([string]::IsNullOrWhiteSpace($gitDirStr) -or [string]::IsNullOrWhiteSpace($commonDirStr)) {
        return $null
    }

    if (-not [System.IO.Path]::IsPathRooted($gitDirStr)) {
        $gitDirStr = Join-Path $resolvedRepoRoot $gitDirStr
    }
    if (-not [System.IO.Path]::IsPathRooted($commonDirStr)) {
        $commonDirStr = Join-Path $resolvedRepoRoot $commonDirStr
    }

    $gitDirFull = ConvertTo-NormalizedDirPath -PathValue $gitDirStr
    $commonDirFull = ConvertTo-NormalizedDirPath -PathValue $commonDirStr

    $cmp = if ([System.Environment]::OSVersion.Platform -eq [System.PlatformID]::Win32NT) {
        [System.StringComparison]::OrdinalIgnoreCase
    } else {
        [System.StringComparison]::Ordinal
    }

    # Only linked worktrees of a standard non-bare main repo (.git) have git-dir != git-common-dir
    if ([string]::Equals($gitDirFull, $commonDirFull, $cmp)) {
        return $null
    }
    if (-not [string]::Equals((Split-Path -Leaf $commonDirFull), '.git', $cmp)) {
        return $null
    }

    $isBareRaw = $null
    $isBareExit = 1
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $isBareRaw = (& git -C $commonDirFull rev-parse --is-bare-repository 2>$null)
        $isBareExit = $LASTEXITCODE
    } catch {
        return $null
    } finally {
        $ErrorActionPreference = $prevEap
        $global:LASTEXITCODE = 0
    }
    if ($isBareExit -eq 0 -and ([string]($isBareRaw | Select-Object -First 1)).Trim() -eq 'true') {
        return $null
    }

    $commonParent = Split-Path -Parent $commonDirFull
    if ([string]::IsNullOrWhiteSpace($commonParent)) {
        return $null
    }
    $commonParentFull = ConvertTo-NormalizedDirPath -PathValue $commonParent
    if ([string]::Equals($commonParentFull, $resolvedRepoRoot, $cmp)) {
        return $null
    }

    return (Join-Path (Join-Path $commonParentFull "src-tauri") "target")
}

function Resolve-SccacheBaseDirs {
    param(
        [Parameter(Mandatory = $true)]
        [string]$RepoRoot,
        [string]$CurrentBaseDirs = $env:SCCACHE_BASEDIRS
    )

    if (-not [string]::IsNullOrWhiteSpace($CurrentBaseDirs)) {
        $global:LASTEXITCODE = 0
        return $null
    }

    $sharedTarget = Resolve-SharedCargoTargetDir -RepoRoot $RepoRoot -CurrentTargetDir ""
    if (-not $sharedTarget) {
        return $null
    }

    $resolvedObj = Resolve-Path -LiteralPath $RepoRoot -ErrorAction SilentlyContinue | Select-Object -First 1
    $resolvedWorktree = if ($resolvedObj) { ConvertTo-NormalizedDirPath -PathValue $resolvedObj.Path } else { $null }
    $commonParent = Split-Path -Parent (Split-Path -Parent $sharedTarget)
    if ($resolvedWorktree -and $commonParent) {
        return ($resolvedWorktree + [System.IO.Path]::PathSeparator + $commonParent)
    }
    return $commonParent
}

function Resolve-RustAffectedCrates {
    param(
        [Parameter(Mandatory = $true)]
        [string]$RepoRoot,
        [Parameter(Mandatory = $true)]
        [string[]]$ChangedCrates
    )

    $cratesRoot = Join-Path (Join-Path $RepoRoot "src-tauri") "crates"
    $reverseDeps = @{}
    $allCrates = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)

    if (Test-Path -LiteralPath $cratesRoot -PathType Container) {
        foreach ($dir in @(Get-ChildItem -LiteralPath $cratesRoot -Directory -ErrorAction SilentlyContinue)) {
            $crateName = $dir.Name
            [void]$allCrates.Add($crateName)
            $tomlPath = Join-Path $dir.FullName "Cargo.toml"
            if (-not (Test-Path -LiteralPath $tomlPath -PathType Leaf)) { continue }
            $raw = Get-Content -LiteralPath $tomlPath -Raw -ErrorAction SilentlyContinue
            if (-not $raw) { continue }
            foreach ($m in [regex]::Matches($raw, '(?m)^\s*(bcm-[a-z0-9-]+)\b')) {
                $depName = $m.Groups[1].Value
                if ($depName -eq $crateName) { continue }
                if (-not $reverseDeps.ContainsKey($depName)) {
                    $reverseDeps[$depName] = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
                }
                [void]$reverseDeps[$depName].Add($crateName)
            }
        }
    }

    $affected = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
    $queue = [System.Collections.Generic.Queue[string]]::new()
    foreach ($cr in $ChangedCrates) {
        if ([string]::IsNullOrWhiteSpace($cr)) { continue }
        $trimmed = $cr.Trim()
        if ($affected.Add($trimmed)) {
            $queue.Enqueue($trimmed)
        }
    }

    while ($queue.Count -gt 0) {
        $cur = $queue.Dequeue()
        if ($reverseDeps.ContainsKey($cur)) {
            foreach ($parent in $reverseDeps[$cur]) {
                if ($affected.Add($parent)) {
                    $queue.Enqueue($parent)
                }
            }
        }
    }

    return @($affected | Sort-Object)
}
