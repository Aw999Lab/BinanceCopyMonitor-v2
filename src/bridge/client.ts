import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type {
  AlertEvent,
  AppSettings,
  BcmBridge,
  ChannelKind,
  DispatchOutcome,
  EndpointHealth,
  SecretKey,
  SecretStatus,
  StoredAlertRecord,
  TestChannelResult,
  TickerTick,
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

const FALLBACK_TICKS: TickerTick[] = [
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
  {
    symbol: 'BNBUSDT',
    last_price: 658.2,
    open_price: 651.0,
    high_price: 662.0,
    low_price: 648.5,
    quote_volume: 210_000_000,
    event_time_ms: Date.now(),
  },
  {
    symbol: 'DOGEUSDT',
    last_price: 0.4125,
    open_price: 0.4162,
    high_price: 0.421,
    low_price: 0.405,
    quote_volume: 310_000_000,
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
    localSettings = { ...settings };
    if (isTauriRuntime()) {
      await invoke('save_settings', { settings });
    }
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
      message: `[预览模式] 已模拟触发 ${kind}`,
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
        last_error: null,
      },
      {
        base_url: 'https://www.binance.com',
        latency_ms: 28,
        healthy: true,
        last_error: null,
      },
    ];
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

  async getInitialTicks() {
    if (isTauriRuntime()) {
      const live = await invoke<TickerTick[]>('get_initial_ticks');
      return live.length > 0 ? live : FALLBACK_TICKS;
    }
    return FALLBACK_TICKS;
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
};
