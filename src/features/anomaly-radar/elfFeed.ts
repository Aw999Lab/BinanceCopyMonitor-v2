import type { ElfAnomalyItem } from '../../bridge/types';

/**
 * Sort Short-Term Elf anomaly items strictly newest-first by `timestamp_ms`,
 * preserving incoming order for equal timestamps.
 */
export function sortElfAnomaliesDesc(items: readonly ElfAnomalyItem[]): ElfAnomalyItem[] {
  return [...items].sort((a, b) => b.timestamp_ms - a.timestamp_ms);
}

/**
 * Collapse repeated `ExtremeFunding` items for the same symbol down to the newest entry
 * while preserving order and all distinct-symbol or non-funding events.
 */
export function dedupeExtremeFundingBySymbol(
  items: readonly ElfAnomalyItem[],
): ElfAnomalyItem[] {
  const seenFundingSymbols = new Set<string>();
  const out: ElfAnomalyItem[] = [];
  for (const item of items) {
    if (item.kind === 'ExtremeFunding') {
      const symKey = item.symbol.trim().toUpperCase();
      if (seenFundingSymbols.has(symKey)) {
        continue;
      }
      seenFundingSymbols.add(symKey);
    }
    out.push(item);
  }
  return out;
}

/**
 * Merge one or more incoming anomaly items into an existing list while deduplicating
 * by `id` and collapsing repeated `ExtremeFunding` per symbol, maintaining descending
 * timestamp order and bounding total length.
 */
export function mergeElfAnomalies(
  prev: readonly ElfAnomalyItem[],
  incoming: readonly ElfAnomalyItem[],
  limit = 120,
): ElfAnomalyItem[] {
  const seen = new Set<string>();
  const combined: ElfAnomalyItem[] = [];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      combined.push(item);
    }
  }
  for (const item of prev) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      combined.push(item);
    }
  }
  return dedupeExtremeFundingBySymbol(sortElfAnomaliesDesc(combined)).slice(0, limit);
}

/**
 * Insert or update a single live anomaly item while maintaining descending timestamp order
 * and bounded list retention.
 */
export function mergeElfAnomaly(
  prev: readonly ElfAnomalyItem[],
  incoming: ElfAnomalyItem,
  limit = 120,
): ElfAnomalyItem[] {
  return mergeElfAnomalies(prev, [incoming], limit);
}

/**
 * Resolve directional bullish/bearish tone for anomaly UI rendering, guarding
 * against stale or mismatched `is_bullish` flags across directional anomaly kinds.
 */
export function isElfItemBullish(item: ElfAnomalyItem): boolean {
  const headline = item.headline ?? '';
  const detail = item.detail ?? '';

  switch (item.kind) {
    case 'RapidPump':
      return true;
    case 'RapidDump':
      return false;
    case 'IntegerBreakout':
    case 'PriceTargetHit':
      if (headline.includes('向下') || headline.includes('失守') || headline.includes('跌破')) {
        return false;
      }
      if (headline.includes('向上') || headline.includes('突破')) {
        return true;
      }
      return item.is_bullish;
    case 'StageExtreme':
      if (headline.includes('跌破') || headline.includes('新低')) {
        return false;
      }
      if (headline.includes('刷新') || headline.includes('新高')) {
        return true;
      }
      return item.is_bullish;
    case 'ExtremeFunding': {
      if (detail.includes('正费率') || detail.includes('多头拥挤')) {
        return false;
      }
      if (detail.includes('负费率') || detail.includes('空头拥挤')) {
        return true;
      }
      if (typeof item.delta_pct === 'number' && Number.isFinite(item.delta_pct) && item.delta_pct !== 0) {
        return item.delta_pct < 0;
      }
      const pctMatch = headline.match(/([+-]?\s*\d+(?:\.\d+)?)%/);
      if (pctMatch) {
        const parsed = Number(pctMatch[1].replace(/\s+/g, ''));
        if (Number.isFinite(parsed) && parsed !== 0) {
          return parsed < 0;
        }
      }
      return item.is_bullish;
    }
    case 'LargeLiquidation':
      if (headline.includes('多单') || headline.includes('多头')) {
        return false;
      }
      if (headline.includes('空单') || headline.includes('空头')) {
        return true;
      }
      return item.is_bullish;
    case 'WhaleTrade':
      if (headline.includes('卖出') || headline.includes('砸盘') || headline.includes('空单')) {
        return false;
      }
      if (headline.includes('买入') || headline.includes('吃单') || headline.includes('多单')) {
        return true;
      }
      return item.is_bullish;
    case 'OiSurge':
      if (headline.includes('锐减')) {
        return false;
      }
      if (headline.includes('突增') || headline.includes('激增')) {
        return true;
      }
      if (typeof item.delta_pct === 'number' && Number.isFinite(item.delta_pct) && item.delta_pct !== 0) {
        return item.delta_pct > 0;
      }
      return item.is_bullish;
    default:
      return item.is_bullish;
  }
}
