> **历史归档提示**：本文档为 2026-12-04 里程碑 M3 实施计划（早期仅覆盖 Windows + Android 双端），当前已演进为 Windows / macOS / Linux / Android 四端架构与 6 套量化策略预设；最新代码结构与不变量请以 [`README.md`](../../../README.md) 与 [`docs/subsystems/README.md`](../../subsystems/README.md) 为准。

# M3: Bicoin Short-Term Elf, CoinGlass Derivatives Dashboard & Custom Phone Alert Center Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver Milestone 3 of `BinanceCopyMonitor-v2`: a pure Rust `bcm-anomaly` engine and 1:1 Binance-styled `数据与异动` (`anomaly-radar`) workspace combining Bicoin (`币coin`) `短线精灵` real-time market anomalies, custom price/anomaly voice-phone alert rules with mandatory cooldown locks, and CoinGlass-grade derivatives analytics (OI history/surges, top-trader Long/Short ratio, taker Buy/Sell volume, extreme funding leaderboard, live `!forceOrder@arr` liquidations, and local Liquidation Magnet Bands wired directly to the Futures K-line overlay).

**Architecture:** `bcm-anomaly` implements 100% deterministic, offline-tested sliding-window anomaly detection (`ShortTermElfEngine`), custom `PriceAlertRule` evaluation, and derivatives/liquidation-band math (`coinglass`). `bcm-binance::derivatives_api` adds `www.binance.info` to `DEFAULT_REST_ENDPOINTS`, fetches `/fapi/v1/premiumIndex` & `/futures/data/*` with optional CoinGlass Open API enrichment, and streams live `!forceOrder@arr` + `@aggTrade` WebSocket events. `bcm-storage` persists `price_alert_rules`, `anomaly_rule_config`, `elf_anomalies`, and optional `coinglass_api_key` (DPAPI). `bcm-app::anomaly_worker` orchestrates live streams + 30s derivatives polling into `NotificationBus` and Tauri IPC, while `src/features/anomaly-radar/` and `src/App.tsx` render the 1:1 Binance UI.

**Tech Stack:** Rust 1.95, Tauri 2, Tokio, Reqwest, `tokio-tungstenite`, Rusqlite (WAL) + Windows DPAPI, `ts-rs`, React 19, TypeScript 5, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-03-binance-fusion-terminal-design.md` and `docs/ui-spec/binance-extracted-tokens.md`

## Global Constraints

- **Deliverables:** Native Windows PC (`.exe`) and Android (`.apk`) Tauri 2 architecture only; zero Web server deployment (`Spec §2.2`).
- **1:1 Binance Visual Identity:** Strict `#181A20` dark / `#FFFFFF` light palette, `BinanceNova` typography, crisp geometric `<svg>` icons, zero rough emojis (`Spec §2.1 #1 & §2.3`).
- **Mandatory Anti-Spam Phone Cooldown:** All voice-phone triggers (`PushPlusVoice` / `Miaotixing`) must enforce per-rule / per-symbol cooldown (`default 300s`, configurable) and never barrage the user (`Spec §2.3`).
- **End-to-End Type Safety:** Every Rust DTO crossing Tauri IPC derives `ts_rs::TS` (`#[ts(export)]`) and is imported directly by `src/bridge/types.ts` (`Spec §3.5`).
- **Zero Legacy Code Copying & Clean Root:** Write all code from scratch via RED-GREEN-REFACTOR TDD; leave zero temporary scripts or logs in the repository root (`Spec §2.3 & §3.4`).

## Empirical API Findings (Verified Live Before Planning)

- On US proxy exit nodes where `https://fapi.binance.com` returns `HTTP 451`, **both `https://www.binance.com` and `https://www.binance.info` return `HTTP 200 OK`** on `/fapi/v1/premiumIndex`, `/fapi/v1/aggTrades`, `/futures/data/openInterestHist`, `/futures/data/topLongShortPositionRatio`, and `/futures/data/takerlongshortRatio`. Adding `https://www.binance.info` to `DEFAULT_REST_ENDPOINTS` gives resilient dual-mirror failover for all M3 REST calls.
- `/fapi/v1/premiumIndex` (no `symbol` query) returns both active perpetuals (`nextFundingTime > 0`) and quarterly delivery/tradfi contracts (`BTCUSDT_270326`, `nextFundingTime == 0`); filtering `nextFundingTime > 0 && (symbol.ends_with("USDT") || symbol.ends_with("USDC")) && !symbol.contains('_')` isolates real USDⓈ-M perpetuals.

