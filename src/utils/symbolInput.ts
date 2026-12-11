export const FUTURES_SYMBOL_PATTERN = /^[A-Z0-9]{4,20}$/;
export const FUTURES_SYMBOL_INPUT_MAX_LEN = 32;

const COIN_M_SYMBOL_RE = /^([A-Z0-9]+)USD_(?:PERP|\d{6})$/;
const USDM_DELIVERY_SYMBOL_RE = /^([A-Z0-9]+(?:USDT|USDC))_(?:PERP|\d{6})$/;
const SHORTHAND_BASE_COIN_RE = /^[A-Z0-9]{2,5}$/;
const QUOTE_ONLY_TOKENS = new Set(['USDT', 'USDC', 'BUSD', 'FDUSD', 'TUSD', 'USDS']);

export const FUTURES_SYMBOL_FORMAT_ERROR =
  '合约代码格式无效：请输入合约代码或币种简称（如 XRPUSDT 或 XRP）';

/** Normalizes and validates a Binance futures symbol; returns null when malformed. */
export function parseFuturesSymbolInput(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase();
  return FUTURES_SYMBOL_PATTERN.test(cleaned) ? cleaned : null;
}

/**
 * Resolves user custom-symbol input: maps Coin-M/delivery symbols and auto-completes
 * common 2–5 char base coin shorthands (e.g. `BTC` -> `BTCUSDT`, `XRP` -> `XRPUSDT`)
 * while leaving longer unknown inputs (e.g. `NOTACOIN`) intact for API validation.
 */
export function resolveFuturesSymbolInput(
  raw: string,
): { symbol: string; autoCompletedFrom?: string } | null {
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return null;
  if (cleaned.includes('_')) {
    const mapped = mapSymbolToUsdmChart(cleaned);
    return mapped ? { symbol: mapped } : null;
  }
  if (!/^[A-Z0-9]{2,20}$/.test(cleaned) || QUOTE_ONLY_TOKENS.has(cleaned)) {
    return null;
  }
  if (
    SHORTHAND_BASE_COIN_RE.test(cleaned) &&
    !cleaned.endsWith('USDT') &&
    !cleaned.endsWith('USDC')
  ) {
    return { symbol: `${cleaned}USDT`, autoCompletedFrom: cleaned };
  }
  return FUTURES_SYMBOL_PATTERN.test(cleaned) ? { symbol: cleaned } : null;
}

/**
 * Maps Coin-M inverse futures symbols (e.g. BTCUSD_PERP, ETHUSD_260327)
 * or USD-M delivery symbols (e.g. ETHUSDT_260327) to their corresponding
 * USD-M perpetual symbol (BTCUSDT, ETHUSDT) for USD-M chart/derivatives
 * lookups. Falls back to parseFuturesSymbolInput.
 */
export function mapSymbolToUsdmChart(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase();
  const usdmDelivery = USDM_DELIVERY_SYMBOL_RE.exec(cleaned);
  if (usdmDelivery) {
    return parseFuturesSymbolInput(usdmDelivery[1]);
  }
  const coinM = COIN_M_SYMBOL_RE.exec(cleaned);
  if (coinM) {
    const base = coinM[1];
    const pair = `${base}USD`;
    if (
      pair === 'BUSD' ||
      pair === 'TUSD' ||
      pair === 'FDUSD' ||
      pair === 'USDS'
    ) {
      return null;
    }
    return parseFuturesSymbolInput(`${base}USDT`);
  }
  return parseFuturesSymbolInput(cleaned);
}
