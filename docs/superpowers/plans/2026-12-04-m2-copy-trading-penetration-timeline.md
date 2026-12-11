> **历史归档提示**：本文档为 2026-12-04 里程碑 M2 实施计划（早期仅覆盖 Windows + Android 双端），当前已演进为 Windows / macOS / Linux / Android 四端架构与 6 套量化策略预设；最新代码结构与不变量请以 [`README.md`](../../../README.md) 与 [`docs/subsystems/README.md`](../../subsystems/README.md) 为准。

# M2: Copy-Trading Lobby, 1:1 Lead Trader Detail, Hidden-Position Penetration, Three-Tier Leverage & Visual Operation Timeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver Milestone 2 of `BinanceCopyMonitor-v2`: live Binance Copy-Trading Lobby (`4-column rounded-[16px]` cards with dual-zone SVG sparklines), 1:1 Lead Trader Detail (`384px + 792px` layout), public + hidden-position penetration (`order-history` + `position-history` replay & calibration), empirically verified Three-Tier Leverage (`panel ~lev`, `nominal lev = Σ|notional| / static_wallet`, `effective lev = Σ|notional| / marginBalance`), visual **Operation Timeline (`操作时间线`)** campaign cards, and two-tier (`1s` VIP / `15s` standard) background monitoring with 0-delay first-fill alert + 15s fragment coalescing.

**Architecture:** Pure deterministic replay, calibration, leverage math, timeline campaign merging, and position-diffing live in `bcm-core::copy` (backed by real anonymized Binance API fixtures in `contracts/fixtures/`). `bcm-binance::copy_api` handles `GET`/`POST` failover across `www.binance.com` & `www.binance.info` and closed-portfolio codes (`11012028`/`11012030`). `bcm-storage` persists watched traders & cached snapshots in SQLite. `bcm-app` runs the two-tier background poller and IPC commands, and `src/features/copy-trading/` renders the 1:1 Binance Lobby and Lead Detail screens.

