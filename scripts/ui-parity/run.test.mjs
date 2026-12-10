import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import * as uiParity from './run.mjs';
import { allocateFreePort, classifyOfficialCaptureError, parseArgs } from './run.mjs';

const RUN_MJS_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'run.mjs');

describe('ui-parity runner isolation and error classification (#316)', () => {
  it('allocates a free ephemeral port instead of hardcoding 4173 and parses --port', async () => {
    const portA = await allocateFreePort();
    const portB = await allocateFreePort();
    expect(Number.isInteger(portA)).toBe(true);
    expect(portA).toBeGreaterThan(1024);
    expect(portB).toBeGreaterThan(1024);

    const parsed = parseArgs(['--pages', 'futures', '--port', '49123']);
    expect(parsed.port).toBe(49123);

    const parsedMulti = parseArgs(['--pages', 'futures,square', '--viewport', 'desktop', '--out', 'custom-out', '--port', '49124']);
    expect(parsedMulti.pages).toEqual(['futures', 'square']);
    expect(parsedMulti.viewport).toBe('desktop');
    expect(parsedMulti.port).toBe(49124);
    expect(parsedMulti.outDir.endsWith('custom-out')).toBe(true);

    // Flag value resembling another flag token must be skipped after being consumed
    const parsedStep = parseArgs(['--out', '--port', '--viewport', 'mobile']);
    expect(parsedStep.outDir.endsWith('--port')).toBe(true);
    expect(parsedStep.port).toBe(0);
    expect(parsedStep.viewport).toBe('mobile');

    const parsedDefault = parseArgs(['--pages', 'futures']);
    expect(parsedDefault.port).toBe(0);
  });

  it('distinguishes network/challenge blocks from local Playwright/Edge failures', () => {
    expect(classifyOfficialCaptureError(new Error('page.goto: Timeout 25000ms exceeded.'))).toBe('BLOCKED');
    expect(classifyOfficialCaptureError(new Error('page.goto: net::ERR_CONNECTION_TIMED_OUT'))).toBe('BLOCKED');
    expect(classifyOfficialCaptureError(new Error('page.goto: net::ERR_NAME_NOT_RESOLVED'))).toBe('BLOCKED');
    expect(classifyOfficialCaptureError(new Error('browser.newContext: Target page, context or browser has been closed'))).toBe('ENV_ERROR');
    expect(classifyOfficialCaptureError(new Error("browserType.launch: Executable doesn't exist"))).toBe('ENV_ERROR');
  });

  it('escapes HTML interpolation in wireframe and compare-grid templates and avoids shell-based taskkill (#414)', () => {
    const runSrc = fs.readFileSync(RUN_MJS_PATH, 'utf8');
    expect(runSrc).not.toMatch(/execSync\s*\(\s*`taskkill/);
    expect(runSrc).toContain('execFileSync');
    expect(runSrc).toContain("'taskkill'");

    expect(typeof uiParity.escapeHtml).toBe('function');
    expect(typeof uiParity.buildWireframeHtml).toBe('function');
    expect(typeof uiParity.buildCompareGridHtml).toBe('function');
    expect(typeof uiParity.stopChild).toBe('function');

    expect(uiParity.escapeHtml('<script>alert("x\'&")</script>')).toBe(
      '&lt;script&gt;alert(&quot;x&#39;&amp;&quot;)&lt;/script&gt;',
    );

    const wireHtml = uiParity.buildWireframeHtml(
      [
        { x: 0.1, y: 0.2, w: 0.5, h: 0.3, role: '<img src=x onerror=alert(1)>' },
        { x: 0.1, y: 0.2, w: 0.2, h: 0.2, role: 'constructor' },
      ],
      1280,
      720,
      '<script>alert(1)</script>',
    );
    expect(wireHtml).not.toContain('<script>alert(1)</script>');
    expect(wireHtml).not.toContain('<img src=x onerror=alert(1)>');
    expect(wireHtml).not.toContain('function Object');
    expect(wireHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(wireHtml).toContain('&lt;img src=x onerror=alert(1)&gt;');

    const gridHtml = uiParity.buildCompareGridHtml(
      '<b>&"unsafe\'</b>',
      720,
      405,
      [{ label: '<svg onload=alert(2)>', file: null }],
    );
    expect(gridHtml).not.toContain('<b>&"unsafe\'</b>');
    expect(gridHtml).not.toContain('<svg onload=alert(2)>');
    expect(gridHtml).toContain('&lt;b&gt;&amp;&quot;unsafe&#39;&lt;/b&gt;');
    expect(gridHtml).toContain('&lt;svg onload=alert(2)&gt;');

    const execFileCalls = [];
    uiParity.stopChild(
      { killed: false, pid: 43210, kill: vi.fn() },
      {
        platform: 'win32',
        execFile: (cmd, args, opts) => execFileCalls.push({ cmd, args, opts }),
      },
    );
    expect(execFileCalls).toEqual([
      { cmd: 'taskkill', args: ['/PID', '43210', '/T', '/F'], opts: { stdio: 'ignore' } },
    ]);
  });
});
