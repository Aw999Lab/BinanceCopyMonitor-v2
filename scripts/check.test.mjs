import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const CHECK_PS1 = path.join(SCRIPTS_DIR, 'check.ps1');
const CHECK_ENV_PS1 = path.join(SCRIPTS_DIR, 'lib', 'check-env.ps1');
const isWindows = process.platform === 'win32';

function resolvePwsh() {
  const preferred = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
  if (fs.existsSync(preferred)) return preferred;
  const probe = spawnSync('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], {
    encoding: 'utf8',
    timeout: 5000,
  });
  if (probe.status === 0) return 'pwsh';
  return 'powershell';
}

function escapePsSingleQuote(value) {
  return String(value).replace(/'/g, "''");
}

function runGit(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function initGitRepoWithCommit(repoDir, files = {}) {
  fs.mkdirSync(repoDir, { recursive: true });
  runGit(repoDir, ['init', '-b', 'main']);
  runGit(repoDir, ['config', 'user.email', 'test@example.com']);
  runGit(repoDir, ['config', 'user.name', 'Test User']);
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = path.join(repoDir, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, 'utf8');
  }
  runGit(repoDir, ['add', '.']);
  runGit(repoDir, ['commit', '-m', 'init']);
}

function createCheckStubFiles() {
  const pkgJson = JSON.stringify(
    {
      name: 'bcm-check-test',
      private: true,
      scripts: {
        typecheck: "node -e \"console.log('CHILD_TARGET=' + (process.env.CARGO_TARGET_DIR || '<EMPTY>') + ' CHILD_JOBS=' + (process.env.CARGO_BUILD_JOBS || '<EMPTY>'))\"",
        test: 'node -e "process.exit(0)"',
        build: 'node -e "process.exit(0)"',
      },
    },
    null,
    2,
  );
  return {
    'package.json': pkgJson,
    'scripts/check.ps1': fs.readFileSync(CHECK_PS1, 'utf8'),
    'scripts/check-invariants.mjs': fs.readFileSync(path.join(SCRIPTS_DIR, 'check-invariants.mjs'), 'utf8'),
    'scripts/lib/check-env.ps1': fs.readFileSync(CHECK_ENV_PS1, 'utf8'),
    'scripts/dogfood/lib/redact.test.mjs': 'process.exit(0);\n',
    'src-tauri/.gitkeep': '',
  };
}

function makeTmpBase(prefix) {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

describe.skipIf(!isWindows)('scripts/check.ps1 shared CARGO_TARGET_DIR resolution', () => {
  it('returns empty for main repo and resolves shared src-tauri/target for worktrees including spaces/Unicode paths regardless of PWD', () => {
    const tmpBase = makeTmpBase('bcm-check-env-');
    try {
      const mainRepo = path.join(tmpBase, '测试 目录', 'main repo');
      initGitRepoWithCommit(mainRepo, {
        'README.md': 'main\n',
        'src-tauri/.gitkeep': '',
      });

      const nestedWt = path.join(mainRepo, '.worktrees', 'issue-256');
      runGit(mainRepo, ['worktree', 'add', '-b', 'fix/issue-256', nestedWt]);

      const siblingWt = path.join(tmpBase, 'sibling wt');
      runGit(mainRepo, ['worktree', 'add', '-b', 'fix/sibling', siblingWt]);

      const nonGitDir = path.join(tmpBase, 'not-a-repo');
      fs.mkdirSync(nonGitDir, { recursive: true });

      const expectedShared = path.join(mainRepo, 'src-tauri', 'target');
      const psCmd = `
        $ErrorActionPreference = 'Stop';
        . '${escapePsSingleQuote(CHECK_ENV_PS1)}';
        Set-Location '${escapePsSingleQuote(nonGitDir)}';
        $rMain = Resolve-SharedCargoTargetDir -RepoRoot '${escapePsSingleQuote(mainRepo)}' -CurrentTargetDir '';
        $rNested = Resolve-SharedCargoTargetDir -RepoRoot '${escapePsSingleQuote(nestedWt)}\\' -CurrentTargetDir '';
        $rSibling = Resolve-SharedCargoTargetDir -RepoRoot '${escapePsSingleQuote(siblingWt)}' -CurrentTargetDir '';
        $global:LASTEXITCODE = 7;
        $rPreset = Resolve-SharedCargoTargetDir -RepoRoot '${escapePsSingleQuote(nestedWt)}' -CurrentTargetDir 'D:\\custom-target';
        $codeAfterPreset = $LASTEXITCODE;
        $rNonGit = Resolve-SharedCargoTargetDir -RepoRoot '${escapePsSingleQuote(nonGitDir)}' -CurrentTargetDir '';
        $codeAfterNonGit = $LASTEXITCODE;
        [pscustomobject]@{
          main = $rMain
          nested = $rNested
          sibling = $rSibling
          preset = $rPreset
          codeAfterPreset = $codeAfterPreset
          nonGit = $rNonGit
          codeAfterNonGit = $codeAfterNonGit
        } | ConvertTo-Json -Compress
      `;

      const res = spawnSync(resolvePwsh(), ['-NoProfile', '-Command', psCmd], {
        encoding: 'utf8',
        timeout: 25000,
      });

      expect(res.status, res.stderr || res.stdout).toBe(0);
      const parsed = JSON.parse((res.stdout || '').trim());
      expect(parsed.main).toBeNull();
      expect(parsed.nested).toBe(expectedShared);
      expect(parsed.sibling).toBe(expectedShared);
      expect(parsed.preset).toBeNull();
      expect(parsed.codeAfterPreset).toBe(0);
      expect(parsed.nonGit).toBeNull();
      expect(parsed.codeAfterNonGit).toBe(0);
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  }, 60000);

  it('handles non-git dirs under Windows PowerShell 5.1 ErrorActionPreference=Stop and missing git in PATH', () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-check-ps51-'));
    try {
      const nonGitDir = path.join(tmpBase, 'plain-dir');
      fs.mkdirSync(nonGitDir, { recursive: true });

      const noGitEnv = { ...process.env, PATH: '' };
      const noGitCmd = `
        $ErrorActionPreference = 'Stop';
        . '${escapePsSingleQuote(CHECK_ENV_PS1)}';
        $r = Resolve-SharedCargoTargetDir -RepoRoot '${escapePsSingleQuote(nonGitDir)}' -CurrentTargetDir '';
        [pscustomobject]@{ res = $r; code = $LASTEXITCODE } | ConvertTo-Json -Compress
      `;
      const noGitRes = spawnSync(resolvePwsh(), ['-NoProfile', '-Command', noGitCmd], {
        encoding: 'utf8',
        env: noGitEnv,
        timeout: 20000,
      });
      expect(noGitRes.status, noGitRes.stderr || noGitRes.stdout).toBe(0);
      expect(JSON.parse((noGitRes.stdout || '').trim())).toEqual({ res: null, code: 0 });

      const winPs = spawnSync('powershell.exe', ['-NoProfile', '-Command', noGitCmd], {
        encoding: 'utf8',
        timeout: 20000,
      });
      if (!winPs.error) {
        expect(winPs.status, winPs.stderr || winPs.stdout).toBe(0);
        expect(JSON.parse((winPs.stdout || '').trim())).toEqual({ res: null, code: 0 });
      }
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  }, 60000);

  it('ignores bare-repo worktrees (including bare dirs named .git) instead of pointing CARGO_TARGET_DIR outside the repo', () => {
    const tmpBase = makeTmpBase('bcm-check-bare-');
    try {
      const seedRepo = path.join(tmpBase, 'seed');
      initGitRepoWithCommit(seedRepo, createCheckStubFiles());

      const bareRepo = path.join(tmpBase, 'bare-container', '.git');
      fs.mkdirSync(path.dirname(bareRepo), { recursive: true });
      execFileSync('git', ['clone', '--bare', seedRepo, bareRepo], { stdio: 'pipe' });

      const bareWt = path.join(tmpBase, 'bare-wt');
      runGit(bareRepo, ['worktree', 'add', '-b', 'wt-bare', bareWt]);

      const cleanEnv = { ...process.env };
      delete cleanEnv.CARGO_TARGET_DIR;
      delete cleanEnv.CARGO_BUILD_JOBS;
      delete cleanEnv.BCM_VITEST_MAX_WORKERS;
      delete cleanEnv.BCM_BG_THROTTLE;

      const res = spawnSync(
        resolvePwsh(),
        ['-NoProfile', '-File', path.join(bareWt, 'scripts', 'check.ps1'), '-SkipRust'],
        { encoding: 'utf8', env: cleanEnv, timeout: 45000 },
      );

      const combined = `${res.stdout || ''}\n${res.stderr || ''}`;
      expect(res.status, combined).toBe(0);
      expect(combined).toContain('CHILD_TARGET=<EMPTY>');
      expect(combined).not.toContain('Auto-reusing shared CARGO_TARGET_DIR');
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  }, 60000);

  it('end-to-end: scripts/check.ps1 sets shared CARGO_TARGET_DIR in worktree, restores caller env, skips in main, and respects caller override', () => {
    const tmpBase = makeTmpBase('bcm-check-e2e-');
    try {
      const mainRepo = path.join(tmpBase, 'repo-main');
      initGitRepoWithCommit(mainRepo, createCheckStubFiles());

      const worktreeRepo = path.join(mainRepo, '.worktrees', 'issue-256');
      runGit(mainRepo, ['worktree', 'add', '-b', 'fix/issue-256', worktreeRepo]);

      const expectedShared = path.join(mainRepo, 'src-tauri', 'target');
      const cleanEnv = { ...process.env };
      delete cleanEnv.CARGO_TARGET_DIR;
      delete cleanEnv.CARGO_BUILD_JOBS;
      delete cleanEnv.BCM_VITEST_MAX_WORKERS;
      delete cleanEnv.BCM_BG_THROTTLE;

      const mainRes = spawnSync(
        resolvePwsh(),
        ['-NoProfile', '-File', path.join(mainRepo, 'scripts', 'check.ps1'), '-SkipRust'],
        { encoding: 'utf8', env: cleanEnv, timeout: 45000 },
      );
      const mainOut = `${mainRes.stdout || ''}\n${mainRes.stderr || ''}`;
      expect(mainRes.status, mainOut).toBe(0);
      expect(mainOut).toContain('CHILD_TARGET=<EMPTY>');
      expect(mainOut).not.toContain('Auto-reusing shared CARGO_TARGET_DIR');

      const wtCheckScript = path.join(worktreeRepo, 'scripts', 'check.ps1');
      const wtInvokeAndRestoreCmd = `
        Remove-Item Env:CARGO_TARGET_DIR -ErrorAction SilentlyContinue;
        & '${escapePsSingleQuote(wtCheckScript)}' -SkipRust;
        $exit = $LASTEXITCODE;
        $afterExists = Test-Path Env:CARGO_TARGET_DIR;
        Write-Output "AFTER_EXISTS=$afterExists";
        exit $exit
      `;
      const wtRes = spawnSync(resolvePwsh(), ['-NoProfile', '-Command', wtInvokeAndRestoreCmd], {
        encoding: 'utf8',
        env: cleanEnv,
        timeout: 45000,
      });
      const wtOut = `${wtRes.stdout || ''}\n${wtRes.stderr || ''}`;
      expect(wtRes.status, wtOut).toBe(0);
      expect(wtOut).toContain(`Auto-reusing shared CARGO_TARGET_DIR: ${expectedShared}`);
      expect(wtOut).toContain(`CHILD_TARGET=${expectedShared}`);
      expect(wtOut).toContain('CHILD_JOBS=2');
      expect(wtOut).toContain('AFTER_EXISTS=False');

      const customTarget = path.join(tmpBase, 'custom-target');
      const presetRes = spawnSync(
        resolvePwsh(),
        ['-NoProfile', '-File', wtCheckScript, '-SkipRust'],
        {
          encoding: 'utf8',
          env: { ...cleanEnv, CARGO_TARGET_DIR: customTarget },
          timeout: 45000,
        },
      );
      const presetOut = `${presetRes.stdout || ''}\n${presetRes.stderr || ''}`;
      expect(presetRes.status, presetOut).toBe(0);
      expect(presetOut).toContain(`CHILD_TARGET=${customTarget}`);
      expect(presetOut).not.toContain('Auto-reusing shared CARGO_TARGET_DIR');
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  }, 90000);

  it('deduplicates tsc --noEmit by preferring build:vite in check.ps1 and propagates step failures (#308)', () => {
    const tmpBase = makeTmpBase('bcm-check-dedup-');
    try {
      const markerDir = path.join(tmpBase, 'markers');
      fs.mkdirSync(markerDir, { recursive: true });
      const pkg = {
        name: 'bcm-check-dedup',
        private: true,
        scripts: {
          typecheck: `node -e "require('fs').appendFileSync('${markerDir.replace(/\\/g, '\\\\')}/runs.txt', 'typecheck\\n')"`,
          test: `node -e "require('fs').appendFileSync('${markerDir.replace(/\\/g, '\\\\')}/runs.txt', 'test\\n')"`,
          build: `node -e "require('fs').appendFileSync('${markerDir.replace(/\\/g, '\\\\')}/runs.txt', 'build-with-tsc\\n')"`,
          'build:vite': `node -e "require('fs').appendFileSync('${markerDir.replace(/\\/g, '\\\\')}/runs.txt', 'build:vite\\n')"`,
        },
      };
      const mainRepo = path.join(tmpBase, 'repo');
      initGitRepoWithCommit(mainRepo, {
        ...createCheckStubFiles(),
        'package.json': JSON.stringify(pkg, null, 2),
      });

      const res = spawnSync(
        resolvePwsh(),
        ['-NoProfile', '-File', path.join(mainRepo, 'scripts', 'check.ps1'), '-SkipRust'],
        { encoding: 'utf8', timeout: 45000 },
      );
      const out = `${res.stdout || ''}\n${res.stderr || ''}`;
      expect(res.status, out).toBe(0);
      const ran = fs.readFileSync(path.join(markerDir, 'runs.txt'), 'utf8').trim().split(/\r?\n/).sort();
      expect(ran).toEqual(['build:vite', 'test', 'typecheck']);

      // Failure in typecheck must still fail check.ps1 even when test & build:vite succeed
      const origTypecheck = pkg.scripts.typecheck;
      pkg.scripts.typecheck = 'node -e "process.exit(3)"';
      fs.writeFileSync(path.join(mainRepo, 'package.json'), JSON.stringify(pkg, null, 2), 'utf8');
      const failRes = spawnSync(
        resolvePwsh(),
        ['-NoProfile', '-File', path.join(mainRepo, 'scripts', 'check.ps1'), '-SkipRust'],
        { encoding: 'utf8', timeout: 45000 },
      );
      expect(failRes.status).toBe(3);

      // Failure in build:vite while typecheck succeeds must fail under both pwsh and Windows PowerShell 5.1
      pkg.scripts.typecheck = origTypecheck;
      pkg.scripts['build:vite'] = 'node -e "process.exit(4)"';
      fs.writeFileSync(path.join(mainRepo, 'package.json'), JSON.stringify(pkg, null, 2), 'utf8');
      const buildFailRes = spawnSync(
        resolvePwsh(),
        ['-NoProfile', '-File', path.join(mainRepo, 'scripts', 'check.ps1'), '-SkipRust'],
        { encoding: 'utf8', timeout: 45000 },
      );
      expect(buildFailRes.status).toBe(4);

      const winPsBuildFail = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-File', path.join(mainRepo, 'scripts', 'check.ps1'), '-SkipRust'],
        { encoding: 'utf8', timeout: 45000 },
      );
      if (!winPsBuildFail.error) {
        expect(winPsBuildFail.status).toBe(4);
      }
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  }, 60000);

  it('resolves SCCACHE_BASEDIRS for linked worktrees and wires Resolve-RustAffectedCrates into -Fast', () => {
    const tmpBase = makeTmpBase('bcm-check-sccache-');
    try {
      const mainRepo = path.join(tmpBase, 'repo-main');
      initGitRepoWithCommit(mainRepo, {
        'README.md': 'main\n',
        'src-tauri/.gitkeep': '',
      });
      const wtRepo = path.join(mainRepo, '.worktrees', 'issue-999');
      runGit(mainRepo, ['worktree', 'add', '-b', 'fix/issue-999', wtRepo]);

      const psCmd = `
        $ErrorActionPreference = 'Stop';
        . '${escapePsSingleQuote(CHECK_ENV_PS1)}';
        $bMain = Resolve-SccacheBaseDirs -RepoRoot '${escapePsSingleQuote(mainRepo)}' -CurrentBaseDirs '';
        $bWt = Resolve-SccacheBaseDirs -RepoRoot '${escapePsSingleQuote(wtRepo)}' -CurrentBaseDirs '';
        $bPreset = Resolve-SccacheBaseDirs -RepoRoot '${escapePsSingleQuote(wtRepo)}' -CurrentBaseDirs 'D:\\preset';
        [pscustomobject]@{ main = $bMain; wt = $bWt; preset = $bPreset } | ConvertTo-Json -Compress
      `;
      const res = spawnSync(resolvePwsh(), ['-NoProfile', '-Command', psCmd], {
        encoding: 'utf8',
        timeout: 20000,
      });
      expect(res.status, res.stderr || res.stdout).toBe(0);
      const parsed = JSON.parse((res.stdout || '').trim());
      expect(parsed.main).toBeNull();
      expect(parsed.wt).toBe(`${wtRepo}${path.delimiter}${mainRepo}`);
      expect(parsed.preset).toBeNull();

      const checkPs1Text = fs.readFileSync(CHECK_PS1, 'utf8');
      expect(checkPs1Text).toContain('Resolve-RustAffectedCrates');
      expect(checkPs1Text).toContain('Resolve-SccacheBaseDirs');
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  }, 30000);

  it('computes transitive reverse crate dependencies for -Fast so non-leaf crates test downstream dependents (#347)', () => {
    const psCmd = `
      $ErrorActionPreference = 'Stop';
      . '${escapePsSingleQuote(CHECK_ENV_PS1)}';
      $repo = '${escapePsSingleQuote(path.resolve(SCRIPTS_DIR, '..'))}';
      $anom = @(Resolve-RustAffectedCrates -RepoRoot $repo -ChangedCrates @('bcm-anomaly')) -join ',';
      $strat = @(Resolve-RustAffectedCrates -RepoRoot $repo -ChangedCrates @('bcm-strategy')) -join ',';
      $app = @(Resolve-RustAffectedCrates -RepoRoot $repo -ChangedCrates @('bcm-app')) -join ',';
      "$anom|$strat|$app"
    `;
    const res = spawnSync(resolvePwsh(), ['-NoProfile', '-Command', psCmd], {
      encoding: 'utf8',
      timeout: 15000,
    });
    expect(res.status, res.stderr || res.stdout).toBe(0);
    const [anom, strat, app] = (res.stdout || '').trim().split('|');
    expect(anom.split(',')).toEqual([
      'bcm-anomaly',
      'bcm-app',
      'bcm-binance',
      'bcm-notify',
      'bcm-storage',
      'bcm-strategy',
    ]);
    expect(strat.split(',')).toEqual(['bcm-app', 'bcm-strategy']);
    expect(app.split(',')).toEqual(['bcm-app']);
  });
});

describe('cross-platform scripts/check.ps1 hygiene (#443)', () => {
  it('uses cross-platform CARGO_HOME/HOME PATH injection without duplicate sccache backup or backslash Join-Path', () => {
    const checkPs1 = fs.readFileSync(CHECK_PS1, 'utf8');
    expect(checkPs1).not.toContain('$env:USERPROFILE\\.cargo\\bin;');
    expect(checkPs1).toContain('PathSeparator');
    expect(checkPs1).not.toMatch(/Join-Path\s+[^\r\n]*\\[^\r\n]*["']/);
    expect(checkPs1.match(/\$hadSccacheBaseDirs\s*=/g) || []).toHaveLength(1);
    expect(checkPs1.match(/if\s*\(\$hadSccacheBaseDirs\)/g) || []).toHaveLength(1);
  });
});
