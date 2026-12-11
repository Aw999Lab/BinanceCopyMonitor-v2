import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MIN_SAFE_VERSIONS = {
  vitest: '4.1.12',
  tinypool: '2.1.2',
  vite: '6.4.4',
  esbuild: '0.25.0',
  '@vitest/mocker': '4.1.12',
  'vite-node': '2.2.1',
};

const SEMVER_RE =
  /^[vV]?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

const PARTIAL_SEMVER_RE =
  /^[vV]?(\d+)(?:\.(\d+)(?:\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?)?)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function parseSemver(version) {
  const match = SEMVER_RE.exec(String(version || '').trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

function parsePartialVersion(raw) {
  const match = PARTIAL_SEMVER_RE.exec(String(raw || '').trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: match[2] === undefined ? 0 : Number(match[2]),
    patch: match[3] === undefined ? 0 : Number(match[3]),
    hasPatch: match[3] !== undefined,
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

function formatParsedSemver(parsed) {
  const base = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  return parsed.prerelease.length > 0 ? `${base}-${parsed.prerelease.join('.')}` : base;
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    throw new Error(`Invalid semver comparison: "${a}" vs "${b}"`);
  }
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] - pb[key];
  }

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const len = Math.min(aPre.length, bPre.length);
  for (let i = 0; i < len; i += 1) {
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === bi) continue;
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) return Number(ai) - Number(bi);
    if (aNum) return -1;
    if (bNum) return 1;
    return ai < bi ? -1 : 1;
  }
  return aPre.length - bPre.length;
}

