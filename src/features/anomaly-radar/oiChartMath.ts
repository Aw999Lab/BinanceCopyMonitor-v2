import type { OiSeriesPoint } from '../../bridge/types';
import {
  formatCompactDollar,
  formatSignedPct as formatBaseSignedPct,
} from '../../utils/priceFormat';

export interface OiChartPoint {
  index: number;
  timestampMs: number;
  openInterestUsdt: number;
  changePct: number;
  cumulativeDeltaUsd: number;
  cumulativeDeltaPct: number;
  xPct: number;
  yPct: number;
}

export interface OiChartModel {
  points: OiChartPoint[];
  rising: boolean;
  startUsdt: number;
  endUsdt: number;
  minUsdt: number;
  maxUsdt: number;
  axisMinUsdt: number;
  axisMidUsdt: number;
  axisMaxUsdt: number;
  deltaUsd: number;
  deltaPct: number;
  amplitudePct: number;
  maxTickLabel: string;
  midTickLabel: string;
  minTickLabel: string;
  startTimeLabel: string;
  midTimeLabel: string;
  endTimeLabel: string;
  spanLabel: string;
}

export function formatOiCompactDollar(val: unknown): string {
  return formatCompactDollar(val, '$0');
}

/** Format alert threshold USD amounts compactly with rounding carry and K/M/B tiers (e.g. `$50K`, `$1.5M`, `$1B`). */
export function formatThresholdUsdCompact(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return '$0';
  const formatScaled = (scaled: number, suffix: string) => {
    const fixed1 = scaled.toFixed(1);
    return `$${fixed1.endsWith('.0') ? fixed1.slice(0, -2) : fixed1}${suffix}`;
  };
  if (usd >= 1_000_000_000 || Number((usd / 1_000_000).toFixed(1)) >= 1_000) {
    return formatScaled(usd / 1_000_000_000, 'B');
  }
  if (usd >= 1_000_000 || Math.round(usd / 1_000) >= 1_000) {
    return formatScaled(usd / 1_000_000, 'M');
  }
  if (usd >= 1_000 || Math.round(usd) >= 1_000) {
    return `$${Math.round(usd / 1_000)}K`;
  }
  return `$${Math.round(usd)}`;
}

/** Format live liquidation tape notional, showing `< $1` for positive sub-dollar dust instead of `$0`. */
export function formatLiqTapeNotionalUsd(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '$0';
  if (val < 1) return '< $1';
  return formatCompactDollar(val, '$0');
}

export function formatSignedCompactUsd(val: number): string {
  if (!Number.isFinite(val) || Math.abs(val) < 0.5) return '$0';
  const prefix = val > 0 ? '+' : '-';
  return `${prefix}${formatCompactDollar(Math.abs(val), '$0')}`;
}

export function formatSignedPct(pct: number): string {
  return formatBaseSignedPct(pct, 2, '+0.00%');
}

export function formatOiAxisLabels(
  maxV: number,
  midV: number,
  minV: number,
): [string, string, string] {
  if (!Number.isFinite(maxV) || !Number.isFinite(midV) || !Number.isFinite(minV)) {
    return ['--', '--', '--'];
  }
  const ref = Math.max(Math.abs(maxV), Math.abs(minV), 1);
  let divisor = 1;
  let suffix = '';
  if (ref >= 1_000_000_000 || Number((ref / 1_000_000).toFixed(2)) >= 1_000) {
    divisor = 1_000_000_000;
    suffix = 'B';
  } else if (ref >= 1_000_000 || Number((ref / 1_000).toFixed(2)) >= 1_000) {
    divisor = 1_000_000;
    suffix = 'M';
  } else if (ref >= 1_000 || Number(ref.toFixed(0)) >= 1_000) {
    divisor = 1_000;
    suffix = 'K';
  }

  let decimals = divisor === 1 ? 0 : 2;
  const fmt = (v: number, d: number) => {
    if (!Number.isFinite(v)) return '--';
    const scaled = Math.abs(v) / divisor;
    const formatted = scaled.toFixed(d);
    const isZero = Number(formatted) === 0;
    const sign = !isZero && v < 0 ? '-' : '';
    return `${sign}$${formatted}${suffix}`;
  };

  if (maxV > minV) {
    while (
      decimals < 4 &&
      (fmt(maxV, decimals) === fmt(midV, decimals) ||
        fmt(midV, decimals) === fmt(minV, decimals) ||
        fmt(maxV, decimals) === fmt(minV, decimals))
    ) {
      decimals += 1;
    }
  }

  return [fmt(maxV, decimals), fmt(midV, decimals), fmt(minV, decimals)];
}

