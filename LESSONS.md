<!-- reviewed-through: 9d58bcc (2026-12-10) -->
# Lessons from Merged Work

`BinanceCopyMonitor-v2`'s code is written, reviewed, merged, and released by agents. Each night (and after any user-reported regression), recent commits and issues are audited for three failure modes:

1. **Rework**: what had to be fixed a second time after being called done.
2. **Bad merges**: what should never have landed on `main`.
3. **Thin verification**: what passed unit tests while failing on the user's real machine or binary.

Read this file before changing code. Format each entry as **Rule → Why → Evidence → `Seen N× (YYYY-MM-DD)`**. When a lesson reaches **`Seen 3×`** across separate days, move it permanently into [docs/code-standards.md](docs/code-standards.md).

---

## Active Lessons

### 1. Setting `default-features = false` on networking crates requires auditing dropped OS proxy features

- **Rule**: Whenever `default-features = false` is set on `reqwest` or WebSocket transport crates (e.g., to switch from OpenSSL to `rustls`), explicitly audit the crate's default feature list and verify both environment-variable proxies and Windows Registry `Internet Settings` (`ProxyEnable` / `ProxyServer`).
- **Why**: Dropping `reqwest` default features silently disabled `system-proxy` (`windows-registry`), and `tokio-tungstenite` only checked `HTTPS_PROXY`/`HTTP_PROXY` env vars, breaking users whose proxy client (Clash Verge / v2rayN) only configures Windows System Proxy in the registry.
- **Evidence**: Caught during root-cause audit of standalone Windows launch and fixed in `4b5f655` (`reqwest` `system-proxy` + `socks` + Win32 `RegGetValueW` fallback in `ws_ticker.rs`).
- **Seen**: `1×` (2026-12-05)

### 2. Never run two concurrent agent sessions in the same Git working tree — always isolate into `.worktrees/<branch>`

- **Rule**: Every concurrent agent session (including scheduled background maintainer loops and interactive sessions) must create and work inside its own isolated `git worktree` (`.worktrees/<task-slug>`) branched from `origin/main`, and land changes via `AGENTS.md §5.3` dual-lane rules (pure `src/**`/docs/styles/frontend tests via fast-lane rebase onto `origin/main` after `./scripts/check.ps1` + adversarial review; `src-tauri/**`, `.github/**`, or release/security scripts via PR + green CI merged with `gh pr merge --match-head-commit <sha>`).
- **Why**: When a scheduled background loop woke up on the root checkout while an interactive session was editing the same checkout, both sessions touched shared manifests (`Cargo.toml`, `lib.rs`, `commands.rs`), risking cross-session file contamination.
- **Evidence**: Caught live at `2026-12-05 21:48` when `BCM GitHub Issues & Release Loop` woke on Issue `#2` while Issue `#5` was in progress; immediately isolated `#5` into `.worktrees/feat-multi-platform` without losing work.
- **Seen**: `1×` (2026-12-05)

### 3. Tauri `setup()` has no Tokio reactor context — bare `tokio::spawn` panics; always smoke-launch and dogfood the release exe before tagging

- **Rule**: Any sync helper called from Tauri `.setup()` or sync handlers that reaches `tokio::spawn` must enter `tauri::async_runtime::handle().inner().enter()` (or use `tauri::async_runtime::spawn`), and every release touching startup or packaging must pass `./scripts/smoke-launch.ps1 -Exe <release-exe> -Seconds 15` and pass `scripts/dogfood/run.ps1` full-scenario dogfooding before tagging.
- **Why**: `.setup(|app| ...)` runs on the synchronous main thread before an async reactor is entered; calling crate helpers that call `tokio::spawn` panics with `there is no reactor running` (exit code `101`), while `cargo test` inside `#[tokio::test]` and `cargo clippy` pass silently because CI never launches the packaged binary.
- **Evidence**: Issue `#1` (`v0.1.0` missing `custom-protocol` failing on double-click) and `v0.4.0` (`Issue #15`, `"我刚刚安装了好像怎么打不开你看看"`, where `restart_ws_stream` / `restart_futures_ws_stream` called `spawn_mini_ticker_stream_with_proxy` / `spawn_anomaly_ws_stream` / `spawn_futures_market_ws_stream` directly in `setup()`).
- **Seen**: `2×` (2026-12-05, 2026-12-06)

