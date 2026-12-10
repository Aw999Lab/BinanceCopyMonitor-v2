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

  it('filters noisy internal audit/scripts commits, caps displayed bullets at 30, and groups assets by platform (#286, #345)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-release-notes-grp-'));
    try {
      for (const name of [
        'BinanceCopyMonitor-v2-windows-amd64-setup.exe',
        'BinanceCopyMonitor-v2-darwin-arm64.dmg',
        'BinanceCopyMonitor-v2-linux-amd64.deb',
        'BinanceCopyMonitor-v2-android-arm64.apk',
      ]) {
        fs.writeFileSync(path.join(tmpDir, name), 'bin');
      }
      const commits = [
        { sha: '0000001', subject: 'chore(audit): 夜间自动体检记录' },
        { sha: '0000002', subject: 'perf(scripts): 优化内部脚本' },
        { sha: '0000003', subject: 'test: 补充单元测试' },
        { sha: '0000004', subject: 'ci(linux): 调整流水线' },
        { sha: '0000005', subject: 'docs(lessons): 更新游标' },
        { sha: '0000006', subject: 'docs,test,ui: 同步文档与截图' },
        { sha: '0000007', subject: 'refactor(core): 内部结构整理' },
        { sha: '0000008', subject: 'style: 代码格式化' },
        ...Array.from({ length: 33 }, (_, i) => ({
          sha: `abc00${String(i).padStart(2, '0')}`,
          subject: `fix(ui): 用户可见体验改进 #${i + 1}`,
        })),
      ];
      const notes = buildReleaseNotes({
        tag: 'v0.5.23',
        prevTag: 'v0.5.22',
        dir: tmpDir,
        commits,
      });

      expect(notes).not.toContain('chore(audit):');
      expect(notes).not.toContain('perf(scripts):');
      expect(notes).not.toContain('test: 补充单元测试');
      expect(notes).not.toContain('ci(linux):');
      expect(notes).not.toContain('docs(lessons):');
      expect(notes).not.toContain('docs,test,ui:');
      expect(notes).not.toContain('refactor(core):');
      expect(notes).not.toContain('style: 代码格式化');
      expect(notes).toContain('用户可见体验改进 #30');
      expect(notes).not.toContain('用户可见体验改进 #31');
      expect(notes).toContain('另有 3 条提交未展开');
      expect(notes).toContain('**Windows**：');
      expect(notes).toContain('**macOS**：');
      expect(notes).toContain('**Linux**：');
      expect(notes).toContain('**Android**：');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
