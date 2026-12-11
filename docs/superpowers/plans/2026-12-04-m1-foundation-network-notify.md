> **历史归档提示**：本文档为 2026-12-04 里程碑 M1 实施计划（早期仅覆盖 Windows + Android 双端），当前已演进为 Windows / macOS / Linux / Android 四端架构与 6 套量化策略预设；最新代码结构与不变量请以 [`README.md`](../../../README.md) 与 [`docs/subsystems/README.md`](../../subsystems/README.md) 为准。

# M1: Core Foundation, Smart Binance Network & Multi-Channel/Phone Alert Hub Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Milestone 1 of `BinanceCopyMonitor-v2`: a runnable Tauri 2 client foundation (targeting Windows `.exe` and Android `.apk` architecture) with 1:1 extracted Binance UI shell, SQLite WAL storage + Windows DPAPI secret encryption, direct-first multi-endpoint Binance failover + live Futures WebSocket ticker stream, and a cooldown-guarded Notification Bus supporting topmost desktop popup, Feishu cards, personal WeChat (PushPlus/WxPusher), and domestic voice phone calls (PushPlus Voice / Miaotixing).

**Architecture:** A multi-crate Rust workspace under `src-tauri/` (`bcm-core`, `bcm-storage`, `bcm-binance`, `bcm-notify`, `bcm-app`) paired with a React 19 + TypeScript + Vite frontend under `src/`. All domain types, persistence, endpoint failover, WebSocket frame parsing, and phone/webhook notification cooldowns live in pure Rust crates tested deterministically offline before wiring into Tauri IPC and the 1:1 Binance UI shell.

**Tech Stack:** Rust 1.95 (`x86_64-pc-windows-msvc`), Tauri 2, Tokio, Reqwest (`rustls-tls`, HTTP/2), Tokio-Tungstenite, Rusqlite (`bundled`, WAL), `windows-sys` (`CryptProtectData` DPAPI), React 19, TypeScript 5, Vite 6, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-03-binance-fusion-terminal-design.md` and `docs/ui-spec/binance-extracted-tokens.md`

## Global Constraints

- **Deliverables:** Native Windows PC client (`.exe`) + Android Mobile client (`.apk`) dual-layout architecture; no public Web server deployment.
- **UI Fidelity:** 100% adherence to extracted Binance tokens (`#181A20` BasicBg, `#0B0E11` SecondaryBg, `#202630` CardBg, `#29313D` Input/Pill, `#333B47` Line, `#EAECEF` PrimaryText, `#929AA5` SecondaryText, `#707A8A` TertiaryText, `#FCD535` BtnBg, `#F0B90B` PrimaryYellow, `#2EBD85` Buy, `#F6465D` Sell, `BinanceNova` font stack) and raw `<svg>` icons in `docs/ui-spec/binance-extracted-tokens.md`.
- **Network Strategy:** Direct connection (no VPN required) prioritized via concurrent latency probing across official Binance primary + mirror endpoints, with automatic failover and optional system/custom proxy fallback.
- **Phone & Alert Anti-Spam:** Mandatory per-rule/per-symbol cooldown lock (default `300` seconds, configurable) on voice phone calls; first qualifying trigger fires with zero artificial delay.
- **Clean Repo Discipline:** Zero temporary scripts, logs, or screenshots in repo root; all code changes strictly pass `scripts/check.ps1` (`cargo test`, `cargo clippy -- -D warnings`, `tsc --noEmit`, `vitest run`).
- **Windows Shell Note:** Prefix PowerShell commands invoking Cargo/Rustc with `$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"` when `.cargo\bin` is not in the default non-login PATH.

## Review Focus

