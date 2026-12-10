import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../../bridge/client';
import type { BcmBridge } from '../../bridge/types';
import { FuturesWorkspaceView } from './FuturesWorkspaceView';

describe('FuturesWorkspaceView derivatives error visibility (#273)', () => {
  it('shows "拉取异常" instead of silent "--" when getDerivativesOverview rejects for non-BTC symbol', async () => {
    const settings = await defaultBridge.getSettings();
    const initialTicks = await defaultBridge.getInitialTicks();
    const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));

    const bridge: BcmBridge = {
      ...defaultBridge,
      getDerivativesOverview: vi.fn().mockRejectedValue(new Error('All endpoints failed')),
      getFuturesMarketSnapshot: vi.fn().mockRejectedValue(new Error('All endpoints failed')),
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
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText('拉取异常').length).toBeGreaterThanOrEqual(1);
    });
  });
});
