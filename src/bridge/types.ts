import type { AnomalyKind } from '../../src-tauri/crates/bcm-anomaly/bindings/AnomalyKind';
import type { AnomalyRuleConfig } from '../../src-tauri/crates/bcm-anomaly/bindings/AnomalyRuleConfig';
import type { DerivativesOverview } from '../../src-tauri/crates/bcm-anomaly/bindings/DerivativesOverview';
import type { ElfAnomalyItem } from '../../src-tauri/crates/bcm-anomaly/bindings/ElfAnomalyItem';
import type { FundingRateRankItem } from '../../src-tauri/crates/bcm-anomaly/bindings/FundingRateRankItem';
import type { LiquidationClusterBand } from '../../src-tauri/crates/bcm-anomaly/bindings/LiquidationClusterBand';
import type { LiquidationOrderTick } from '../../src-tauri/crates/bcm-anomaly/bindings/LiquidationOrderTick';
import type { LongShortRatioPoint } from '../../src-tauri/crates/bcm-anomaly/bindings/LongShortRatioPoint';
import type { OiSeriesPoint } from '../../src-tauri/crates/bcm-anomaly/bindings/OiSeriesPoint';
import type { PriceAlertRule } from '../../src-tauri/crates/bcm-anomaly/bindings/PriceAlertRule';
import type { PriceCondition } from '../../src-tauri/crates/bcm-anomaly/bindings/PriceCondition';
import type { TakerVolumePoint } from '../../src-tauri/crates/bcm-anomaly/bindings/TakerVolumePoint';
import type { AppUpdateInfo } from '../../src-tauri/crates/bcm-app/bindings/AppUpdateInfo';
import type { AppUpdateProgress } from '../../src-tauri/crates/bcm-app/bindings/AppUpdateProgress';
import type { FuturesKlineUpdate } from '../../src-tauri/crates/bcm-app/bindings/FuturesKlineUpdate';
import type { RuntimeProfileInfo } from '../../src-tauri/crates/bcm-app/bindings/RuntimeProfileInfo';
import type { SecretStatus } from '../../src-tauri/crates/bcm-app/bindings/SecretStatus';
import type { TestChannelResult } from '../../src-tauri/crates/bcm-app/bindings/TestChannelResult';
import type { CoinPreferenceItem } from '../../src-tauri/crates/bcm-binance/bindings/CoinPreferenceItem';
import type { FuturesMarketSnapshot } from '../../src-tauri/crates/bcm-binance/bindings/FuturesMarketSnapshot';
import type { LobbyPage } from '../../src-tauri/crates/bcm-binance/bindings/LobbyPage';
import type { LobbyQuery } from '../../src-tauri/crates/bcm-binance/bindings/LobbyQuery';
import type { LobbyTraderCard } from '../../src-tauri/crates/bcm-binance/bindings/LobbyTraderCard';
import type { SparklinePoint } from '../../src-tauri/crates/bcm-binance/bindings/SparklinePoint';
import type { SquareCoinTag } from '../../src-tauri/crates/bcm-binance/bindings/SquareCoinTag';
import type { SquareComment } from '../../src-tauri/crates/bcm-binance/bindings/SquareComment';
import type { SquareCommentsPage } from '../../src-tauri/crates/bcm-binance/bindings/SquareCommentsPage';
import type { SquareFeedPage } from '../../src-tauri/crates/bcm-binance/bindings/SquareFeedPage';
import type { SquareFeedQuery } from '../../src-tauri/crates/bcm-binance/bindings/SquareFeedQuery';
import type { SquareFeedTab } from '../../src-tauri/crates/bcm-binance/bindings/SquareFeedTab';
import type { SquareFuturesShare } from '../../src-tauri/crates/bcm-binance/bindings/SquareFuturesShare';
import type { SquarePost } from '../../src-tauri/crates/bcm-binance/bindings/SquarePost';
import type { SquareQuotedPost } from '../../src-tauri/crates/bcm-binance/bindings/SquareQuotedPost';
import type { TraderFullSnapshot } from '../../src-tauri/crates/bcm-binance/bindings/TraderFullSnapshot';
import type { AlertCategory } from '../../src-tauri/crates/bcm-core/bindings/AlertCategory';
import type { AlertEvent } from '../../src-tauri/crates/bcm-core/bindings/AlertEvent';
import type { AlertSeverity } from '../../src-tauri/crates/bcm-core/bindings/AlertSeverity';
import type { AppSettings } from '../../src-tauri/crates/bcm-core/bindings/AppSettings';
import type { CopySizingInput } from '../../src-tauri/crates/bcm-core/bindings/CopySizingInput';
import type { CopySizingResult } from '../../src-tauri/crates/bcm-core/bindings/CopySizingResult';
import type { DeviationStatus } from '../../src-tauri/crates/bcm-core/bindings/DeviationStatus';
import type { EndpointHealth } from '../../src-tauri/crates/bcm-core/bindings/EndpointHealth';
import type { KlineBar } from '../../src-tauri/crates/bcm-core/bindings/KlineBar';
import type { OrderBookLevel } from '../../src-tauri/crates/bcm-core/bindings/OrderBookLevel';
import type { OrderBookSnapshot } from '../../src-tauri/crates/bcm-core/bindings/OrderBookSnapshot';
import type { PersonalAccountSnapshot } from '../../src-tauri/crates/bcm-core/bindings/PersonalAccountSnapshot';
import type { PersonalPosition } from '../../src-tauri/crates/bcm-core/bindings/PersonalPosition';
import type { PortfolioStatus } from '../../src-tauri/crates/bcm-core/bindings/PortfolioStatus';
import type { PositionComparisonReport } from '../../src-tauri/crates/bcm-core/bindings/PositionComparisonReport';
import type { PositionDeviationRow } from '../../src-tauri/crates/bcm-core/bindings/PositionDeviationRow';
import type { PositionSideLabel } from '../../src-tauri/crates/bcm-core/bindings/PositionSideLabel';
import type { ProxyMode } from '../../src-tauri/crates/bcm-core/bindings/ProxyMode';
import type { PublicTradeTick } from '../../src-tauri/crates/bcm-core/bindings/PublicTradeTick';
import type { RawOrderFill } from '../../src-tauri/crates/bcm-core/bindings/RawOrderFill';
import type { RawPositionHistory } from '../../src-tauri/crates/bcm-core/bindings/RawPositionHistory';
import type { SymbolTradeSpec } from '../../src-tauri/crates/bcm-core/bindings/SymbolTradeSpec';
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
import type { WatchedSquareCreatorRecord } from '../../src-tauri/crates/bcm-storage/bindings/WatchedSquareCreatorRecord';
import type { WatchedTraderRecord } from '../../src-tauri/crates/bcm-storage/bindings/WatchedTraderRecord';

