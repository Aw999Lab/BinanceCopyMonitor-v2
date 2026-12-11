import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { defaultBridge } from '../bridge/client';
import type { AnomalyRuleConfig, BcmBridge, KlineBar, TraderFullSnapshot } from '../bridge/types';
import { AnomalyRadarView } from './anomaly-radar/AnomalyRadarView';
import { LeadTraderDetailView } from './copy-trading/LeadTraderDetailView';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';

const mockScaleListeners: Array<(event: { payload: { scaleFactor: number; size: unknown } }) => void> = [];
const mockScaleUnlisten = vi.fn();

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onScaleChanged: vi.fn((cb: (event: { payload: { scaleFactor: number; size: unknown } }) => void) => {
      mockScaleListeners.push(cb);
      return Promise.resolve(mockScaleUnlisten);
    }),
  }),
}));

const DEFAULT_RULE_CONFIG: AnomalyRuleConfig = {
  rapid_move_1m_pct: 2.2,
  rapid_move_5m_pct: 4.0,
  volume_surge_mult: 3.5,
  whale_trade_usdt: 500_000,
  single_liq_usdt: 200_000,
  cascade_liq_60s_usdt: 500_000,
  extreme_funding_pct: 0.1,
  oi_surge_5m_pct: 3.0,
  symbol_cooldown_secs: 300,
  phone_on_rapid_move: false,
  phone_on_liquidation_cascade: false,
  phone_on_oi_funding: false,
};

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

function createPerCanvasSpy() {
  const perCanvas = new WeakMap<
    HTMLCanvasElement,
    {
      fillRectCalls: Array<{ x: number; y: number; w: number; h: number; fillStyle: string }>;
      clearRectCalls: Array<{ x: number; y: number; w: number; h: number }>;
      setTransformCalls: Array<[number, number, number, number, number, number]>;
      ctx: Record<string, unknown>;
    }
  >();

  const getSpyForCanvas = (canvas: HTMLCanvasElement) => {
    let entry = perCanvas.get(canvas);
    if (entry) return entry;
    const fillRectCalls: Array<{ x: number; y: number; w: number; h: number; fillStyle: string }> = [];
    const clearRectCalls: Array<{ x: number; y: number; w: number; h: number }> = [];
    const setTransformCalls: Array<[number, number, number, number, number, number]> = [];
    let currentFill = '#000000';
    let currentStroke = '#000000';
    let currentLineWidth = 1;
    const ctx: Record<string, unknown> = {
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
      clearRect(x: number, y: number, w: number, h: number) {
        clearRectCalls.push({ x, y, w, h });
      },
      fillRect(x: number, y: number, w: number, h: number) {
        fillRectCalls.push({ x, y, w, h, fillStyle: currentFill });
      },
      strokeRect: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      setLineDash: vi.fn(),
      roundRect: vi.fn(),
      measureText: (text: string) => ({ width: text.length * 6 }),
      fillText: vi.fn(),
    };
    entry = { fillRectCalls, clearRectCalls, setTransformCalls, ctx };
    perCanvas.set(canvas, entry);
    return entry;
  };

  return { getSpyForCanvas };
}

function makeTraderSnapshot(): TraderFullSnapshot {
  return {
    portfolio_id: '5108371059752839168',
    nickname: '测试带单员',
    avatar_url: null,
    status: 'Active',
    position_show: true,
    time_range: '30D',
    current_copy_count: 100,
    max_copy_count: 500,
    total_copy_count: 1200,
    close_lead_count: 2,
    aum_usdt: 250_000,
    copy_aum_usdt: 180_000,
    margin_balance_usdt: 60_000,
    copier_pnl_usdt: 22_000,
    profit_sharing_rate: 10,
    min_copy_usdt: 100,
    roi_30d: 88.4,
    pnl_30d: 42_000,
    mdd_30d: 11.2,
    win_rate_30d: 71.5,
    sharp_ratio: 2.15,
    win_orders: 30,
    total_orders: 42,
    tags: [],
    roi_curve: [
      { timestamp_ms: 1_796_000_000_000, value: 10 },
      { timestamp_ms: 1_796_100_000_000, value: 88.4 },
    ],
    coin_preferences: [{ asset: 'BTC', ratio_pct: 100 }],
    leverage_summary: {
      static_wallet_usdt: 60_000,
      dynamic_equity_usdt: 60_000,
      total_notional_usdt: 270_000,
      total_unrealized_pnl_usdt: 0,
      nominal_leverage: 4.5,
      effective_leverage: 4.5,
    },
    positions: [],
    timeline: [],
    recent_orders: [],
    position_history: [],
    fetched_at_ms: Date.now(),
  };
}

