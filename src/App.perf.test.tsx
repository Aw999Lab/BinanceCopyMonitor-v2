import { Profiler } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { defaultBridge } from './bridge/client';
import type { BcmBridge, TickerTick } from './bridge/types';
import { FuturesWorkspaceView } from './features/futures/FuturesWorkspaceView';
import { createTickerStore } from './stores/tickerStore';

function createTickerTestBridge() {
  let tickerListener: ((ticks: TickerTick[]) => void) | null = null;
  const bridge: BcmBridge = {
    ...defaultBridge,
    onTickerBatch: vi.fn().mockImplementation((cb) => {
      tickerListener = cb;
      return Promise.resolve(() => {});
    }),
  };
  return {
    bridge,
    emitTicks(ticks: TickerTick[]) {
      tickerListener?.(ticks);
    },
  };
}

describe('App high-frequency ticker isolation (#124)', () => {
  it('propagates live ticker-batch updates to Futures while causing 0 full-tree commits on non-futures Academy tab', async () => {
    const user = userEvent.setup();
    const { bridge, emitTicks } = createTickerTestBridge();
    const rootCommits: string[] = [];

    render(
      <Profiler
        id="app-root"
        onRender={(_id, phase) => {
          rootCommits.push(phase);
        }}
      >
        <App bridge={bridge} />
      </Profiler>,
    );

    await waitFor(
      () => {
        expect(screen.getAllByText(/96,420\.5/).length).toBeGreaterThan(0);
      },
      { timeout: 5000 },
    );
    expect(bridge.onTickerBatch).toHaveBeenCalledTimes(1);

    // Emit 10 rapid 4Hz+ ticker-batch updates while on Futures tab
    await act(async () => {
      for (let i = 1; i <= 10; i += 1) {
        emitTicks([
          {
            symbol: 'BTCUSDT',
            last_price: 97000 + i,
            open_price: 93000,
            high_price: 97500,
            low_price: 93000,
            quote_volume: 2_000_000_000,
            event_time_ms: 1_700_000_000_000 + i * 250,
          },
          {
            symbol: 'SOLUSDT',
            last_price: 210 + i * 0.1,
            open_price: 200,
            high_price: 215,
            low_price: 198,
            quote_volume: 450_000_000,
            event_time_ms: 1_700_000_000_000 + i * 250,
          },
        ]);
      }
    });

    await waitFor(() => {
      expect(screen.getAllByText(/97,010\.0/).length).toBeGreaterThan(0);
    });

    // Switch to non-futures tab (学院)
    await user.click(screen.getByRole('button', { name: '学院' }));
    expect(
      await screen.findByText('币安合约跟单实战交易学院', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    // Let any async startup fetches settle before measuring ticker isolation on Academy
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });

    const commitsOnAcademy = rootCommits.length;

    // Emit 10 ticker-batch updates while on Academy tab -> MUST trigger 0 React commits anywhere in App
    await act(async () => {
      for (let i = 11; i <= 20; i += 1) {
        emitTicks([
          {
            symbol: 'BTCUSDT',
            last_price: 98000 + i,
            open_price: 93000,
            high_price: 98500,
            low_price: 93000,
            quote_volume: 2_100_000_000,
            event_time_ms: 1_700_000_000_000 + i * 250,
          },
          {
            symbol: 'ETHUSDT',
            last_price: 3700 + i,
            open_price: 3500,
            high_price: 3750,
            low_price: 3480,
            quote_volume: 900_000_000,
            event_time_ms: 1_700_000_000_000 + i * 250,
          },
        ]);
      }
    });

    expect(rootCommits.length).toBe(commitsOnAcademy);
  }, 15000);

  it('does not re-render FuturesWorkspaceView when unrelated symbols update in tickerStore', async () => {
    const store = createTickerStore();
    const initial = await defaultBridge.getInitialTicks();
    store.setInitial(initial);
    const settings = await defaultBridge.getSettings();
    const futuresCommits: string[] = [];

    render(
      <Profiler
        id="futures-ws"
        onRender={(_id, phase) => {
          futuresCommits.push(phase);
        }}
      >
        <FuturesWorkspaceView
          bridge={defaultBridge}
          settings={settings}
          activeSymbol="BTCUSDT"
          onChangeSymbol={vi.fn()}
          tickerStore={store}
          alertHistory={[]}
          watchedTraders={[]}
          traderSnapshots={{}}
          benchmarkTraderId={null}
          onChangeBenchmarkTrader={vi.fn()}
          elfAnomalies={[]}
          btcDerivatives={null}
          onBtcDerivativesLoaded={vi.fn()}
          bottomTab="alerts"
          onChangeBottomTab={vi.fn()}
          onNavigateCopy={vi.fn()}
          onNavigateData={vi.fn()}
          onOpenDrawer={vi.fn()}
        />
      </Profiler>,
    );

    await waitFor(
      () => {
        expect(screen.getAllByText(/96,420\.5/).length).toBeGreaterThan(0);
      },
      { timeout: 5000 },
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    const commitsBefore = futuresCommits.length;

    // Unrelated symbol batches must cause 0 FuturesWorkspaceView commits
    await act(async () => {
      for (let i = 1; i <= 10; i += 1) {
        store.applyBatch([
          {
            symbol: 'DOGEUSDT',
            last_price: 0.4 + i * 0.001,
            open_price: 0.38,
            high_price: 0.42,
            low_price: 0.37,
            quote_volume: 100_000_000,
            event_time_ms: 1_800_000_000_000 + i * 250,
          },
          {
            symbol: 'SOLUSDT',
            last_price: 215 + i * 0.2,
            open_price: 205,
            high_price: 220,
            low_price: 201,
            quote_volume: 300_000_000,
            event_time_ms: 1_800_000_000_000 + i * 250,
          },
        ]);
      }
    });

    expect(futuresCommits.length).toBe(commitsBefore);

    // Active symbol BTCUSDT update propagates immediately
    await act(async () => {
      store.applyBatch([
        {
          symbol: 'BTCUSDT',
          last_price: 99123.4,
          open_price: 93000,
          high_price: 99500,
          low_price: 93000,
          quote_volume: 2_200_000_000,
          event_time_ms: 1_800_000_010_000,
        },
      ]);
    });

    expect(screen.getAllByText(/99,123\.4/).length).toBeGreaterThan(0);
  }, 15000);

  it('memoizes top-level feature views and settings drawer to prevent parent-driven cascade re-renders (#124)', async () => {
    const [
      { CopyTradingView },
      { AnomalyRadarView },
      { SquareView },
      { AcademyView },
      { AutoStrategyView },
      { NotificationAndNetDrawer },
    ] = await Promise.all([
      import('./features/copy-trading/CopyTradingView'),
      import('./features/anomaly-radar/AnomalyRadarView'),
      import('./features/square/SquareView'),
      import('./features/academy/AcademyView'),
      import('./features/strategy/AutoStrategyView'),
      import('./features/settings/NotificationAndNetDrawer'),
    ]);

    const reactMemoSymbol = Symbol.for('react.memo');
    for (const View of [
      FuturesWorkspaceView,
      CopyTradingView,
      AnomalyRadarView,
      SquareView,
      AcademyView,
      AutoStrategyView,
      NotificationAndNetDrawer,
    ]) {
      expect((View as unknown as { $$typeof?: symbol }).$$typeof).toBe(reactMemoSymbol);
    }
  });
});
