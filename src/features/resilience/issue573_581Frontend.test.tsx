import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { defaultBridge } from '../../bridge/client';
import type { BcmBridge, FuturesMarketBackfillError } from '../../bridge/types';
import { FuturesWorkspaceView } from '../futures/FuturesWorkspaceView';

describe('Issues #574 & #581 frontend resilience wiring', () => {
  it('renders unlock recovery buttons for corrupt kv_settings and kv_anomaly_config and clears warnings on reset (#581)', async () => {
    const user = userEvent.setup();
    const baseSettings = await defaultBridge.getSettings();
    const baseAnomalyCfg = await defaultBridge.getAnomalyRuleConfig();

    const resetCorruptSettingsAndUnlock = vi.fn().mockResolvedValue({
      ...baseSettings,
      proxy_mode: { kind: 'direct_first_auto' as const },
    });
    const resetCorruptAnomalyConfigAndUnlock = vi.fn().mockResolvedValue(baseAnomalyCfg);

    const bridge: BcmBridge = {
      ...defaultBridge,
      getRuntimeProfile: vi.fn().mockResolvedValue({
        profile: null,
        sandbox: false,
        has_alert_overlay: false,
        app_version: '0.5.36',
        db_degraded: false,
        startup_warnings: [
          '启动读取基础配置失败（已备份原配置并锁定磁盘写回，回退内存默认值；已保留强制自定义代理 Fail-Closed 隔离保护，请确认重置基础配置后恢复）: json error',
          '启动读取异动规则配置失败（已备份原配置并锁定磁盘写回，回退内存默认值）: json error',
        ],
      }),
      getSettings: vi.fn().mockResolvedValue({
        ...baseSettings,
        proxy_mode: { kind: 'custom_proxy', url: '' },
      }),
      resetCorruptSettingsAndUnlock,
      resetCorruptAnomalyConfigAndUnlock,
    };

    render(<App bridge={bridge} />);

    const banner = await screen.findByTestId('startup-recovery-banner');
    const resetSettingsBtn = within(banner).getByRole('button', {
      name: '确认重置并解锁基础配置',
    });
    const resetAnomalyBtn = within(banner).getByRole('button', {
      name: '确认重置并解锁异动规则',
    });

    await user.click(resetSettingsBtn);
    await waitFor(() => {
      expect(resetCorruptSettingsAndUnlock).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: '确认重置并解锁基础配置' }),
      ).not.toBeInTheDocument();
    });

    await user.click(resetAnomalyBtn);
    await waitFor(() => {
      expect(resetCorruptAnomalyConfigAndUnlock).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('startup-recovery-banner')).not.toBeInTheDocument();
    });
  }, 15000);

  it('handles futures-market-backfill-error for matching symbol/interval while ignoring other symbols (#574)', async () => {
    const settings = await defaultBridge.getSettings();
    const initialTicks = await defaultBridge.getInitialTicks();
    const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
    let backfillErrCb: ((ev: FuturesMarketBackfillError) => void) | null = null;
    let backfillOkCb: ((snap: typeof btcSnap) => void) | null = null;

    const btcSnap = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m');
    const getFuturesMarketSnapshot = vi.fn().mockResolvedValue(btcSnap);

    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot,
      getFuturesWsStatus: vi.fn().mockResolvedValue({
        symbol: 'BTCUSDT',
        interval: '15m',
        connected: true,
        reconnecting: false,
        last_error: null,
        connected_at_ms: Date.now(),
        last_frame_at_ms: Date.now(),
        reconnect_count: 0,
      }),
      onFuturesMarketBackfill: vi.fn().mockImplementation(async (cb) => {
        backfillOkCb = cb;
        return () => {
          backfillOkCb = null;
        };
      }),
      onFuturesMarketBackfillError: vi.fn().mockImplementation(async (cb) => {
        backfillErrCb = cb;
        return () => {
          backfillErrCb = null;
        };
      }),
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
      expect(backfillErrCb).not.toBeNull();
      expect(getFuturesMarketSnapshot).toHaveBeenCalled();
    });
    // Flush initial snapshot & derivatives promises before simulating reconnect backfill failure
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Mismatched symbol or interval must be ignored
    act(() => {
      backfillErrCb?.({
        symbol: 'ETHUSDT',
        interval: '15m',
        message: 'ETH 行情回补连续重试失败，请检查网络连接后刷新',
      });
      backfillErrCb?.({
        symbol: 'BTCUSDT',
        interval: '1m',
        message: '1m 周期回补失败应被当前 15m 视图忽略',
      });
    });
    expect(screen.queryByTestId('orderbook-ws-status-banner')).not.toBeInTheDocument();

    act(() => {
      backfillErrCb?.({
        symbol: 'BTCUSDT',
        interval: '15m',
        message: '合约行情断线重连后 K 线回补连续失败，请检查网络连接或切换周期刷新',
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('orderbook-ws-status-banner')).toBeInTheDocument();
      expect(screen.getByText('行情已暂停/重连中')).toBeInTheDocument();
      expect(screen.getByText(/合约行情断线重连后 K 线回补连续失败/)).toBeInTheDocument();
    });

    // Subsequent successful backfill must clear both streamStale and wsLastError banner
    act(() => {
      backfillOkCb?.(btcSnap);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('orderbook-ws-status-banner')).not.toBeInTheDocument();
    });
  });
});
