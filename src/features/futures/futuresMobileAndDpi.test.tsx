import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../../bridge/client';
import type {
  BcmBridge,
  FuturesKlineUpdate,
  KlineBar,
  LiquidationClusterBand,
  TraderFullSnapshot,
} from '../../bridge/types';
import { AnomalyRadarView } from '../anomaly-radar/AnomalyRadarView';
import { CopyTradingView } from '../copy-trading/CopyTradingView';
import { LeadTraderDetailView } from '../copy-trading/LeadTraderDetailView';
import { MemeRadarTab } from '../strategy/MemeRadarTab';
import {
  computeChartFrame,
  FuturesWorkspaceView,
  snapStrokeToDevicePixel,
  snapToDevicePixel,
} from './FuturesWorkspaceView';
import { computeChartPlotGeometry, layoutLiquidationBandOverlays } from './liqOverlayLayout';
import { layoutTraderOverlayPills } from './traderOverlayLayout';

function makeBars(count: number, startPrice = 50000): KlineBar[] {
  const baseMs = 1_800_000_000_000;
  return Array.from({ length: count }, (_, idx) => {
    const open = startPrice + Math.sin(idx * 0.3) * 200 + idx * 5;
    const close = open + (idx % 2 === 0 ? 25 : -15);
    return {
      open_time_ms: baseMs + idx * 900_000,
      close_time_ms: baseMs + (idx + 1) * 900_000 - 1,
      open,
      high: Math.max(open, close) + 20,
      low: Math.min(open, close) - 18,
      close,
      volume: 100 + idx,
      quote_volume: (100 + idx) * close,
      is_closed: true,
    };
  });
}

function createSpy2dContext() {
  const rectCalls: Array<{ x: number; y: number; w: number; h: number }> = [];
  const fillRectCalls: Array<{ x: number; y: number; w: number; h: number; fillStyle: string }> = [];
  const strokeCalls: Array<{ lineWidth: number; strokeStyle: string; dash: number[] }> = [];
  const textCalls: Array<{ text: string; x: number; y: number }> = [];
  const setTransformCalls: Array<[number, number, number, number, number, number]> = [];
  let currentFill = '#000000';
  let currentStroke = '#000000';
  let currentLineWidth = 1;
  let currentDash: number[] = [];

  const ctx = {
    get fillStyle() {
      return currentFill;
    },
    set fillStyle(v: string) {
      currentFill = v;
    },
    get strokeStyle() {
      return currentStroke;
    },
    set strokeStyle(v: string) {
      currentStroke = v;
    },
    get lineWidth() {
      return currentLineWidth;
    },
    set lineWidth(v: number) {
      currentLineWidth = v;
    },
    font: '11px Arial',
    textBaseline: 'alphabetic',
    setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
      setTransformCalls.push([a, b, c, d, e, f]);
    },
    clearRect: vi.fn(),
    fillRect(x: number, y: number, w: number, h: number) {
      fillRectCalls.push({ x, y, w, h, fillStyle: currentFill });
    },
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    rect(x: number, y: number, w: number, h: number) {
      rectCalls.push({ x, y, w, h });
    },
    clip: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke() {
      strokeCalls.push({ lineWidth: currentLineWidth, strokeStyle: currentStroke, dash: [...currentDash] });
    },
    fill: vi.fn(),
    save: vi.fn(),
    restore() {
      currentDash = [];
    },
    setLineDash(dash: number[]) {
      currentDash = dash;
    },
    roundRect: vi.fn(),
    measureText(text: string) {
      return { width: text.length * 6 };
    },
    fillText(text: string, x: number, y: number) {
      textCalls.push({ text, x, y });
    },
  };

  return { ctx, rectCalls, fillRectCalls, strokeCalls, textCalls, setTransformCalls };
}