describe('Issue #609 regressions', () => {
  afterEach(() => {
    mockScaleListeners.length = 0;
    mockScaleUnlisten.mockClear();
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    vi.restoreAllMocks();
  });

  it('redraws base canvas transparently when toggling showLiqOverlay ON with fitAllLiqBands=false or empty chartScale (#609)', async () => {
    const { getSpyForCanvas } = createPerCanvasSpy();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
      contextId: string,
    ) {
      if (contextId !== '2d') return null;
      return getSpyForCanvas(this).ctx as unknown as CanvasRenderingContext2D;
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      left: 0,
      top: 0,
      right: 760,
      bottom: 420,
      width: 760,
      height: 420,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect));

    const [baseSnap, baseSettings, baseDeriv] = await Promise.all([
      defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m'),
      defaultBridge.getSettings(),
      defaultBridge.getDerivativesOverview('BTCUSDT'),
    ]);
    const emptyBridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot: vi.fn().mockResolvedValue({
        ...baseSnap,
        klines: [],
      }),
    };

    const { container, unmount } = render(
      <FuturesWorkspaceView
        bridge={emptyBridge}
        settings={{ ...baseSettings, theme: 'Dark' }}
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
        btcDerivatives={baseDeriv}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="watched_positions"
        onChangeBottomTab={vi.fn()}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    const canvases = container.querySelectorAll('canvas');
    expect(canvases.length).toBeGreaterThanOrEqual(2);
    const baseCanvas = canvases[0] as HTMLCanvasElement;
    const baseSpy = getSpyForCanvas(baseCanvas);

    // Wait for initial base canvas draw (showLiqOverlay=false -> fills opaque #181A20 full rect)
    await waitFor(() => {
      expect(
        baseSpy.fillRectCalls.some(
          (c) => c.x === 0 && c.y === 0 && c.w === 760 && c.h === 420 && c.fillStyle === '#181A20',
        ),
      ).toBe(true);
    });

    const clearsBeforeToggle = baseSpy.clearRectCalls.length;
    const fillsBeforeToggle = baseSpy.fillRectCalls.length;

    const liqToggle = screen.getByLabelText('8档清算磁吸带 (本地估算)') as HTMLInputElement;
    expect(liqToggle.checked).toBe(false);
    fireEvent.click(liqToggle);
    expect(liqToggle.checked).toBe(true);

    // Base canvas must redraw (clearRect) and NOT paint an opaque #181A20 full-canvas background
    await waitFor(() => {
      expect(baseSpy.clearRectCalls.length).toBeGreaterThan(clearsBeforeToggle);
    });
    const newFullBgFills = baseSpy.fillRectCalls
      .slice(fillsBeforeToggle)
      .filter((c) => c.x === 0 && c.y === 0 && c.w === 760 && c.h === 420 && c.fillStyle === '#181A20');
    expect(newFullBgFills.length).toBe(0);

    // Toggling OFF must repaint the opaque #181A20 full-canvas background
    const fillsBeforeOff = baseSpy.fillRectCalls.length;
    fireEvent.click(liqToggle);
    expect(liqToggle.checked).toBe(false);
    await waitFor(() => {
      const offBgFills = baseSpy.fillRectCalls
        .slice(fillsBeforeOff)
        .filter((c) => c.x === 0 && c.y === 0 && c.w === 760 && c.h === 420 && c.fillStyle === '#181A20');
      expect(offBgFills.length).toBeGreaterThan(0);
    });

    unmount();
  }, 15000);

  it('preserves drag hover on mouseLeave, provides window pointermove/up fallback when setPointerCapture fails, and sets touchAction=none (#609)', async () => {
    const { getSpyForCanvas } = createPerCanvasSpy();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
      contextId: string,
    ) {
      if (contextId !== '2d') return null;
      return getSpyForCanvas(this).ctx as unknown as CanvasRenderingContext2D;
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      left: 0,
      top: 0,
      right: 760,
      bottom: 420,
      width: 760,
      height: 420,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect));

    const [baseSnap, baseSettings] = await Promise.all([
      defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m'),
      defaultBridge.getSettings(),
    ]);
    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot: vi.fn().mockResolvedValue({
        ...baseSnap,
        klines: makeBars(120),
      }),
    };

    const { container, unmount } = render(
      <FuturesWorkspaceView
        bridge={bridge}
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

    const chartBox = (await waitFor(() => {
      const el = container.querySelector('.futures-chart-interactive') as HTMLElement | null;
      expect(el).not.toBeNull();
      return el!;
    }));
    await waitFor(() => {
      const baseSpy = getSpyForCanvas(container.querySelectorAll('canvas')[0] as HTMLCanvasElement);
      expect(baseSpy.fillRectCalls.length).toBeGreaterThan(5);
    });

    // 1. touchAction must be 'none' so browser vertical scroll does not hijack long-press crosshair or pinch
    expect(chartBox.style.touchAction).toBe('none');

    // Simulate environment where setPointerCapture throws / is unsupported
    chartBox.setPointerCapture = () => {
      throw new Error('capture unsupported');
    };
    chartBox.hasPointerCapture = () => false;
    chartBox.releasePointerCapture = vi.fn();

    const makePointerEvent = (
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
      return ev;
    };

    // 2. Price-axis drag: mouseLeave during drag must NOT clear hoveringPriceAxis (ns-resize cursor)
    act(() => {
      chartBox.dispatchEvent(
        makePointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 730, clientY: 160 }),
      );
    });
    expect(chartBox.style.cursor).toBe('ns-resize');
    act(() => {
      chartBox.dispatchEvent(
        makePointerEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 730, clientY: 160 }),
      );
      fireEvent.mouseLeave(chartBox);
    });
    expect(chartBox.style.cursor).toBe('ns-resize');
    act(() => {
      window.dispatchEvent(
        makePointerEvent('pointerup', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 820, clientY: 160 }),
      );
    });
    // Released outside bounds -> hoveringPriceAxis resets cleanly after drag ends
    expect(chartBox.style.cursor).not.toBe('ns-resize');

    // 2b. Captured pointerup outside bounds also clears hoveringPriceAxis
    let capturedActive = false;
    chartBox.setPointerCapture = () => {
      capturedActive = true;
    };
    chartBox.hasPointerCapture = () => capturedActive;
    chartBox.releasePointerCapture = () => {
      capturedActive = false;
    };
    act(() => {
      chartBox.dispatchEvent(
        makePointerEvent('pointermove', { pointerId: 2, pointerType: 'mouse', clientX: 730, clientY: 160 }),
      );
    });
    expect(chartBox.style.cursor).toBe('ns-resize');
    act(() => {
      chartBox.dispatchEvent(
        makePointerEvent('pointerdown', { pointerId: 2, pointerType: 'mouse', button: 0, clientX: 730, clientY: 160 }),
      );
      chartBox.dispatchEvent(
        makePointerEvent('pointerup', { pointerId: 2, pointerType: 'mouse', button: 0, clientX: 860, clientY: 160 }),
      );
    });
    expect(chartBox.style.cursor).not.toBe('ns-resize');

    // Restore failing capture for fallback assertions
    chartBox.setPointerCapture = () => {
      throw new Error('capture unsupported');
    };
    chartBox.hasPointerCapture = () => false;

    // 3. Mouse pan when setPointerCapture fails: window pointermove pans & window pointerup stops drag
    act(() => {
      chartBox.dispatchEvent(
        makePointerEvent('pointerdown', { pointerId: 3, pointerType: 'mouse', button: 0, clientX: 120, clientY: 160 }),
      );
      window.dispatchEvent(
        makePointerEvent('pointermove', { pointerId: 3, pointerType: 'mouse', clientX: 300, clientY: 160 }),
      );
    });
    expect(await screen.findByText('回到最新')).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(
        makePointerEvent('pointerup', { pointerId: 3, pointerType: 'mouse', button: 0, clientX: 900, clientY: 160 }),
      );
    });
    fireEvent.keyDown(window, { key: '0' });
    await waitFor(() => {
      expect(screen.queryByText('回到最新')).not.toBeInTheDocument();
    });
    // Subsequent pointermove on window after pointerup must NOT pan
    act(() => {
      window.dispatchEvent(
        makePointerEvent('pointermove', { pointerId: 3, pointerType: 'mouse', clientX: 500, clientY: 160 }),
      );
    });
    expect(screen.queryByText('回到最新')).not.toBeInTheDocument();

    // 4. Touch pointer drag when setPointerCapture fails: window pointermove/pointerup cleans up active touch
    act(() => {
      chartBox.dispatchEvent(
        makePointerEvent('pointerdown', { pointerId: 21, pointerType: 'touch', clientX: 120, clientY: 160 }),
      );
      window.dispatchEvent(
        makePointerEvent('pointermove', { pointerId: 21, pointerType: 'touch', clientX: 320, clientY: 160 }),
      );
    });
    expect(await screen.findByText('回到最新')).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(
        makePointerEvent('pointerup', { pointerId: 21, pointerType: 'touch', clientX: 900, clientY: 160 }),
      );
    });
    fireEvent.keyDown(window, { key: '0' });
    await waitFor(() => {
      expect(screen.queryByText('回到最新')).not.toBeInTheDocument();
    });
    act(() => {
      window.dispatchEvent(
        makePointerEvent('pointermove', { pointerId: 21, pointerType: 'touch', clientX: 520, clientY: 160 }),
      );
    });
    expect(screen.queryByText('回到最新')).not.toBeInTheDocument();

    // 4b. Touch blur cleans up window listeners without leaking
    const winRemoveSpy = vi.spyOn(window, 'removeEventListener');
    act(() => {
      chartBox.dispatchEvent(
        makePointerEvent('pointerdown', { pointerId: 22, pointerType: 'touch', clientX: 120, clientY: 160 }),
      );
      fireEvent.blur(chartBox);
    });
    expect(winRemoveSpy.mock.calls.filter((c) => c[0] === 'pointermove').length).toBeGreaterThan(0);

    unmount();
  }, 15000);

  it('adds window pointermove/pointerup fallback to OiMiniAreaChart when setPointerCapture fails (#609)', async () => {
    const overview = await defaultBridge.getDerivativesOverview('BTCUSDT');
    const bridge: BcmBridge = {
      ...defaultBridge,
      getDerivativesOverview: vi.fn().mockResolvedValue(overview),
      onDerivativesOverviewUpdated: vi.fn().mockResolvedValue(() => {}),
    };
    const { unmount } = render(
      <AnomalyRadarView
        bridge={bridge}
        activeSymbol="BTCUSDT"
        elfItems={[]}
        liveLiqs={[]}
        rules={[]}
        ruleConfig={DEFAULT_RULE_CONFIG}
        voicePhoneEnabled={false}
        onOpenSettingsDrawer={vi.fn()}
        onRefreshRules={vi.fn()}
        onRefreshConfig={vi.fn()}
        initialBtcOverview={overview}
      />,
    );
    const chartRegion = await screen.findByLabelText('合约持仓量 (OI) 趋势图');
    vi.spyOn(chartRegion, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 300,
      height: 112,
      right: 300,
      bottom: 112,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    chartRegion.setPointerCapture = () => {
      throw new Error('unsupported');
    };
    chartRegion.hasPointerCapture = () => false;

    const makePointerEvent = (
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
      return ev;
    };

    act(() => {
      chartRegion.dispatchEvent(
        makePointerEvent('pointerdown', { pointerId: 15, pointerType: 'mouse', button: 0, clientX: 50, clientY: 50 }),
      );
    });
    const firstTooltip = screen.getByRole('status').textContent;
    expect(firstTooltip).toBeTruthy();

    // Drag outside chartRegion: window pointermove updates tooltip
    act(() => {
      window.dispatchEvent(
        makePointerEvent('pointermove', { pointerId: 15, pointerType: 'mouse', clientX: 290, clientY: 50 }),
      );
    });
    expect(screen.getByRole('status').textContent).not.toBe(firstTooltip);

    // Release outside chartRegion: window pointerup releases active pointer & clears tooltip
    act(() => {
      window.dispatchEvent(
        makePointerEvent('pointerup', { pointerId: 15, pointerType: 'mouse', button: 0, clientX: 450, clientY: 50 }),
      );
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    unmount();
  }, 15000);

  it('coalesces DualZoneRoiChart and TickerTapeBar observer reads via rAF and adds resize fallback (#609)', async () => {
    const origRO = globalThis.ResizeObserver;
    const origMO = globalThis.MutationObserver;
    let roCallback: ResizeObserverCallback | null = null;
    let rectReads = 0;

    class CoalesceTestRO {
      constructor(cb: ResizeObserverCallback) {
        roCallback = cb;
      }
      observe(el: Element) {
        Object.defineProperty(el, 'getBoundingClientRect', {
          configurable: true,
          value: () => {
            rectReads += 1;
            return { width: 420, height: 216, top: 0, left: 0, bottom: 216, right: 420 };
          },
        });
      }
      disconnect() {}
      unobserve() {}
    }
    globalThis.ResizeObserver = CoalesceTestRO as unknown as typeof ResizeObserver;

    try {
      const snap = makeTraderSnapshot();
      const { container, unmount } = render(
        <LeadTraderDetailView
          snapshot={snap}
          timeRange="30D"
          onChangeTimeRange={vi.fn()}
          watchedRecord={undefined}
          onUpsertWatch={vi.fn().mockResolvedValue(undefined)}
          onRemoveWatch={vi.fn().mockResolvedValue(undefined)}
          onBack={vi.fn()}
          onJumpToFuturesChart={vi.fn()}
        />,
      );

      expect(roCallback).not.toBeNull();
      const readsAfterMount = rectReads;
      // Fire 5 burst ResizeObserver callbacks in the same frame -> must coalesce to 1 getBoundingClientRect read
      act(() => {
        for (let i = 0; i < 5; i += 1) {
          roCallback!([], {} as ResizeObserver);
        }
      });
      // Synchronously before rAF fires, 0 additional reads happened
      expect(rectReads).toBe(readsAfterMount);
      await waitFor(() => {
        expect(container.querySelector('svg[viewBox="0 0 420 216"]')).toBeTruthy();
      });
      expect(rectReads).toBe(readsAfterMount + 1);
      unmount();

      // Fallback when ResizeObserver is unavailable: window.resize updates chart width
      (globalThis as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver = undefined;
      let widthVal = 300;
      const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
        () => ({ width: widthVal, height: 216, top: 0, left: 0, bottom: 216, right: widthVal } as DOMRect),
      );
      const fallbackView = render(
        <LeadTraderDetailView
          snapshot={snap}
          timeRange="30D"
          onChangeTimeRange={vi.fn()}
          watchedRecord={undefined}
          onUpsertWatch={vi.fn().mockResolvedValue(undefined)}
          onRemoveWatch={vi.fn().mockResolvedValue(undefined)}
          onBack={vi.fn()}
          onJumpToFuturesChart={vi.fn()}
        />,
      );
      expect(fallbackView.container.querySelector('svg[viewBox="0 0 300 216"]')).toBeTruthy();
      widthVal = 510;
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      await waitFor(() => {
        expect(fallbackView.container.querySelector('svg[viewBox="0 0 510 216"]')).toBeTruthy();
      });
      fallbackView.unmount();
      rectSpy.mockRestore();
    } finally {
      globalThis.ResizeObserver = origRO;
    }

    // TickerTapeBar MutationObserver + ResizeObserver coalescing
    const moCallbacks = new Map<Node, MutationCallback>();
    class CoalesceTestMO {
      private cb: MutationCallback;
      constructor(cb: MutationCallback) {
        this.cb = cb;
      }
      observe(target: Node) {
        moCallbacks.set(target, this.cb);
      }
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
    globalThis.MutationObserver = CoalesceTestMO as unknown as typeof MutationObserver;
    try {
      const appView = render(<App bridge={defaultBridge} />);
      const tapeEl = (await waitFor(() => {
        const el = appView.container.querySelector('.ticker-tape') as HTMLElement | null;
        expect(el).not.toBeNull();
        return el!;
      }));
      let scrollReads = 0;
      Object.defineProperty(tapeEl, 'scrollLeft', { configurable: true, get: () => 0 });
      Object.defineProperty(tapeEl, 'clientWidth', { configurable: true, get: () => 300 });
      Object.defineProperty(tapeEl, 'scrollWidth', {
        configurable: true,
        get: () => {
          scrollReads += 1;
          return 600;
        },
      });
      const tapeMoCb = moCallbacks.get(tapeEl) ?? null;
      expect(tapeMoCb).not.toBeNull();
      const readsBeforeBurst = scrollReads;
      act(() => {
        for (let i = 0; i < 6; i += 1) {
          tapeMoCb!([], {} as MutationObserver);
        }
      });
      // Must NOT synchronously read scrollWidth 6 times
      expect(scrollReads).toBe(readsBeforeBurst);
      await waitFor(() => {
        expect(scrollReads).toBe(readsBeforeBurst + 1);
      });
      appView.unmount();
    } finally {
      globalThis.MutationObserver = origMO;
    }
  }, 15000);

  it('updates canvas DPR immediately via Tauri onScaleChanged even without resize/matchMedia (#609)', async () => {
    const origDprDesc = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => 1 });

    const { getSpyForCanvas } = createPerCanvasSpy();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
      contextId: string,
    ) {
      if (contextId !== '2d') return null;
      return getSpyForCanvas(this).ctx as unknown as CanvasRenderingContext2D;
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
      left: 0,
      top: 0,
      right: 760,
      bottom: 420,
      width: 760,
      height: 420,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect));

    try {
      const [baseSnap, baseSettings] = await Promise.all([
        defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m'),
        defaultBridge.getSettings(),
      ]);
      // Set __TAURI_INTERNALS__ after fixture lookup so subscribeWindowScaleChanged treats runtime as Tauri
      (window as unknown as { __TAURI_INTERNALS__?: Record<string, unknown> }).__TAURI_INTERNALS__ = {};

      const bridge: BcmBridge = {
        ...defaultBridge,
        getFuturesMarketSnapshot: vi.fn().mockResolvedValue({
          ...baseSnap,
          klines: makeBars(120),
        }),
        subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
        onFuturesKlineUpdate: vi.fn().mockResolvedValue(() => {}),
        onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
        onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
        onFuturesMarkPriceUpdate: vi.fn().mockResolvedValue(() => {}),
        onFuturesWsStatus: vi.fn().mockResolvedValue(() => {}),
        onFuturesMarketBackfill: vi.fn().mockResolvedValue(() => {}),
        getFuturesWsStatus: vi.fn().mockResolvedValue({
          symbol: 'BTCUSDT',
          connected: true,
          reconnect_count: 0,
          last_error: null,
          last_event_ms: null,
          fallback_proxy_active: false,
        }),
        getDerivativesOverview: vi.fn().mockResolvedValue(null),
        onDerivativesOverviewUpdated: vi.fn().mockResolvedValue(() => {}),
      };

      const { container, unmount } = render(
        <FuturesWorkspaceView
          bridge={bridge}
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

      const baseCanvas = container.querySelectorAll('canvas')[0] as HTMLCanvasElement;
      const baseSpy = getSpyForCanvas(baseCanvas);

      await waitFor(() => {
        expect(baseSpy.setTransformCalls.some((c) => c[0] === 1 && c[3] === 1)).toBe(true);
        expect(mockScaleListeners.length).toBeGreaterThan(0);
      });

      const transformsBefore = baseSpy.setTransformCalls.length;
      await act(async () => {
        for (const cb of mockScaleListeners) {
          cb({ payload: { scaleFactor: 2, size: { width: 1520, height: 840 } } });
        }
      });

      await waitFor(() => {
        expect(
          baseSpy.setTransformCalls.slice(transformsBefore).some((c) => c[0] === 2 && c[3] === 2),
        ).toBe(true);
      });

      // Next animation frame must NOT revert DPR back to 1 when window.devicePixelRatio still lags
      const transformsAfterScale = baseSpy.setTransformCalls.length;
      await act(async () => {
        await new Promise((r) => window.requestAnimationFrame(() => r(undefined)));
        await new Promise((r) => window.requestAnimationFrame(() => r(undefined)));
      });
      expect(
        baseSpy.setTransformCalls.slice(transformsAfterScale).some((c) => c[0] === 1 && c[3] === 1),
      ).toBe(false);

      unmount();
      expect(mockScaleUnlisten).toHaveBeenCalled();
    } finally {
      if (origDprDesc) Object.defineProperty(window, 'devicePixelRatio', origDprDesc);
    }
  }, 15000);
});
