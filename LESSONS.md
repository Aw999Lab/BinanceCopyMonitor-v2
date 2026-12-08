<!-- reviewed-through: 7284ec1 (2026-12-08) -->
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

- **Rule**: Any automation script (`scripts/dogfood/file-issues.mjs`, etc.) that hashes failure output or generates Issue titles/bodies must strip ANSI escape sequences, normalize dynamic runtime values (live market prices, snapshots, counts, durations), enforce Simplified Chinese summaries, and carry unit tests under `npm test` before merging.
- **Why**: `122f0da` shipped `scripts/dogfood/file-issues.mjs` with zero unit tests, leaving live BTC price snapshots unstripped and leaking ANSI codes; subsequently `1d39739` localized only the title prefix while leaving raw English Playwright errors in `${shortTitleErr}`, requiring another fix (`bd17946`) and regression assertion (`c4fc3bc`).
- **Evidence**: `122f0da` (`#26` vs `#30` duplicates & ANSI codes in `#27`); `1d39739` → `bd17946` → `c4fc3bc` (forced `summarizeErrorZh` + Chinese-title test gate).
- **Seen**: `2×` (2026-12-06, 2026-12-07)

### 8. Never weaken release smoke gates by redirecting `WEBVIEW2_USER_DATA_FOLDER` or skipping `-CheckSecondInstance`

- **Rule**: Release launch-smoke gates (`scripts/smoke-launch.ps1` and `.github/workflows/release.yml`) must test the real default WebView2 user-data profile and verify `-CheckSecondInstance`; never replace the release smoke gate with an isolated-profile CDP harness.
- **Why**: `122f0da` replaced `scripts/smoke-launch.ps1` with a wrapper around `scripts/dogfood/launch-smoke.ps1` (which isolates `WEBVIEW2_USER_DATA_FOLDER` to `dogfood-runs/webview2-<port>` and omits second-instance verification), hiding the `%LOCALAPPDATA%\com.bcm.terminal\EBWebView` lock collision (`0x800700AA`) until users hit `Issue #25` and forcing `scripts/smoke-launch.ps1` to be completely reworked 7 minutes later in `55b83aa` (while `.github/workflows/release.yml` still invokes `dogfood/launch-smoke.ps1` without `-CheckSecondInstance`).
- **Evidence**: `122f0da` (`scripts/smoke-launch.ps1` + `.github/workflows/release.yml`) → `Issue #25` (`v0.4.2` second-launch WebView2 panic) → `55b83aa` (full rework of `scripts/smoke-launch.ps1` with `-CheckSecondInstance`).
- **Seen**: `1×` (2026-12-06)

### 9. 向用户提问时必须写明选项对频率、覆盖面与是否打扰的影响，禁止凭可执行文件路径猜任务归属

- **Rule**: 涉及后台定时任务的去留或接管提问时，每个选项必须明确说明改变后的**运行频率、覆盖范围以及是否打扰用户客户端**；严禁仅因脚本路径恰好解析到某工具目录（如 `pwsh`/`node` 路径）就推断该任务属于外部工具并提议删除或合并降频。
- **Why**: 选项未说明「并入夜间循环」会把每 15 分钟全天候试用降频为每日凌晨 3 点一次且客户端开着即跳过，导致用户误选后持续试用中断约 5.5 小时；彻底消除打扰的正解是应用原生沙箱分身（`BCM_PROFILE=dogfood`）。
- **Evidence**: `2026-12-06 04:39`，`BCM Dogfood` 计划任务被误判为 Codex 任务并经 `ask_question` 删除（空窗至 `11:09`）。
- **Seen**: `1×` (2026-12-06)

### 10. 发行与试用脚本改动必须隔离临时冒烟端口/状态、断连即止并共享并发判定与单测

