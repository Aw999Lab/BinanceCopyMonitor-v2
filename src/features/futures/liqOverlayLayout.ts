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
    safePlotW >= 260
      ? Math.min(118, Math.max(92, Math.round(safePlotW * 0.16)))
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
  isLight,
  formatCompactUsd,
  measureTextWidth = (text) => text.length * 6,
}: LiquidationOverlayLayoutInput): LiquidationOverlayLayoutResult {
  const bandRects: BandRectLayout[] = [];
  for (const band of bands) {
    const yTop = priceToY(band.band_high);
    const yBot = priceToY(band.band_low);
    if (!Number.isFinite(yTop) || !Number.isFinite(yBot)) continue;
    if (yBot < topPad - 10 || yTop > plotBot + 10) continue;
    const clampedTop = Math.max(topPad, yTop);
    const clampedBot = Math.min(plotBot, yBot);
    const bandH = Math.max(4, clampedBot - clampedTop);
    const rawCenterY = priceToY(band.center_price);
    const centerY = Math.min(
      plotBot - 2,
      Math.max(topPad + 2, Number.isFinite(rawCenterY) ? rawCenterY : (clampedTop + clampedBot) / 2),
    );
    const isHovered = hoverY !== null && hoverY >= clampedTop - 4 && hoverY <= clampedBot + 4;
    const alpha = (isHovered ? 0.14 : 0.06) + (band.intensity_pct / 100) * (isHovered ? 0.2 : 0.14);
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

  // Prioritize hovered bands first, then higher-leverage (nearest price) and higher-intensity bands
  const ordered = [...bandRects].sort((a, b) => {
    if (a.isHovered !== b.isHovered) return a.isHovered ? -1 : 1;
    if (a.band.leverage_tier !== b.band.leverage_tier) {
      return b.band.leverage_tier - a.band.leverage_tier;
    }
    return b.band.intensity_usdt - a.band.intensity_usdt;
  });

  const pillH = 15;
  const padX = 5;
  const minY = topPad + 2;
  const maxY = Math.max(minY, plotBot - pillH - 2);
  const pills: BandPillLayout[] = [];

  for (const item of ordered) {
    const sideLabel = item.band.is_short_liquidation ? '空' : '多';
    const fullText = `${item.band.leverage_tier}x${sideLabel} $${formatCompactUsd(item.band.intensity_usdt)}`;
    const compactText = `${item.band.leverage_tier}x${sideLabel}`;

    const fullWidth = Math.ceil(measureTextWidth(fullText)) + padX * 2;
    const text = fullWidth <= maxPillW ? fullText : compactText;
    const pillW = Math.min(maxPillW, Math.ceil(measureTextWidth(text)) + padX * 2);
    if (pillW > maxPillW || Math.ceil(measureTextWidth(text)) + padX * 2 > maxPillW) {
      continue;
    }

    const idealY = Math.min(maxY, Math.max(minY, Math.round(item.centerY - pillH / 2)));
    const step = pillH + 3;
    const rawCandidates = [idealY];
    for (let k = 1; k <= 6; k += 1) {
      rawCandidates.push(Math.max(minY, idealY - step * k));
      rawCandidates.push(Math.min(maxY, idealY + step * k));
    }
    const candidateYs = Array.from(new Set(rawCandidates));

    const nonCollidingYs = candidateYs.filter(
      (cy) => !pills.some((placed) => Math.abs(cy - placed.y) < pillH + 3),
    );
    const hasAvoidY = avoidY !== null && Number.isFinite(avoidY);
    const chosenY =
      (hasAvoidY
        ? nonCollidingYs.find((cy) => avoidY! < cy - 2 || avoidY! > cy + pillH + 2)
        : undefined) ?? nonCollidingYs[0];
    if (chosenY === undefined) continue;

    const pillX = Math.max(gutterLeft, gutterRight - pillW);
    const textColor = item.band.is_short_liquidation
      ? isLight
        ? '#0E9F6E'
        : '#2EBD85'
      : isLight
        ? '#CF304A'
        : '#F6465D';
    const bgColor = isLight
      ? item.isHovered
        ? 'rgba(255, 255, 255, 0.96)'
        : 'rgba(255, 255, 255, 0.90)'
      : item.isHovered
        ? 'rgba(32, 38, 48, 0.96)'
        : 'rgba(24, 26, 32, 0.88)';
    const borderColor = item.band.is_short_liquidation
      ? `rgba(46, 189, 133, ${item.isHovered ? '0.85' : '0.45'})`
      : `rgba(246, 70, 93, ${item.isHovered ? '0.85' : '0.45'})`;

    pills.push({
      band: item.band,
      x: pillX,
      y: chosenY,
      w: pillW,
      h: pillH,
      text,
      textX: pillX + padX,
      textY: chosenY + 11,
      textColor,
      bgColor,
      borderColor,
      guideY: item.centerY,
      isHovered: item.isHovered,
    });
  }

  return { bandRects, pills };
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
