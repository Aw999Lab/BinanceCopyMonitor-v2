# Continuous Dogfooding & AI User Harness (`scripts/dogfood/`)

`BinanceCopyMonitor-v2` runs two non-intrusive 24/7 loops against the real packaged Windows Release binary without touching, killing, or overwriting the user's running desktop client:
1. **Scripted Regression Loop (`BCM Dogfood`, every 15m)**: Runs deterministic Playwright-CDP checks across every tab and drawer on the isolated sandbox profile.
2. **AI User Experience Loop (`BCM AI User Dogfood`, every 30m)**: Drives the sandbox app step-by-step via [`scripts/dogfood/drive.mjs`](../scripts/dogfood/drive.mjs), inspects screenshots directly, verifies public market figures, and files UX/usability/data Issues (`agent-found,ux`).

## Sandbox Isolation (`BCM_PROFILE=dogfood`)

Launching `binance-copy-monitor.exe` with `BCM_PROFILE=dogfood` activates the built-in sandbox runtime:
- **Isolated Data Directory**: Persists SQLite and DPAPI secrets under `%APPDATA%\com.bcm.terminal\profiles\dogfood\bcm_v2.sqlite3`, leaving the user's `bcm_v2.sqlite3`, watched lists, and API keys completely untouched.
- **Dual-Instance Coexistence**: Skips `tauri_plugin_single_instance` so the sandbox runs side-by-side with the user's client.
- **Unobtrusive Window & No Tray/Overlay**: Skips system tray and `#alert-overlay`, sets title to `BCM Terminal [试用分身]`, hides from taskbar (`set_skip_taskbar(true)`), keeps behind user windows (`set_always_on_bottom(true)`), and never calls `set_focus`.
- **Hard-Blocked Outbound Channels**: `AppCoreState` still writes local `alert_logs`, but blocks all outbound HTTP notifications (Feishu, PushPlus, WxPusher, Miaotixing, ntfy, voice calls); `test_channel` returns `试用分身已屏蔽外发通道`.
- **No Update Prompts**: Frontend reads `get_runtime_profile`, shows the `试用分身` micro-badge in the header, and skips automatic update checks/badges.

## Portable Binary & Components

- [`scripts/dogfood/install-latest.ps1`](../scripts/dogfood/install-latest.ps1): Defaults to `-Portable`, downloading `BinanceCopyMonitor-v2-windows-amd64.exe` to `dogfood-runs/bin/<tag>/binance-copy-monitor.exe` and tracking state in `dogfood-runs/sandbox.json` (never runs `Stop-Process` or NSIS `/S` unless `-Installer` is explicitly passed).
- [`scripts/dogfood/launch-smoke.ps1`](../scripts/dogfood/launch-smoke.ps1): With `-Sandbox`, sets `BCM_PROFILE=dogfood` + isolated `WEBVIEW2_USER_DATA_FOLDER` + `--remote-debugging-port=9333` (with occlusion throttling disabled for background screenshots), tracks only the sandbox PID in `dogfood-runs/sandbox-instance.json`, verifies process survival and `#root` DOM rendering, and captures stderr/Windows Event Logs on failure.
- [`scripts/dogfood/ensure-sandbox.ps1`](../scripts/dogfood/ensure-sandbox.ps1): Ensures the latest portable binary is downloaded and running in sandbox mode, outputting `{ port, pid, tag, sandbox }`.
- [`scripts/dogfood/drive.mjs`](../scripts/dogfood/drive.mjs): Single-action CDP CLI (`elements`, `click-index`, `click-text`, `type`, `press`, `scroll`, `text`, `shot`, `viewport`, `perf`) for the AI User loop.
- [`scripts/dogfood/run.ps1`](../scripts/dogfood/run.ps1): Runs Portable + Sandbox by default, checks for the `试用分身` badge (exiting `0` with `sandbox-unsupported` on older releases), executes `scenarios/*.mjs`, asserts sandbox PID survival, and invokes `file-issues.mjs`.
- [`scripts/dogfood/file-issues.mjs`](../scripts/dogfood/file-issues.mjs): Deduplicates failures by `sha1(scenario + assertion + version).slice(0, 12)` and scrubs local paths/usernames via `lib/redact.mjs`.
- [`scripts/dogfood/register-task.ps1`](../scripts/dogfood/register-task.ps1): Registers the 15-minute `BCM Dogfood` Windows Scheduled Task using system `pwsh`.

## How to Run Manually

```powershell
# Ensure portable sandbox is running and inspect via drive CLI
pwsh -NoProfile -File scripts/dogfood/ensure-sandbox.ps1
node scripts/dogfood/drive.mjs elements
node scripts/dogfood/drive.mjs shot home

# Full sandbox scenario sweep (dry-run without filing GitHub issues)
pwsh -NoProfile -File scripts/dogfood/run.ps1 -SkipFileIssues

# Register 15-minute Windows Task Scheduler job
pwsh -NoProfile -File scripts/dogfood/register-task.ps1
```

## Safety Invariants

1. **Zero interference with user client**: Sandbox mode never checks, focuses, restarts, or kills the user's running `binance-copy-monitor.exe` or modifies `%APPDATA%\com.bcm.terminal\bcm_v2.sqlite3`. Release pre-flight ([`scripts/release.ps1`](../scripts/release.ps1)) also skips stale local binaries and uses the isolated `试用分身` sandbox smoke when the user client is running, so cutting a release never requires closing the user's client.
2. **Zero outbound spam**: Outbound alerts and channel tests are hard-blocked inside Rust `AppCoreState` when `BCM_PROFILE` is set; AI User journeys also prohibit clicking `模拟信号弹窗` or entering any tokens/keys.
3. **Public privacy redline**: Never upload screenshots or logs containing OS usernames, absolute local paths, hostnames, PIDs, or secrets to GitHub.