- **Rule**: 任何修改 `scripts/release.ps1`、`scripts/smoke-launch.ps1`、`scripts/dogfood/*.ps1` 或 `run-scenarios.mjs` 的提交，必须：(1) 将 `-StopAfterSmoke` 临时冒烟隔离到非默认端口（如 `-Port 9334`）且不覆写 `sandbox-instance.json`；(2) 复用已有沙箱前必须核对 `exe_path` 与 `port` 完全匹配；(3) CDP 浏览器连接断开后立即中止剩余场景，禁止继续跑出级联误报；(4) 并发进程匹配与退出码处理须共享 `concurrency.ps1` 并附带 `*.test.mjs` 回归单测（`smoke-launch.ps1` 结尾须显式 `exit 0`）。
- **Why**: 脚手架细节缺少单测与状态隔离，导致同一天连续出现 5 次返工与级联误报：只查直接父进程导致嵌套 `pwsh` 自锁、漏写 `exit 0` 导致 `release.ps1` 死等残留 `LASTEXITCODE=2` 20 分钟、`release.ps1` 在默认 `9333` 端口启动 20 秒临时冒烟而被 `run.ps1` 误复用后中途退出并级联报出 `#72`–`#76`。
- **Evidence**: `8bb1670` (`#39`) → `2acb452` (`#47`) → `aeb4b12` (`#48` / Issue `#46`) → `c99d4be` (`#59`) → `7638700` (`#64` / Issue `#60`) → `d1e866f` (`#77` / Issues `#72`–`#76`)。
- **Seen**: `1×` (2026-12-06)

### 11. 币安限流/封禁语义与退避策略必须在所有调用面（EndpointPool + 所有轮询器）统一

- **Rule**: `BinanceNetError` 的限流（`429` / `90801003` / `11012005`）与 IP 封禁（`418`）判断必须集中在 `BinanceNetError` 辅助方法中（同时覆盖直出变体与 `EndpointPool` 聚合后的 `AllEndpointsFailed(msg)`）；`EndpointPool` 遇到同出口 IP 限流时须立即中止切换同 pass 镜像；新增冷却/错峰逻辑时必须同步核对 `copy_poller`、`anomaly_worker`、`copy_api` 与所有预拉取路径。
- **Why**: `EndpointPool::request_json_with_headers` 曾对 `418`/`90801003` 继续轮询兄弟镜像放大流量，且 2026-12-06 仅补齐 `copy_poller`/`anomaly_worker` 后，2026-12-08 的 `a4a2114` 仍需补丁阻止 `try_client_pass` 在 `90801003` 下继续打兄弟镜像。
- **Evidence**: `c96db4e` (`#27`) → `09fac04` (`#66`) → `4110220` (`#70`)；`2026-12-08` `a4a2114` (`#91` / `#104`) 再次修复 `EndpointPool` 在 `90801003` 下的同 pass 镜像重试放大。
- **Seen**: `2×` (2026-12-06, 2026-12-08)

### 12. 桌面端 `#[cfg(desktop)]` 门控改动必须同步核对非桌面/Android 构建分支的 import 与变量绑定

- **Rule**: 凡在 `bcm-app` 中新增或调整 `#[cfg(desktop)]`、`#[cfg(not(desktop))]`、`#[cfg(mobile)]` 门控代码时，必须检查所有跨分支的 `use` 导入和局部变量绑定（如 `Manager`、`is_sandbox`）是否仅在单一分支被读取，确保 `aarch64-linux-android` 等非桌面目标零编译 warning。
- **Why**: 本地 `cargo clippy --workspace --all-targets -- -D warnings` 与三端桌面 CI（Windows/Linux/macOS）均在 `#[cfg(desktop)]` 生效下执行，无法暴露仅在 Android 目标下出现的 `unused import` / `unused variable` 警告，直到 `release.yml` 打 APK 时才显现。
- **Evidence**: `20b26e0` / `4b09816` 遗留桌面端专用 `Manager` 导入与 `is_sandbox` 绑定，在 `v0.4.6` Android APK 构建暴露 2 条 warning（Issue `#62`，于 `477fef9` / PR `#69` 修复）。
- **Seen**: `1×` (2026-12-06)

