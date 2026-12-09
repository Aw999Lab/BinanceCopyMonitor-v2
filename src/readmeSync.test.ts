/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import readmeMd from '../README.md?raw';
import { defaultBridge } from './bridge/client';

const EXPECTED_SCREENSHOTS = [
  'hero-futures-dark.png',
  'hero-futures-light.png',
  'copy-penetration.png',
  'copy-lobby.png',
  'anomaly-radar.png',
  'ai-strategy.png',
  'square-readonly.png',
  'trading-academy.png',
  'mobile-futures.png',
  'mobile-anomaly.png',
];

const diskScreenshots = Object.keys(import.meta.glob('../docs/screenshots/*.png'))
  .map((p) => p.split('/').pop()!)
  .sort();

describe('README screenshots, download matrix & AI strategy preview fixtures (#236)', () => {
  it('syncs all 10 expected docs/screenshots/*.png files with README.md without missing or orphan images', () => {
    expect(diskScreenshots).toEqual([...EXPECTED_SCREENSHOTS].sort());

    const referenced = Array.from(
      readmeMd.matchAll(/\.\/docs\/screenshots\/([a-z0-9-]+\.png)/gi),
    ).map((m) => m[1]);
    const uniqueReferenced = Array.from(new Set(referenced)).sort();

    expect(uniqueReferenced).toEqual([...EXPECTED_SCREENSHOTS].sort());
  });

  it('includes the AI 策略 preview section and Windows arm64 artifacts in README.md', () => {
    expect(readmeMd).toContain('./docs/screenshots/ai-strategy.png');
    expect(readmeMd).toMatch(/AI\s*策略/);
    expect(readmeMd).toContain('*-windows-amd64-setup.exe');
    expect(readmeMd).toContain('*-windows-amd64.exe');
    expect(readmeMd).toContain('*-windows-arm64-setup.exe');
    expect(readmeMd).toContain('*-windows-arm64.exe');
  });

  it('provides consistent, rich browser-preview fixtures for AI 策略 backtest and paper portfolio', async () => {
    const reports = await defaultBridge.compareStrategyPresets('BTCUSDT', '15m', 240);
    expect(reports).toHaveLength(5);

    const profitFactors = new Set(reports.map((r) => r.profit_factor));
    expect(profitFactors.size).toBe(5);

    for (const rep of reports) {
      expect(rep.equity_curve.length).toBeGreaterThanOrEqual(10);
      if (rep.total_trades > 0) {
        expect(rep.trades.length).toBeGreaterThan(0);
      }
    }

    const state = await defaultBridge.getStrategyState();
    expect(state.portfolio.open_positions.length).toBeGreaterThan(0);
    expect(state.logs.length).toBeGreaterThan(0);
    for (const badSym of ['MUUSDT', 'SNDKUSDT', 'CLUSDT']) {
      expect(state.config.symbols).not.toContain(badSym);
    }
  });
});
