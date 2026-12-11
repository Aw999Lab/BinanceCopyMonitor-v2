# Continuous Dogfooding & AI User Harness (`scripts/dogfood/`)

`BinanceCopyMonitor-v2` runs two non-intrusive 24/7 loops against the real packaged Release binary (Windows portable `.exe`, macOS `.app`, and Linux binary) without touching, killing, or overwriting the user's running desktop client:
1. **Scripted Regression Loop (`BCM Dogfood`, every 15m)**: Runs deterministic Playwright-CDP checks across every tab and drawer on the isolated sandbox profile (on Windows WebView2; macOS `WKWebView` and Linux `WebKitGTK` verify launch & panic-free survival and exit `0` with `status = "cdp-unsupported"` when Chromium CDP is unavailable).
2. **AI User Experience Loop (`BCM AI User Dogfood`, every 30m)**: Drives the sandbox app step-by-step via [`scripts/dogfood/drive.mjs`](../scripts/dogfood/drive.mjs), inspects screenshots directly, verifies public market figures, and files UX/usability/data Issues (`agent-found,ux`).

## Sandbox Isolation (`BCM_PROFILE=dogfood`)

Launching the packaged binary (`binance-copy-monitor.exe` on Windows, `BCM Terminal.app/Contents/MacOS/binance-copy-monitor` on macOS, `binance-copy-monitor` on Linux) with `BCM_PROFILE=dogfood` activates the built-in sandbox runtime:
- **Isolated Data Directory**: Persists SQLite and encrypted secrets under the profile subdirectory, leaving the user's primary `bcm_v2.sqlite3`, watched lists, and API keys completely untouched:
  - Windows: `%APPDATA%\com.bcm.terminal\profiles\dogfood\bcm_v2.sqlite3`
  - macOS: `~/Library/Application Support/com.bcm.terminal/profiles/dogfood/bcm_v2.sqlite3`
  - Linux: `~/.local/share/com.bcm.terminal/profiles/dogfood/bcm_v2.sqlite3`
- **Dual-Instance Coexistence**: Skips `tauri_plugin_single_instance` so the sandbox runs side-by-side with the user's client.
- **Unobtrusive Window & No Tray/Overlay**: Skips system tray and `#alert-overlay`, sets title to `BCM Terminal [试用分身]`, hides from taskbar (`set_skip_taskbar(true)`), keeps behind user windows (`set_always_on_bottom(true)`), and never calls `set_focus`.
- **Hard-Blocked Outbound Channels**: `AppCoreState` still writes local `alert_logs`, but blocks all outbound HTTP notifications (Feishu, PushPlus, WxPusher, Miaotixing, ntfy, voice calls); `test_channel` returns `试用分身已屏蔽外发通道`.
- **No Update Prompts**: Frontend reads `get_runtime_profile`, shows the `试用分身` micro-badge in the header, and skips automatic update checks/badges.

## Portable Binary & Components

- [`scripts/dogfood/install-latest.ps1`](../scripts/dogfood/install-latest.ps1): Defaults to `-Portable`, automatically resolving OS/arch (`amd64` / `arm64`), verifying `SHA256SUMS`, downloading to `dogfood-runs/bin/<tag>/`, and tracking state in `dogfood-runs/sandbox.json` (never runs `Stop-Process` or NSIS `/S` unless `-Installer` is explicitly passed; `-Installer` is Windows-only):
  - Windows: `BinanceCopyMonitor-v2-windows-<arch>.exe` → `dogfood-runs/bin/<tag>/binance-copy-monitor.exe`
  - macOS: `BinanceCopyMonitor-v2-darwin-<arch>.zip` → extracted to `dogfood-runs/bin/<tag>/BCM Terminal.app/Contents/MacOS/binance-copy-monitor`
  - Linux: `BinanceCopyMonitor-v2-linux-<arch>` → `dogfood-runs/bin/<tag>/binance-copy-monitor`