## Review Focus

1. **Integer-level & 24h-extreme startup flood / oscillation spam:** On the first tick of a symbol in a new session, `ShortTermElfEngine` must seed the baseline price without firing `IntegerBreakout` or `StageExtreme`; once an integer level (e.g. `$45,000`) fires, micro-oscillations (`45,001 -> 44,999 -> 45,002`) within `symbol_cooldown_secs` must be suppressed. Covered in Task 1 (`test_integer_breakout_requires_live_crossing_and_suppresses_oscillation_spam`).
2. **24h rolling `quote_volume` roll-off causing negative delta or false `VolumeSurge`:** `!miniTicker@arr` `quote_volume` is a 24h rolling sum that decreases when a large 24h-old candle drops out of the window. `ShortTermElfEngine` must clamp negative minute volume deltas to `0.0` and require at least 3 completed minute buckets with positive baseline volume before emitting `VolumeSurge`. Covered in Task 1 (`test_rolling_24h_quote_volume_drop_never_panics_or_fires_false_surge`).
3. **Forced liquidation side inversion (`!forceOrder` `S: "SELL"` vs `"BUY"`):** In Binance `!forceOrder@arr`, `o.S == "SELL"` means a **Long position was forcefully sold (`多单爆仓`, bearish)**, whereas `o.S == "BUY"` means a **Short position was forcefully bought (`空单爆仓`, bullish)**. Inverting this corrupts 1h Long/Short liquidation totals and phone alert copy. Covered in Task 1 (`test_force_order_sell_is_long_liquidation_and_60s_cascade_aggregates`).
4. **Delivery/tradfi contracts polluting Extreme Funding rankings & `451` failover:** Quarterly contracts (`_270326`, `nextFundingTime == 0`) must be excluded from funding leaderboards and `ExtremeFunding` alerts, and `DerivativesClient` must fail over cleanly past `HTTP 451` mirrors. Covered in Task 2 (`test_derivatives_client_fails_over_451_and_filters_delivery_contracts`).
5. **One-shot `PriceAlertRule` re-firing every second or recurring rule spamming without cooldown:** When a `one_shot == true` rule hits `target_price`, it must immediately transition to `enabled = false` and `triggered_at_ms = Some(now_ms)` in both memory and SQLite; `one_shot == false` recurring rules must enforce `symbol_cooldown_secs` while price stays past `target_price`. Covered in Task 1 (`test_price_alert_one_shot_disables_atomically_and_recurring_respects_cooldown`) and Task 3 (`test_price_alert_rules_and_anomaly_config_sqlite_roundtrip`).

---

### Task 1: `bcm-anomaly` Crate — Short-Term Elf Sliding Engine, Custom Price Rules & CoinGlass Liquidation Band Math

**Files:**
- Modify: `src-tauri/Cargo.toml`
- Create: `src-tauri/crates/bcm-anomaly/Cargo.toml`
- Create: `src-tauri/crates/bcm-anomaly/src/elf.rs`
- Create: `src-tauri/crates/bcm-anomaly/src/coinglass.rs`
- Create: `src-tauri/crates/bcm-anomaly/src/lib.rs`
- Create: `contracts/fixtures/derivatives_btc_sample.json`