export function extractPackageName(nodeModulesPath) {
  const normalized = String(nodeModulesPath || '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '');
  const marker = 'node_modules/';
  const idx = normalized.lastIndexOf(marker);
  if (idx === -1) return null;
  const tail = normalized.slice(idx + marker.length);
  const match = /^(@[^/]+\/[^/]+|[^/]+)$/.exec(tail);
  return match ? match[1] : null;
}

function isSimpleBranchSafe(branch, minSafe) {
  const trimmed = branch.trim();
  if (!trimmed || /^(\*|x|X|latest)$/.test(trimmed)) return false;

  const hyphenMatch = /^(.+?)\s+-\s+(.+)$/.exec(trimmed);
  if (hyphenMatch) {
    const low = parsePartialVersion(hyphenMatch[1]);
    const high = parsePartialVersion(hyphenMatch[2]);
    if (!low || !high) return false;
    const lowVer = formatParsedSemver(low);
    const highVer = formatParsedSemver(high);
    if (compareSemver(highVer, lowVer) < 0) return false;
    return compareSemver(lowVer, minSafe) >= 0;
  }

  const tokens = trimmed
    .replace(/([<>]=?|=|\^|~)\s+/g, '$1')
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return false;

  let hasSafeLowerBound = false;
  for (const token of tokens) {
    if (token === '*' || token === 'x' || token === 'X') return false;

    const upperMatch = /^(<=|<)(.+)$/.exec(token);
    if (upperMatch) {
      const bound = parsePartialVersion(upperMatch[2]);
      if (!bound) return false;
      const boundVer = formatParsedSemver(bound);
      const cmp = compareSemver(boundVer, minSafe);
      if (upperMatch[1] === '<=' ? cmp < 0 : cmp <= 0) {
        return false;
      }
      continue;
    }

    const strictGtMatch = /^>(?!=)(.+)$/.exec(token);
    if (strictGtMatch) {
      const parsed = parsePartialVersion(strictGtMatch[1]);
      if (!parsed) return false;
      const baseVer = formatParsedSemver(parsed);
      if (compareSemver(baseVer, minSafe) >= 0) {
        hasSafeLowerBound = true;
      } else if (parsed.hasPatch && parsed.prerelease.length === 0) {
        const nextPatch = `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
        if (compareSemver(nextPatch, minSafe) >= 0) {
          hasSafeLowerBound = true;
        }
      }
      continue;
    }

    const lowerMatch = /^(?:\^|~|>=|=)?(.+)$/.exec(token);
    if (!lowerMatch) return false;
    const parsed = parsePartialVersion(lowerMatch[1]);
    if (!parsed) return false;
    if (compareSemver(formatParsedSemver(parsed), minSafe) >= 0) {
      hasSafeLowerBound = true;
    }
  }

  return hasSafeLowerBound;
}

export function isRangeSafe(rangeStr, minSafe) {
  if (typeof rangeStr !== 'string' || !rangeStr.trim()) return false;
  const branches = rangeStr.split('||');
  return branches.every((branch) => isSimpleBranchSafe(branch, minSafe));
}

export function findVulnerableLockPackages(lockJson, minSafeVersions = MIN_SAFE_VERSIONS) {
  const packages = lockJson?.packages || {};
  const findings = [];
  for (const [pkgPath, meta] of Object.entries(packages)) {
    if (!pkgPath || !meta || typeof meta.version !== 'string') continue;
    const name = extractPackageName(pkgPath);
    if (!name || !(name in minSafeVersions)) continue;
    const minSafe = minSafeVersions[name];
    if (compareSemver(meta.version, minSafe) < 0) {
      findings.push({
        name,
        path: pkgPath,
        version: meta.version,
        minSafe,
      });
    }
  }
  return findings;
}

export function findUnsafeManifestRanges(pkgJson, minSafeVersions = MIN_SAFE_VERSIONS) {
  const sections = ['dependencies', 'devDependencies', 'optionalDependencies'];
  const findings = [];
  for (const section of sections) {
    const deps = pkgJson?.[section] || {};
    for (const [name, minSafe] of Object.entries(minSafeVersions)) {
      if (!(name in deps)) continue;
      const range = deps[name];
      if (!isRangeSafe(range, minSafe)) {
        findings.push({ section, name, range, minSafe });
      }
    }
  }
  return findings;
}

const ALLOWED_LOCKFILE_REGISTRY_ORIGIN = 'https://registry.npmjs.org';

export function findDisallowedLockRegistries(lockJson) {
  const packages = lockJson?.packages || {};
  const findings = [];
  for (const [pkgPath, meta] of Object.entries(packages)) {
    if (!pkgPath || !meta || meta.link === true) continue;
    const resolved = typeof meta.resolved === 'string' ? meta.resolved.trim() : '';
    let origin = null;
    try {
      origin = resolved ? new URL(resolved).origin : null;
    } catch {
      origin = null;
    }
    if (origin !== ALLOWED_LOCKFILE_REGISTRY_ORIGIN) {
      findings.push({
        path: pkgPath,
        resolved: resolved || '<missing>',
        origin: origin || '<invalid>',
      });
    }
  }
  return findings;
}

describe('NPM devDependencies supply-chain security invariants (Issue #274)', () => {
  it('resolves no known vulnerable versions of vitest, tinypool, vite, esbuild, @vitest/mocker, or vite-node in package-lock.json', () => {
    const lockJson = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'package-lock.json'), 'utf8'),
    );
    expect(findVulnerableLockPackages(lockJson)).toEqual([]);
  });

  it('resolves every locked package in package-lock.json strictly from https://registry.npmjs.org/ (Issue #545)', () => {
    const lockJson = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'package-lock.json'), 'utf8'),
    );
    expect(Object.keys(lockJson.packages || {}).length).toBeGreaterThan(1);
    expect(findDisallowedLockRegistries(lockJson)).toEqual([]);

    const syntheticLock = {
      packages: {
        '': { version: '0.5.35' },
        'node_modules/react': {
          version: '19.3.1',
          resolved: 'https://registry.npmjs.org/react/-/react-19.3.1.tgz',
        },
        'node_modules/mirror-pkg': {
          version: '1.0.0',
          resolved: 'https://registry.npmmirror.com/mirror-pkg/-/mirror-pkg-1.0.0.tgz',
        },
        'node_modules/http-pkg': {
          version: '1.0.0',
          resolved: 'http://registry.npmjs.org/http-pkg/-/http-pkg-1.0.0.tgz',
        },
        'node_modules/missing-resolved': {
          version: '1.0.0',
        },
      },
    };
    expect(findDisallowedLockRegistries(syntheticLock).map((f) => f.path)).toEqual([
      'node_modules/mirror-pkg',
      'node_modules/http-pkg',
      'node_modules/missing-resolved',
    ]);
  });

  it('requires patched semver ranges in package.json dependencies and devDependencies', () => {
    const pkgJson = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'),
    );
    expect(pkgJson.devDependencies?.vite).toBeTruthy();
    expect(pkgJson.devDependencies?.vitest).toBeTruthy();
    expect(findUnsafeManifestRanges(pkgJson)).toEqual([]);
  });

  it('handles SemVer 2.0.0 prereleases, build metadata, v/V prefixes, and nested scoped paths', () => {
    expect(compareSemver('2.2.0-beta-1', '2.2.0-beta-2')).toBeLessThan(0);
    expect(compareSemver('2.2.0-beta.10', '2.2.0-beta.2')).toBeGreaterThan(0);
    expect(compareSemver('2.2.0-beta.1', '2.2.0-beta.alpha')).toBeLessThan(0);
    expect(compareSemver('V7.3.8+build.42', 'v7.3.8')).toBe(0);
    expect(compareSemver('1.2.3-rc.1+sha', '1.2.3')).toBeLessThan(0);
    expect(() => compareSemver('1.2.3abc', '1.2.3')).toThrow(/Invalid semver/);

    expect(extractPackageName('node_modules/a/node_modules/@vitest/mocker/')).toBe(
      '@vitest/mocker',
    );
    expect(extractPackageName('node_modules/vite/')).toBe('vite');
  });

  it('blocks unsafe semver ranges (<=, <, || bypass, *, impossible upper bounds) while accepting safe equivalents', () => {
    expect(isRangeSafe('<=7.0.0', '6.4.4')).toBe(false);
    expect(isRangeSafe('<7.0.0', '6.4.4')).toBe(false);
    expect(isRangeSafe('^7.0.0 || ^1', '6.4.4')).toBe(false);
    expect(isRangeSafe('^6.4.4 || ^7.3.8', '6.4.4')).toBe(true);
    expect(isRangeSafe('>=6.4.4 <8.0.0', '6.4.4')).toBe(true);
    expect(isRangeSafe('>=6.4.4 <6.4.4', '6.4.4')).toBe(false);
    expect(isRangeSafe('6.4.4 - 7.3.8', '6.4.4')).toBe(true);
    expect(isRangeSafe('~7.3.8', '6.4.4')).toBe(true);
    expect(isRangeSafe('>6.4.3', '6.4.4')).toBe(true);
    expect(isRangeSafe('^7', '6.4.4')).toBe(true);
    expect(isRangeSafe('*', '6.4.4')).toBe(false);

    const syntheticLock = {
      packages: {
        'node_modules/vitest': { version: '2.1.9' },
        'node_modules/vitest/node_modules/vite': { version: '5.4.21' },
        'node_modules/esbuild': { version: '0.24.2' },
        'node_modules/tinypool': { version: '1.0.2' },
        'node_modules/vite-node': { version: '2.1.9' },
        'node_modules/@vitest/mocker/': { version: '2.1.9' },
      },
    };
    expect(findVulnerableLockPackages(syntheticLock).map((f) => f.name).sort()).toEqual([
      '@vitest/mocker',
      'esbuild',
      'tinypool',
      'vite',
      'vite-node',
      'vitest',
    ]);
  });
});
