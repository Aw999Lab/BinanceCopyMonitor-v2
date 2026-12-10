import type { LiquidationClusterBand } from '../../bridge/types';

export interface ChartPlotGeometry {
  candlePlotW: number;
  rightGutterW: number;
}

export interface BandRectLayout {
  band: LiquidationClusterBand;
  clampedTop: number;
  clampedBot: number;
  bandH: number;
  rawCenterY: number;
  centerY: number;
  fillStyle: string;
  guideColor: string;
  isHovered: boolean;
}

export interface BandPillLayout {
  band: LiquidationClusterBand;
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
  guideY: number;
  isHovered: boolean;
}

export interface LiquidationOverlayLayoutResult {
  bandRects: BandRectLayout[];
  pills: BandPillLayout[];
}

export interface LiquidationOverlayLayoutInput {
  bands: LiquidationClusterBand[];
  candlePlotW: number;
  plotW: number;
  topPad: number;
  plotBot: number;
  priceToY: (price: number) => number;
  hoverY: number | null;
  avoidY?: number | null;
  avoidYs?: number[];
  isLight: boolean;
  formatCompactUsd: (val: number) => string;
  measureTextWidth?: (text: string) => number;
}

/**
 * Splits total plot width into the candlestick region and a clean right-side gutter
 * so latest candles stay separated from the price axis and overlay pill tags never
 * collide with candlesticks.
 */
export function computeChartPlotGeometry(plotW: number): ChartPlotGeometry {
  const safePlotW = Math.max(120, plotW);
  const desiredGutter =
    safePlotW >= 380
      ? Math.min(118, Math.max(96, Math.round(safePlotW * 0.16)))
      : safePlotW >= 260
        ? Math.min(82, Math.max(76, Math.round(safePlotW * 0.24)))
        : Math.min(84, Math.max(56, Math.round(safePlotW * 0.24)));
  const candlePlotW = Math.max(80, safePlotW - desiredGutter);
  return {
    candlePlotW,
    rightGutterW: safePlotW - candlePlotW,
  };
}

/**
 * Computes non-overlapping translucent pill badges in the right-side chart gutter
 * and translucent price-zone rectangles across the plot area.
 */
