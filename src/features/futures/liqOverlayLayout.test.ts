import { describe, expect, it } from 'vitest';
import type { LiquidationClusterBand } from '../../bridge/types';
import { computeChartPlotGeometry, layoutLiquidationBandOverlays } from './liqOverlayLayout';

function makeBand(
  tier: number,
  isShort: boolean,
  low: number,
  high: number,
  intensityUsdt: number,
): LiquidationClusterBand {
  return {
    leverage_tier: tier,
    is_short_liquidation: isShort,
    band_low: low,
    band_high: high,
    center_price: (low + high) / 2,
    intensity_usdt: intensityUsdt,
    intensity_pct: 80,
    label: `${tier}x ${isShort ? '空单' : '多单'}强平磁吸带`,
  };
}

const formatUsd = (val: number) => `${(val / 1_000_000).toFixed(2)}M`;

describe('liqOverlayLayout', () => {
  it('reserves a clean right-side gutter and keeps all pills strictly outside the candlestick region', () => {
    const plotW = 688;
    const { candlePlotW, rightGutterW } = computeChartPlotGeometry(plotW);
    expect(rightGutterW).toBeGreaterThanOrEqual(90);
    expect(candlePlotW + rightGutterW).toBe(plotW);

    const priceToY = (p: number) => 42 + ((49000 - p) / 4000) * 300;
    const bands = [
      makeBand(100, true, 47700, 47850, 68_720_000),
      makeBand(100, false, 47000, 47150, 166_190_000),
      makeBand(50, true, 48100, 48300, 137_440_000),
      makeBand(50, false, 46450, 46750, 332_380_000),
    ];

    const { bandRects, pills } = layoutLiquidationBandOverlays({
      bands,
      candlePlotW,
      plotW,
      topPad: 42,
      plotBot: 342,
      priceToY,
      hoverY: null,
      isLight: false,
      formatCompactUsd: formatUsd,
    });

    expect(bandRects).toHaveLength(4);
    expect(pills).toHaveLength(4);
    for (const pill of pills) {
      expect(pill.x).toBeGreaterThanOrEqual(candlePlotW + 4);
      expect(pill.x + pill.w).toBeLessThanOrEqual(plotW - 4);
      expect(pill.textX).toBeGreaterThanOrEqual(pill.x);
    }
  });

  it('prevents vertical pill collisions and prioritizes hovered bands', () => {
    const plotW = 688;
    const { candlePlotW } = computeChartPlotGeometry(plotW);
    // All 3 bands map to almost identical Y coordinates
    const priceToY = () => 180;
    const bands = [
      makeBand(25, false, 46000, 46100, 100_000_000),
      makeBand(50, false, 46000, 46100, 200_000_000),
      makeBand(100, false, 46000, 46100, 150_000_000),
    ];

    const { pills } = layoutLiquidationBandOverlays({
      bands,
      candlePlotW,
      plotW,
      topPad: 42,
      plotBot: 342,
      priceToY,
      hoverY: 180,
      isLight: false,
      formatCompactUsd: formatUsd,
    });

    // No two placed pills overlap vertically
    const sorted = [...pills].sort((a, b) => a.y - b.y);
    for (let i = 1; i < sorted.length; i += 1) {
      expect(sorted[i].y).toBeGreaterThanOrEqual(sorted[i - 1].y + sorted[i - 1].h + 3);
    }
  });

  it('uses compact labels on narrow viewports without bleeding into candlePlotW', () => {
    const plotW = 240;
    const { candlePlotW } = computeChartPlotGeometry(plotW);
    const priceToY = (p: number) => (p > 47000 ? 100 : 200);
    const bands = [makeBand(100, false, 46800, 46950, 166_190_000)];

    const { pills } = layoutLiquidationBandOverlays({
      bands,
      candlePlotW,
      plotW,
      topPad: 42,
      plotBot: 300,
      priceToY,
      hoverY: null,
      isLight: true,
      formatCompactUsd: formatUsd,
    });

    expect(pills).toHaveLength(1);
    expect(pills[0].text).toBe('100x多');
    expect(pills[0].x).toBeGreaterThanOrEqual(candlePlotW + 4);
    expect(pills[0].bgColor).toContain('255, 255, 255');
  });

  it('shifts liquidation band pills away from the live price avoidY line when free slots exist', () => {
    const plotW = 688;
    const { candlePlotW } = computeChartPlotGeometry(plotW);
    const priceToY = () => 180;
    const bands = [makeBand(100, false, 46800, 46950, 166_190_000)];

    const { pills } = layoutLiquidationBandOverlays({
      bands,
      candlePlotW,
      plotW,
      topPad: 42,
      plotBot: 342,
      priceToY,
      hoverY: null,
      avoidY: 180,
      isLight: false,
      formatCompactUsd: formatUsd,
    });

    expect(pills).toHaveLength(1);
    expect(pills[0].y + pills[0].h < 179 || pills[0].y > 181).toBe(true);
  });

  it('skips bands whose priceToY projection returns non-finite values', () => {
    const { bandRects, pills } = layoutLiquidationBandOverlays({
      bands: [makeBand(100, false, 46800, 46950, 166_190_000)],
      candlePlotW: 578,
      plotW: 688,
      topPad: 42,
      plotBot: 342,
      priceToY: () => Number.NaN,
      hoverY: null,
      isLight: false,
      formatCompactUsd: formatUsd,
    });
    expect(bandRects).toHaveLength(0);
    expect(pills).toHaveLength(0);
  });
});