**Tech Stack:** Rust 1.95, Tauri 2, Tokio, Reqwest, Rusqlite, `ts-rs`, React 19, TypeScript 5, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-03-binance-fusion-terminal-design.md` and `docs/ui-spec/binance-extracted-tokens.md`

## Empirical API Findings (Verified Live Before Planning)

- **`detail.marginBalance` Semantics (Spec §3.2 Verified):** Live cross-check on public trader `5339656658416382465` (`marginBalance = 533,120.38`, `unrealizedProfit = +471,429.99`, `notional = 1,527,355.98`, `75x`) proves `detail.marginBalance` **already includes `unrealizedProfit`** (live dynamic equity), and `marginBalance + copyAum == aumAmount`. Therefore:
  - `dynamic_equity_usdt = margin_balance`
  - `static_wallet_usdt = margin_balance - total_unrealized_pnl`
  - `effective_leverage = total_notional / dynamic_equity_usdt`
  - `nominal_leverage = if static_wallet_usdt > 1.0 { Some(total_notional / static_wallet_usdt) } else { None }` (never double-adding or double-subtracting floating PnL!).
- **Hidden Position Penetration Calibration:** `position-history` returns `"All Closed"` records (`closed: Some(ts)` -> hard zero-anchor so older fills before `ts` are never double-counted) AND `"Partially Closed"` records (`closed: null`, `avgCost`, `leverage`, `side`) for currently open partially-closed positions, giving exact panel leverage (`~44x`) and `avgCost` calibration!
- **Closed Portfolio Codes:** Both `"11012028"` (`当前项目已关闭`) and `"11012030"` denote a closed lead portfolio and must map cleanly to `PortfolioStatus::Closed` without penalizing endpoint health.

## Review Focus

1. **Double-counting floating PnL in Three-Tier Leverage:** `compute_three_tier_leverage` must treat `detail.marginBalance` as `dynamic_equity_usdt` directly and derive `static_wallet_usdt = margin_balance - total_unrealized_pnl`, returning `nominal_leverage = None` when `static_wallet_usdt <= 1.0` instead of negative or infinite leverage. Covered in Task 1 (`test_three_tier_leverage_matches_live_verified_margin_balance_semantics`).
2. **Stale fills before a closed position polluting hidden-position replay:** Fills in `order-history` with `order_update_time <= last_all_closed_time` for the same `(symbol, side)` must be ignored so closed historical positions do not create phantom open positions. Covered in Task 1 (`test_hidden_replay_respects_all_closed_anchor_and_partially_closed_leverage`).
3. **Opposite-direction fill inside a 5-minute window wrongly merged into one timeline campaign:** `build_operation_timeline` must break into a new `TimelineNode` immediately whenever action kind changes (e.g., `AddPosition` followed 60s later by `ReduceTakeProfit`), never merging entries and exits into one node. Covered in Task 1 (`test_timeline_merges_same_action_fragments_and_splits_on_reverse_action`).
4. **15-second fragment burst firing multiple phone calls / duplicate popups:** First fill opening/closing a position must fire immediately (`0ms` wait), while follow-up fragment fills on the same `(portfolio_id, symbol, action_group)` within `15_000ms` coalesce without re-triggering external webhooks/phone calls. Covered in Task 4 (`test_fragment_burst_coalescer_fires_first_immediately_and_suppresses_15s_followups`).
5. **Closed portfolio (`code == "11012028"` or `"11012030"`) poisoning `EndpointPool` health:** `CopyTradeClient` must recognize `"11012028"` and `"11012030"` as `PortfolioStatus::Closed` while keeping the Binance mirror marked `healthy == true`. Covered in Task 2 (`test_closed_portfolio_11012028_returns_closed_status_without_endpoint_demotion`).

---

### Task 1: Golden Fixtures, Hidden-Position Replay/Calibration, Three-Tier Leverage & Operation Timeline (`bcm-core::copy`)

**Files:**
- Create: `contracts/fixtures/copy_public_pos_sample.json`
- Create: `contracts/fixtures/copy_hidden_replay_sample.json`
- Create: `src-tauri/crates/bcm-core/src/copy.rs`
- Modify: `src-tauri/crates/bcm-core/src/lib.rs`

**Interfaces:**
- Produces (`bcm_core::copy`, all `#[derive(TS)] #[ts(export)]`):
  - `pub enum WatchTier { VipSubSecond, StandardSilent }`
  - `pub enum PortfolioStatus { Active, Closed }`
  - `pub enum PositionSideLabel { Long, Short }`
  - `pub struct RawOrderFill { pub symbol: String, pub side: String, pub position_side: String, pub executed_qty: f64, pub avg_price: f64, pub total_pnl: f64, pub order_time_ms: i64, pub order_update_time_ms: i64 }`
  - `pub struct RawPositionHistory { pub symbol: String, pub side: String, pub status: String, pub opened_ms: i64, pub closed_ms: Option<i64>, pub avg_cost: f64, pub avg_close_price: f64, pub closing_pnl: f64, pub max_open_interest: f64, pub closed_volume: f64, pub leverage: Option<u32>, pub update_time_ms: i64 }`
  - `pub struct TraderPosition { pub symbol: String, pub side: PositionSideLabel, pub qty: f64, pub entry_price: f64, pub mark_price: f64, pub unrealized_pnl: f64, pub roe_pct: f64, pub leverage: Option<u32>, pub leverage_inferred: bool, pub is_hidden_penetrated: bool }`
  - `pub struct ThreeTierLeverage { pub static_wallet_usdt: f64, pub dynamic_equity_usdt: f64, pub total_notional_usdt: f64, pub total_unrealized_pnl_usdt: f64, pub nominal_leverage: Option<f64>, pub effective_leverage: Option<f64> }`
  - `pub enum TimelineActionKind { OpenEntry, AddPosition, ReduceTakeProfit, ReduceStopLoss, FullClose }`
  - `pub struct TimelineNode { pub id: String, pub symbol: String, pub side: PositionSideLabel, pub action: TimelineActionKind, pub start_time_ms: i64, pub end_time_ms: i64, pub fill_count: usize, pub total_qty: f64, pub avg_price: f64, pub realized_pnl: f64, pub qty_before: f64, pub qty_after: f64, pub avg_cost_after: f64 }`
  - `pub fn reconstruct_hidden_positions(orders: &[RawOrderFill], pos_history: &[RawPositionHistory], mark_prices: &HashMap<String, f64>) -> Vec<TraderPosition>`
  - `pub fn compute_three_tier_leverage(margin_balance_usdt: f64, positions: &[TraderPosition]) -> ThreeTierLeverage`
  - `pub fn build_operation_timeline(orders: &[RawOrderFill], merge_window_ms: i64) -> Vec<TimelineNode>`
  - `pub fn diff_positions_for_alerts(portfolio_id: &str, nickname: &str, prev: &[TraderPosition], curr: &[TraderPosition], phone_urgent: bool, now_ms: i64) -> Vec<AlertEvent>`

