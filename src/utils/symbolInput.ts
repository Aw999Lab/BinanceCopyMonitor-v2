export const FUTURES_SYMBOL_PATTERN = /^[A-Z0-9]{4,20}$/;

const COIN_M_SYMBOL_RE = /^([A-Z0-9]+)USD_(?:PERP|\d{6})$/;
const USDM_DELIVERY_SYMBOL_RE = /^([A-Z0-9]+(?:USDT|USDC))_(?:PERP|\d{6})$/;

export const FUTURES_SYMBOL_FORMAT_ERROR =
  '合约代码格式无效：请输入 4–20 位大写字母或数字（如 XRPUSDT）';

/** Normalizes and validates a Binance futures symbol; returns null when malformed. */
export function parseFuturesSymbolInput(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase();
  return FUTURES_SYMBOL_PATTERN.test(cleaned) ? cleaned : null;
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
