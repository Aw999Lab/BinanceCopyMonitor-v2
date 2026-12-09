import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { formatChannelLabelZh } from './formatZh';
import { postMatchesSquareCoin } from '../features/square/squareCoinFilter';
import type {
  AlertEvent,
  AnomalyRuleConfig,
  AppSettings,
  AppUpdateInfo,
  AppUpdateProgress,
  BcmBridge,
  ChannelKind,
  DerivativesOverview,
  DispatchOutcome,
  ElfAnomalyItem,
  EndpointHealth,
  FuturesKlineUpdate,
  FuturesMarketSnapshot,
  FuturesMarkPriceUpdate,
  LiquidationOrderTick,
  LobbyPage,
  LobbyQuery,
  OrderBookSnapshot,
  PersonalAccountSnapshot,
  PositionComparisonReport,
  PriceAlertRule,
  PublicTradeTick,
  RuntimeProfileInfo,
  SecretKey,
  SecretStatus,
  SquareCommentsPage,
  SquareFeedPage,
  SquareFeedQuery,
  SquarePost,
  StoredAlertRecord,
  StrategyConfig,
  StrategyDashboardState,
  StrategyPreset,
  TestChannelResult,
  TickerTick,
  TraderFullSnapshot,
  WatchedSquareCreatorRecord,
  WatchedTraderRecord,
} from './types';

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

let demoFixturesPromise: Promise<typeof import('./demoFixtures')> | null = null;
function loadDemoFixtures(): Promise<typeof import('./demoFixtures')> {
  if (!demoFixturesPromise) {
    demoFixturesPromise = import('./demoFixtures');
  }
  return demoFixturesPromise;
}

const FALLBACK_SETTINGS: AppSettings = {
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
};

let localSettings: AppSettings = { ...FALLBACK_SETTINGS };

