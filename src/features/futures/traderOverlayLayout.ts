export interface ChartObstacleBox {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

export interface TraderOverlayPillInput {
  id: string;
  kind: 'entry' | 'liq';
  isBenchmark: boolean;
  lineY: number;
  text: string;
  priceText: string;
  textColor: string;
  bgColor: string;
  borderColor: string;
  preferSide: 'above' | 'below';
}

export interface TraderOverlayPillLayout {
  id: string;
  kind: 'entry' | 'liq';
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  textX: number;
  textY: number;
  textColor: string;
  bgColor: string;
  borderColor: string;
  lineY: number;
  leaderX: number | null;
  leaderFromY: number;
  leaderToY: number;
}

export interface TraderAxisTagLayout {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  fontSize?: number;
  textX: number;
  textY: number;
  textColor: string;
  bgColor: string;
  borderColor: string;
}

export interface TraderOverlayLayoutInput {
  items: TraderOverlayPillInput[];
  obstacles: ChartObstacleBox[];
  candlePlotW: number;
  plotW: number;
  axisW: number;
  topPad: number;
  plotBot: number;
  isLight: boolean;
  measureTextWidth?: (text: string) => number;
  measureAxisTextWidth?: (text: string) => number;
}

export interface TraderOverlayLayoutResult {
  pills: TraderOverlayPillLayout[];
  axisTags: TraderAxisTagLayout[];
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function rectIntersectionArea(
  ax1: number,
  ay1: number,
  ax2: number,
  ay2: number,
  bx1: number,
  by1: number,
  bx2: number,
  by2: number,
): number {
  const ix = Math.min(ax2, bx2) - Math.max(ax1, bx1);
  if (ix <= 0) return 0;
  const iy = Math.min(ay2, by2) - Math.max(ay1, by1);
  if (iy <= 0) return 0;
  return ix * iy;
}

function fitTextToWidth(
  text: string,
  maxTextW: number,
  measureTextWidth: (text: string) => number,
): string {
  if (measureTextWidth(text) <= maxTextW || text.length <= 2) return text;
  let end = text.length - 1;
  while (end > 1 && measureTextWidth(`${text.slice(0, end)}…`) > maxTextW) {
    end -= 1;
  }
  return `${text.slice(0, end)}…`;
}

/**
 * Computes non-overlapping translucent pill badges for watched-trader entry and
 * liquidation lines inside the candlestick plot area (clearing candlesticks, MAs,
 * and sibling trader pills) plus de-overlapped price badges on the right axis.
 */
export function layoutTraderOverlayPills({
  items,
  obstacles,
  candlePlotW,
  plotW,
  axisW,
  topPad,
  plotBot,
  isLight,
  measureTextWidth = (text) => text.length * 6,
  measureAxisTextWidth = (text) => text.length * 5.5,
}: TraderOverlayLayoutInput): TraderOverlayLayoutResult {
  if (items.length === 0 || !Number.isFinite(candlePlotW) || candlePlotW < 36) {
    return { pills: [], axisTags: [] };
  }

  const finiteItems = items.filter((item) => Number.isFinite(item.lineY));
  if (finiteItems.length === 0) {
    return { pills: [], axisTags: [] };
  }

  // Prioritize benchmark trader labels first while preserving original order within ties
  const ordered = finiteItems
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      if (a.item.isBenchmark !== b.item.isBenchmark) {
        return a.item.isBenchmark ? -1 : 1;
      }
      return a.index - b.index;
    });

  const pillH = 18;
  const padX = 6;
  const minX = 6;
  const rightEdgePad = candlePlotW < 340 ? 10 : 6;
  const maxAllowedW =
    candlePlotW < 340
      ? Math.min(Math.max(24, candlePlotW - minX - rightEdgePad), Math.max(92, Math.round(candlePlotW * 0.62)))
      : Math.max(24, candlePlotW - minX * 2);
  const minY = topPad + 2;
  const maxY = Math.max(minY, plotBot - pillH - 2);
  const pills: TraderOverlayPillLayout[] = [];

  for (const { item } of ordered) {
    const fittedText = fitTextToWidth(item.text, Math.max(24, maxAllowedW - padX * 2), measureTextWidth);
    const pillW = Math.min(maxAllowedW, Math.ceil(measureTextWidth(fittedText)) + padX * 2);
    const maxX = Math.max(minX, candlePlotW - pillW - rightEdgePad);
    const leftAnchorX = clamp(8, minX, maxX);

    const rawXs: number[] = [leftAnchorX];
    if (maxX > minX) {
      const xStep = Math.max(24, Math.floor((maxX - minX) / 8));
      for (let x = minX; x <= maxX; x += xStep) {
        rawXs.push(Math.round(x));
      }
      rawXs.push(Math.round(maxX));
    }
    const candidateXs = Array.from(new Set(rawXs));

    const yStep = pillH + 3;
    const aboveY = clamp(Math.round(item.lineY - pillH - 3), minY, maxY);
    const belowY = clamp(Math.round(item.lineY + 3), minY, maxY);
    const primaryY = item.preferSide === 'above' ? aboveY : belowY;
    const secondaryY = item.preferSide === 'above' ? belowY : aboveY;
    const rawYs: number[] = [primaryY, secondaryY];
    for (let k = 1; k <= 8; k += 1) {
      rawYs.push(clamp(primaryY - yStep * k, minY, maxY));
      rawYs.push(clamp(primaryY + yStep * k, minY, maxY));
    }
    for (let y = minY; y <= maxY; y += yStep) {
      rawYs.push(Math.round(y));
    }
    rawYs.push(Math.round(maxY));
    const candidateYs = Array.from(new Set(rawYs));

    interface ScoredCandidate {
      x: number;
      y: number;
      pillOverlapArea: number;
      obstacleHits: number;
      obstacleArea: number;
      straddlesLine: number;
      dy: number;
      dx: number;
      sameSidePenalty: number;
      entersLatestZone: number;
    }

    const latestZoneStart = candlePlotW * 0.72;
    const candidates: ScoredCandidate[] = [];
    for (const cy of candidateYs) {
      for (const cx of candidateXs) {
        let pillOverlapArea = 0;
        for (const placed of pills) {
          pillOverlapArea += rectIntersectionArea(
            cx - 2,
            cy - 1,
            cx + pillW + 2,
            cy + pillH + 2,
            placed.x - 2,
            placed.y - 1,
            placed.x + placed.w + 2,
            placed.y + placed.h + 2,
          );
        }

        let obstacleHits = 0;
        let obstacleArea = 0;
        for (const obs of obstacles) {
          const area = rectIntersectionArea(
            cx - 2,
            cy - 2,
            cx + pillW + 2,
            cy + pillH + 2,
            obs.x1,
            obs.y1,
            obs.x2,
            obs.y2,
          );
          if (area > 0) {
            obstacleHits += 1;
            obstacleArea += area;
          }
        }

        const pillCenterY = cy + pillH / 2;
        const straddlesLine = cy < item.lineY && cy + pillH > item.lineY ? 1 : 0;
        const dy = Math.abs(cy - primaryY) + straddlesLine * 14;
        const isPreferredSide =
          item.preferSide === 'above' ? pillCenterY <= item.lineY : pillCenterY >= item.lineY;
        const sameSidePenalty = isPreferredSide && dy <= pillH + 6 ? 0 : 1;
        const entersLatestZone = candlePlotW >= 180 && cx + pillW > latestZoneStart ? 1 : 0;

        candidates.push({
          x: cx,
          y: cy,
          pillOverlapArea,
          obstacleHits,
          obstacleArea,
          straddlesLine,
          dy,
          dx: Math.abs(cx - leftAnchorX),
          sameSidePenalty,
          entersLatestZone,
        });
      }
    }

    const freeCandidates = candidates.filter((c) => c.pillOverlapArea === 0);
    const pool = freeCandidates.length > 0 ? freeCandidates : candidates;
    pool.sort((a, b) => {
      if (freeCandidates.length === 0 && a.pillOverlapArea !== b.pillOverlapArea) {
        return a.pillOverlapArea - b.pillOverlapArea;
      }
      const aClear = a.obstacleHits === 0;
      const bClear = b.obstacleHits === 0;
      if (aClear !== bClear) return aClear ? -1 : 1;
      if (!aClear && !bClear) {
        const aAreaBucket = Math.round(a.obstacleArea / 40);
        const bAreaBucket = Math.round(b.obstacleArea / 40);
        if (aAreaBucket !== bAreaBucket) return aAreaBucket - bAreaBucket;
      }
      const aDyBucket = Math.round(a.dy / 6);
      const bDyBucket = Math.round(b.dy / 6);
      if (aDyBucket !== bDyBucket) return aDyBucket - bDyBucket;
      if (a.straddlesLine !== b.straddlesLine) return a.straddlesLine - b.straddlesLine;
      if (a.sameSidePenalty !== b.sameSidePenalty) return a.sameSidePenalty - b.sameSidePenalty;
      if (a.dy !== b.dy) return a.dy - b.dy;
      if (a.entersLatestZone !== b.entersLatestZone) {
        return a.entersLatestZone - b.entersLatestZone;
      }
      return a.dx - b.dx;
    });

    const best = pool[0];
    const needsLeader = best.y > item.lineY + 6 || best.y + pillH < item.lineY - 6;
    const leaderX = needsLeader ? Math.min(best.x + pillW - 4, best.x + 12) : null;
    const leaderToY = best.y > item.lineY ? best.y : best.y + pillH;

    pills.push({
      id: item.id,
      kind: item.kind,
      x: best.x,
      y: best.y,
      w: pillW,
      h: pillH,
      text: fittedText,
      textX: best.x + padX,
      textY: best.y + 13,
      textColor: item.textColor,
      bgColor: item.bgColor,
      borderColor: item.borderColor,
      lineY: item.lineY,
      leaderX,
      leaderFromY: item.lineY,
      leaderToY,
    });
  }

  // Compact price tags in the right price axis (de-overlapped vertically)
  const axisTags: TraderAxisTagLayout[] = [];
  const tagW = Math.max(24, axisW - 4);
  const tagH = 15;
  const tagX = plotW + 2;
  const axisMinY = topPad;
  const axisMaxY = Math.max(axisMinY, plotBot - tagH);
  const axisBg = isLight ? 'rgba(255, 255, 255, 0.94)' : 'rgba(24, 26, 32, 0.94)';

  for (const { item } of ordered) {
    const idealTagY = clamp(Math.round(item.lineY - tagH / 2), axisMinY, axisMaxY);
    const axisCandidates = [idealTagY];
    for (let k = 1; k <= 8; k += 1) {
      axisCandidates.push(clamp(idealTagY - (tagH + 2) * k, axisMinY, axisMaxY));
      axisCandidates.push(clamp(idealTagY + (tagH + 2) * k, axisMinY, axisMaxY));
    }
    const chosenTagY = Array.from(new Set(axisCandidates)).find(
      (cy) => !axisTags.some((placed) => Math.abs(cy - placed.y) < tagH + 1),
    );
    if (chosenTagY === undefined) continue;
    const measuredAt10 = measureAxisTextWidth(item.priceText);
    const fitsWithStdPad = measuredAt10 <= Math.max(16, tagW - 6);
    const padLeft = fitsWithStdPad ? 4 : 2;
    const availAxisTextW = Math.max(16, tagW - padLeft - 2);
    const fontSize =
      measuredAt10 <= availAxisTextW
        ? 10
        : Math.max(7.5, Math.min(9.5, Math.floor(((10 * availAxisTextW) / Math.max(1, measuredAt10)) * 2) / 2));
    axisTags.push({
      id: item.id,
      x: tagX,
      y: chosenTagY,
      w: tagW,
      h: tagH,
      text: item.priceText,
      fontSize,
      textX: tagX + padLeft,
      textY: chosenTagY + 11,
      textColor: item.textColor,
      bgColor: axisBg,
      borderColor: item.borderColor,
    });
  }

  return { pills, axisTags };
}