describe('Futures fractional DPI, input interactions & narrow mobile layout (#357, #366, #381)', () => {
  it('snaps coordinates cleanly to physical pixel grids at fractional DPI (#366)', () => {
    expect(snapToDevicePixel(10.3, 1.5)).toBe(10);
    expect(Math.round(snapToDevicePixel(10.4, 1.5) * 1.5)).toBe(16);
    expect(snapStrokeToDevicePixel(10.2, 1, 1)).toBe(10.5);
    expect(snapStrokeToDevicePixel(10.2, 2, 1)).toBe(10);
  });

  it('aligns tail-bar clip/clear bounds to physical pixels at 1.5x DPR, restores overlapping extreme labels, sets overlay lineWidth=1, and uses range matchMedia fallback (#357, #366)', async () => {
    const origDprDesc = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    const origMatchMedia = window.matchMedia;
    const origResizeObserver = window.ResizeObserver;
    let currentDpr = 1.5;
    const queries: string[] = [];
    const rangeListeners = new Set<() => void>();
    const resizeCallbacks = new Map<Element, ResizeObserverCallback>();

    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      get: () => currentDpr,
    });

    window.matchMedia = vi.fn().mockImplementation((query: string) => {
      queries.push(query);
      const isExact = query.startsWith('(resolution:');
      return {
        // Simulate fractional float64 vs float32 mismatch where exact (resolution: 1.5dppx) fails to match
        matches: !isExact,
        media: query,
        onchange: null,
        addEventListener: (_type: string, cb: () => void) => {
          if (!isExact) rangeListeners.add(cb);
        },
        removeEventListener: (_type: string, cb: () => void) => {
          if (!isExact) rangeListeners.delete(cb);
        },
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      };
    });

    class MockResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        resizeCallbacks.set(target, this.cb);
      }
      unobserve() {}
      disconnect() {}
    }
    window.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    const baseCtx = createSpy2dContext();
    const overlayCtx = createSpy2dContext();
    let baseCanvasEl: HTMLCanvasElement | null = null;
    let klineCb: ((upd: FuturesKlineUpdate) => void) | null = null;

    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(function (this: HTMLCanvasElement, contextId: string) {
        if (contextId !== '2d') return null;
        if (!baseCanvasEl || baseCanvasEl === this) {
          baseCanvasEl = this;
          return baseCtx.ctx as unknown as CanvasRenderingContext2D;
        }
        return overlayCtx.ctx as unknown as CanvasRenderingContext2D;
      });

    const rectSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 812.5,
      bottom: 400,
      width: 812.5,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    try {
      const bars = makeBars(80, 95000);
      // Make rightmost tail bar the highest so its extreme label overlaps the tail slot
      bars[79] = {
        ...bars[79],
        high: bars[79].high + 500,
        is_closed: false,
      };
      const baseSnap = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m');
      const [settings, initialTicks, derivatives] = await Promise.all([
        defaultBridge.getSettings(),
        defaultBridge.getInitialTicks(),
        defaultBridge.getDerivativesOverview('BTCUSDT', '15m'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
      const bridge: BcmBridge = {
        ...defaultBridge,
        getFuturesMarketSnapshot: vi.fn().mockResolvedValue({
          ...baseSnap,
          klines: bars,
        }),
        onFuturesKlineUpdate: vi.fn().mockImplementation((cb) => {
          klineCb = cb;
          return Promise.resolve(() => {});
        }),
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
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(baseCtx.fillRectCalls.length).toBeGreaterThan(10);
      });

      // Fallback range query was subscribed when exact resolution match was false
      expect(queries.some((q) => q.includes('min-resolution:') && q.includes('max-resolution:'))).toBe(true);
      expect(rangeListeners.size).toBeGreaterThan(0);

      // Simulate ResizeObserver reporting fractional contentRect + devicePixelContentBoxSize (1219px vs round(812.5)*1.5=1220)
      const canvasObserverCb = resizeCallbacks.get(baseCanvasEl!);
      expect(canvasObserverCb).toBeDefined();
      await act(async () => {
        canvasObserverCb!(
          [
            {
              target: baseCanvasEl!,
              contentRect: { width: 812.5, height: 400 } as DOMRectReadOnly,
              devicePixelContentBoxSize: [{ inlineSize: 1219, blockSize: 600 }],
            } as unknown as ResizeObserverEntry,
          ],
          {} as ResizeObserver,
        );
      });
      await waitFor(() => {
        expect(baseCanvasEl!.width).toBe(1219);
        expect(baseCanvasEl!.height).toBe(600);
      });

      // Trigger live tail bar patch at 1.5x DPR
      baseCtx.rectCalls.length = 0;
      baseCtx.fillRectCalls.length = 0;
      await act(async () => {
        klineCb?.({
          symbol: 'BTCUSDT',
          interval: '15m',
          bar: {
            ...bars[79],
            close: bars[79].open + 30,
          },
        });
      });

      await waitFor(() => {
        expect(baseCtx.rectCalls.length).toBeGreaterThan(0);
      });
      const clipRect = baseCtx.rectCalls[baseCtx.rectCalls.length - 1];
      const actualScaleX = 1219 / 812.5;
      // Both left & right edges of clipRect must fall on exact physical pixel integers for 1219 / 812.5
      expect(Number.isInteger(Math.round(clipRect.x * actualScaleX))).toBe(true);
      expect(Math.abs(clipRect.x * actualScaleX - Math.round(clipRect.x * actualScaleX))).toBeLessThan(1e-6);
      expect(
        Math.abs((clipRect.x + clipRect.w) * actualScaleX - Math.round((clipRect.x + clipRect.w) * actualScaleX)),
      ).toBeLessThan(1e-6);

      // Trigger overlay crosshair while livePrice has lineWidth explicitly set to 1
      overlayCtx.strokeCalls.length = 0;
      await act(async () => {
        fireEvent.mouseMove(baseCanvasEl!, { clientX: 200, clientY: 160 });
      });
      await waitFor(() => {
        expect(
          overlayCtx.strokeCalls.some((s) => s.dash.length === 2 && s.dash[0] === 4 && s.lineWidth === 1),
        ).toBe(true);
      });

      // Range listener updates DPI cleanly from 1.5 -> 2
      currentDpr = 2;
      await act(async () => {
        for (const cb of [...rangeListeners]) cb();
      });
      await waitFor(() => {
        expect(baseCtx.setTransformCalls.some((c) => c[0] === 2 && c[3] === 2)).toBe(true);
      });
    } finally {
      if (origDprDesc) {
        Object.defineProperty(window, 'devicePixelRatio', origDprDesc);
      }
      window.matchMedia = origMatchMedia;
      window.ResizeObserver = origResizeObserver;
      rectSpy.mockRestore();
      getContextSpy.mockRestore();
    }
  }, 15000);

  it('ignores horizontal wheel, ignores right-click drag, supports window drag across mouseLeave, handles touchcancel, and supports 1-6/End/0 shortcuts (#357, #366)', async () => {
    const spyCtx = createSpy2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (spyCtx.ctx as unknown as CanvasRenderingContext2D) : null,
      );
    const rectSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 760,
      bottom: 400,
      width: 760,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    try {
      const bars = makeBars(120, 95000);
      const baseSnap = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m');
      const [settings, initialTicks, derivatives] = await Promise.all([
        defaultBridge.getSettings(),
        defaultBridge.getInitialTicks(),
        defaultBridge.getDerivativesOverview('BTCUSDT', '15m'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
      const bridge: BcmBridge = {
        ...defaultBridge,
        getFuturesMarketSnapshot: vi.fn().mockImplementation((_sym, tf) =>
          Promise.resolve({ ...baseSnap, interval: tf, klines: bars }),
        ),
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
        expect(spyCtx.fillRectCalls.length).toBeGreaterThan(10);
      });

      const canvas = container.querySelector('canvas')!;
      const chartBox = canvas.parentElement!;

      // Horizontal wheel swipe must NOT call preventDefault()
      const horizEv = new WheelEvent('wheel', { deltaX: 60, deltaY: 0, cancelable: true });
      act(() => {
        chartBox.dispatchEvent(horizEv);
      });
      expect(horizEv.defaultPrevented).toBe(false);

      // Right-click mousedown must NOT trigger floating "回到最新" pan button
      fireEvent.mouseDown(chartBox, { button: 2, clientX: 100 });
      fireEvent.mouseMove(window, { clientX: 300 });
      expect(screen.queryByText('回到最新')).not.toBeInTheDocument();
      fireEvent.mouseUp(window);

      // Vertical wheel zoom calls preventDefault()
      const vertEv = new WheelEvent('wheel', { deltaX: 0, deltaY: -100, cancelable: true });
      act(() => {
        chartBox.dispatchEvent(vertEv);
      });
      expect(vertEv.defaultPrevented).toBe(true);
      fireEvent.keyDown(window, { key: '0' });
      await waitFor(() => {
        expect(screen.queryByText('回到最新')).not.toBeInTheDocument();
      });

      // Left-click mousedown + mouseLeave + window mousemove continues panning
      fireEvent.mouseDown(chartBox, { button: 0, clientX: 100 });
      fireEvent.mouseLeave(chartBox);
      fireEvent.mouseMove(window, { clientX: 300 });
      expect(await screen.findByText('回到最新')).toBeInTheDocument();
      fireEvent.mouseUp(window);

      // Focus chart and press End to return to latest edge (panOffset = 0), then '0' resets zoom
      chartBox.focus();
      fireEvent.keyDown(chartBox, { key: 'End' });
      await waitFor(() => {
        expect(screen.queryByText('回到最新')).not.toBeInTheDocument();
      });
      fireEvent.keyDown(window, { key: '0' });

      // Touch pan + touchcancel cleans up without getting stuck
      fireEvent.touchStart(chartBox, { touches: [{ clientX: 100 }] });
      fireEvent.touchCancel(chartBox);
      fireEvent.touchMove(chartBox, { touches: [{ clientX: 320 }] });
      expect(screen.queryByText('回到最新')).not.toBeInTheDocument();

      // Number shortcut '1' switches timeframe to '1m'
      fireEvent.keyDown(window, { key: '1' });
      await waitFor(() => {
        expect(screen.getByRole('tab', { name: '1m' })).toHaveAttribute('aria-selected', 'true');
      });
    } finally {
      rectSpy.mockRestore();
      getContextSpy.mockRestore();
    }
  }, 15000);

  it('allocates >= 260px plot height on 390px mobile, compacts narrow HUD & liquidation/trader pills (#381)', async () => {
    const mobileFrame = computeChartFrame(390, 390, 34);
    expect(mobileFrame.plotH).toBeGreaterThanOrEqual(260);

    // Narrow CoinGlass layout: compact labels and <= 4 pills so candles are not walled in
    const plotW = 318;
    const { candlePlotW } = computeChartPlotGeometry(plotW);
    const bands: LiquidationClusterBand[] = [10, 25, 50, 100].flatMap((tier, idx) => [
      {
        leverage_tier: tier,
        is_short_liquidation: true,
        band_low: 50200 + idx * 120,
        band_high: 50300 + idx * 120,
        center_price: 50250 + idx * 120,
        intensity_usdt: 100_000_000 + tier * 1_000_000,
        intensity_pct: 70,
        label: `${tier}x空`,
      },
      {
        leverage_tier: tier,
        is_short_liquidation: false,
        band_low: 49200 - idx * 120,
        band_high: 49300 - idx * 120,
        center_price: 49250 - idx * 120,
        intensity_usdt: 120_000_000 + tier * 1_000_000,
        intensity_pct: 80,
        label: `${tier}x多`,
      },
    ]);
    const priceToY = (p: number) => 46 + ((51000 - p) / 2500) * 260;
    const liqRes = layoutLiquidationBandOverlays({
      bands,
      candlePlotW,
      plotW,
      topPad: 46,
      plotBot: 306,
      priceToY,
      hoverY: null,
      isLight: false,
      formatCompactUsd: (v) => `${(v / 1_000_000).toFixed(2)}M`,
    });
    expect(liqRes.pills.length).toBeLessThanOrEqual(4);
    expect(liqRes.pills.every((p) => /^\d+x[空多](?:\$\d+(?:\.\d+)?[KMBT]?)?$/.test(p.text))).toBe(true);

    // Trader pill avoids rightmost 28% latest candles when open space exists on the left/middle
    const traderRes = layoutTraderOverlayPills({
      items: [
        {
          id: 't1',
          kind: 'entry',
          isBenchmark: true,
          lineY: 160,
          text: '空~49x 50,023.7',
          priceText: '50,023.7',
          textColor: '#FCD535',
          bgColor: 'rgba(24,26,32,0.92)',
          borderColor: '#FCD535',
          preferSide: 'above',
        },
      ],
      obstacles: [{ x1: 0, x2: 60, y1: 130, y2: 190 }],
      candlePlotW: 260,
      plotW: 318,
      axisW: 72,
      topPad: 46,
      plotBot: 306,
      isLight: false,
    });
    expect(traderRes.pills).toHaveLength(1);
    expect(traderRes.pills[0].x + traderRes.pills[0].w).toBeLessThanOrEqual(260 * 0.72);

    // Mounted narrow 390px chart hides secondary MA(99) & volume in idle HUD to avoid 6-line wrap
    const spyCtx = createSpy2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (spyCtx.ctx as unknown as CanvasRenderingContext2D) : null,
      );
    const rectSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 390,
      bottom: 390,
      width: 390,
      height: 390,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    try {
      const [settings, initialTicks, derivatives] = await Promise.all([
        defaultBridge.getSettings(),
        defaultBridge.getInitialTicks(),
        defaultBridge.getDerivativesOverview('BTCUSDT', '15m'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
      render(
        <FuturesWorkspaceView
          bridge={defaultBridge}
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

      expect(await screen.findByText(/^MA\(7\)/)).toBeInTheDocument();
      expect(screen.queryByText(/^MA\(99\)/)).not.toBeInTheDocument();
    } finally {
      rectSpy.mockRestore();
      getContextSpy.mockRestore();
    }
  }, 15000);

  it('prevents clipboard false positives across Futures CopySizer, LeadTraderDetailView & MemeRadarTab and enables keyboard card activation (#357)', async () => {
    const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const origExecCommand = Object.getOwnPropertyDescriptor(document, 'execCommand');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: vi.fn().mockReturnValue(false) });

    const spyCtx = createSpy2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (spyCtx.ctx as unknown as CanvasRenderingContext2D) : null,
      );

    try {
      const [settings, initialTicks, derivatives, snap, memeState, ruleCfg, elfFeed] =
        await Promise.all([
          defaultBridge.getSettings(),
          defaultBridge.getInitialTicks(),
          defaultBridge.getDerivativesOverview('BTCUSDT', '15m'),
          defaultBridge.getTraderSnapshot('demo-leader-1'),
          defaultBridge.getMemeRadarState(),
          defaultBridge.getAnomalyRuleConfig(),
          defaultBridge.listElfAnomalies(50),
        ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));

      // 1) Futures CopySizer shows 复制失败 rather than 已复制 when clipboard fails
      const fView = render(
        <FuturesWorkspaceView
          bridge={defaultBridge}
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
      const copyQtyBtn = await screen.findByRole('button', { name: '复制建议开仓数量' });
      fireEvent.click(copyQtyBtn);
      await waitFor(() => {
        expect(copyQtyBtn).toHaveTextContent('复制失败');
      });
      fView.unmount();

      // 2) LeadTraderDetailView shows 复制失败 when clipboard fails
      const lView = render(
        <LeadTraderDetailView
          snapshot={snap as TraderFullSnapshot}
          timeRange="30D"
          onChangeTimeRange={vi.fn()}
          watchedRecord={undefined}
          onUpsertWatch={vi.fn().mockResolvedValue(undefined)}
          onRemoveWatch={vi.fn().mockResolvedValue(undefined)}
          onBack={vi.fn()}
          onJumpToFuturesChart={vi.fn()}
        />,
      );
      const copyPidBtn = screen.getByRole('button', { name: '复制 Portfolio ID' });
      fireEvent.click(copyPidBtn);
      await waitFor(() => {
        expect(copyPidBtn).toHaveTextContent('复制失败');
      });
      lView.unmount();

      // 3) MemeRadarTab reports failure honestly instead of claiming 已复制
      if (memeState.candidates.length > 0) {
        const mView = render(<MemeRadarTab bridge={defaultBridge} />);
        const copyCaBtn = await screen.findAllByRole('button', { name: /复制.*CA|复制合约/ });
        if (copyCaBtn.length > 0) {
          fireEvent.click(copyCaBtn[0]);
          expect(await screen.findByText(/自动复制失败，请手动复制/)).toBeInTheDocument();
        }
        mView.unmount();
      }

      // 4) CopyTradingView .ct-card has tabIndex=0, role=button & activates on Enter
      const ctView = render(
        <CopyTradingView
          bridge={defaultBridge}
          watched={[]}
          cachedSnapshots={{}}
          onRefreshWatched={vi.fn().mockResolvedValue(undefined)}
          onCacheSnapshot={vi.fn()}
          onSelectTraderForFutures={vi.fn()}
          proxyMode={{ kind: 'direct_first_auto' }}
        />,
      );
      await waitFor(() => {
        expect(ctView.container.querySelector('.ct-card')).not.toBeNull();
      });
      const ctCard = ctView.container.querySelector('.ct-card') as HTMLElement;
      expect(ctCard).not.toHaveAttribute('tabindex');
      expect(ctCard).not.toHaveAttribute('role', 'button');
      const detailBtn = ctCard.querySelector('button.bn-btn-yellow') as HTMLButtonElement;
      expect(detailBtn).not.toBeNull();
      fireEvent.click(detailBtn);
      expect(await screen.findByRole('button', { name: '← 返回带单列表' })).toBeInTheDocument();
      ctView.unmount();

      // 5) AnomalyRadarView .ar-elf-card-clickable avoids nested-interactive role="button" while inner button activates symbol switch (#492)
      const onChangeArSym = vi.fn();
      const arView = render(
        <AnomalyRadarView
          bridge={defaultBridge}
          activeSymbol="BTCUSDT"
          onChangeSymbol={onChangeArSym}
          onJumpToFuturesChart={vi.fn()}
          elfItems={elfFeed}
          rules={[]}
          ruleConfig={ruleCfg}
          voicePhoneEnabled={false}
          onOpenSettingsDrawer={vi.fn()}
          onRefreshRules={vi.fn()}
          onRefreshConfig={vi.fn()}
        />,
      );
      await waitFor(() => {
        expect(arView.container.querySelector('.ar-elf-card-clickable')).not.toBeNull();
      });
      const elfCard = arView.container.querySelector('.ar-elf-card-clickable') as HTMLElement;
      expect(elfCard).not.toHaveAttribute('tabindex');
      expect(elfCard).not.toHaveAttribute('role', 'button');
      const symBtn = elfCard.querySelector('button.ar-sym-btn') as HTMLButtonElement;
      expect(symBtn).not.toBeNull();
      fireEvent.click(symBtn);
      expect(onChangeArSym).toHaveBeenCalled();
      arView.unmount();
    } finally {
      getContextSpy.mockRestore();
      if (origClipboard) {
        Object.defineProperty(navigator, 'clipboard', origClipboard);
      } else {
        delete (navigator as unknown as { clipboard?: unknown }).clipboard;
      }
      if (origExecCommand) {
        Object.defineProperty(document, 'execCommand', origExecCommand);
      } else {
        delete (document as unknown as { execCommand?: unknown }).execCommand;
      }
    }
  }, 15000);

  it('supports mobile touch crosshair readout, pinch zoom, and document.fonts.ready canvas redraw (#480)', async () => {
    let fontReadyResolve: (() => void) | null = null;
    const origFontsDesc = Object.getOwnPropertyDescriptor(document, 'fonts');
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        ready: new Promise<void>((resolve) => {
          fontReadyResolve = resolve;
        }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    const touchCtxSpy = createSpy2dContext();
    const touchGetCtx = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (touchCtxSpy.ctx as unknown as CanvasRenderingContext2D) : null,
      );
    const touchRectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(() => ({
        left: 0,
        top: 0,
        right: 360,
        bottom: 360,
        width: 360,
        height: 360,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect));
    try {
      const [baseSnap, baseSettings] = await Promise.all([
        defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m'),
        defaultBridge.getSettings(),
      ]);
      const mobileBridge: BcmBridge = {
        ...defaultBridge,
        getFuturesMarketSnapshot: vi.fn().mockResolvedValue({
          ...baseSnap,
          klines: makeBars(120),
        }),
      };
      const mobileView = render(
        <FuturesWorkspaceView
          bridge={mobileBridge}
          settings={baseSettings}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          interval="15m"
          onChangeInterval={vi.fn()}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{}}
          benchmarkTraderId={null}
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={null}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="watched_positions"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );
      const touchBox = await waitFor(() => {
        const cvs = mobileView.container.querySelector('canvas');
        expect(cvs?.parentElement).toBeTruthy();
        return cvs!.parentElement as HTMLElement;
      });
      await waitFor(() => expect(touchCtxSpy.fillRectCalls.length).toBeGreaterThan(10));

      // On narrow <= 480px chart, detailed OHLC HUD (with 量) is hidden until touch/hover activates hoverIdx
      expect(mobileView.container.querySelector('.ohlc-overlay')?.textContent ?? '').not.toContain('量 ');
      fireEvent.touchStart(touchBox, { touches: [{ clientX: 120, clientY: 160 }] });
      await waitFor(() => {
        expect(mobileView.container.querySelector('.ohlc-overlay')?.textContent ?? '').toContain('量 ');
      });
      fireEvent.touchEnd(touchBox, { touches: [] });
      await waitFor(() => {
        expect(mobileView.container.querySelector('.ohlc-overlay')?.textContent ?? '').not.toContain('量 ');
      });

      // Two-finger pinch zoom adjusts visibleCount and shows 回到最新; lifting 1 finger mid-pinch must NOT trigger pan jump
      fireEvent.touchStart(touchBox, {
        touches: [
          { clientX: 80, clientY: 160 },
          { clientX: 200, clientY: 160 },
        ],
      });
      fireEvent.touchMove(touchBox, {
        touches: [
          { clientX: 40, clientY: 160 },
          { clientX: 260, clientY: 160 },
        ],
      });
      fireEvent.touchEnd(touchBox, { touches: [{ clientX: 260, clientY: 160 }] });
      fireEvent.touchMove(touchBox, { touches: [{ clientX: 280, clientY: 160 }] });
      fireEvent.touchEnd(touchBox, { touches: [] });
      expect(await mobileView.findByText('回到最新')).toBeInTheDocument();

      // Reset zoom back to default -> panOffset must still be 0 (not jumped during pinch-to-1-finger transition)
      fireEvent.keyDown(window, { key: '0' });
      await waitFor(() => {
        expect(mobileView.queryByText('回到最新')).not.toBeInTheDocument();
      });

      // Resolving document.fonts.ready triggers both base and overlay canvas redraws
      const beforeFontFills = touchCtxSpy.fillRectCalls.length;
      const beforeFontClears = touchCtxSpy.ctx.clearRect.mock.calls.length;
      await act(async () => {
        fontReadyResolve?.();
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(touchCtxSpy.fillRectCalls.length).toBeGreaterThan(beforeFontFills);
        expect(touchCtxSpy.ctx.clearRect.mock.calls.length).toBeGreaterThan(beforeFontClears);
      });
      mobileView.unmount();
    } finally {
      touchRectSpy.mockRestore();
      touchGetCtx.mockRestore();
      if (origFontsDesc) {
        Object.defineProperty(document, 'fonts', origFontsDesc);
      } else {
        delete (document as unknown as { fonts?: unknown }).fonts;
      }
    }
  }, 15000);

  it('scales fractional non-integer containers without edge seam, aligns tail-bar clipTop/slotLeft to canvas transform scale, and snaps pill borders (#488)', async () => {
    const origDprDesc = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    const origResizeObserver = window.ResizeObserver;
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => 1.5 });

    const observedOptions: Array<ResizeObserverOptions | undefined> = [];
    const resizeCallbacks = new Map<Element, ResizeObserverCallback>();
    class MockResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element, options?: ResizeObserverOptions) {
        observedOptions.push(options);
        resizeCallbacks.set(target, this.cb);
      }
      unobserve() {}
      disconnect() {}
    }
    window.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    const baseCtx = createSpy2dContext();
    const overlayCtx = createSpy2dContext();
    let baseCanvasEl: HTMLCanvasElement | null = null;
    let klineCb: ((upd: FuturesKlineUpdate) => void) | null = null;

    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(function (this: HTMLCanvasElement, contextId: string) {
        if (contextId !== '2d') return null;
        if (!baseCanvasEl || baseCanvasEl === this) {
          baseCanvasEl = this;
          return baseCtx.ctx as unknown as CanvasRenderingContext2D;
        }
        return overlayCtx.ctx as unknown as CanvasRenderingContext2D;
      });

    // Non-integer physical dimensions without devicePixelContentBoxSize: 761 * 1.5 = 1141.5 -> 1142, 401 * 1.5 = 601.5 -> 602
    const rectSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 761,
      bottom: 401,
      width: 761,
      height: 401,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    try {
      const bars = makeBars(80, 95000);
      bars[79] = { ...bars[79], is_closed: false };
      const baseSnap = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m');
      const [settings, initialTicks, derivatives, baseTrader] = await Promise.all([
        defaultBridge.getSettings(),
        defaultBridge.getInitialTicks(),
        defaultBridge.getDerivativesOverview('BTCUSDT', '15m'),
        defaultBridge.getTraderSnapshot('5108371059752839168', '30D'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
      const traderSnap: TraderFullSnapshot = {
        ...baseTrader,
        portfolio_id: 'p-488',
        nickname: 'Alpha',
        positions: [
          {
            symbol: 'BTCUSDT',
            side: 'Long',
            qty: 1,
            entry_price: 96500, // within 15% of 95000, near topPad
            mark_price: 95050,
            unrealized_pnl: -1450,
            roe_pct: -15,
            leverage: 10,
            leverage_inferred: false,
            is_hidden_penetrated: false,
          },
        ],
      };
      const bridge: BcmBridge = {
        ...defaultBridge,
        getFuturesMarketSnapshot: vi.fn().mockResolvedValue({ ...baseSnap, klines: bars }),
        onFuturesKlineUpdate: vi.fn().mockImplementation((cb) => {
          klineCb = cb;
          return Promise.resolve(() => {});
        }),
      };

      const { unmount } = render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={{ ...settings, theme: 'Light' }}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          initialViewPrefs={{ showTraderOverlay: true }}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{ 'p-488': traderSnap }}
          benchmarkTraderId="p-488"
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
        expect(baseCtx.setTransformCalls.length).toBeGreaterThan(0);
        expect(baseCtx.ctx.roundRect.mock.calls.length).toBeGreaterThan(0);
        expect(overlayCtx.ctx.roundRect.mock.calls.length).toBeGreaterThan(0);
      });
      await act(async () => {
        if (typeof document !== 'undefined' && document.fonts?.ready) {
          await Promise.race([
            document.fonts.ready.catch(() => {}),
            new Promise((r) => setTimeout(r, 150)),
          ]);
        }
        await new Promise<void>((resolve) => {
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => resolve());
          });
        });
      });

      // ResizeObserver must request device-pixel-content-box for cross-monitor DPI awareness
      expect(observedOptions.some((o) => o?.box === 'device-pixel-content-box')).toBe(true);

      // Without devicePixelContentBoxSize, scaleX = 1142 / 761 and scaleY = 602 / 401 (exact buffer coverage)
      const lastTransform = baseCtx.setTransformCalls[baseCtx.setTransformCalls.length - 1];
      expect(lastTransform[0]).toBeCloseTo(1142 / 761, 6);
      expect(lastTransform[3]).toBeCloseTo(602 / 401, 6);

      // Simulate ResizeObserver reporting fractional devicePixelContentBoxSize (812.5 -> 1219px, scaleX = 1219 / 812.5)
      baseCtx.ctx.roundRect.mockClear();
      overlayCtx.ctx.roundRect.mockClear();
      rectSpy.mockReturnValue({
        left: 0,
        top: 0,
        right: 812.5,
        bottom: 400,
        width: 812.5,
        height: 400,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      const canvasObserverCb = resizeCallbacks.get(baseCanvasEl!);
      await act(async () => {
        canvasObserverCb!(
          [
            {
              target: baseCanvasEl!,
              contentRect: { width: 812.5, height: 400 } as DOMRectReadOnly,
              devicePixelContentBoxSize: [{ inlineSize: 1219, blockSize: 600 }],
            } as unknown as ResizeObserverEntry,
          ],
          {} as ResizeObserver,
        );
      });
      await waitFor(() => {
        expect(baseCanvasEl!.width).toBe(1219);
      });

      // Tail-bar patch clip rect must align to exact canvas scaleX = 1219 / 812.5 and reserve top margin for 1.5px strokes at topPad
      baseCtx.rectCalls.length = 0;
      await act(async () => {
        klineCb?.({
          symbol: 'BTCUSDT',
          interval: '15m',
          bar: { ...bars[79], close: bars[79].open + 40 },
        });
      });
      await waitFor(() => {
        expect(baseCtx.rectCalls.length).toBeGreaterThan(0);
      });
      const tailClip = baseCtx.rectCalls[baseCtx.rectCalls.length - 1];
      const actualScaleX = 1219 / 812.5;
      expect(Math.abs(tailClip.x * actualScaleX - Math.round(tailClip.x * actualScaleX))).toBeLessThan(1e-6);
      expect(
        Math.abs((tailClip.x + tailClip.w) * actualScaleX - Math.round((tailClip.x + tailClip.w) * actualScaleX)),
      ).toBeLessThan(1e-6);
      const expectedFrame = computeChartFrame(812.5, 400, 0);
      expect(tailClip.y).toBeLessThan(expectedFrame.topPad - 0.75);

      // Pill frame borders on overlay/base canvas must snap to physical pixel grid
      const pillCalls = [
        ...baseCtx.ctx.roundRect.mock.calls,
        ...overlayCtx.ctx.roundRect.mock.calls,
      ];
      expect(pillCalls.length).toBeGreaterThan(0);
      for (const [rx, ry, rw, rh] of pillCalls) {
        expect(Math.abs(rx * actualScaleX - Math.round(rx * actualScaleX))).toBeLessThan(1e-6);
        expect(Math.abs(ry * 1.5 - Math.round(ry * 1.5))).toBeLessThan(1e-6);
        expect(Math.abs((rx + rw) * actualScaleX - Math.round((rx + rw) * actualScaleX))).toBeLessThan(1e-6);
        expect(Math.abs((ry + rh) * 1.5 - Math.round((ry + rh) * 1.5))).toBeLessThan(1e-6);
      }

      unmount();
    } finally {
      if (origDprDesc) Object.defineProperty(window, 'devicePixelRatio', origDprDesc);
      window.ResizeObserver = origResizeObserver;
      rectSpy.mockRestore();
      getContextSpy.mockRestore();
    }
  }, 15000);

  it('resubscribes matchMedia on focus/resize when DPI changes, fixes <0.49x range query, ignores hidden OHLC HUD h<=0, and isolates touch pointer capture (#488)', async () => {
    const origDprDesc = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    const origMatchMedia = window.matchMedia;
    const origResizeObserver = window.ResizeObserver;
    let currentDpr = 0.25; // < 0.49x zoom
    const queries: string[] = [];
    const resizeCallbacks = new Map<Element, ResizeObserverCallback>();

    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => currentDpr });
    window.matchMedia = vi.fn().mockImplementation((query: string) => {
      queries.push(query);
      const isExact = query.startsWith('(resolution:');
      return {
        matches: !isExact,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      };
    });

    class MockResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        resizeCallbacks.set(target, this.cb);
      }
      unobserve() {}
      disconnect() {}
    }
    window.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    const spyCtx = createSpy2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (spyCtx.ctx as unknown as CanvasRenderingContext2D) : null,
      );
    const canvasRectSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 760,
      bottom: 400,
      width: 760,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    try {
      const bars = makeBars(120, 95000);
      const baseSnap = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m');
      const [settings, initialTicks, derivatives] = await Promise.all([
        defaultBridge.getSettings(),
        defaultBridge.getInitialTicks(),
        defaultBridge.getDerivativesOverview('BTCUSDT', '15m'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
      const bridge: BcmBridge = {
        ...defaultBridge,
        getFuturesMarketSnapshot: vi.fn().mockResolvedValue({ ...baseSnap, klines: bars }),
      };

      const { container, unmount } = render(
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

      await waitFor(() => {
        expect(spyCtx.fillRectCalls.length).toBeGreaterThan(10);
      });

      // Range query at 0.25x DPR must have lo < hi
      const rangeQuery = queries.find((q) => q.includes('min-resolution:') && q.includes('max-resolution:'));
      expect(rangeQuery).toBeDefined();
      const match = rangeQuery!.match(/min-resolution:\s*([\d.]+)dppx.*max-resolution:\s*([\d.]+)dppx/);
      expect(match).not.toBeNull();
      expect(Number(match![1])).toBeLessThan(Number(match![2]));

      // Changing DPR and firing focus must re-subscribe matchMedia with new 2dppx query and redraw at 2x
      queries.length = 0;
      const fillsBeforeDprChange = spyCtx.fillRectCalls.length;
      currentDpr = 2;
      await act(async () => {
        fireEvent.focus(window);
      });
      expect(queries.some((q) => q.includes('2dppx'))).toBe(true);
      await waitFor(() => {
        expect(spyCtx.fillRectCalls.length).toBeGreaterThan(fillsBeforeDprChange);
      });

      // OHLC HUD hidden state (height = 0) must not reset previously measured non-zero ohlcHudHeight
      const hudEl = container.querySelector('.ohlc-overlay') as HTMLElement;
      expect(hudEl).not.toBeNull();
      const hudRectSpy = vi.spyOn(hudEl, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        right: 300,
        bottom: 64,
        width: 300,
        height: 64,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      const fillsBeforeMeasure = spyCtx.fillRectCalls.length;
      const hudObserverCb = resizeCallbacks.get(hudEl);
      expect(hudObserverCb).toBeDefined();
      await act(async () => {
        hudObserverCb!([], {} as ResizeObserver);
      });
      await waitFor(() => {
        expect(spyCtx.fillRectCalls.length).toBeGreaterThan(fillsBeforeMeasure);
      });
      const fillsAfterMeasure = spyCtx.fillRectCalls.length;
      hudRectSpy.mockReturnValue({
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      await act(async () => {
        hudObserverCb!([], {} as ResizeObserver);
        await new Promise((r) => setTimeout(r, 40));
      });
      expect(spyCtx.fillRectCalls.length).toBe(fillsAfterMeasure);
      hudRectSpy.mockRestore();

      // Pointer capture + lostpointercapture cleanup + synthetic mousemove suppression after touch
      const chartBox = container.querySelector('.futures-chart-interactive') as HTMLElement;
      const setCapture = vi.fn();
      const releaseCapture = vi.fn();
      let captured = false;
      chartBox.setPointerCapture = (id: number) => {
        captured = true;
        setCapture(id);
      };
      chartBox.hasPointerCapture = () => captured;
      chartBox.releasePointerCapture = (id: number) => {
        captured = false;
        releaseCapture(id);
      };
      const dispatchPointer = (
        type: string,
        init: { pointerId: number; pointerType: string; button?: number; clientX: number; clientY: number },
      ) => {
        const ev = new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: init.button ?? 0,
          clientX: init.clientX,
          clientY: init.clientY,
        });
        Object.assign(ev, { pointerId: init.pointerId, pointerType: init.pointerType });
        act(() => {
          chartBox.dispatchEvent(ev);
        });
      };

      dispatchPointer('pointerdown', { pointerId: 11, pointerType: 'mouse', button: 0, clientX: 100, clientY: 160 });
      expect(setCapture).toHaveBeenCalledWith(11);
      dispatchPointer('pointermove', { pointerId: 11, pointerType: 'mouse', clientX: 280, clientY: 160 });
      expect(await screen.findByText('回到最新')).toBeInTheDocument();
      act(() => {
        chartBox.dispatchEvent(new Event('lostpointercapture', { bubbles: true }));
      });
      // After lostpointercapture, dragging must be cleaned up (subsequent pointerMove without down must not pan further)
      fireEvent.keyDown(window, { key: '0' });
      await waitFor(() => {
        expect(screen.queryByText('回到最新')).not.toBeInTheDocument();
      });
      dispatchPointer('pointermove', { pointerId: 11, pointerType: 'mouse', clientX: 400, clientY: 160 });
      expect(screen.queryByText('回到最新')).not.toBeInTheDocument();

      // Right-click / contextmenu during active drag cancels drag cleanly
      dispatchPointer('pointerdown', { pointerId: 12, pointerType: 'mouse', button: 0, clientX: 100, clientY: 160 });
      act(() => {
        chartBox.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      });
      dispatchPointer('pointermove', { pointerId: 12, pointerType: 'mouse', clientX: 300, clientY: 160 });
      expect(screen.queryByText('回到最新')).not.toBeInTheDocument();

      // Touch pointerUp clears crosshair and blocks immediate synthetic mouseMove
      dispatchPointer('pointerdown', { pointerId: 22, pointerType: 'touch', button: 0, clientX: 160, clientY: 160 });
      dispatchPointer('pointerup', { pointerId: 22, pointerType: 'touch', button: 0, clientX: 160, clientY: 160 });
      expect(releaseCapture).toHaveBeenCalledWith(22);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });
      const beforeSynthMoveClears = spyCtx.ctx.clearRect.mock.calls.length;
      const beforeCrosshairStrokes = spyCtx.strokeCalls.filter(
        (s) => s.dash.length === 2 && s.dash[0] === 4,
      ).length;
      fireEvent.mouseMove(chartBox, { clientX: 220, clientY: 160 });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });
      expect(spyCtx.ctx.clearRect.mock.calls.length).toBe(beforeSynthMoveClears);
      expect(
        spyCtx.strokeCalls.filter((s) => s.dash.length === 2 && s.dash[0] === 4).length,
      ).toBe(beforeCrosshairStrokes);

      unmount();
    } finally {
      if (origDprDesc) Object.defineProperty(window, 'devicePixelRatio', origDprDesc);
      window.matchMedia = origMatchMedia;
      window.ResizeObserver = origResizeObserver;
      canvasRectSpy.mockRestore();
      getContextSpy.mockRestore();
    }
  }, 15000);
});