export type {
  AlertCategory,
  AlertEvent,
  AlertSeverity,
  AnomalyKind,
  AnomalyRuleConfig,
  AppSettings,
  AppUpdateInfo,
  AppUpdateProgress,
  ChannelKind,
  CoinPreferenceItem,
  CopySizingInput,
  CopySizingResult,
  DerivativesOverview,
  DeviationStatus,
  DispatchOutcome,
  ElfAnomalyItem,
  EndpointHealth,
  FundingRateRankItem,
  FuturesKlineUpdate,
  FuturesMarketSnapshot,
  KlineBar,
  LiquidationClusterBand,
  LiquidationOrderTick,
  LobbyPage,
  LobbyQuery,
  LobbyTraderCard,
  LongShortRatioPoint,
  OiSeriesPoint,
  OrderBookLevel,
  OrderBookSnapshot,
  PersonalAccountSnapshot,
  PersonalPosition,
  PortfolioStatus,
  PositionComparisonReport,
  PositionDeviationRow,
  PositionSideLabel,
  PriceAlertRule,
  PriceCondition,
  ProxyMode,
  PublicTradeTick,
  RawOrderFill,
  RawPositionHistory,
  RuntimeProfileInfo,
  SecretStatus,
  SparklinePoint,
  SquareCoinTag,
  SquareComment,
  SquareCommentsPage,
  SquareFeedPage,
  SquareFeedQuery,
  SquareFeedTab,
  SquareFuturesShare,
  SquarePost,
  SquareQuotedPost,
  StoredAlertRecord,
  SymbolTradeSpec,
  TakerVolumePoint,
  TestChannelResult,
  ThemeMode,
  ThreeTierLeverage,
  TickerTick,
  TimelineActionKind,
  TimelineNode,
  TraderFullSnapshot,
  TraderPosition,
  VoicePhoneProvider,
  WatchedSquareCreatorRecord,
  WatchedTraderRecord,
  WatchTier,
};

