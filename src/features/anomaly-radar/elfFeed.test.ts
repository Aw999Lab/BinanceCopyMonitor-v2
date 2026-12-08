import { describe, expect, it } from 'vitest';
import type { ElfAnomalyItem } from '../../bridge/types';
import {
  isElfItemBullish,
  mergeElfAnomalies,
  mergeElfAnomaly,
  sortElfAnomaliesDesc,
} from './elfFeed';

function mkElf(overrides: Partial<ElfAnomalyItem>): ElfAnomalyItem {
  return {
    id: 'elf-1',
    kind: 'StageExtreme',
    symbol: 'ETHUSDT',
    is_bullish: true,
    headline: '[短线精灵] ETHUSDT 刷新 24H 阶段新高',
    detail: '突破前高 1517.7000 -> 现价 1518.1000',
    price: 1518.1,
    delta_pct: null,
    notional_usdt: null,
    phone_triggered: false,
    timestamp_ms: 1_000,
    ...overrides,
  };
}

describe('elfFeed helpers', () => {
  it('sorts anomalies strictly newest-first and keeps equal-timestamp newest insertion first', () => {
    const a = mkElf({ id: 'a', timestamp_ms: 1000 });
    const b = mkElf({ id: 'b', timestamp_ms: 3000 });
    const c = mkElf({ id: 'c', timestamp_ms: 2000 });
    const sorted = sortElfAnomaliesDesc([a, b, c]);
    expect(sorted.map((x) => x.id)).toEqual(['b', 'c', 'a']);

    const merged = mergeElfAnomaly([b, c], a);
    expect(merged.map((x) => x.id)).toEqual(['b', 'c', 'a']);

    const sameTsIncoming = mkElf({ id: 'd', timestamp_ms: 3000 });
    const mergedTie = mergeElfAnomaly([b, c, a], sameTsIncoming);
    expect(mergedTie.map((x) => x.id)).toEqual(['d', 'b', 'c', 'a']);

    // Startup historical load merges without clobbering already-arrived live events
    const mergedBatch = mergeElfAnomalies([a, b, c], [sameTsIncoming]);
    expect(mergedBatch.map((x) => x.id)).toEqual(['d', 'b', 'c', 'a']);
  });

  it('guards StageExtreme bullish/bearish color direction from headline even if flag is stale', () => {
    const lowBreakdown = mkElf({
      id: 'low-1',
      kind: 'StageExtreme',
      is_bullish: true,
      headline: '[短线精灵] ETHUSDT 跌破 24H 阶段新低',
    });
    expect(isElfItemBullish(lowBreakdown)).toBe(false);

    const highBreakout = mkElf({
      id: 'high-1',
      kind: 'StageExtreme',
      is_bullish: false,
      headline: '[短线精灵] ETHUSDT 刷新 24H 阶段新高',
    });
    expect(isElfItemBullish(highBreakout)).toBe(true);
  });
});