export interface OutOfViewportTraderLineInput {
  id: string;
  nickname: string;
  isBenchmark: boolean;
  entryPrice: number;
  liqPrice: number | null;
  entryPriceText: string;
  liqPriceText: string | null;
}

export interface OutOfViewportTraderBadge {
  direction: 'above' | 'below';
  arrow: '↑' | '↓';
  text: string;
}

/**
 * Summarizes watched-trader entry/liquidation price lines that fall outside the
 * current K-line vertical plot range (`[topPad - 6, plotBot + 6]`) into compact
 * top (`↑`) and bottom (`↓`) viewport edge indicators.
 */
export function summarizeOutOfViewportTraderOverlays({
  items,
  priceToY,
  topPad,
  plotBot,
}: {
  items: OutOfViewportTraderLineInput[];
  priceToY: (price: number) => number;
  topPad: number;
  plotBot: number;
}): OutOfViewportTraderBadge[] {
  if (items.length === 0) return [];

  const ordered = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      if (a.item.isBenchmark !== b.item.isBenchmark) {
        return a.item.isBenchmark ? -1 : 1;
      }
      return a.index - b.index;
    });

  const aboveSegments: string[] = [];
  const belowSegments: string[] = [];

  for (const { item } of ordered) {
    const entryY =
      Number.isFinite(item.entryPrice) && item.entryPrice > 0 ? priceToY(item.entryPrice) : NaN;
    const liqY =
      item.liqPrice !== null && Number.isFinite(item.liqPrice) && item.liqPrice > 0
        ? priceToY(item.liqPrice)
        : NaN;

    const aboveParts: string[] = [];
    const belowParts: string[] = [];

    if (Number.isFinite(entryY)) {
      if (entryY < topPad - 6) {
        aboveParts.push(`均价 ${item.entryPriceText}`);
      } else if (entryY > plotBot + 6) {
        belowParts.push(`均价 ${item.entryPriceText}`);
      }
    }

    if (Number.isFinite(liqY) && item.liqPriceText) {
      if (liqY < topPad - 6) {
        aboveParts.push(`强平 ${item.liqPriceText}`);
      } else if (liqY > plotBot + 6) {
        belowParts.push(`强平 ${item.liqPriceText}`);
      }
    }

    if (aboveParts.length > 0) {
      aboveSegments.push(`${item.nickname} ${aboveParts.join(' / ')}`);
    }
    if (belowParts.length > 0) {
      belowSegments.push(`${item.nickname} ${belowParts.join(' / ')}`);
    }
  }

  const formatBadge = (
    direction: 'above' | 'below',
    arrow: '↑' | '↓',
    segments: string[],
  ): OutOfViewportTraderBadge | null => {
    if (segments.length === 0) return null;
    const maxShown = 2;
    const visible = segments.slice(0, maxShown).join(' · ');
    const overflow = segments.length > maxShown ? ` 等${segments.length}笔` : '';
    return {
      direction,
      arrow,
      text: `${arrow} ${visible}${overflow}（当前视口外）`,
    };
  };

  const out: OutOfViewportTraderBadge[] = [];
  const aboveBadge = formatBadge('above', '↑', aboveSegments);
  if (aboveBadge) out.push(aboveBadge);
  const belowBadge = formatBadge('below', '↓', belowSegments);
  if (belowBadge) out.push(belowBadge);
  return out;
}

