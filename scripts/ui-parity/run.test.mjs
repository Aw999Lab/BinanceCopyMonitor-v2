import { describe, expect, it } from 'vitest';
import { allocateFreePort, classifyOfficialCaptureError, parseArgs } from './run.mjs';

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
});
