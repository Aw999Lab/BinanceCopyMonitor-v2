import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

describe('AutoStrategyView backtest credibility, config controls & closed ledger (#241)', () => {
  it('supports custom backtest symbol, sample window selection, time-span/short-sample warnings & ∞ profit factor', async () => {
    const user = userEvent.setup();
    const baseState = await defaultBridge.getStrategyState();
    const baseReport = await defaultBridge.runStrategyBacktest('SOLUSDT', '1h', 'TrendBreakout');
    const shortSampleReport = {
      ...baseReport,
      symbol: 'SOLUSDT',
      interval: '1h',
      bar_count: 1000,
      total_trades: 2,
      profit_factor: 99.0,
      sharpe_ratio: 14.5,
    };
    const compareStrategyPresets = vi.fn().mockResolvedValue([shortSampleReport]);
    const bridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState: vi.fn().mockResolvedValue(baseState),
      getSecretStatus: vi.fn().mockResolvedValue(await defaultBridge.getSecretStatus()),
      compareStrategyPresets,
    };

    render(<AutoStrategyView bridge={bridge} />);

    const symInput = await screen.findByLabelText('回测合约标的');
    await user.clear(symInput);
    await user.type(symInput, 'solusdt');

    const limitSelect = screen.getByLabelText('回测样本K线数');
    await user.selectOptions(limitSelect, '1000');

    await user.click(screen.getByRole('button', { name: '拉取币安实盘 K 线并对比 4 套策略' }));

    await waitFor(() => {
      expect(compareStrategyPresets).toHaveBeenCalledWith(
        'SOLUSDT',
        '15m',
        1000,
        expect.objectContaining({ max_leverage: 5, risk_per_trade_pct: 1 }),
      );
    });

    expect(await screen.findByText(/未计入/)).toBeInTheDocument();
    expect(screen.getByText(/样本区间/)).toBeInTheDocument();
    expect(screen.getByText(/不足 5 笔/)).toBeInTheDocument();
    expect(screen.getByText(/∞/)).toBeInTheDocument();
  });

  it('allows configuring interval and max_open_positions and renders closed_trades ledger', async () => {
    const user = userEvent.setup();
    const baseState = await defaultBridge.getStrategyState();
    const stateWithClosed = {
      ...baseState,
      portfolio: {
        ...baseState.portfolio,
        open_positions: baseState.portfolio.open_positions.map((pos, idx) =>
          idx === 0 ? { ...pos, partial_taken: true } : pos,
        ),
        closed_trades: [
          {
            id: 'paper-closed-1',
            symbol: 'SOLUSDT',
            side: 'Long' as const,
            entry_price: 180.0,
            exit_price: 192.0,
            qty: 2.5,
            leverage: 5,
            pnl_usdt: 28.9,
            pnl_pct: 32.1,
            fee_usdt: 1.1,
            close_reason: '2R 减半保本',
            opened_at_ms: 1796500000000,
            closed_at_ms: 1796503600000,
          },
        ],
      },
    };
    const saveStrategyConfig = vi.fn().mockImplementation(async (cfg) => ({
      ...stateWithClosed,
      config: cfg,
    }));
    const bridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState: vi.fn().mockResolvedValue(stateWithClosed),
      getSecretStatus: vi.fn().mockResolvedValue(await defaultBridge.getSecretStatus()),
      saveStrategyConfig,
    };

    render(<AutoStrategyView bridge={bridge} />);

    const intervalSelect = await screen.findByLabelText('托管执行周期');
    await user.selectOptions(intervalSelect, '4h');

    const maxPosInput = screen.getByLabelText(/最大同时持仓数/);
    fireEvent.change(maxPosInput, { target: { value: '4' } });

    await user.click(screen.getByRole('button', { name: '仅保存配置 / 停止托管' }));
    await waitFor(() => {
      expect(saveStrategyConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          interval: '4h',
          risk: expect.objectContaining({ max_open_positions: 4 }),
        }),
      );
    });

    expect(screen.getByText(/历史已平仓复盘/)).toBeInTheDocument();
    expect(screen.getByText('2R已减半保本')).toBeInTheDocument();
    expect(screen.getByText('2R 减半保本')).toBeInTheDocument();
    expect(screen.getByText(/\+28\.90U \(32\.1%\)/)).toBeInTheDocument();
  });

  it('renders explicit field label and USDT unit suffix beside the paper reset capital input (#252)', async () => {
    const baseState = await defaultBridge.getStrategyState();
    const bridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState: vi.fn().mockResolvedValue(baseState),
      getSecretStatus: vi.fn().mockResolvedValue(await defaultBridge.getSecretStatus()),
    };

    render(<AutoStrategyView bridge={bridge} />);

    const capInput = (await screen.findByLabelText('重置模拟盘本金')) as HTMLInputElement;
    const labelWrap = capInput.closest('label');
    expect(labelWrap).not.toBeNull();
    expect(labelWrap).toHaveTextContent('模拟盘重置本金');
    expect(capInput.closest('.bn-field')).toHaveTextContent('USDT');
  });

  it('preserves trailing comma while typing managed symbols and passes unsaved risk draft to compareStrategyPresets (#247)', async () => {
    const user = userEvent.setup();
    const baseState = await defaultBridge.getStrategyState();
    const getStrategyState = vi.fn().mockResolvedValue({
      ...baseState,
      config: {
        ...baseState.config,
        symbols: ['BTCUSDT'],
        risk: {
          ...baseState.config.risk,
          max_leverage: 5,
          risk_per_trade_pct: 1,
        },
      },
    });
    const getSecretStatus = vi.fn().mockResolvedValue(await defaultBridge.getSecretStatus());
    const compareStrategyPresets = vi
      .fn()
      .mockResolvedValue(await defaultBridge.compareStrategyPresets('BTCUSDT', '15m', 500));
    const saveStrategyConfig = vi.fn().mockImplementation(async (config) => ({
      ...baseState,
      config,
    }));

    const bridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState,
      getSecretStatus,
      compareStrategyPresets,
      saveStrategyConfig,
    };

    let latestCache: import('./AutoStrategyView').StrategyViewCache | undefined;
    const { unmount } = render(
      <AutoStrategyView
        bridge={bridge}
        onCacheUpdate={(c) => {
          latestCache = c;
        }}
      />,
    );

    const symbolsInput = (await screen.findByLabelText(/托管标的/)) as HTMLInputElement;
    await user.type(symbolsInput, ',');
    expect(symbolsInput.value).toBe('BTCUSDT,');

    await user.type(symbolsInput, 'solusdt');
    expect(symbolsInput.value).toBe('BTCUSDT,solusdt');

    const levInput = screen.getByLabelText(/最大杠杆上限/) as HTMLInputElement;
    await user.clear(levInput);
    await user.type(levInput, '12');

    await user.click(screen.getByRole('button', { name: '拉取币安实盘 K 线并对比 4 套策略' }));
    await waitFor(() => {
      expect(compareStrategyPresets).toHaveBeenCalledWith(
        'BTCUSDT',
        '15m',
        500,
        expect.objectContaining({ max_leverage: 12 }),
      );
    });
    const captionBeforeUnmount = await screen.findByText(/本次回测生效风控/);
    expect(captionBeforeUnmount).toHaveTextContent(/杠杆\s*12x/);

    await user.click(screen.getByRole('button', { name: '仅保存配置 / 停止托管' }));
    await waitFor(() => {
      expect(saveStrategyConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          symbols: ['BTCUSDT', 'SOLUSDT'],
          risk: expect.objectContaining({ max_leverage: 12 }),
        }),
      );
    });

    unmount();
    render(<AutoStrategyView bridge={bridge} initialCache={latestCache} />);
    const captionAfterRemount = await screen.findByText(/本次回测生效风控/);
    expect(captionAfterRemount).toHaveTextContent(/杠杆\s*12x/);
  });

  it('rejects malformed backtest btSymbol before invoking compareStrategyPresets (#264)', async () => {
    const user = userEvent.setup();
    const compareStrategyPresets = vi.fn().mockResolvedValue([]);
    const bridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState: vi.fn().mockResolvedValue(await defaultBridge.getStrategyState()),
      compareStrategyPresets,
    };

    render(<AutoStrategyView bridge={bridge} />);
    const btInput = await screen.findByLabelText('回测合约标的');
    await user.clear(btInput);
    await user.type(btInput, 'BTCUSDT!!!');
    await user.click(screen.getByRole('button', { name: '拉取币安实盘 K 线并对比 4 套策略' }));

    expect(await screen.findByText(/合约代码格式无效/)).toBeInTheDocument();
    expect(compareStrategyPresets).not.toHaveBeenCalled();
  });
});
