import type { TraderAxisTagLayout } from './traderOverlayLayout';

export interface AxisBadgeRange {
  top: number;
  bottom: number;
}

export interface RightAxisPriceTick {
  index: number;
  price: number;
  y: number;
  textY: number;
}

export interface RightAxisTickLayoutInput {
  minP: number;
  maxP: number;
  topPad: number;
  plotH: number;
  divisions?: number;
  avoidRanges: AxisBadgeRange[];
  minGapPx?: number;
}

const TICK_ASCENT_PX = 6;
const TICK_DESCENT_PX = 5;

/**
 * Nudges trader right-axis price tags away from the live-price badge so neither
 * badge clips or peeks out behind the other while keeping tags inside `[topPad, plotBot]`.
 */
export function deoverlapAxisTagsFromLivePrice(
  axisTags: TraderAxisTagLayout[],
  livePriceY: number | null,
  topPad: number,
  plotBot: number,
): TraderAxisTagLayout[] {
  if (
    axisTags.length === 0 ||
    livePriceY === null ||
    !Number.isFinite(livePriceY) ||
    !Number.isFinite(topPad) ||
    !Number.isFinite(plotBot)
  ) {
    return axisTags;
  }

  const liveTop = livePriceY - 9;
  const liveBot = livePriceY + 9;
  const placed: TraderAxisTagLayout[] = [];

  for (const tag of axisTags) {
    const minY = topPad;
    const maxY = Math.max(minY, plotBot - tag.h);
    const clampY = (y: number) => Math.min(maxY, Math.max(minY, Math.round(y)));

    const step = tag.h + 2;
    const maxSteps = Math.max(8, Math.ceil((maxY - minY) / Math.max(1, step)) + 2);
    const candidates = [
      clampY(tag.y),
      clampY(liveTop - tag.h - 1),
      clampY(liveBot + 1),
    ];
    for (let k = 1; k <= maxSteps; k += 1) {
      candidates.push(clampY(liveTop - tag.h - 1 - step * k));
      candidates.push(clampY(liveBot + 1 + step * k));
    }
    for (let y = minY; y <= maxY; y += Math.max(1, Math.floor(step / 2))) {
      candidates.push(clampY(y));
    }

    const uniqueCandidates = Array.from(new Set(candidates)).sort(
      (a, b) => Math.abs(a - tag.y) - Math.abs(b - tag.y),
    );

    const chosenY = uniqueCandidates.find((cy) => {
      const clearsLive = cy + tag.h + 1 <= liveTop || cy - 1 >= liveBot;
      if (!clearsLive) return false;
      return !placed.some((p) => cy < p.y + p.h + 1 && cy + tag.h + 1 > p.y);
    });

    if (chosenY === undefined) {
      // No non-overlapping slot remains on a very short axis; omit overflowing tag instead of colliding with live price.
      continue;
    }
    const finalY = chosenY;
    const dy = finalY - tag.y;
    placed.push({
      ...tag,
      y: finalY,
      textY: tag.textY + dy,
    });
  }

  return placed;
}

/**
 * Computes the visible right-axis price grid ticks, hiding any tick label whose
 * vertical bounding box collides with (or sits closer than `minGapPx` to) an
 * active price badge such as the live-price pill or trader entry/liq tags.
 */
export function layoutRightAxisPriceTicks({
  minP,
  maxP,
  topPad,
  plotH,
  divisions = 4,
  avoidRanges,
  minGapPx = 4,
}: RightAxisTickLayoutInput): RightAxisPriceTick[] {
  if (
    !Number.isFinite(minP) ||
    !Number.isFinite(maxP) ||
    !Number.isFinite(topPad) ||
    !Number.isFinite(plotH) ||
    plotH <= 0 ||
    !Number.isInteger(divisions) ||
    divisions <= 0
  ) {
    return [];
  }

  const gap = Math.max(0, Number.isFinite(minGapPx) ? minGapPx : 4);
  const validRanges = avoidRanges.filter(
    (r) => Number.isFinite(r.top) && Number.isFinite(r.bottom) && r.bottom >= r.top,
  );

  const ticks: RightAxisPriceTick[] = [];
  for (let i = 0; i <= divisions; i += 1) {
    const price = maxP - ((maxP - minP) / divisions) * i;
    const y = topPad + (plotH / divisions) * i;
    const tickTop = y - TICK_ASCENT_PX;
    const tickBot = y + TICK_DESCENT_PX;

    const collides = validRanges.some(
      (range) => tickBot + gap > range.top && tickTop - gap < range.bottom,
    );
    if (collides) continue;

    ticks.push({
      index: i,
      price,
      y,
      textY: y + 4,
    });
  }

  return ticks;
}
