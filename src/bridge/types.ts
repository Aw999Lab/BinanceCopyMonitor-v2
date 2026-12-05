import type { SecretStatus } from '../../src-tauri/crates/bcm-app/bindings/SecretStatus';
import type { TestChannelResult } from '../../src-tauri/crates/bcm-app/bindings/TestChannelResult';
import type { CoinPreferenceItem } from '../../src-tauri/crates/bcm-binance/bindings/CoinPreferenceItem';
import type { LobbyPage } from '../../src-tauri/crates/bcm-binance/bindings/LobbyPage';
import type { LobbyQuery } from '../../src-tauri/crates/bcm-binance/bindings/LobbyQuery';
import type { LobbyTraderCard } from '../../src-tauri/crates/bcm-binance/bindings/LobbyTraderCard';
import type { SparklinePoint } from '../../src-tauri/crates/bcm-binance/bindings/SparklinePoint';
import type { TraderFullSnapshot } from '../../src-tauri/crates/bcm-binance/bindings/TraderFullSnapshot';
import type { AlertCategory } from '../../src-tauri/crates/bcm-core/bindings/AlertCategory';
import type { AlertEvent } from '../../src-tauri/crates/bcm-core/bindings/AlertEvent';
import type { AlertSeverity } from '../../src-tauri/crates/bcm-core/bindings/AlertSeverity';
import type { AppSettings } from '../../src-tauri/crates/bcm-core/bindings/AppSettings';
import type { EndpointHealth } from '../../src-tauri/crates/bcm-core/bindings/EndpointHealth';
import type { PortfolioStatus } from '../../src-tauri/crates/bcm-core/bindings/PortfolioStatus';
import type { PositionSideLabel } from '../../src-tauri/crates/bcm-core/bindings/PositionSideLabel';
import type { ProxyMode } from '../../src-tauri/crates/bcm-core/bindings/ProxyMode';
import type { RawOrderFill } from '../../src-tauri/crates/bcm-core/bindings/RawOrderFill';
import type { RawPositionHistory } from '../../src-tauri/crates/bcm-core/bindings/RawPositionHistory';
import type { ThemeMode } from '../../src-tauri/crates/bcm-core/bindings/ThemeMode';
import type { ThreeTierLeverage } from '../../src-tauri/crates/bcm-core/bindings/ThreeTierLeverage';
import type { TickerTick } from '../../src-tauri/crates/bcm-core/bindings/TickerTick';
import type { TimelineActionKind } from '../../src-tauri/crates/bcm-core/bindings/TimelineActionKind';
import type { TimelineNode } from '../../src-tauri/crates/bcm-core/bindings/TimelineNode';
import type { TraderPosition } from '../../src-tauri/crates/bcm-core/bindings/TraderPosition';
import type { VoicePhoneProvider } from '../../src-tauri/crates/bcm-core/bindings/VoicePhoneProvider';
import type { WatchTier } from '../../src-tauri/crates/bcm-core/bindings/WatchTier';
import type { ChannelKind } from '../../src-tauri/crates/bcm-notify/bindings/ChannelKind';
import type { DispatchOutcome } from '../../src-tauri/crates/bcm-notify/bindings/DispatchOutcome';
import type { StoredAlertRecord } from '../../src-tauri/crates/bcm-storage/bindings/StoredAlertRecord';
import type { WatchedTraderRecord } from '../../src-tauri/crates/bcm-storage/bindings/WatchedTraderRecord';

export type {
  AlertCategory,
  AlertEvent,
  AlertSeverity,
  AppSettings,
  ChannelKind,
  CoinPreferenceItem,
  DispatchOutcome,
  EndpointHealth,
  LobbyPage,
  LobbyQuery,
  LobbyTraderCard,
  PortfolioStatus,
  PositionSideLabel,
  ProxyMode,
  RawOrderFill,
  RawPositionHistory,
  SecretStatus,
  SparklinePoint,
  StoredAlertRecord,
  TestChannelResult,
  ThemeMode,
  ThreeTierLeverage,
  TickerTick,
  TimelineActionKind,
  TimelineNode,
  TraderFullSnapshot,
  TraderPosition,
  VoicePhoneProvider,
  WatchedTraderRecord,
  WatchTier,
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
  onAlertToastSilentUpdate(cb: (ev: AlertEvent) => void): Promise<() => void>;

  queryCopyLobby(query: LobbyQuery): Promise<LobbyPage>;
  getTraderSnapshot(portfolioId: string, timeRange?: string): Promise<TraderFullSnapshot>;
  getCachedTraderSnapshots(): Promise<TraderFullSnapshot[]>;
  listWatchedTraders(): Promise<WatchedTraderRecord[]>;
  upsertWatchedTrader(record: WatchedTraderRecord): Promise<WatchedTraderRecord[]>;
  removeWatchedTrader(portfolioId: string): Promise<WatchedTraderRecord[]>;
  onTraderSnapshotUpdated(cb: (snap: TraderFullSnapshot) => void): Promise<() => void>;
}
