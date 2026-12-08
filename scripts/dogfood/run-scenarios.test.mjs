import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('dogfood scenario runner disconnect handling', () => {
  it('stops executing remaining scenarios once the CDP browser connection drops', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-run-scenarios-'));
    try {
      const screenshotsDir = path.join(tmpDir, 'screenshots');
      fs.mkdirSync(screenshotsDir, { recursive: true });

      let connected = true;
      let neverRunCalled = false;
      const fakePage = {
        __drop: async () => {
          connected = false;
        },
        url: () => 'http://tauri.localhost/',
        locator: () => ({ isVisible: async () => false }),
        evaluate: async () => ({}),
        bringToFront: async () => {},
        screenshot: async () => {
          throw new Error('Target page, context or browser has been closed');
        },
        keyboard: { press: async () => {} },
      };
      const fakeBrowser = {
        isConnected: () => connected,
      };

      const { executeScenarios } = await import('./run-scenarios.mjs');
      expect(typeof executeScenarios).toBe('function');

      const report = await executeScenarios({
        browser: fakeBrowser,
        page: fakePage,
        scenarios: [
          { file: '01-first.mjs', name: 'first', run: async () => ({ ok: true }) },
          {
            file: '02-crash.mjs',
            name: 'crash',
            run: async (p) => {
              await p.__drop();
              throw new Error('page.waitForTimeout: Target page, context or browser has been closed');
            },
          },
          {
            file: '03-never-run.mjs',
            name: 'never-run',
            run: async () => {
              neverRunCalled = true;
              throw new Error('should not run after browser closed');
            },
          },
        ],
        screenshotsDir,
        version: 'v0.4.7',
        runId: 'test-run',
      });

      expect(neverRunCalled).toBe(false);
      expect(report.status).toBe('failed');
      expect(report.scenarios.map((s) => s.name)).toEqual(['first', 'crash']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('ignores *.test.mjs files when scanning scenariosDir', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcm-scan-scenarios-'));
    try {
      const scenariosDir = path.join(tmpDir, 'scenarios');
      fs.mkdirSync(scenariosDir, { recursive: true });

      fs.writeFileSync(
        path.join(scenariosDir, '01-real.mjs'),
        "export const name = 'real-scenario';\nexport async function run() { return { ok: true }; }\n",
        'utf8',
      );
      fs.writeFileSync(
        path.join(scenariosDir, '01-real.test.mjs'),
        "throw new Error('test file must never be imported by scenario runner');\n",
        'utf8',
      );

      const { listScenarioFiles } = await import('./run-scenarios.mjs');
      const entries = listScenarioFiles(scenariosDir);

      expect(entries.map((e) => e.file)).toEqual(['01-real.mjs']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