export const defaultBridge: BcmBridge = {
  async getSettings() {
    if (isTauriRuntime()) {
      return invoke<AppSettings>('get_settings');
    }
    return { ...localSettings };
  },

  async saveSettings(settings: AppSettings) {
    if (isTauriRuntime()) {
      await invoke('save_settings', { settings });
    }
    localSettings = { ...settings };
  },

  async onSettingsUpdated(cb: (settings: AppSettings) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<AppSettings>('settings-updated', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },

  async saveSecret(key: SecretKey, value: string) {
    if (isTauriRuntime()) {
      await invoke('save_secret', { key, value });
    }
  },

  async getSecretStatus() {
    if (isTauriRuntime()) {
      return invoke<SecretStatus>('get_secret_status');
    }
    return {
      has_feishu_webhook: false,
      has_pushplus_token: false,
      has_wxpusher_app_token: false,
      has_wxpusher_uid: false,
      has_miaotixing_id: false,
      has_coinglass_api_key: false,
      has_binance_readonly_api_key: false,
      has_binance_readonly_api_secret: false,
      has_binance_testnet_api_key: false,
      has_binance_testnet_api_secret: false,
      has_ai_filter_api_key: false,
      feishu_webhook_masked: '<empty>',
      pushplus_token_masked: '<empty>',
      wxpusher_app_token_masked: '<empty>',
      wxpusher_uid_masked: '<empty>',
      miaotixing_id_masked: '<empty>',
      coinglass_api_key_masked: '<empty>',
      binance_readonly_api_key_masked: '<empty>',
      binance_readonly_api_secret_masked: '<empty>',
      binance_testnet_api_key_masked: '<empty>',
      binance_testnet_api_secret_masked: '<empty>',
      ai_filter_api_key_masked: '<empty>',
      secret_storage_backend: 'Browser Preview',
    };
  },

  async testChannel(kind: ChannelKind) {
    if (isTauriRuntime()) {
      return invoke<TestChannelResult>('test_channel', { kind });
    }
    return {
      ok: true,
      message: `[浏览器预览模式] 已模拟触发 ${formatChannelLabelZh(kind)}`,
    };
  },

  async probeEndpoints() {
    if (isTauriRuntime()) {
      return invoke<EndpointHealth[]>('probe_endpoints');
    }
    return [
      {
        base_url: 'https://fapi.binance.com',
        latency_ms: 16,
        healthy: true,
        via_proxy: false,
        last_error: null,
      },
      {
        base_url: 'https://www.binance.com',
        latency_ms: 28,
        healthy: true,
        via_proxy: false,
        last_error: null,
      },
    ];
  },

  async getEndpointHealth() {
    if (isTauriRuntime()) {
      return invoke<EndpointHealth[]>('get_endpoint_health');
    }
    return this.probeEndpoints();
  },

  async listAlerts(limit: number) {
    if (isTauriRuntime()) {
      return invoke<StoredAlertRecord[]>('list_alerts', { limit });
    }
    const { DEMO_ALERT_RECORDS } = await loadDemoFixtures();
    return DEMO_ALERT_RECORDS.slice(0, limit);
  },

  async triggerDemoAlert() {
    if (isTauriRuntime()) {
      return invoke<DispatchOutcome>('trigger_demo_alert');
    }
    return {
      delivered: [],
      skipped_cooldown: [],
      errors: [],
    };
  },

  async dismissOverlay() {
    if (isTauriRuntime()) {
      await invoke('dismiss_alert_overlay');
    }
  },

  async getInitialTicks() {
    if (isTauriRuntime()) {
      return invoke<TickerTick[]>('get_initial_ticks');
    }
    const { DEMO_TICKS } = await loadDemoFixtures();
    return DEMO_TICKS;
  },

  async onTickerBatch(cb: (ticks: TickerTick[]) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<TickerTick[]>('ticker-batch', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },

  async onAlertEvent(cb: (ev: AlertEvent) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<AlertEvent>('alert-event', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },

  async onAlertToastSilentUpdate(cb: (ev: AlertEvent) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<AlertEvent>('alert-toast-silent-update', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },

  async queryCopyLobby(query: LobbyQuery, force?: boolean) {
    if (isTauriRuntime()) {
      return invoke<LobbyPage>(
        'query_copy_lobby',
        force ? { query, force } : { query },
      );
    }
    const [{ buildDemoLobbyPage }, { sortLobbyCards }] = await Promise.all([
      loadDemoFixtures(),
      import('../features/copy-trading/lobbySort'),
    ]);
    const page = buildDemoLobbyPage();
    const kw = query.nickname?.trim().toLowerCase();
    let items = page.items;
    if (query.hide_full) {
      items = items.filter((c) => c.current_copy_count < c.max_copy_count);
    }
    if (kw) {
      items = items.filter(
        (c) => c.nickname.toLowerCase().includes(kw) || c.portfolio_id.includes(kw),
      );
    }
    items = sortLobbyCards(items, query.data_type);
    return { total: items.length, items };
  },

  async getCachedCopyLobby() {
    if (isTauriRuntime()) {
      return invoke<LobbyPage | null>('get_cached_copy_lobby');
    }
    return null;
  },

  async getTraderSnapshot(portfolioId: string, timeRange = '30D') {
    if (isTauriRuntime()) {
      return invoke<TraderFullSnapshot>('get_trader_snapshot', {
        portfolioId,
        timeRange,
      });
    }
    const { DEMO_TRADER_SNAPSHOTS } = await loadDemoFixtures();
    const base =
      DEMO_TRADER_SNAPSHOTS[portfolioId] ?? Object.values(DEMO_TRADER_SNAPSHOTS)[0];
    return { ...base, portfolio_id: portfolioId, time_range: timeRange };
  },

  async getCachedTraderSnapshots() {
    if (isTauriRuntime()) {
      return invoke<TraderFullSnapshot[]>('get_cached_trader_snapshots');
    }
    const { DEMO_TRADER_SNAPSHOTS } = await loadDemoFixtures();
    return Object.values(DEMO_TRADER_SNAPSHOTS);
  },

  async listWatchedTraders() {
    if (isTauriRuntime()) {
      return invoke<WatchedTraderRecord[]>('list_watched_traders');
    }
    const { DEMO_WATCHED_TRADERS } = await loadDemoFixtures();
    return DEMO_WATCHED_TRADERS;
  },

  async upsertWatchedTrader(record: WatchedTraderRecord) {
    if (isTauriRuntime()) {
      return invoke<WatchedTraderRecord[]>('upsert_watched_trader', { record });
    }
    return [record];
  },

  async removeWatchedTrader(portfolioId: string) {
    if (isTauriRuntime()) {
      return invoke<WatchedTraderRecord[]>('remove_watched_trader', { portfolioId });
    }
    return [];
  },

  async onTraderSnapshotUpdated(cb: (snap: TraderFullSnapshot) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<TraderFullSnapshot>('trader-snapshot-updated', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },

  async getDerivativesOverview(symbol: string, period = '5m') {
    if (isTauriRuntime()) {
      return invoke<DerivativesOverview>('get_derivatives_overview', { symbol, period });
    }
    const { buildDemoDerivativesOverview } = await loadDemoFixtures();
    return buildDemoDerivativesOverview(symbol, period);
  },

  async listElfAnomalies(limit: number) {
    if (isTauriRuntime()) {
      return invoke<ElfAnomalyItem[]>('list_elf_anomalies', { limit });
    }
    const { DEMO_ELF_ANOMALIES } = await loadDemoFixtures();
    return DEMO_ELF_ANOMALIES.slice(0, limit);
  },

  async getAnomalyRuleConfig() {
    if (isTauriRuntime()) {
      return invoke<AnomalyRuleConfig>('get_anomaly_rule_config');
    }
    return {
      rapid_move_1m_pct: 2.2,
      rapid_move_5m_pct: 4.0,
      volume_surge_mult: 3.5,
      whale_trade_usdt: 500_000,
      single_liq_usdt: 100_000,
      cascade_liq_60s_usdt: 500_000,
      extreme_funding_pct: 0.1,
      oi_surge_5m_pct: 3.0,
      symbol_cooldown_secs: 300,
      phone_on_rapid_move: true,
      phone_on_liquidation_cascade: true,
      phone_on_oi_funding: false,
    };
  },

  async getAnomalyWsStatus() {
    if (isTauriRuntime()) {
      return invoke<import('./types').AnomalyWsStatus>('get_anomaly_ws_status');
    }
    const now = Date.now();
    return {
      connected: true,
      active_endpoint: 'fstream.binance.com/market',
      using_proxy: false,
      last_error: null,
      connected_at_ms: now - 60_000,
      last_frame_at_ms: now - 1_000,
      last_liq_at_ms: now - 15_000,
      total_frames: 120,
      total_liq_events: 4,
    };
  },

  async saveAnomalyRuleConfig(config: AnomalyRuleConfig) {
    if (isTauriRuntime()) {
      return invoke<AnomalyRuleConfig>('save_anomaly_rule_config', { config });
    }
    return config;
  },

  async listPriceAlertRules() {
    if (isTauriRuntime()) {
      return invoke<PriceAlertRule[]>('list_price_alert_rules');
    }
    const { DEMO_PRICE_RULES } = await loadDemoFixtures();
    return DEMO_PRICE_RULES;
  },

  async upsertPriceAlertRule(rule: PriceAlertRule) {
    if (isTauriRuntime()) {
      return invoke<PriceAlertRule[]>('upsert_price_alert_rule', { rule });
    }
    return [rule];
  },

  async deletePriceAlertRule(id: string) {
    if (isTauriRuntime()) {
      return invoke<PriceAlertRule[]>('delete_price_alert_rule', { id });
    }
    return [];
  },

  async onElfAnomalyEvent(cb: (item: ElfAnomalyItem) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<ElfAnomalyItem>('elf-anomaly-event', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },

  async onLiquidationTick(cb: (tick: LiquidationOrderTick) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<LiquidationOrderTick>('liquidation-tick', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },

  async onAnomalyWsStatus(cb: (status: import('./types').AnomalyWsStatus) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<import('./types').AnomalyWsStatus>('anomaly-ws-status', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },

  async onDerivativesOverviewUpdated(cb: (ov: DerivativesOverview) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<DerivativesOverview>('derivatives-overview-updated', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },

  async getFuturesMarketSnapshot(symbol: string, interval: string) {
    if (isTauriRuntime()) {
      return invoke<FuturesMarketSnapshot>('get_futures_market_snapshot', {
        symbol,
        interval,
      });
    }
    const { buildDemoFuturesSnapshot } = await loadDemoFixtures();
    return buildDemoFuturesSnapshot(symbol, interval);
  },

  async subscribeFuturesMarket(symbol: string, interval: string) {
    if (isTauriRuntime()) {
      await invoke('subscribe_futures_market', { symbol, interval });
    }
  },

  async onFuturesKlineUpdate(cb: (upd: FuturesKlineUpdate) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<FuturesKlineUpdate>('futures-kline-update', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },

  async onFuturesDepthUpdate(cb: (ob: OrderBookSnapshot) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<OrderBookSnapshot>('futures-depth-update', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },

  async onFuturesTradeTick(cb: (tr: PublicTradeTick) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<PublicTradeTick>('futures-trade-tick', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },

  async onFuturesMarkPriceUpdate(cb: (upd: FuturesMarkPriceUpdate) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<FuturesMarkPriceUpdate>('futures-mark-price-update', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },

  async querySquareFeed(query: SquareFeedQuery, force?: boolean) {
    if (isTauriRuntime()) {
      return invoke<SquareFeedPage>(
        'query_square_feed',
        force ? { query, force: true } : { query },
      );
    }
    void force;
    const { buildDemoSquareFeed } = await loadDemoFixtures();
    const page = buildDemoSquareFeed();
    if (query.tab === 'Discover' && query.coin) {
      return {
        ...page,
        posts: page.posts.filter((p) => postMatchesSquareCoin(p, query.coin!)),
        has_more: false,
      };
    }
    return page;
  },

  async getSquareComments(postId: string, pageIndex: number, pageSize: number) {
    if (isTauriRuntime()) {
      return invoke<SquareCommentsPage>('get_square_comments', {
        postId,
        pageIndex,
        pageSize,
      });
    }
    void pageIndex;
    void pageSize;
    const { buildDemoSquareComments } = await loadDemoFixtures();
    return buildDemoSquareComments(postId);
  },

  async listWatchedSquareCreators() {
    if (isTauriRuntime()) {
      return invoke<WatchedSquareCreatorRecord[]>('list_watched_square_creators');
    }
    const { DEMO_WATCHED_CREATORS } = await loadDemoFixtures();
    return DEMO_WATCHED_CREATORS;
  },

  async upsertWatchedSquareCreator(record: WatchedSquareCreatorRecord) {
    if (isTauriRuntime()) {
      return invoke<WatchedSquareCreatorRecord[]>('upsert_watched_square_creator', { record });
    }
    return [record];
  },

  async removeWatchedSquareCreator(authorId: string) {
    if (isTauriRuntime()) {
      return invoke<WatchedSquareCreatorRecord[]>('remove_watched_square_creator', { authorId });
    }
    return [];
  },

  async listSquareBookmarks() {
    if (isTauriRuntime()) {
      return invoke<SquarePost[]>('list_square_bookmarks');
    }
    return [];
  },

  async toggleSquareBookmark(post: SquarePost) {
    if (isTauriRuntime()) {
      return invoke<SquarePost[]>('toggle_square_bookmark', { post });
    }
    return [post];
  },

  async listCachedSquarePosts(limit: number) {
    if (isTauriRuntime()) {
      return invoke<SquarePost[]>('list_cached_square_posts', { limit });
    }
    return [];
  },

  async onSquareNewPost(cb: (post: SquarePost) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<SquarePost>('square-new-post', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },

  async getPersonalAccountSnapshot() {
    if (isTauriRuntime()) {
      return invoke<PersonalAccountSnapshot>('get_personal_account_snapshot');
    }
    throw new Error('个人只读 API 仓位对照仅在桌面/Android 客户端加密沙盒内运行');
  },

  async comparePersonalWithTrader(portfolioId: string, copyRatio: number, timeRange = '30D') {
    if (isTauriRuntime()) {
      return invoke<PositionComparisonReport>('compare_personal_with_trader', {
        portfolioId,
        copyRatio,
        timeRange,
      });
    }
    throw new Error('个人只读 API 仓位对照仅在桌面/Android 客户端加密沙盒内运行');
  },

  async checkAppUpdate() {
    if (isTauriRuntime()) {
      return invoke<AppUpdateInfo>('check_app_update');
    }
    return {
      supported: false,
      update_available: false,
      current_version: '',
      latest_version: null,
      release_notes: null,
      published_at: null,
      release_url: 'https://github.com/Aw999Lab/bcm-terminal/releases/latest',
    };
  },

  async installAppUpdate() {
    if (isTauriRuntime()) {
      return invoke<boolean>('install_app_update');
    }
    return false;
  },

  async onAppUpdateProgress(cb: (progress: AppUpdateProgress) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<AppUpdateProgress>('app-update-progress', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },

  async getRuntimeProfile() {
    if (isTauriRuntime()) {
      return invoke<RuntimeProfileInfo>('get_runtime_profile');
    }
    return { profile: null, sandbox: false, has_alert_overlay: false, app_version: '' };
  },

  async getStrategyState() {
    if (isTauriRuntime()) {
      return invoke<StrategyDashboardState>('get_strategy_state');
    }
    return { ...localStrategyState };
  },

  async saveStrategyConfig(config: StrategyConfig) {
    if (isTauriRuntime()) {
      return invoke<StrategyDashboardState>('save_strategy_config', { config });
    }
    const clampNum = (v: number, min: number, max: number, fallback: number) =>
      Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
    const safeConfig: StrategyConfig = {
      ...config,
      risk: {
        ...config.risk,
        risk_per_trade_pct: clampNum(config.risk.risk_per_trade_pct, 0.25, 5, 1),
        max_leverage: Math.round(clampNum(config.risk.max_leverage, 1, 20, 5)),
        daily_max_drawdown_pct: clampNum(config.risk.daily_max_drawdown_pct, 1, 25, 3),
        max_open_positions: Math.round(clampNum(config.risk.max_open_positions, 1, 5, 2)),
        initial_capital_usdt: clampNum(config.risk.initial_capital_usdt, 10, 10_000_000, 1000),
      },
    };
    localStrategyState = {
      ...localStrategyState,
      config: safeConfig,
      logs: [
        {
          timestamp_ms: Date.now(),
          level: 'INFO',
          symbol: 'SYSTEM',
          message: `[浏览器预览] 已更新策略配置 (${safeConfig.preset})`,
        },
        ...localStrategyState.logs,
      ],
    };
    return { ...localStrategyState };
  },

  async runStrategyBacktest(
    symbol: string,
    interval: string,
    preset: StrategyPreset,
    limit = 240,
  ) {
    if (isTauriRuntime()) {
      return invoke<import('./types').BacktestReport>('run_strategy_backtest', {
        symbol,
        interval,
        preset,
        limit,
      });
    }
    return buildMockBacktestReport(symbol, interval, preset);
  },

  async compareStrategyPresets(symbol: string, interval: string, limit = 240) {
    if (isTauriRuntime()) {
      return invoke<import('./types').BacktestReport[]>('compare_strategy_presets', {
        symbol,
        interval,
        limit,
      });
    }
    const presets: StrategyPreset[] = [
      'RegimeAdaptive',
      'TrendBreakout',
      'MeanReversion',
      'CompoundRollingExp',
    ];
    return presets.map((p) => buildMockBacktestReport(symbol, interval, p));
  },

  async resetPaperPortfolio(initialCapitalUsdt: number) {
    const safeCap = Number.isFinite(initialCapitalUsdt)
      ? Math.min(10_000_000, Math.max(10, initialCapitalUsdt))
      : 1000;
    if (isTauriRuntime()) {
      return invoke<StrategyDashboardState>('reset_paper_portfolio', { initialCapitalUsdt: safeCap });
    }
    localStrategyState = {
      ...localStrategyState,
      config: {
        ...localStrategyState.config,
        risk: { ...localStrategyState.config.risk, initial_capital_usdt: safeCap },
      },
      portfolio: {
        ...localStrategyState.portfolio,
        initial_capital_usdt: safeCap,
        available_margin_usdt: safeCap,
        equity_usdt: safeCap,
        daily_anchor_equity_usdt: safeCap,
        circuit_breaker_reason: null,
        kill_switch_triggered: false,
        open_positions: [],
      },
    };
    return { ...localStrategyState };
  },

  async triggerStrategyKillSwitch() {
    if (isTauriRuntime()) {
      return invoke<StrategyDashboardState>('trigger_strategy_kill_switch');
    }
    localStrategyState = {
      ...localStrategyState,
      config: { ...localStrategyState.config, auto_enabled: false },
      portfolio: {
        ...localStrategyState.portfolio,
        kill_switch_triggered: true,
        open_positions: [],
      },
    };
    return { ...localStrategyState };
  },

  async testTestnetConnection() {
    if (isTauriRuntime()) {
      return invoke<TestChannelResult>('test_testnet_connection');
    }
    return {
      ok: true,
      message: '[浏览器预览模式] Binance Futures Testnet 模拟连通正常 (5000.00 USDT)',
    };
  },

  async onStrategyStateUpdated(cb: (state: StrategyDashboardState) => void) {
    if (isTauriRuntime()) {
      const unlisten = await listen<StrategyDashboardState>('strategy-state-updated', (ev) => {
        cb(ev.payload);
      });
      return unlisten;
    }
    return () => {};
  },
};

let localStrategyState: StrategyDashboardState = {
  config: {
    auto_enabled: false,
    mode: 'Paper',
    preset: 'RegimeAdaptive',
    symbols: ['BTCUSDT', 'ETHUSDT', 'MUUSDT', 'SNDKUSDT', 'CLUSDT'],
    interval: '15m',
    risk: {
      risk_per_trade_pct: 1.0,
      max_leverage: 5,
      daily_max_drawdown_pct: 3.0,
      max_open_positions: 2,
      initial_capital_usdt: 1000,
    },
    ai_filter: {
      enabled: false,
      endpoint_url: 'https://api.openai.com/v1/chat/completions',
      model: 'gpt-4o-mini',
      timeout_secs: 6,
    },
  },
  portfolio: {
    initial_capital_usdt: 1000,
    available_margin_usdt: 1000,
    equity_usdt: 1000,
    daily_anchor_equity_usdt: 1000,
    last_day_bucket: 0,
    circuit_breaker_reason: null,
    kill_switch_triggered: false,
    open_positions: [],
    closed_trades: [],
    last_regime: 'Ranging',
  },
  logs: [],
};

function buildMockBacktestReport(
  symbol: string,
  interval: string,
  preset: StrategyPreset,
): import('./types').BacktestReport {
  const labels: Record<StrategyPreset, string> = {
    RegimeAdaptive: 'AI 市场状态自适应 (推荐)',
    TrendBreakout: '趋势突破跟踪 (低回撤)',
    MeanReversion: '均值回归反打 (高胜率)',
    CompoundRollingExp: '小资金浮盈滚仓实验 (高风险)',
  };
  const ret =
    preset === 'RegimeAdaptive' ? 14.8 : preset === 'TrendBreakout' ? 11.2 : preset === 'MeanReversion' ? 8.6 : -38.4;
  return {
    symbol,
    interval,
    preset,
    preset_label: labels[preset],
    high_risk: preset === 'CompoundRollingExp',
    bar_count: 240,
    initial_capital_usdt: 1000,
    final_equity_usdt: Number((1000 * (1 + ret / 100)).toFixed(2)),
    total_return_pct: ret,
    max_drawdown_pct: preset === 'CompoundRollingExp' ? 49.5 : preset === 'MeanReversion' ? 3.4 : 4.2,
    win_rate_pct: preset === 'MeanReversion' ? 66.7 : preset === 'RegimeAdaptive' ? 56.2 : preset === 'TrendBreakout' ? 45.0 : 28.0,
    profit_factor: preset === 'CompoundRollingExp' ? 0.62 : 2.15,
    sharpe_ratio: preset === 'CompoundRollingExp' ? -0.9 : 2.04,
    total_trades: 16,
    liquidation_count: preset === 'CompoundRollingExp' ? 1 : 0,
    equity_curve: [
      { timestamp_ms: 1, equity_usdt: 1000, drawdown_pct: 0 },
      { timestamp_ms: 2, equity_usdt: 1045, drawdown_pct: 0 },
      { timestamp_ms: 3, equity_usdt: Number((1000 * (1 + ret / 100)).toFixed(2)), drawdown_pct: 2.1 },
    ],
    trades: [],
  };
}
