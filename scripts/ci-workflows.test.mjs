import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('CI & Release workflow safety invariants (Issue #237)', () => {
  it('enforces persistent Android signing, default-profile smoke-launch, and Chinese release notes in release.yml', () => {
    const releaseYml = fs
      .readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'release.yml'), 'utf8')
      .replace(/\r\n/g, '\n');

    expect(releaseYml).toContain('ANDROID_KEYSTORE_BASE64: ${{ secrets.ANDROID_KEYSTORE_BASE64 }}');
    expect(releaseYml).toContain('ANDROID_KEYSTORE_PASS: ${{ secrets.ANDROID_KEYSTORE_PASS }}');
    expect(releaseYml).toContain('scripts/sign-android-apk.sh');
    expect(releaseYml).not.toMatch(/^\s*keytool -genkeypair/m);

    expect(releaseYml).toContain(
      './scripts/smoke-launch.ps1 -Exe "dist-release/BinanceCopyMonitor-v2-windows-amd64.exe" -Seconds 15 -CheckSecondInstance\n          if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }',
    );

    expect(releaseYml).toContain('publish-release:');
    expect(releaseYml).toContain('needs: [build-windows, build-macos, build-linux, build-android]');
    expect(releaseYml).not.toContain('generate_release_notes: true');
    expect(releaseYml).toContain('scripts/generate-release-notes.mjs');
    expect(releaseYml).toContain('body_path: release-notes.md');
    expect(releaseYml).toContain('fetch-depth: 0');
  });

  it('skips redundant Rust builds on docs-only commits while gating Android aarch64 clippy in ci.yml', () => {
    const ciYml = fs.readFileSync(
      path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'),
      'utf8',
    );

    expect(ciYml).toContain('detect-changes:');
    expect(ciYml).toContain('concurrency:');
    expect(ciYml).toContain("group: ${{ github.workflow }}-${{ github.ref == 'refs/heads/main' && github.run_id || github.ref }}");
    expect(ciYml).toContain("cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}");
    expect(ciYml).toContain('scripts/ci-path-filter.mjs');
    expect(ciYml).toContain('verify-privacy:');
    expect(ciYml).toContain("needs.detect-changes.outputs.run_rust == 'true'");
    expect(ciYml).toContain('verify-android:');
    expect(ciYml).toContain('aarch64-linux-android');
    expect(ciYml).toContain(
      'cargo clippy --manifest-path src-tauri/Cargo.toml --target aarch64-linux-android --workspace --lib -- -D warnings',
    );
  });
});
