import type { SecretStatus } from '../../src-tauri/crates/bcm-app/bindings/SecretStatus';
import type { TestChannelResult } from '../../src-tauri/crates/bcm-app/bindings/TestChannelResult';
import type { AlertCategory } from '../../src-tauri/crates/bcm-core/bindings/AlertCategory';
import type { AlertEvent } from '../../src-tauri/crates/bcm-core/bindings/AlertEvent';
import type { AlertSeverity } from '../../src-tauri/crates/bcm-core/bindings/AlertSeverity';
import type { AppSettings } from '../../src-tauri/crates/bcm-core/bindings/AppSettings';
import type { EndpointHealth } from '../../src-tauri/crates/bcm-core/bindings/EndpointHealth';
import type { ProxyMode } from '../../src-tauri/crates/bcm-core/bindings/ProxyMode';
import type { ThemeMode } from '../../src-tauri/crates/bcm-core/bindings/ThemeMode';
import type { TickerTick } from '../../src-tauri/crates/bcm-core/bindings/TickerTick';
import type { VoicePhoneProvider } from '../../src-tauri/crates/bcm-core/bindings/VoicePhoneProvider';
import type { ChannelKind } from '../../src-tauri/crates/bcm-notify/bindings/ChannelKind';
import type { DispatchOutcome } from '../../src-tauri/crates/bcm-notify/bindings/DispatchOutcome';
import type { StoredAlertRecord } from '../../src-tauri/crates/bcm-storage/bindings/StoredAlertRecord';

export type {
  AlertCategory,
  AlertEvent,
  AlertSeverity,
  AppSettings,
  ChannelKind,
  DispatchOutcome,
  EndpointHealth,
  ProxyMode,
  SecretStatus,
  StoredAlertRecord,
  TestChannelResult,
  ThemeMode,
  TickerTick,
  VoicePhoneProvider,
};

export type SecretKey =
  | 'feishu_webhook'
  | 'pushplus_token'
  | 'wxpusher_app_token'
  | 'wxpusher_uid'
  | 'miaotixing_id';

export interface BcmBridge {
  getSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<void>;
  saveSecret(key: SecretKey, value: string): Promise<void>;
  getSecretStatus(): Promise<SecretStatus>;
  testChannel(kind: ChannelKind): Promise<TestChannelResult>;
  probeEndpoints(): Promise<EndpointHealth[]>;
  getEndpointHealth(): Promise<EndpointHealth[]>;
  listAlerts(limit: number): Promise<StoredAlertRecord[]>;
  triggerDemoAlert(): Promise<DispatchOutcome>;
  dismissOverlay(): Promise<void>;
  getInitialTicks(): Promise<TickerTick[]>;
  onTickerBatch(cb: (ticks: TickerTick[]) => void): Promise<() => void>;
  onAlertEvent(cb: (ev: AlertEvent) => void): Promise<() => void>;
}