1. **Concurrent duplicate triggers bursting during in-flight voice phone HTTP request:** Two rapid anomaly/fill events arriving 10ms apart for the same cooldown key must atomically claim the cooldown slot *before* awaiting outbound HTTP I/O so only one phone call is dialed within the 300s window (releasing the claim only if transport fails). Covered in Task 4 (`test_concurrent_triggers_only_dial_once_within_cooldown`).
2. **HTTP 200 OK carrying Binance rate-limit business error (`{"code":"11012005","success":false}`) or HTTP 451/429 on one mirror:** `EndpointPool` must treat HTTP 429/418/451, non-JSON HTML blocks, and JSON `code == "11012005"` as unhealthy and fail over to the next healthy endpoint. Covered in Task 3 (`test_failover_skips_451_and_11012005_to_healthy_mirror`).
3. **Corrupted or truncated secret ciphertext in SQLite:** `SecretStore::get_secret` must return `Err(StorageError::SecretDecryptFailed)` without panicking or leaking raw bytes/tokens in the error string. Covered in Task 2 (`test_corrupted_ciphertext_returns_clean_error_without_leak`).
4. **Malformed or partial JSON frames in Binance `!miniTicker@arr` WebSocket stream:** `parse_mini_ticker_frame` must skip invalid entries without crashing and still return valid `TickerTick` items from the batch. Covered in Task 3 (`test_parse_mini_ticker_skips_invalid_entries_and_keeps_valid_ticks`).
5. **Empty or whitespace-only webhook URL / token on manual test-dial or dispatch:** Channel validation must reject blank credentials immediately with `NotifyError::InvalidConfig` without making network calls or consuming the cooldown slot. Covered in Task 4 (`test_blank_credentials_fail_validation_without_consuming_cooldown`).

---

### Task 1: Workspace Scaffold, Quality Gate & Core Domain Types (`bcm-core`)

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vite.config.ts`
- Create: `index.html`
- Create: `scripts/check.ps1`
- Create: `src-tauri/Cargo.toml`
- Create: `src-tauri/crates/bcm-core/Cargo.toml`
- Create: `src-tauri/crates/bcm-core/src/lib.rs`
- Create: `src/setupTests.ts`
- Create: `src/App.tsx`
- Create: `src/main.tsx`
- Create: `src/App.test.tsx`

**Interfaces:**
- Consumes: none (root foundation)
- Produces (`bcm_core`):
  - `pub enum ThemeMode { Dark, Light }`
  - `pub enum ProxyMode { DirectFirstAuto, SystemProxy, CustomProxy { url: String } }`
  - `pub enum AlertSeverity { Info, Important, CriticalPhone }`
  - `pub enum AlertCategory { TraderAction, MarketAnomaly, SquarePost, SystemTest }`
  - `pub struct AlertEvent { pub id: String, pub category: AlertCategory, pub severity: AlertSeverity, pub cooldown_key: String, pub title: String, pub summary: String, pub symbol: Option<String>, pub timestamp_ms: i64 }`
  - `pub struct TickerTick { pub symbol: String, pub last_price: f64, pub open_price: f64, pub high_price: f64, pub low_price: f64, pub quote_volume: f64, pub event_time_ms: i64 }` (`impl TickerTick { pub fn price_change_pct(&self) -> f64 }`)
  - `pub struct EndpointHealth { pub base_url: String, pub latency_ms: Option<u64>, pub healthy: bool, pub last_error: Option<String> }`
  - `pub struct AppSettings { pub theme: ThemeMode, pub proxy_mode: ProxyMode, pub phone_cooldown_secs: u64, pub tts_enabled: bool, pub popup_enabled: bool, pub feishu_enabled: bool, pub wechat_pushplus_enabled: bool, pub wxpusher_enabled: bool, pub voice_phone_provider: VoicePhoneProvider, pub voice_phone_enabled: bool }`
  - `pub enum VoicePhoneProvider { PushPlusVoice, Miaotixing }`
  - `pub fn redact_secret(raw: &str) -> String`

- [ ] **Step 1: Initialize Cargo workspace, frontend config files, `scripts/check.ps1`, and write failing Rust unit tests in `src-tauri/crates/bcm-core/src/lib.rs`**

Write `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `scripts/check.ps1`, `src-tauri/Cargo.toml`, and `src-tauri/crates/bcm-core/Cargo.toml` (`serde`, `serde_json`). Put unit tests in `src-tauri/crates/bcm-core/src/lib.rs` calling `TickerTick::price_change_pct`, `AppSettings::default`, and `redact_secret`:

```rust
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_ticker_price_change_pct_handles_normal_and_zero_open() {
        let tick = TickerTick {
            symbol: "BTCUSDT".into(),
            last_price: 96420.0,
            open_price: 93000.0,
            high_price: 96880.0,
            low_price: 92900.0,
            quote_volume: 1_500_000_000.0,
            event_time_ms: 1_700_000_000_000,
        };
        assert!((tick.price_change_pct() - 3.677419).abs() < 1e-4);

        let zero = TickerTick { open_price: 0.0, ..tick };
        assert_eq!(zero.price_change_pct(), 0.0);
    }

    #[test]
    fn test_redact_secret_never_exposes_short_or_long_tokens() {
        assert_eq!(redact_secret(""), "<empty>");
        assert_eq!(redact_secret("abcd1234"), "****");
        assert_eq!(redact_secret("pp_live_9876543210abcdef"), "pp_l****cdef");
    }

    #[test]
    fn test_default_settings_match_spec_defaults() {
        let s = AppSettings::default();
        assert_eq!(s.theme, ThemeMode::Dark);
        assert_eq!(s.proxy_mode, ProxyMode::DirectFirstAuto);
        assert_eq!(s.phone_cooldown_secs, 300);
        assert!(s.popup_enabled);
    }
}
```

