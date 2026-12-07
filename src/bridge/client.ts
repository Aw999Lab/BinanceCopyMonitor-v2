import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  buildDemoDerivativesOverview,
  buildDemoFuturesSnapshot,
  buildDemoLobbyPage,
  buildDemoSquareComments,
  buildDemoSquareFeed,
  DEMO_ALERT_RECORDS,
  DEMO_ELF_ANOMALIES,
  DEMO_PRICE_RULES,
  DEMO_TICKS,
  DEMO_TRADER_SNAPSHOTS,
  DEMO_WATCHED_CREATORS,
  DEMO_WATCHED_TRADERS,
} from './demoFixtures';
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
  TestChannelResult,
  TickerTick,
  TraderFullSnapshot,
  WatchedSquareCreatorRecord,
  WatchedTraderRecord,
} from './types';

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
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
      feishu_webhook_masked: '<empty>',
      pushplus_token_masked: '<empty>',
      wxpusher_app_token_masked: '<empty>',
      wxpusher_uid_masked: '<empty>',
      miaotixing_id_masked: '<empty>',
      coinglass_api_key_masked: '<empty>',
      binance_readonly_api_key_masked: '<empty>',
      binance_readonly_api_secret_masked: '<empty>',
      secret_storage_backend: 'Browser Preview',
    };
  },

  async testChannel(kind: ChannelKind) {
    if (isTauriRuntime()) {
      return invoke<TestChannelResult>('test_channel', { kind });
    }
    return {
      ok: true,
      message: `[浏览器预览模式] 已模拟触发 ${kind}`,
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

  async queryCopyLobby(query: LobbyQuery) {
    if (isTauriRuntime()) {
      return invoke<LobbyPage>('query_copy_lobby', { query });
    }
    const page = buildDemoLobbyPage();
    const kw = query.nickname?.trim().toLowerCase();
    if (!kw) return page;
    const filtered = page.items.filter(
      (c) => c.nickname.toLowerCase().includes(kw) || c.portfolio_id.includes(kw),
    );
    return { total: filtered.length, items: filtered };
  },

  async getTraderSnapshot(portfolioId: string, timeRange = '30D') {
    if (isTauriRuntime()) {
      return invoke<TraderFullSnapshot>('get_trader_snapshot', {
        portfolioId,
        timeRange,
      });
    }
    const base =
      DEMO_TRADER_SNAPSHOTS[portfolioId] ?? Object.values(DEMO_TRADER_SNAPSHOTS)[0];
    return { ...base, portfolio_id: portfolioId, time_range: timeRange };
  },

  async getCachedTraderSnapshots() {
    if (isTauriRuntime()) {
      return invoke<TraderFullSnapshot[]>('get_cached_trader_snapshots');
    }
    return Object.values(DEMO_TRADER_SNAPSHOTS);
  },

  async listWatchedTraders() {
    if (isTauriRuntime()) {
      return invoke<WatchedTraderRecord[]>('list_watched_traders');
    }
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
    return buildDemoDerivativesOverview(symbol, period);
  },

  async listElfAnomalies(limit: number) {
    if (isTauriRuntime()) {
      return invoke<ElfAnomalyItem[]>('list_elf_anomalies', { limit });
    }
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

  async querySquareFeed(query: SquareFeedQuery) {
    if (isTauriRuntime()) {
      return invoke<SquareFeedPage>('query_square_feed', { query });
    }
    void query;
    return buildDemoSquareFeed();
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
    return buildDemoSquareComments(postId);
  },

  async listWatchedSquareCreators() {
    if (isTauriRuntime()) {
      return invoke<WatchedSquareCreatorRecord[]>('list_watched_square_creators');
    }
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
      current_version: '0.1.0',
      latest_version: null,
      release_notes: null,
      published_at: null,
      release_url: 'https://github.com/Aw999Lab/BinanceCopyMonitor-v2/releases/latest',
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
    return { profile: null, sandbox: false, has_alert_overlay: false };
  },
};
