<!-- reviewed-through: d1e866f (2026-12-07) -->
# Lessons from Merged Work

`BinanceCopyMonitor-v2`'s code is written, reviewed, merged, and released by agents. Each night (and after any user-reported regression), recent commits and issues are audited for three failure modes:

1. **Rework**: what had to be fixed a second time after being called done.
2. **Bad merges**: what should never have landed on `main`.
3. **Thin verification**: what passed unit tests while failing on the user's real machine or binary.

Read this file before changing code. Format each entry as **Rule → Why → Evidence → `Seen N× (YYYY-MM-DD)`**. When a lesson reaches **`Seen 3×`** across separate days, move it permanently into [docs/code-standards.md](docs/code-standards.md).

---

## Active Lessons

### 1. Verify and deliver only `custom-protocol` Release bundles — never hand users a `target/debug` binary

- **Rule**: Any executable delivered to a user or cited as runnable must be built via `npm run tauri:build` (with `tauri/custom-protocol` active and `WINDOWS_GUI` subsystem `2`), never raw `cargo build`.
- **Why**: In Tauri 2, raw `cargo build` omits `tauri/custom-protocol`, leaving `WebviewUrl` pointed at `http://localhost:1420` and opening a debug console window. Without a local Vite dev server running, double-clicking the `.exe` fails immediately with connection refused even when all unit tests pass.
- **Evidence**: M3 delivery handed over `target/debug/binance-copy-monitor.exe`; user reported `"用不了呀"` within 22 seconds (`4b5f655` fixed packaging via `@tauri-apps/cli` + `custom-protocol`).
- **Seen**: `1×` (2026-12-05)

### 2. Setting `default-features = false` on networking crates requires auditing dropped OS proxy features

- **Rule**: Whenever `default-features = false` is set on `reqwest` or WebSocket transport crates (e.g., to switch from OpenSSL to `rustls`), explicitly audit the crate's default feature list and verify both environment-variable proxies and Windows Registry `Internet Settings` (`ProxyEnable` / `ProxyServer`).
- **Why**: Dropping `reqwest` default features silently disabled `system-proxy` (`windows-registry`), and `tokio-tungstenite` only checked `HTTPS_PROXY`/`HTTP_PROXY` env vars, breaking users whose proxy client (Clash Verge / v2rayN) only configures Windows System Proxy in the registry.
- **Evidence**: Caught during root-cause audit of standalone Windows launch and fixed in `4b5f655` (`reqwest` `system-proxy` + `socks` + Win32 `RegGetValueW` fallback in `ws_ticker.rs`).
- **Seen**: `1×` (2026-12-05)

### 3. Never run two concurrent agent sessions in the same Git working tree — always isolate into `.worktrees/<branch>`

- **Rule**: Every concurrent agent session (including scheduled background maintainer loops and interactive sessions) must create and work inside its own isolated `git worktree` (`.worktrees/<task-slug>`) branched from `origin/main`, open a PR, and merge via `gh pr merge --match-head-commit <sha>`.
- **Why**: When a scheduled background loop woke up on the root checkout while an interactive session was editing the same checkout, both sessions touched shared manifests (`Cargo.toml`, `lib.rs`, `commands.rs`), risking cross-session file contamination.
- **Evidence**: Caught live at `2026-12-05 21:48` when `BCM GitHub Issues & Release Loop` woke on Issue `#2` while Issue `#5` was in progress; immediately isolated `#5` into `.worktrees/feat-multi-platform` without losing work.
- **Seen**: `1×` (2026-12-05)

### 4. Tauri `setup()` has no Tokio reactor context — bare `tokio::spawn` panics; always smoke-launch and dogfood the release exe before tagging

