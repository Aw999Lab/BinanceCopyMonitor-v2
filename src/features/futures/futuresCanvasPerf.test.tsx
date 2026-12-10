import { Profiler } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { defaultBridge } from '../../bridge/client';
import type {
  BcmBridge,
  FuturesKlineUpdate,
  FuturesMarkPriceUpdate,
  OrderBookSnapshot,
  TickerTick,
  TraderFullSnapshot,
} from '../../bridge/types';
import * as copySizing from './copySizing';
import { FuturesWorkspaceView } from './FuturesWorkspaceView';

function createCanvasSpyHarness() {
  const fillRectCalls: { x: number; y: number; w: number; h: number; fillStyle: string }[] = [];
  const clearRectCalls: { x: number; y: number; w: number; h: number }[] = [];
  const strokeCalls: { dash: number[] }[] = [];
  let currentFillStyle = '#000000';
  let currentDash: number[] = [];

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
    clearRect(x: number, y: number, w: number, h: number) {
      clearRectCalls.push({ x, y, w, h });
    },
    fillRect(x: number, y: number, w: number, h: number) {
      fillRectCalls.push({ x, y, w, h, fillStyle: currentFillStyle });
    },
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke() {
      strokeCalls.push({ dash: [...currentDash] });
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
    fillText: vi.fn(),
  };

  return { ctx, fillRectCalls, clearRectCalls, strokeCalls };
}

