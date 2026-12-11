import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../../bridge/client';
import type { BcmBridge, KlineBar } from '../../bridge/types';
import { FuturesWorkspaceView } from './FuturesWorkspaceView';

function createDpiSpyContext() {
  const setTransformCalls: Array<[number, number, number, number, number, number]> = [];
  const clearRectCalls: Array<[number, number, number, number]> = [];
  const fillRectCalls: Array<{ x: number; y: number; w: number; h: number; fillStyle: string }> = [];
  const drawOps: string[] = [];
  let currentFillStyle = '#000000';

  const ctx = {
    get fillStyle() {
      return currentFillStyle;
    },
    set fillStyle(val: string) {
      currentFillStyle = val;
    },
    strokeStyle: '#000000',
    lineWidth: 1,
    font: '11px Arial',
    textBaseline: 'alphabetic',
    setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
      setTransformCalls.push([a, b, c, d, e, f]);
      drawOps.push(`setTransform(${a},${d})`);
    },
    clearRect(x: number, y: number, w: number, h: number) {
      clearRectCalls.push([x, y, w, h]);
      drawOps.push(`clearRect(${w},${h})`);
    },
    fillRect(x: number, y: number, w: number, h: number) {
      fillRectCalls.push({ x, y, w, h, fillStyle: currentFillStyle });
      drawOps.push('fillRect');
    },
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    setLineDash: vi.fn(),
    roundRect: vi.fn(),
    measureText(text: string) {
      return { width: text.length * 6 };
    },
    fillText: vi.fn(),
  };

  return { ctx, setTransformCalls, clearRectCalls, fillRectCalls, drawOps };
}

function makeBars(count: number, startPrice = 95000): KlineBar[] {
  const baseMs = 1_800_000_000_000;
  return Array.from({ length: count }, (_, idx) => {
    const open = startPrice + Math.sin(idx * 0.35) * 400 + idx * 8;
    const delta = idx % 3 === 0 ? 45 : idx % 3 === 1 ? -18 : 12;
    const close = open + delta;
    return {
      open_time_ms: baseMs + idx * 900_000,
      close_time_ms: baseMs + (idx + 1) * 900_000 - 1,
      open,
      high: Math.max(open, close) + 12 + (idx % 5) * 4,
      low: Math.min(open, close) - 10 - (idx % 4) * 3,
      close,
      volume: 100 + idx,
      quote_volume: (100 + idx) * close,
      is_closed: true,
    };
  });
}

