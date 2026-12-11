import { Suspense } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { defaultBridge } from '../../bridge/client';
import type { BcmBridge } from '../../bridge/types';
import { ErrorBoundary } from '../../design-system/ErrorBoundary';
import { lazyWithRetry } from '../../design-system/lazyWithRetry';
import { AcademyView, getAcademyStorageKey, parseCompletedIdsRaw } from '../academy/AcademyView';
import {
  COPY_SIZER_STORAGE_KEY,
  getCopySizerStorageKey,
  loadCopySizerPrefs,
  parseCopySizerStorageRaw,
  saveCopySizerPrefs,
} from '../futures/copySizing';
import { FuturesWorkspaceView } from '../futures/FuturesWorkspaceView';
import { MemeRadarTab } from '../strategy/MemeRadarTab';
import { setActiveRuntimeStorageProfile } from '../../utils/storageNamespace';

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
    fireEvent.click(screen.getByRole('button', { name: '系统设置（通知、网络代理、只读 API 与版本更新）' }));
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

    fireEvent.click(screen.getByRole('button', { name: '系统设置（通知、网络代理、只读 API 与版本更新）' }));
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

  it('surfaces undecryptable_keys in startup banner, drawer tabs, and AutoStrategyView with quick-jump buttons (#390)', async () => {
    const user = userEvent.setup();
    const baseSecrets = await defaultBridge.getSecretStatus();
    const getSecretStatus = vi
      .fn()
      .mockResolvedValueOnce({
        ...baseSecrets,
        undecryptable_keys: [
          'feishu_webhook',
          'binance_readonly_api_key',
          'binance_testnet_api_key',
        ],
      })
      .mockResolvedValue({
        ...baseSecrets,
        has_feishu_webhook: true,
        feishu_webhook_masked: 'https://****hook',
        undecryptable_keys: ['binance_readonly_api_key', 'binance_testnet_api_key'],
      });

    const bridge = makeMockBridge({
      getSecretStatus,
      saveSecret: vi.fn().mockResolvedValue(undefined),
    });

    render(<App bridge={bridge} />);
    const banner = await screen.findByTestId('startup-recovery-banner');
    expect(banner).toHaveTextContent('飞书 Webhook');
    expect(banner).toHaveTextContent('币安只读 API Key');
    expect(banner).toHaveTextContent('Testnet API Key');

    // Quick-jump to notify settings & inspect notify warning
    await user.click(within(banner).getByRole('button', { name: '前往通知与密钥设置' }));
    const drawer = await screen.findByRole('dialog', { name: '通知与网络配置抽屉' });
    expect(await within(drawer).findByTestId('notify-secrets-decrypt-warning')).toHaveTextContent(
      '飞书 Webhook',
    );

    // Switch to readonly API tab inside drawer & inspect readonly warning
    await user.click(within(drawer).getByRole('tab', { name: '只读 API 对照' }));
    expect(within(drawer).getByTestId('readonly-secrets-decrypt-warning')).toHaveTextContent(
      '币安只读 API Key',
    );

    // Re-saving Feishu clears its undecryptable warning in drawer & banner
    await user.click(within(drawer).getByRole('tab', { name: '通知与电话' }));
    await user.type(
      within(drawer).getByLabelText('飞书 Webhook 地址'),
      'https://open.feishu.cn/open-apis/bot/v2/hook/test-ok',
    );
    await user.click(within(drawer).getByRole('button', { name: '保存飞书配置' }));
    await waitFor(() => {
      expect(within(drawer).queryByTestId('notify-secrets-decrypt-warning')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('startup-recovery-banner')).not.toHaveTextContent('飞书 Webhook');

    await user.click(within(drawer).getByRole('button', { name: '关闭' }));

    // Quick-jump from banner to strategy secrets panel
    await user.click(
      within(screen.getByTestId('startup-recovery-banner')).getByRole('button', {
        name: '前往策略密钥设置',
      }),
    );
    const stratWarn = await screen.findByTestId('strategy-secrets-decrypt-warning');
    expect(stratWarn).toHaveTextContent('Testnet API Key');
    await user.click(within(stratWarn).getByRole('button', { name: '展开重填密钥' }));
    expect(screen.getByLabelText('Testnet API Key')).toBeInTheDocument();
  }, 15000);

  it('isolates localStorage keys per runtimeProfile and preserves default keys (#390)', async () => {
    window.localStorage.clear();
    setActiveRuntimeStorageProfile(null);
    window.localStorage.setItem(
      COPY_SIZER_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        prefs: { capitalInput: '88888', copyRatio: 1.0, stopLossPctInput: '5.0' },
      }),
    );
    window.localStorage.setItem(
      'bcm_academy_completed_v1',
      JSON.stringify({ version: 1, completedIds: ['lesson-01', 'lesson-02'] }),
    );

    // Default profile reads default keys; dogfood profile uses isolated keys
    expect(loadCopySizerPrefs(null).capitalInput).toBe('88888');
    expect(loadCopySizerPrefs('dogfood').capitalInput).toBe('10000');

    saveCopySizerPrefs({ capitalInput: '3333' }, 'dogfood');
    expect(loadCopySizerPrefs('dogfood').capitalInput).toBe('3333');
    expect(loadCopySizerPrefs(null).capitalInput).toBe('88888');

    const user = userEvent.setup();
    const bridge = makeMockBridge({
      getRuntimeProfile: vi.fn().mockResolvedValue({
        profile: 'dogfood',
        sandbox: true,
        has_alert_overlay: false,
        app_version: '0.5.23',
        db_degraded: false,
      }),
    });

    render(<App bridge={bridge} />);
    await waitFor(() => {
      expect(screen.getByText('试用分身')).toBeInTheDocument();
      expect(screen.getByLabelText('我的参考本金')).toHaveValue('3333');
    });
    expect(loadCopySizerPrefs('dogfood').capitalInput).toBe('3333');

    // Switch to Academy under dogfood profile -> starts at 0 / 12 (does NOT inherit default's 2 lessons)
    await user.click(screen.getByRole('button', { name: '学院' }));
    expect(await screen.findByText(/已完成 0 \/ 12 课/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '标记本课已学完' }));
    expect(screen.getByText(/已完成 1 \/ 12 课/)).toBeInTheDocument();

    // Default key remains untouched, dogfood key has lesson-01 only
    expect(
      parseCompletedIdsRaw(window.localStorage.getItem('bcm_academy_completed_v1')).ids,
    ).toEqual(['lesson-01', 'lesson-02']);
    expect(
      parseCompletedIdsRaw(window.localStorage.getItem(getAcademyStorageKey('dogfood'))).ids,
    ).toEqual(['lesson-01']);

    window.localStorage.removeItem(getCopySizerStorageKey('dogfood'));
    window.localStorage.removeItem(getAcademyStorageKey('dogfood'));
  }, 15000);

  it('surfaces non-blocking warnings when localStorage writes fail or theme persistence fails (#390)', async () => {
    const user = userEvent.setup();

    // 1) saveCopySizerPrefs & AcademyView surface write errors
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    expect(saveCopySizerPrefs({ capitalInput: '5000' }).ok).toBe(false);

    const baseSnap = await defaultBridge.getFuturesMarketSnapshot('BTCUSDT', '15m');
    const baseDeriv = await defaultBridge.getDerivativesOverview('BTCUSDT', '5m');
    const { unmount: unmountFutures } = render(
      <FuturesWorkspaceView
        bridge={makeMockBridge()}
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
        getCachedMarket={() => ({ snap: baseSnap, updatedAtMs: Date.now() })}
        getCachedDerivatives={() => ({ overview: baseDeriv, updatedAtMs: Date.now() })}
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
    const capInput = screen.getByLabelText('我的参考本金');
    await user.clear(capInput);
    await user.type(capInput, '12345');
    expect(await screen.findByTestId('copy-sizer-storage-warning')).toHaveTextContent(
      '本地算仓偏好保存失败',
    );
    unmountFutures();

    render(<AcademyView onNavigateTarget={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: '标记本课已学完' }));
    expect(await screen.findByTestId('academy-storage-warning')).toHaveTextContent(
      '本地学习进度保存失败',
    );
    setItemSpy.mockRestore();

    // 2) handleToggleTheme surfaces non-blocking warning when both primary and fallback saveSettings reject
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const saveSettings = vi
      .fn()
      .mockRejectedValueOnce(new Error('sqlite locked'))
      .mockRejectedValueOnce(new Error('sqlite locked'))
      .mockResolvedValue(undefined);
    const bridge = makeMockBridge({ saveSettings });

    render(<App bridge={bridge} />);
    const toggleBtn = await screen.findByRole('button', { name: '切换主题' });
    await user.click(toggleBtn);

    const warn = await screen.findByTestId('theme-persist-warning');
    expect(warn).toHaveTextContent('写入本地配置失败');
    // Immediate theme flip still applies visually
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    // Subsequent successful toggle clears warning
    await user.click(toggleBtn);
    await waitFor(() => {
      expect(screen.queryByTestId('theme-persist-warning')).not.toBeInTheDocument();
    });
  }, 15000);

  it('blocks silent disk overwrite after default unlock until explicit confirm or retry (#463)', async () => {
    const user = userEvent.setup();
    const getSettings = vi.fn().mockRejectedValue(new Error('disk offline'));
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const bridge = makeMockBridge({ getSettings, saveSettings });

    render(<App bridge={bridge} />);
    await user.click(screen.getByRole('button', { name: '系统设置（通知、网络代理、只读 API 与版本更新）' }));
    const unlockBtn = await screen.findByRole('button', { name: '使用默认配置恢复解锁' });
    await user.click(unlockBtn);

    // Banner warns user this is temporary browse mode and offers explicit overwrite
    expect(await screen.findByText(/临时默认配置浏览态/)).toBeInTheDocument();
    const ttsCheckbox = screen.getByLabelText('声音与语音播报');
    await user.click(ttsCheckbox);
    expect(saveSettings).not.toHaveBeenCalled();

    const confirmBtn = screen.getByRole('button', { name: '确认覆盖磁盘配置' });
    await user.click(confirmBtn);
    await waitFor(() => {
      expect(saveSettings).toHaveBeenCalledTimes(1);
    });
  }, 15000);

  it('recovers authoritative disk settings and snapshots on retryOpenPersistentDb even after failed deferred theme save (#463)', async () => {
    const user = userEvent.setup();
    let dbDegraded = true;
    const diskSettings = {
      theme: 'Dark' as const,
      proxy_mode: { kind: 'system_proxy' as const },
      phone_cooldown_secs: 600,
      tts_enabled: false,
      popup_enabled: false,
      feishu_enabled: true,
      wechat_pushplus_enabled: false,
      wxpusher_enabled: false,
      voice_phone_provider: 'PushPlusVoice' as const,
      voice_phone_enabled: false,
      personal_readonly_api_enabled: false,
    };
    const getSettings = vi
      .fn()
      .mockRejectedValueOnce(new Error('degraded read'))
      .mockImplementation(async () => diskSettings);
    const saveSettings = vi
      .fn()
      .mockRejectedValueOnce(new Error('still readonly'))
      .mockResolvedValue(undefined);
    const retryOpenPersistentDb = vi.fn().mockImplementation(async () => {
      dbDegraded = false;
      return {
        profile: null,
        sandbox: false,
        has_alert_overlay: false,
        app_version: '0.5.30',
        db_degraded: false,
      };
    });
    const listWatchedTraders = vi.fn().mockResolvedValue([
      {
        portfolio_id: 'tr-1',
        nickname: 'DiscTrader',
        avatar_url: null,
        tier: 'VipSubSecond' as const,
        alerts_enabled: true,
        phone_call_enabled: false,
        added_at_ms: 1000,
      },
    ]);
    const getCachedTraderSnapshots = vi
      .fn()
      .mockResolvedValueOnce([
        {
          portfolio_id: 'tr-1',
          nickname: 'StaleMem',
          avatar_url: null,
          status: 'Active' as const,
          position_show: true,
          time_range: '30D',
          current_copy_count: 1,
          max_copy_count: 100,
          total_copy_count: 1,
          close_lead_count: 0,
          aum_usdt: 1,
          copy_aum_usdt: 1,
          margin_balance_usdt: 1,
          copier_pnl_usdt: 0,
          profit_sharing_rate: 0.1,
          min_copy_usdt: 10,
          roi_30d: 1.0,
          pnl_30d: 1,
          mdd_30d: 1,
          win_rate_30d: 50,
          sharp_ratio: 1,
          win_orders: 1,
          total_orders: 2,
          tags: [],
          roi_curve: [],
          coin_preferences: [],
          leverage_summary: {
            static_wallet_usdt: 1,
            dynamic_equity_usdt: 1,
            total_notional_usdt: 1,
            total_unrealized_pnl_usdt: 0,
            nominal_leverage: 1,
            effective_leverage: 1,
          },
          positions: [],
          timeline: [],
          recent_orders: [],
          position_history: [],
          fetched_at_ms: 100,
        },
      ])
      .mockResolvedValueOnce([
        {
          portfolio_id: 'tr-1',
          nickname: 'FreshDiskTrader',
          avatar_url: null,
          status: 'Active' as const,
          position_show: true,
          time_range: '30D',
          current_copy_count: 200,
          max_copy_count: 500,
          total_copy_count: 300,
          close_lead_count: 50,
          aum_usdt: 999_000,
          copy_aum_usdt: 400_000,
          margin_balance_usdt: 50_000,
          copier_pnl_usdt: 20_000,
          profit_sharing_rate: 0.1,
          min_copy_usdt: 10,
          roi_30d: 42.5,
          pnl_30d: 20_000,
          mdd_30d: 5,
          win_rate_30d: 75,
          sharp_ratio: 2.1,
          win_orders: 15,
          total_orders: 20,
          tags: [],
          roi_curve: [],
          coin_preferences: [],
          leverage_summary: {
            static_wallet_usdt: 50_000,
            dynamic_equity_usdt: 50_000,
            total_notional_usdt: 100_000,
            total_unrealized_pnl_usdt: 500,
            nominal_leverage: 2,
            effective_leverage: 2,
          },
          positions: [],
          timeline: [],
          recent_orders: [],
          position_history: [],
          fetched_at_ms: 999_999,
        },
      ]);

    const bridge = makeMockBridge({
      getRuntimeProfile: vi.fn().mockImplementation(async () => ({
        profile: null,
        sandbox: false,
        has_alert_overlay: false,
        app_version: '0.5.30',
        db_degraded: dbDegraded,
        db_error_summary: dbDegraded ? 'locked' : null,
      })),
      getSettings,
      saveSettings,
      retryOpenPersistentDb,
      listWatchedTraders,
      getCachedTraderSnapshots,
    });

    render(<App bridge={bridge} />);
    // Toggle theme before initial getSettings resolves/recovers
    const toggleBtn = await screen.findByRole('button', { name: '切换主题' });
    await user.click(toggleBtn);

    // Retry opening persistent DB via drawer button
    await user.click(screen.getByRole('button', { name: '系统设置（通知、网络代理、只读 API 与版本更新）' }));
    const retryDbBtn = await screen.findByRole('button', { name: '重试打开磁盘库' });
    await user.click(retryDbBtn);

    // Disk authority should apply feishu_enabled=true & proxy_mode=system_proxy (not stuck settingsDirtyRef!)
    await waitFor(
      () => {
        const feishuCb = screen.getByLabelText(/飞书机器人富文本卡片/) as HTMLInputElement;
        expect(feishuCb.checked).toBe(true);
      },
      { timeout: 5000 },
    );

    // Disk snapshot leverage (2.00x instead of stale 1.00x) must replace stale in-memory snapshot
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await user.click(screen.getByRole('button', { name: '跟单交易' }));
    await user.click(await screen.findByRole('tab', { name: /我的监控/ }));
    expect(await screen.findAllByText('2.00x')).toHaveLength(2);
  }, 15000);
});