### 13. 枚举中文化、兄弟代码路径与 Dogfood 发行版选择器必须同步覆盖

- **Rule**: (1) 修复展示枚举或接口分支（如 `traderDisplay.ts` 与 `LeadTraderDetailView.tsx`、`fetch_trader_snapshot` 的 `position_show == true/false` 兄弟分支）时，必须 `git grep` 全仓库同类分支一次改齐；(2) 修改会改变界面按钮文案的 PR 若同步改写了 `scripts/dogfood/scenarios/*.mjs`，选择器应使用兼容正则或先考虑正在巡检的已发布版本，避免在发版空窗期导致持续试用误报红。
- **Why**: `6352e11`（`#99`）仅中文化大厅标签而漏掉详情页风险标签与「项目的列表」，导致立即返工 `#103`（`b7d82b3`）；`b7d82b3` 将 `02-copy-trading.mjs` 改为精确匹配 `'← 返回带单列表'`，而巡检脚本当时仍在测试 `v0.5.3` 产物，立即触发误报 Issue `#114`；`a4a2114` 升级 `position_show == false` 为 3 页并发流水线却把 `position_show == true` 兄弟分支留在 1 页且 `.unwrap_or_default()` 吞错。
- **Evidence**: `6352e11` → `b7d82b3`（`#103` / `#109`）→ `dogfood-runs/20261208-024934`（`#114`）；`a4a2114` `copy_api.rs` 兄弟分支不一致（诱发 `#102`）。
- **Seen**: `1×` (2026-12-08)

### 14. 新增子系统须同步架构文档、保持单目标 PR 范围并为多步交互测试设显式超时

- **Rule**: 新增 Crate/IPC/SQLite 表必须在同一 PR 更新 `docs/subsystems/README.md`；禁止在功能修复 PR 中夹带无关页面的大段样式包裹改动；前端 `App.test.tsx` 中含多次 `userEvent` 点击与异步断言的端到端测试用例必须显式设置合理超时（如 `15000ms`），不可依赖 Vitest 默认 `5000ms`。
- **Why**: 并发跑全量测试时，5+ 次交互的 jsdom 测试耗时常达 `4.5s–5.2s`，默认 `5000ms` 极易偶发超时失败；夹带无关页面改动与漏更子系统文档会增加审阅回归面并误导后续 Agent。
- **Evidence**: `ba16497`（`#81`，+4663 行）新增 `bcm-strategy` 却漏更 `docs/subsystems/README.md`，且新增策略端到端测试未设超时导致在 `5150ms` 失败；`93e6ea7`（`#95`，策略页修复）夹带了 214 行 `LeadTraderDetailView.tsx` 改动；`1c1d21a`（`#85`）在中文硬规则合入后仍使用纯英文 PR 标题。
- **Seen**: `1×` (2026-12-08)

---

## Done Right (Patterns to Keep)

- **Sub-endpoint failures propagate as errors instead of empty slices (`9444fb8`)**: Returning `Err` when `/bapi` order/position sub-endpoints fail prevents the copy-trading poller from misinterpreting transient network errors as "trader closed all positions" and dialing false phone alerts.
- **Hot-path WebSocket loops never await slow REST calls inline (`cbfb0d4`)**: Keeping `tokio::select!` branches non-blocking ensures 60-second liquidation cascades and rapid pump/dump windows never go deaf during slow HTTP failovers.

---

## Moved to Code Standards (`Seen 3×`)

*(None graduated yet — lessons move here and into [docs/code-standards.md](docs/code-standards.md) once observed on 3 separate days.)*

---

## Archived Lessons (Hardened into Code / CI Gates)

- **Never leak local paths, usernames, hostnames, or PIDs into GitHub Issues/PRs (`Seen 1×`, 2026-12-06)**: Hardened via `AGENTS.md` §5.4, `scripts/dogfood/lib/redact.mjs` + `redact.test.mjs`, and `scripts/check.ps1` `[6/6]` `git grep` privacy gate. Archived on 2026-12-08.
