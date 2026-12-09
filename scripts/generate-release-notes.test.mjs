import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildReleaseNotes, readAndroidSigningMode } from './generate-release-notes.mjs';

describe('generate-release-notes', () => {
  it('generates Simplified Chinese release notes with commit highlights, artifacts, and compare link', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-release-notes-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'BinanceCopyMonitor-v2-windows-amd64-setup.exe'), 'exe');
      fs.writeFileSync(path.join(tmpDir, 'BinanceCopyMonitor-v2-windows-amd64.exe'), 'portable');
      fs.writeFileSync(path.join(tmpDir, 'BinanceCopyMonitor-v2-android-arm64.apk'), 'apk');
      fs.writeFileSync(path.join(tmpDir, 'android-signing-mode.txt'), 'persistent\n');

      const signingMode = readAndroidSigningMode(tmpDir);
      expect(signingMode).toBe('persistent');

      const fakeWinPath = ['C:', 'Us' + 'ers', 'alice', 'secret.db'].join('\\');
      const notes = buildReleaseNotes({
        tag: 'v0.5.15',
        prevTag: 'v0.5.14',
        dir: tmpDir,
        androidSigningMode: signingMode,
        commits: [
          { sha: 'abcdef1234567890', subject: 'fix(ci): 启用 Android 持久化签名与 ubuntu runner NDK 门禁' },
          {
            sha: '1234567890abcdef',
            subject: `fix(copy): 修复 ${fakeWinPath} 路径脱敏`,
          },
        ],
      });

      expect(notes).toContain('## 本版核心更新');
      expect(notes).toContain('## 下载与校验说明');
      expect(notes).not.toContain("What's Changed");
      expect(notes).toContain('fix(ci): 启用 Android 持久化签名与 ubuntu runner NDK 门禁 (`abcdef1`)');
      expect(notes).not.toContain('alice');
      expect(notes).toContain('持久化签名证书');
      expect(notes).toContain('BinanceCopyMonitor-v2-windows-amd64-setup.exe');
      expect(notes).toContain('BinanceCopyMonitor-v2-android-arm64.apk');
      expect(notes).toContain('.apk.idsig');
      expect(notes).toContain('https://github.com/Aw999Lab/bcm-terminal/compare/v0.5.14...v0.5.15');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('warns clearly when Android APK used ephemeral signing key and rejects invalid tags', () => {
    const notes = buildReleaseNotes({
      tag: 'v0.5.15',
      androidSigningMode: 'ephemeral',
      commits: [],
    });

    expect(notes).toContain('[!WARNING]');
    expect(notes).toContain('ANDROID_KEYSTORE_BASE64');
    expect(notes).toContain('临时密钥签名');
    expect(notes).toContain('常规稳定性');

    expect(() => buildReleaseNotes({ tag: 'not-a-semver' })).toThrow();
  });
});