- [ ] **Step 1: Create golden fixtures in `contracts/fixtures/` and write failing unit tests in `src-tauri/crates/bcm-core/src/copy.rs`**
  - `test_three_tier_leverage_matches_live_verified_margin_balance_semantics` (Review Focus #1)
  - `test_hidden_replay_respects_all_closed_anchor_and_partially_closed_leverage` (Review Focus #2)
  - `test_timeline_merges_same_action_fragments_and_splits_on_reverse_action` (Review Focus #3)
  - `test_diff_positions_emits_open_add_reduce_and_close_alerts`

- [ ] **Step 2: Run `cargo test -p bcm-core` to verify failure**
  - Expected: FAIL (unimplemented `copy` functions)

- [ ] **Step 3: Implement `src-tauri/crates/bcm-core/src/copy.rs` and export from `bcm-core/src/lib.rs`**

- [ ] **Step 4: Run `cargo test -p bcm-core` and `clippy`**
  - Expected: PASS (all `bcm-core` unit & binding tests pass, 0 warnings)

- [ ] **Step 5: Commit**

---

### Task 2: Binance Copy-Trading API Client & `POST` Failover (`bcm-binance::copy_api`)

**Files:**
- Modify: `src-tauri/crates/bcm-binance/src/endpoints.rs`
- Create: `src-tauri/crates/bcm-binance/src/copy_api.rs`
- Modify: `src-tauri/crates/bcm-binance/src/lib.rs`

**Interfaces:**
- Consumes (`bcm_core::copy`): `PortfolioStatus`, `RawOrderFill`, `RawPositionHistory`, `ThreeTierLeverage`, `TimelineNode`, `TraderPosition`
- Produces (`bcm_binance`):
  - `EndpointPool::post_json(&self, path: &str, body: &serde_json::Value) -> Result<serde_json::Value, BinanceNetError>`
  - `pub struct LobbyQuery { pub page_number: u32, pub page_size: u32, pub time_range: String, pub data_type: String, pub nickname: String, pub hide_full: bool }`
  - `pub struct SparklinePoint { pub timestamp_ms: i64, pub value: f64 }`
  - `pub struct LobbyTraderCard { pub portfolio_id: String, pub nickname: String, pub avatar_url: Option<String>, pub current_copy_count: u32, pub max_copy_count: u32, pub roi: f64, pub pnl: f64, pub aum: f64, pub mdd: f64, pub win_rate: f64, pub sharp_ratio: Option<f64>, pub tags: Vec<String>, pub sparkline: Vec<SparklinePoint> }`
  - `pub struct LobbyPage { pub total: u32, pub items: Vec<LobbyTraderCard> }`
  - `pub struct CoinPreferenceItem { pub asset: String, pub ratio_pct: f64 }`
  - `pub struct TraderFullSnapshot { pub portfolio_id: String, pub nickname: String, pub avatar_url: Option<String>, pub status: PortfolioStatus, pub position_show: bool, pub current_copy_count: u32, pub max_copy_count: u32, pub total_copy_count: u32, pub close_lead_count: u32, pub aum_usdt: f64, pub copy_aum_usdt: f64, pub margin_balance_usdt: f64, pub copier_pnl_usdt: f64, pub profit_sharing_rate: f64, pub min_copy_usdt: f64, pub roi_30d: f64, pub pnl_30d: f64, pub mdd_30d: f64, pub win_rate_30d: f64, pub sharp_ratio: Option<f64>, pub win_orders: u32, pub total_orders: u32, pub tags: Vec<String>, pub roi_curve: Vec<SparklinePoint>, pub coin_preferences: Vec<CoinPreferenceItem>, pub leverage_summary: ThreeTierLeverage, pub positions: Vec<TraderPosition>, pub timeline: Vec<TimelineNode>, pub recent_orders: Vec<RawOrderFill>, pub position_history: Vec<RawPositionHistory>, pub fetched_at_ms: i64 }`
  - `pub struct CopyTradeClient { ... }` (`query_lobby`, `fetch_trader_snapshot`)

- [ ] **Step 1: Write failing local mock-HTTP tests in `bcm-binance/src/copy_api.rs`**
  - `test_post_json_failover_and_query_lobby_parses_cards_and_sparkline`
  - `test_fetch_hidden_trader_snapshot_penetrates_orders_and_computes_timeline`
  - `test_closed_portfolio_11012028_returns_closed_status_without_endpoint_demotion` (Review Focus #5)

- [ ] **Step 2: Run `cargo test -p bcm-binance` to verify failure**

- [ ] **Step 3: Implement `EndpointPool::post_json` and `CopyTradeClient`**

- [ ] **Step 4: Run `cargo test -p bcm-binance` and `clippy`**

- [ ] **Step 5: Commit**

---

### Task 3: Watched Traders & Snapshot Persistence in SQLite (`bcm-storage`)

**Files:**
- Modify: `src-tauri/crates/bcm-storage/src/lib.rs`

**Interfaces:**
- Produces (`bcm_storage`):
  - `pub struct WatchedTraderRecord { pub portfolio_id: String, pub nickname: String, pub avatar_url: Option<String>, pub tier: WatchTier, pub alerts_enabled: bool, pub phone_call_enabled: bool, pub added_at_ms: i64 }`
  - `Storage::upsert_watched_trader(&self, rec: &WatchedTraderRecord) -> Result<(), StorageError>`
  - `Storage::remove_watched_trader(&self, portfolio_id: &str) -> Result<(), StorageError>`
  - `Storage::list_watched_traders(&self) -> Result<Vec<WatchedTraderRecord>, StorageError>`
  - `Storage::save_trader_snapshot_json(&self, portfolio_id: &str, snapshot_json: &str) -> Result<(), StorageError>`
  - `Storage::load_trader_snapshot_json(&self, portfolio_id: &str) -> Result<Option<String>, StorageError>`

- [ ] **Step 1: Write failing SQLite persistence tests for watched traders & cached snapshots**

- [ ] **Step 2: Run `cargo test -p bcm-storage` to verify failure**

- [ ] **Step 3: Implement `watched_traders` schema & CRUD methods in `bcm-storage`**

- [ ] **Step 4: Run `cargo test -p bcm-storage` and `clippy`**

- [ ] **Step 5: Commit**

---

### Task 4: Fragment Coalescer, Two-Tier Background Poller & Tauri Copy-Trading Commands (`bcm-app`)

**Files:**
- Create: `src-tauri/crates/bcm-app/src/copy_poller.rs`
- Modify: `src-tauri/crates/bcm-app/src/commands.rs`
- Modify: `src-tauri/crates/bcm-app/src/lib.rs`

**Interfaces:**
- Produces:
  - `FragmentCoalescer` (0ms delay on first fill, suppresses duplicate external webhook/phone dispatch for follow-up fills on same `(portfolio_id, symbol, action_group)` within `15_000ms`)
  - Tauri IPC commands: `query_copy_lobby`, `get_trader_snapshot`, `list_watched_traders`, `upsert_watched_trader`, `remove_watched_trader`
  - Background two-tier poller (`1s` for `VipSubSecond`, `15s` for `StandardSilent`) emitting `"trader-snapshot-updated"` and triggering `present_alert_on_host` + `NotificationBus::dispatch`.

- [ ] **Step 1: Write failing tests for `FragmentCoalescer` (Review Focus #4) and watched-trader command state**

- [ ] **Step 2: Run `cargo test -p bcm-app` to verify failure**

- [ ] **Step 3: Implement `copy_poller.rs`, wire Tauri IPC commands & background poller**

- [ ] **Step 4: Run `cargo test -p bcm-app` and `clippy`**

- [ ] **Step 5: Commit**

---

### Task 5: 1:1 Binance Copy-Trading Lobby, Lead Trader Detail (`384px + 792px`) & Visual Operation Timeline (`src/`)

**Files:**
- Modify: `vite.config.ts`
- Modify: `src/bridge/types.ts`
- Modify: `src/bridge/client.ts`
- Create: `src/features/copy-trading/CopyTradingView.tsx`
- Create: `src/features/copy-trading/LeadTraderDetailView.tsx`
- Modify: `src/App.tsx`
- Modify: `src/App.test.tsx`

**Interfaces:**
- Produces:
  - 1:1 Binance Copy-Trading Lobby (`推荐 | 全部项目 | 我的监控`, `30D/7D/90D` & `PNL/ROI/MDD/AUM` selectors, search/Portfolio ID paste box, 4-column `rounded-[16px]` cards with `92×48` dual-zone red/green sparklines).
  - 1:1 Lead Trader Detail (`384px + 792px` two-row layout: `项目表现` with dashed labels, dual-color ROI area/line chart, `带单员总览` with `名义杠杆` & `实际动态杠杆`, `资产偏好` multi-segment SVG donut, `重点监控 (1s)` / `来电提醒` controls, and bottom `40px` tabs: `仓位 (公开/隐藏已穿透)`, **`操作时间线`**, `仓位历史记录`, `最新操作记录`).
  - Live synchronization between watched trader leverage/positions and the `合约` tab's proportional copy-sizing calculator & bottom watched-positions table.

- [ ] **Step 1: Write failing Vitest UI tests for Copy-Trading Lobby, Lead Trader Detail penetration/3-tier leverage, and `操作时间线` tab switching**

- [ ] **Step 2: Run `npm test` to verify failure**

- [ ] **Step 3: Implement `CopyTradingView.tsx`, `LeadTraderDetailView.tsx`, bridge methods, and `App.tsx` integration**

- [ ] **Step 4: Run full `scripts/check.ps1` and build updated `binance-copy-monitor.exe`**

- [ ] **Step 5: Commit**
