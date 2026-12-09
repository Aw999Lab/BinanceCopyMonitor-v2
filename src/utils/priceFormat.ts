import { defaultSymbolTradeSpec } from '../features/futures/copySizing';

/** Format a numeric price to an exact fixed decimal precision with thousands separators. */
export function formatByPrecision(val: number, precision: number): string {
  if (!Number.isFinite(val)) return '--';
  const safePrecision = Number.isFinite(precision) ? precision : 2;
  const digits = Math.max(0, Math.min(10, Math.floor(safePrecision)));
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
  const abs = Number.isFinite(val) ? Math.abs(val) : 1000;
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
  if (!Number.isFinite(val)) return '--';
  const digits =
    decimalsOverride !== undefined ? decimalsOverride : smartPriceDecimals(val, symbol);
  return formatByPrecision(val, digits);
}