### 4. 建 worktree 前先认领 Issue（`in-progress` 锁）

- **Rule**: 任何会话在新建 `.worktrees/<task-slug>` 前，必须先检查目标 Issue 无 `in-progress` 标签，并立即加上 `in-progress` 标签、指派 `@me` 且在 Issue 下评论会话 ID 与分支名；已有 `in-progress` 的 Issue 不得重复认领。
- **Why**: 仅靠 worktree 隔离无法阻止两个会话同时去修同一个开放 Issue，导致出现多个 worktree 重复修改同一批文件。
- **Evidence**: Issue `#15` 同时存在 `.worktrees/fix-launch-reactor`（`fix/launch-no-reactor`）与 `.worktrees/issue-15`（`fix/issue-15`）两个并发 worktree 修改 `commands.rs`。
- **Seen**: `1×` (2026-12-06)

### 5. 向用户提问时必须写明选项对频率、覆盖面与是否打扰的影响，禁止凭可执行文件路径猜任务归属

- **Rule**: 涉及后台定时任务的去留或接管提问时，每个选项必须明确说明改变后的**运行频率、覆盖范围以及是否打扰用户客户端**；严禁仅因脚本路径恰好解析到某工具目录（如 `pwsh`/`node` 路径）就推断该任务属于外部工具并提议删除或合并降频。
- **Why**: 选项未说明「并入夜间循环」会把每 15 分钟全天候试用降频为每日凌晨 3 点一次且客户端开着即跳过，导致用户误选后持续试用中断约 5.5 小时；彻底消除打扰的正解是应用原生沙箱分身（`BCM_PROFILE=dogfood`）。
- **Evidence**: `2026-12-06 04:39`，`BCM Dogfood` 计划任务被误判为 Codex 任务并经 `ask_question` 删除（空窗至 `11:09`）。
- **Seen**: `1×` (2026-12-06)

### 6. 枚举中文化、兄弟代码路径与 Dogfood 发行版选择器必须同步覆盖

- **Rule**: (1) 修复展示枚举或接口分支（如 `traderDisplay.ts` 与 `LeadTraderDetailView.tsx`、`fetch_trader_snapshot` 的 `position_show == true/false` 兄弟分支）时，必须 `git grep` 全仓库同类分支一次改齐；(2) 修改会改变界面按钮文案的 PR 若同步改写了 `scripts/dogfood/scenarios/*.mjs`，选择器应使用兼容正则或先考虑正在巡检的已发布版本，避免在发版空窗期导致持续试用误报红。
- **Why**: `6352e11`（`#99`）仅中文化大厅标签而漏掉详情页风险标签与「项目的列表」，导致立即返工 `#103`（`b7d82b3`）；`b7d82b3` 将 `02-copy-trading.mjs` 改为精确匹配 `'← 返回带单列表'`，而巡检脚本当时仍在测试 `v0.5.3` 产物，立即触发误报 Issue `#114`；`a4a2114` 升级 `position_show == false` 为 3 页并发流水线却把 `position_show == true` 兄弟分支留在 1 页且 `.unwrap_or_default()` 吞错。
- **Evidence**: `6352e11` → `b7d82b3`（`#103` / `#109`）→ `dogfood-runs/20261208-024934`（`#114`）；`a4a2114` `copy_api.rs` 兄弟分支不一致（诱发 `#102`）。
- **Seen**: `1×` (2026-12-08)

### 7. 禁止涉及 `src-tauri/**`、`.github/**` 或发版/安全脚本的改动绕过 PR 走主干快车道