**Interfaces:**
- Consumes (`bcm_core`): `AlertCategory`, `AlertEvent`, `AlertSeverity`, `TickerTick`
- Produces (`bcm_anomaly`, all public DTOs `#[derive(TS)] #[ts(export)]`):
  - `pub enum AnomalyKind { RapidPump, RapidDump, IntegerBreakout, StageExtreme, WhaleTrade, VolumeSurge, LargeLiquidation, ExtremeFunding, OiSurge, PriceTargetHit }`
  - `pub enum PriceCondition { CrossAbove, CrossBelow }`
  - `pub struct PriceAlertRule { pub id: String, pub symbol: String, pub condition: PriceCondition, pub target_price: f64, pub note: String, pub phone_call_enabled: bool, pub one_shot: bool, pub enabled: bool, pub triggered_at_ms: Option<i64>, pub created_at_ms: i64 }`
  - `pub struct AnomalyRuleConfig { pub rapid_move_1m_pct: f64, pub rapid_move_5m_pct: f64, pub volume_surge_mult: f64, pub whale_trade_usdt: f64, pub single_liq_usdt: f64, pub cascade_liq_60s_usdt: f64, pub extreme_funding_pct: f64, pub oi_surge_5m_pct: f64, pub symbol_cooldown_secs: u64, pub phone_on_rapid_move: bool, pub phone_on_liquidation_cascade: bool, pub phone_on_oi_funding: bool }`
  - `pub struct ElfAnomalyItem { pub id: String, pub kind: AnomalyKind, pub symbol: String, pub is_bullish: bool, pub headline: String, pub detail: String, pub price: f64, pub delta_pct: Option<f64>, pub notional_usdt: Option<f64>, pub phone_triggered: bool, pub timestamp_ms: i64 }`
  - `pub struct AggTradeSample { pub symbol: String, pub price: f64, pub qty: f64, pub is_buyer_maker: bool, pub timestamp_ms: i64 }`
  - `pub struct LiquidationOrderTick { pub symbol: String, pub side: String, pub price: f64, pub qty: f64, pub notional_usdt: f64, pub timestamp_ms: i64 }`
  - `pub struct FundingRateRankItem { pub symbol: String, pub mark_price: f64, pub index_price: f64, pub funding_rate_pct: f64, pub annualized_pct: f64, pub next_funding_time_ms: i64 }`
  - `pub struct OiSeriesPoint { pub timestamp_ms: i64, pub open_interest_qty: f64, pub open_interest_usdt: f64, pub change_pct: f64 }`
  - `pub struct LongShortRatioPoint { pub timestamp_ms: i64, pub long_account_pct: f64, pub short_account_pct: f64, pub long_short_ratio: f64 }`
  - `pub struct TakerVolumePoint { pub timestamp_ms: i64, pub buy_vol: f64, pub sell_vol: f64, pub buy_sell_ratio: f64 }`
  - `pub struct LiquidationClusterBand { pub leverage_tier: u32, pub is_short_liquidation: bool, pub band_low: f64, pub band_high: f64, pub center_price: f64, pub intensity_usdt: f64, pub intensity_pct: f64, pub label: String }`
  - `pub struct DerivativesOverview { pub symbol: String, pub period: String, pub mark_price: f64, pub index_price: f64, pub funding_rate_pct: f64, pub next_funding_time_ms: i64, pub current_oi_usdt: f64, pub oi_change_5m_pct: f64, pub oi_change_1h_pct: f64, pub top_trader_long_pct: f64, pub top_trader_short_pct: f64, pub top_trader_ls_ratio: f64, pub taker_buy_pct: f64, pub taker_sell_pct: f64, pub taker_bs_ratio: f64, pub liq_long_1h_usdt: f64, pub liq_short_1h_usdt: f64, pub oi_series: Vec<OiSeriesPoint>, pub top_ls_series: Vec<LongShortRatioPoint>, pub taker_vol_series: Vec<TakerVolumePoint>, pub liquidation_bands: Vec<LiquidationClusterBand>, pub funding_top_positive: Vec<FundingRateRankItem>, pub funding_top_negative: Vec<FundingRateRankItem>, pub recent_liquidations: Vec<LiquidationOrderTick>, pub coinglass_api_enhanced: bool, pub fetched_at_ms: i64 }`
  - `pub struct AnomalyEmission { pub item: ElfAnomalyItem, pub alert: AlertEvent, pub triggered_rule_id: Option<String> }`
  - `ShortTermElfEngine`: `ingest_ticker(&mut self, tick: &TickerTick, config: &AnomalyRuleConfig, rules: &mut [PriceAlertRule]) -> Vec<AnomalyEmission>`, `ingest_agg_trade(&mut self, trade: &AggTradeSample, config: &AnomalyRuleConfig) -> Option<AnomalyEmission>`, `ingest_liquidation(&mut self, liq: &LiquidationOrderTick, config: &AnomalyRuleConfig) -> Option<AnomalyEmission>`, `ingest_funding_and_oi(&mut self, symbol: &str, mark_price: f64, funding_pct: f64, oi_change_5m_pct: f64, current_oi_usdt: f64, now_ms: i64, config: &AnomalyRuleConfig) -> Vec<AnomalyEmission>`
  - `coinglass::estimate_liquidation_bands(mark_price: f64, current_oi_usdt: f64, long_ratio_pct: f64, taker_bs_ratio: f64) -> Vec<LiquidationClusterBand>`
  - `coinglass::rank_funding_extremes(items: &[FundingRateRankItem], top_n: usize) -> (Vec<FundingRateRankItem>, Vec<FundingRateRankItem>)`