- **Rule**: Any sync helper called from Tauri `.setup()` or sync handlers that reaches `tokio::spawn` must enter `tauri::async_runtime::handle().inner().enter()` (or use `tauri::async_runtime::spawn`), and every release touching startup or packaging must pass `./scripts/smoke-launch.ps1 -Exe <release-exe> -Seconds 15` and pass `scripts/dogfood/run.ps1` full-scenario dogfooding before tagging.
- **Why**: `.setup(|app| ...)` runs on the synchronous main thread before an async reactor is entered; calling crate helpers that call `tokio::spawn` panics with `there is no reactor running` (exit code `101`), while `cargo test` inside `#[tokio::test]` and `cargo clippy` pass silently because CI never launches the packaged binary.
- **Evidence**: Issue `#1` (`v0.1.0` missing `custom-protocol` failing on double-click) and `v0.4.0` (`Issue #15`, `"我刚刚安装了好像怎么打不开你看看"`, where `restart_ws_stream` / `restart_futures_ws_stream` called `spawn_mini_ticker_stream_with_proxy` / `spawn_anomaly_ws_stream` / `spawn_futures_market_ws_stream` directly in `setup()`).
- **Seen**: `2×` (2026-12-05, 2026-12-06)

### 5. 建 worktree 前先认领 Issue（`in-progress` 锁）

- **Rule**: 任何会话在新建 `.worktrees/<task-slug>` 前，必须先检查目标 Issue 无 `in-progress` 标签，并立即加上 `in-progress` 标签、指派 `@me` 且在 Issue 下评论会话 ID 与分支名；已有 `in-progress` 的 Issue 不得重复认领。
- **Why**: 仅靠 worktree 隔离无法阻止两个会话同时去修同一个开放 Issue，导致出现多个 worktree 重复修改同一批文件。
- **Evidence**: Issue `#15` 同时存在 `.worktrees/fix-launch-reactor`（`fix/launch-no-reactor`）与 `.worktrees/issue-15`（`fix/issue-15`）两个并发 worktree 修改 `commands.rs`。
- **Seen**: `1×` (2026-12-06)

### 6. Close-to-tray desktop apps must enforce single-instance focus, and smoke checks must detect concurrent harness interference

- **Rule**: Register `tauri_plugin_single_instance` on desktop so a second launch unminimizes/shows/focuses the existing `main` window and exits cleanly (`0`), and verify `-CheckSecondInstance` via `./scripts/smoke-launch.ps1`. Any automated smoke script sharing a WebView2 profile or process name must classify concurrent dogfood/foreign runs as `BLOCKED` (exit `2`) rather than reporting false `PASS` or `FAIL`.
- **Why**: Closing a close-to-tray window leaves the primary process holding `%LOCALAPPDATA%\com.bcm.terminal\EBWebView` and WebView2 resources; double-clicking the desktop shortcut a second time without single-instance handling hits `HRESULT(0x800700AA)` and silently exits (`101`), looking identical to "won't open". Conversely, concurrent dogfood harnesses running `-ForceRestart` kill sibling `binance-copy-monitor` processes (`ExitCode=-1`) and contaminate test runs unless explicitly blocked and retried.
- **Evidence**: `Issue #25` caught WebView2 `0x800700AA` on second launch (`b6d5b7d`) plus concurrent `.worktrees/dogfood-harness` `-ForceRestart` (`ExitCode=-1`) interference during verification (`2026-12-06`).
- **Seen**: `1×` (2026-12-06)

### 7. Dogfood and automation scripts that hash error output must normalize dynamic tokens and carry unit tests

- **Rule**: Any automation script (`scripts/dogfood/file-issues.mjs`, etc.) that hashes or groups failure output must strip ANSI escape sequences and normalize dynamic runtime values (live market prices, snapshots, counts, durations) and include unit tests under `npm test` before merging.
- **Why**: `122f0da` shipped `scripts/dogfood/file-issues.mjs` with zero unit tests; `normalizeError()` only stripped timestamps, `PID=...`, and `<n>ms`, leaving live BTC price snapshots (`44,772.3` vs `44,789.3`) unstripped and producing distinct SHA1 signatures for the exact same `v0.4.2` `futures-kline` timeout, while also leaking raw ANSI escape codes into issue comments.
- **Evidence**: `122f0da` (`scripts/dogfood/file-issues.mjs` + `01-futures-kline.mjs`) caused duplicate Issue `#30` alongside `#26` on `v0.4.2` and raw `^[[2m` ANSI codes in `#27` recurrence comments.
- **Seen**: `1×` (2026-12-06)

### 8. Never weaken release smoke gates by redirecting `WEBVIEW2_USER_DATA_FOLDER` or skipping `-CheckSecondInstance`

