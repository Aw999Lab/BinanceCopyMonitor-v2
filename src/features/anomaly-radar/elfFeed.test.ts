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

  it('guards IntegerBreakout, ExtremeFunding, and directional kinds against stale is_bullish flags', () => {
    const intDown = mkElf({
      id: 'int-down',
      kind: 'IntegerBreakout',
      symbol: 'SOLUSDT',
      is_bullish: true,
      headline: '[短线精灵] SOLUSDT 向下失守整数关口 60',
      detail: '最新成交价 59.9800',
    });
    expect(isElfItemBullish(intDown)).toBe(false);

    const intUp = mkElf({
      id: 'int-up',
      kind: 'IntegerBreakout',
      symbol: 'SOLUSDT',
      is_bullish: false,
      headline: '[短线精灵] SOLUSDT 向上突破整数关口 60',
      detail: '最新成交价 60.0200',
    });
    expect(isElfItemBullish(intUp)).toBe(true);

    const posFunding = mkElf({
      id: 'fund-pos',
      kind: 'ExtremeFunding',
      symbol: 'DAMDUSDT',
      is_bullish: true,
      headline: '[极端费率] DAMDUSDT 资金费率 +0.2301%',
      detail: '正费率极值 · 多头拥挤谨防洗盘 · 标记价 10.0987',
      delta_pct: 0.2301,
    });
    expect(isElfItemBullish(posFunding)).toBe(false);

    const posFundingNoDelta = mkElf({
      id: 'fund-pos-no-delta',
      kind: 'ExtremeFunding',
      symbol: 'DAMDUSDT',
      is_bullish: true,
      headline: '[极端费率] DAMDUSDT 资金费率 +0.2301%',
      detail: '标记价 10.0987',
      delta_pct: null,
    });
    expect(isElfItemBullish(posFundingNoDelta)).toBe(false);

    const negFunding = mkElf({
      id: 'fund-neg',
      kind: 'ExtremeFunding',
      symbol: 'SOMIUSDT',
      is_bullish: false,
      headline: '[极端费率] SOMIUSDT 资金费率 -0.3022%',
      detail: '负费率极值 · 空头拥挤谨防轧空 · 标记价 0.1521',
      delta_pct: -0.3022,
    });
    expect(isElfItemBullish(negFunding)).toBe(true);

    expect(
      isElfItemBullish(
        mkElf({
          id: 'dump-1',
          kind: 'RapidDump',
          is_bullish: true,
          headline: '[短线精灵] BTCUSDT 1m 高台跳水 -2.50%',
        }),
      ),
    ).toBe(false);

    expect(
      isElfItemBullish(
        mkElf({
          id: 'pump-1',
          kind: 'RapidPump',
          is_bullish: false,
          headline: '[短线精灵] BTCUSDT 1m 急速拉升 +2.50%',
        }),
      ),
    ).toBe(true);

    expect(
      isElfItemBullish(
        mkElf({
          id: 'liq-long',
          kind: 'LargeLiquidation',
          is_bullish: true,
          headline: '[大额爆仓] BTCUSDT 多单爆仓 $150.0K',
        }),
      ),
    ).toBe(false);

    expect(
      isElfItemBullish(
        mkElf({
          id: 'target-down',
          kind: 'PriceTargetHit',
          is_bullish: true,
          headline: '[点位预警] BTCUSDT 向下跌破 80000.0000',
        }),
      ),
    ).toBe(false);

    expect(
      isElfItemBullish(
        mkElf({
          id: 'fund-unsigned',
          kind: 'ExtremeFunding',
          is_bullish: true,
          headline: '[极端费率] DAMDUSDT 资金费率 0.2301%',
          detail: '标记价 10.0987',
          delta_pct: null,
        }),
      ),
    ).toBe(false);

    expect(
      isElfItemBullish(
        mkElf({
          id: 'liq-long-head',
          kind: 'LargeLiquidation',
          is_bullish: true,
          headline: 'BTCUSDT 60秒多头连环爆仓 $1.92M',
        }),
      ),
    ).toBe(false);

    expect(
      isElfItemBullish(
        mkElf({
          id: 'oi-drop-delta',
          kind: 'OiSurge',
          is_bullish: true,
          headline: '[OI异动] BTCUSDT 5m 持仓变化',
          delta_pct: -4.2,
        }),
      ),
    ).toBe(false);

    expect(
      isElfItemBullish(
        mkElf({
          id: 'dirty-null-strings',
          kind: 'RapidPump',
          is_bullish: true,
          headline: null as unknown as string,
          detail: undefined as unknown as string,
        }),
      ),
    ).toBe(true);
  });

  it('deduplicates repeated ExtremeFunding cards per symbol keeping only the newest while preserving distinct symbols and live events', () => {
    const natOld = mkElf({
      id: 'nat-1',
      kind: 'ExtremeFunding',
      symbol: 'NATGASUSDT',
      is_bullish: true,
      headline: '[极端费率] NATGASUSDT (4h) 资金费率 -0.5000%',
      delta_pct: -0.5,
      timestamp_ms: 1_000,
    });
    const natNew = mkElf({
      id: 'nat-2',
      kind: 'ExtremeFunding',
      symbol: 'NATGASUSDT',
      is_bullish: true,
      headline: '[极端费率] NATGASUSDT (4h) 资金费率 -0.5000%',
      delta_pct: -0.5,
      timestamp_ms: 3_000,
    });
    const crml = mkElf({
      id: 'crml-1',
      kind: 'ExtremeFunding',
      symbol: 'CRMLUSDT',
      is_bullish: false,
      headline: '[极端费率] CRMLUSDT (8h) 资金费率 +0.1147%',
      delta_pct: 0.1147,
      timestamp_ms: 2_500,
    });
    const solBreak = mkElf({
      id: 'sol-1',
      kind: 'IntegerBreakout',
      symbol: 'SOLUSDT',
      is_bullish: false,
      headline: '[短线精灵] SOLUSDT 向下失守整数关口 60',
      timestamp_ms: 2_000,
    });

    const merged = mergeElfAnomalies([natOld, solBreak], [natNew, crml], 120);
    expect(merged.map((x) => x.id)).toEqual(['nat-2', 'crml-1', 'sol-1']);
  });

  it('resolves WhaleTrade bullish/bearish direction from headline even if is_bullish is stale (#406)', () => {
    expect(
      isElfItemBullish(
        mkElf({
          id: 'whale-sell-stale',
          kind: 'WhaleTrade',
          is_bullish: true,
          headline: '[短线精灵] BTCUSDT 主力大笔主动砸盘卖出 $580.7K',
        }),
      ),
    ).toBe(false);
    expect(
      isElfItemBullish(
        mkElf({
          id: 'whale-buy-stale',
          kind: 'WhaleTrade',
          is_bullish: false,
          headline: '[短线精灵] BTCUSDT 主力大笔主动吃单买入 $880.0K',
        }),
      ),
    ).toBe(true);
  });
});