export interface ExtremeLabelInput {
  kind: 'high' | 'low';
  cx: number;
  py: number;
  priceStr: string;
  bodyW?: number;
}

export interface ExtremeLabelLayout {
  kind: 'high' | 'low';
  text: string;
  x: number;
  y: number;
  tw: number;
  box: ChartObstacleBox;
}

/**
 * Places visible high/low extreme price labels inside `candlePlotW` while avoiding
 * candlesticks, registered chart HUD obstacles (such as the "回到最新" button),
 * and collisions between the high and low extreme labels themselves.
 */
export function layoutExtremePriceLabels({
  items,
  obstacles,
  candlePlotW,
  topPad,
  plotBot,
  measureTextWidth = (text) => text.length * 6,
}: {
  items: ExtremeLabelInput[];
  obstacles: ChartObstacleBox[];
  candlePlotW: number;
  topPad: number;
  plotBot: number;
  measureTextWidth?: (text: string) => number;
}): ExtremeLabelLayout[] {
  if (items.length === 0 || !Number.isFinite(candlePlotW) || candlePlotW < 24) {
    return [];
  }

  const minY = topPad + 11;
  const maxY = Math.max(minY, plotBot - 4);
  const placedBoxes: ChartObstacleBox[] = [];
  const layouts: ExtremeLabelLayout[] = [];

  for (const item of items) {
    if (!Number.isFinite(item.cx) || !Number.isFinite(item.py)) continue;

    const preferredSide: 'left' | 'right' = item.cx > candlePlotW * 0.65 ? 'left' : 'right';
    const bodyHalfW = Math.max(4, (item.bodyW ?? 4) / 2 + 3);
    const primaryY = clamp(item.kind === 'high' ? item.py - 4 : item.py + 11, minY, maxY);

    const rawYs = item.kind === 'high'
      ? [
          primaryY,
          primaryY - 10,
          primaryY + 12,
          primaryY + 24,
          item.py + 12,
          item.py + 24,
          minY,
        ]
      : [
          primaryY,
          primaryY + 10,
          primaryY - 12,
          primaryY - 24,
          item.py - 4,
          item.py - 16,
          maxY,
        ];
    for (let y = minY; y <= maxY; y += 14) {
      rawYs.push(y);
    }
    const candidateYs = Array.from(
      new Set(rawYs.map((y) => Math.round(clamp(y, minY, maxY)))),
    );

    const sides: Array<{ side: 'left' | 'right'; text: string; offsets: number[] }> = [
      {
        side: 'right',
        text: `← ${item.priceStr}`,
        offsets: [4, bodyHalfW],
      },
      {
        side: 'left',
        text: `${item.priceStr} →`,
        offsets: [4, bodyHalfW],
      },
    ];

    let best: {
      text: string;
      x: number;
      y: number;
      tw: number;
      box: ChartObstacleBox;
      siblingOverlap: number;
      selfWickOverlap: number;
      obstacleHits: number;
      obstacleOverlap: number;
      sidePenalty: number;
      distScore: number;
    } | null = null;

    for (const s of sides) {
      const tw = measureTextWidth(s.text);
      const maxX = Math.max(4, candlePlotW - tw - 4);
      const sidePenalty = s.side === preferredSide ? 0 : 1;

      for (const offset of Array.from(new Set(s.offsets))) {
        const rawX = s.side === 'right' ? item.cx + offset : item.cx - tw - offset;
        const x = clamp(rawX, 4, maxX);

        for (const y of candidateYs) {
          const tightBox: ChartObstacleBox = {
            x1: x,
            x2: x + tw,
            y1: y - 9,
            y2: y + 2,
          };
          const paddedBox: ChartObstacleBox = {
            x1: x - 2,
            x2: x + tw + 2,
            y1: y - 11,
            y2: y + 3,
          };

          let siblingOverlap = 0;
          for (const placed of placedBoxes) {
            siblingOverlap += rectIntersectionArea(
              paddedBox.x1,
              paddedBox.y1,
              paddedBox.x2,
              paddedBox.y2,
              placed.x1,
              placed.y1,
              placed.x2,
              placed.y2,
            );
          }

          let obstacleHits = 0;
          let obstacleOverlap = 0;
          for (const obs of obstacles) {
            const area = rectIntersectionArea(
              tightBox.x1,
              tightBox.y1,
              tightBox.x2,
              tightBox.y2,
              obs.x1,
              obs.y1,
              obs.x2,
              obs.y2,
            );
            if (area > 0) {
              obstacleHits += 1;
              obstacleOverlap += area;
            }
          }

          const selfWickOverlap =
            x <= item.cx + 1 && x + tw >= item.cx - 1 && y >= item.py - 12 && y <= item.py + 12
              ? 1
              : 0;
          const distScore = Math.abs(y - primaryY) + Math.abs(x - rawX) * 0.5 + (offset > 4 ? 1 : 0);

          const candidate = {
            text: s.text,
            x,
            y,
            tw,
            box: paddedBox,
            siblingOverlap,
            selfWickOverlap,
            obstacleHits,
            obstacleOverlap,
            sidePenalty,
            distScore,
          };

          const isBetter = (() => {
            if (!best) return true;
            if (candidate.siblingOverlap !== best.siblingOverlap) {
              return candidate.siblingOverlap < best.siblingOverlap;
            }
            if (candidate.selfWickOverlap !== best.selfWickOverlap) {
              return candidate.selfWickOverlap < best.selfWickOverlap;
            }
            if (candidate.obstacleHits !== best.obstacleHits) {
              return candidate.obstacleHits < best.obstacleHits;
            }
            if (candidate.obstacleOverlap !== best.obstacleOverlap) {
              return candidate.obstacleOverlap < best.obstacleOverlap;
            }
            const candVertDiff = Math.abs(y - primaryY);
            const bestVertDiff = Math.abs(best.y - primaryY);
            if (Math.abs(candVertDiff - bestVertDiff) > 4) {
              return candVertDiff < bestVertDiff;
            }
            if (candidate.sidePenalty !== best.sidePenalty) {
              return candidate.sidePenalty < best.sidePenalty;
            }
            return candidate.distScore < best.distScore;
          })();
          if (isBetter) {
            best = candidate;
          }
        }
      }
    }

    if (best) {
      placedBoxes.push(best.box);
      layouts.push({
        kind: item.kind,
        text: best.text,
        x: best.x,
        y: best.y,
        tw: best.tw,
        box: best.box,
      });
    }
  }

  return layouts;
}