- [ ] **Step 1: Add `bcm-anomaly` crate to workspace, create `contracts/fixtures/derivatives_btc_sample.json`, and write failing unit tests in `elf.rs` & `coinglass.rs`**
  - `test_rapid_pump_and_dump_detection_with_cooldown`
  - `test_integer_breakout_requires_live_crossing_and_suppresses_oscillation_spam` (Review Focus #1)
  - `test_rolling_24h_quote_volume_drop_never_panics_or_fires_false_surge` (Review Focus #2)
  - `test_force_order_sell_is_long_liquidation_and_60s_cascade_aggregates` (Review Focus #3)
  - `test_price_alert_one_shot_disables_atomically_and_recurring_respects_cooldown` (Review Focus #5)
  - `test_liquidation_bands_and_funding_extremes_from_fixture`

- [ ] **Step 2: Run `cargo test --manifest-path src-tauri/Cargo.toml -p bcm-anomaly` to verify failure**
  - Expected: FAIL (`todo!()` / unimplemented detector & band functions)

- [ ] **Step 3: Implement `ShortTermElfEngine` in `elf.rs` and CoinGlass estimators in `coinglass.rs`**

- [ ] **Step 4: Run `cargo test -p bcm-anomaly` and `cargo clippy -p bcm-anomaly -- -D warnings`**
  - Expected: PASS (all unit & `ts-rs` binding tests green, 0 warnings)

- [ ] **Step 5: Commit**

---

### Task 2: Binance Derivatives REST Client & Live `!forceOrder@arr` / `@aggTrade` WebSocket Stream (`bcm-binance`)

**Files:**
- Modify: `src-tauri/crates/bcm-binance/Cargo.toml`
- Modify: `src-tauri/crates/bcm-binance/src/endpoints.rs`
- Create: `src-tauri/crates/bcm-binance/src/derivatives_api.rs`
- Modify: `src-tauri/crates/bcm-binance/src/ws.rs`
- Modify: `src-tauri/crates/bcm-binance/src/lib.rs`

**Interfaces:**
- Consumes (`bcm_anomaly`): `AggTradeSample`, `DerivativesOverview`, `FundingRateRankItem`, `LiquidationOrderTick`, `LongShortRatioPoint`, `OiSeriesPoint`, `TakerVolumePoint`, `estimate_liquidation_bands`, `rank_funding_extremes`
- Produces (`bcm_binance`):
  - `DEFAULT_REST_ENDPOINTS` updated to include `"https://www.binance.info"`
  - `pub enum AnomalyWsEvent { Liquidation(LiquidationOrderTick), WhaleAggTrade(AggTradeSample) }`
  - `pub fn parse_anomaly_ws_frame(raw: &str, min_whale_usdt: f64) -> Option<AnomalyWsEvent>`
  - `pub fn spawn_anomaly_ws_stream(ws_urls: Vec<String>, proxy_mode: ProxyMode, min_whale_usdt: f64, tx: mpsc::Sender<AnomalyWsEvent>, cancel: CancellationToken) -> JoinHandle<()>`
  - `pub struct DerivativesClient { ... }`:
    - `pub async fn fetch_perpetual_funding_rates(&self) -> Result<Vec<FundingRateRankItem>, BinanceNetError>`
    - `pub async fn fetch_derivatives_overview(&self, symbol: &str, period: &str, funding_snapshot: &[FundingRateRankItem], recent_liqs: &[LiquidationOrderTick], coinglass_api_key: Option<&str>) -> Result<DerivativesOverview, BinanceNetError>`

- [ ] **Step 1: Write failing mock-HTTP & mock-WS tests in `derivatives_api.rs` and `ws.rs`**
  - `test_derivatives_client_fails_over_451_and_filters_delivery_contracts` (Review Focus #4)
  - `test_parse_and_stream_force_order_and_whale_agg_trade_frames`

- [ ] **Step 2: Run `cargo test --manifest-path src-tauri/Cargo.toml -p bcm-binance` to verify failure**
  - Expected: FAIL

- [ ] **Step 3: Implement `DerivativesClient`, `parse_anomaly_ws_frame`, `spawn_anomaly_ws_stream`, and `www.binance.info` mirror list**

- [ ] **Step 4: Run `cargo test -p bcm-binance` and `cargo clippy -p bcm-binance -- -D warnings`**
  - Expected: PASS

- [ ] **Step 5: Commit**

---

### Task 3: SQLite Persistence for `PriceAlertRule`, `AnomalyRuleConfig`, `ElfAnomalyItem` & Optional CoinGlass Key (`bcm-storage`)

**Files:**
- Modify: `src-tauri/crates/bcm-storage/Cargo.toml`
- Modify: `src-tauri/crates/bcm-storage/src/lib.rs`

**Interfaces:**
- Consumes (`bcm_anomaly`): `AnomalyRuleConfig`, `ElfAnomalyItem`, `PriceAlertRule`
- Produces (`bcm_storage`):
  - `Storage::get_anomaly_config(&self) -> Result<AnomalyRuleConfig, StorageError>`
  - `Storage::save_anomaly_config(&self, cfg: &AnomalyRuleConfig) -> Result<(), StorageError>`
  - `Storage::upsert_price_alert_rule(&self, rule: &PriceAlertRule) -> Result<(), StorageError>`
  - `Storage::delete_price_alert_rule(&self, id: &str) -> Result<(), StorageError>`
  - `Storage::list_price_alert_rules(&self) -> Result<Vec<PriceAlertRule>, StorageError>`
  - `Storage::append_elf_anomaly(&self, item: &ElfAnomalyItem) -> Result<(), StorageError>`
  - `Storage::list_elf_anomalies(&self, limit: usize) -> Result<Vec<ElfAnomalyItem>, StorageError>`

- [ ] **Step 1: Write failing SQLite roundtrip & pruning tests in `bcm-storage/src/lib.rs`**
  - `test_price_alert_rules_and_anomaly_config_sqlite_roundtrip` (Review Focus #5)
  - `test_elf_anomaly_log_newest_first_and_bounded_retention`

- [ ] **Step 2: Run `cargo test --manifest-path src-tauri/Cargo.toml -p bcm-storage` to verify failure**
  - Expected: FAIL

- [ ] **Step 3: Implement SQLite schema migrations (`price_alert_rules`, `elf_anomalies` + `app_kv` anomaly config) and CRUD methods**

- [ ] **Step 4: Run `cargo test -p bcm-storage` and `cargo clippy -p bcm-storage -- -D warnings`**
  - Expected: PASS

- [ ] **Step 5: Commit**

---

### Task 4: Real-Time Anomaly Worker, NotificationBus Phone Routing & Tauri IPC Commands (`bcm-app`)

**Files:**
- Modify: `src-tauri/crates/bcm-app/Cargo.toml`
- Create: `src-tauri/crates/bcm-app/src/anomaly_worker.rs`
- Modify: `src-tauri/crates/bcm-app/src/commands.rs`
- Modify: `src-tauri/crates/bcm-app/src/lib.rs`

**Interfaces:**
- Consumes (`bcm_anomaly`, `bcm_binance`, `bcm_storage`, `bcm_notify`): `ShortTermElfEngine`, `DerivativesClient`, `spawn_anomaly_ws_stream`, `Storage`, `NotificationBus`
- Produces (`bcm_app`):
  - `SecretStatus` updated with `has_coinglass_api_key: bool` & `coinglass_api_key_masked: String` (`#[serde(default)]`) and `"coinglass_api_key"` added to `ALLOWED_SECRET_KEYS`
  - Tauri IPC commands:
    - `get_derivatives_overview(symbol: String, period: String)`
    - `list_elf_anomalies(limit: usize)`
    - `get_anomaly_rule_config()`
    - `save_anomaly_rule_config(config: AnomalyRuleConfig)`
    - `list_price_alert_rules()`
    - `upsert_price_alert_rule(rule: PriceAlertRule)`
    - `delete_price_alert_rule(id: String)`
  - Background `spawn_anomaly_monitor` wiring live `ticker_tx`, `spawn_anomaly_ws_stream` (restarted cleanly on proxy mode change!), and 30s derivatives poller to `ShortTermElfEngine`, SQLite persistence, `"elf-anomaly-event"` / `"derivatives-overview-updated"` events, and `NotificationBus`.

- [ ] **Step 1: Write failing tests in `bcm-app` for `AnomalyRuntimeCoordinator` (tick -> one-shot rule persistence + liquidation cascade routing + proxy-change WS restart)**
  - `test_anomaly_coordinator_persists_triggered_one_shot_rule_and_records_elf_log`

- [ ] **Step 2: Run `cargo test --manifest-path src-tauri/Cargo.toml -p bcm-app` to verify failure**
  - Expected: FAIL

- [ ] **Step 3: Implement `anomaly_worker.rs`, update `commands.rs` & `lib.rs` IPC handlers and proxy-restart hooks**

- [ ] **Step 4: Run `cargo test -p bcm-app` and `cargo clippy -p bcm-app -- -D warnings`**
  - Expected: PASS

- [ ] **Step 5: Commit**

---

### Task 5: 1:1 Binance `数据与异动` (`AnomalyRadarView`), Custom Phone Alert Manager & Live Futures Stream/Band Sync (`src/`)

**Files:**
- Modify: `src/design-system/tokens.css`
- Modify: `src/bridge/types.ts`
- Modify: `src/bridge/client.ts`
- Create: `src/features/anomaly-radar/AnomalyRadarView.tsx`
- Modify: `src/features/settings/NotificationDrawer.tsx`
- Modify: `src/App.tsx`
- Modify: `src/App.test.tsx`

**Interfaces:**
- Consumes (`src/bridge/types.ts` via `ts-rs` bindings): `AnomalyKind`, `AnomalyRuleConfig`, `DerivativesOverview`, `ElfAnomalyItem`, `FundingRateRankItem`, `LiquidationClusterBand`, `LiquidationOrderTick`, `PriceAlertRule`, `PriceCondition`
- Produces:
  - `AnomalyRadarView.tsx`: 1:1 Binance `数据与异动` workspace with:
    - Symbol & period (`5m / 15m / 1h / 4h`) header bar
    - CoinGlass-in-Binance-skin Derivatives Dashboard (6-card metric strip, Liquidation Magnet Bands horizontal bar chart, OI history SVG chart, Top-Trader Long/Short ratio bar chart, Taker Buy/Sell volume chart, Extreme Positive/Negative Funding Leaderboard, and live Forced Liquidation tape)
    - 1:1 Bicoin `短线精灵` live feed with category filter pills (`全部 / 急涨急跌 / 大单放量 / 爆仓费率OI / 点位预警`)
    - Custom `价格突破/跌破语音电话闹钟` rule creator & active list + `短线精灵异动阈值与防轰炸冷却配置` form
  - `App.tsx`:
    - `数据与异动` nav renders `AnomalyRadarView`
    - `合约` middle column `最新成交 | 市场异动` toggleable panel showing live `短线精灵` stream
    - `合约` K-line `CoinGlass 清算密集带` overlay bound to live `DerivativesOverview.liquidation_bands`
  - `NotificationDrawer.tsx`: optional `CoinGlass Open API Key` encrypted secret input

- [ ] **Step 1: Write failing Vitest integration tests in `src/App.test.tsx`**
  - Renders `数据与异动`, displays CoinGlass OI / Top-Trader Long-Short ratio / Liquidation Magnet Bands / Extreme Funding leaderboard and live `短线精灵` stream, creates a custom `BTCUSDT` price phone alert rule (`upsertPriceAlertRule`), saves `AnomalyRuleConfig` (`saveAnomalyRuleConfig`), and syncs live `市场异动` in the `合约` tab.

- [ ] **Step 2: Run `npm test` to verify failure**
  - Expected: FAIL

- [ ] **Step 3: Implement `AnomalyRadarView.tsx`, bridge methods, `NotificationDrawer.tsx` CoinGlass key input, and `App.tsx` integration**

- [ ] **Step 4: Run full `pwsh -NoProfile -File scripts/check.ps1` and build `binance-copy-monitor.exe`**
  - Expected: `ALL QUALITY GATES PASSED`

- [ ] **Step 5: Commit**
