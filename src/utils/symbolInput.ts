export const FUTURES_SYMBOL_PATTERN = /^[A-Z0-9]{4,20}$/;
export const FUTURES_SYMBOL_INPUT_MAX_LEN = 32;

const COIN_M_SYMBOL_RE = /^([A-Z0-9]+)USD_(?:PERP|\d{6})$/;
const USDM_DELIVERY_SYMBOL_RE = /^([A-Z0-9]+(?:USDT|USDC))_(?:PERP|\d{6})$/;
const SHORTHAND_BASE_COIN_RE = /^[A-Z0-9]{2,5}$/;
const QUOTE_ONLY_TOKENS = new Set(['USDT', 'USDC', 'BUSD', 'FDUSD', 'TUSD', 'USDS']);

const ZH_COIN_ALIASES: Record<string, string> = {
  比特币: 'BTC',
  大饼: 'BTC',
  以太坊: 'ETH',
  以太: 'ETH',
  二饼: 'ETH',
  索拉纳: 'SOL',
  索尔: 'SOL',
  狗狗币: 'DOGE',
  狗币: 'DOGE',
  币安币: 'BNB',
  瑞波币: 'XRP',
  瑞波: 'XRP',
  艾达币: 'ADA',
  艾达: 'ADA',
  雪崩: 'AVAX',
  波卡: 'DOT',
  莱特币: 'LTC',
  辣条: 'LTC',
  比特现金: 'BCH',
  链环: 'LINK',
  波场: 'TRX',
  柴犬币: '1000SHIB',
  佩佩: '1000PEPE',
  佩佩蛙: '1000PEPE',
  阿童木: 'ATOM',
  以太经典: 'ETC',
  小姨太: 'ETC',
  近协议: 'NEAR',
  阿普托斯: 'APT',
  吨币: 'TON',
  门罗: 'XMR',
  恒星: 'XLM',
  柚子: 'EOS',
  大零币: 'ZEC',
  黄金: 'XAU',
  白银: 'XAG',
};

function resolveZhCoinAlias(rawTrimmed: string): { symbol: string; autoCompletedFrom: string } | null {
  let quote: 'USDT' | 'USDC' = 'USDT';
  let core = rawTrimmed.replace(/\s+/g, '');
  const upper = core.toUpperCase();
  if (upper.endsWith('USDC')) {
    quote = 'USDC';
    core = core.slice(0, -4);
  } else if (upper.endsWith('USDT')) {
    core = core.slice(0, -4);
  }
  core = core.replace(/(?:永续合约|永续|合约)$/u, '');
  const base = ZH_COIN_ALIASES[core];
  if (!base) return null;
  const symbol = `${base}${quote}`;
  return FUTURES_SYMBOL_PATTERN.test(symbol)
    ? { symbol, autoCompletedFrom: rawTrimmed }
    : null;
}

export const FUTURES_SYMBOL_FORMAT_ERROR =
  '合约代码格式无效：请输入合约代码或币种简称/中文别名（如 BTCUSDT、BTC 或 比特币）';

/** Normalizes and validates a Binance futures symbol; returns null when malformed. */
export function parseFuturesSymbolInput(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase();
  return FUTURES_SYMBOL_PATTERN.test(cleaned) ? cleaned : null;
}

/**
 * Resolves user custom-symbol input: maps Chinese aliases, Coin-M/delivery symbols and auto-completes
 * common 2–5 char base coin shorthands (e.g. `BTC` -> `BTCUSDT`, `XRP` -> `XRPUSDT`)
 * while leaving longer unknown inputs (e.g. `NOTACOIN`) intact for API validation.
 */
export function resolveFuturesSymbolInput(
  raw: string,
): { symbol: string; autoCompletedFrom?: string } | null {
  const rawTrimmed = raw.trim();
  if (!rawTrimmed) return null;
  const zhAlias = resolveZhCoinAlias(rawTrimmed);
  if (zhAlias) return zhAlias;
  const cleaned = rawTrimmed.toUpperCase();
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
