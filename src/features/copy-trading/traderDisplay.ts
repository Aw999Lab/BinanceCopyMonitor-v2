const TRADER_TAG_LABELS: Record<string, string> = {
  API_KEY_TRADE: 'API 实盘',
  API: 'API 实盘',
  TRADFI: 'TradFi',
  HIGH_LEVERAGE: '高杠杆',
  MEDIUM_LEVERAGE: '10x-20x 杠杆',
  '10X_TO_20X_LEVERAGE': '10x-20x 杠杆',
  '10X_20X_LEVERAGE': '10x-20x 杠杆',
  LOW_LEVERAGE: '低杠杆',
  TOP_PERFORMER: '绩优带单',
  MONEY_MAKER: '盈利达人',
  MASTER: '大师带单',
  EXPERT: '专家带单',
  NEW_TRADER: '新锐带单',
  NEW_TALENT: '新锐带单',
  STEADY: '稳健型',
  CONSERVATIVE: '稳健型',
  AGGRESSIVE: '激进型',
  LOW_RISK: '低风险',
  MEDIUM_RISK: '中风险',
  HIGH_RISK: '高风险',
  LOW_DRAWDOWN: '低回撤',
  HIGH_WIN_RATE: '高胜率',
  WHALE: '大额资金',
};

const POSITION_STATUS_LABELS: Record<string, string> = {
  PARTIALLY_CLOSED: '部分平仓',
  ALL_CLOSED: '全部平仓',
  CLOSED: '已平仓',
  OPEN: '持仓中',
  ACTIVE: '进行中',
};

/** Maps upstream Binance copy-trading tag keys/enums to natural Simplified Chinese labels. */
export function formatTraderTag(rawTag: string): string {
  const trimmed = rawTag.trim();
  if (!trimmed) return '';
  const key = trimmed.replace(/[\s_-]+/g, '_').toUpperCase();
  return TRADER_TAG_LABELS[key] ?? trimmed;
}

/** Formats and deduplicates a trader's tag list while preserving order. */
export function formatTraderTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const label = formatTraderTag(raw);
    if (!label || seen.has(label)) continue;
    seen.add(label);
    result.push(label);
  }
  return result;
}

/** Localizes upstream position history side labels (`Long`/`Short`). */
export function formatPositionSide(side: string): string {
  const key = side.trim().toUpperCase();
  if (key === 'LONG') return '做多';
  if (key === 'SHORT') return '做空';
  return side.trim() || '--';
}

/** Localizes upstream position history status badges (`Partially Closed`/`All Closed`). */
export function formatPositionStatus(status: string): string {
  const trimmed = status.trim();
  if (!trimmed) return '--';
  const key = trimmed.replace(/[\s-]+/g, '_').toUpperCase();
  return POSITION_STATUS_LABELS[key] ?? trimmed;
}

/** Localizes raw order fill direction (`BUY`/`SELL` + `LONG`/`SHORT`/`BOTH`). */
export function formatOrderDirection(side: string, positionSide: string): string {
  const sKey = side.trim().toUpperCase();
  const pKey = positionSide.trim().toUpperCase();
  const sideLabel = sKey === 'BUY' ? '买入' : sKey === 'SELL' ? '卖出' : side.trim();
  const posLabel =
    pKey === 'LONG'
      ? '做多'
      : pKey === 'SHORT'
        ? '做空'
        : pKey === 'BOTH'
          ? ''
          : positionSide.trim();
  return posLabel ? `${sideLabel} (${posLabel})` : sideLabel;
}