- **Rule**: `AGENTS.md` §5.3 的主干快车道严格限于纯前端（`src/**`）、文档、样式与前端测试；任何涉及 `src-tauri/**`、`.github/**` 或发版/安全脚本的改动（含自动派发提示词 `dispatch-worker.ps1`）一律必须走 PR + 三端云端 CI 全绿后 Squash 合并。
- **Why**: 若自动派发或人工操作将 `src-tauri/crates/**` 划入快车道直接推送 `main`，会导致修改 Rust 核心/网络/风控代码的提交跳过 PR 与跨平台编译校验，在多端异步 CI 结果出来前即污染主干。
- **Evidence**: `fe24507`（关联 `#266`）修改了 7 个 `src-tauri/crates/**` Rust 文件却自称“通过快车道合入 main”直接推送 `main`（合入时 CI 仍在运行）；`fe3713b` 写入本规则后，同日 `75f8a9b` 再次未走 PR 直接在 `main` 修改 `src-tauri/crates/bcm-core/src/copy.rs`。
- **Seen**: `1×` (2026-12-09)

### 8. 收紧 CSP 与媒体白名单须对照实盘 CDN 域名并三端同步，E2E 巡检严禁放行控制台报错

- **Rule**: 收紧 `tauri.conf.json` 的 CSP（如 `img-src`）或 URL/媒体白名单前，必须对照实盘接口返回的真实 CDN 域名并同步对齐 Rust 解析器、前端校验与 CSP 三端规则（禁止只改一端）；E2E 巡检（`run-scenarios.mjs`）严禁忽略 `consoleErrors`。
- **Why**: `ab2d1c7`（`#344`）仅凭静态域名列表收紧 `img-src`，漏掉币安实盘头像/图文实际使用的 `public-1306379396.file.myqcloud.com` 与 `public.nftstatic.com`，同时巡检脚本当时忽略 `consoleErrors` 报假绿，导致 `v0.5.21` 实盘爆发 15 条 CSP 拦截报错；`07e144f`（`#371`）虽已同步 Rust 与 CSP，但 `#375` 仍暴露前端 `url.ts` 与 SQLite 旧缓存路径校验脱节。
- **Evidence**: `ab2d1c7`（`#344`）→ `Issue #350` / `#354` → `07e144f`（`#371`）；`Issue #375`。
- **Seen**: `1×` (2026-12-10)

### 9. 状态层缓存驱逐必须豁免当前活跃视图上下文并补齐交互后停留验证

- **Rule**: 在状态层新增缓存驱逐/裁剪逻辑（如 `pruneTraderSnapshots`）时，必须豁免当前正在展示的活跃视图上下文（如 `selectedId`），并在对应交互视图内补齐「操作后仍停留当前页且可继续交互」的组件级回归测试。
- **Why**: `f38ee13`（`#353`）仅在 `perfMemoryBounds.test.tsx` 单测中验证了缓存裁剪上限，未测 `LeadTraderDetailView` 内点击「取消监控」后详情页仍挂载的真实路径；`handleRefreshWatched` 立即驱逐 `removedIds` 导致 `cachedSnapshots[selectedId]` 瞬间变为 `undefined`，详情页永久卡死在加载提示，直接阻断 `v0.5.24` 发版。
- **Evidence**: `f38ee13`（`#353`）引发 `Issue #393`（`dogfood-runs/20261210-022145` 场景 `02-copy-trading` 失败阻断 `v0.5.24` 发版）。
- **Seen**: `1×` (2026-12-10)

---

## Done Right (Patterns to Keep)

- **Sub-endpoint failures propagate as errors instead of empty slices (`9444fb8`)**: Returning `Err` when `/bapi` order/position sub-endpoints fail prevents the copy-trading poller from misinterpreting transient network errors as "trader closed all positions" and dialing false phone alerts.
- **Hot-path WebSocket loops never await slow REST calls inline (`cbfb0d4`)**: Keeping `tokio::select!` branches non-blocking ensures 60-second liquidation cascades and rapid pump/dump windows never go deaf during slow HTTP failovers.

---

## Moved to Code Standards (`Seen 3×`)

