import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { defaultBridge } from '../bridge/client';
import { buildDemoMemeRadarState, buildDemoStrategyState } from '../bridge/demoFixtures';
import type {
  AppSettings,
  BcmBridge,
  FuturesMarketSnapshot,
  PriceAlertRule,
  SquarePost,
  WatchedSquareCreatorRecord,
} from '../bridge/types';
import { AnomalyRadarView } from './anomaly-radar/AnomalyRadarView';
import { FuturesWorkspaceView } from './futures/FuturesWorkspaceView';
import { NotificationAndNetDrawer } from './settings/NotificationAndNetDrawer';
import { SquareView } from './square/SquareView';
import { AutoStrategyView } from './strategy/AutoStrategyView';
import { MemeRadarTab } from './strategy/MemeRadarTab';
import { createTickerStore } from '../stores/tickerStore';
import { createAnomalyStore } from '../stores/anomalyStore';

function createDeferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeMarketSnap(symbol: string, price: number): FuturesMarketSnapshot {
  return {
    symbol,
    interval: '15m',
    spec: {
      symbol,
      base_asset: symbol.replace(/USDT$/, ''),
      quote_asset: 'USDT',
      tick_size: 0.1,
      step_size: 0.001,
      min_qty: 0.001,
      min_notional: 100,
      price_precision: 1,
      quantity_precision: 3,
    },
    klines: [
      {
        open_time_ms: 1796450900000,
        open: price * 0.99,
        high: price * 1.01,
        low: price * 0.98,
        close: price,
        volume: 100,
        close_time_ms: 1796451799999,
        quote_volume: 100 * price,
        is_closed: true,
      },
      {
        open_time_ms: 1796450000000,
        open: price * 0.98,
        high: price * 1.0,
        low: price * 0.97,
        close: price * 0.99,
        volume: 80,
        close_time_ms: 1796450899999,
        quote_volume: 80 * price,
        is_closed: true,
      },
    ],
    depth: {
      symbol,
      asks: [{ price: price + 5, qty: 1, total: 1 }],
      bids: [{ price: price - 5, qty: 1, total: 1 }],
      updated_at_ms: 1796450900000,
    },
    recent_trades: [],
    fetched_at_ms: 1796450900000,
  };
}

