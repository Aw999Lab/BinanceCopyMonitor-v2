import { Suspense } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { defaultBridge } from '../../bridge/client';
import type { BcmBridge } from '../../bridge/types';
import { ErrorBoundary } from '../../design-system/ErrorBoundary';
import { lazyWithRetry } from '../../design-system/lazyWithRetry';
import { AcademyView, parseCompletedIdsRaw } from '../academy/AcademyView';
import {
  COPY_SIZER_STORAGE_KEY,
  loadCopySizerPrefs,
  parseCopySizerStorageRaw,
  saveCopySizerPrefs,
} from '../futures/copySizing';
import { FuturesWorkspaceView } from '../futures/FuturesWorkspaceView';
import { MemeRadarTab } from '../strategy/MemeRadarTab';

function makeMockBridge(overrides: Partial<BcmBridge> = {}): BcmBridge {
  return {
    ...defaultBridge,
    getSettings: vi.fn().mockResolvedValue({
      theme: 'Dark',
      proxy_mode: { kind: 'direct_first_auto' },
      phone_cooldown_secs: 300,
      tts_enabled: true,
      popup_enabled: false,
      feishu_enabled: false,
      wechat_pushplus_enabled: true,
      wxpusher_enabled: false,
      voice_phone_provider: 'PushPlusVoice',
      voice_phone_enabled: true,
      personal_readonly_api_enabled: false,
    }),
    getRuntimeProfile: vi.fn().mockResolvedValue({
      profile: null,
      sandbox: false,
      has_alert_overlay: false,
      app_version: '0.5.16',
      db_degraded: false,
    }),
    checkAppUpdate: vi.fn().mockResolvedValue({
      supported: true,
      update_available: false,
      current_version: '0.5.16',
      latest_version: null,
      release_notes: null,
      published_at: null,
      release_url: 'https://github.com/Aw999Lab/bcm-terminal/releases',
    }),
    listWatchedTraders: vi.fn().mockResolvedValue([]),
    listAlerts: vi.fn().mockResolvedValue([]),
    listPriceAlertRules: vi.fn().mockResolvedValue([]),
    getInitialTicks: vi.fn().mockResolvedValue([]),
    getEndpointHealth: vi.fn().mockResolvedValue([]),
    getCachedTraderSnapshots: vi.fn().mockResolvedValue([]),
    listElfAnomalies: vi.fn().mockResolvedValue([]),
    listWatchedSquareCreators: vi.fn().mockResolvedValue([]),
    listSquareBookmarks: vi.fn().mockResolvedValue([]),
    listCachedSquarePosts: vi.fn().mockResolvedValue([]),
    getCachedCopyLobby: vi.fn().mockResolvedValue(null),
    subscribeFuturesMarket: vi.fn().mockResolvedValue(undefined),
    onTickerBatch: vi.fn().mockResolvedValue(() => {}),
    onAlertEvent: vi.fn().mockResolvedValue(() => {}),
    onAlertToastSilentUpdate: vi.fn().mockResolvedValue(() => {}),
    onTraderSnapshotUpdated: vi.fn().mockResolvedValue(() => {}),
    onElfAnomalyEvent: vi.fn().mockResolvedValue(() => {}),
    onLiquidationTick: vi.fn().mockResolvedValue(() => {}),
    onAnomalyWsStatus: vi.fn().mockResolvedValue(() => {}),
    onDerivativesOverviewUpdated: vi.fn().mockResolvedValue(() => {}),
    onSquareNewPost: vi.fn().mockResolvedValue(() => {}),
    onAppUpdateProgress: vi.fn().mockResolvedValue(() => {}),
    onFuturesKlineUpdate: vi.fn().mockResolvedValue(() => {}),
    onFuturesDepthUpdate: vi.fn().mockResolvedValue(() => {}),
    onFuturesTradeTick: vi.fn().mockResolvedValue(() => {}),
    onFuturesMarkPriceUpdate: vi.fn().mockResolvedValue(() => {}),
    ...overrides,
  };
}