- **币安限流/封禁语义与退避策略必须在所有调用面（`EndpointPool` + 所有轮询器）统一 (`Seen 3×`, 2026-12-06, 2026-12-08, 2026-12-09)**: Observed across `c96db4e`/`09fac04`/`4110220` (`2026-12-06`), `a4a2114` (`2026-12-08`), and Issue `#309` (`2026-12-09`, `418` cooldown isolated per mirror + `copy_poller`/`square_poller` local bypasses). Graduated permanently into [docs/code-standards.md](docs/code-standards.md).

---

## Archived Lessons (Hardened into Code / CI Gates)

- **Never leak local paths, usernames, hostnames, or PIDs into GitHub Issues/PRs (`Seen 1×`, 2026-12-06)**: Hardened via `AGENTS.md` §5.4, `scripts/dogfood/lib/redact.mjs` + `redact.test.mjs`, and `scripts/check.ps1` `[6/6]` `git grep` privacy gate. Archived on 2026-12-08.
- **Deliver only `custom-protocol` Release bundles (`Seen 1×`, 2026-12-05)**: Hardened via `.github/workflows/ci.yml` (`cargo check ... --release --features custom-protocol` across Windows/Linux/macOS/Android) and `release.yml` (`npx tauri build`). Archived on 2026-12-09.
- **Normalize dynamic tokens & carry unit tests in `file-issues.mjs` (`Seen 2×`, 2026-12-06, 2026-12-07)**: Hardened via `scripts/dogfood/file-issues.mjs` + `scripts/dogfood/file-issues.test.mjs` (`npm test` gate). Archived on 2026-12-09.
- **Check non-desktop/Android compilation branches under `#[cfg(desktop)]` (`Seen 1×`, 2026-12-06)**: Hardened via `.github/workflows/ci.yml` `verify-android` (`cargo clippy --target aarch64-linux-android -- -D warnings`). Archived on 2026-12-09.
- **Never weaken release smoke gates by redirecting `WEBVIEW2_USER_DATA_FOLDER` or skipping `-CheckSecondInstance` (`Seen 1×`, 2026-12-06)**: Hardened via `.github/workflows/release.yml` (`./scripts/smoke-launch.ps1 ... -CheckSecondInstance`) and `scripts/ci-workflows.test.mjs` assertion (`npm test` gate). Archived on 2026-12-09.
- **Close-to-tray single-instance focus & concurrent dogfood `BLOCKED` isolation (`Seen 1×`, 2026-12-06)**: Hardened via `tauri_plugin_single_instance` (`src-tauri/crates/bcm-app/src/lib.rs`), `.github/workflows/release.yml` (`-CheckSecondInstance`), `scripts/ci-workflows.test.mjs`, and `scripts/dogfood/lib/concurrency.ps1` + `concurrency.test.mjs` (`npm test` gate). Archived on 2026-12-10.
- **Release & dogfood script port/state isolation, `exe_path+port` match & CDP disconnect abort (`Seen 1×`, 2026-12-06)**: Hardened via `scripts/release.ps1` (`-Port 9334`), `scripts/dogfood/lib/concurrency.ps1` + `concurrency.test.mjs`, `scripts/dogfood/lib/cdp.mjs` + `cdp.test.mjs`, and `scripts/dogfood/run-scenarios.mjs` + `run-scenarios.test.mjs`. Archived on 2026-12-10.
- **New subsystem docs sync, single-goal PR scope & explicit timeout on multi-step tests (`Seen 1×`, 2026-12-08)**: Hardened via `scripts/check-invariants.mjs` (`subsystems-readme-sync`, `multistep-test-explicit-timeout`), `vite.config.ts` (`testTimeout: 15000`), and `docs/code-standards.md` §1. Archived on 2026-12-10.
- **L0 moving entry price replay & L1 Binance official bright brand hues (`Seen 1×`, 2026-12-09)**: Hardened via `AGENTS.md` §0 L0–L1, `src/design-system/invariants.test.ts` (`Anti-Overcorrection Gate`), and `src-tauri/crates/bcm-core/src/copy.rs` moving-entry-price unit tests (`75f8a9b`). Archived on 2026-12-10.