- [ ] **Step 2: Install frontend dependencies and run `cargo test -p bcm-core` to verify compilation/test failure**

Run: `npm install` then `$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"; cargo test --manifest-path src-tauri/Cargo.toml -p bcm-core`
Expected: FAIL (`cannot find struct TickerTick`, `cannot find function redact_secret`)

- [ ] **Step 3: Implement `bcm-core` types and helpers, plus minimal `src/App.tsx` + `src/App.test.tsx`**

Implement all exported structs/enums (`#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]`) in `src-tauri/crates/bcm-core/src/lib.rs`:
- `redact_secret`: returns `"<empty>"` if trimmed empty, `"****"` if char count `<= 8`, otherwise `<first 4 chars>****<last 4 chars>`.
- `TickerTick::price_change_pct`: returns `0.0` if `open_price <= 0.0 || !open_price.is_finite()`, else `(last_price - open_price) / open_price * 100.0`.
- Minimal `src/App.tsx` rendering `"BINANCE FUTURES"` and `src/App.test.tsx` asserting it mounts.

- [ ] **Step 4: Run `scripts/check.ps1` to verify Rust & TypeScript gates pass**

Run: `pwsh -NoProfile -File scripts/check.ps1`
Expected: PASS (`bcm-core` 3 tests pass, `clippy` 0 warnings, `tsc` 0 errors, `vitest` 1 test passes)

- [ ] **Step 5: Commit**

```powershell
git add .
git commit -m "feat(core): bootstrap workspace quality gates and bcm-core domain types"
```

---

### Task 2: SQLite WAL Persistence & Windows DPAPI Encrypted Secret Store (`bcm-storage`)

**Files:**
- Create: `src-tauri/crates/bcm-storage/Cargo.toml`
- Create: `src-tauri/crates/bcm-storage/src/lib.rs`
- Create: `src-tauri/crates/bcm-storage/src/dpapi.rs`
- Modify: `src-tauri/Cargo.toml`

**Interfaces:**
- Consumes (`bcm_core`): `AppSettings`, `AlertEvent`
- Produces (`bcm_storage`):
  - `pub enum StorageError { Sqlite(String), Json(String), SecretEncryptFailed, SecretDecryptFailed }`
  - `pub trait SecretCipher: Send + Sync { fn seal(&self, plaintext: &[u8]) -> Result<Vec<u8>, StorageError>; fn open(&self, ciphertext: &[u8]) -> Result<Vec<u8>, StorageError>; }`
  - `pub struct DpapiCipher;` (`CryptProtectData` / `CryptUnprotectData` via `windows-sys` on `cfg(windows)`)
  - `pub struct Storage { ... }` with methods:
    - `pub fn open(db_path: &Path, cipher: Arc<dyn SecretCipher>) -> Result<Self, StorageError>`
    - `pub fn open_in_memory(cipher: Arc<dyn SecretCipher>) -> Result<Self, StorageError>`
    - `pub fn load_settings(&self) -> Result<AppSettings, StorageError>`
    - `pub fn save_settings(&self, settings: &AppSettings) -> Result<(), StorageError>`
    - `pub fn set_secret(&self, key: &str, plaintext: &str) -> Result<(), StorageError>`
    - `pub fn get_secret(&self, key: &str) -> Result<Option<String>, StorageError>`
    - `pub fn delete_secret(&self, key: &str) -> Result<(), StorageError>`
    - `pub fn append_alert(&self, event: &AlertEvent, delivered_channels: &[String]) -> Result<(), StorageError>`
    - `pub fn list_alerts(&self, limit: usize) -> Result<Vec<StoredAlertRecord>, StorageError>`
  - `pub struct StoredAlertRecord { pub event: AlertEvent, pub delivered_channels: Vec<String> }`

- [ ] **Step 1: Write failing storage & DPAPI tests in `src-tauri/crates/bcm-storage/src/lib.rs`**

