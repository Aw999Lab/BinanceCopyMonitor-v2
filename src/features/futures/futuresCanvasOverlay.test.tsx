import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { computeChartFrame,
  computeChartScale, FuturesWorkspaceView } from './FuturesWorkspaceView';
import { defaultBridge } from '../../bridge/client';

interface RecordedTextCall {
  text: string;
  x: number;
  y: number;
  fillStyle: string;
}

interface RecordedRectCall {
  x: number;
  y: number;
  w: number;
  h: number;
  fillStyle: string;
}

function createRecordingCanvas2dContext(options: { includeRoundRect?: boolean } = {}) {
  const { includeRoundRect = true } = options;
  const textCalls: RecordedTextCall[] = [];
  const fillRectCalls: RecordedRectCall[] = [];
  const clearRectCalls: Array<{ x: number; y: number; w: number; h: number }> = [];
  const roundRectCalls: RecordedRectCall[] = [];
  const strokeStyles: string[] = [];
  const strokeCalls: Array<{ strokeStyle: string; lineWidth: number }> = [];
  let currentFillStyle = '#000000';
  let currentStrokeStyle = '#000000';
  let currentLineWidth = 1;
  let lastClearTextIdx = 0;
  let lastClearFillIdx = 0;
  let lastClearRoundIdx = 0;
  let lastClearStrokeIdx = 0;

  const ctx = {
    get fillStyle() {
      return currentFillStyle;
    },
    set fillStyle(val: string) {
      currentFillStyle = val;
    },
    get strokeStyle() {
      return currentStrokeStyle;
    },
    set strokeStyle(val: string) {
      currentStrokeStyle = val;
    },
    get lineWidth() {
      return currentLineWidth;
    },
    set lineWidth(val: number) {
      currentLineWidth = val;
    },
    font: '11px Arial',
    textBaseline: 'alphabetic',
    clearRect(x = 0, y = 0, w = 0, h = 0) {
      clearRectCalls.push({ x, y, w, h });
      lastClearTextIdx = textCalls.length;
      lastClearFillIdx = fillRectCalls.length;
      lastClearRoundIdx = roundRectCalls.length;
      lastClearStrokeIdx = strokeStyles.length;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      fillRectCalls.push({ x, y, w, h, fillStyle: currentFillStyle });
    },
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke() {
      strokeStyles.push(currentStrokeStyle);
      strokeCalls.push({ strokeStyle: currentStrokeStyle, lineWidth: currentLineWidth });
    },
    fill: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    setLineDash: vi.fn(),
    roundRect: includeRoundRect
      ? (x: number, y: number, w: number, h: number) => {
          roundRectCalls.push({ x, y, w, h, fillStyle: currentFillStyle });
        }
      : undefined,
    measureText(text: string) {
      return { width: text.length * 6 };
    },
    fillText(text: string, x: number, y: number) {
      textCalls.push({ text, x, y, fillStyle: currentFillStyle });
    },
  };

  return {
    ctx,
    textCalls,
    fillRectCalls,
    clearRectCalls,
    roundRectCalls,
    getLatestFrameTextCalls: () => textCalls.slice(lastClearTextIdx),
    getLatestFrameFillRectCalls: () => fillRectCalls.slice(lastClearFillIdx),
    getLatestFrameRoundRectCalls: () => roundRectCalls.slice(lastClearRoundIdx),
    getLatestFrameStrokeStyles: () => strokeStyles.slice(lastClearStrokeIdx),
    allStrokeStyles: strokeStyles,
    strokeCalls,
  };
}


function enableChartOverlays(opts: { trader?: boolean; liq?: boolean }) {
  if (opts.trader) {
    const cb = screen.getByLabelText('带单员均价与强平线') as HTMLInputElement;
    if (!cb.checked) fireEvent.click(cb);
  }
  if (opts.liq) {
    const cb = screen.getByLabelText('8档清算磁吸带 (本地估算)') as HTMLInputElement;
    if (!cb.checked) fireEvent.click(cb);
  }
}

