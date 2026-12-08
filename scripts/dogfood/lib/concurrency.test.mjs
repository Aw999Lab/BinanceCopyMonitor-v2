import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const LIB_DIR = path.dirname(fileURLToPath(import.meta.url));
const DOGFOOD_DIR = path.resolve(LIB_DIR, '..');
const isWindows = process.platform === 'win32';

function resolvePwsh() {
  const preferred = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
  if (fs.existsSync(preferred)) return preferred;
  return 'pwsh';
}

describe.skipIf(!isWindows)('dogfood PowerShell dependency pre-flight', () => {
  it('detects missing playwright-core and exits 2 (BLOCKED) instead of filing a false P0 launch-smoke failure', () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-smoke-dep-'));
    try {
      const tmpLib = path.join(tmpRepo, 'scripts', 'dogfood', 'lib');
      fs.mkdirSync(tmpLib, { recursive: true });
      fs.copyFileSync(
        path.join(DOGFOOD_DIR, 'launch-smoke.ps1'),
        path.join(tmpRepo, 'scripts', 'dogfood', 'launch-smoke.ps1'),
      );
      fs.copyFileSync(path.join(LIB_DIR, 'concurrency.ps1'), path.join(tmpLib, 'concurrency.ps1'));
      fs.copyFileSync(path.join(LIB_DIR, 'check-cdp.mjs'), path.join(tmpLib, 'check-cdp.mjs'));
      fs.copyFileSync(path.join(LIB_DIR, 'cdp.mjs'), path.join(tmpLib, 'cdp.mjs'));

      const dummyExe = path.join(tmpRepo, 'binance-copy-monitor.exe');
      fs.writeFileSync(dummyExe, 'not-a-real-binary', 'utf8');

      const res = spawnSync(
        resolvePwsh(),
        [
          '-NoProfile',
          '-File',
          path.join(tmpRepo, 'scripts', 'dogfood', 'launch-smoke.ps1'),
          '-Exe',
          dummyExe,
          '-Seconds',
          '1',
          '-Port',
          '19333',
          '-Sandbox',
        ],
        {
          encoding: 'utf8',
          env: { ...process.env, BCM_DOGFOOD_NO_NPM_INSTALL: '1' },
          timeout: 20000,
        },
      );

      const combined = `${res.stdout || ''}\n${res.stderr || ''}`;
      expect(res.status).toBe(2);
      expect(combined).toMatch(/playwright-core/i);
      expect(combined).toMatch(/BLOCKED/i);
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('resolves playwright-core from main repo root when invoked inside a .worktrees/<slug> directory', () => {
    const tmpMain = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-wt-dep-'));
    try {
      const pwPkg = path.join(tmpMain, 'node_modules', 'playwright-core', 'package.json');
      fs.mkdirSync(path.dirname(pwPkg), { recursive: true });
      fs.writeFileSync(pwPkg, '{"name":"playwright-core"}', 'utf8');
      const worktreeRoot = path.join(tmpMain, '.worktrees', 'issue-60');
      fs.mkdirSync(worktreeRoot, { recursive: true });

      const scriptPath = path.join(LIB_DIR, 'concurrency.ps1');
      const psCmd = `. '${scriptPath}'; $ok = Ensure-DogfoodNodeDeps -RepoRoot '${worktreeRoot}'; if ($ok) { 'OK' } else { 'FAIL' }`;
      const res = spawnSync(resolvePwsh(), ['-NoProfile', '-Command', psCmd], {
        encoding: 'utf8',
        env: { ...process.env, BCM_DOGFOOD_NO_NPM_INSTALL: '1' },
        timeout: 15000,
      });

      expect(res.status).toBe(0);
      expect((res.stdout || '').trim()).toBe('OK');
    } finally {
      fs.rmSync(tmpMain, { recursive: true, force: true });
    }
  });

  it('classifies scripts/release.ps1 and ensure-sandbox.ps1 as concurrent dogfood processes', () => {
    const scriptPath = path.join(LIB_DIR, 'concurrency.ps1');
    const psCmd = `
      . '${scriptPath}';
      $hits = @(
        (Test-DogfoodProcessCommandLine 'pwsh -File scripts/release.ps1 -Tag v0.4.8'),
        (Test-DogfoodProcessCommandLine 'pwsh -File scripts\\dogfood\\ensure-sandbox.ps1'),
        (Test-DogfoodProcessCommandLine 'pwsh -File scripts\\dogfood\\run.ps1'),
        (Test-DogfoodProcessCommandLine 'pwsh -File scripts\\other.ps1')
      );
      $hits -join ','
    `;
    const res = spawnSync(resolvePwsh(), ['-NoProfile', '-Command', psCmd], {
      encoding: 'utf8',
      timeout: 15000,
    });

    expect(res.status).toBe(0);
    expect((res.stdout || '').trim()).toBe('True,True,True,False');
  });

  it('rejects reusing a sandbox instance whose exe_path or port differs from the requested binary', () => {
    const scriptPath = path.join(LIB_DIR, 'concurrency.ps1');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-sandbox-match-'));
    try {
      const exeA = path.join(tmpDir, 'v0.4.7', 'binance-copy-monitor.exe');
      const exeB = path.join(tmpDir, 'v0.4.8-rc', 'binance-copy-monitor.exe');
      const psCmd = `
        . '${scriptPath}';
        $inst = [pscustomobject]@{ pid = 1234; port = 9333; exe_path = '${exeB}' };
        $same = Test-SandboxInstanceMatches -Instance $inst -ExePath '${exeB}' -Port 9333;
        $diffExe = Test-SandboxInstanceMatches -Instance $inst -ExePath '${exeA}' -Port 9333;
        $diffPort = Test-SandboxInstanceMatches -Instance $inst -ExePath '${exeB}' -Port 9334;
        "$same,$diffExe,$diffPort"
      `;
      const res = spawnSync(resolvePwsh(), ['-NoProfile', '-Command', psCmd], {
        encoding: 'utf8',
        timeout: 15000,
      });

      expect(res.status).toBe(0);
      expect((res.stdout || '').trim()).toBe('True,False,False');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('scopes Test-SandboxExePath strictly to dogfood-runs/bin and rejects user client paths', () => {
    const scriptPath = path.join(LIB_DIR, 'concurrency.ps1');
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-sandbox-exe-'));
    try {
      const sandboxExe = path.join(tmpRepo, 'dogfood-runs', 'bin', 'v0.5.3', 'binance-copy-monitor.exe');
      const userExe = path.join(tmpRepo, 'AppData', 'Local', 'Binance', 'binance-copy-monitor.exe');
      const psCmd = `
        . '${scriptPath}';
        $a = Test-SandboxExePath -ExecutablePath '${sandboxExe}' -RepoRoot '${tmpRepo}';
        $b = Test-SandboxExePath -ExecutablePath '${userExe}' -RepoRoot '${tmpRepo}';
        $c = Test-SandboxExePath -ExecutablePath '' -RepoRoot '${tmpRepo}';
        "$a,$b,$c"
      `;
      const res = spawnSync(resolvePwsh(), ['-NoProfile', '-Command', psCmd], {
        encoding: 'utf8',
        timeout: 15000,
      });

      expect(res.status).toBe(0);
      expect((res.stdout || '').trim()).toBe('True,False,False');
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('detects active vs expired .ai-user.lock via Test-AiUserLockActive', () => {
    const scriptPath = path.join(LIB_DIR, 'concurrency.ps1');
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-ai-lock-'));
    try {
      const aiDir = path.join(tmpRepo, 'dogfood-runs', 'ai-user');
      fs.mkdirSync(aiDir, { recursive: true });
      const lockFile = path.join(aiDir, '.ai-user.lock');

      const freshIso = new Date(Date.now() - 2 * 60 * 1000).toISOString();
      const staleIso = new Date(Date.now() - 40 * 60 * 1000).toISOString();

      const psCmd = `
        . '${scriptPath}';
        $missing = Test-AiUserLockActive -RepoRoot '${tmpRepo}' -MaxAgeMinutes 20;
        '{"conversationId":"conv-1","acquiredAtUtc":"${freshIso}"}' | Set-Content -LiteralPath '${lockFile}' -Encoding UTF8;
        $fresh = Test-AiUserLockActive -RepoRoot '${tmpRepo}' -MaxAgeMinutes 20;
        '{"conversationId":"conv-2","acquiredAtUtc":"${staleIso}"}' | Set-Content -LiteralPath '${lockFile}' -Encoding UTF8;
        $stale = Test-AiUserLockActive -RepoRoot '${tmpRepo}' -MaxAgeMinutes 20;
        'not-json' | Set-Content -LiteralPath '${lockFile}' -Encoding UTF8;
        $bad = Test-AiUserLockActive -RepoRoot '${tmpRepo}' -MaxAgeMinutes 20;
        "$missing,$fresh,$stale,$bad"
      `;
      const offlineEnv = { ...process.env };
      delete offlineEnv.ANTIGRAVITY_LS_ADDRESS;
      delete offlineEnv.ANTIGRAVITY_CSRF_TOKEN;
      const res = spawnSync(resolvePwsh(), ['-NoProfile', '-Command', psCmd], {
        encoding: 'utf8',
        env: offlineEnv,
        timeout: 15000,
      });

      expect(res.status).toBe(0);
      expect((res.stdout || '').trim()).toBe('False,True,False,False');
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('causes run.ps1 to exit 2 (BLOCKED) when .ai-user.lock is actively held', () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-run-ailock-'));
    try {
      const tmpLib = path.join(tmpRepo, 'scripts', 'dogfood', 'lib');
      const aiDir = path.join(tmpRepo, 'dogfood-runs', 'ai-user');
      fs.mkdirSync(tmpLib, { recursive: true });
      fs.mkdirSync(aiDir, { recursive: true });
      fs.copyFileSync(path.join(DOGFOOD_DIR, 'run.ps1'), path.join(tmpRepo, 'scripts', 'dogfood', 'run.ps1'));
      fs.copyFileSync(path.join(LIB_DIR, 'concurrency.ps1'), path.join(tmpLib, 'concurrency.ps1'));

      const freshIso = new Date().toISOString();
      fs.writeFileSync(
        path.join(aiDir, '.ai-user.lock'),
        JSON.stringify({ conversationId: 'conv-active', acquiredAtUtc: freshIso }),
        'utf8',
      );

      const offlineEnv = { ...process.env };
      delete offlineEnv.ANTIGRAVITY_LS_ADDRESS;
      delete offlineEnv.ANTIGRAVITY_CSRF_TOKEN;
      const res = spawnSync(
        resolvePwsh(),
        ['-NoProfile', '-File', path.join(tmpRepo, 'scripts', 'dogfood', 'run.ps1'), '-SkipInstall'],
        { encoding: 'utf8', env: offlineEnv, timeout: 15000 },
      );

      const combined = `${res.stdout || ''}\n${res.stderr || ''}`;
      expect(res.status).toBe(2);
      expect(combined).toMatch(/BLOCKED:.*ai-user\.lock/i);
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('waits and retries in ensure-sandbox.ps1 when launch-smoke exits 2 due to concurrent dogfood', () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-ensure-retry-'));
    try {
      const tmpLib = path.join(tmpRepo, 'scripts', 'dogfood', 'lib');
      const pwDir = path.join(tmpRepo, 'node_modules', 'playwright-core');
      fs.mkdirSync(tmpLib, { recursive: true });
      fs.mkdirSync(pwDir, { recursive: true });
      fs.writeFileSync(path.join(pwDir, 'package.json'), '{"name":"playwright-core"}', 'utf8');

      fs.copyFileSync(
        path.join(DOGFOOD_DIR, 'ensure-sandbox.ps1'),
        path.join(tmpRepo, 'scripts', 'dogfood', 'ensure-sandbox.ps1'),
      );
      fs.copyFileSync(path.join(LIB_DIR, 'concurrency.ps1'), path.join(tmpLib, 'concurrency.ps1'));

      const marker = path.join(tmpRepo, 'smoke-count.txt');
      fs.writeFileSync(
        path.join(tmpRepo, 'scripts', 'dogfood', 'launch-smoke.ps1'),
        `param([string]$Exe,[int]$Seconds,[int]$Port,[switch]$Sandbox)
$c = if (Test-Path '${marker}') { [int](Get-Content '${marker}' -Raw) } else { 0 }
$c++
Set-Content '${marker}' -Value "$c" -NoNewline
if ($c -eq 1) {
  Write-Host "BLOCKED: Concurrent dogfood/smoke process detected (PID=99999)."
  exit 2
}
Write-Host "LAUNCH SMOKE PASSED"
exit 0
`,
        'utf8',
      );
      fs.writeFileSync(
        path.join(tmpLib, 'check-cdp.mjs'),
        'process.exit(0);\n',
        'utf8',
      );
      const dummyExe = path.join(tmpRepo, 'binance-copy-monitor.exe');
      fs.writeFileSync(dummyExe, 'dummy', 'utf8');

      const res = spawnSync(
        resolvePwsh(),
        [
          '-NoProfile',
          '-File',
          path.join(tmpRepo, 'scripts', 'dogfood', 'ensure-sandbox.ps1'),
          '-Exe',
          dummyExe,
          '-Port',
          '19333',
          '-Seconds',
          '1',
          '-WaitConcurrentSeconds',
          '8',
          '-PollConcurrentSeconds',
          '1',
        ],
        { encoding: 'utf8', timeout: 45000 },
      );

      expect(res.status).toBe(0);
      expect(fs.readFileSync(marker, 'utf8')).toBe('2');
      expect(res.stdout || '').toContain('"sandbox":true');
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  }, 60000);
});
