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

  it('keeps package/Cargo/tauri metadata versions, BCM Terminal branding, and compatibility docs in sync (Issue #263)', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    const cargoToml = fs.readFileSync(path.join(REPO_ROOT, 'src-tauri', 'Cargo.toml'), 'utf8');
    const tauriConf = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'src-tauri', 'crates', 'bcm-app', 'tauri.conf.json'), 'utf8'),
    );
    const indexHtml = fs.readFileSync(path.join(REPO_ROOT, 'index.html'), 'utf8');
    const readme = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
    const subsystemsReadme = fs.readFileSync(
      path.join(REPO_ROOT, 'docs', 'subsystems', 'README.md'),
      'utf8',
    );

    const workspaceVersionMatch = cargoToml.match(/\[workspace\.package\][\s\S]*?^version\s*=\s*"([^"]+)"/m);
    expect(workspaceVersionMatch).not.toBeNull();
    const cargoVersion = workspaceVersionMatch[1];

    expect(pkg.version).not.toBe('0.1.0');
    expect(pkg.version).toBe(cargoVersion);
    expect(tauriConf.version).toBe(cargoVersion);

    expect(tauriConf.productName).toBe('BCM Terminal');
    expect(tauriConf.app?.windows?.[0]?.title).toBe('BCM Terminal');
    expect(tauriConf.identifier).toBe('com.bcm.terminal');
    expect(indexHtml).toContain('<title>BCM Terminal</title>');

    const hooksRel = tauriConf.bundle?.windows?.nsis?.installerHooks;
    expect(hooksRel).toBeTruthy();
    const hooksPath = path.join(REPO_ROOT, 'src-tauri', 'crates', 'bcm-app', hooksRel);
    expect(fs.existsSync(hooksPath)).toBe(true);
    const hooksContent = fs.readFileSync(hooksPath, 'utf8');
    expect(hooksContent).toContain('Software\\bcm\\Binance');
    expect(hooksContent).not.toContain('BUNDLEID');

    expect(readme).toContain('.apk.idsig');
    expect(readme).toContain('BinanceCopyMonitor-v2-');
    expect(subsystemsReadme).toContain('.apk.idsig');
    expect(subsystemsReadme).toContain('com.bcm.terminal');
  });
});