Include tests for:
1. `test_settings_roundtrip_and_wal_mode_on_disk`: opens SQLite file in `tempdir`, verifies `PRAGMA journal_mode` returns `"wal"`, saves custom `AppSettings`, reopens and verifies exact match.
2. `test_dpapi_seals_secret_so_sqlite_never_stores_plaintext`: stores `"feishu_webhook"` = `"https://open.feishu.cn/open-apis/bot/v2/hook/secret-token-123"`, queries raw `secrets.ciphertext` bytes from SQLite to assert raw bytes do **not** contain `"secret-token-123"`, and verifies `get_secret` returns the exact plaintext.
3. `test_corrupted_ciphertext_returns_clean_error_without_leak` (Review Focus #3): corrupts `secrets.ciphertext` bytes directly in SQLite, calls `get_secret`, asserts `Err(StorageError::SecretDecryptFailed)` and asserts error display string contains no raw bytes or secret substrings.
4. `test_alert_log_append_and_newest_first_limit`: appends 3 `AlertEvent`s, calls `list_alerts(2)`, verifies newest 2 returned in descending `timestamp_ms` order.

- [ ] **Step 2: Run `cargo test -p bcm-storage` to verify it fails**

Run: `$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"; cargo test --manifest-path src-tauri/Cargo.toml -p bcm-storage`
Expected: FAIL (unimplemented `Storage` and `DpapiCipher`)

- [ ] **Step 3: Implement `DpapiCipher` and `Storage` in `bcm-storage`**

- Use `rusqlite` (`features = ["bundled"]`) with `Mutex<Connection>`, setting `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;`.
- Tables: `kv_settings (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL)`, `secrets (key TEXT PRIMARY KEY, ciphertext BLOB NOT NULL, updated_at INTEGER NOT NULL)`, `alert_logs (id TEXT PRIMARY KEY, timestamp_ms INTEGER NOT NULL, event_json TEXT NOT NULL, channels_json TEXT NOT NULL)` with index on `timestamp_ms DESC`.
- Implement `DpapiCipher` in `dpapi.rs` using `windows_sys::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB}` and freeing the output buffer via `LocalFree`.

- [ ] **Step 4: Run `cargo test -p bcm-storage` and `clippy`**

Run: `$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"; cargo test --manifest-path src-tauri/Cargo.toml -p bcm-storage; cargo clippy --manifest-path src-tauri/Cargo.toml -p bcm-storage -- -D warnings`
Expected: PASS (all 4 tests pass, 0 warnings)

- [ ] **Step 5: Commit**

```powershell
git add src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/crates/bcm-storage
git commit -m "feat(storage): add SQLite WAL store and Windows DPAPI secret encryption"
```

---

### Task 3: Smart Direct-First Multi-Endpoint Binance Client & Futures WS Ticker Stream (`bcm-binance`)

**Files:**
- Create: `src-tauri/crates/bcm-binance/Cargo.toml`
- Create: `src-tauri/crates/bcm-binance/src/lib.rs`
- Create: `src-tauri/crates/bcm-binance/src/endpoints.rs`
- Create: `src-tauri/crates/bcm-binance/src/ws_ticker.rs`
- Modify: `src-tauri/Cargo.toml`

**Interfaces:**
- Consumes (`bcm_core`): `EndpointHealth`, `ProxyMode`, `TickerTick`
- Produces (`bcm_binance`):
  - `pub enum BinanceNetError { RateLimited(String), RegionBlocked(u16), BusinessBusy(String), AllEndpointsFailed(String), Transport(String), InvalidPayload(String) }`
  - `pub const DEFAULT_FAPI_ENDPOINTS: &[&str]` (`https://fapi.binance.com`, `https://www.binance.com`)
  - `pub const DEFAULT_BAPI_ENDPOINTS: &[&str]` (`https://www.binance.com`, `https://api.binance.com`)
  - `pub const DEFAULT_FSTREAM_WS_URLS: &[&str]` (`wss://fstream.binance.com/ws/!miniTicker@arr`, `wss://fstream-auth.binance.com/ws/!miniTicker@arr`)
  - `pub struct EndpointPool` with methods:
    - `pub fn new(endpoints: Vec<String>, proxy_mode: ProxyMode, timeout: Duration) -> Result<Self, BinanceNetError>`
    - `pub async fn probe_all(&self, health_path: &str) -> Vec<EndpointHealth>` (concurrent latency race, sorts internal priority by lowest healthy `latency_ms`)
    - `pub async fn get_json(&self, path_and_query: &str) -> Result<serde_json::Value, BinanceNetError>` (automatic failover across endpoints on transport error, HTTP 429/418/451/5xx, non-JSON, or JSON `"code": "11012005"`)
    - `pub async fn snapshot_health(&self) -> Vec<EndpointHealth>`
  - `pub fn parse_mini_ticker_frame(raw_json: &str) -> Vec<TickerTick>`
  - `pub fn spawn_mini_ticker_stream(ws_urls: Vec<String>, tx: tokio::sync::broadcast::Sender<Vec<TickerTick>>, shutdown: tokio_util::sync::CancellationToken) -> tokio::task::JoinHandle<()>`

- [ ] **Step 1: Write failing failover, latency-ranking, and WS parser tests in `bcm-binance`**

Write deterministic tests using local `tokio::net::TcpListener` mock HTTP servers (no internet dependency in unit tests):
1. `test_probe_all_ranks_fastest_healthy_endpoint_first`: spins up slow (120ms) and fast (5ms) local HTTP servers + 1 closed port, asserts `probe_all` puts the 5ms endpoint first and marks closed port `healthy == false`.
2. `test_failover_skips_451_and_11012005_to_healthy_mirror` (Review Focus #2): endpoint A returns `451`, endpoint B returns `200 OK` with `{"code":"11012005","message":"system busy","success":false}`, endpoint C returns `200 OK` with `{"serverTime":1700000000000}`; asserts `get_json` succeeds via C and marks A & B unhealthy with descriptive `last_error`.
3. `test_parse_mini_ticker_skips_invalid_entries_and_keeps_valid_ticks` (Review Focus #4): passes mixed JSON array containing valid `24hrMiniTicker` objects (`s`, `c`, `o`, `h`, `l`, `q`, `E`), one malformed non-numeric `"c": "NaN"`, and non-USDT symbol if applicable; asserts valid `TickerTick`s are parsed accurately and malformed entry is skipped without panic.

- [ ] **Step 2: Run `cargo test -p bcm-binance` to verify failure**

Run: `$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"; cargo test --manifest-path src-tauri/Cargo.toml -p bcm-binance`
Expected: FAIL (`EndpointPool` and `parse_mini_ticker_frame` not implemented)

- [ ] **Step 3: Implement `EndpointPool`, `parse_mini_ticker_frame`, and `spawn_mini_ticker_stream`**

- Build `reqwest::Client` with HTTP/2 adaptive window, `clienttype: web` header, and `ProxyMode` handling (`DirectFirstAuto` uses `reqwest::Client::builder().no_proxy()` first with system-proxy fallback client if all direct probes fail; `SystemProxy` uses system env/registry; `CustomProxy` uses `reqwest::Proxy::all(&url)`).
- Inspect response status (`429`/`418` -> `RateLimited`, `403`/`451` -> `RegionBlocked`) and JSON body (`obj.get("code").and_then(|v| v.as_str()) == Some("11012005")` -> `BusinessBusy`), penalizing failed endpoint and failing over immediately to the next candidate.
- Implement `spawn_mini_ticker_stream` with `tokio-tungstenite` rotating across `ws_urls` with exponential backoff (`500ms`..`10s`) until `shutdown.is_cancelled()`.

- [ ] **Step 4: Run `cargo test -p bcm-binance` and `clippy`**

Run: `$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"; cargo test --manifest-path src-tauri/Cargo.toml -p bcm-binance; cargo clippy --manifest-path src-tauri/Cargo.toml -p bcm-binance -- -D warnings`
Expected: PASS (all 3 tests pass, 0 warnings)

- [ ] **Step 5: Commit**

```powershell
git add src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/crates/bcm-binance
git commit -m "feat(binance): add direct-first multi-endpoint failover client and WS miniTicker stream"
```

---

### Task 4: Cooldown-Guarded Notification & Domestic Voice Phone Bus (`bcm-notify`)

**Files:**
- Create: `src-tauri/crates/bcm-notify/Cargo.toml`
- Create: `src-tauri/crates/bcm-notify/src/lib.rs`
- Create: `src-tauri/crates/bcm-notify/src/cooldown.rs`
- Create: `src-tauri/crates/bcm-notify/src/channels.rs`
- Modify: `src-tauri/Cargo.toml`

**Interfaces:**
- Consumes (`bcm_core`): `AlertEvent`, `AlertSeverity`, `AppSettings`, `VoicePhoneProvider`
- Produces (`bcm_notify`):
  - `pub enum NotifyError { InvalidConfig(String), CooldownActive { remaining_secs: u64 }, HttpFailed(String) }`
  - `pub enum ChannelKind { FeishuWebhook, WechatPushPlus, WechatWxPusher, VoicePhonePushPlus, VoicePhoneMiaotixing }`
  - `pub struct ChannelSecrets { pub feishu_webhook_url: Option<String>, pub pushplus_token: Option<String>, pub wxpusher_app_token: Option<String>, pub wxpusher_uid: Option<String>, pub miaotixing_id: Option<String> }`
  - `pub struct DispatchOutcome { pub delivered: Vec<ChannelKind>, pub skipped_cooldown: Vec<ChannelKind>, pub errors: Vec<(ChannelKind, String)> }`
  - `pub struct NotificationBus` with methods:
    - `pub fn new_with_endpoints(http: reqwest::Client, endpoints: NotifyEndpointOverrides) -> Self`
    - `pub fn new_default() -> Self`
    - `pub async fn dispatch(&self, event: &AlertEvent, settings: &AppSettings, secrets: &ChannelSecrets) -> DispatchOutcome`
    - `pub async fn send_test(&self, kind: ChannelKind, secrets: &ChannelSecrets) -> Result<(), NotifyError>`

- [ ] **Step 1: Write failing notification payload, concurrent cooldown, and credential validation tests in `bcm-notify`**

Write deterministic tests against a local mock HTTP receiver capturing request bodies & call counts:
1. `test_feishu_and_pushplus_wechat_payload_format`: dispatches an `Important` `AlertEvent`, verifies Feishu receives interactive card JSON (`msg_type == "interactive"`) and PushPlus receives JSON (`token`, `title`, `content`, `template: "markdown"`), while voice phone is NOT called for non-`CriticalPhone` severity.
2. `test_concurrent_triggers_only_dial_once_within_cooldown` (Review Focus #1): mock voice phone server sleeps `60ms` before returning `200 {"code":200}`; fires two `CriticalPhone` events with `cooldown_key: "ETHUSDT:plunge"` concurrently via `tokio::join!` with `phone_cooldown_secs: 300`; asserts mock voice server received **exactly 1** HTTP call and the second outcome recorded `skipped_cooldown == vec![ChannelKind::VoicePhonePushPlus]`.
3. `test_failed_phone_transport_releases_cooldown_claim`: mock voice phone server returns `500`, verifies a retry 1 second later is allowed through instead of being locked out for 5 minutes.
4. `test_blank_credentials_fail_validation_without_consuming_cooldown` (Review Focus #5): calls `send_test(ChannelKind::VoicePhonePushPlus, &ChannelSecrets { pushplus_token: Some("   ".into()), ..Default::default() })`, asserts `Err(NotifyError::InvalidConfig(_))` and 0 outbound HTTP requests.

- [ ] **Step 2: Run `cargo test -p bcm-notify` to verify failure**

Run: `$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"; cargo test --manifest-path src-tauri/Cargo.toml -p bcm-notify`
Expected: FAIL (`NotificationBus` not implemented)

- [ ] **Step 3: Implement `CooldownGuard`, channel adapters, and `NotificationBus`**

- `CooldownGuard`: `Mutex<HashMap<String, Instant>>` where `try_acquire(&self, key: &str, cooldown: Duration) -> Result<CooldownPermit, u64>` inserts `Instant::now()` synchronously under the mutex *before* network `await`; if transport fails, `release(&self, key: &str)` removes the timestamp so transient network hiccups do not mute urgent calls.
- Channel adapters (`NotifyEndpointOverrides` defaults to official URLs: PushPlus `https://www.pushplus.plus/send` with `"channel": "wechat"` vs `"channel": "voice"` for phone call; WxPusher `https://wxpusher.zjiecode.com/api/send/message`; Miaotixing `https://miaotixing.com/trigger`): validate non-empty trimmed secrets first, send structured payloads, and verify response JSON codes (`code == 200` for PushPlus, `code == 1000` for WxPusher, `StatusCode == 0` / `code == 0` for Feishu).

- [ ] **Step 4: Run `cargo test -p bcm-notify` and `clippy`**

Run: `$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"; cargo test --manifest-path src-tauri/Cargo.toml -p bcm-notify; cargo clippy --manifest-path src-tauri/Cargo.toml -p bcm-notify -- -D warnings`
Expected: PASS (all 4 tests pass, 0 warnings)

- [ ] **Step 5: Commit**

```powershell
git add src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/crates/bcm-notify
git commit -m "feat(notify): add atomic cooldown guard and Feishu/WeChat/domestic voice phone bus"
```

---

### Task 5: 1:1 Extracted Binance UI Shell (PC + Mobile Responsive), Topmost Toast & Notification/Network Center (`src/`)

**Files:**
- Create: `src/design-system/tokens.css`
- Create: `src/design-system/icons.tsx`
- Create: `src/bridge/types.ts`
- Create: `src/bridge/client.ts`
- Create: `src/features/settings/NotificationAndNetDrawer.tsx`
- Create: `src/windows/alert-overlay/SignalToast.tsx`
- Modify: `src/App.tsx`
- Modify: `src/main.tsx`
- Modify: `src/App.test.tsx`

**Interfaces:**
- Consumes: IPC contract mirrored in `src/bridge/types.ts` matching `bcm_core` + `bcm_notify`:
  - `getSettings(): Promise<AppSettings>`
  - `saveSettings(settings: AppSettings): Promise<void>`
  - `saveSecret(key: SecretKey, value: string): Promise<void>`
  - `testChannel(kind: ChannelKind): Promise<{ ok: boolean; message: string }>`
  - `probeEndpoints(): Promise<EndpointHealth[]>`
  - `listAlerts(limit: number): Promise<StoredAlertRecord[]>`
  - Live event listener `onTickerBatch(cb: (ticks: TickerTick[]) => void)` & `onAlertEvent(cb: (ev: AlertEvent) => void)`
- Produces:
  - Full 1:1 Binance UI application shell (`64px` top header with extracted `BINANCE FUTURES` brand + `合约 | 跟单交易 | 数据与异动 | 广场 | 学院` navigation, `28px` live ticker tape, `24px` sticky `系统连接稳定` footer on PC `>= 768px`; automatic 5-tab Binance Mobile App bottom navigation bar on `< 768px` Android viewport), Dark/Light theme switching, Notification & Voice Phone configuration + one-click Test Dialer drawer, Network Endpoint Latency diagnostic view, and Topmost Signal Toast.

- [ ] **Step 1: Write failing React component & interaction tests in `src/App.test.tsx`**

Write Vitest + `@testing-library/react` tests covering:
1. Renders 1:1 Binance navigation tabs (`合约`, `跟单交易`, `数据与异动`, `广场`, `学院`), live `BTCUSDT` ticker tape values from bridge, and sticky connection latency status.
2. Opens Notification & Network drawer, saves PushPlus token, clicks `拨打测试电话`, invokes `bridge.testChannel('VoicePhonePushPlus')`, and displays the returned confirmation status.
3. Clicking `网络测速诊断` calls `bridge.probeEndpoints()` and renders each Binance endpoint's latency in `ms`.
4. Toggles theme attribute `data-theme="dark"` / `"light"` and persists via `bridge.saveSettings`.

- [ ] **Step 2: Run `npm test` to verify tests fail**

Run: `npm test`
Expected: FAIL (missing `tokens.css`, `bridge`, and drawer/navigation components)

- [ ] **Step 3: Implement `tokens.css`, `icons.tsx`, `bridge/client.ts` (with graceful browser-dev fallback when `window.__TAURI_INTERNALS__` is absent), `NotificationAndNetDrawer.tsx`, `SignalToast.tsx`, and `App.tsx`**

- Copy the exact extracted CSS custom properties (`--color-BasicBg: #181A20`, `--color-SecondaryBg: #0B0E11`, `--color-CardBg: #202630`, `--color-Input: #29313D`, `--color-Line: #333B47`, `--color-Buy: #2EBD85`, `--color-Sell: #F6465D`, `--color-BtnBg: #FCD535`, `BinanceNova` `@font-face`) and light-theme counterparts into `src/design-system/tokens.css`.
- Place verbatim extracted Binance SVGs into `src/design-system/icons.tsx`.
- Wire `src/bridge/client.ts` to `@tauri-apps/api/core` (`invoke`) and `@tauri-apps/api/event` (`listen`) when running inside Tauri, with an injectable mock/fallback adapter for Vitest.

- [ ] **Step 4: Run `npm run typecheck` and `npm test`**

Run: `npm run typecheck; npm test`
Expected: PASS (`tsc --noEmit` 0 errors, all 4 Vitest UI tests pass)

- [ ] **Step 5: Commit**

```powershell
git add src/ index.html package.json package-lock.json tsconfig.json vite.config.ts
git commit -m "feat(ui): implement 1:1 Binance PC/Mobile shell, live ticker bar, and phone/notify settings UI"
```

---

### Task 6: Tauri 2 Host App, System Tray, Always-on-Top Alert Window & Full M1 Verification (`bcm-app`)

**Files:**
- Create: `src-tauri/crates/bcm-app/Cargo.toml`
- Create: `src-tauri/crates/bcm-app/build.rs`
- Create: `src-tauri/crates/bcm-app/tauri.conf.json`
- Create: `src-tauri/crates/bcm-app/capabilities/default.json`
- Create: `src-tauri/crates/bcm-app/icons/icon.ico`
- Create: `src-tauri/crates/bcm-app/icons/icon.png`
- Create: `src-tauri/crates/bcm-app/src/lib.rs`
- Create: `src-tauri/crates/bcm-app/src/main.rs`
- Create: `src-tauri/crates/bcm-app/src/commands.rs`
- Modify: `src-tauri/Cargo.toml`
- Modify: `scripts/check.ps1`

**Interfaces:**
- Consumes: `bcm_core`, `bcm_storage`, `bcm_binance`, `bcm_notify`, built frontend `dist/`
- Produces:
  - Runnable Tauri 2 binary `binance-copy-monitor` (`#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]`)
  - Tauri IPC commands matching `src/bridge/types.ts`: `get_settings`, `save_settings`, `save_secret`, `test_channel`, `probe_endpoints`, `list_alerts`, `trigger_demo_alert`
  - Background task running `spawn_mini_ticker_stream` + initial `probe_all("/fapi/v1/time")`, emitting `"ticker-batch"` and `"alert-event"` to main window and frameless always-on-top `"alert-overlay"` window, plus Windows System Tray (`显示主界面` / `退出`).

- [ ] **Step 1: Write failing command-layer integration tests in `src-tauri/crates/bcm-app/src/commands.rs`**

Write Rust unit tests exercising `AppState` command handlers directly (in-memory `Storage` + `NotificationBus` + `EndpointPool`):
1. `test_save_settings_and_secret_masking_state`: saves `AppSettings` and `"pushplus_token"` via command state helpers, verifies `get_secret_status` reports `has_pushplus_token == true` and masked preview `"pp_t****1234"`, never returning raw secret to frontend state queries.
2. `test_trigger_demo_alert_persists_to_alert_logs`: calls `dispatch_and_record_alert`, verifies `list_alerts(10)` returns the recorded `AlertEvent`.

- [ ] **Step 2: Run `cargo test -p bcm-app` to verify failure**

Run: `$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"; cargo test --manifest-path src-tauri/Cargo.toml -p bcm-app`
Expected: FAIL (`commands` and `AppState` not implemented)

- [ ] **Step 3: Implement `bcm-app` Tauri host, icons, tray, capabilities, IPC commands, and Web Speech / native popup trigger**

- Generate valid RGBA `icon.png` and Windows `icon.ico` in `src-tauri/crates/bcm-app/icons/`.
- Configure `tauri.conf.json` (`identifier: "com.bcm.terminal"`, main window `1440×900` min `960×640` titled `"Binance"`, tray icon enabled).
- Implement `AppState` wrapping `Arc<Storage>`, `Arc<RwLock<EndpointPool>>`, `Arc<NotificationBus>`, and `CancellationToken`; wire all `#[tauri::command]` handlers and background `spawn_mini_ticker_stream` broadcaster.
- Update `scripts/check.ps1` to run the complete gate: `cargo test --workspace`, `cargo clippy --workspace -- -D warnings`, `npm run typecheck`, `npm test`, and `npm run build`.

- [ ] **Step 4: Run full `scripts/check.ps1` to verify every Rust crate, frontend test, linter, typecheck, and production bundle passes**

Run: `pwsh -NoProfile -File scripts/check.ps1`
Expected: PASS (`bcm-core`, `bcm-storage`, `bcm-binance`, `bcm-notify`, `bcm-app` tests all pass; `clippy` 0 warnings; `tsc` 0 errors; `vitest` all pass; `vite build` succeeds)

- [ ] **Step 5: Commit**

```powershell
git add .
git commit -m "feat(app): wire Tauri 2 host, system tray, live WS bridge, and complete M1 gates"
```