- **Rule**: Release launch-smoke gates (`scripts/smoke-launch.ps1` and `.github/workflows/release.yml`) must test the real default WebView2 user-data profile and verify `-CheckSecondInstance`; never replace the release smoke gate with an isolated-profile CDP harness.
- **Why**: `122f0da` replaced `scripts/smoke-launch.ps1` with a wrapper around `scripts/dogfood/launch-smoke.ps1` (which isolates `WEBVIEW2_USER_DATA_FOLDER` to `dogfood-runs/webview2-<port>` and omits second-instance verification), hiding the `%LOCALAPPDATA%\com.bcm.terminal\EBWebView` lock collision (`0x800700AA`) until users hit `Issue #25` and forcing `scripts/smoke-launch.ps1` to be completely reworked 7 minutes later in `55b83aa` (while `.github/workflows/release.yml` still invokes `dogfood/launch-smoke.ps1` without `-CheckSecondInstance`).
- **Evidence**: `122f0da` (`scripts/smoke-launch.ps1` + `.github/workflows/release.yml`) → `Issue #25` (`v0.4.2` second-launch WebView2 panic) → `55b83aa` (full rework of `scripts/smoke-launch.ps1` with `-CheckSecondInstance`).
- **Seen**: `1×` (2026-12-06)

### 9. Never leak local paths, usernames, hostnames, or PIDs into GitHub Issues, PRs, or automated dogfood reports

- **Rule**: Every automated GitHub reporter (`scripts/dogfood/file-issues.mjs` via `scripts/dogfood/lib/redact.mjs`) must scrub `os.homedir()`, local user paths, OS usernames, and hostnames before posting; `scripts/check.ps1` enforces this with a unit test and a tracked-file `git grep` privacy gate.
- **Why**: Crash stack traces, dogfood `exePath`/`screenshot` paths, and pasted local diagnostics contain the maintainer's OS username (`<HOME>\...`), and GitHub preserves Issue edit history publicly once posted.
- **Evidence**: User privacy audit caught local username paths in Issues `#15`, `#26`, `#27`, `#30` and comment on `#27`; all four were deleted and replaced with scrubbed issue reporting (`2026-12-06`).
- **Seen**: `1×` (2026-12-06)

### 10. 向用户提问时必须写明选项对频率、覆盖面与是否打扰的影响，禁止凭可执行文件路径猜任务归属

- **Rule**: 涉及后台定时任务的去留或接管提问时，每个选项必须明确说明改变后的**运行频率、覆盖范围以及是否打扰用户客户端**；严禁仅因脚本路径恰好解析到某工具目录（如 `pwsh`/`node` 路径）就推断该任务属于外部工具并提议删除或合并降频。
- **Why**: 选项未说明「并入夜间循环」会把每 15 分钟全天候试用降频为每日凌晨 3 点一次且客户端开着即跳过，导致用户误选后持续试用中断约 5.5 小时；彻底消除打扰的正解是应用原生沙箱分身（`BCM_PROFILE=dogfood`）。
- **Evidence**: `2026-12-06 04:39`，`BCM Dogfood` 计划任务被误判为 Codex 任务并经 `ask_question` 删除（空窗至 `11:09`）。
- **Seen**: `1×` (2026-12-06)

### 11. 发行与试用脚本改动必须隔离临时冒烟端口/状态、断连即止并共享并发判定与单测

- **Rule**: 任何修改 `scripts/release.ps1`、`scripts/smoke-launch.ps1`、`scripts/dogfood/*.ps1` 或 `run-scenarios.mjs` 的提交，必须：(1) 将 `-StopAfterSmoke` 临时冒烟隔离到非默认端口（如 `-Port 9334`）且不覆写 `sandbox-instance.json`；(2) 复用已有沙箱前必须核对 `exe_path` 与 `port` 完全匹配；(3) CDP 浏览器连接断开后立即中止剩余场景，禁止继续跑出级联误报；(4) 并发进程匹配与退出码处理须共享 `concurrency.ps1` 并附带 `*.test.mjs` 回归单测（`smoke-launch.ps1` 结尾须显式 `exit 0`）。
- **Why**: 脚手架细节缺少单测与状态隔离，导致同一天连续出现 5 次返工与级联误报：只查直接父进程导致嵌套 `pwsh` 自锁、漏写 `exit 0` 导致 `release.ps1` 死等残留 `LASTEXITCODE=2` 20 分钟、`release.ps1` 在默认 `9333` 端口启动 20 秒临时冒烟而被 `run.ps1` 误复用后中途退出并级联报出 `#72`–`#76`。
- **Evidence**: `8bb1670` (`#39`) → `2acb452` (`#47`) → `aeb4b12` (`#48` / Issue `#46`) → `c99d4be` (`#59`) → `7638700` (`#64` / Issue `#60`) → `d1e866f` (`#77` / Issues `#72`–`#76`)。
- **Seen**: `1×` (2026-12-06)

