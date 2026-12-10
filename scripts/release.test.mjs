import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const RELEASE_PS1 = path.join(SCRIPTS_DIR, 'release.ps1');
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

function makeTmpBase(prefix) {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function runGit(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function copyReleaseScriptsInto(repoDir) {
  const scriptsDir = path.join(repoDir, 'scripts');
  fs.mkdirSync(scriptsDir, { recursive: true });
  fs.copyFileSync(RELEASE_PS1, path.join(scriptsDir, 'release.ps1'));
}

function setupTempOriginAndMain(tmpBase) {
  const bareOrigin = path.join(tmpBase, 'origin.git');
  fs.mkdirSync(bareOrigin, { recursive: true });
  runGit(bareOrigin, ['init', '--bare', '-b', 'main']);

  const mainRepo = path.join(tmpBase, 'main-repo');
  fs.mkdirSync(mainRepo, { recursive: true });
  runGit(mainRepo, ['init', '-b', 'main']);
  runGit(mainRepo, ['config', 'user.email', 'test@example.com']);
  runGit(mainRepo, ['config', 'user.name', 'Test User']);
  copyReleaseScriptsInto(mainRepo);
  fs.writeFileSync(path.join(mainRepo, 'README.md'), 'init\n', 'utf8');
  runGit(mainRepo, ['add', '.']);
  runGit(mainRepo, ['commit', '-m', 'init']);
  runGit(mainRepo, ['remote', 'add', 'origin', bareOrigin]);
  runGit(mainRepo, ['push', '-u', 'origin', 'main']);

  const stubBin = path.join(tmpBase, 'stub-bin');
  fs.mkdirSync(stubBin, { recursive: true });
  const ghCmd = path.join(stubBin, 'gh.cmd');
  fs.writeFileSync(
    ghCmd,
    '@echo off\r\necho [{"status":"completed","conclusion":"success","url":"https://example.invalid/run/1"}]\r\nexit /b 0\r\n',
    'utf8',
  );

  return { bareOrigin, mainRepo, stubBin };
}

function runReleaseScript(workDir, tag, stubBin, shellExe = resolvePwsh()) {
  const env = { ...process.env };
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'PATH';
  env[pathKey] = `${stubBin}${path.delimiter}${env[pathKey] || ''}`;
  return spawnSync(
    shellExe,
    ['-NoProfile', '-File', path.join(workDir, 'scripts', 'release.ps1'), '-Tag', tag],
    {
      cwd: workDir,
      env,
      encoding: 'utf8',
      timeout: 30000,
    },
  );
}

describe.skipIf(!isWindows)('scripts/release.ps1 branch, detached HEAD, and worktree checks (#401)', () => {
  it('allows cutting a release tag from a clean detached HEAD worktree on origin/main and ancestor commits', () => {
    const tmpBase = makeTmpBase('bcm-release-detached-');
    try {
      const { bareOrigin, mainRepo, stubBin } = setupTempOriginAndMain(tmpBase);

      fs.writeFileSync(path.join(mainRepo, 'README.md'), 'init\nsecond\n', 'utf8');
      runGit(mainRepo, ['add', 'README.md']);
      runGit(mainRepo, ['commit', '-m', 'second']);
      runGit(mainRepo, ['push', 'origin', 'main']);

      const firstSha = runGit(mainRepo, ['rev-list', '--max-parents=0', 'HEAD']);
      const detachedWt = path.join(tmpBase, 'wt-detached-head');
      runGit(mainRepo, ['worktree', 'add', '--detach', detachedWt, 'origin/main']);

      const resAtHead = runReleaseScript(detachedWt, 'v0.9.1', stubBin);
      const outHead = `${resAtHead.stdout || ''}\n${resAtHead.stderr || ''}`;
      expect(resAtHead.status, outHead).toBe(0);
      expect(runGit(bareOrigin, ['tag', '-l', 'v0.9.1'])).toBe('v0.9.1');

      // Re-tagging the same HEAD must be refused
      const alreadyTaggedRes = runReleaseScript(detachedWt, 'v0.9.2', stubBin);
      const alreadyTaggedOut = `${alreadyTaggedRes.stdout || ''}\n${alreadyTaggedRes.stderr || ''}`
        .replace(/\r?\n\s*\|\s*/g, ' ')
        .replace(/\s+/g, ' ');
      expect(alreadyTaggedRes.status).not.toBe(0);
      expect(alreadyTaggedOut).toContain('is already tagged with');

      // Tagging an older ancestor while v0.9.1 already exists on a descendant must be refused
      const detachedAncestorWt = path.join(tmpBase, 'wt-detached-ancestor');
      runGit(mainRepo, ['worktree', 'add', '--detach', detachedAncestorWt, firstSha]);

      const blockedByNewerTag = runReleaseScript(detachedAncestorWt, 'v0.9.0', stubBin);
      const blockedOut = `${blockedByNewerTag.stdout || ''}\n${blockedByNewerTag.stderr || ''}`
        .replace(/\r?\n\s*\|\s*/g, ' ')
        .replace(/\s+/g, ' ');
      expect(blockedByNewerTag.status).not.toBe(0);
      expect(blockedOut).toContain('newer release tag(s) already exist');

      // Remove v0.9.1 so ancestor commit becomes eligible for v0.9.0
      runGit(bareOrigin, ['tag', '-d', 'v0.9.1']);
      runGit(mainRepo, ['tag', '-d', 'v0.9.1']);

      const resAtAncestor = runReleaseScript(detachedAncestorWt, 'v0.9.0', stubBin);
      const outAncestor = `${resAtAncestor.stdout || ''}\n${resAtAncestor.stderr || ''}`;
      expect(resAtAncestor.status, outAncestor).toBe(0);
      expect(runGit(bareOrigin, ['tag', '-l', 'v0.9.0'])).toBe('v0.9.0');

      // Trying to reuse an existing tag name v0.9.0 on the newer untagged origin/main HEAD must be refused
      const duplicateTagRes = runReleaseScript(detachedWt, 'v0.9.0', stubBin);
      const duplicateTagOut = `${duplicateTagRes.stdout || ''}\n${duplicateTagRes.stderr || ''}`
        .replace(/\r?\n\s*\|\s*/g, ' ')
        .replace(/\s+/g, ' ');
      expect(duplicateTagRes.status).not.toBe(0);
      expect(duplicateTagOut).toContain("tag 'v0.9.0' already exists");
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  }, 60000);

  it('refuses dirty working tree, non-main named branches, and non-ancestor detached HEAD commits', () => {
    const tmpBase = makeTmpBase('bcm-release-guards-');
    try {
      const { bareOrigin, mainRepo, stubBin } = setupTempOriginAndMain(tmpBase);

      // 1) Non-main feature branch (even if pointing to origin/main) must be rejected
      const featureWt = path.join(tmpBase, 'wt-feature');
      runGit(mainRepo, ['worktree', 'add', '-b', 'fix/issue-999', featureWt, 'origin/main']);
      const featureRes = runReleaseScript(featureWt, 'v0.9.2', stubBin);
      const featureOut = `${featureRes.stdout || ''}\n${featureRes.stderr || ''}`;
      expect(featureRes.status).not.toBe(0);
      expect(featureOut).toContain("current branch is 'fix/issue-999'");

      // 2) Dirty detached HEAD worktree must be rejected
      const dirtyWt = path.join(tmpBase, 'wt-dirty');
      runGit(mainRepo, ['worktree', 'add', '--detach', dirtyWt, 'origin/main']);
      fs.writeFileSync(path.join(dirtyWt, 'untracked.txt'), 'dirty\n', 'utf8');
      const dirtyRes = runReleaseScript(dirtyWt, 'v0.9.3', stubBin);
      const dirtyOut = `${dirtyRes.stdout || ''}\n${dirtyRes.stderr || ''}`;
      expect(dirtyRes.status).not.toBe(0);
      expect(dirtyOut).toContain('working tree is not clean');

      // 3) Detached HEAD at a commit NOT in origin/main ancestry must be rejected
      const unmergedWt = path.join(tmpBase, 'wt-unmerged');
      runGit(mainRepo, ['worktree', 'add', '--detach', unmergedWt, 'origin/main']);
      fs.writeFileSync(path.join(unmergedWt, 'extra.txt'), 'unmerged\n', 'utf8');
      runGit(unmergedWt, ['add', 'extra.txt']);
      runGit(unmergedWt, ['commit', '-m', 'unmerged commit']);
      const unmergedRes = runReleaseScript(unmergedWt, 'v0.9.4', stubBin);
      const unmergedOut = `${unmergedRes.stdout || ''}\n${unmergedRes.stderr || ''}`
        .replace(/\r?\n\s*\|\s*/g, ' ')
        .replace(/\s+/g, ' ');
      expect(unmergedRes.status).not.toBe(0);
      expect(unmergedOut).toContain('is not an ancestor of origin/main');

      expect(runGit(bareOrigin, ['tag', '-l'])).toBe('');
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  }, 60000);
});
