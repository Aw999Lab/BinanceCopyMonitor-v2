import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { defaultBridge } from '../bridge/client';
import type { BcmBridge } from '../bridge/types';
import { AnomalyRadarView } from './anomaly-radar/AnomalyRadarView';
import { CopyTradingView } from './copy-trading/CopyTradingView';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';
import { NotificationAndNetDrawer } from './settings/NotificationAndNetDrawer';
import { SquareView } from './square/SquareView';
import { AutoStrategyView } from './strategy/AutoStrategyView';

describe('Issue #413 & #418 frontend IPC resilience', () => {
  it('surfaces streamStale and warns when FuturesWorkspaceView real-time subscriptions reject', async () => {
    const settings = await defaultBridge.getSettings();
    const initialTicks = await defaultBridge.getInitialTicks();
    const tickMap = Object.fromEntries(initialTicks.map((t) => [t.symbol, t]));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const bridge: BcmBridge = {
      ...defaultBridge,
      getDerivativesOverview: vi.fn(() => new Promise<never>(() => {})),
      onFuturesKlineUpdate: vi.fn().mockRejectedValue(new Error('kline listen failed')),
      onFuturesDepthUpdate: vi.fn().mockRejectedValue(new Error('depth listen failed')),
      onFuturesTradeTick: vi.fn().mockRejectedValue(new Error('trade listen failed')),
      onFuturesMarkPriceUpdate: vi.fn().mockRejectedValue(new Error('mark listen failed')),
      onFuturesWsStatus: vi.fn().mockRejectedValue(new Error('ws status listen failed')),
      onFuturesMarketBackfill: vi.fn().mockRejectedValue(new Error('backfill listen failed')),
      onDerivativesOverviewUpdated: vi.fn().mockRejectedValue(new Error('deriv listen failed')),
      getFuturesWsStatus: vi.fn().mockRejectedValue(new Error('ws status query failed')),
    };

    try {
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
        expect(screen.getByText('行情已暂停/重连中')).toBeInTheDocument();
        expect(screen.getByRole('alert')).toHaveTextContent(/衍生品|订阅失败|deriv/i);
        expect(warnSpy).toHaveBeenCalled();
      });
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('surfaces loadError in AnomalyRadarView when onDerivativesOverviewUpdated subscription rejects', async () => {
    const ruleConfig = await defaultBridge.getAnomalyRuleConfig();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bridge: BcmBridge = {
      ...defaultBridge,
      onDerivativesOverviewUpdated: vi.fn().mockRejectedValue(new Error('event bus down')),
    };

    try {
      render(
        <AnomalyRadarView
          bridge={bridge}
          activeSymbol="BTCUSDT"
          elfItems={[]}
          rules={[]}
          ruleConfig={ruleConfig}
          voicePhoneEnabled={false}
          onOpenSettingsDrawer={vi.fn()}
          onRefreshRules={vi.fn()}
          onRefreshConfig={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/实时衍生品推送订阅失败/);
      });
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('surfaces alert in AutoStrategyView when onStrategyStateUpdated rejects and exposes role=tab for #418', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bridge: BcmBridge = {
      ...defaultBridge,
      onStrategyStateUpdated: vi.fn().mockRejectedValue(new Error('strategy bus down')),
    };

    try {
      render(<AutoStrategyView bridge={bridge} />);

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/策略状态实时推送订阅失败/);
      });
      expect(screen.getByRole('tab', { name: /链上 P 小将/ })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /合约量化/ })).toBeInTheDocument();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('surfaces pollerSyncError in SquareView and CopyTradingView when onPollerSyncStatus rejects', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bridge: BcmBridge = {
      ...defaultBridge,
      onPollerSyncStatus: vi.fn().mockRejectedValue(new Error('poller listen failed')),
    };

    try {
      const { unmount } = render(
        <SquareView
          bridge={bridge}
          watchedCreators={[]}
          bookmarks={[]}
          cachedPosts={[]}
          liveNewPosts={[]}
          onRefreshWatchedCreators={vi.fn()}
          onRefreshBookmarks={vi.fn()}
          onJumpToFuturesChart={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/状态推送订阅失败/);
      });
      unmount();

      render(
        <CopyTradingView
          bridge={bridge}
          watched={[]}
          cachedSnapshots={{}}
          onRefreshWatched={vi.fn()}
          onCacheSnapshot={vi.fn()}
          onSelectTraderForFutures={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/状态推送订阅失败/);
      });
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('surfaces updateError when checkAppUpdate rejects after proxy change and when openExternalUrl fails in drawer', async () => {
    const user = userEvent.setup();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const baseSettings = await defaultBridge.getSettings();
    const openExternalUrl = vi.fn().mockRejectedValue(new Error('xdg-open failed'));
    const checkAppUpdate = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('github timeout'));

    try {
      const drawerBridge: BcmBridge = {
        ...defaultBridge,
        openExternalUrl,
      };
      const { unmount } = render(
        <NotificationAndNetDrawer
          open
          initialTab="update"
          onClose={vi.fn()}
          settings={baseSettings}
          settingsReady
          onSaveSettings={vi.fn(async () => {})}
          bridge={drawerBridge}
          updateInfo={{
            current_version: '0.5.27',
            latest_version: '0.5.28',
            update_available: true,
            supported: true,
            release_notes: 'notes',
            release_url: 'https://github.com/Aw999Lab/bcm-terminal/releases/tag/v0.5.28',
            published_at: null,
          }}
        />,
      );

      await user.click(screen.getByRole('button', { name: '前往 GitHub Releases 下载' }));
      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/无法调用系统浏览器打开下载页/);
      });
      unmount();

      const appBridge: BcmBridge = {
        ...defaultBridge,
        getRuntimeProfile: vi.fn().mockResolvedValue({
          profile: null,
          sandbox: false,
          has_tray: true,
          has_alert_overlay: false,
          app_version: '0.5.27',
          db_degraded: false,
        }),
        checkAppUpdate,
        saveSettings: vi.fn(async (next) => next),
      };
      render(<App bridge={appBridge} />);
      const footer = document.querySelector('.bn-footer') as HTMLElement;
      await user.click(within(footer).getByRole('button', { name: /网络模式:/ }));
      const drawer = await screen.findByRole('dialog', { name: '通知与网络配置抽屉' });
      await user.click(within(drawer).getByRole('radio', { name: '跟随本机系统代理' }));
      await user.click(within(drawer).getByRole('tab', { name: '版本更新' }));
      await waitFor(() => {
        expect(within(drawer).getByRole('alert')).toHaveTextContent(/github timeout|超时/i);
      });
    } finally {
      warnSpy.mockRestore();
    }
  }, 15000);
});