### 12. 币安限流/封禁语义与退避策略必须在所有调用面（EndpointPool + 所有轮询器）统一

- **Rule**: `BinanceNetError` 的限流（`429` / `90801003` / `11012005`）与 IP 封禁（`418`）判断必须集中在 `BinanceNetError` 辅助方法中（同时覆盖直出变体与 `EndpointPool` 聚合后的 `AllEndpointsFailed(msg)`）；新增冷却/错峰逻辑时必须同步核对 `copy_poller`、`anomaly_worker` 与所有启动预拉取路径，避免一边退避、另一边继续高并发撞墙或误把 `418` 当瞬时重试放大 4 倍流量。
- **Why**: `EndpointPool::request_json_with_headers` 在多镜像失败时总是返回 `AllEndpointsFailed(errors.join("; "))`；先修 `11012005` 却遗漏 `90801003` 与 5 路并发 `tokio::join!`，继而又在把 `418` 拆为 `IpBanned` 后仍只给 `anomaly_worker` 写了 `AllEndpointsFailed` 的 `418` 字符串解析，导致兄弟路径 `copy_poller` 在 `418` 期间仅退避 5s 而非 30s。
- **Evidence**: `c96db4e` (`#27`) → `09fac04` (`#66`) → `4110220` (`#70`) 连续三次返工，且夜间审计发现 `copy_poller::next_poll_anchor_after_error` 漏掉 `AllEndpointsFailed` 中的 `418` 判定。
- **Seen**: `1×` (2026-12-06)

### 13. 桌面端 `#[cfg(desktop)]` 门控改动必须同步核对非桌面/Android 构建分支的 import 与变量绑定

- **Rule**: 凡在 `bcm-app` 中新增或调整 `#[cfg(desktop)]`、`#[cfg(not(desktop))]`、`#[cfg(mobile)]` 门控代码时，必须检查所有跨分支的 `use` 导入和局部变量绑定（如 `Manager`、`is_sandbox`）是否仅在单一分支被读取，确保 `aarch64-linux-android` 等非桌面目标零编译 warning。
- **Why**: 本地 `cargo clippy --workspace --all-targets -- -D warnings` 与三端桌面 CI（Windows/Linux/macOS）均在 `#[cfg(desktop)]` 生效下执行，无法暴露仅在 Android 目标下出现的 `unused import` / `unused variable` 警告，直到 `release.yml` 打 APK 时才显现。
- **Evidence**: `20b26e0` / `4b09816` 遗留桌面端专用 `Manager` 导入与 `is_sandbox` 绑定，在 `v0.4.6` Android APK 构建暴露 2 条 warning（Issue `#62`，于 `477fef9` / PR `#69` 修复）。
- **Seen**: `1×` (2026-12-06)

---

## Done Right (Patterns to Keep)

- **Sub-endpoint failures propagate as errors instead of empty slices (`9444fb8`)**: Returning `Err` when `/bapi` order/position sub-endpoints fail prevents the copy-trading poller from misinterpreting transient network errors as "trader closed all positions" and dialing false phone alerts.
- **Hot-path WebSocket loops never await slow REST calls inline (`cbfb0d4`)**: Keeping `tokio::select!` branches non-blocking ensures 60-second liquidation cascades and rapid pump/dump windows never go deaf during slow HTTP failovers.

---

## Moved to Code Standards (`Seen 3×`)

*(None graduated yet — lessons move here and into [docs/code-standards.md](docs/code-standards.md) once observed on 3 separate days.)*
