import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { defaultBridge } from '../../bridge/client';
import type { BcmBridge } from '../../bridge/types';
import '../../design-system/tokens.css';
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

describe('AutoStrategyView RiskGuard layout (#215)', () => {
  it('spans RiskGuard managed symbols field across the full grid row so the default symbol list is not truncated (#215)', async () => {
    const baseState = await defaultBridge.getStrategyState();
    const getStrategyState = vi.fn().mockResolvedValue({
      ...baseState,
      config: {
        ...baseState.config,
        symbols: ['BTCUSDT', 'ETHUSDT', 'MUUSDT', 'SNDKUSDT', 'CLUSDT'],
      },
    });
    const getSecretStatus = vi.fn().mockResolvedValue(await defaultBridge.getSecretStatus());
    const bridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState,
      getSecretStatus,
    };

    render(<AutoStrategyView bridge={bridge} />);

    const symbolsInput = await screen.findByLabelText(/托管标的/);
    expect((symbolsInput as HTMLInputElement).value).toBe('BTCUSDT,ETHUSDT,MUUSDT,SNDKUSDT,CLUSDT');
    const symbolsField = symbolsInput.closest('label');
    expect(symbolsField).not.toBeNull();
    expect(symbolsField?.parentElement?.classList.contains('as-risk-grid')).toBe(true);
    expect(symbolsField?.classList.contains('as-risk-symbols-field')).toBe(true);
    expect(getComputedStyle(symbolsField!).gridColumn).toBe('1 / -1');
  });
});