export function layoutLiquidationBandOverlays({
  bands,
  candlePlotW,
  plotW,
  topPad,
  plotBot,
  priceToY,
  hoverY,
  avoidY = null,
  avoidYs = [],
  isLight,
  formatCompactUsd,
  measureTextWidth = (text) => text.length * 6,
}: LiquidationOverlayLayoutInput): LiquidationOverlayLayoutResult {
  const bandRects: BandRectLayout[] = [];
  for (const band of bands) {
    if (
      !Number.isFinite(band.band_high) ||
      !Number.isFinite(band.band_low) ||
      !Number.isFinite(band.intensity_usdt) ||
      !Number.isFinite(band.leverage_tier) ||
      band.leverage_tier <= 0
    ) {
      continue;
    }
    const yTop = priceToY(band.band_high);
    const yBot = priceToY(band.band_low);
    if (!Number.isFinite(yTop) || !Number.isFinite(yBot)) continue;
    if (yBot < topPad - 10 || yTop > plotBot + 10) continue;
    const clampedTop = Math.max(topPad, yTop);
    const clampedBot = Math.min(plotBot, yBot);
    const bandH = Math.max(4, clampedBot - clampedTop);
    const projectedCenterY = priceToY(band.center_price);
    const rawCenterY = Number.isFinite(projectedCenterY)
      ? projectedCenterY
      : (clampedTop + clampedBot) / 2;
    const centerY = Math.min(plotBot - 2, Math.max(topPad + 2, rawCenterY));
    const isHovered = hoverY !== null && hoverY >= clampedTop - 4 && hoverY <= clampedBot + 4;
    const safeIntensityPct = Number.isFinite(band.intensity_pct)
      ? Math.min(100, Math.max(0, band.intensity_pct))
      : 0;
    const alpha = (isHovered ? 0.14 : 0.06) + (safeIntensityPct / 100) * (isHovered ? 0.2 : 0.14);
    const fillStyle = band.is_short_liquidation
      ? `rgba(46, 189, 133, ${alpha.toFixed(2)})`
      : `rgba(246, 70, 93, ${alpha.toFixed(2)})`;
    const guideColor = band.is_short_liquidation
      ? `rgba(46, 189, 133, ${isHovered ? '0.68' : '0.32'})`
      : `rgba(246, 70, 93, ${isHovered ? '0.68' : '0.32'})`;

    bandRects.push({
      band,
      clampedTop,
      clampedBot,
      bandH,
      rawCenterY,
      centerY,
      fillStyle,
      guideColor,
      isHovered,
    });
  }

  const gutterLeft = candlePlotW + 4;
  const gutterRight = plotW - 4;
  const maxPillW = gutterRight - gutterLeft;
  if (maxPillW < 36 || bandRects.length === 0) {
    return { bandRects, pills: [] };
  }

  const pillH = 15;
  const padX = maxPillW < 96 ? 4 : 5;
  const step = pillH + 3;
  const minY = Math.ceil(topPad + 2);
  const maxY = Math.floor(Math.max(minY, plotBot - pillH - 2));

  interface EligiblePill {
    rect: BandRectLayout;
    text: string;
    pillW: number;
    idealY: number;
  }

  const isCompactNarrow = plotW < 380;
  const eligible: EligiblePill[] = [];
  for (const rect of bandRects) {
    const sideLabel = rect.band.is_short_liquidation ? '空' : '多';
    const usdStr = formatCompactUsd(rect.band.intensity_usdt);
    const fullText = `${rect.band.leverage_tier}x${sideLabel} $${usdStr}`;
    const tightUsdText = `${rect.band.leverage_tier}x${sideLabel}$${usdStr}`;
    const roundedUsd = usdStr.replace(/\.\d+([KMBT])$/i, '$1');
    const shortUsdText = `${rect.band.leverage_tier}x${sideLabel}$${roundedUsd}`;
    const compactText = `${rect.band.leverage_tier}x${sideLabel}`;

    const candidates = isCompactNarrow
      ? [shortUsdText, compactText]
      : [fullText, tightUsdText, shortUsdText, compactText];
    let chosenText = compactText;
    for (const candidate of candidates) {
      const w = Math.ceil(measureTextWidth(candidate)) + padX * 2;
      if (w <= maxPillW) {
        chosenText = candidate;
        break;
      }
    }
    const pillW = Math.min(maxPillW, Math.ceil(measureTextWidth(chosenText)) + padX * 2);
    if (pillW > maxPillW || Math.ceil(measureTextWidth(chosenText)) + padX * 2 > maxPillW) {
      continue;
    }

    const idealY = Math.min(maxY, Math.max(minY, Math.round(rect.centerY - pillH / 2)));
    eligible.push({ rect, text: chosenText, pillW, idealY });
  }

  if (eligible.length === 0) {
    return { bandRects, pills: [] };
  }

  // Sort strictly top-to-bottom by projected price Y (higher price = smaller Y = top)
  // so collision avoidance never inverts short/long band order or crosses leader lines.
  const sortedTopToBottom = [...eligible].sort((a, b) => {
    if (a.rect.rawCenterY !== b.rect.rawCenterY) {
      return a.rect.rawCenterY - b.rect.rawCenterY;
    }
    if (a.rect.band.is_short_liquidation !== b.rect.band.is_short_liquidation) {
      return a.rect.band.is_short_liquidation ? -1 : 1;
    }
    if (a.rect.band.center_price !== b.rect.band.center_price) {
      return b.rect.band.center_price - a.rect.band.center_price;
    }
    if (a.rect.band.leverage_tier !== b.rect.band.leverage_tier) {
      return a.rect.band.is_short_liquidation
        ? a.rect.band.leverage_tier - b.rect.band.leverage_tier
        : b.rect.band.leverage_tier - a.rect.band.leverage_tier;
    }
    return b.rect.band.intensity_usdt - a.rect.band.intensity_usdt;
  });

  const globalCap = 1 + Math.floor((maxY - minY) / step);
  const effectiveCap = isCompactNarrow ? Math.min(globalCap, 4) : globalCap;
  let kept = sortedTopToBottom;
  if (sortedTopToBottom.length > effectiveCap) {
    // Keep highest-priority bands (hovered > higher leverage > higher intensity) in monotonic order
    const priorityIndices = sortedTopToBottom
      .map((item, idx) => ({ item, idx }))
      .sort((a, b) => {
        if (a.item.rect.isHovered !== b.item.rect.isHovered) {
          return a.item.rect.isHovered ? -1 : 1;
        }
        if (a.item.rect.band.leverage_tier !== b.item.rect.band.leverage_tier) {
          return b.item.rect.band.leverage_tier - a.item.rect.band.leverage_tier;
        }
        return b.item.rect.band.intensity_usdt - a.item.rect.band.intensity_usdt;
      })
      .slice(0, effectiveCap)
      .map((entry) => entry.idx);
    const keepSet = new Set(priorityIndices);
    kept = sortedTopToBottom.filter((_, idx) => keepSet.has(idx));
  }

  const primaryAvoidY =
    avoidY !== null && Number.isFinite(avoidY) ? avoidY : null;
  const dedupeSortedAvoids = (vals: number[]): number[] => {
    const sorted = vals.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    const out: number[] = [];
    for (const v of sorted) {
      if (out.length === 0 || Math.abs(v - out[out.length - 1]) > 1) {
        out.push(v);
      }
    }
    return out;
  };
  const allAvoids = dedupeSortedAvoids([
    ...(primaryAvoidY !== null ? [primaryAvoidY] : []),
    ...avoidYs,
  ]);

  const targets: number[] = [];
  const weights: number[] = [];
  const los: number[] = [];
  const his: number[] = [];

  const buildGapAssignment = (avoids: number[]) => {
    if (avoids.length === 0) return null;
    const gapIndices = kept.map((item) => {
      let g = 0;
      for (const a of avoids) {
        if (
          item.rect.rawCenterY > a ||
          (item.rect.rawCenterY === a && !item.rect.band.is_short_liquidation)
        ) {
          g += 1;
        } else {
          break;
        }
      }
      return g;
    });
    const gapCounts = new Array<number>(avoids.length + 1).fill(0);
    for (const g of gapIndices) gapCounts[g] += 1;
    const gapBounds = Array.from({ length: avoids.length + 1 }, (_v, g) => {
      const lo = g === 0 ? minY : Math.max(minY, Math.ceil(avoids[g - 1] + 2));
      const hi =
        g === avoids.length
          ? maxY
          : Math.min(maxY, Math.floor(avoids[g] - 2 - pillH));
      const cap = hi >= lo ? 1 + Math.floor((hi - lo) / step) : 0;
      return { lo, hi, cap };
    });
    const fitsAll = gapBounds.every((b, g) => gapCounts[g] <= b.cap);
    return { gapIndices, gapBounds, fitsAll };
  };

  let resolvedMulti = allAvoids.length > 1 ? buildGapAssignment(allAvoids) : null;
  let fallbackSingleAvoidY: number | null =
    primaryAvoidY !== null ? primaryAvoidY : allAvoids.length === 1 ? allAvoids[0] : null;
  if (resolvedMulti && !resolvedMulti.fitsAll) {
    // Drop secondary avoids first (preserve primary livePriceY) until gaps fit
    const secondary = allAvoids.filter(
      (a) => primaryAvoidY === null || Math.abs(a - primaryAvoidY) > 1,
    );
    let active = [...allAvoids];
    for (const sec of secondary) {
      active = active.filter((a) => a !== sec);
      if (active.length <= 1) {
        resolvedMulti = null;
        if (fallbackSingleAvoidY === null && active.length === 1) {
          fallbackSingleAvoidY = active[0];
        }
        break;
      }
      const attempt = buildGapAssignment(active);
      if (attempt?.fitsAll) {
        resolvedMulti = attempt;
        break;
      }
    }
  }

  if (resolvedMulti && resolvedMulti.fitsAll) {
    for (let i = 0; i < kept.length; i += 1) {
      const item = kept[i];
      const bound = resolvedMulti.gapBounds[resolvedMulti.gapIndices[i]];
      const safeTier =
        Number.isFinite(item.rect.band.leverage_tier) && item.rect.band.leverage_tier > 0
          ? item.rect.band.leverage_tier
          : 1;
      weights.push(item.rect.isHovered ? 10000 : Math.max(1, safeTier));
      los.push(bound.lo);
      his.push(bound.hi);
      targets.push(Math.min(bound.hi, Math.max(bound.lo, item.idealY)));
    }
  } else if (fallbackSingleAvoidY !== null) {
    const singleAvoidY = fallbackSingleAvoidY;
    const upperMaxY = Math.min(maxY, Math.floor(singleAvoidY - 2 - pillH));
    const lowerMinY = Math.max(minY, Math.ceil(singleAvoidY + 2));
    const isUpperFlags = kept.map((item) =>
      item.rect.rawCenterY !== singleAvoidY
        ? item.rect.rawCenterY < singleAvoidY
        : item.rect.band.is_short_liquidation,
    );
    const upperCount = isUpperFlags.filter(Boolean).length;
    const lowerCount = kept.length - upperCount;
    const upperCap = upperMaxY >= minY ? 1 + Math.floor((upperMaxY - minY) / step) : 0;
    const lowerCap = maxY >= lowerMinY ? 1 + Math.floor((maxY - lowerMinY) / step) : 0;
    const upperFits = upperCount <= upperCap;
    const lowerFits = lowerCount <= lowerCap;

    for (let i = 0; i < kept.length; i += 1) {
      const item = kept[i];
      const isUpper = isUpperFlags[i];
      const safeTier =
        Number.isFinite(item.rect.band.leverage_tier) && item.rect.band.leverage_tier > 0
          ? item.rect.band.leverage_tier
          : 1;
      weights.push(item.rect.isHovered ? 10000 : Math.max(1, safeTier));
      if (isUpper) {
        los.push(minY);
        his.push(upperFits ? upperMaxY : maxY);
        targets.push(upperMaxY >= minY ? Math.min(item.idealY, upperMaxY) : item.idealY);
      } else {
        los.push(lowerFits ? lowerMinY : minY);
        his.push(maxY);
        targets.push(lowerMinY <= maxY ? Math.max(item.idealY, lowerMinY) : item.idealY);
      }
    }
  } else {
    for (const item of kept) {
      const safeTier =
        Number.isFinite(item.rect.band.leverage_tier) && item.rect.band.leverage_tier > 0
          ? item.rect.band.leverage_tier
          : 1;
      weights.push(item.rect.isHovered ? 10000 : Math.max(1, safeTier));
      los.push(minY);
      his.push(maxY);
      targets.push(item.idealY);
    }
  }

  const chosenYs = solveMonotonicYs(targets, weights, los, his, step);

  const pills: BandPillLayout[] = kept.map((item, idx) => {
    const chosenY = chosenYs[idx];
    const pillX = Math.max(gutterLeft, gutterRight - item.pillW);
    const textColor = item.rect.band.is_short_liquidation ? '#0ECB81' : '#F6465D';
    const bgColor = isLight
      ? item.rect.isHovered
        ? 'rgba(255, 255, 255, 0.96)'
        : 'rgba(255, 255, 255, 0.90)'
      : item.rect.isHovered
        ? 'rgba(32, 38, 48, 0.96)'
        : 'rgba(24, 26, 32, 0.88)';
    const borderColor = item.rect.band.is_short_liquidation
      ? `rgba(46, 189, 133, ${item.rect.isHovered ? '0.85' : '0.45'})`
      : `rgba(246, 70, 93, ${item.rect.isHovered ? '0.85' : '0.45'})`;

    return {
      band: item.rect.band,
      x: pillX,
      y: chosenY,
      w: item.pillW,
      h: pillH,
      text: item.text,
      textX: pillX + padX,
      textY: chosenY + 11,
      textColor,
      bgColor,
      borderColor,
      guideY: item.rect.centerY,
      isHovered: item.rect.isHovered,
    };
  });

  return { bandRects, pills };
}