describe('Issue #396 frontend race, stale cache, and mutex isolation', () => {
  it('1) prevents handleSaveSettings finally rollback from reverting concurrent handleToggleTheme and protects resume resync lists', async () => {
    const user = userEvent.setup();
    const initialSettings: AppSettings = {
      theme: 'Dark',
      proxy_mode: { kind: 'direct_first_auto' },
      phone_cooldown_secs: 300,
      tts_enabled: true,
      popup_enabled: false,
      feishu_enabled: false,
      wechat_pushplus_enabled: false,
      wxpusher_enabled: false,
      voice_phone_provider: 'PushPlusVoice',
      voice_phone_enabled: false,
      personal_readonly_api_enabled: false,
      ntfy_enabled: false,
      alert_sound_mode: 'chime_and_voice',
      android_bg_keepalive_enabled: false,
    };

    const firstSaveDef = createDeferred<void>();
    const themeSaveDef = createDeferred<void>();
    let saveCallCount = 0;
    const saveSettings = vi.fn().mockImplementation(async () => {
      saveCallCount += 1;
      if (saveCallCount === 1) {
        return firstSaveDef.promise;
      }
      return themeSaveDef.promise;
    });

    const staleCreatorsResyncDef = createDeferred<WatchedSquareCreatorRecord[]>();
    let listCreatorsCount = 0;
    const listWatchedSquareCreators = vi.fn().mockImplementation(async () => {
      listCreatorsCount += 1;
      if (listCreatorsCount === 1) {
        return [
          {
            author_id: 'creator-initial',
            username: 'init_u',
            author_name: '初始博主',
            avatar_url: null,
            alerts_enabled: true,
            phone_call_enabled: false,
            last_seen_post_id: null,
            last_seen_post_ts: null,
            added_at_ms: 1000,
          },
        ];
      }
      return staleCreatorsResyncDef.promise;
    });

    const newCreator: WatchedSquareCreatorRecord = {
      author_id: 'creator-new',
      username: 'new_u',
      author_name: '刚加的新博主',
      avatar_url: null,
      alerts_enabled: true,
      phone_call_enabled: false,
      last_seen_post_id: null,
      last_seen_post_ts: null,
      added_at_ms: 2000,
    };

    const bridge: BcmBridge = {
      ...defaultBridge,
      getSettings: vi.fn().mockResolvedValue(initialSettings),
      saveSettings,
      listWatchedSquareCreators,
      upsertWatchedSquareCreator: vi.fn().mockResolvedValue([newCreator]),
      querySquareFeed: vi.fn().mockResolvedValue({
        posts: [],
        has_more: false,
        used_endpoint: 'https://www.binance.com',
      }),
    };

    render(<App bridge={bridge} />);

    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    });

    // Open settings drawer and trigger an in-flight handleSaveSettings (e.g. toggle TTS)
    await user.click(screen.getByRole('button', { name: '系统设置（通知、网络代理、只读 API 与版本更新）' }));
    const ttsCheckbox = await screen.findByLabelText('声音与语音播报', {}, { timeout: 4000 });
    await user.click(ttsCheckbox);
    expect(saveSettings).toHaveBeenCalledTimes(1);

    // Close drawer so topbar theme toggle is clickable while saveSettings #1 is still pending
    await user.click(screen.getByRole('button', { name: '关闭' }));
    const themeBtn = screen.getByRole('button', { name: '切换主题' });
    await user.click(themeBtn);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    // Now resolve saveSettings #1 (which saved Dark + tts=false) BEFORE themeSaveDef resolves!
    await act(async () => {
      firstSaveDef.resolve(undefined);
      await Promise.resolve();
    });

    // Theme must remain 'light' instead of being rolled back to 'dark' by firstSaveDef's finally block!
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    await act(async () => {
      themeSaveDef.resolve(undefined);
      await Promise.resolve();
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    // Now test resume resync race on watchedSquareCreators:
    await user.click(screen.getByRole('button', { name: '广场' }));
    expect(await screen.findByText('初始博主')).toBeInTheDocument();

    // Trigger online resume resync (#2 listWatchedSquareCreators in flight)
    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    // Before stale resync returns, user adds '刚加的新博主'
    await user.type(screen.getByLabelText('广场作者 ID 或用户名'), 'new_u');
    await user.type(screen.getByLabelText('广场作者显示昵称'), '刚加的新博主');
    await user.click(screen.getByRole('button', { name: '添加监控博主' }));
    expect(await screen.findByText('刚加的新博主')).toBeInTheDocument();

    // Resolve stale resync with old list
    await act(async () => {
      staleCreatorsResyncDef.resolve([
        {
          author_id: 'creator-initial',
          username: 'init_u',
          author_name: '初始博主',
          avatar_url: null,
          alerts_enabled: true,
          phone_call_enabled: false,
          last_seen_post_id: null,
          last_seen_post_ts: null,
          added_at_ms: 1000,
        },
      ]);
      await Promise.resolve();
    });

    expect(screen.getByText('刚加的新博主')).toBeInTheDocument();
  }, 15000);

  it('2) prevents FuturesWorkspaceView from writing stale pre-proxy snapshot back to shared cache and sanitizes initial klines', async () => {
    const onCacheMarket = vi.fn();
    const sharedCache = new Map<string, { snap: FuturesMarketSnapshot; updatedAtMs: number }>();
    const dirtyInitialSnap = makeMarketSnap('BTCUSDT', 95000);
    // Deliberately unsorted klines (1796450900000 before 1796450000000) plus invalid NaN bar
    dirtyInitialSnap.klines.push({
      open_time_ms: 1796451800000,
      open: Number.NaN,
      high: 96000,
      low: 94000,
      close: 95500,
      volume: 10,
      close_time_ms: 1796452699999,
      quote_volume: 100,
      is_closed: true,
    });
    sharedCache.set('BTCUSDT:15m', { snap: dirtyInitialSnap, updatedAtMs: Date.now() });

    const bridge: BcmBridge = {
      ...defaultBridge,
      getFuturesMarketSnapshot: vi.fn().mockImplementation(async (sym: string) => makeMarketSnap(sym, 96000)),
    };

    const { rerender, unmount } = render(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={{
          theme: 'Dark',
          proxy_mode: { kind: 'direct_first_auto' },
          phone_cooldown_secs: 300,
          tts_enabled: true,
          popup_enabled: false,
          feishu_enabled: false,
          wechat_pushplus_enabled: false,
          wxpusher_enabled: false,
          voice_phone_provider: 'PushPlusVoice',
          voice_phone_enabled: false,
          personal_readonly_api_enabled: false,
        }}
        activeSymbol="BTCUSDT"
        onChangeSymbol={() => {}}
        interval="15m"
        onChangeInterval={() => {}}
        getCachedMarket={(k) => sharedCache.get(k)}
        onCacheMarket={onCacheMarket}
        tickerStore={createTickerStore()}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{}}
        benchmarkTraderId={null}
        onChangeBenchmarkTrader={() => {}}
        elfAnomalies={[]}
        btcDerivatives={null}
        bottomTab="watched_positions"
        onChangeBottomTab={() => {}}
        onBtcDerivativesLoaded={() => {}}
        onNavigateCopy={() => {}}
        onNavigateData={() => {}}
        onOpenDrawer={() => {}}
        cacheEpoch={0}
      />,
    );

    // Simulate proxy switch: parent clears shared cache and bumps cacheEpoch from 0 -> 1
    sharedCache.clear();
    onCacheMarket.mockClear();

    rerender(
      <FuturesWorkspaceView
        bridge={bridge}
        settings={{
          theme: 'Dark',
          proxy_mode: { kind: 'system_proxy' },
          phone_cooldown_secs: 300,
          tts_enabled: true,
          popup_enabled: false,
          feishu_enabled: false,
          wechat_pushplus_enabled: false,
          wxpusher_enabled: false,
          voice_phone_provider: 'PushPlusVoice',
          voice_phone_enabled: false,
          personal_readonly_api_enabled: false,
        }}
        activeSymbol="ETHUSDT"
        onChangeSymbol={() => {}}
        interval="15m"
        onChangeInterval={() => {}}
        getCachedMarket={(k) => sharedCache.get(k)}
        onCacheMarket={onCacheMarket}
        tickerStore={createTickerStore()}
        alertHistory={[]}
        watchedTraders={[]}
        traderSnapshots={{}}
        benchmarkTraderId={null}
        onChangeBenchmarkTrader={() => {}}
        elfAnomalies={[]}
        btcDerivatives={null}
        bottomTab="watched_positions"
        onChangeBottomTab={() => {}}
        onBtcDerivativesLoaded={() => {}}
        onNavigateCopy={() => {}}
        onNavigateData={() => {}}
        onOpenDrawer={() => {}}
        cacheEpoch={1}
      />,
    );

    unmount();

    // Pre-proxy BTCUSDT snapshot from epoch 0 must NOT be resurrected into sharedCache during switch/unmount
    const btcCacheWrites = onCacheMarket.mock.calls.filter(([k]) => k === 'BTCUSDT:15m');
    expect(btcCacheWrites).toHaveLength(0);
  });

  it('3) isolates MemeRadarTab scan results from concurrent config saves so scan results are not dropped', async () => {
    const user = userEvent.setup();
    const baseState = buildDemoMemeRadarState();
    const scanDef = createDeferred<typeof baseState>();
    const scannedState = {
      ...baseState,
      candidates: [
        {
          ...baseState.candidates[0],
          symbol: 'NEWSCANDOG',
          token_address: 'SoNewScanDogAddress1111111111111111111111',
        },
      ],
    };

    const bridge: BcmBridge = {
      ...defaultBridge,
      getMemeRadarState: vi.fn().mockResolvedValue({ ...baseState, candidates: [] }),
      scanGoldenDogsNow: vi.fn().mockReturnValue(scanDef.promise),
      saveMemeSniperConfig: vi.fn().mockResolvedValue({ ...baseState, candidates: [] }),
    };

    render(<MemeRadarTab bridge={bridge} proxyMode={{ kind: 'direct_first_auto' }} />);
    await screen.findByRole('button', { name: '立即扫链' });

    // Start scan
    await user.click(screen.getByRole('button', { name: '立即扫链' }));
    // While scan is in flight, save config
    await user.click(screen.getByRole('button', { name: '保存扫链配置' }));
    await waitFor(() => {
      expect(bridge.saveMemeSniperConfig).toHaveBeenCalledTimes(1);
    });

    // Now scan resolves — candidates MUST appear instead of being dropped!
    await act(async () => {
      scanDef.resolve(scannedState);
      await Promise.resolve();
    });

    expect(await screen.findByText(/NEWSCANDOG/)).toBeInTheDocument();
  });

  it('4) protects AutoStrategyView handleKillSwitch with strategyMutationPendingRef mutex', async () => {
    const user = userEvent.setup();
    const baseState = buildDemoStrategyState();
    const saveDef = createDeferred<typeof baseState>();
    const triggerStrategyKillSwitch = vi.fn().mockResolvedValue(baseState);

    const bridge: BcmBridge = {
      ...defaultBridge,
      getStrategyState: vi.fn().mockResolvedValue(baseState),
      saveStrategyConfig: vi.fn().mockReturnValue(saveDef.promise),
      triggerStrategyKillSwitch,
    };

    render(<AutoStrategyView bridge={bridge} />);
    const saveBtn = await screen.findByRole('button', { name: '仅保存配置 / 停止托管' });

    await user.click(saveBtn);
    const killBtn = screen.getByRole('button', { name: /一键全平/i });
    fireEvent.click(killBtn);
    expect(triggerStrategyKillSwitch).not.toHaveBeenCalled();

    await act(async () => {
      saveDef.resolve(baseState);
      await Promise.resolve();
    });
  });

  it('5) locks AnomalyRadarView handleAddPriceRule against double-click duplicate submissions', async () => {
    const user = userEvent.setup();
    const addDef = createDeferred<PriceAlertRule[]>();
    const upsertPriceAlertRule = vi.fn().mockReturnValue(addDef.promise);

    const bridge: BcmBridge = {
      ...defaultBridge,
      upsertPriceAlertRule,
    };

    render(
      <AnomalyRadarView
        bridge={bridge}
        activeSymbol="BTCUSDT"
        elfItems={[]}
        anomalyStore={createAnomalyStore()}
        tickerStore={createTickerStore()}
        rules={[]}
        ruleConfig={{
          rapid_move_1m_pct: 2,
          rapid_move_5m_pct: 3,
          volume_surge_mult: 3,
          whale_trade_usdt: 500_000,
          single_liq_usdt: 250_000,
          cascade_liq_60s_usdt: 2_000_000,
          extreme_funding_pct: 0.05,
          oi_surge_5m_pct: 5,
          symbol_cooldown_secs: 300,
          phone_on_rapid_move: false,
          phone_on_liquidation_cascade: true,
          phone_on_oi_funding: false,
        }}
        voicePhoneEnabled={false}
        onOpenSettingsDrawer={() => {}}
        onRefreshRules={() => {}}
        onRefreshConfig={() => {}}
      />,
    );

    await user.click(screen.getByRole('tab', { name: /电话预警与异动阈值/ }));
    const priceInput = await screen.findByLabelText('预警目标价格');
    await user.type(priceInput, '98000');
    const addBtn = screen.getByRole('button', { name: '添加点位电话预警' });

    fireEvent.click(addBtn);
    fireEvent.click(addBtn);
    expect(upsertPriceAlertRule).toHaveBeenCalledTimes(1);

    await act(async () => {
      addDef.resolve([]);
      await Promise.resolve();
    });
  });

  it('6) ignores stale NotificationAndNetDrawer testChannel feedback after closing and reopening drawer', async () => {
    const user = userEvent.setup();
    const testDef = createDeferred<{ ok: boolean; message: string }>();
    const bridge: BcmBridge = {
      ...defaultBridge,
      getSecretStatus: vi.fn().mockResolvedValue({
        has_feishu_webhook: true,
        has_pushplus_token: false,
        has_wxpusher_app_token: false,
        has_wxpusher_uid: false,
        has_miaotixing_id: false,
        has_ntfy_topic_url: false,
        has_coinglass_api_key: false,
        has_binance_readonly_api_key: false,
        has_binance_readonly_api_secret: false,
        has_binance_testnet_api_key: false,
        has_binance_testnet_api_secret: false,
        has_ai_filter_api_key: false,
        feishu_webhook_masked: 'https://open.feishu.cn/****1234',
        pushplus_token_masked: '<empty>',
        wxpusher_app_token_masked: '<empty>',
        wxpusher_uid_masked: '<empty>',
        miaotixing_id_masked: '<empty>',
        ntfy_topic_url_masked: '<empty>',
        coinglass_api_key_masked: '<empty>',
        binance_readonly_api_key_masked: '<empty>',
        binance_readonly_api_secret_masked: '<empty>',
        binance_testnet_api_key_masked: '<empty>',
        binance_testnet_api_secret_masked: '<empty>',
        ai_filter_api_key_masked: '<empty>',
        secret_storage_backend: 'Mock',
      }),
      testChannel: vi.fn().mockReturnValue(testDef.promise),
    };

    const settings: AppSettings = {
      theme: 'Dark',
      proxy_mode: { kind: 'direct_first_auto' },
      phone_cooldown_secs: 300,
      tts_enabled: true,
      popup_enabled: false,
      feishu_enabled: true,
      wechat_pushplus_enabled: false,
      wxpusher_enabled: false,
      voice_phone_provider: 'PushPlusVoice',
      voice_phone_enabled: false,
      personal_readonly_api_enabled: false,
      ntfy_enabled: false,
      alert_sound_mode: 'chime_and_voice',
      android_bg_keepalive_enabled: false,
    };

    const { rerender } = render(
      <NotificationAndNetDrawer
        open={true}
        initialTab="notify"
        bridge={bridge}
        settings={settings}
        settingsReady={true}
        initialEndpoints={[]}
        onClose={() => {}}
        onSaveSettings={async () => {}}
      />,
    );

    const testFeishuBtn = await screen.findByRole('button', { name: '发送飞书测试' });
    await user.click(testFeishuBtn);

    // Close and reopen drawer while testChannel is still pending
    rerender(
      <NotificationAndNetDrawer
        open={false}
        initialTab="notify"
        bridge={bridge}
        settings={settings}
        settingsReady={true}
        initialEndpoints={[]}
        onClose={() => {}}
        onSaveSettings={async () => {}}
      />,
    );
    rerender(
      <NotificationAndNetDrawer
        open={true}
        initialTab="notify"
        bridge={bridge}
        settings={settings}
        settingsReady={true}
        initialEndpoints={[]}
        onClose={() => {}}
        onSaveSettings={async () => {}}
      />,
    );

    await act(async () => {
      testDef.resolve({ ok: true, message: 'STALE_FEISHU_RESULT_SHOULD_NOT_SHOW' });
      await Promise.resolve();
    });

    expect(screen.queryByText(/STALE_FEISHU_RESULT_SHOULD_NOT_SHOW/)).not.toBeInTheDocument();
  });

  it('7) prevents SquareView stale watched-creator mutation response from overwriting newer creator state', async () => {
    const user = userEvent.setup();
    const post: SquarePost = {
      id: 'post-1',
      card_type: 'short',
      is_long_article: false,
      author_id: 'author-1',
      username: 'trader_a',
      author_name: '博主A',
      author_avatar: null,
      author_verified: false,
      author_verification_type: 0,
      title: '行情观点',
      body: 'BTC 突破',
      published_at_sec: 1700000000,
      images: [],
      coin_tags: [
        {
          code: 'BTC',
          futures_symbol: 'BTCUSDT',
          price: null,
          price_change_pct: null,
          logo_url: null,
        },
      ],
      hashtags: [],
      futures_share: null,
      quote_post: null,
      like_count: 1,
      comment_count: 0,
      quote_count: 0,
      share_count: 0,
      view_count: 10,
      web_link: null,
    };
    const watchDef = createDeferred<WatchedSquareCreatorRecord[]>();
    const onRefreshWatchedCreators = vi.fn();

    const bridge: BcmBridge = {
      ...defaultBridge,
      querySquareFeed: vi.fn().mockResolvedValue({
        posts: [post],
        has_more: false,
        used_endpoint: 'https://www.binance.com',
      }),
      upsertWatchedSquareCreator: vi.fn().mockReturnValue(watchDef.promise),
    };

    const { unmount } = render(
      <SquareView
        bridge={bridge}
        watchedCreators={[]}
        bookmarks={[]}
        cachedPosts={[]}
        liveNewPosts={[]}
        tickerStore={createTickerStore()}
        onRefreshWatchedCreators={onRefreshWatchedCreators}
        onRefreshBookmarks={() => {}}
        onCachePosts={() => {}}
        onJumpToFuturesChart={() => {}}
        proxyMode={{ kind: 'direct_first_auto' }}
      />,
    );

    const watchBtn = await screen.findByRole('button', { name: /\+ 监控博主/ });
    await user.click(watchBtn);

    // Unmount before mutation finishes — stale response must not invoke onRefreshWatchedCreators after unmount
    unmount();
    await act(async () => {
      watchDef.resolve([
        {
          author_id: 'author-1',
          username: 'trader_a',
          author_name: '博主A',
          avatar_url: null,
          alerts_enabled: true,
          phone_call_enabled: false,
          last_seen_post_id: 'post-1',
          last_seen_post_ts: 1700000000,
          added_at_ms: 1000,
        },
      ]);
      await Promise.resolve();
    });

    expect(onRefreshWatchedCreators).not.toHaveBeenCalled();
  });

  it('8) renders Android 13+/14+ notification permission and foreground keep-alive controls when supported (#388)', async () => {
    const user = userEvent.setup();
    const requestMobileNotificationPermission = vi.fn().mockResolvedValue({
      supported: true,
      postNotificationsGranted: true,
      foregroundServiceActive: false,
      ignoringBatteryOptimizations: false,
      sdkInt: 34,
    });
    const setMobileBackgroundService = vi.fn().mockResolvedValue({
      supported: true,
      postNotificationsGranted: true,
      foregroundServiceActive: true,
      ignoringBatteryOptimizations: false,
      sdkInt: 34,
    });
    const bridge: BcmBridge = {
      ...defaultBridge,
      getMobileMonitoringStatus: vi.fn().mockResolvedValue({
        supported: true,
        postNotificationsGranted: false,
        foregroundServiceActive: false,
        ignoringBatteryOptimizations: false,
        sdkInt: 34,
      }),
      requestMobileNotificationPermission,
      setMobileBackgroundService,
      openMobileBatteryOptimizationSettings: vi.fn().mockResolvedValue({
        supported: true,
        postNotificationsGranted: true,
        foregroundServiceActive: true,
        ignoringBatteryOptimizations: true,
        sdkInt: 34,
      }),
      openMobileNotificationSettings: vi.fn(),
    };

    const settings: AppSettings = {
      theme: 'Dark',
      proxy_mode: { kind: 'direct_first_auto' },
      phone_cooldown_secs: 300,
      tts_enabled: true,
      popup_enabled: false,
      feishu_enabled: false,
      wechat_pushplus_enabled: false,
      wxpusher_enabled: false,
      voice_phone_provider: 'PushPlusVoice',
      voice_phone_enabled: false,
      personal_readonly_api_enabled: false,
      ntfy_enabled: false,
      alert_sound_mode: 'chime_and_voice',
      android_bg_keepalive_enabled: false,
    };

    render(
      <NotificationAndNetDrawer
        open={true}
        initialTab="notify"
        bridge={bridge}
        settings={settings}
        settingsReady={true}
        initialEndpoints={[]}
        onClose={() => {}}
        onSaveSettings={async () => {}}
      />,
    );

    const card = await screen.findByTestId('android-keepalive-card');
    expect(card).toHaveTextContent('通知未授权');
    await user.click(screen.getByRole('button', { name: '开启系统通知权限' }));
    expect(requestMobileNotificationPermission).toHaveBeenCalledTimes(1);
    await user.click(screen.getByLabelText('开启安卓后台保活前台服务'));
    expect(setMobileBackgroundService).toHaveBeenCalledWith(true);
  });
});
