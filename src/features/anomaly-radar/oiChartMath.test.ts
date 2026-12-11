import { describe, expect, it } from 'vitest';
import {
  buildOiChartModel,
  formatLiqTapeNotionalUsd,
  formatOiAxisLabels,
  formatOiCompactDollar,
  formatOiDurationSpanZh,
  formatSignedCompactUsd,
  formatSignedPct,
  formatThresholdUsdCompact,
  pickNearestOiPointIndex,
} from './oiChartMath';

describe('oiChartMath', () => {
  it('returns null when fewer than 2 valid positive OI points are provided', () => {
    expect(buildOiChartModel([])).toBeNull();
    expect(
      buildOiChartModel([
        { timestamp_ms: 1796450000000, open_interest_qty: 100, open_interest_usdt: 1_000_000, change_pct: 0 },
      ]),
    ).toBeNull();
    expect(
      buildOiChartModel([
        { timestamp_ms: 1796450000000, open_interest_qty: 0, open_interest_usdt: 0, change_pct: 0 },
        { timestamp_ms: 1796450300000, open_interest_qty: 100, open_interest_usdt: 1_000_000, change_pct: 0 },
      ]),
    ).toBeNull();
  });

  it('formats signed compact USD and percentages without producing $-X or -0.00% artifacts', () => {
    expect(formatOiCompactDollar(-54_100_000)).toBe('-$54.10M');
    expect(formatOiCompactDollar(-0.4)).toBe('$0');
    expect(formatLiqTapeNotionalUsd(0.36)).toBe('< $1');
    expect(formatLiqTapeNotionalUsd(0.99)).toBe('< $1');
    expect(formatLiqTapeNotionalUsd(1)).toBe('$1');
    expect(formatLiqTapeNotionalUsd(1_254_900)).toBe('$1.25M');
    expect(formatLiqTapeNotionalUsd(0)).toBe('$0');
    expect(formatSignedCompactUsd(-54_100_000)).toBe('-$54.10M');
    expect(formatSignedCompactUsd(275_000_000)).toBe('+$275.00M');
    expect(formatSignedCompactUsd(0)).toBe('$0');
    expect(formatSignedPct(-0.001)).toBe('+0.00%');
    expect(formatSignedPct(-0.3)).toBe('-0.30%');
    expect(formatOiAxisLabels(-10, -20, -30)).toEqual(['-$10', '-$20', '-$30']);
  });

  it('guards non-positive timestamps in duration span and date detection', () => {
    const now = new Date(2026, 11, 8, 12, 0, 0).getTime();
    expect(formatOiDurationSpanZh(0, now)).toBe('区间序列');
    expect(formatOiDurationSpanZh(-100, now)).toBe('区间序列');
    const model = buildOiChartModel([
      { timestamp_ms: 0, open_interest_qty: 1000, open_interest_usdt: 500_000_000, change_pct: 0 },
      { timestamp_ms: now, open_interest_qty: 1010, open_interest_usdt: 505_000_000, change_pct: 1 },
    ]);
    expect(model).not.toBeNull();
    expect(model!.spanLabel).toBe('区间序列');
    expect(model!.startTimeLabel).toBe('--');
    expect(model!.endTimeLabel).toBe('12:00');
  });

  it('increases decimal precision on Y-axis labels when OI spread is narrow so max and min ticks stay distinct', () => {
    const [top, mid, bot] = formatOiAxisLabels(19_314_000_000, 19_312_500_000, 19_311_000_000);
    expect(top).toBe('$19.314B');
    expect(mid).toBe('$19.313B');
    expect(bot).toBe('$19.311B');
    expect(top).not.toBe(bot);

    const [top2, mid2, bot2] = formatOiAxisLabels(5_006_000_000, 5_003_000_000, 5_000_000_000);
    expect(top2).toBe('$5.006B');
    expect(mid2).toBe('$5.003B');
    expect(bot2).toBe('$5.000B');
    expect(new Set([top2, mid2, bot2]).size).toBe(3);
  });

  it('promotes OI axis labels across K/M/B rounding boundaries without rendering $1000.00M or $1000.00K (#557)', () => {
    expect(formatOiAxisLabels(999_999_900, 950_000_000, 900_000_000)).toEqual([
      '$1.00B',
      '$0.95B',
      '$0.90B',
    ]);
    expect(formatOiAxisLabels(999_999, 950_000, 900_000)).toEqual([
      '$1.00M',
      '$0.95M',
      '$0.90M',
    ]);
    expect(formatOiAxisLabels(999.6, 950, 900)).toEqual([
      '$1.00K',
      '$0.95K',
      '$0.90K',
    ]);
    expect(formatThresholdUsdCompact(999_600)).toBe('$1M');
    expect(formatThresholdUsdCompact(999_950_000)).toBe('$1B');
    expect(formatThresholdUsdCompact(1_500_000_000)).toBe('$1.5B');
    expect(formatThresholdUsdCompact(999.6)).toBe('$1K');
    expect(formatThresholdUsdCompact(50_000)).toBe('$50K');
  });

  it('centers flat OI series and computes accurate time span labels across 5m..4h ranges', () => {
    const t0 = new Date(2026, 11, 4, 12, 0, 0).getTime();
    const flat = buildOiChartModel([
      { timestamp_ms: t0, open_interest_qty: 1000, open_interest_usdt: 500_000_000, change_pct: 0 },
      { timestamp_ms: t0 + 300_000, open_interest_qty: 1000, open_interest_usdt: 500_000_000, change_pct: 0 },
    ]);
    expect(flat).not.toBeNull();
    expect(flat!.deltaPct).toBe(0);
    expect(flat!.points[0].yPct).toBeCloseTo(50, 5);
    expect(flat!.points[1].yPct).toBeCloseTo(50, 5);

    expect(formatOiDurationSpanZh(t0, t0 + 2 * 3_600_000)).toBe('近 2h');
    expect(formatOiDurationSpanZh(t0, t0 + 4 * 86_400_000)).toBe('近 4天');

    const fourDay = buildOiChartModel([
      { timestamp_ms: t0, open_interest_qty: 1000, open_interest_usdt: 500_000_000, change_pct: 0 },
      { timestamp_ms: t0 + 4 * 86_400_000, open_interest_qty: 850, open_interest_usdt: 425_000_000, change_pct: -15 },
    ]);
    expect(fourDay!.rising).toBe(false);
    expect(fourDay!.deltaPct).toBeCloseTo(-15, 2);
    expect(fourDay!.startTimeLabel).toBe('12-04 12:00');
    expect(fourDay!.endTimeLabel).toBe('12-08 12:00');
  });

  it('clamps hover pointer coordinates cleanly when picking nearest OI point', () => {
    expect(pickNearestOiPointIndex(-20, 0, 300, 24)).toBe(0);
    expect(pickNearestOiPointIndex(150, 0, 300, 3)).toBe(1);
    expect(pickNearestOiPointIndex(999, 0, 300, 24)).toBe(23);
    expect(pickNearestOiPointIndex(100, 0, 0, 24)).toBeNull();
  });

  it('guards formatOiAxisLabels and buildOiChartModel against non-finite values and large arrays (#266)', () => {
    expect(formatOiAxisLabels(Number.NaN, 100, 50)).toEqual(['--', '--', '--']);
    const bigPoints = Array.from({ length: 150000 }, (_, i) => ({
      timestamp_ms: 1_700_000_000_000 + i * 300_000,
      open_interest_qty: 1000,
      open_interest_usdt: 1_000_000_000 + (i % 100) * 100_000,
      change_pct: 0.1,
    }));
    const model = buildOiChartModel(bigPoints);
    expect(model).not.toBeNull();
    expect(Number.isFinite(model!.axisMidUsdt)).toBe(true);
    expect(Number.isFinite(model!.minUsdt)).toBe(true);
    expect(Number.isFinite(model!.maxUsdt)).toBe(true);
  });
});
