export const FUTURES_SYMBOL_PATTERN = /^[A-Z0-9]{4,20}$/;

export const FUTURES_SYMBOL_FORMAT_ERROR =
  '合约代码格式无效：请输入 4–20 位大写字母或数字（如 XRPUSDT）';

/** Normalizes and validates a Binance futures symbol; returns null when malformed. */
export function parseFuturesSymbolInput(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase();
  return FUTURES_SYMBOL_PATTERN.test(cleaned) ? cleaned : null;
}
