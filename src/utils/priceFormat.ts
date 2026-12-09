import { defaultSymbolTradeSpec } from '../features/futures/copySizing';

/** Return true iff `val` is a finite JS number (excludes NaN, ±Infinity, null, undefined). */
export function isFiniteNumber(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val);
}

/** Coerce any non-finite or non-numeric runtime value to a finite fallback. */
export function toFiniteNumber(val: unknown, fallback = 0): number {
  return isFiniteNumber(val) ? val : fallback;
}

/** Clamp decimal precision to a safe integer within `[0, max]` (prevents RangeError in toFixed/Intl). */
export function clampPrecision(precision: unknown, fallback = 2, max = 20): number {
  const safeMax = Math.max(0, Math.min(20, Math.floor(max)));
  const raw = isFiniteNumber(precision) ? Math.floor(precision) : fallback;
  return Math.max(0, Math.min(safeMax, raw));
}

/** Format any numeric value with fixed decimals, returning `fallback` for null/undefined/NaN/Infinity. */
export function formatFixed(val: unknown, digits = 2, fallback = '--'): string {
  if (!isFiniteNumber(val)) return fallback;
  return val.toFixed(clampPrecision(digits, 2, 20));
}

/** Format a percentage value with fixed decimals (e.g. `12.34%`), returning `fallback` if non-finite. */
export function formatPct(val: unknown, digits = 2, fallback = '--'): string {
  if (!isFiniteNumber(val)) return fallback;
  return `${val.toFixed(clampPrecision(digits, 2, 20))}%`;
}

/** Format a signed percentage value (e.g. `+12.34%` / `-5.00%`), returning `fallback` if non-finite. */
export function formatSignedPct(val: unknown, digits = 2, fallback = '--'): string {
  if (!isFiniteNumber(val)) return fallback;
  const d = clampPrecision(digits, 2, 20);
  return `${val >= 0 ? '+' : ''}${val.toFixed(d)}%`;
}

/** Format a number with `en-US` locale grouping while guarding non-finite inputs and digit bounds. */
export function formatLocaleNumber(
  val: unknown,
  options: Intl.NumberFormatOptions = {},
  fallback = '--',
): string {
  if (!isFiniteNumber(val)) return fallback;
  const safeOptions: Intl.NumberFormatOptions = { ...options };
  if (safeOptions.minimumFractionDigits !== undefined) {
    safeOptions.minimumFractionDigits = clampPrecision(safeOptions.minimumFractionDigits, 0, 20);
  }
  if (safeOptions.maximumFractionDigits !== undefined) {
    const minD = safeOptions.minimumFractionDigits ?? 0;
    safeOptions.maximumFractionDigits = Math.max(
      minD,
      clampPrecision(safeOptions.maximumFractionDigits, minD, 20),
    );
  }
  return val.toLocaleString('en-US', safeOptions);
}

/** Format a compact USD string... */
export function formatTimeZh(ms: unknown, fallback = '--'): string {
  if (!isFiniteNumber(ms) || ms <= 0) return fallback;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleTimeString('zh-CN', { hour12: false });
}

/** Format a localized date+time string for valid positive epoch ms, else `fallback`. */
export function formatDateTimeZh(
  ms: unknown,
  options: Intl.DateTimeFormatOptions = { hour12: false },
  fallback = '--',
): string {
  if (!isFiniteNumber(ms) || ms <= 0) return fallback;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleString('zh-CN', options);
}

/** Format USD notional compactly (e.g. `1.23B`, `4.56M`, `78.9K`), returning `fallback` if non-finite. */
export function formatCompactUsd(val: unknown, fallback = '--'): string {
  if (!isFiniteNumber(val)) return fallback;
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
  return val.toFixed(0);
}

/** Format a numeric price to an exact fixed decimal precision with thousands separators. */
export function formatByPrecision(val: number, precision: number): string {
  if (!isFiniteNumber(val)) return '--';
  const digits = clampPrecision(precision, 2, 10);
  return val.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/** Format a price using the symbol's Binance Futures tick precision. */
export function formatSymbolPrice(val: number, symbol: string): string {
  const spec = defaultSymbolTradeSpec(symbol);
  return formatByPrecision(val, spec.price_precision);
}

/**
 * Derive consistent fixed decimal digits by price magnitude (and optional symbol spec floor)
 * so trailing zeros are never dropped and low-price coins (e.g. 1000PEPEUSDT) keep full precision.
 */
export function smartPriceDecimals(val: number, symbol?: string): number {
  const abs = isFiniteNumber(val) ? Math.abs(val) : 1000;
  let magDecimals = 2;
  if (abs >= 100) {
    magDecimals = 2;
  } else if (abs >= 1) {
    magDecimals = 4;
  } else if (abs >= 0.01) {
    magDecimals = 5;
  } else if (abs >= 0.001) {
    magDecimals = 6;
  } else if (abs >= 0.0001) {
    magDecimals = 7;
  } else {
    magDecimals = 8;
  }
  const cleanSym = symbol?.trim();
  if (cleanSym) {
    return Math.max(magDecimals, defaultSymbolTradeSpec(cleanSym).price_precision);
  }
  return magDecimals;
}

/** Format a price with fixed magnitude-based (or explicitly shared) decimal precision. */
export function formatSmartPrice(
  val: number,
  decimalsOverride?: number,
  symbol?: string,
): string {
  if (!isFiniteNumber(val)) return '--';
  const digits =
    decimalsOverride !== undefined ? decimalsOverride : smartPriceDecimals(val, symbol);
  return formatByPrecision(val, digits);
}
