import { render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../../bridge/client';
import type { BcmBridge } from '../../bridge/types';
import { AutoStrategyView } from './AutoStrategyView';

describe('AutoStrategyView theme tokens (#156)', () => {
  it('uses CSS var(--color-Buy) / var(--color-Sell) on equity curve polyline instead of hardcoded #2EBD85', async () => {
    const getStrategyState = vi.fn().mockResolvedValue(await defaultBridge.getStrategyState());
    const getSecretStatus = vi.fn().mockResolvedValue(await defaultBridge.getSecretStatus());
    const baseReport = await defaultBridge.runStrategyBacktest('BTCUSDT', '1h', 'RegimeAdaptive');
    const bridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState,
      getSecretStatus,
    };

    const { container } = render(
      <AutoStrategyView
        bridge={bridge}
        initialCache={{
          state: null,
          secretStatus: null,
          reports: [{ ...baseReport, total_return_pct: 24 }],
          selectedReportPreset: 'RegimeAdaptive',
          btSymbol: 'BTCUSDT',
          btInterval: '1h',
        }}
      />,
    );

    await waitFor(() => {
      expect(getStrategyState).toHaveBeenCalled();
      expect(getSecretStatus).toHaveBeenCalled();
    });

    const polyline = container.querySelector('svg[viewBox="0 0 320 84"] polyline');
    expect(polyline).not.toBeNull();
    expect(polyline?.getAttribute('stroke')).toBe('var(--color-Buy)');
  });
});
