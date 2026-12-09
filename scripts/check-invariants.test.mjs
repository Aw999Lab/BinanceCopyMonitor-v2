import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  it('passes when all 6 invariants are satisfied', () => {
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

  it('catches all 6 static invariant violations (Break check)', () => {
    const root = makeTmpRepo({
      'src-tauri/crates/bcm-strategy/bindings/Bad.ts': 'export type Bad = { id: bigint };',
      'src-tauri/crates/bcm-app/src/lib.rs':
        'fn run() { tauri::Builder::default().setup(|_app| { tokio::spawn(async {}); Ok(()) }); }',
      'src-tauri/crates/bcm-strategy/src/risk.rs':
        '#[derive(Serialize)]\npub struct BrokenConfig { pub x: f64 }\n',
      'src/features/strategy/BadInput.tsx':
        '<input type="number" value={10} />',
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
        'strategy-config-serde-default',
        'subsystems-readme-sync',
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
