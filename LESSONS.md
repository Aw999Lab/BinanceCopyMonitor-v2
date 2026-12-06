<!-- reviewed-through: 4155feb (2026-12-05) -->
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

---

## Done Right (Patterns to Keep)

- **Sub-endpoint failures propagate as errors instead of empty slices (`9444fb8`)**: Returning `Err` when `/bapi` order/position sub-endpoints fail prevents the copy-trading poller from misinterpreting transient network errors as "trader closed all positions" and dialing false phone alerts.
- **Hot-path WebSocket loops never await slow REST calls inline (`cbfb0d4`)**: Keeping `tokio::select!` branches non-blocking ensures 60-second liquidation cascades and rapid pump/dump windows never go deaf during slow HTTP failovers.

---

## Moved to Code Standards (`Seen 3×`)

*(None graduated yet — lessons move here and into [docs/code-standards.md](docs/code-standards.md) once observed on 3 separate days.)*
