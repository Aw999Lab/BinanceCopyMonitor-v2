import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const WORKSPACE_CRATES = [
  'bcm-core',
  'bcm-anomaly',
  'bcm-storage',
  'bcm-binance',
  'bcm-notify',
  'bcm-strategy',
  'bcm-app',
];

export function verifyReleaseManifestVersions(repoRoot, expectedVersion) {
  const errors = [];
  const cleanVer = String(expectedVersion || '').trim().replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(cleanVer)) {
    throw new Error(`Invalid expected release version '${expectedVersion}'`);
  }

  const readJson = (relPath) =>
    JSON.parse(fs.readFileSync(path.join(repoRoot, relPath), 'utf8'));

  const pkg = readJson('package.json');
  if (pkg.version !== cleanVer) {
    errors.push(`package.json version '${pkg.version}' !== '${cleanVer}'`);
  }

  const pkgLock = readJson('package-lock.json');
  if (pkgLock.version !== cleanVer) {
    errors.push(`package-lock.json version '${pkgLock.version}' !== '${cleanVer}'`);
  }
  const rootPkgVer = pkgLock.packages?.['']?.version;
  if (rootPkgVer !== cleanVer) {
    errors.push(`package-lock.json packages[""].version '${rootPkgVer}' !== '${cleanVer}'`);
  }

  const cargoToml = fs.readFileSync(path.join(repoRoot, 'src-tauri', 'Cargo.toml'), 'utf8');
  const wsMatch = cargoToml.match(/^\[workspace\.package\](?:(?!^\[)[\s\S])*?^\s*version\s*=\s*"([^"]+)"/m);
  if (!wsMatch || wsMatch[1] !== cleanVer) {
    errors.push(
      `src-tauri/Cargo.toml [workspace.package].version '${wsMatch?.[1] ?? '<missing>'}' !== '${cleanVer}'`,
    );
  }

  const cargoLock = fs.readFileSync(path.join(repoRoot, 'src-tauri', 'Cargo.lock'), 'utf8');
  for (const crateName of WORKSPACE_CRATES) {
    const lockMatch = cargoLock.match(
      new RegExp(`\\[\\[package\\]\\]\\s+name = "${crateName}"\\s+version = "([^"]+)"`),
    );
    if (!lockMatch || lockMatch[1] !== cleanVer) {
      errors.push(
        `src-tauri/Cargo.lock ${crateName} version '${lockMatch?.[1] ?? '<missing>'}' !== '${cleanVer}'`,
      );
    }
  }

  const tauriConf = readJson(path.join('src-tauri', 'crates', 'bcm-app', 'tauri.conf.json'));
  if (tauriConf.version !== cleanVer) {
    errors.push(
      `src-tauri/crates/bcm-app/tauri.conf.json version '${tauriConf.version}' !== '${cleanVer}'`,
    );
  }

  if (errors.length > 0) {
    throw new Error(`Release manifest version mismatch:\n- ${errors.join('\n- ')}`);
  }
  return cleanVer;
}

const isEntrypoint =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isEntrypoint) {
  const tagIdx = process.argv.indexOf('--tag');
  const tagArg = tagIdx !== -1 ? process.argv[tagIdx + 1] : '';
  const ver = verifyReleaseManifestVersions(process.cwd(), tagArg);
  console.log(`verify-release-version.mjs: all manifests match ${ver}`);
}
