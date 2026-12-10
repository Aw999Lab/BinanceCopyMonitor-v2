import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { defaultBridge } from '../../bridge/client';
import type { BcmBridge, FuturesKlineUpdate, TickerTick } from '../../bridge/types';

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
});
