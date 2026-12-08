import type { ElfAnomalyItem } from '../../bridge/types';

/**
 * Sort Short-Term Elf anomaly items strictly newest-first by `timestamp_ms`,
 * preserving incoming order for equal timestamps.
 */
export function sortElfAnomaliesDesc(items: readonly ElfAnomalyItem[]): ElfAnomalyItem[] {
  return [...items].sort((a, b) => b.timestamp_ms - a.timestamp_ms);
}

/**
 * Merge one or more incoming anomaly items into an existing list while deduplicating
 * by `id`, maintaining descending timestamp order, and bounding total length.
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
  return sortElfAnomaliesDesc(combined).slice(0, limit);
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
 * against mismatched direction flags on StageExtreme breakdown items.
 */
export function isElfItemBullish(item: ElfAnomalyItem): boolean {
  if (item.kind === 'StageExtreme') {
    if (item.headline.includes('跌破') || item.headline.includes('新低')) {
      return false;
    }
    if (item.headline.includes('刷新') || item.headline.includes('新高')) {
      return true;
    }
  }
  return item.is_bullish;
}