describe('FuturesWorkspaceView high-DPI Canvas & keyboard shortcuts (#242)', () => {
  it('scales both K-line canvases by clamped devicePixelRatio, calls setTransform, updates on DPI change, and avoids hover reallocations', async () => {
    const origDprDesc = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    const origMatchMedia = window.matchMedia;
    let currentDpr = 2;
    const mediaListeners = new Set<() => void>();

    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      get: () => currentDpr,
    });
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addEventListener: (_type: string, cb: () => void) => {
        mediaListeners.add(cb);
      },
      removeEventListener: (_type: string, cb: () => void) => {
        mediaListeners.delete(cb);
      },
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const baseCtx = createDpiSpyContext();
    const overlayCtx = createDpiSpyContext();
    let baseCanvasEl: HTMLCanvasElement | null = null;
    let overlayCanvasEl: HTMLCanvasElement | null = null;

    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(function (this: HTMLCanvasElement, contextId: string) {
        if (contextId !== '2d') return null;
        if (!baseCanvasEl || baseCanvasEl === this) {
          baseCanvasEl = this;
          return baseCtx.ctx as unknown as CanvasRenderingContext2D;
        }
        overlayCanvasEl = this;
        return overlayCtx.ctx as unknown as CanvasRenderingContext2D;
      });

    const rectSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 760,
      bottom: 430,
      width: 760,
      height: 430,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    try {
      const bridge = defaultBridge;
      const [settings, initialTicks, derivatives] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('BTCUSDT', '15m'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));

      const { unmount } = render(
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
        expect(baseCtx.setTransformCalls.some((c) => c[0] === 2 && c[3] === 2)).toBe(true);
        expect(overlayCtx.setTransformCalls.some((c) => c[0] === 2 && c[3] === 2)).toBe(true);
      });

      expect(baseCanvasEl).not.toBeNull();
      expect(overlayCanvasEl).not.toBeNull();
      expect(baseCanvasEl!.width).toBe(1520);
      expect(baseCanvasEl!.height).toBe(860);
      expect(overlayCanvasEl!.width).toBe(1520);
      expect(overlayCanvasEl!.height).toBe(860);

      // Verify exact clear order: reset identity -> clear full physical buffer -> apply DPR transform -> draw
      const firstSet2 = baseCtx.drawOps.indexOf('setTransform(2,2)');
      expect(firstSet2).toBeGreaterThanOrEqual(2);
      expect(baseCtx.drawOps.slice(firstSet2 - 2, firstSet2 + 1)).toEqual([
        'setTransform(1,1)',
        'clearRect(1520,860)',
        'setTransform(2,2)',
      ]);

      // Hover must NOT reallocate canvas buffers at 2x DPR
      const origWidthDesc = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width')!;
      const widthSets: number[] = [];
      Object.defineProperty(HTMLCanvasElement.prototype, 'width', {
        configurable: true,
        get() {
          return origWidthDesc.get!.call(this);
        },
        set(val: number) {
          widthSets.push(val);
          origWidthDesc.set!.call(this, val);
        },
      });
      try {
        await act(async () => {
          fireEvent.mouseMove(baseCanvasEl!, { clientX: 200, clientY: 160 });
        });
        await waitFor(() => {
          expect(overlayCtx.clearRectCalls.length).toBeGreaterThan(1);
        });
        expect(widthSets).toHaveLength(0);
      } finally {
        Object.defineProperty(HTMLCanvasElement.prototype, 'width', origWidthDesc);
      }

      // Fractional 1.5x DPR scales cleanly
      currentDpr = 1.5;
      await act(async () => {
        for (const cb of [...mediaListeners]) cb();
      });
      await waitFor(() => {
        expect(baseCanvasEl!.width).toBe(1140);
        expect(baseCanvasEl!.height).toBe(645);
        expect(baseCtx.setTransformCalls.some((c) => c[0] === 1.5 && c[3] === 1.5)).toBe(true);
      });

      // Invalid DPR (NaN) falls back safely to 1x
      currentDpr = Number.NaN;
      await act(async () => {
        for (const cb of [...mediaListeners]) cb();
      });
      await waitFor(() => {
        expect(baseCanvasEl!.width).toBe(760);
        expect(baseCanvasEl!.height).toBe(430);
      });

      // Runtime DPI change to 4x clamps to 3x (2280 x 1290) and updates both canvases
      baseCtx.setTransformCalls.length = 0;
      overlayCtx.setTransformCalls.length = 0;
      currentDpr = 4;
      await act(async () => {
        for (const cb of [...mediaListeners]) cb();
      });

      await waitFor(() => {
        expect(baseCanvasEl!.width).toBe(2280);
        expect(baseCanvasEl!.height).toBe(1290);
        expect(overlayCanvasEl!.width).toBe(2280);
        expect(overlayCanvasEl!.height).toBe(1290);
        expect(baseCtx.setTransformCalls.some((c) => c[0] === 3 && c[3] === 3)).toBe(true);
        expect(overlayCtx.setTransformCalls.some((c) => c[0] === 3 && c[3] === 3)).toBe(true);
      });

      unmount();
      expect(mediaListeners.size).toBe(0);
    } finally {
      if (origDprDesc) {
        Object.defineProperty(window, 'devicePixelRatio', origDprDesc);
      } else {
        delete (window as unknown as { devicePixelRatio?: number }).devicePixelRatio;
      }
      window.matchMedia = origMatchMedia;
      rectSpy.mockRestore();
      getContextSpy.mockRestore();
    }
  });

  it('supports /, Escape, ArrowLeft/ArrowRight pan, and +/- zoom shortcuts while ignoring inputs and open modals', async () => {
    const user = userEvent.setup();
    const baseCtx = createDpiSpyContext();
    const overlayCtx = createDpiSpyContext();
    let firstCanvas: HTMLCanvasElement | null = null;
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(function (this: HTMLCanvasElement, contextId: string) {
        if (contextId !== '2d') return null;
        if (!firstCanvas || firstCanvas === this) {
          firstCanvas = this;
          return baseCtx.ctx as unknown as CanvasRenderingContext2D;
        }
        return overlayCtx.ctx as unknown as CanvasRenderingContext2D;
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
        getFuturesMarketSnapshot: vi.fn().mockResolvedValue({
          ...baseSnap,
          klines: bars,
        }),
      };

      const countCandlesInLatestBaseFrame = () => {
        let lastClear = -1;
        for (let i = baseCtx.fillRectCalls.length - 1; i >= 0; i -= 1) {
          const r = baseCtx.fillRectCalls[i];
          if (r.x === 0 && r.y === 0 && r.w >= 700 && r.h >= 400) {
            lastClear = i;
            break;
          }
        }
        const frame = lastClear >= 0 ? baseCtx.fillRectCalls.slice(lastClear) : baseCtx.fillRectCalls;
        return frame.filter(
          (r) => (r.fillStyle === '#0ECB81' || r.fillStyle === '#F6465D') && r.w >= 2 && r.w <= 14,
        ).length;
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

      // Default visibleCount = 80
      await waitFor(() => {
        expect(countCandlesInLatestBaseFrame()).toBe(80);
      });

      const searchInput = screen.getByPlaceholderText('搜合约 SUIUSDT') as HTMLInputElement;
      expect(document.activeElement).not.toBe(searchInput);

      // 1) Press '/' -> focuses search input; Escape blurs it
      await user.keyboard('/');
      expect(document.activeElement).toBe(searchInput);

      // Typing '+' / '-' / ArrowLeft inside search input must NOT change visibleCount or pan
      fireEvent.keyDown(searchInput, { key: '+' });
      fireEvent.keyDown(searchInput, { key: 'ArrowLeft' });
      await new Promise((r) => setTimeout(r, 40));
      expect(countCandlesInLatestBaseFrame()).toBe(80);

      fireEvent.keyDown(searchInput, { key: 'Escape' });
      expect(document.activeElement).not.toBe(searchInput);

      // 2) Press '+' -> zooms in (visibleCount: 80 -> 70)
      fireEvent.keyDown(window, { key: '+' });
      await waitFor(() => {
        expect(countCandlesInLatestBaseFrame()).toBe(70);
      });

      // 3) Press '-' -> zooms out (visibleCount: 70 -> 80)
      fireEvent.keyDown(window, { key: '-' });
      await waitFor(() => {
        expect(countCandlesInLatestBaseFrame()).toBe(80);
      });

      // 4) Focus chart container -> Home jumps to earlier bars; End returns to latest bar
      const getCandleSignature = () => {
        let lastClear = -1;
        for (let i = baseCtx.fillRectCalls.length - 1; i >= 0; i -= 1) {
          const r = baseCtx.fillRectCalls[i];
          if (r.x === 0 && r.y === 0 && r.w >= 700 && r.h >= 400) {
            lastClear = i;
            break;
          }
        }
        const frame = lastClear >= 0 ? baseCtx.fillRectCalls.slice(lastClear) : baseCtx.fillRectCalls;
        return frame
          .filter((r) => (r.fillStyle === '#0ECB81' || r.fillStyle === '#F6465D') && r.w >= 2)
          .map((r) => `${r.fillStyle}:${r.y.toFixed(2)}:${r.h.toFixed(2)}`);
      };
      const initialSignature = getCandleSignature();

      const chartContainer = screen.getByRole('application', { name: /K 线图/ });
      chartContainer.focus();
      expect(chartContainer).toHaveFocus();

      fireEvent.keyDown(chartContainer, { key: 'Home' });
      await waitFor(() => {
        expect(getCandleSignature()).not.toEqual(initialSignature);
      });

      fireEvent.keyDown(chartContainer, { key: 'End' });
      await waitFor(() => {
        expect(getCandleSignature()).toEqual(initialSignature);
      });

      // 5) Pan left (Home) then zoom out clamps stale panOffset so subsequent zoom-in stays at latest edge
      fireEvent.keyDown(chartContainer, { key: 'Home' });
      await waitFor(() => {
        expect(getCandleSignature()).not.toEqual(initialSignature);
      });
      for (let i = 0; i < 4; i += 1) {
        fireEvent.keyDown(window, { key: '-' });
      }
      await waitFor(() => {
        expect(countCandlesInLatestBaseFrame()).toBe(120);
      });
      for (let i = 0; i < 4; i += 1) {
        fireEvent.keyDown(window, { key: '+' });
      }
      await waitFor(() => {
        expect(countCandlesInLatestBaseFrame()).toBe(80);
      });
      expect(getCandleSignature()).toEqual(initialSignature);

      // 6) Ctrl/Meta modifier combos and open modals/drawers block shortcuts
      fireEvent.keyDown(window, { key: '/', ctrlKey: true });
      expect(document.activeElement).not.toBe(searchInput);

      const mockDialog = document.createElement('div');
      mockDialog.setAttribute('role', 'dialog');
      document.body.append(mockDialog);
      try {
        fireEvent.keyDown(window, { key: '/' });
        expect(document.activeElement).not.toBe(searchInput);
      } finally {
        mockDialog.remove();
      }

      document.documentElement.classList.add('bn-drawer-open');
      try {
        fireEvent.keyDown(window, { key: '/' });
        expect(document.activeElement).not.toBe(searchInput);
      } finally {
        document.documentElement.classList.remove('bn-drawer-open');
      }
    } finally {
      getContextSpy.mockRestore();
    }
  }, 15000);

  it('applies .num to numeric controls/tabs, .num-col to watched position numeric columns, and aligned canvas font stack (#295)', async () => {
    const baseCtx = createDpiSpyContext();
    const fontAssignments: string[] = [];
    const trackedCtx = {
      ...baseCtx.ctx,
      get font() {
        return baseCtx.ctx.font;
      },
      set font(val: string) {
        baseCtx.ctx.font = val;
        fontAssignments.push(val);
      },
    };
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (trackedCtx as unknown as CanvasRenderingContext2D) : null,
      );
    const rectSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 760,
      bottom: 430,
      width: 760,
      height: 430,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    try {
      const bridge = defaultBridge;
      const [settings, initialTicks, derivatives] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('BTCUSDT', '15m'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
      const snap = await bridge.getTraderSnapshot('demo-leader-1');
      const pid = snap.portfolio_id;

      const { container } = render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[]}
          watchedTraders={[
            {
              portfolio_id: pid,
              nickname: snap.nickname,
              avatar_url: null,
              tier: 'VipSubSecond',
              alerts_enabled: true,
              phone_call_enabled: true,
              added_at_ms: Date.now(),
            },
          ]}
          traderSnapshots={{ [pid]: snap }}
          benchmarkTraderId={pid}
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={derivatives}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="watched_positions"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(fontAssignments.length).toBeGreaterThan(0);
      });
      expect(fontAssignments.some((f) => f.includes('BinanceNova') && f.includes('Inter'))).toBe(true);
      expect(fontAssignments.some((f) => /^\d+px Arial$/.test(f))).toBe(false);

      expect(screen.getByRole('combobox', { name: '盘口聚合精度' })).toHaveClass('num');
      expect(screen.getByRole('combobox', { name: '对标带单员' })).toHaveClass('num');
      const numericTabs = Array.from(
        container.querySelectorAll('.f-bottom-panel [role="tab"], .chart-tf-bar [role="tab"]'),
      );
      expect(numericTabs.length).toBeGreaterThanOrEqual(9);
      for (const tab of numericTabs) {
        expect(tab).toHaveClass('num');
      }

      const posTable = container.querySelector('.f-bottom-panel table.bn-tbl');
      if (posTable) {
        const headers = Array.from(posTable.querySelectorAll('thead th'));
        // 持仓数量 (3), 开仓均价 (4), 标记价格 (5), 未实现盈亏 (6)
        for (const idx of [3, 4, 5, 6]) {
          expect(headers[idx]).toHaveClass('num-col');
        }
      }
    } finally {
      getContextSpy.mockRestore();
      rectSpy.mockRestore();
    }
  }, 15000);

  it('does not hijack End/Home/arrows/digits on table rows or buttons and renders 图表 as non-focusable span (#491)', async () => {
    const baseCtx = createDpiSpyContext();
    const overlayCtx = createDpiSpyContext();
    let firstCanvas: HTMLCanvasElement | null = null;
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(function (this: HTMLCanvasElement, contextId: string) {
        if (contextId !== '2d') return null;
        if (!firstCanvas || firstCanvas === this) {
          firstCanvas = this;
          return baseCtx.ctx as unknown as CanvasRenderingContext2D;
        }
        return overlayCtx.ctx as unknown as CanvasRenderingContext2D;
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
        getFuturesMarketSnapshot: vi.fn().mockResolvedValue({
          ...baseSnap,
          klines: bars,
        }),
      };

      const getCandleSignature = () => {
        let lastClear = -1;
        for (let i = baseCtx.fillRectCalls.length - 1; i >= 0; i -= 1) {
          const r = baseCtx.fillRectCalls[i];
          if (r.x === 0 && r.y === 0 && r.w >= 700 && r.h >= 400) {
            lastClear = i;
            break;
          }
        }
        const frame = lastClear >= 0 ? baseCtx.fillRectCalls.slice(lastClear) : baseCtx.fillRectCalls;
        return frame
          .filter((r) => (r.fillStyle === '#0ECB81' || r.fillStyle === '#F6465D') && r.w >= 2)
          .map((r) => `${r.fillStyle}:${r.y.toFixed(2)}:${r.h.toFixed(2)}`);
      };

      render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickMap={tickMap}
          alertHistory={[
            {
              event: {
                id: 'alert-491',
                category: 'TraderAction',
                severity: 'Important',
                cooldown_key: 'k-491',
                title: '开仓 ETHUSDT',
                summary: '测试行焦点',
                symbol: 'ETHUSDT',
                timestamp_ms: Date.now(),
              },
              delivered_channels: ['Toast'],
            },
          ]}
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
        expect(getCandleSignature().length).toBe(80);
      });

      // Pseudo-button "图表" must be a plain <span>, not a <button>
      expect(screen.queryByRole('button', { name: '图表' })).not.toBeInTheDocument();
      const chartLabel = screen.getByText('图表');
      expect(chartLabel.tagName).toBe('SPAN');

      const initialSig = getCandleSignature();
      // Focus chart container and jump left (Home) so panOffset > 0
      const chartContainer = screen.getByRole('application', { name: /K 线图/ });
      chartContainer.focus();
      fireEvent.keyDown(chartContainer, { key: 'Home' });
      await waitFor(() => {
        expect(getCandleSignature()).not.toEqual(initialSig);
      });
      const pannedSig = getCandleSignature();

      // Focusing an interactive table row (<tr tabIndex={0}>) must prevent End/Home/ArrowRight/+/'1' from hijacking chart
      const row = screen.getByLabelText('切换至 ETHUSDT K线');
      row.focus();
      expect(row).toHaveFocus();
      for (const key of ['End', 'Home', 'ArrowRight', '+', '1']) {
        fireEvent.keyDown(row, { key });
      }
      await new Promise((r) => setTimeout(r, 40));
      expect(getCandleSignature()).toEqual(pannedSig);
      expect(screen.getByRole('tab', { name: '15m' })).toHaveAttribute('aria-selected', 'true');

      // Focusing a regular button must also prevent End/Home/1 from hijacking chart
      const dataNavBtn = screen.getByRole('button', { name: '查看数据与异动' });
      dataNavBtn.focus();
      for (const key of ['End', 'ArrowRight', '1']) {
        fireEvent.keyDown(dataNavBtn, { key });
      }
      await new Promise((r) => setTimeout(r, 40));
      expect(getCandleSignature()).toEqual(pannedSig);
      expect(screen.getByRole('tab', { name: '15m' })).toHaveAttribute('aria-selected', 'true');
    } finally {
      getContextSpy.mockRestore();
    }
  }, 15000);

  it('supports focusable K-line container crosshair cursor stepping, Home/End, C/M toggles, [/] cycling, Ctrl+K, and Esc clear (#491)', async () => {
    const user = userEvent.setup();
    const baseCtx = createDpiSpyContext();
    const overlayCtx = createDpiSpyContext();
    let firstCanvas: HTMLCanvasElement | null = null;
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(function (this: HTMLCanvasElement, contextId: string) {
        if (contextId !== '2d') return null;
        if (!firstCanvas || firstCanvas === this) {
          firstCanvas = this;
          return baseCtx.ctx as unknown as CanvasRenderingContext2D;
        }
        return overlayCtx.ctx as unknown as CanvasRenderingContext2D;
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
        getFuturesMarketSnapshot: vi.fn().mockResolvedValue({
          ...baseSnap,
          klines: bars,
        }),
      };
      const onChangeSymbol = vi.fn();

      const getCandleSignature = () => {
        let lastClear = -1;
        for (let i = baseCtx.fillRectCalls.length - 1; i >= 0; i -= 1) {
          const r = baseCtx.fillRectCalls[i];
          if (r.x === 0 && r.y === 0 && r.w >= 700 && r.h >= 400) {
            lastClear = i;
            break;
          }
        }
        const frame = lastClear >= 0 ? baseCtx.fillRectCalls.slice(lastClear) : baseCtx.fillRectCalls;
        return frame
          .filter((r) => (r.fillStyle === '#0ECB81' || r.fillStyle === '#F6465D') && r.w >= 2)
          .map((r) => `${r.fillStyle}:${r.y.toFixed(2)}:${r.h.toFixed(2)}`);
      };

      const { container } = render(
        <FuturesWorkspaceView
          bridge={bridge}
          settings={settings}
          activeSymbol="BTCUSDT"
          onChangeSymbol={onChangeSymbol}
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
        expect(getCandleSignature().length).toBe(80);
      });

      const chartContainer = screen.getByRole('application', { name: /K 线图/ });
      expect(chartContainer).toHaveAttribute('tabindex', '0');

      const fmtOpen = (v: number) =>
        v.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      const latestOpenText = fmtOpen(bars[bars.length - 1].open);
      const prevOpenText = fmtOpen(bars[bars.length - 2].open);
      const oldestOpenText = fmtOpen(bars[0].open);
      const hud = () => container.querySelector('.ohlc-overlay') as HTMLElement;
      expect(hud().textContent).toContain(latestOpenText);

      // Focus chart container and step crosshair cursor left twice -> updates OHLCV HUD and draws crosshair
      chartContainer.focus();
      expect(chartContainer).toHaveFocus();
      const overlayRectsBefore = overlayCtx.fillRectCalls.length;
      await user.keyboard('{ArrowLeft}');
      expect(hud().textContent).toContain(latestOpenText);
      await waitFor(() => {
        expect(overlayCtx.fillRectCalls.length).toBeGreaterThan(overlayRectsBefore);
      });
      await user.keyboard('{ArrowLeft}');
      expect(hud().textContent).toContain(prevOpenText);

      // Step right back to latest bar, then Escape dismisses cursor
      await user.keyboard('{ArrowRight}');
      expect(hud().textContent).toContain(latestOpenText);
      await user.keyboard('{Escape}');

      // Home jumps to oldest bars; End returns to latest bars
      const latestSig = getCandleSignature();
      await user.keyboard('{Home}');
      await waitFor(() => {
        expect(getCandleSignature()).not.toEqual(latestSig);
      });
      await user.keyboard('{ArrowRight}');
      expect(hud().textContent).toContain(oldestOpenText);
      await user.keyboard('{End}');
      await waitFor(() => {
        expect(getCandleSignature()).toEqual(latestSig);
      });

      // 'c' toggles crosshair; 'm' toggles MA lines
      const crosshairBtn = screen.getByRole('button', { name: '切换十字准星' });
      const maBtn = screen.getByRole('button', { name: '切换均线显示' });
      expect(crosshairBtn).toHaveAttribute('aria-pressed', 'true');
      expect(maBtn).toHaveAttribute('aria-pressed', 'true');
      await user.keyboard('c');
      expect(crosshairBtn).toHaveAttribute('aria-pressed', 'false');
      await user.keyboard('m');
      expect(maBtn).toHaveAttribute('aria-pressed', 'false');
      await user.keyboard('c');
      await user.keyboard('m');
      expect(crosshairBtn).toHaveAttribute('aria-pressed', 'true');
      expect(maBtn).toHaveAttribute('aria-pressed', 'true');

      // '[' and ']' cycle quick/monitored symbols
      await user.keyboard(']');
      expect(onChangeSymbol).toHaveBeenLastCalledWith('ETHUSDT');
      await user.keyboard('[[');
      expect(onChangeSymbol).toHaveBeenLastCalledWith('SUIUSDT');

      // Ctrl+K focuses symbol search even when focus is on a button, and Escape clears invalid input + error + blurs
      const dataNavBtn = screen.getByRole('button', { name: '查看数据与异动' });
      dataNavBtn.focus();
      const searchInput = screen.getByPlaceholderText('搜合约 SUIUSDT') as HTMLInputElement;
      fireEvent.keyDown(dataNavBtn, { key: 'k', ctrlKey: true });
      expect(searchInput).toHaveFocus();

      await user.type(searchInput, 'INVALID!!{Enter}');
      expect(screen.getByRole('alert')).toBeInTheDocument();
      await user.keyboard('{Escape}');
      expect(searchInput.value).toBe('');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(searchInput).toHaveFocus();
      await user.keyboard('{Escape}');
      expect(searchInput).not.toHaveFocus();

      // Symbol search input enforces maxLength=32 and truncates oversized pasted text (#535)
      expect(searchInput.maxLength).toBe(32);
      fireEvent.change(searchInput, { target: { value: `BTC${'X'.repeat(200)}` } });
      expect(searchInput.value).toBe(`BTC${'X'.repeat(29)}`);
      expect(searchInput.value.length).toBe(32);
    } finally {
      getContextSpy.mockRestore();
    }
  }, 15000);

  it('does not hijack unfocused ArrowLeft/ArrowRight/Home/End, supports progressive Escape on datalist search, and exposes aria-keyshortcuts (#612)', async () => {
    const user = userEvent.setup();
    const baseCtx = createDpiSpyContext();
    const overlayCtx = createDpiSpyContext();
    let firstCanvas: HTMLCanvasElement | null = null;
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(function (this: HTMLCanvasElement, contextId: string) {
        if (contextId !== '2d') return null;
        if (!firstCanvas || firstCanvas === this) {
          firstCanvas = this;
          return baseCtx.ctx as unknown as CanvasRenderingContext2D;
        }
        return overlayCtx.ctx as unknown as CanvasRenderingContext2D;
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
        getFuturesMarketSnapshot: vi.fn().mockResolvedValue({
          ...baseSnap,
          klines: bars,
        }),
      };

      const getCandleSignature = () => {
        let lastClear = -1;
        for (let i = baseCtx.fillRectCalls.length - 1; i >= 0; i -= 1) {
          const r = baseCtx.fillRectCalls[i];
          if (r.x === 0 && r.y === 0 && r.w >= 700 && r.h >= 400) {
            lastClear = i;
            break;
          }
        }
        const frame = lastClear >= 0 ? baseCtx.fillRectCalls.slice(lastClear) : baseCtx.fillRectCalls;
        return frame
          .filter((r) => (r.fillStyle === '#0ECB81' || r.fillStyle === '#F6465D') && r.w >= 2)
          .map((r) => `${r.fillStyle}:${r.y.toFixed(2)}:${r.h.toFixed(2)}`);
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
        expect(getCandleSignature().length).toBe(80);
      });
      const latestSig = getCandleSignature();

      // 1) Unfocused ArrowLeft / ArrowRight / Home / End must NOT call preventDefault() or pan chart
      for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) {
        const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        act(() => {
          window.dispatchEvent(ev);
        });
        expect(ev.defaultPrevented).toBe(false);
      }
      await new Promise((r) => setTimeout(r, 40));
      expect(getCandleSignature()).toEqual(latestSig);

      // 2) Focusing chart container enables Home/End/ArrowLeft/ArrowRight with preventDefault()
      const chartContainer = screen.getByRole('application', { name: /K 线图/ });
      chartContainer.focus();
      expect(chartContainer).toHaveFocus();
      const focusedHome = new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true });
      act(() => {
        chartContainer.dispatchEvent(focusedHome);
      });
      expect(focusedHome.defaultPrevented).toBe(true);
      await waitFor(() => {
        expect(getCandleSignature()).not.toEqual(latestSig);
      });

      const focusedEnd = new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true });
      act(() => {
        chartContainer.dispatchEvent(focusedEnd);
      });
      expect(focusedEnd.defaultPrevented).toBe(true);
      await waitFor(() => {
        expect(getCandleSignature()).toEqual(latestSig);
      });

      // 3) Progressive Escape on datalist search input: 1st Esc clears value/error & keeps focus; 2nd Esc blurs
      const searchInput = screen.getByPlaceholderText('搜合约 SUIUSDT') as HTMLInputElement;
      searchInput.focus();
      await user.type(searchInput, 'INVALID!!{Enter}');
      expect(screen.getByRole('alert')).toBeInTheDocument();

      await user.keyboard('{Escape}');
      expect(searchInput.value).toBe('');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(searchInput).toHaveFocus();

      await user.keyboard('{Escape}');
      expect(searchInput).not.toHaveFocus();

      // 4) aria-keyshortcuts on K-line timeframe tabs (1-6) and DrawBarIcons (C/M/+/-/0)
      const tfIntervals = ['1m', '5m', '15m', '1h', '4h', '1d'];
      tfIntervals.forEach((tf, idx) => {
        expect(screen.getByRole('tab', { name: tf })).toHaveAttribute('aria-keyshortcuts', String(idx + 1));
      });
      expect(screen.getByRole('button', { name: '切换十字准星' })).toHaveAttribute('aria-keyshortcuts', 'c');
      expect(screen.getByRole('button', { name: '切换均线显示' })).toHaveAttribute('aria-keyshortcuts', 'm');
      expect(screen.getByRole('button', { name: '放大 K 线' })).toHaveAttribute('aria-keyshortcuts', '= Plus');
      expect(screen.getByRole('button', { name: '缩小 K 线' })).toHaveAttribute('aria-keyshortcuts', '-');
      expect(screen.getByRole('button', { name: '回到最新' })).toHaveAttribute('aria-keyshortcuts', '0');
    } finally {
      getContextSpy.mockRestore();
    }
  }, 15000);
});
