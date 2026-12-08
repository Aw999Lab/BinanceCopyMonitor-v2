import { describe, expect, it } from 'vitest';
import {
  type ChartObstacleBox,
  layoutTraderOverlayPills,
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
});
