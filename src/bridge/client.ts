import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type {
  AlertEvent,
  AppSettings,
  BcmBridge,
  ChannelKind,
  DispatchOutcome,
  EndpointHealth,
  LobbyPage,
  LobbyQuery,
  SecretKey,
  SecretStatus,
  StoredAlertRecord,
  TestChannelResult,
  TickerTick,
  TraderFullSnapshot,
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
  popup_enabled: true,
  feishu_enabled: false,
  wechat_pushplus_enabled: false,
  wxpusher_enabled: false,
  voice_phone_provider: 'PushPlusVoice',
  voice_phone_enabled: false,
};

const BROWSER_PREVIEW_TICKS: TickerTick[] = [
  {
    symbol: 'BTCUSDT',
    last_price: 96420.5,
    open_price: 93000.0,
    high_price: 96880.0,
    low_price: 93150.0,
    quote_volume: 1_950_000_000,
    event_time_ms: Date.now(),
  },
  {
    symbol: 'ETHUSDT',
    last_price: 3620.25,
    open_price: 3500.0,
    high_price: 3660.0,
    low_price: 3480.0,
    quote_volume: 890_000_000,
    event_time_ms: Date.now(),
  },
  {
    symbol: 'SOLUSDT',
    last_price: 215.4,
    open_price: 204.8,
    high_price: 218.0,
    low_price: 202.1,
    quote_volume: 420_000_000,
    event_time_ms: Date.now(),
  },
];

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
      feishu_webhook_masked: '<empty>',
      pushplus_token_masked: '<empty>',
      wxpusher_app_token_masked: '<empty>',
      wxpusher_uid_masked: '<empty>',
      miaotixing_id_masked: '<empty>',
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
    return [];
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
    return BROWSER_PREVIEW_TICKS;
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
    return { total: 0, items: [] };
  },

  async getTraderSnapshot(portfolioId: string, timeRange = '30D') {
    if (isTauriRuntime()) {
      return invoke<TraderFullSnapshot>('get_trader_snapshot', {
        portfolioId,
        timeRange,
      });
    }
    throw new Error(`Tauri runtime required to fetch live portfolio ${portfolioId}`);
  },

  async getCachedTraderSnapshots() {
    if (isTauriRuntime()) {
      return invoke<TraderFullSnapshot[]>('get_cached_trader_snapshots');
    }
    return [];
  },

  async listWatchedTraders() {
    if (isTauriRuntime()) {
      return invoke<WatchedTraderRecord[]>('list_watched_traders');
    }
    return [];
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
};