describe('Frontend resilience (#339 & #341)', () => {
  afterEach(() => {
    window.localStorage.removeItem('bcm_academy_completed_v1');
    window.localStorage.removeItem(COPY_SIZER_STORAGE_KEY);
    vi.restoreAllMocks();
  });

  it('recovers settings drawer when getSettings rejects via retry or default unlock (#341)', async () => {
    const getSettings = vi
      .fn()
      .mockRejectedValueOnce(new Error('sqlite read failed'))
      .mockResolvedValue({
        theme: 'Dark',
        proxy_mode: { kind: 'direct_first_auto' },
        phone_cooldown_secs: 300,
        tts_enabled: true,
        popup_enabled: false,
        feishu_enabled: false,
        wechat_pushplus_enabled: true,
        wxpusher_enabled: false,
        voice_phone_provider: 'PushPlusVoice',
        voice_phone_enabled: true,
        personal_readonly_api_enabled: false,
      });

    const listWatchedTraders = vi
      .fn()
      .mockRejectedValueOnce(new Error('list traders failed'))
      .mockResolvedValue([]);

    const bridge = makeMockBridge({ getSettings, listWatchedTraders });
    render(<App bridge={bridge} />);

    // Critical persistent list failure surfaces non-blocking recovery banner
    expect(await screen.findByTestId('startup-recovery-banner')).toHaveTextContent(
      '监控带单员列表',
    );

    // Open settings drawer while getSettings failed
    fireEvent.click(screen.getByRole('button', { name: '通知与语音电话配置' }));
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByText(/本地配置读取失败/)).toBeInTheDocument();
    const drawerRetryBtn = within(drawer).getByRole('button', { name: '重试读取' });
    expect(drawerRetryBtn).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: '使用默认配置恢复解锁' })).toBeInTheDocument();

    // Retry succeeds and unlocks controls
    fireEvent.click(drawerRetryBtn);
    await waitFor(
      () => {
        expect(within(drawer).queryByText(/本地配置读取失败/)).not.toBeInTheDocument();
      },
      { timeout: 5000 },
    );
  }, 15000);

  it('allows immediate unlock with default settings when getSettings keeps failing (#341)', async () => {
    const getSettings = vi.fn().mockRejectedValue(new Error('disk offline'));
    const bridge = makeMockBridge({ getSettings });
    render(<App bridge={bridge} />);

    fireEvent.click(screen.getByRole('button', { name: '通知与语音电话配置' }));
    const unlockBtn = await screen.findByRole('button', { name: '使用默认配置恢复解锁' });
    fireEvent.click(unlockBtn);

    await waitFor(
      () => {
        expect(screen.queryByText(/本地配置读取失败/)).not.toBeInTheDocument();
      },
      { timeout: 5000 },
    );
  }, 15000);

  it('lazyWithRetry re-invokes dynamic import after ErrorBoundary reset without infinite loop (#341)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempt = 0;
    const RetryComp = lazyWithRetry(async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error('ChunkLoadError: network interrupted');
      }
      return { default: () => <div>分包恢复成功</div> };
    });

    render(
      <ErrorBoundary scope="page" pageLabel="测试分包">
        <Suspense fallback={null}>
          <RetryComp />
        </Suspense>
      </ErrorBoundary>,
    );

    expect(await screen.findByTestId('page-error-boundary')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '刷新界面' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '重试恢复' }));
    expect(await screen.findByText('分包恢复成功')).toBeInTheDocument();
    expect(attempt).toBe(2);
  });

  it('AcademyView preserves corrupt localStorage on mount, migrates legacy arrays, and merges storage events (#341)', () => {
    window.localStorage.setItem('bcm_academy_completed_v1', '{corrupt-json-from-future');
    const { unmount } = render(<AcademyView onNavigateTarget={vi.fn()} />);

    // Must NOT overwrite corrupt/unparseable data with [] on mount
    expect(window.localStorage.getItem('bcm_academy_completed_v1')).toBe('{corrupt-json-from-future');
    unmount();

    // Legacy array migrates cleanly without mount-time write, and storage event merges sibling completion
    window.localStorage.setItem('bcm_academy_completed_v1', JSON.stringify(['lesson-01']));
    render(<AcademyView onNavigateTarget={vi.fn()} />);
    expect(screen.getByText(/已完成 1 \/ 12 课/)).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'bcm_academy_completed_v1',
          newValue: JSON.stringify({ version: 1, completedIds: ['lesson-02'] }),
        }),
      );
    });
    expect(screen.getByText(/已完成 2 \/ 12 课/)).toBeInTheDocument();

    expect(parseCompletedIdsRaw(JSON.stringify({ version: 1, completedIds: ['lesson-01'] })).ids).toEqual([
      'lesson-01',
    ]);
  });

  it('copySizing persists versioned envelope and migrates legacy prefs (#341)', () => {
    window.localStorage.setItem(
      COPY_SIZER_STORAGE_KEY,
      JSON.stringify({ capitalInput: '25000', copyRatio: 0.75, stopLossPctInput: '3.5' }),
    );
    expect(loadCopySizerPrefs()).toEqual({
      capitalInput: '25000',
      copyRatio: 0.75,
      stopLossPctInput: '3.5',
    });

    saveCopySizerPrefs({ copyRatio: 1.25 });
    const savedRaw = window.localStorage.getItem(COPY_SIZER_STORAGE_KEY);
    expect(savedRaw).toContain('"version":1');
    expect(parseCopySizerStorageRaw(savedRaw).prefs.copyRatio).toBe(1.25);
  });

  it('MemeRadarTab exposes retry button when getMemeRadarState fails and recovers (#341)', async () => {
    const baseState = await defaultBridge.getMemeRadarState();
    const getMemeRadarState = vi
      .fn()
      .mockRejectedValueOnce(new Error('meme db unavailable'))
      .mockResolvedValue(baseState);
    const bridge = makeMockBridge({ getMemeRadarState });

    render(<MemeRadarTab bridge={bridge} />);
    expect(await screen.findByText(/加载金狗雷达状态失败/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '重试加载' }));
    expect(await screen.findByText('1. 扫链筛选条件与模拟资金管理')).toBeInTheDocument();
  });

  it('FuturesWorkspaceView surfaces stale-cache warning when expired snapshot refresh fails (#341)', async () => {
    const snap = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m');
    const deriv = await defaultBridge.getDerivativesOverview('BTCUSDT', '5m');
    const getFuturesMarketSnapshot = vi
      .fn()
      .mockRejectedValueOnce(new Error('429 rate limited'))
      .mockRejectedValueOnce(new Error('418 ip banned'))
      .mockResolvedValue(snap);
    const bridge = makeMockBridge({
      getFuturesMarketSnapshot,
      getDerivativesOverview: vi.fn().mockResolvedValue(deriv),
    });

    render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={{
          theme: 'Dark',
          proxy_mode: { kind: 'direct_first_auto' },
          phone_cooldown_secs: 300,
          tts_enabled: false,
          popup_enabled: false,
          feishu_enabled: false,
          wechat_pushplus_enabled: false,
          wxpusher_enabled: false,
          voice_phone_provider: 'PushPlusVoice',
          voice_phone_enabled: false,
          personal_readonly_api_enabled: false,
        }}
        activeSymbol="BTCUSDT"
        onChangeSymbol={vi.fn()}
        getCachedMarket={() => ({
          snap,
          updatedAtMs: Date.now() - 60_000, // expired (> 10s TTL)
        })}
        getCachedDerivatives={() => ({
          overview: deriv,
          updatedAtMs: Date.now(),
        })}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{}}
        benchmarkTraderId={null}
        onChangeBenchmarkTrader={vi.fn()}
        elfAnomalies={[]}
        btcDerivatives={null}
        onBtcDerivativesLoaded={vi.fn()}
        bottomTab="watched_positions"
        onChangeBottomTab={vi.fn()}
        onNavigateCopy={vi.fn()}
        onNavigateData={vi.fn()}
        onOpenDrawer={vi.fn()}
      />,
    );

    expect(await screen.findByText(/行情数据已陈旧/)).toBeInTheDocument();
    // Clicking force-refresh while still failing must keep cached chart & stale warning rather than chartError
    fireEvent.click(screen.getByRole('button', { name: '立即刷新' }));
    expect(await screen.findByText(/行情数据已陈旧/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '立即刷新' }));
    await waitFor(() => {
      expect(screen.queryByText(/行情数据已陈旧/)).not.toBeInTheDocument();
    });
  });

  it('resyncs ticks and market snapshot on window online recovery (#341)', async () => {
    const getInitialTicks = vi.fn().mockResolvedValue([]);
    const getFuturesMarketSnapshot = vi
      .fn()
      .mockResolvedValue(await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m'));
    const bridge = makeMockBridge({ getInitialTicks, getFuturesMarketSnapshot });

    render(<App bridge={bridge} />);
    await waitFor(() => {
      expect(getInitialTicks).toHaveBeenCalledTimes(1);
    });

    const initialMarketCalls = getFuturesMarketSnapshot.mock.calls.length;
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(getInitialTicks.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(getFuturesMarketSnapshot.mock.calls.length).toBeGreaterThan(initialMarketCalls);
    });
  }, 15000);
});