- [`scripts/dogfood/launch-smoke.ps1`](../scripts/dogfood/launch-smoke.ps1): With `-Sandbox`, sets `BCM_PROFILE=dogfood` (plus isolated `WEBVIEW2_USER_DATA_FOLDER` and `--remote-debugging-port=9333` with occlusion throttling disabled on Windows), tracks only the sandbox PID in `dogfood-runs/sandbox-instance.json`, verifies process survival and `#root` DOM rendering (or panic-free survival on macOS `WKWebView` / Linux `WebKitGTK` where Chromium CDP is unavailable), and captures stderr/Windows Event Logs on failure.
- [`scripts/dogfood/ensure-sandbox.ps1`](../scripts/dogfood/ensure-sandbox.ps1): Ensures the latest portable binary is downloaded and running in sandbox mode, outputting `{ port, pid, tag, sandbox }` (or `{ status: "cdp-unsupported", platform, ... }` on macOS/Linux when native WebView does not expose CDP).
- [`scripts/dogfood/drive.mjs`](../scripts/dogfood/drive.mjs): Single-action CDP CLI (`elements`, `click-index`, `click-text`, `type`, `press`, `scroll`, `text`, `shot`, `viewport`, `perf`) for the AI User loop.
- [`scripts/dogfood/run.ps1`](../scripts/dogfood/run.ps1): Runs Portable + Sandbox by default; on macOS/Linux without CDP, records `status = "cdp-unsupported"` and exits `0` after launch-smoke passes without filing false issues; on Windows, checks for the `试用分身` badge (exiting `0` with `sandbox-unsupported` on older releases), executes `scenarios/*.mjs`, asserts sandbox PID survival, and invokes `file-issues.mjs`.
- [`scripts/dogfood/file-issues.mjs`](../scripts/dogfood/file-issues.mjs): Deduplicates failures across versions by ``sha1(`${scenario}:${assertion}`).slice(0, 12)`` and scrubs local paths/usernames via `lib/redact.mjs`.
- [`scripts/dogfood/register-task.ps1`](../scripts/dogfood/register-task.ps1): Registers the 15-minute `BCM Dogfood` Windows Scheduled Task using system `pwsh` (exits `2` with `BLOCKED` and manual `pwsh -NoProfile -File scripts/dogfood/run.ps1` guidance on macOS/Linux).

## How to Run Manually

```powershell
# Ensure portable sandbox is running and inspect via drive CLI (CDP scenarios require Windows WebView2)
pwsh -NoProfile -File scripts/dogfood/ensure-sandbox.ps1
node scripts/dogfood/drive.mjs elements
node scripts/dogfood/drive.mjs shot home

# Full sandbox scenario sweep (dry-run without filing GitHub issues)
pwsh -NoProfile -File scripts/dogfood/run.ps1 -SkipFileIssues

# Register 15-minute Windows Task Scheduler job (Windows only)
pwsh -NoProfile -File scripts/dogfood/register-task.ps1
```

## Safety Invariants

1. **Zero interference with user client**: Sandbox mode never checks, focuses, restarts, or kills the user's running primary client (`binance-copy-monitor.exe` / `BCM Terminal.app` / `binance-copy-monitor`) or modifies the primary `bcm_v2.sqlite3` (`%APPDATA%\com.bcm.terminal\bcm_v2.sqlite3`, `~/Library/Application Support/com.bcm.terminal/bcm_v2.sqlite3`, or `~/.local/share/com.bcm.terminal/bcm_v2.sqlite3`). Release pre-flight ([`scripts/release.ps1`](../scripts/release.ps1)) also skips stale local binaries and uses the isolated `试用分身` sandbox smoke when the user client is running, so cutting a release never requires closing the user's client.
2. **Zero outbound spam**: Outbound alerts and channel tests are hard-blocked inside Rust `AppCoreState` when `BCM_PROFILE` is set; AI User journeys also prohibit clicking `模拟信号弹窗` or entering any tokens/keys.
3. **Public privacy redline**: Never upload screenshots or logs containing OS usernames, absolute local paths, hostnames, PIDs, or secrets to GitHub.
