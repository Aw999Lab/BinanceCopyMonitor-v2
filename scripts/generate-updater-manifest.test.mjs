import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildUpdaterManifest, normalizeTagAndVersion } from './generate-updater-manifest.mjs';

describe('generate-updater-manifest', () => {
  it('normalizes tag and semver cleanly', () => {
    expect(normalizeTagAndVersion('v0.4.5')).toEqual({ tag: 'v0.4.5', version: '0.4.5' });
    expect(normalizeTagAndVersion('0.4.5')).toEqual({ tag: 'v0.4.5', version: '0.4.5' });
    expect(() => normalizeTagAndVersion('')).toThrow();
  });

  it('builds Tauri latest.json manifest from .sig artifacts with trimmed signatures', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-updater-manifest-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'BinanceCopyMonitor-v2-windows-amd64-setup.exe'), 'exe-bin');
      fs.writeFileSync(
        path.join(tmpDir, 'BinanceCopyMonitor-v2-windows-amd64-setup.exe.sig'),
        'sig-win-x64\n',
      );
      fs.writeFileSync(path.join(tmpDir, 'BinanceCopyMonitor-v2-darwin-arm64.app.tar.gz'), 'mac-bin');
      fs.writeFileSync(
        path.join(tmpDir, 'BinanceCopyMonitor-v2-darwin-arm64.app.tar.gz.sig'),
        '  sig-mac-arm64  ',
      );

      const manifest = buildUpdaterManifest({
        dir: tmpDir,
        rawTag: 'v0.4.5',
        pubDate: '2026-12-06T16:45:00.000Z',
      });

      expect(manifest.version).toBe('0.4.5');
      expect(manifest.notes).toContain('BCM Terminal v0.4.5');
      expect(manifest.notes).not.toContain('BinanceCopyMonitor-v2');
      expect(manifest.pub_date).toBe('2026-12-06T16:45:00.000Z');
      expect(manifest.platforms['windows-x86_64']).toEqual({
        signature: 'sig-win-x64',
        url: 'https://github.com/Aw999Lab/bcm-terminal/releases/download/v0.4.5/BinanceCopyMonitor-v2-windows-amd64-setup.exe',
      });
      expect(manifest.platforms['darwin-aarch64']).toEqual({
        signature: 'sig-mac-arm64',
        url: 'https://github.com/Aw999Lab/bcm-terminal/releases/download/v0.4.5/BinanceCopyMonitor-v2-darwin-arm64.app.tar.gz',
      });
      expect(manifest.platforms['windows-aarch64']).toBeUndefined();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