export function formatOiTimestamp(tsMs: number, includeDate: boolean): string {
  if (!Number.isFinite(tsMs) || tsMs <= 0) return '--';
  const d = new Date(tsMs);
  if (Number.isNaN(d.getTime())) return '--';
  const pad = (n: number) => String(n).padStart(2, '0');
  const timePart = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (!includeDate) return timePart;
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${timePart}`;
}

export function formatOiDurationSpanZh(startMs: number, endMs: number): string {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs <= 0 || endMs <= 0) {
    return '区间序列';
  }
  const diff = endMs - startMs;
  if (diff <= 0) return '区间序列';
  if (diff < 60_000) return '近 1m 内';
  if (diff < 3_600_000) return `近 ${Math.max(1, Math.round(diff / 60_000))}m`;
  if (diff < 86_400_000) {
    const hours = (diff / 3_600_000).toFixed(1).replace(/\.0$/, '');
    return `近 ${hours}h`;
  }
  const days = (diff / 86_400_000).toFixed(1).replace(/\.0$/, '');
  return `近 ${days}天`;
}

export function pickNearestOiPointIndex(
  clientX: number,
  rectLeft: number,
  rectWidth: number,
  count: number,
): number | null {
  if (count <= 0 || !Number.isFinite(clientX) || !Number.isFinite(rectLeft) || !Number.isFinite(rectWidth) || rectWidth <= 0) {
    return null;
  }
  if (count === 1) return 0;
  const rawRatio = (clientX - rectLeft) / rectWidth;
  const clamped = Math.min(1, Math.max(0, rawRatio));
  return Math.round(clamped * (count - 1));
}

export function buildOiChartModel(rawPoints: OiSeriesPoint[]): OiChartModel | null {
  const valid = rawPoints.filter(
    (p) => Number.isFinite(p.open_interest_usdt) && p.open_interest_usdt > 0,
  );
  if (valid.length < 2) return null;

  const startUsdt = valid[0].open_interest_usdt;
  const endUsdt = valid[valid.length - 1].open_interest_usdt;
  let minUsdt = startUsdt;
  let maxUsdt = startUsdt;
  for (let i = 1; i < valid.length; i += 1) {
    const v = valid[i].open_interest_usdt;
    if (v < minUsdt) minUsdt = v;
    if (v > maxUsdt) maxUsdt = v;
  }

  const deltaUsd = endUsdt - startUsdt;
  const deltaPct = startUsdt > 1e-6 && Number.isFinite(deltaUsd) ? (deltaUsd / startUsdt) * 100 : 0;
  const rangeSpan = maxUsdt - minUsdt;
  const amplitudePct =
    minUsdt > 1e-6 && Number.isFinite(rangeSpan) ? (rangeSpan / minUsdt) * 100 : 0;

  let axisMinUsdt = minUsdt;
  let axisMaxUsdt = maxUsdt;
  if (maxUsdt === minUsdt) {
    const halfPad = Math.max(maxUsdt * 0.001, 1e-6);
    axisMinUsdt = Math.max(0, minUsdt - halfPad);
    axisMaxUsdt = Number.isFinite(maxUsdt + halfPad) ? maxUsdt + halfPad : maxUsdt;
  }
  const rawDiff = axisMaxUsdt - axisMinUsdt;
  const axisSpan = Number.isFinite(rawDiff) ? Math.max(rawDiff, 1e-9) : Number.MAX_VALUE;
  const axisMidUsdt = axisMinUsdt / 2 + axisMaxUsdt / 2;

  const points: OiChartPoint[] = valid.map((pt, idx) => {
    const cumUsd = pt.open_interest_usdt - startUsdt;
    const cumPct = startUsdt > 1e-6 ? (cumUsd / startUsdt) * 100 : 0;
    const xPct = (idx / (valid.length - 1)) * 100;
    const yPct = (1 - (pt.open_interest_usdt - axisMinUsdt) / axisSpan) * 100;
    return {
      index: idx,
      timestampMs: pt.timestamp_ms,
      openInterestUsdt: pt.open_interest_usdt,
      changePct: Number.isFinite(pt.change_pct) ? pt.change_pct : 0,
      cumulativeDeltaUsd: cumUsd,
      cumulativeDeltaPct: cumPct,
      xPct,
      yPct,
    };
  });

  const [maxTickLabel, midTickLabel, minTickLabel] = formatOiAxisLabels(
    axisMaxUsdt,
    axisMidUsdt,
    axisMinUsdt,
  );

  const startTs = valid[0].timestamp_ms;
  const midTs = valid[Math.floor((valid.length - 1) / 2)].timestamp_ms;
  const endTs = valid[valid.length - 1].timestamp_ms;
  const validRange = Number.isFinite(startTs) && Number.isFinite(endTs) && startTs > 0 && endTs > 0;
  const spanMs = validRange ? endTs - startTs : 0;
  const includeDate = validRange && spanMs >= 20 * 3_600_000;

  return {
    points,
    rising: endUsdt >= startUsdt,
    startUsdt,
    endUsdt,
    minUsdt,
    maxUsdt,
    axisMinUsdt,
    axisMidUsdt,
    axisMaxUsdt,
    deltaUsd,
    deltaPct,
    amplitudePct,
    maxTickLabel,
    midTickLabel,
    minTickLabel,
    startTimeLabel: formatOiTimestamp(startTs, includeDate),
    midTimeLabel: formatOiTimestamp(midTs, includeDate),
    endTimeLabel: formatOiTimestamp(endTs, includeDate),
    spanLabel: formatOiDurationSpanZh(startTs, endTs),
  };
}