describe('FuturesWorkspaceView CoinGlass liquidation band overlay placement', () => {
  it('places liquidation band labels in a clean right-side gutter clear of all candlesticks with pill backdrops', async () => {
    const recorder = createRecordingCanvas2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (recorder.ctx as unknown as CanvasRenderingContext2D) : null,
      );

    try {
      const bridge = defaultBridge;
      const [settings, initialTicks, derivatives] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('BTCUSDT', '5m'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));

      render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{}}
          benchmarkTraderId={null}
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      enableChartOverlays({ liq: true });
      await waitFor(() => {
        const liqTexts = recorder.textCalls.filter((c) => /^\d+x[空多]/.test(c.text));
        expect(liqTexts.length).toBeGreaterThan(0);
      });

      // Candlesticks are drawn with #0ECB81 or #F6465D fillRects inside the candle plot area
      const candleRects = recorder.fillRectCalls.filter(
        (r) =>
          (r.fillStyle === '#0ECB81' || r.fillStyle === '#F6465D') &&
          r.w >= 2 &&
          r.w <= 14 &&
          r.x < 688,
      );
      expect(candleRects.length).toBeGreaterThan(5);
      const maxCandleRightX = Math.max(...candleRects.map((r) => r.x + r.w));

      const liqTexts = recorder.textCalls.filter((c) => /^\d+x[空多]/.test(c.text));
      for (const label of liqTexts) {
        // Must sit cleanly to the right of every candlestick (never overlapping candle bodies/wicks)
        expect(label.x).toBeGreaterThanOrEqual(maxCandleRightX + 4);

        // Must have a compact translucent pill backdrop behind the label
        const hasPillBackdrop = [...recorder.fillRectCalls, ...recorder.roundRectCalls].some(
          (r) =>
            r.w >= 30 &&
            r.w <= 120 &&
            r.h >= 12 &&
            r.h <= 22 &&
            label.x >= r.x &&
            label.x <= r.x + r.w &&
            label.y >= r.y &&
            label.y <= r.y + r.h + 4,
        );
        expect(hasPillBackdrop).toBe(true);
      }
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('draws entry and liquidation overlay lines for an unmonitored benchmark trader (#131)', async () => {
    const recorder = createRecordingCanvas2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (recorder.ctx as unknown as CanvasRenderingContext2D) : null,
      );

    try {
      const bridge = defaultBridge;
      const [settings, initialTicks, derivatives, baseSnap] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('BTCUSDT', '5m'),
        bridge.getTraderSnapshot('5108371059752839168', '30D'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
      const unmonitoredSnap = {
        ...baseSnap,
        portfolio_id: 'unmonitored-131',
        nickname: '鎏渊',
        margin_balance_usdt: 3600,
        leverage_summary: {
          ...baseSnap.leverage_summary,
          effective_leverage: 24,
        },
        positions: [
          {
            symbol: 'BTCUSDT',
            side: 'Long' as const,
            qty: 0.5,
            entry_price: 96100,
            mark_price: 96420,
            unrealized_pnl: 160,
            roe_pct: 7.9,
            leverage: 24,
            leverage_inferred: true,
            is_hidden_penetrated: false,
          },
        ],
      };

      render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{ 'unmonitored-131': unmonitoredSnap }}
          benchmarkTraderId="unmonitored-131"
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      enableChartOverlays({ trader: true });
      await waitFor(() => {
        expect(
          recorder.textCalls.some(
            (c) => c.text.includes('[鎏渊]') && c.text.includes('均价 96,100.0'),
          ),
        ).toBe(true);
      });
      expect(
        recorder.textCalls.some(
          (c) => c.text.includes('[鎏渊]') && c.text.includes('强平估算'),
        ),
      ).toBe(true);
      expect(screen.getByText(/临时对标/)).toBeInTheDocument();
      expect(screen.queryByText(/当前暂无 BTCUSDT 持仓/)).not.toBeInTheDocument();
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('draws translucent pill backdrops and avoids candlestick/label overlap for trader entry & liq labels (#132)', async () => {
    const recorder = createRecordingCanvas2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (recorder.ctx as unknown as CanvasRenderingContext2D) : null,
      );

    try {
      const bridge = defaultBridge;
      const [settings, initialTicks, derivatives, baseSnap] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('BTCUSDT', '5m'),
        bridge.getTraderSnapshot('5108371059752839168', '30D'),
      ]);
      const market = await bridge.getFuturesMarketSnapshot('BTCUSDT', '5m');
      const bars = market.klines;
      const midClose = bars[Math.floor(bars.length / 2)]?.close ?? 96100;
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
      // Position entry right inside the visible candle price range with high leverage so liq is also inside/near candles
      const crowdedSnap = {
        ...baseSnap,
        portfolio_id: 'crowded-132',
        nickname: '鎏渊',
        margin_balance_usdt: 3600,
        leverage_summary: {
          ...baseSnap.leverage_summary,
          effective_leverage: 24,
        },
        positions: [
          {
            symbol: 'BTCUSDT',
            side: 'Long' as const,
            qty: 0.5,
            entry_price: midClose,
            mark_price: midClose,
            unrealized_pnl: 0,
            roe_pct: 0,
            leverage: 24,
            leverage_inferred: true,
            is_hidden_penetrated: false,
          },
        ],
      };

      render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{ 'crowded-132': crowdedSnap }}
          benchmarkTraderId="crowded-132"
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      enableChartOverlays({ trader: true, liq: true });
      await waitFor(() => {
        expect(
          recorder.textCalls.some((c) => c.text.includes('[鎏渊]') && c.text.includes('强平估算')),
        ).toBe(true);
      });

      const entryLabel = recorder.textCalls.find(
        (c) => c.text.includes('[鎏渊]') && c.text.includes('均价'),
      )!;
      const liqLabel = recorder.textCalls.find(
        (c) => c.text.includes('[鎏渊]') && c.text.includes('强平估算'),
      )!;
      expect(entryLabel).toBeDefined();
      expect(liqLabel).toBeDefined();

      const backdropRects = [...recorder.fillRectCalls, ...recorder.roundRectCalls];
      for (const label of [entryLabel, liqLabel]) {
        const pill = backdropRects.find(
          (r) =>
            r.w >= 80 &&
            r.w <= 420 &&
            r.h >= 14 &&
            r.h <= 24 &&
            r.fillStyle.includes('24, 26, 32') &&
            label.x >= r.x &&
            label.x <= r.x + r.w &&
            label.y >= r.y &&
            label.y <= r.y + r.h + 4,
        );
        expect(pill).toBeDefined();
      }

      // Labels must not overlap vertically when sharing the left side
      const horizOverlap =
        Math.abs(entryLabel.x - liqLabel.x) < Math.max(entryLabel.text.length, liqLabel.text.length) * 6;
      if (horizOverlap) {
        expect(Math.abs(entryLabel.y - liqLabel.y)).toBeGreaterThanOrEqual(16);
      }
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('renders high-contrast light-theme pill backdrops using fillRect/strokeRect fallback when roundRect is absent', async () => {
    const recorder = createRecordingCanvas2dContext({ includeRoundRect: false });
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (recorder.ctx as unknown as CanvasRenderingContext2D) : null,
      );

    try {
      const bridge = defaultBridge;
      const [settings, initialTicks, derivatives, baseSnap] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('BTCUSDT', '5m'),
        bridge.getTraderSnapshot('5108371059752839168', '30D'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
      const snap = {
        ...baseSnap,
        portfolio_id: 'light-fallback-132',
        nickname: '鎏渊',
        positions: [
          {
            symbol: 'BTCUSDT',
            side: 'Long' as const,
            qty: 0.5,
            entry_price: 96100,
            mark_price: 96420,
            unrealized_pnl: 160,
            roe_pct: 7.9,
            leverage: 24,
            leverage_inferred: true,
            is_hidden_penetrated: false,
          },
        ],
      };

      render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={{ ...settings, theme: 'Light' }}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{ 'light-fallback-132': snap }}
          benchmarkTraderId="light-fallback-132"
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      enableChartOverlays({ trader: true, liq: true });
      await waitFor(() => {
        expect(
          recorder.textCalls.some((c) => c.text.includes('[鎏渊]') && c.text.includes('强平估算')),
        ).toBe(true);
      });

      const liqLabel = recorder.textCalls.find(
        (c) => c.text.includes('[鎏渊]') && c.text.includes('强平估算'),
      )!;
      const lightPill = recorder.fillRectCalls.find(
        (r) =>
          r.fillStyle.includes('255, 255, 255') &&
          r.w >= 80 &&
          r.h >= 14 &&
          liqLabel.x >= r.x &&
          liqLabel.x <= r.x + r.w &&
          liqLabel.y >= r.y &&
          liqLabel.y <= r.y + r.h + 4,
      );
      expect(lightPill).toBeDefined();
      expect(recorder.ctx.strokeRect).toHaveBeenCalled();
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('hides right-axis grid tick labels that collide with the live price badge (#202)', async () => {
    const recorder = createRecordingCanvas2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (recorder.ctx as unknown as CanvasRenderingContext2D) : null,
      );

    try {
      const bridge = defaultBridge;
      const [settings, initialTicks, derivatives, market] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('BTCUSDT', '15m'),
        bridge.getFuturesMarketSnapshot('BTCUSDT', '15m'),
      ]);
      const visible = market.klines.slice(-80);
      const minRaw = Math.min(...visible.map((b) => b.low));
      const maxRaw = Math.max(...visible.map((b) => b.high));
      const midPrice = Number(((minRaw + maxRaw) / 2).toFixed(1));
      const tickMap = {
        ...Object.fromEntries(initialTicks.map((t) => [t.symbol, t])),
        BTCUSDT: {
          ...initialTicks.find((t) => t.symbol === 'BTCUSDT')!,
          last_price: midPrice,
        },
      };

      render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{}}
          benchmarkTraderId={null}
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          getCachedDerivatives={() => ({ overview: derivatives, updatedAtMs: Date.now() })}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      await waitFor(() => {
        const badge = recorder.getLatestFrameFillRectCalls().find(
          (r) =>
            r.x === 690 &&
            r.w === 68 &&
            r.h === 18 &&
            (r.fillStyle === '#0ECB81' || r.fillStyle === '#F6465D'),
        );
        expect(badge).toBeDefined();
      });

      const badge = recorder.getLatestFrameFillRectCalls().find(
        (r) =>
          r.x === 690 &&
          r.w === 68 &&
          r.h === 18 &&
          (r.fillStyle === '#0ECB81' || r.fillStyle === '#F6465D'),
      )!;
      const axisTicks = recorder.getLatestFrameTextCalls().filter(
        (c) => c.x === 694 && (c.fillStyle === '#96A0AD' || c.fillStyle === '#5E6673'),
      );
      // 4 non-colliding grid ticks remain visible, while the colliding middle tick is hidden
      expect(axisTicks.length).toBe(4);
      for (const tick of axisTicks) {
        const tickTop = tick.y - 10;
        const tickBot = tick.y + 1;
        const badgeCenterY = badge.y + badge.h / 2;
        const tickCenterY = tick.y - 4;
        expect(Math.abs(tickCenterY - badgeCenterY)).toBeGreaterThanOrEqual(14);
        expect(tickBot < badge.y || tickTop > badge.y + badge.h).toBe(true);
      }
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('hides right-axis grid tick labels that collide with trader entry/liq axis badges (#202)', async () => {
    const recorder = createRecordingCanvas2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (recorder.ctx as unknown as CanvasRenderingContext2D) : null,
      );

    try {
      const bridge = defaultBridge;
      const [settings, initialTicks, derivatives, market, baseSnap] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('BTCUSDT', '15m'),
        bridge.getFuturesMarketSnapshot('BTCUSDT', '15m'),
        bridge.getTraderSnapshot('5108371059752839168', '30D'),
      ]);
      const visible = market.klines.slice(-80);
      const minRaw = Math.min(...visible.map((b) => b.low));
      const maxRaw = Math.max(...visible.map((b) => b.high));
      const span = Math.max(maxRaw - minRaw, maxRaw * 0.002, 1e-6);
      const minP = minRaw - span * 0.08;
      const maxP = maxRaw + span * 0.08;
      // Place trader entry directly on the 1/4 grid tick and live price well away at the 3/4 tick
      const quarterTickPrice = Number((maxP - ((maxP - minP) / 4) * 1).toFixed(1));
      const threeQuarterPrice = Number((maxP - ((maxP - minP) / 4) * 3).toFixed(1));
      const tickMap = {
        ...Object.fromEntries(initialTicks.map((t) => [t.symbol, t])),
        BTCUSDT: {
          ...initialTicks.find((t) => t.symbol === 'BTCUSDT')!,
          last_price: threeQuarterPrice,
        },
      };
      const snap = {
        ...baseSnap,
        portfolio_id: 'axis-collision-202',
        nickname: '鎏渊',
        leverage_summary: {
          ...baseSnap.leverage_summary,
          effective_leverage: 2,
        },
        positions: [
          {
            symbol: 'BTCUSDT',
            side: 'Long' as const,
            qty: 0.5,
            entry_price: quarterTickPrice,
            mark_price: threeQuarterPrice,
            unrealized_pnl: 0,
            roe_pct: 0,
            leverage: 2,
            leverage_inferred: true,
            is_hidden_penetrated: false,
          },
        ],
      };

      render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{ 'axis-collision-202': snap }}
          benchmarkTraderId="axis-collision-202"
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          getCachedDerivatives={() => ({ overview: derivatives, updatedAtMs: Date.now() })}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      enableChartOverlays({ trader: true });
      await waitFor(() => {
        const traderTag = [
          ...recorder.getLatestFrameRoundRectCalls(),
          ...recorder.getLatestFrameFillRectCalls(),
        ].find((r) => r.x === 690 && r.w === 68 && r.h === 15);
        const liveBadge = recorder.getLatestFrameFillRectCalls().find(
          (r) =>
            r.x === 690 &&
            r.w === 68 &&
            r.h === 18 &&
            (r.fillStyle === '#0ECB81' || r.fillStyle === '#F6465D'),
        );
        expect(traderTag).toBeDefined();
        expect(liveBadge).toBeDefined();
      });

      const rightAxisBadges = [
        ...recorder.getLatestFrameRoundRectCalls(),
        ...recorder.getLatestFrameFillRectCalls(),
      ].filter((r) => r.x === 690 && r.w === 68 && (r.h === 18 || r.h === 15));
      const axisTicks = recorder.getLatestFrameTextCalls().filter(
        (c) => c.x === 694 && (c.fillStyle === '#96A0AD' || c.fillStyle === '#5E6673'),
      );
      // Both the 1/4 tick (trader entry badge) and 3/4 tick (live price badge) must be hidden
      expect(axisTicks.length).toBeLessThanOrEqual(3);
      expect(axisTicks.length).toBeGreaterThanOrEqual(2);
      for (const tick of axisTicks) {
        const tickTop = tick.y - 10;
        const tickBot = tick.y + 1;
        for (const badge of rightAxisBadges) {
          expect(tickBot < badge.y || tickTop > badge.y + badge.h).toBe(true);
        }
      }
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('uses text-safe --color-PrimaryYellow (not --color-BtnBg or #F0B90B) for sizing qty and MA(7) HUD in light mode (#156)', async () => {
    const recorder = createRecordingCanvas2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (recorder.ctx as unknown as CanvasRenderingContext2D) : null,
      );

    try {
      const bridge = defaultBridge;
      const [baseSettings, initialTicks, derivatives] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('BTCUSDT', '5m'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));

      render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={{ ...baseSettings, theme: 'Light' }}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{}}
          benchmarkTraderId={null}
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      const qtyRowLabel = await screen.findByText('建议开仓数量');
      const qtyValueEl = qtyRowLabel.parentElement?.querySelector('b');
      expect(qtyValueEl).not.toBeNull();
      expect(qtyValueEl).toHaveStyle({ color: 'var(--color-PrimaryYellow)' });

      const ma7El = await screen.findByText(/^MA\(7\)/);
      expect(ma7El).toHaveStyle({ color: 'var(--color-PrimaryYellow)' });
      expect(ma7El.parentElement).toHaveStyle({ fontWeight: '600' });

      // Copy sizer label keeps nowrap class inside wrap-safe row so "全账户动态杠杆" never orphan-wraps (#253)
      const dynLevText = screen.getByText('全账户动态杠杆');
      expect(dynLevText.parentElement).toHaveClass('f-sizer-label');
      expect(dynLevText.parentElement?.parentElement).toHaveClass('f-sizer-row');
      const unchosenFallback = screen.getByText('未选带单员 (按 1.00x 估算)');
      expect(unchosenFallback).toHaveStyle({ fontSize: '11px' });

      await waitFor(() => {
        expect(recorder.allStrokeStyles).toContain('#F0B90B');
        expect(recorder.allStrokeStyles).not.toContain('#C99400');
        const lightMa7Stroke = recorder.strokeCalls.find(
          (s) => s.strokeStyle === '#F0B90B' && s.lineWidth >= 1.5,
        );
        expect(lightMa7Stroke).toBeDefined();
        // Light-mode live price dashed line & right-axis badge preserve official bright #0ECB81 / #F6465D
        const lightLiveBadge = recorder.fillRectCalls.find(
          (r) =>
            r.x === 690 &&
            r.w === 68 &&
            r.h === 18 &&
            (r.fillStyle === '#0ECB81' || r.fillStyle === '#F6465D'),
        );
        expect(lightLiveBadge).toBeDefined();
        expect(
          recorder.allStrokeStyles.includes('#0ECB81') ||
            recorder.allStrokeStyles.includes('#F6465D'),
        ).toBe(true);
      });
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('shows directional out-of-viewport badge and one-click fit toggle when trader entry/liq exceed K-line range (#201)', async () => {
    const recorder = createRecordingCanvas2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (recorder.ctx as unknown as CanvasRenderingContext2D) : null,
      );

    try {
      const bridge = defaultBridge;
      const [settings, initialTicks, derivatives, baseSnap] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('ETHUSDT', '15m'),
        bridge.getTraderSnapshot('5108371059752839168', '30D'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
      // ETHUSDT demo K-line sits around ~3,600; place short entry ~25% higher (~4,600) so both entry & liq sit above viewport
      const highEntrySnap = {
        ...baseSnap,
        portfolio_id: 'out-of-viewport-above-201',
        nickname: '鎏渊',
        margin_balance_usdt: 3600,
        leverage_summary: {
          ...baseSnap.leverage_summary,
          effective_leverage: 44,
        },
        positions: [
          {
            symbol: 'ETHUSDT',
            side: 'Short' as const,
            qty: 12,
            entry_price: 4600,
            mark_price: 4600,
            unrealized_pnl: 0,
            roe_pct: 0,
            leverage: 44,
            leverage_inferred: true,
            is_hidden_penetrated: false,
          },
        ],
      };

      render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol="ETHUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{ 'out-of-viewport-above-201': highEntrySnap }}
          benchmarkTraderId="out-of-viewport-above-201"
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      // Before fit: directional out-of-viewport indicator must appear at top edge with one-click fit button
      enableChartOverlays({ trader: true });
      await waitFor(() => {
        expect(
          screen.getByText(/↑\s*鎏渊\s+均价\s*4,600\.00\s*\/\s*强平\s*4,685\.\d+（当前视口外）/),
        ).toBeInTheDocument();
      });
      const fitButton = screen.getByRole('button', { name: '缩放适配带单价' });
      const fitCheckbox = screen.getByLabelText('缩放适配带单价') as HTMLInputElement;
      expect(fitCheckbox.checked).toBe(false);
      expect(
        recorder.textCalls.some((c) => c.text.includes('[鎏渊]') && c.text.includes('均价')),
      ).toBe(false);

      // Click one-click fit button -> lines render on canvas and out-of-viewport badge clears
      fireEvent.click(fitButton);

      await waitFor(() => {
        expect(fitCheckbox.checked).toBe(true);
        expect(
          recorder.textCalls.some(
            (c) => c.text.includes('[鎏渊]') && c.text.includes('均价 4,600.00'),
          ),
        ).toBe(true);
      });
      expect(
        recorder.textCalls.some(
          (c) => c.text.includes('[鎏渊]') && c.text.includes('强平估算'),
        ),
      ).toBe(true);
      expect(screen.queryByText(/（当前视口外）/)).not.toBeInTheDocument();
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('shows bottom directional indicator (↓) when trader entry/liq sit below viewport and hides it when trader overlay is turned off (#201)', async () => {
    const recorder = createRecordingCanvas2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (recorder.ctx as unknown as CanvasRenderingContext2D) : null,
      );

    try {
      const bridge = defaultBridge;
      const [settings, initialTicks, derivatives, baseSnap] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('ETHUSDT', '15m'),
        bridge.getTraderSnapshot('5108371059752839168', '30D'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
      const lowEntrySnap = {
        ...baseSnap,
        portfolio_id: 'out-of-viewport-below-201',
        nickname: '鎏渊',
        margin_balance_usdt: 3600,
        leverage_summary: {
          ...baseSnap.leverage_summary,
          effective_leverage: 10,
        },
        positions: [
          {
            symbol: 'ETHUSDT',
            side: 'Long' as const,
            qty: 10,
            entry_price: 2500,
            mark_price: 2500,
            unrealized_pnl: 0,
            roe_pct: 0,
            leverage: 10,
            leverage_inferred: true,
            is_hidden_penetrated: false,
          },
        ],
      };

      render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol="ETHUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{ 'out-of-viewport-below-201': lowEntrySnap }}
          benchmarkTraderId="out-of-viewport-below-201"
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      const initialCb = screen.getByLabelText('带单员均价与强平线') as HTMLInputElement;
      expect(initialCb.checked).toBe(false);
      expect((screen.getByLabelText('8档清算磁吸带 (本地估算)') as HTMLInputElement).checked).toBe(false);
      fireEvent.click(initialCb);
      await waitFor(() => {
        expect(
          screen.getByText(/↓\s*鎏渊\s+均价\s*2,500\.00\s*\/\s*强平\s*2,259\.04（当前视口外）/),
        ).toBeInTheDocument();
      });

      const showCheckbox = screen.getByLabelText('带单员均价与强平线') as HTMLInputElement;
      expect(showCheckbox.checked).toBe(true);
      fireEvent.click(showCheckbox);

      await waitFor(() => {
        expect(screen.queryByText(/（当前视口外）/)).not.toBeInTheDocument();
        expect(screen.queryByLabelText('缩放适配带单价')).not.toBeInTheDocument();
      });
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('keeps time-axis and hover pill within mobile 300px and compact 320px chart height even with tall wrapped HUD (#296)', () => {
    const mobileTallHud = computeChartFrame(390, 300, 100);
    expect(mobileTallHud.plotBot + mobileTallHud.volH + 18).toBeLessThanOrEqual(300);
    expect(mobileTallHud.plotH).toBeGreaterThanOrEqual(84);
    expect(mobileTallHud.volH).toBeGreaterThanOrEqual(36);

    const compact720p = computeChartFrame(864, 320, 48);
    expect(compact720p.plotBot + compact720p.volH + 18).toBeLessThanOrEqual(320);
  });

  it('supports free vertical price-axis scaling via priceScaleFactor in computeChartScale', () => {
    const bars = [
      { open_time_ms: 1000, close_time_ms: 1999, open: 100, high: 110, low: 90, close: 105, volume: 10, quote_volume: 1050, is_closed: true },
      { open_time_ms: 2000, close_time_ms: 2999, open: 105, high: 115, low: 95, close: 108, volume: 12, quote_volume: 1296, is_closed: true },
    ];
    const base = computeChartScale({
      width: 760,
      height: 380,
      visibleBars: bars,
      showTraderOverlay: false,
      fitTraderOverlay: false,
      traderOverlayLines: [],
      scaleAnchorPrice: 105,
      showLiqOverlay: false,
      fitAllLiqBands: false,
      liquidationBands: [],
      priceScaleFactor: 1,
    });
    const stretched = computeChartScale({
      width: 760,
      height: 380,
      visibleBars: bars,
      showTraderOverlay: false,
      fitTraderOverlay: false,
      traderOverlayLines: [],
      scaleAnchorPrice: 105,
      showLiqOverlay: false,
      fitAllLiqBands: false,
      liquidationBands: [],
      priceScaleFactor: 2,
    });
    const compressed = computeChartScale({
      width: 760,
      height: 380,
      visibleBars: bars,
      showTraderOverlay: false,
      fitTraderOverlay: false,
      traderOverlayLines: [],
      scaleAnchorPrice: 105,
      showLiqOverlay: false,
      fitAllLiqBands: false,
      liquidationBands: [],
      priceScaleFactor: 0.5,
    });
    const baseSpan = base.maxP - base.minP;
    expect(stretched.maxP - stretched.minP).toBeCloseTo(baseSpan / 2, 4);
    expect(compressed.maxP - compressed.minP).toBeCloseTo(baseSpan * 2, 4);
  });

  it('uses dark #0B0E11 text on bright right-axis live price badge in Light mode for WCAG AA >= 4.5:1 (#436)', async () => {
    const recorder = createRecordingCanvas2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (recorder.ctx as unknown as CanvasRenderingContext2D) : null,
      );

    try {
      const bridge = defaultBridge;
      const [settings, initialTicks, derivatives] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('BTCUSDT', '5m'),
      ]);
      const lightSettings = { ...settings, theme: 'Light' as const };
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));

      render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={lightSettings}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{}}
          benchmarkTraderId={null}
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      await waitFor(() => {
        const badgeBg = recorder.fillRectCalls.find(
          (r) => (r.fillStyle === '#0ECB81' || r.fillStyle === '#F6465D') && r.x >= 688 && r.h === 18,
        );
        expect(badgeBg).toBeDefined();
      });

      const badgeText = recorder.textCalls.find(
        (t) => t.x >= 690 && t.text === '96,420.5',
      );
      expect(badgeText).toBeDefined();
      expect(badgeText?.fillStyle).toBe('#0B0E11');
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('reserves computeChartScale clearance for out-of-viewport badges, gives 回到最新 explicit border & non-overlapping stack, and resets priceScaleFactor (#436)', async () => {
    const recorder = createRecordingCanvas2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (recorder.ctx as unknown as CanvasRenderingContext2D) : null,
      );

    try {
      const bridge = defaultBridge;
      const [settings, initialTicks, derivatives, baseSnap] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('ETHUSDT', '5m'),
        bridge.getTraderSnapshot('5108371059752839168', '30D'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
      const lowEntrySnap = {
        ...baseSnap,
        portfolio_id: 'out-below-436',
        nickname: '鎏渊',
        margin_balance_usdt: 10000,
        leverage_summary: {
          ...baseSnap.leverage_summary,
          effective_leverage: 10,
        },
        positions: [
          {
            symbol: 'ETHUSDT',
            side: 'Long' as const,
            qty: 10,
            entry_price: 2500,
            mark_price: 3628.5,
            unrealized_pnl: 11285,
            roe_pct: 313,
            leverage: 10,
            leverage_inferred: true,
            is_hidden_penetrated: false,
          },
        ],
      };

      const { container } = render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol="ETHUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{ 'out-below-436': lowEntrySnap }}
          benchmarkTraderId="out-below-436"
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      // Enable trader overlay -> below out-of-viewport badge appears
      enableChartOverlays({ trader: true });
      const fitBtn = await screen.findByRole('button', { name: '缩放适配带单价' });

      // Trigger Y-axis zoom (Shift + wheel) -> 回到最新 button appears AND must not share exact overlapping bottom with below badge
      const chartBox = container.querySelector('.chart-body canvas')!.parentElement!;
      fireEvent(
        chartBox,
        new WheelEvent('wheel', { deltaY: -100, shiftKey: true, cancelable: true }),
      );

      const resetBtn = await screen.findByText('回到最新');
      expect(resetBtn.style.border).toMatch(/1px solid/i);
      // Must be stacked in distinct non-overlapping layout (not sibling overlapping position:absolute at same bottom)
      expect(resetBtn.style.position).not.toBe('absolute');
      expect(fitBtn).toBeInTheDocument();

      // Clicking 回到最新 must also reset priceScaleFactor so 回到最新 disappears
      fireEvent.click(resetBtn);
      await waitFor(() => {
        expect(screen.queryByText('回到最新')).not.toBeInTheDocument();
      });

      // computeChartScale reserves vertical clearance when out-of-viewport trader lines exist
      const bars = [
        { open_time_ms: 1000, close_time_ms: 1999, open: 3500, high: 3650, low: 3480, close: 3600, volume: 10, quote_volume: 36000, is_closed: true },
      ];
      const baseScale = computeChartScale({
        width: 760,
        height: 380,
        visibleBars: bars,
        showTraderOverlay: false,
        fitTraderOverlay: false,
        traderOverlayLines: [],
        scaleAnchorPrice: 3600,
        showLiqOverlay: false,
        fitAllLiqBands: false,
        liquidationBands: [],
      });
      const outBothScale = computeChartScale({
        width: 760,
        height: 380,
        visibleBars: bars,
        showTraderOverlay: true,
        fitTraderOverlay: false,
        traderOverlayLines: [
          {
            portfolioId: 'p1',
            nickname: 'A',
            isBenchmark: true,
            isTemporaryBenchmark: false,
            pos: { ...lowEntrySnap.positions[0], entry_price: 4900 },
            liqPrice: 2200,
            effectiveLev: 10,
          },
        ],
        scaleAnchorPrice: 3600,
        showLiqOverlay: false,
        fitAllLiqBands: false,
        liquidationBands: [],
      });
      expect(outBothScale.topPad).toBeGreaterThan(baseScale.topPad);
      expect(outBothScale.plotBot).toBeLessThan(baseScale.plotBot);
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('includes high/low extreme labels in obstacles, renders liq bands behind candles, and clears back to prevCx on tail MA update (#436)', async () => {
    const perCanvasContexts = new WeakMap<HTMLCanvasElement, ReturnType<typeof createRecordingCanvas2dContext>>();
    const allRecorders: Array<{ canvas: HTMLCanvasElement; rec: ReturnType<typeof createRecordingCanvas2dContext> }> = [];
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(function (this: HTMLCanvasElement, contextId: string) {
        if (contextId !== '2d') return null;
        let rec = perCanvasContexts.get(this);
        if (!rec) {
          rec = createRecordingCanvas2dContext();
          perCanvasContexts.set(this, rec);
          allRecorders.push({ canvas: this, rec });
        }
        return rec.ctx as unknown as CanvasRenderingContext2D;
      });

    try {
      let tradeCb: ((tr: { symbol: string; id: number; price: number; qty: number; timestamp_ms: number; is_buyer_maker: boolean }) => void) | null = null;
      const baseSnap = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m');
      // Place a trader entry line right at the visible high price so the pill would collide with `← high` unless extreme label is in obstacles
      const visibleHigh = Math.max(...baseSnap.klines.slice(-80).map((b) => b.high));
      const bridge = {
        ...defaultBridge,
        getFuturesMarketSnapshot: vi.fn().mockResolvedValue(baseSnap),
        onFuturesTradeTick: vi.fn().mockImplementation((cb) => {
          tradeCb = cb;
          return Promise.resolve(() => {});
        }),
      };
      const [settings, initialTicks, derivatives, baseTraderSnap] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('BTCUSDT', '5m'),
        bridge.getTraderSnapshot('5108371059752839168', '30D'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));

      const snap = {
        ...baseTraderSnap,
        portfolio_id: 'p-ext',
        nickname: '极值测试',
        margin_balance_usdt: 50_000,
        leverage_summary: {
          ...baseTraderSnap.leverage_summary,
          effective_leverage: 10,
        },
        positions: [
          {
            symbol: 'BTCUSDT',
            side: 'Long' as const,
            qty: 1,
            entry_price: visibleHigh,
            mark_price: visibleHigh,
            unrealized_pnl: 0,
            roe_pct: 0,
            leverage: 10,
            leverage_inferred: false,
            is_hidden_penetrated: false,
          },
        ],
      };

      const { container } = render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{ 'p-ext': snap }}
          benchmarkTraderId="p-ext"
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      enableChartOverlays({ trader: true, liq: true });
      await waitFor(() => {
        const hasTraderText = allRecorders.some((entry) =>
          entry.rec.textCalls.some((t) => t.text.includes('[极值测试]')),
        );
        expect(hasTraderText).toBe(true);
      });

      // 1) Extreme label and trader pill must not overlap
      const baseEntry = allRecorders.find((entry) =>
        entry.rec.textCalls.some((t) => t.text.includes('[极值测试]')),
      )!;
      const extremeLabels = baseEntry.rec.textCalls.filter(
        (t) => t.text.startsWith('← ') || t.text.endsWith(' →'),
      );
      const traderPillText = baseEntry.rec.textCalls.find((t) => t.text.includes('[极值测试]'))!;
      const traderPillBox = baseEntry.rec.roundRectCalls.find(
        (r) =>
          traderPillText.x >= r.x &&
          traderPillText.x <= r.x + r.w &&
          traderPillText.y >= r.y &&
          traderPillText.y <= r.y + r.h + 4,
      )!;
      expect(extremeLabels.length).toBeGreaterThanOrEqual(2);
      expect(traderPillBox).toBeDefined();
      for (const lbl of extremeLabels) {
        const lblW = lbl.text.length * 6;
        const overlapsX = traderPillBox.x < lbl.x + lblW && traderPillBox.x + traderPillBox.w > lbl.x;
        const overlapsY = traderPillBox.y < lbl.y + 3 && traderPillBox.y + traderPillBox.h > lbl.y - 10;
        expect(overlapsX && overlapsY).toBe(false);
      }

      // 2) Liquidation band fill rectangles must live on an underlay canvas (zIndex 0) behind candlestick canvas (zIndex 1)
      const canvases = Array.from(container.querySelectorAll('.chart-body canvas')) as HTMLCanvasElement[];
      expect(canvases.length).toBeGreaterThanOrEqual(3);
      const underlayCanvas = canvases.find((c) => c.style.zIndex === '0')!;
      const overlayCanvas = canvases.find((c) => c.style.zIndex === '2')!;
      const underlayRec = perCanvasContexts.get(underlayCanvas)!;
      const overlayRec = perCanvasContexts.get(overlayCanvas)!;
      expect(
        underlayRec.fillRectCalls.some((r) => r.w > 500 && r.h < 200 && r.fillStyle.startsWith('rgba(')),
      ).toBe(true);
      expect(
        overlayRec.fillRectCalls.some((r) => r.w > 500 && r.fillStyle.startsWith('rgba(')),
      ).toBe(false);

      // 3) Live trade tick triggers incremental patch clearing back past prevCx (so MA segment [prevCx, cx] is never split by clip)
      const lastBar = baseSnap.klines[baseSnap.klines.length - 1];
      fireEvent.mouseMove(canvases[0], { clientX: 100, clientY: 100 });
      // Wait for fonts + pending tailEnvelope / fontReadySeq / chartScale full-redraw rAFs to settle before sampling baseline (#514)
      await act(async () => {
        if (typeof document !== 'undefined' && document.fonts?.ready) {
          await Promise.race([
            document.fonts.ready.catch(() => {}),
            new Promise((r) => setTimeout(r, 150)),
          ]);
        }
        await new Promise<void>((resolve, reject) => {
          let prevFills = baseEntry.rec.fillRectCalls.length;
          let prevClears = baseEntry.rec.clearRectCalls.length;
          let stableRounds = 0;
          let attempts = 0;
          const pollIdle = () => {
            attempts += 1;
            const curFills = baseEntry.rec.fillRectCalls.length;
            const curClears = baseEntry.rec.clearRectCalls.length;
            if (curFills === prevFills && curClears === prevClears) {
              stableRounds += 1;
            } else {
              prevFills = curFills;
              prevClears = curClears;
              stableRounds = 0;
            }
            if (stableRounds >= 3) {
              resolve();
              return;
            }
            if (attempts >= 25) {
              reject(new Error('Base canvas did not settle before sampling incremental baseline'));
              return;
            }
            window.requestAnimationFrame(() => {
              setTimeout(pollIdle, 20);
            });
          };
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
              setTimeout(pollIdle, 20);
            });
          });
        });
      });

      expect(typeof tradeCb).toBe('function');
      const clearBefore = baseEntry.rec.clearRectCalls.length;
      const baseFillCountBefore = baseEntry.rec.fillRectCalls.length;
      await act(async () => {
        tradeCb!({
          symbol: 'BTCUSDT',
          id: 999999,
          price: lastBar.close + 25,
          qty: 2.5,
          timestamp_ms: lastBar.open_time_ms + 1000,
          is_buyer_maker: false,
        });
      });
      // Wait for coalescing timer + incremental patch rAF (especially on slower CI runners), then confirm only 2 candle rects were drawn
      await waitFor(() => {
        const addedClears = baseEntry.rec.clearRectCalls.slice(clearBefore);
        expect(addedClears.some((c) => c.w >= 10)).toBe(true);
      });
      await act(async () => {
        await new Promise((r) => window.requestAnimationFrame(() => setTimeout(r, 20)));
      });
      // Base canvas did incremental patch (drew 2 bars [prevIdx, idx]) and cleared a region spanning both slots
      const addedCandleRects = baseEntry.rec.fillRectCalls
        .slice(baseFillCountBefore)
        .filter((r) => (r.fillStyle === '#0ECB81' || r.fillStyle === '#F6465D') && r.w >= 2 && r.w <= 14);
      expect(addedCandleRects.length).toBe(2);
      const addedClears = baseEntry.rec.clearRectCalls.slice(clearBefore);
      expect(addedClears.some((c) => c.w >= 10)).toBe(true);
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('fixes OHLC z-index & narrow candlePlotW cap, tabular-nums on 3 canvases, light crosshair/MA99 contrast, and wrapped above/reset clearance (#560)', { timeout: 15000 }, async () => {
    const perCanvasContexts = new WeakMap<HTMLCanvasElement, ReturnType<typeof createRecordingCanvas2dContext>>();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(function (this: HTMLCanvasElement, contextId: string) {
        if (contextId !== '2d') return null;
        let rec = perCanvasContexts.get(this);
        if (!rec) {
          rec = createRecordingCanvas2dContext();
          perCanvasContexts.set(this, rec);
        }
        return rec.ctx as unknown as CanvasRenderingContext2D;
      });
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.tagName === 'CANVAS') {
          return {
            left: 0,
            top: 0,
            right: 390,
            bottom: 390,
            width: 390,
            height: 390,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return {
          left: 0,
          top: 0,
          right: 390,
          bottom: 40,
          width: 390,
          height: 40,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      });

    try {
      const baseMarket = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '5m');
      const extraPrefixBars = Array.from({ length: 60 }, (_, idx) => {
        const first = baseMarket.klines[0];
        const step = 300_000;
        const t = first.open_time_ms - (60 - idx) * step;
        return {
          ...first,
          open_time_ms: t,
          close_time_ms: t + step - 1,
          open: first.open + (idx % 5) * 10,
          high: first.high + 30,
          low: first.low - 30,
          close: first.close + (idx % 3) * 10,
        };
      });
      const bridge = {
        ...defaultBridge,
        getFuturesMarketSnapshot: vi.fn().mockResolvedValue({
          ...baseMarket,
          klines: [...extraPrefixBars, ...baseMarket.klines],
        }),
      };
      const [baseSettings, initialTicks, derivatives] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('BTCUSDT', '5m'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));

      const { container } = render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={{ ...baseSettings, theme: 'Light' }}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{}}
          benchmarkTraderId={null}
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      const canvases = Array.from(container.querySelectorAll('.chart-body canvas')) as HTMLCanvasElement[];
      expect(canvases).toHaveLength(3);
      for (const cvs of canvases) {
        expect(cvs.style.fontVariantNumeric).toBe('tabular-nums');
      }

      const ohlcEl = await waitFor(() => {
        const el = container.querySelector('.ohlc-overlay') as HTMLElement | null;
        expect(el).toBeTruthy();
        return el!;
      });

      // Narrow 390px chart: plotW = 318, candlePlotW = 242 -> maxWidth must stay <= candlePlotW - 12 (230)
      const expectedCandlePlotW = 242;
      await waitFor(() => {
        const maxW = parseFloat(ohlcEl.style.maxWidth);
        expect(Number.isFinite(maxW)).toBe(true);
        expect(maxW).toBeLessThanOrEqual(expectedCandlePlotW - 12);
      });

      // Trigger crosshair cursor on latest bar via keyboard so MA(99) HUD is populated and crosshair draws
      const baseCanvas = canvases.find((c) => c.style.zIndex === '1')!;
      const overlayCanvas = canvases.find((c) => c.style.zIndex === '2')!;
      const chartContainer = screen.getByRole('application', { name: /K 线图/ });
      chartContainer.focus();
      fireEvent.keyDown(chartContainer, { key: 'ArrowLeft' });

      const ma99El = await screen.findByText(/^MA\(99\)/);
      expect(ma99El).toHaveStyle({ color: '#6244E8' });

      await waitFor(
        () => {
          const baseRec = perCanvasContexts.get(baseCanvas);
          const overlayRec = perCanvasContexts.get(overlayCanvas);
          expect(baseRec).toBeDefined();
          expect(overlayRec).toBeDefined();
          expect(baseRec!.getLatestFrameStrokeStyles()).toContain('#6244E8');
          expect(overlayRec!.getLatestFrameStrokeStyles()).toContain('rgba(71, 77, 87, 0.72)');
          expect(overlayRec!.getLatestFrameStrokeStyles()).not.toContain('rgba(146,154,165,0.6)');
        },
        { timeout: 3000 },
      );

      // computeChartScale reserves wrapped aboveBadgeHeight and showResetBtn/belowBadgeHeight clearance
      const bars = Array.from({ length: 20 }, (_, i) => ({
        open_time_ms: 1000 + i * 60_000,
        close_time_ms: 1999 + i * 60_000,
        open: 3500 + i,
        high: 3650 + i,
        low: 3480 + i,
        close: 3600 + i,
        volume: 10,
        quote_volume: 36000,
        is_closed: true,
      }));
      const singleLineAboveScale = computeChartScale({
        width: 390,
        height: 390,
        visibleBars: bars,
        showTraderOverlay: true,
        fitTraderOverlay: false,
        traderOverlayLines: [
          {
            portfolioId: 'p1',
            nickname: 'A',
            isBenchmark: true,
            isTemporaryBenchmark: false,
            pos: {
              symbol: 'BTCUSDT',
              side: 'Long',
              qty: 1,
              entry_price: 4900,
              mark_price: 3600,
              unrealized_pnl: 0,
              roe_pct: 0,
              leverage: 10,
              leverage_inferred: false,
              is_hidden_penetrated: false,
            },
            liqPrice: null,
            effectiveLev: 10,
          },
        ],
        scaleAnchorPrice: 3600,
        showLiqOverlay: false,
        fitAllLiqBands: false,
        liquidationBands: [],
      });
      const wrappedAboveScale = computeChartScale({
        width: 390,
        height: 390,
        visibleBars: bars,
        showTraderOverlay: true,
        fitTraderOverlay: false,
        traderOverlayLines: [
          {
            portfolioId: 'p1',
            nickname: 'A',
            isBenchmark: true,
            isTemporaryBenchmark: false,
            pos: {
              symbol: 'BTCUSDT',
              side: 'Long',
              qty: 1,
              entry_price: 4900,
              mark_price: 3600,
              unrealized_pnl: 0,
              roe_pct: 0,
              leverage: 10,
              leverage_inferred: false,
              is_hidden_penetrated: false,
            },
            liqPrice: null,
            effectiveLev: 10,
          },
        ],
        scaleAnchorPrice: 3600,
        showLiqOverlay: false,
        fitAllLiqBands: false,
        liquidationBands: [],
        aboveBadgeHeight: 58,
      });
      expect(wrappedAboveScale.topPad).toBeGreaterThanOrEqual(singleLineAboveScale.topPad + 20);

      const defaultScale = computeChartScale({
        width: 760,
        height: 380,
        visibleBars: bars,
        showTraderOverlay: false,
        fitTraderOverlay: false,
        traderOverlayLines: [],
        scaleAnchorPrice: 3600,
        showLiqOverlay: false,
        fitAllLiqBands: false,
        liquidationBands: [],
      });
      const resetVisibleScale = computeChartScale({
        width: 760,
        height: 380,
        visibleBars: bars,
        showTraderOverlay: false,
        fitTraderOverlay: false,
        traderOverlayLines: [],
        scaleAnchorPrice: 3600,
        showLiqOverlay: false,
        fitAllLiqBands: false,
        liquidationBands: [],
        showResetBtn: true,
        belowBadgeHeight: 28,
      });
      expect(resetVisibleScale.bottomBadgePad).toBeGreaterThanOrEqual(28);
      expect(resetVisibleScale.plotBot).toBeLessThan(defaultScale.plotBot);
    } finally {
      rectSpy.mockRestore();
      getContextSpy.mockRestore();
    }
  });

  it('uses high-contrast #9B87FF for MA(99) and clear crosshair stroke in Dark theme (#560)', { timeout: 15000 }, async () => {
    const perCanvasContexts = new WeakMap<HTMLCanvasElement, ReturnType<typeof createRecordingCanvas2dContext>>();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(function (this: HTMLCanvasElement, contextId: string) {
        if (contextId !== '2d') return null;
        let rec = perCanvasContexts.get(this);
        if (!rec) {
          rec = createRecordingCanvas2dContext();
          perCanvasContexts.set(this, rec);
        }
        return rec.ctx as unknown as CanvasRenderingContext2D;
      });

    try {
      const baseMarket = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '5m');
      const extraPrefixBars = Array.from({ length: 60 }, (_, idx) => {
        const first = baseMarket.klines[0];
        const step = 300_000;
        const t = first.open_time_ms - (60 - idx) * step;
        return {
          ...first,
          open_time_ms: t,
          close_time_ms: t + step - 1,
        };
      });
      let tradeCb: ((tr: { symbol: string; id: number; price: number; qty: number; timestamp_ms: number; is_buyer_maker: boolean }) => void) | null = null;
      const bridge = {
        ...defaultBridge,
        getFuturesMarketSnapshot: vi.fn().mockResolvedValue({
          ...baseMarket,
          klines: [...extraPrefixBars, ...baseMarket.klines],
        }),
        onFuturesTradeTick: vi.fn().mockImplementation((cb) => {
          tradeCb = cb;
          return Promise.resolve(() => {});
        }),
      };
      const [baseSettings, initialTicks, derivatives] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('BTCUSDT', '5m'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));

      const { container } = render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={{ ...baseSettings, theme: 'Dark' }}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{}}
          benchmarkTraderId={null}
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      const ma99El = await screen.findByText(/^MA\(99\)/);
      expect(ma99El).toHaveStyle({ color: '#9B87FF' });

      const canvases = Array.from(container.querySelectorAll('.chart-body canvas')) as HTMLCanvasElement[];
      const baseCanvas = canvases.find((c) => c.style.zIndex === '1')!;
      const overlayCanvas = canvases.find((c) => c.style.zIndex === '2')!;
      const chartContainer = screen.getByRole('application', { name: /K 线图/ });
      chartContainer.focus();
      fireEvent.keyDown(chartContainer, { key: 'ArrowLeft' });

      await waitFor(() => {
        const baseRec = perCanvasContexts.get(baseCanvas);
        const overlayRec = perCanvasContexts.get(overlayCanvas);
        expect(baseRec).toBeDefined();
        expect(overlayRec).toBeDefined();
        expect(baseRec!.getLatestFrameStrokeStyles()).toContain('#9B87FF');
        expect(overlayRec!.getLatestFrameStrokeStyles()).toContain('rgba(146, 154, 165, 0.72)');
      });

      // Live tail trade tick incremental patch also strokes #9B87FF for MA(99)
      const baseRec = perCanvasContexts.get(baseCanvas)!;
      const strokeLenBefore = baseRec.allStrokeStyles.length;
      const lastBar = baseMarket.klines[baseMarket.klines.length - 1];
      expect(typeof tradeCb).toBe('function');
      await act(async () => {
        tradeCb!({
          symbol: 'BTCUSDT',
          id: 999888,
          price: lastBar.close + 15,
          qty: 1.5,
          timestamp_ms: lastBar.open_time_ms + 1000,
          is_buyer_maker: false,
        });
      });
      await waitFor(() => {
        const addedStrokes = baseRec.allStrokeStyles.slice(strokeLenBefore);
        expect(addedStrokes).toContain('#9B87FF');
        expect(addedStrokes).not.toContain('#7358FF');
      });
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('(#554) avoids falling back to panel leverage for high-risk infinite effective_leverage accounts', async () => {
    const recorder = createRecordingCanvas2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (recorder.ctx as unknown as CanvasRenderingContext2D) : null,
      );

    try {
      const bridge = defaultBridge;
      const [settings, initialTicks, derivatives, baseSnap] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('BTCUSDT', '5m'),
        bridge.getTraderSnapshot('5108371059752839168', '30D'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
      const infiniteLevSnap = {
        ...baseSnap,
        portfolio_id: 'high-risk-inf-554',
        nickname: '高危账号',
        margin_balance_usdt: 0,
        leverage_summary: {
          ...baseSnap.leverage_summary,
          dynamic_equity_usdt: 0,
          nominal_leverage: null,
          effective_leverage: null,
        },
        positions: [
          {
            symbol: 'BTCUSDT',
            side: 'Long' as const,
            qty: 1,
            entry_price: 96000,
            mark_price: 96420,
            unrealized_pnl: 420,
            roe_pct: 4.3,
            leverage: 10,
            leverage_inferred: false,
            is_hidden_penetrated: false,
          },
        ],
      };

      render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{ 'high-risk-inf-554': infiniteLevSnap }}
          benchmarkTraderId="high-risk-inf-554"
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      enableChartOverlays({ trader: true });
      await waitFor(() => {
        expect(screen.getByText(/高危 \(∞\) 近强平/)).toBeInTheDocument();
      });
      expect(screen.queryByText(/强平估算/)).not.toBeInTheDocument();
      expect(
        recorder.textCalls.some((c) => c.text.includes('[高危账号]') && c.text.includes('强平估算')),
      ).toBe(false);
    } finally {
      getContextSpy.mockRestore();
    }
  });
});