describe('Futures K-line canvas allocation & hover/tick redraw isolation (#124)', () => {
  it('avoids reallocating canvas dimensions and avoids redrawing candlesticks on hover or ticker-only updates', async () => {
    const harness = createCanvasSpyHarness();
    const origWidthDesc = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width')!;
    const origHeightDesc = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'height')!;
    const widthSetCalls: number[] = [];
    const heightSetCalls: number[] = [];
    let getContextSpy: { mockRestore: () => void } | undefined;
    let rectSpy: { mockRestore: () => void } | undefined;

    let tickerCb: ((ticks: TickerTick[]) => void) | null = null;
    let klineCb: ((upd: FuturesKlineUpdate) => void) | null = null;
    const bridge: BcmBridge = {
      ...defaultBridge,
      onTickerBatch: vi.fn().mockImplementation((cb) => {
        tickerCb = cb;
        return Promise.resolve(() => {});
      }),
      onFuturesKlineUpdate: vi.fn().mockImplementation((cb) => {
        klineCb = cb;
        return Promise.resolve(() => {});
      }),
    };

    try {
      getContextSpy = vi
        .spyOn(HTMLCanvasElement.prototype, 'getContext')
        .mockImplementation((contextId: string) =>
          contextId === '2d' ? (harness.ctx as unknown as CanvasRenderingContext2D) : null,
        );
      rectSpy = vi
        .spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect')
        .mockReturnValue({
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

      Object.defineProperty(HTMLCanvasElement.prototype, 'width', {
        configurable: true,
        get() {
          return origWidthDesc.get!.call(this);
        },
        set(val: number) {
          widthSetCalls.push(val);
          origWidthDesc.set!.call(this, val);
        },
      });
      Object.defineProperty(HTMLCanvasElement.prototype, 'height', {
        configurable: true,
        get() {
          return origHeightDesc.get!.call(this);
        },
        set(val: number) {
          heightSetCalls.push(val);
          origHeightDesc.set!.call(this, val);
        },
      });

      const { container } = render(<App bridge={bridge} />);

      const countCandleRects = () =>
        harness.fillRectCalls.filter(
          (r) =>
            (r.fillStyle === '#0ECB81' || r.fillStyle === '#F6465D') &&
            r.w >= 2 &&
            r.w <= 14 &&
            r.x < 688,
        ).length;

      // Overlays default to OFF; opt in so perf test also covers active overlay redraw isolation
      await waitFor(() => {
        expect(countCandleRects()).toBeGreaterThan(5);
      }, { timeout: 5000 });
      const traderToggle = container.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
      if (traderToggle && !traderToggle.checked) {
        fireEvent.click(traderToggle);
      }
      const allChecks = Array.from(container.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
      const liqToggle = allChecks.find((cb) => cb.closest('label')?.textContent?.includes('CoinGlass'));
      if (liqToggle && !liqToggle.checked) {
        fireEvent.click(liqToggle);
      }
      await waitFor(
        () => {
          expect(countCandleRects()).toBeGreaterThan(5);
          expect(container.textContent).toContain('[鎏渊]');
          expect(container.textContent).toContain('100x 空头强平磁吸区');
        },
        { timeout: 5000 },
      );
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 60));
      });

      const canvas = container.querySelector('canvas');
      expect(canvas).toBeTruthy();

      // Clear counters after initial layout & draw
      widthSetCalls.length = 0;
      heightSetCalls.length = 0;
      harness.fillRectCalls.length = 0;
      harness.strokeCalls.length = 0;

      // 1) Move crosshair multiple times across canvas
      await act(async () => {
        fireEvent.mouseMove(canvas!, { clientX: 160, clientY: 140 });
        fireEvent.mouseMove(canvas!, { clientX: 240, clientY: 180 });
        fireEvent.mouseMove(canvas!, { clientX: 320, clientY: 220 });
      });

      await waitFor(
        () => {
          expect(
            harness.strokeCalls.some((s) => s.dash.length === 2 && s.dash[0] === 4 && s.dash[1] === 4),
          ).toBe(true);
        },
        { timeout: 3000 },
      );

      expect(widthSetCalls).toHaveLength(0);
      expect(heightSetCalls).toHaveLength(0);
      expect(countCandleRects()).toBe(0);

      // 2) Push ticker-batch refPrice updates (250ms 4Hz stream) without changing klines
      harness.fillRectCalls.length = 0;
      harness.clearRectCalls.length = 0;
      await act(async () => {
        for (let i = 1; i <= 4; i += 1) {
          tickerCb?.([
            {
              symbol: 'BTCUSDT',
              last_price: 96500 + i * 10,
              open_price: 93000,
              high_price: 96880,
              low_price: 93150,
              quote_volume: 1_950_000_000,
              event_time_ms: 1_800_000_000_000 + i * 250,
            },
          ]);
        }
      });

      await waitFor(
        () => {
          expect(harness.clearRectCalls.length).toBeGreaterThan(0);
        },
        { timeout: 3000 },
      );

      expect(widthSetCalls).toHaveLength(0);
      expect(heightSetCalls).toHaveLength(0);
      expect(countCandleRects()).toBe(0);

      // 3) Actual kline update redraws candlesticks STILL without reallocating canvas width/height
      harness.fillRectCalls.length = 0;
      await act(async () => {
        klineCb?.({
          symbol: 'BTCUSDT',
          interval: '15m',
          bar: {
            open_time_ms: 1_800_000_900_000,
            close_time_ms: 1_800_001_799_999,
            open: 96500,
            high: 96700,
            low: 96450,
            close: 96650,
            volume: 420,
            quote_volume: 40_593_000,
            is_closed: false,
          },
        });
      });

      await waitFor(
        () => {
          expect(countCandleRects()).toBeGreaterThan(5);
        },
        { timeout: 3000 },
      );

      expect(widthSetCalls).toHaveLength(0);
      expect(heightSetCalls).toHaveLength(0);
    } finally {
      Object.defineProperty(HTMLCanvasElement.prototype, 'width', origWidthDesc);
      Object.defineProperty(HTMLCanvasElement.prototype, 'height', origHeightDesc);
      rectSpy?.mockRestore();
      getContextSpy?.mockRestore();
    }
  }, 15000);

  it('isolates 10Hz depth frames from FuturesWorkspaceView root/sizer and avoids K-line canvas redraws on unrelated trader/markPrice ticks (#420)', async () => {
    const harness = createCanvasSpyHarness();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (harness.ctx as unknown as CanvasRenderingContext2D) : null,
      );
    const evalSpy = vi.spyOn(copySizing, 'evaluateEntryPriceDiff');
    const rootRenderSpy = vi.spyOn(copySizing, 'computeSymbolEffectiveLeverage');

    try {
      const [settings, initialTicks, derivatives, baseTraderSnap, watchedList] = await Promise.all([
        defaultBridge.getSettings(),
        defaultBridge.getInitialTicks(),
        defaultBridge.getDerivativesOverview('BTCUSDT', '5m'),
        defaultBridge.getTraderSnapshot('5108371059752839168', '30D'),
        defaultBridge.listWatchedTraders(),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
      const baseWatched = watchedList[0];

      let depthCb: ((ob: OrderBookSnapshot) => void) | null = null;
      let markCb: ((mp: FuturesMarkPriceUpdate) => void) | null = null;
      const bridge: BcmBridge = {
        ...defaultBridge,
        onFuturesDepthUpdate: vi.fn().mockImplementation((cb) => {
          depthCb = cb;
          return Promise.resolve(() => {});
        }),
        onFuturesMarkPriceUpdate: vi.fn().mockImplementation((cb) => {
          markCb = cb;
          return Promise.resolve(() => {});
        }),
      };

      const btcTraderSnap: TraderFullSnapshot = {
        ...baseTraderSnap,
        portfolio_id: 'p-btc',
        nickname: '主标测试',
        margin_balance_usdt: 50_000,
        leverage_summary: {
          ...baseTraderSnap.leverage_summary,
          effective_leverage: 2,
        },
        positions: [
          {
            symbol: 'BTCUSDT',
            side: 'Long',
            qty: 1,
            entry_price: 95_000,
            mark_price: 96_400,
            unrealized_pnl: 1_400,
            roe_pct: 14,
            leverage: 10,
            leverage_inferred: false,
            is_hidden_penetrated: false,
          },
        ],
      };

      const ethTraderSnap: TraderFullSnapshot = {
        ...btcTraderSnap,
        portfolio_id: 'p-eth',
        nickname: '异标带单员',
        positions: [
          {
            symbol: 'ETHUSDT',
            side: 'Short',
            qty: 10,
            entry_price: 3_600,
            mark_price: 3_550,
            unrealized_pnl: 500,
            roe_pct: 10,
            leverage: 10,
            leverage_inferred: false,
            is_hidden_penetrated: false,
          },
        ],
      };

      const commits: string[] = [];
      const baseProps = {
        bridge,
        settings,
        activeSymbol: 'BTCUSDT',
        onChangeSymbol: vi.fn(),
        tickMap,
        alertHistory: [],
        watchedTraders: [
          {
            ...baseWatched,
            portfolio_id: 'p-btc',
            nickname: '主标测试',
          },
          {
            ...baseWatched,
            portfolio_id: 'p-eth',
            nickname: '异标带单员',
          },
        ],
        traderSnapshots: { 'p-btc': btcTraderSnap, 'p-eth': ethTraderSnap },
        benchmarkTraderId: 'p-btc',
        onChangeBenchmarkTrader: vi.fn(),
        elfAnomalies: [],
        btcDerivatives: derivatives,
        onBtcDerivativesLoaded: vi.fn(),
        bottomTab: 'alerts' as const,
        onChangeBottomTab: vi.fn(),
        onNavigateCopy: vi.fn(),
        onNavigateData: vi.fn(),
        onOpenDrawer: vi.fn(),
        getCachedDerivatives: () => ({ overview: derivatives, updatedAtMs: Date.now() }),
      };

      const { container, rerender } = render(
        <Profiler id="futures-root" onRender={(_id, phase) => commits.push(phase)}>
          <FuturesWorkspaceView {...baseProps} />
        </Profiler>,
      );

      const countCandleRects = () =>
        harness.fillRectCalls.filter(
          (r) =>
            (r.fillStyle === '#0ECB81' || r.fillStyle === '#F6465D') &&
            r.w >= 2 &&
            r.w <= 14 &&
            r.x < 688,
        ).length;

      await waitFor(() => {
        expect(countCandleRects()).toBeGreaterThan(5);
      }, { timeout: 5000 });

      // Enable trader overlay so we also test traderOverlayLines stabilization
      const traderCb = screen.getByLabelText('带单员均价与强平线') as HTMLInputElement;
      if (!traderCb.checked) fireEvent.click(traderCb);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 60));
      });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 80));
      });

      const evalsBeforeDepth = evalSpy.mock.calls.length;
      const rendersBeforeDepth = rootRenderSpy.mock.calls.length;

      // 1) 10Hz orderbook depth updates must update the orderbook DOM WITHOUT rendering FuturesWorkspaceView root or MemoCopySizerColumn
      for (let i = 1; i <= 5; i += 1) {
        await act(async () => {
          depthCb?.({
            symbol: 'BTCUSDT',
            bids: [{ price: 96111.1 + i, qty: 2.5, total: 2.5 }],
            asks: [{ price: 96222.2 + i, qty: 1.5, total: 1.5 }],
            updated_at_ms: Date.now() + i * 100,
          });
        });
      }

      expect(screen.getByText('96,116.1')).toBeInTheDocument();
      expect(rootRenderSpy.mock.calls.length).toBe(rendersBeforeDepth);
      expect(evalSpy.mock.calls.length).toBe(evalsBeforeDepth);

      // 2) Crosshair mouse move must not re-evaluate entryDiffList
      const canvas = container.querySelector('canvas');
      expect(canvas).toBeTruthy();
      const evalsBeforeHover = evalSpy.mock.calls.length;
      await act(async () => {
        fireEvent.mouseMove(canvas!, { clientX: 200, clientY: 160 });
      });
      expect(evalSpy.mock.calls.length).toBe(evalsBeforeHover);

      // 3) Unrelated trader (p-eth on ETHUSDT) snapshot update & 1s markPrice tick must NOT trigger full candlestick redraw
      harness.fillRectCalls.length = 0;
      await act(async () => {
        rerender(
          <Profiler id="futures-root" onRender={(_id, phase) => commits.push(phase)}>
            <FuturesWorkspaceView
              {...baseProps}
              traderSnapshots={{
                'p-btc': btcTraderSnap,
                'p-eth': {
                  ...ethTraderSnap,
                  fetched_at_ms: Date.now() + 1000,
                  positions: [
                    {
                      ...ethTraderSnap.positions[0],
                      entry_price: 3_620,
                      unrealized_pnl: 800,
                    },
                  ],
                },
              }}
            />
          </Profiler>,
        );
        markCb?.({
          symbol: 'BTCUSDT',
          mark_price: 96450,
          index_price: 96440,
          funding_rate_pct: 0.01,
          next_funding_time_ms: Date.now() + 3600_000,
          event_time_ms: Date.now(),
        });
        await new Promise((r) => setTimeout(r, 60));
      });

      expect(countCandleRects()).toBe(0);
    } finally {
      rootRenderSpy.mockRestore();
      evalSpy.mockRestore();
      getContextSpy.mockRestore();
    }
  }, 15000);
});