export type SecretKey =
  | 'feishu_webhook'
  | 'pushplus_token'
  | 'wxpusher_app_token'
  | 'wxpusher_uid'
  | 'miaotixing_id'
  | 'coinglass_api_key'
  | 'binance_readonly_api_key'
  | 'binance_readonly_api_secret';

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

  getDerivativesOverview(symbol: string, period?: string): Promise<DerivativesOverview>;
  listElfAnomalies(limit: number): Promise<ElfAnomalyItem[]>;
  getAnomalyRuleConfig(): Promise<AnomalyRuleConfig>;
  saveAnomalyRuleConfig(config: AnomalyRuleConfig): Promise<AnomalyRuleConfig>;
  listPriceAlertRules(): Promise<PriceAlertRule[]>;
  upsertPriceAlertRule(rule: PriceAlertRule): Promise<PriceAlertRule[]>;
  deletePriceAlertRule(id: string): Promise<PriceAlertRule[]>;
  onElfAnomalyEvent(cb: (item: ElfAnomalyItem) => void): Promise<() => void>;
  onLiquidationTick(cb: (tick: LiquidationOrderTick) => void): Promise<() => void>;
  onDerivativesOverviewUpdated(cb: (ov: DerivativesOverview) => void): Promise<() => void>;

  getFuturesMarketSnapshot(symbol: string, interval: string): Promise<FuturesMarketSnapshot>;
  subscribeFuturesMarket(symbol: string, interval: string): Promise<void>;
  onFuturesKlineUpdate(cb: (upd: FuturesKlineUpdate) => void): Promise<() => void>;
  onFuturesDepthUpdate(cb: (ob: OrderBookSnapshot) => void): Promise<() => void>;
  onFuturesTradeTick(cb: (tr: PublicTradeTick) => void): Promise<() => void>;

  querySquareFeed(query: SquareFeedQuery): Promise<SquareFeedPage>;
  getSquareComments(postId: string, pageIndex: number, pageSize: number): Promise<SquareCommentsPage>;
  listWatchedSquareCreators(): Promise<WatchedSquareCreatorRecord[]>;
  upsertWatchedSquareCreator(record: WatchedSquareCreatorRecord): Promise<WatchedSquareCreatorRecord[]>;
  removeWatchedSquareCreator(authorId: string): Promise<WatchedSquareCreatorRecord[]>;
  listSquareBookmarks(): Promise<SquarePost[]>;
  toggleSquareBookmark(post: SquarePost): Promise<SquarePost[]>;
  listCachedSquarePosts(limit: number): Promise<SquarePost[]>;
  onSquareNewPost(cb: (post: SquarePost) => void): Promise<() => void>;

  getPersonalAccountSnapshot(): Promise<PersonalAccountSnapshot>;
  comparePersonalWithTrader(
    portfolioId: string,
    copyRatio: number,
    timeRange?: string,
  ): Promise<PositionComparisonReport>;

  checkAppUpdate(): Promise<AppUpdateInfo>;
  installAppUpdate(): Promise<boolean>;
  onAppUpdateProgress(cb: (progress: AppUpdateProgress) => void): Promise<() => void>;
  getRuntimeProfile(): Promise<RuntimeProfileInfo>;
}
