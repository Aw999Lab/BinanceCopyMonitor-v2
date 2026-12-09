import { describe, expect, it } from 'vitest';
import { deoverlapAxisTagsFromLivePrice, layoutRightAxisPriceTicks } from './priceAxisLayout';
import type { TraderAxisTagLayout } from './traderOverlayLayout';

describe('layoutRightAxisPriceTicks', () => {
  it('returns all 5 evenly spaced ticks when avoidRanges is empty', () => {
    expect(
      layoutRightAxisPriceTicks({
        minP: 1400,
        maxP: 1500,
        topPad: 42,
        plotH: 300,
        divisions: Number.POSITIVE_INFINITY,
        avoidRanges: [],
      }),
    ).toEqual([]);

    expect(
      layoutRightAxisPriceTicks({
        minP: 1400,
        maxP: 1500,
        topPad: 42,
        plotH: 300,
        divisions: 2.5,
        avoidRanges: [],
      }),
    ).toEqual([]);

    const ticks = layoutRightAxisPriceTicks({
      minP: 1400,
      maxP: 1500,
      topPad: 42,
      plotH: 300,
      avoidRanges: [],
    });

    expect(ticks).toHaveLength(5);
    expect(ticks.map((t) => t.price)).toEqual([1500, 1475, 1450, 1425, 1400]);
    expect(ticks.map((t) => t.y)).toEqual([42, 117, 192, 267, 342]);
    expect(ticks.map((t) => t.textY)).toEqual([46, 121, 196, 271, 346]);
  });

  it('hides only ticks colliding with or within minGapPx of live price and trader badges', () => {
    // Tick y=192 collides with live badge [181, 199]; tick y=117 is within 3px of trader tag [125, 140]
    expect(
      layoutRightAxisPriceTicks({
        minP: 1400,
        maxP: 1500,
        topPad: 42,
        plotH: 300,
        divisions: Number.POSITIVE_INFINITY,
        avoidRanges: [],
      }),
    ).toEqual([]);

    expect(
      layoutRightAxisPriceTicks({
        minP: 1400,
        maxP: 1500,
        topPad: 42,
        plotH: 300,
        divisions: 2.5,
        avoidRanges: [],
      }),
    ).toEqual([]);

    const ticks = layoutRightAxisPriceTicks({
      minP: 1400,
      maxP: 1500,
      topPad: 42,
      plotH: 300,
      avoidRanges: [
        { top: 181, bottom: 199 },
        { top: 125, bottom: 140 },
      ],
    });

    // y=117 (tickBot=122 + gap=4 = 126 > 125) and y=192 (overlaps [181,199]) are hidden
    expect(ticks.map((t) => t.index)).toEqual([0, 3, 4]);
  });

  it('keeps ticks that clear badges by at least minGapPx', () => {
    // Tick at y=117 has tickTop=111, tickBot=122; badge starting at 127 has 5px gap (>= 4px)
    expect(
      layoutRightAxisPriceTicks({
        minP: 1400,
        maxP: 1500,
        topPad: 42,
        plotH: 300,
        divisions: Number.POSITIVE_INFINITY,
        avoidRanges: [],
      }),
    ).toEqual([]);

    expect(
      layoutRightAxisPriceTicks({
        minP: 1400,
        maxP: 1500,
        topPad: 42,
        plotH: 300,
        divisions: 2.5,
        avoidRanges: [],
      }),
    ).toEqual([]);

    const ticks = layoutRightAxisPriceTicks({
      minP: 1400,
      maxP: 1500,
      topPad: 42,
      plotH: 300,
      avoidRanges: [{ top: 127, bottom: 145 }],
    });

    expect(ticks.map((t) => t.index)).toEqual([0, 1, 2, 3, 4]);
  });

  it('ignores non-finite avoidRanges and guards invalid dimensions', () => {
    expect(
      layoutRightAxisPriceTicks({
        minP: 1400,
        maxP: 1500,
        topPad: 42,
        plotH: 0,
        avoidRanges: [],
      }),
    ).toEqual([]);

    expect(
      layoutRightAxisPriceTicks({
        minP: 1400,
        maxP: 1500,
        topPad: 42,
        plotH: 300,
        divisions: Number.POSITIVE_INFINITY,
        avoidRanges: [],
      }),
    ).toEqual([]);

    expect(
      layoutRightAxisPriceTicks({
        minP: 1400,
        maxP: 1500,
        topPad: 42,
        plotH: 300,
        divisions: 2.5,
        avoidRanges: [],
      }),
    ).toEqual([]);

    const ticks = layoutRightAxisPriceTicks({
      minP: 1400,
      maxP: 1500,
      topPad: 42,
      plotH: 300,
      avoidRanges: [{ top: Number.NaN, bottom: 200 }],
    });
    expect(ticks).toHaveLength(5);
  });
});

describe('deoverlapAxisTagsFromLivePrice', () => {
  const makeTag = (id: string, y: number): TraderAxisTagLayout => ({
    id,
    x: 690,
    y,
    w: 68,
    h: 15,
    text: '96,980.0',
    textX: 694,
    textY: y + 11,
    textColor: '#4DA1FF',
    bgColor: 'rgba(24, 26, 32, 0.94)',
    borderColor: 'rgba(77, 161, 255, 0.72)',
  });

  it('nudges colliding trader axis tag clear of the live-price badge and keeps textY aligned', () => {
    const adjusted = deoverlapAxisTagsFromLivePrice(
      [makeTag('entry', 195), makeTag('other', 100)],
      204,
      42,
      344,
    );

    expect(adjusted).toHaveLength(2);
    // Live badge occupies [195, 213]; colliding tag at 195 must move clear of it
    expect(adjusted[0].y + adjusted[0].h + 1 <= 195 || adjusted[0].y - 1 >= 213).toBe(true);
    expect(adjusted[0].textY).toBe(adjusted[0].y + 11);
    // Non-colliding tag stays in place
    expect(adjusted[1].y).toBe(100);
  });

  it('omits overflowing tags on ultra-short axes instead of colliding with livePriceY (#296)', () => {
    const tags = Array.from({ length: 8 }, (_, idx) => makeTag(`t-${idx}`, 50));
    const adjusted = deoverlapAxisTagsFromLivePrice(tags, 55, 42, 76);

    // Every placed tag must clear livePriceY [46, 64] and every previously placed tag
    for (let i = 0; i < adjusted.length; i += 1) {
      const a = adjusted[i];
      expect(a.y + a.h + 1 <= 46 || a.y - 1 >= 64).toBe(true);
      for (let j = i + 1; j < adjusted.length; j += 1) {
        const b = adjusted[j];
        expect(a.y >= b.y + b.h + 1 || a.y + a.h + 1 <= b.y).toBe(true);
      }
    }
    expect(adjusted.length).toBeLessThan(tags.length);
  });
});
