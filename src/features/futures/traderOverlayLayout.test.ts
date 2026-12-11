import { describe, expect, it } from 'vitest';
import {
  type ChartObstacleBox,
  layoutExtremePriceLabels,
  layoutTraderOverlayPills,
  summarizeOutOfViewportTraderOverlays,
  type TraderOverlayPillInput,
} from './traderOverlayLayout';

function makeItem(overrides: Partial<TraderOverlayPillInput> = {}): TraderOverlayPillInput {
  return {
    id: 't1-liq',
    kind: 'liq',
    isBenchmark: true,
    lineY: 180,
    text: '[鎏渊] 强平估算 81.59',
    priceText: '81.59',
    textColor: '#FF693D',
    bgColor: 'rgba(24, 26, 32, 0.92)',
    borderColor: 'rgba(255, 105, 61, 0.78)',
    preferSide: 'below',
    ...overrides,
  };
}

function boxesOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

describe('traderOverlayLayout', () => {
  it('places pills on the left anchor when no candlesticks or MAs obstruct that band', () => {
    const obstacles: ChartObstacleBox[] = [
      { x1: 10, x2: 540, y1: 80, y2: 140 },
    ];
    const { pills, axisTags } = layoutTraderOverlayPills({
      items: [makeItem({ lineY: 220 })],
      obstacles,
      candlePlotW: 578,
      plotW: 688,
      axisW: 72,
      topPad: 42,
      plotBot: 342,
      isLight: false,
    });

    expect(pills).toHaveLength(1);
    expect(pills[0].x).toBe(8);
    expect(pills[0].y).toBe(223);
    expect(pills[0].leaderX).toBeNull();
    expect(axisTags).toHaveLength(1);
    expect(axisTags[0].x).toBe(690);
  });

  it('slides horizontally into an open pocket when left-side candlesticks cross the price line', () => {
    // Candles occupy x = 0..210 at y = 160..220; right half x = 220..560 is completely clear at y = 180
    const obstacles: ChartObstacleBox[] = [
      { x1: 4, x2: 210, y1: 160, y2: 220 },
    ];
    const { pills } = layoutTraderOverlayPills({
      items: [makeItem({ lineY: 180 })],
      obstacles,
      candlePlotW: 578,
      plotW: 688,
      axisW: 72,
      topPad: 42,
      plotBot: 342,
      isLight: false,
    });

    expect(pills).toHaveLength(1);
    expect(pills[0].x).toBeGreaterThanOrEqual(210);
    expect(pills[0].x + pills[0].w).toBeLessThanOrEqual(578 - 6);
    expect(pills[0].y).toBe(183);
  });

  it('escapes vertically above/below a full-width compressed candle band and attaches a leader tick', () => {
    // Simulates "缩放适配全8档": all candles compressed into y = 165..205 across the entire plot width
    const obstacles: ChartObstacleBox[] = [
      { x1: 0, x2: 578, y1: 165, y2: 205 },
    ];
    const { pills } = layoutTraderOverlayPills({
      items: [makeItem({ lineY: 185, preferSide: 'below' })],
      obstacles,
      candlePlotW: 578,
      plotW: 688,
      axisW: 72,
      topPad: 42,
      plotBot: 342,
      isLight: false,
    });

    expect(pills).toHaveLength(1);
    const pill = pills[0];
    // Pill clears [165, 205] completely
    expect(pill.y >= 207 || pill.y + pill.h <= 163).toBe(true);
    expect(pill.leaderX).not.toBeNull();
    expect(pill.leaderFromY).toBe(185);
  });

  it('prevents collisions between entry and liquidation pills and between right-axis price tags', () => {
    const items: TraderOverlayPillInput[] = [
      makeItem({
        id: 'entry',
        kind: 'entry',
        lineY: 180,
        text: '[鎏渊] 做多 ~24x 均价 84.78',
        priceText: '84.78',
        preferSide: 'above',
      }),
      makeItem({
        id: 'liq',
        kind: 'liq',
        lineY: 182,
        text: '[鎏渊] 强平估算 81.59',
        priceText: '81.59',
        preferSide: 'below',
      }),
      makeItem({
        id: 'other-liq',
        kind: 'liq',
        isBenchmark: false,
        lineY: 183,
        text: '[另一交易员] 强平估算 81.40',
        priceText: '81.40',
        preferSide: 'below',
      }),
    ];

    const { pills, axisTags } = layoutTraderOverlayPills({
      items,
      obstacles: [],
      candlePlotW: 578,
      plotW: 688,
      axisW: 72,
      topPad: 42,
      plotBot: 342,
      isLight: false,
    });

    expect(pills).toHaveLength(3);
    for (let i = 0; i < pills.length; i += 1) {
      for (let j = i + 1; j < pills.length; j += 1) {
        expect(boxesOverlap(pills[i], pills[j])).toBe(false);
      }
    }

    expect(axisTags).toHaveLength(3);
    for (let i = 0; i < axisTags.length; i += 1) {
      for (let j = i + 1; j < axisTags.length; j += 1) {
        expect(boxesOverlap(axisTags[i], axisTags[j])).toBe(false);
      }
    }
  });

  it('truncates long labels on narrow viewports so pills never bleed into the right gutter', () => {
    const candlePlotW = 190;
    const { pills } = layoutTraderOverlayPills({
      items: [
        makeItem({
          text: '[一个非常非常长的带单员昵称] 做多 ~24x 均价 96,100.00',
          lineY: 180,
        }),
      ],
      obstacles: [],
      candlePlotW,
      plotW: 250,
      axisW: 72,
      topPad: 42,
      plotBot: 300,
      isLight: true,
    });

    expect(pills).toHaveLength(1);
    expect(pills[0].x).toBeGreaterThanOrEqual(6);
    expect(pills[0].x + pills[0].w).toBeLessThanOrEqual(candlePlotW - 6);
    expect(pills[0].text.endsWith('…')).toBe(true);
  });

  it('keeps edge lines near plotBot/topPad anchored locally instead of jumping across the chart', () => {
    const { pills } = layoutTraderOverlayPills({
      items: [
        makeItem({ id: 'entry-mid', kind: 'entry', isBenchmark: true, lineY: 195, preferSide: 'above' }),
        makeItem({ id: 'liq-bot', kind: 'liq', isBenchmark: true, lineY: 244, preferSide: 'below' }),
      ],
      obstacles: [{ x1: 0, x2: 214, y1: 165, y2: 205 }],
      candlePlotW: 214,
      plotW: 306,
      axisW: 72,
      topPad: 66,
      plotBot: 261,
      isLight: false,
    });

    const botPill = pills.find((p) => p.id === 'liq-bot')!;
    expect(botPill).toBeDefined();
    expect(botPill.y).toBeGreaterThanOrEqual(234);
  });

  it('safely skips non-finite lineY values and clamps extreme narrow candlePlotW (< 60)', () => {
    const emptyRes = layoutTraderOverlayPills({
      items: [makeItem({ lineY: Number.NaN }), makeItem({ id: 'inf', lineY: Number.POSITIVE_INFINITY })],
      obstacles: [],
      candlePlotW: 500,
      plotW: 600,
      axisW: 72,
      topPad: 42,
      plotBot: 300,
      isLight: false,
    });
    expect(emptyRes.pills).toHaveLength(0);
    expect(emptyRes.axisTags).toHaveLength(0);

    const narrowRes = layoutTraderOverlayPills({
      items: [makeItem({ lineY: 160 })],
      obstacles: [],
      candlePlotW: 50,
      plotW: 120,
      axisW: 72,
      topPad: 42,
      plotBot: 300,
      isLight: false,
    });
    expect(narrowRes.pills).toHaveLength(1);
    expect(narrowRes.pills[0].x + narrowRes.pills[0].w).toBeLessThanOrEqual(50 - 6);
  });

  it('summarizes out-of-viewport entry/liq prices above and below the K-line plot with benchmark priority (#201)', () => {
    const topPad = 42;
    const plotBot = 342;
    // Viewport price range [1400, 1500] mapped linearly onto [plotBot, topPad]
    const priceToY = (p: number) => topPad + ((1500 - p) / 100) * (plotBot - topPad);

    // 1. Both entry & liq above viewport
    const aboveBadges = summarizeOutOfViewportTraderOverlays({
      items: [
        {
          id: 'other',
          nickname: '普通交易员',
          isBenchmark: false,
          entryPrice: 1850,
          liqPrice: null,
          entryPriceText: '1,850.00',
          liqPriceText: null,
        },
        {
          id: 'bench',
          nickname: '鎏渊',
          isBenchmark: true,
          entryPrice: 1787.57,
          liqPrice: 1821.05,
          entryPriceText: '1,787.57',
          liqPriceText: '1,821.05',
        },
      ],
      priceToY,
      topPad,
      plotBot,
    });
    expect(aboveBadges).toHaveLength(1);
    expect(aboveBadges[0].direction).toBe('above');
    expect(aboveBadges[0].arrow).toBe('↑');
    // Benchmark trader appears first
    expect(aboveBadges[0].text).toBe(
      '↑ 鎏渊 均价 1,787.57 / 强平 1,821.05 · 普通交易员 均价 1,850.00（当前视口外）',
    );

    // 2. Entry inside viewport while liq sits below viewport
    const splitBadges = summarizeOutOfViewportTraderOverlays({
      items: [
        {
          id: 'split',
          nickname: '鎏渊',
          isBenchmark: true,
          entryPrice: 1450,
          liqPrice: 980,
          entryPriceText: '1,450.00',
          liqPriceText: '980.00',
        },
      ],
      priceToY,
      topPad,
      plotBot,
    });
    expect(splitBadges).toHaveLength(1);
    expect(splitBadges[0].direction).toBe('below');
    expect(splitBadges[0].text).toBe('↓ 鎏渊 强平 980.00（当前视口外）');

    // 3. In-viewport and non-finite prices produce no badges
    const noneBadges = summarizeOutOfViewportTraderOverlays({
      items: [
        {
          id: 'in-range',
          nickname: '鎏渊',
          isBenchmark: true,
          entryPrice: 1450,
          liqPrice: 1420,
          entryPriceText: '1,450.00',
          liqPriceText: '1,420.00',
        },
        {
          id: 'nan',
          nickname: '异常',
          isBenchmark: false,
          entryPrice: Number.NaN,
          liqPrice: 0,
          entryPriceText: '--',
          liqPriceText: null,
        },
      ],
      priceToY,
      topPad,
      plotBot,
    });
    expect(noneBadges).toHaveLength(0);

    // 4. Simultaneous above + below badges and overflow compaction (> 2 segments -> 等N笔)
    const multiBadges = summarizeOutOfViewportTraderOverlays({
      items: [
        {
          id: 'above-1',
          nickname: '甲',
          isBenchmark: false,
          entryPrice: 1700,
          liqPrice: null,
          entryPriceText: '1,700.00',
          liqPriceText: null,
        },
        {
          id: 'above-2',
          nickname: '乙',
          isBenchmark: true,
          entryPrice: 1650,
          liqPrice: null,
          entryPriceText: '1,650.00',
          liqPriceText: null,
        },
        {
          id: 'above-3',
          nickname: '丙',
          isBenchmark: false,
          entryPrice: 1620,
          liqPrice: null,
          entryPriceText: '1,620.00',
          liqPriceText: null,
        },
        {
          id: 'below-1',
          nickname: '丁',
          isBenchmark: false,
          entryPrice: 1200,
          liqPrice: 1100,
          entryPriceText: '1,200.00',
          liqPriceText: '1,100.00',
        },
      ],
      priceToY,
      topPad,
      plotBot,
    });
    expect(multiBadges).toHaveLength(2);
    expect(multiBadges[0].direction).toBe('above');
    expect(multiBadges[0].text).toBe('↑ 乙 均价 1,650.00 · 甲 均价 1,700.00 等3笔（当前视口外）');
    expect(multiBadges[1].direction).toBe('below');
    expect(multiBadges[1].text).toBe('↓ 丁 均价 1,200.00 / 强平 1,100.00（当前视口外）');
  });

  it('avoids adjacent candle wicks, reset-button obstacles, and high/low label collisions in layoutExtremePriceLabels (#560)', () => {
    // 1) Right-side neighbor candle wick blocks primary right placement -> flips left (`price →`)
    const rightBlocked = layoutExtremePriceLabels({
      items: [{ kind: 'high', cx: 180, py: 50, priceStr: '96,420.5', bodyW: 6 }],
      obstacles: [{ x1: 192, x2: 204, y1: 44, y2: 140 }],
      candlePlotW: 540,
      topPad: 42,
      plotBot: 300,
    });
    expect(rightBlocked).toHaveLength(1);
    expect(rightBlocked[0].text).toBe('96,420.5 →');
    expect(rightBlocked[0].x + rightBlocked[0].tw).toBeLessThan(180);

    // 2) Close high & low extremes + bottom-right "回到最新" obstacle never collide with each other or the obstacle
    const resetObstacle: ChartObstacleBox = { x1: 450, x2: 532, y1: 274, y2: 300 };
    const closeExtremes = layoutExtremePriceLabels({
      items: [
        { kind: 'high', cx: 480, py: 266, priceStr: '96,100.0', bodyW: 6 },
        { kind: 'low', cx: 486, py: 274, priceStr: '95,900.0', bodyW: 6 },
      ],
      obstacles: [resetObstacle],
      candlePlotW: 540,
      topPad: 42,
      plotBot: 300,
    });
    expect(closeExtremes).toHaveLength(2);
    const [hi, lo] = closeExtremes;
    const hiBox = { x: hi.x, y: hi.y - 9, w: hi.tw, h: 11 };
    const loBox = { x: lo.x, y: lo.y - 9, w: lo.tw, h: 11 };
    expect(boxesOverlap(hiBox, loBox)).toBe(false);
    expect(
      boxesOverlap(loBox, {
        x: resetObstacle.x1,
        y: resetObstacle.y1,
        w: resetObstacle.x2 - resetObstacle.x1,
        h: resetObstacle.y2 - resetObstacle.y1,
      }),
    ).toBe(false);
  });

  it('preserves full decimal price digits on narrow right axis instead of truncating with ellipsis (#563)', () => {
    const { axisTags } = layoutTraderOverlayPills({
      items: [
        makeItem({
          id: 'pepe-entry',
          kind: 'entry',
          lineY: 160,
          text: '[带单员] 做多 0.00012345',
          priceText: '0.00012345',
          preferSide: 'above',
        }),
      ],
      obstacles: [],
      candlePlotW: 500,
      plotW: 600,
      axisW: 60,
      topPad: 42,
      plotBot: 300,
      isLight: false,
      measureAxisTextWidth: (text) => text.length * 6.5,
    });

    expect(axisTags).toHaveLength(1);
    expect(axisTags[0].text).toBe('0.00012345');
    expect(axisTags[0].text).not.toContain('…');
  });
});
