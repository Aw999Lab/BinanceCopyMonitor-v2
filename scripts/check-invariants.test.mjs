import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { collectInvariantViolations } from './check-invariants.mjs';

function makeTmpRepo(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-invariants-'));
  for (const [relPath, content] of Object.entries(files)) {
    const full = path.join(root, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return root;
}

describe('scripts/check-invariants.mjs', () => {
  it('passes when all 7 invariants are satisfied', () => {
    const root = makeTmpRepo({
      'src-tauri/crates/bcm-strategy/bindings/Cfg.ts': 'export type Cfg = { timeout: number };',
      'src-tauri/crates/bcm-app/src/lib.rs':
        'fn run() { tauri::Builder::default().setup(|_app| { tauri::async_runtime::spawn(async {}); Ok(()) }); }',
      'src-tauri/crates/bcm-strategy/src/risk.rs':
        '#[derive(Serialize)]\n#[serde(default)]\npub struct MyConfig { pub x: f64 }\n',
      'src/features/strategy/Sample.tsx':
        '<input type="number" aria-label="单笔金额" value={10} />',
      'src/App.test.tsx':
        "it('multi step flow', async () => {\n  await userEvent.click(a);\n  await userEvent.type(b, '1');\n  await userEvent.click(c);\n}, 15000);\n",
      'docs/subsystems/README.md': 'bcm-app\nbcm-strategy\n',
    });
    try {
      expect(collectInvariantViolations(root)).toEqual([]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('catches all 7 static invariant violations (Break check)', () => {
    const root = makeTmpRepo({
      'src-tauri/crates/bcm-strategy/bindings/Bad.ts': 'export type Bad = { id: bigint };',
      'src-tauri/crates/bcm-app/src/lib.rs':
        'fn run() { tauri::Builder::default().setup(|_app| { tokio::spawn(async {}); Ok(()) }); }',
      'src-tauri/crates/bcm-strategy/src/risk.rs':
        '#[derive(Serialize)]\npub struct BrokenConfig { pub x: f64 }\n',
      'src/features/strategy/BadInput.tsx':
        '<input type="number" value={10} /><a href="https://example.com" target="_blank">go</a>',
      'src/App.test.tsx':
        "it('flaky unguarded flow', async () => {\n  await userEvent.click(a);\n  await userEvent.type(b, '1');\n  await userEvent.click(c);\n});\n",
      'docs/subsystems/README.md': 'bcm-app only\n',
    });
    try {
      const rules = collectInvariantViolations(root).map((v) => v.rule).sort();
      expect(rules).toEqual([
        'labelled-number-inputs',
        'multistep-test-explicit-timeout',
        'no-bare-tokio-spawn-in-setup',
        'no-bigint-ts-bindings',
        'no-uncontrolled-external-open',
        'strategy-config-serde-default',
        'subsystems-readme-sync',
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('catches expanded invariant coverage: critical-ipc-empty-catch, setup helper spawn, App/windows number inputs, and feature tests (#373)', () => {
    const root = makeTmpRepo({
      'src-tauri/crates/bcm-app/src/lib.rs':
        'fn spawn_helper() { tokio::spawn(async {}); }\nfn run() { tauri::Builder::default().setup(|_app| { /* } */ let _s = "}"; spawn_helper(); Ok(()) }); }',
      'src/App.tsx': '<input type="number" value={5} />',
      'src/windows/alert-overlay/AlertOverlayApp.tsx':
        'void bridge.getSettings().then((s) => {\n  const x = "a".repeat(130);\n  return s ?? x;\n}).catch(() => {});',
      'src/features/settings/Drawer.tsx':
        'try { await refreshSecrets(); } catch { /* silent */ }',
      'src/features/strategy/Sample.test.tsx':
        "it('multi step feature flow', async () => {\n  await userEvent.click(a);\n  await userEvent.type(b, '1');\n  await userEvent.click(c);\n});\n",
      'docs/subsystems/README.md': 'bcm-app\n',
    });
    try {
      const violations = collectInvariantViolations(root);
      const rules = violations.map((v) => v.rule).sort();
      expect(rules).toContain('no-bare-tokio-spawn-in-setup');
      expect(rules).toContain('labelled-number-inputs');
      expect(rules).toContain('multistep-test-explicit-timeout');
      expect(rules.filter((r) => r === 'critical-ipc-empty-catch').length).toBe(2);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('preserves Rust lifetimes (`\'_`, `\'static`) and ignores raw strings in setup helper checks', () => {
    const root = makeTmpRepo({
      'src-tauri/crates/bcm-app/src/lib.rs':
        'fn run() {\n  let _s: &\'static str = r#"tokio::spawn(async {}); "#;\n  let _c = \'}\';\n  tauri::Builder::default().setup(|_app| { spawn_after_lifetime(); Ok(()) });\n}\n',
      'src-tauri/crates/bcm-app/src/commands.rs':
        'pub fn cmd_one(_st: &\'_ str) {}\npub fn spawn_after_lifetime() {\n  let _dummy: &\'static str = "ok";\n  tokio::spawn(async {});\n}\n',
      'docs/subsystems/README.md': 'bcm-app\n',
    });
    try {
      const violations = collectInvariantViolations(root);
      expect(violations.map((v) => v.rule)).toEqual(['no-bare-tokio-spawn-in-setup']);
      expect(violations[0].file).toContain('commands.rs');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('catches multiline bridge chains, >450-char callbacks, ?.then empty rejects, and getEndpointHealth/checkAppUpdate/getFuturesWsStatus (#408)', () => {
    const longBody = 'x += 1;\n'.repeat(80); // > 600 chars
    const root = makeTmpRepo({
      'src/App.tsx': [
        'void bridge',
        '  .getEndpointHealth()',
        '  .then((res) => setOk(res))',
        '  .catch(() => {});',
        'void bridge.checkAppUpdate().then((u) => setU(u)).catch(() => {});',
      ].join('\n'),
      'src/features/futures/FuturesWorkspaceView.tsx': [
        'void bridge',
        '  .onFuturesKlineUpdate((upd) => {',
        longBody,
        '  })',
        '  .then((fn) => { unlisten = fn; }, () => {},)',
        '  .catch(() => {});',
        'void bridge.getFuturesWsStatus?.().then((s) => setS(s)).catch(() => {});',
        'void bridge.onFuturesWsStatus?.((s) => { setS(s); })?.then((fn) => { unlisten = fn; }, () => {});',
        'void bridge.getRuntimeProfile().then((p) => { try { window.localStorage.getItem("k"); } catch { /* storage */ } setP(p); }).catch((e) => console.warn(e));',
      ].join('\n'),
      'docs/subsystems/README.md': 'bcm-app\n',
    });
    try {
      const violations = collectInvariantViolations(root).filter(
        (v) => v.rule === 'critical-ipc-empty-catch',
      );
      // App.tsx: 2 (.catch) + FuturesWorkspaceView.tsx: 4 (.then reject, .catch, getFuturesWsStatus .catch, ?.then reject) = 6
      expect(violations.length).toBe(6);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('catches multiline/long-callback critical IPC empty catches, JSX closing tag safety, and expanded IPC names (#413)', () => {
    const pad = 'const x = "'.concat('a'.repeat(520), '";');
    const root = makeTmpRepo({
      'src/features/futures/View.tsx': [
        'void bridge',
        '  .onFuturesKlineUpdate((upd) => {',
        `    ${pad}`,
        '    return upd;',
        '  })',
        '  .then(',
        '    (fn) => {',
        `      ${pad}`,
        '      return fn;',
        '    },',
        '    () => {},',
        '  )',
        '  .catch(() => {});',
        'void bridge.onFuturesWsStatus?.((st) => { return st; })?.then((fn) => fn, () => {});',
        'void bridge',
        '  .getFuturesWsStatus?.()',
        '  .then((s) => s)',
        '  .catch(() => {});',
      ].join('\n'),
      'src/features/strategy/Strat.tsx':
        `void onStrategyStateUpdated((st) => { ${pad} return st; }).then((fn) => fn, () => {});`,
      'src/App.tsx': [
        'void bridge',
        '  .getEndpointHealth()',
        '  .then((h) => h)',
        '  .catch(() => {});',
        `try { ${pad} await checkAppUpdate(); } catch {}`,
        'export const Btn = () => <div><span>x</span><button onClick={() => void bridge.getSettings().catch(() => {})}>y</button></div>;',
      ].join('\n'),
      'docs/subsystems/README.md': 'bcm-app\n',
    });
    try {
      const violations = collectInvariantViolations(root).filter(
        (v) => v.rule === 'critical-ipc-empty-catch',
      );
      expect(violations.length).toBe(8);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('flags partial prefers-color-scheme <picture> split and mixed light/dark README screenshots', () => {
    function makeSolidPng(r, g, b) {
      const crcTable = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        crcTable[n] = c >>> 0;
      }
      const crc32 = (buf) => {
        let c = 0xffffffff;
        for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
      };
      const chunk = (type, data) => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length, 0);
        const typeBuf = Buffer.from(type, 'ascii');
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
        return Buffer.concat([len, typeBuf, data, crc]);
      };
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(2, 0);
      ihdr.writeUInt32BE(2, 4);
      ihdr[8] = 8;
      ihdr[9] = 2;
      const raw = Buffer.from([
        0, r, g, b, r, g, b,
        0, r, g, b, r, g, b,
      ]);
      const idat = zlib.deflateSync(raw);
      return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('IDAT', idat),
        chunk('IEND', Buffer.alloc(0)),
      ]);
    }

    const root = makeTmpRepo({
      'README.md': [
        '<picture>',
        '  <source media="(prefers-color-scheme: light)" srcset="./docs/screenshots/hero-light.png">',
        '  <img src="./docs/screenshots/hero-light.png">',
        '</picture>',
        '<img src="./docs/screenshots/panel-dark-1.png">',
        '<img src="./docs/screenshots/panel-dark-2.png">',
      ].join('\n'),
      'docs/subsystems/README.md': '',
    });
    fs.mkdirSync(path.join(root, 'docs', 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'screenshots', 'hero-light.png'), makeSolidPng(250, 250, 250));
    fs.writeFileSync(path.join(root, 'docs', 'screenshots', 'panel-dark-1.png'), makeSolidPng(24, 26, 32));
    fs.writeFileSync(path.join(root, 'docs', 'screenshots', 'panel-dark-2.png'), makeSolidPng(24, 26, 32));
    try {
      const violations = collectInvariantViolations(root).filter(
        (v) => v.rule === 'readme-screenshot-theme-consistency',
      );
      expect(violations.length).toBe(2);
      expect(violations.some((v) => v.message.includes('Partial prefers-color-scheme'))).toBe(true);
      expect(violations.some((v) => v.message.includes('hero-light.png'))).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
