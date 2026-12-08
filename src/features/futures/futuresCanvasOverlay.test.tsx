import { act, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FuturesWorkspaceView } from './FuturesWorkspaceView';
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

function createRecordingCanvas2dContext() {
  const textCalls: RecordedTextCall[] = [];
  const fillRectCalls: RecordedRectCall[] = [];
  const roundRectCalls: RecordedRectCall[] = [];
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
    fillRect(x: number, y: number, w: number, h: number) {
      fillRectCalls.push({ x, y, w, h, fillStyle: currentFillStyle });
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
    roundRect(x: number, y: number, w: number, h: number) {
      roundRectCalls.push({ x, y, w, h, fillStyle: currentFillStyle });
    },
    measureText(text: string) {
      return { width: text.length * 6 };
    },
    fillText(text: string, x: number, y: number) {
      textCalls.push({ text, x, y, fillStyle: currentFillStyle });
    },
  };

  return { ctx, textCalls, fillRectCalls, roundRectCalls };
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

      await waitFor(
        () => {
          const liqTexts = recorder.textCalls.filter((c) => /^\d+x[空多]/.test(c.text));
          expect(liqTexts.length).toBeGreaterThan(0);
        },
        { timeout: 5000 },
      );

      // Candlesticks are drawn with #2EBD85 or #F6465D fillRects inside the candle plot area
      const candleRects = recorder.fillRectCalls.filter(
        (r) =>
          (r.fillStyle === '#2EBD85' || r.fillStyle === '#F6465D') &&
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

  it('does not reallocate canvas backing dimensions across repeated trade ticks when viewport size is unchanged (#113)', async () => {
    const recorder = createRecordingCanvas2dContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((contextId: string) =>
        contextId === '2d' ? (recorder.ctx as unknown as CanvasRenderingContext2D) : null,
      );

    let emitTrade: ((tr: { id: number; symbol: string; price: number; qty: number; is_buyer_maker: boolean; timestamp_ms: number }) => void) | null = null;
    const base = defaultBridge;
    const bridge = {
      ...base,
      onFuturesTradeTick: vi.fn(async (cb) => {
        emitTrade = cb;
        return () => {
          emitTrade = null;
        };
      }),
    };

    try {
      const [settings, initialTicks, derivatives] = await Promise.all([
        bridge.getSettings(),
        bridge.getInitialTicks(),
        bridge.getDerivativesOverview('BTCUSDT', '5m'),
      ]);
      const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));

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
        expect(recorder.fillRectCalls.length).toBeGreaterThan(5);
        expect(emitTrade).not.toBeNull();
      });

      const canvas = container.querySelector('canvas');
      expect(canvas).toBeTruthy();
      const widthDescriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width');
      const heightDescriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'height');
      expect(widthDescriptor?.set).toBeDefined();
      expect(heightDescriptor?.set).toBeDefined();

      let widthAssignCount = 0;
      let heightAssignCount = 0;
      Object.defineProperty(canvas!, 'width', {
        configurable: true,
        get: () => widthDescriptor!.get!.call(canvas),
        set: (v: number) => {
          widthAssignCount += 1;
          widthDescriptor!.set!.call(canvas, v);
        },
      });
      Object.defineProperty(canvas!, 'height', {
        configurable: true,
        get: () => heightDescriptor!.get!.call(canvas),
        set: (v: number) => {
          heightAssignCount += 1;
          heightDescriptor!.set!.call(canvas, v);
        },
      });

      const initialRectCount = recorder.fillRectCalls.length;
      act(() => {
        emitTrade?.({
          id: 777001,
          symbol: 'BTCUSDT',
          price: 47450.5,
          qty: 0.25,
          is_buyer_maker: false,
          timestamp_ms: Date.now() + 1000,
        });
      });

      await waitFor(
        () => {
          expect(recorder.fillRectCalls.length).toBeGreaterThan(initialRectCount);
        },
        { timeout: 5000 },
      );
      expect(widthAssignCount).toBe(0);
      expect(heightAssignCount).toBe(0);
    } finally {
      getContextSpy.mockRestore();
    }
  });
});
