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
});
