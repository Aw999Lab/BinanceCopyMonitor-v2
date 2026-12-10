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

  it('keeps strict top-to-bottom price order without crossing avoidY or leader lines in fit-all-8-bands mode (#200)', () => {
    const plotW = 688;
    const { candlePlotW } = computeChartPlotGeometry(plotW);
    // Exact CLUSDT reproduction from Issue #200: 100x long has higher intensity ($5.80M) than 100x short ($1.81M)
    const minP = 70;
    const maxP = 94;
    const topPad = 42;
    const plotBot = 342;
    const priceToY = (p: number) => topPad + ((maxP - p) / (maxP - minP)) * (plotBot - topPad);
    const livePrice = 81.93;
    const avoidY = priceToY(livePrice);

    const bands = [
      makeBand(10, true, 89.4, 90.2, 2_260_000),
      makeBand(25, true, 84.5, 85.3, 3_620_000),
      makeBand(50, true, 83.0, 83.5, 3_620_000),
      makeBand(100, true, 82.25, 82.61, 1_810_000),
      makeBand(100, false, 81.27, 81.63, 5_800_000),
      makeBand(50, false, 80.38, 80.88, 11_590_000),
      makeBand(25, false, 78.59, 79.39, 11_590_000),
      makeBand(10, false, 73.67, 74.47, 7_240_000),
    ];

    const { pills } = layoutLiquidationBandOverlays({
      bands,
      candlePlotW,
      plotW,
      topPad,
      plotBot,
      priceToY,
      hoverY: null,
      avoidY,
      isLight: false,
      formatCompactUsd: formatUsd,
    });

    expect(pills).toHaveLength(8);

    const byPriceDesc = [...pills].sort((a, b) => b.band.center_price - a.band.center_price);
    for (let i = 0; i < byPriceDesc.length; i += 1) {
      const pill = byPriceDesc[i];
      if (pill.band.is_short_liquidation) {
        expect(pill.y + pill.h).toBeLessThanOrEqual(avoidY - 2);
      } else {
        expect(pill.y).toBeGreaterThanOrEqual(avoidY + 2);
      }
      if (i > 0) {
        const prev = byPriceDesc[i - 1];
        expect(pill.y).toBeGreaterThanOrEqual(prev.y + prev.h + 3);
        expect(pill.guideY).toBeGreaterThanOrEqual(prev.guideY);
      }
    }
  });

  it('preserves monotonic order even when a crowded band near avoidY is hovered (#200)', () => {
    const plotW = 688;
    const { candlePlotW } = computeChartPlotGeometry(plotW);
    const topPad = 42;
    const plotBot = 342;
    const priceToY = (p: number) => topPad + ((94 - p) / 24) * (plotBot - topPad);
    const avoidY = priceToY(81.93);

    const bands = [
      makeBand(50, true, 83.0, 83.5, 3_620_000),
      makeBand(100, true, 82.25, 82.61, 1_810_000),
      makeBand(100, false, 81.27, 81.63, 5_800_000),
      makeBand(50, false, 80.38, 80.88, 11_590_000),
    ];
    const hoverY = priceToY(81.45);

    const { pills } = layoutLiquidationBandOverlays({
      bands,
      candlePlotW,
      plotW,
      topPad,
      plotBot,
      priceToY,
      hoverY,
      avoidY,
      isLight: false,
      formatCompactUsd: formatUsd,
    });

    expect(pills).toHaveLength(4);
    const byPriceDesc = [...pills].sort((a, b) => b.band.center_price - a.band.center_price);
    for (let i = 1; i < byPriceDesc.length; i += 1) {
      expect(byPriceDesc[i].y).toBeGreaterThanOrEqual(byPriceDesc[i - 1].y + byPriceDesc[i - 1].h + 3);
    }
    const short100 = byPriceDesc.find((p) => p.band.leverage_tier === 100 && p.band.is_short_liquidation)!;
    const long100 = byPriceDesc.find((p) => p.band.leverage_tier === 100 && !p.band.is_short_liquidation)!;
    expect(short100.y + short100.h).toBeLessThanOrEqual(avoidY - 2);
    expect(long100.y).toBeGreaterThanOrEqual(avoidY + 2);
  });

  it('stays monotonic and non-overlapping when avoidY squeezes one edge or viewport height is tight', () => {
    const plotW = 688;
    const { candlePlotW } = computeChartPlotGeometry(plotW);
    const topPad = 42;
    const plotBot = 240;
    const priceToY = (p: number) => topPad + ((94 - p) / 24) * (plotBot - topPad);
    // Live price pushed close to topPad so upper avoidY room holds at most 1 pill
    const avoidY = topPad + 20;

    const bands = [
      makeBand(50, true, 92.5, 93.0, 3_620_000),
      makeBand(100, true, 91.8, 92.2, 1_810_000),
      makeBand(100, false, 88.0, 88.4, 5_800_000),
      makeBand(50, false, 84.0, 84.5, 11_590_000),
    ];

    const { pills } = layoutLiquidationBandOverlays({
      bands,
      candlePlotW,
      plotW,
      topPad,
      plotBot,
      priceToY,
      hoverY: null,
      avoidY,
      isLight: false,
      formatCompactUsd: formatUsd,
    });

    expect(pills).toHaveLength(4);
    const byPriceDesc = [...pills].sort((a, b) => b.band.center_price - a.band.center_price);
    for (let i = 0; i < byPriceDesc.length; i += 1) {
      expect(byPriceDesc[i].y).toBeGreaterThanOrEqual(topPad + 2);
      expect(byPriceDesc[i].y + byPriceDesc[i].h).toBeLessThanOrEqual(plotBot - 2);
      if (i > 0) {
        expect(byPriceDesc[i].y).toBeGreaterThanOrEqual(byPriceDesc[i - 1].y + byPriceDesc[i - 1].h + 3);
      }
    }
  });

  it('handles lower-edge avoidY squeeze, fractional avoidY, and globalCap truncation monotonically', () => {
    const plotW = 688;
    const { candlePlotW } = computeChartPlotGeometry(plotW);
    const topPad = 42;
    const plotBot = 104; // minY=44, maxY=87 -> step=18 -> globalCap = 1 + floor(43/18) = 3
    const priceToY = (p: number) => topPad + ((94 - p) / 24) * (plotBot - topPad);
    const avoidY = plotBot - 10.4; // fractional avoidY near bottom edge

    const bands = [
      makeBand(10, true, 90, 91, 2_000_000),
      makeBand(25, true, 86, 87, 3_000_000),
      makeBand(100, true, 82.2, 82.6, 1_810_000),
      makeBand(100, false, 81.2, 81.6, 5_800_000),
      makeBand(50, false, 80.3, 80.8, 11_590_000),
    ];

    const { pills } = layoutLiquidationBandOverlays({
      bands,
      candlePlotW,
      plotW,
      topPad,
      plotBot,
      priceToY,
      hoverY: priceToY(90.5),
      avoidY,
      isLight: false,
      formatCompactUsd: formatUsd,
    });

    // globalCap is 3: hovered 10x short + 100x short + 100x long retained
    expect(pills).toHaveLength(3);
    expect(pills.some((p) => p.band.leverage_tier === 10 && p.band.is_short_liquidation)).toBe(true);
    expect(pills.some((p) => p.band.leverage_tier === 100 && p.band.is_short_liquidation)).toBe(true);
    expect(pills.some((p) => p.band.leverage_tier === 100 && !p.band.is_short_liquidation)).toBe(true);

    const byPriceDesc = [...pills].sort((a, b) => b.band.center_price - a.band.center_price);
    for (let i = 0; i < byPriceDesc.length; i += 1) {
      expect(byPriceDesc[i].y).toBeGreaterThanOrEqual(topPad + 2);
      expect(byPriceDesc[i].y + byPriceDesc[i].h).toBeLessThanOrEqual(plotBot - 2);
      if (i > 0) {
        expect(byPriceDesc[i].y).toBeGreaterThanOrEqual(byPriceDesc[i - 1].y + byPriceDesc[i - 1].h + 3);
      }
    }
  });

  it('preserves official Binance bright hues (#0ECB81 / #F6465D) on opaque white pill backdrops in light mode', () => {
    const plotW = 688;
    const { candlePlotW } = computeChartPlotGeometry(plotW);
    const priceToY = (p: number) => 42 + ((49000 - p) / 4000) * 300;
    const bands = [
      makeBand(100, true, 47700, 47850, 68_720_000),
      makeBand(100, false, 47000, 47150, 166_190_000),
    ];

    const { pills } = layoutLiquidationBandOverlays({
      bands,
      candlePlotW,
      plotW,
      topPad: 42,
      plotBot: 342,
      priceToY,
      hoverY: null,
      isLight: true,
      formatCompactUsd: formatUsd,
    });

    expect(pills).toHaveLength(2);
    const shortPill = pills.find((p) => p.band.is_short_liquidation);
    const longPill = pills.find((p) => !p.band.is_short_liquidation);
    expect(shortPill?.textColor).toBe('#0ECB81');
    expect(longPill?.textColor).toBe('#F6465D');
    for (const pill of pills) {
      expect(pill.bgColor).toMatch(/^rgba\(255,\s*255,\s*255,\s*0\.9[06]\)$/);
    }
  });

  it('filters out NaN/non-finite leverage_tier and intensity_pct bands without producing NaN coordinates (#266)', () => {
    const plotW = 688;
    const { candlePlotW } = computeChartPlotGeometry(plotW);
    const priceToY = (p: number) => 42 + ((49000 - p) / 4000) * 300;
    const bands = [
      makeBand(Number.NaN, true, 47700, 47850, 68_720_000),
      { ...makeBand(50, false, 47000, 47150, 50_000_000), intensity_pct: Number.NaN },
      makeBand(25, false, 46500, 46650, 40_000_000),
    ];

    const res = layoutLiquidationBandOverlays({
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

    for (const r of res.bandRects) {
      expect(Number.isFinite(r.clampedTop)).toBe(true);
      expect(Number.isFinite(r.clampedBot)).toBe(true);
      expect(Number.isFinite(r.centerY)).toBe(true);
      expect(r.fillStyle).not.toContain('NaN');
    }
    expect(res.pills.length).toBeGreaterThanOrEqual(1);
    for (const p of res.pills) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(p.text).not.toContain('NaN');
    }
  });

  it('avoids multiple horizontal avoidYs (live price plus trader entry/liq lines) (#436)', () => {
    const plotW = 688;
    const { candlePlotW } = computeChartPlotGeometry(plotW);
    const priceToY = (p: number) => 42 + ((49000 - p) / 4000) * 300;
    const livePriceY = priceToY(47300);
    const traderEntryY = priceToY(47900);
    const traderLiqY = priceToY(46600);

    const bands = [
      makeBand(100, true, 47880, 47940, 88_000_000),
      makeBand(50, true, 47280, 47330, 120_000_000),
      makeBand(25, false, 46580, 46630, 150_000_000),
    ];

    const { pills } = layoutLiquidationBandOverlays({
      bands,
      candlePlotW,
      plotW,
      topPad: 42,
      plotBot: 342,
      priceToY,
      hoverY: null,
      avoidY: livePriceY,
      avoidYs: [traderEntryY, traderLiqY],
      isLight: false,
      formatCompactUsd: formatUsd,
    });

    expect(pills).toHaveLength(3);
    for (const lineY of [livePriceY, traderEntryY, traderLiqY]) {
      for (const pill of pills) {
        const clearsLine = pill.y + pill.h <= lineY - 1 || pill.y >= lineY + 1;
        expect(clearsLine).toBe(true);
      }
    }

    // Fallback when avoidY is null and avoidYs overflow a tight gap: keeps single-line avoidance on remaining avoidY
    const tightRes = layoutLiquidationBandOverlays({
      bands: [
        makeBand(100, true, 47800, 47850, 80_000_000),
        makeBand(50, true, 47700, 47750, 70_000_000),
        makeBand(25, false, 47600, 47650, 60_000_000),
      ],
      candlePlotW,
      plotW,
      topPad: 42,
      plotBot: 120,
      priceToY: (p: number) => 42 + ((48000 - p) / 500) * 78,
      hoverY: null,
      avoidY: null,
      avoidYs: [60, 72],
      isLight: false,
      formatCompactUsd: formatUsd,
    });
    expect(tightRes.pills).toHaveLength(3);
    for (const pill of tightRes.pills) {
      expect(pill.y + pill.h <= 71 || pill.y >= 73).toBe(true);
    }
  });
});
