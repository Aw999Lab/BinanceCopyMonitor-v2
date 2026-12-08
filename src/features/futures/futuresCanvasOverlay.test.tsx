import { render, screen, waitFor } from '@testing-library/react';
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

      await waitFor(() => {
        const liqTexts = recorder.textCalls.filter((c) => /^\d+x[空多]/.test(c.text));
        expect(liqTexts.length).toBeGreaterThan(0);
      });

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
});