/**
 * Solves `y[i] + step <= y[i+1]` within integer `[los[i], his[i]]` minimizing
 * weighted squared displacement from `targets[i]` via bounded Pool Adjacent Violators.
 */
function solveMonotonicYs(
  targets: number[],
  weights: number[],
  los: number[],
  his: number[],
  step: number,
): number[] {
  const n = targets.length;
  if (n === 0) return [];

  interface PavaBlock {
    start: number;
    end: number;
    sumW: number;
    sumWT: number;
    blockLo: number;
    blockHi: number;
    value: number;
  }

  const blocks: PavaBlock[] = [];
  for (let i = 0; i < n; i += 1) {
    const offset = i * step;
    const blockLo = Number.isFinite(los[i]) ? los[i] - offset : -offset;
    const blockHi = Number.isFinite(his[i]) ? Math.max(blockLo, his[i] - offset) : blockLo;
    const rawTarget = Number.isFinite(targets[i]) ? targets[i] - offset : blockLo;
    const w = Number.isFinite(weights[i]) && weights[i] > 0 ? weights[i] : 1;
    const block: PavaBlock = {
      start: i,
      end: i,
      sumW: w,
      sumWT: w * rawTarget,
      blockLo,
      blockHi,
      value: Math.min(blockHi, Math.max(blockLo, rawTarget)),
    };
    blocks.push(block);

    while (blocks.length >= 2) {
      const cur = blocks[blocks.length - 1];
      const prev = blocks[blocks.length - 2];
      if (prev.value <= cur.value) break;
      prev.end = cur.end;
      prev.sumW += cur.sumW;
      prev.sumWT += cur.sumWT;
      prev.blockLo = Math.max(prev.blockLo, cur.blockLo);
      prev.blockHi = Math.max(prev.blockLo, Math.min(prev.blockHi, cur.blockHi));
      const weightedAvg = prev.sumW > 0 ? prev.sumWT / prev.sumW : prev.blockLo;
      prev.value = Math.min(prev.blockHi, Math.max(prev.blockLo, weightedAvg));
      blocks.pop();
    }
  }

  const ys = new Array<number>(n);
  for (const b of blocks) {
    const roundedZ = Math.round(b.value);
    for (let i = b.start; i <= b.end; i += 1) {
      ys[i] = roundedZ + i * step;
    }
  }
  return ys;
}

/**
 * Re-anchors CoinGlass liquidation magnet bands when live WS mark price advances
 * ahead of the latest REST derivatives overview snapshot.
 */
export function reanchorLiquidationBands(
  bands: LiquidationClusterBand[],
  anchorMarkPrice: number,
  nextMarkPrice: number,
): LiquidationClusterBand[] {
  if (
    bands.length === 0 ||
    !Number.isFinite(anchorMarkPrice) ||
    anchorMarkPrice <= 0 ||
    !Number.isFinite(nextMarkPrice) ||
    nextMarkPrice <= 0 ||
    Math.abs(nextMarkPrice - anchorMarkPrice) <= 1e-12
  ) {
    return bands;
  }
  const ratio = nextMarkPrice / anchorMarkPrice;
  return bands.map((band) => ({
    ...band,
    band_low: band.band_low * ratio,
    band_high: band.band_high * ratio,
    center_price: band.center_price * ratio,
  }));
}
