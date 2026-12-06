# Continuous Dogfooding Harness (`scripts/dogfood/`)

`BinanceCopyMonitor-v2` runs a 24/7 autonomous dogfooding loop against the real packaged Windows Release binary (installed via the official GitHub Release NSIS setup or locally built `npm run tauri:build`), driving the real WebView2 UI through Chrome DevTools Protocol (CDP) without modifying application code.

## Architecture

1. **WebView2 CDP Injection (Zero App Code Changes)**
   - Launching the packaged `binance-copy-monitor.exe` with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333` instructs Microsoft Edge WebView2 to expose a local CDP endpoint at `http://127.0.0.1:9333`.
   - `playwright-core` connects via `chromium.connectOverCDP('http://127.0.0.1:9333')`, selects the main window page (ignoring the hidden `#alert-overlay` toast window), and drives all user journeys end-to-end.
2. **Components**
   - [`scripts/dogfood/install-latest.ps1`](../scripts/dogfood/install-latest.ps1): Checks the latest GitHub Release tag, compares against `dogfood-runs/installed.json`, downloads `*windows-amd64-setup.exe` if newer, runs silent install (`/S`), and outputs the installed `.exe` path.
   - [`scripts/dogfood/launch-smoke.ps1`](../scripts/dogfood/launch-smoke.ps1): Starts the target `.exe` with CDP enabled (or reuses an already-running CDP-enabled instance), verifies process survival for `-Seconds` (default `30s`), confirms CDP reachability, and asserts `#root` renders non-empty DOM content. On crash or early exit, collects Windows Application Error / WER event logs.
   - [`scripts/dogfood/scenarios/*.mjs`](../scripts/dogfood/scenarios): Modular UI scenarios covering every tab and drawer:
     - `01-futures-kline.mjs`: Futures workspace load, real-time price tick movement within 10s, timeframe switching (`15m` → `1h` → `5m`), and chart canvas rendering.
     - `02-copy-trading.mjs`: Copy-trading lobby load, real lead-trader detail penetration, adding a trader to watch, verifying appearance in `我的监控` / timeline, and **strictly removing the added trader** in `finally`.
     - `03-anomaly-radar.mjs`: Derivatives & Short-Term Elf radar load, OI/funding KPIs, and symbol/period switching.
     - `04-square.mjs`: Read-only Binance Square feed load, opening post detail + comments modal/pane, and returning cleanly.
     - `05-academy.mjs`: Offline Trading Academy load, switching lessons, and verifying structured content renders.
     - `06-theme-and-network.mjs`: Toggling Dark/Light theme (`#181A20` / `#FFFFFF` computed background) and restoring original theme, plus opening the Network & Notification drawer and running endpoint probe (`网络测速诊断`).
   - [`scripts/dogfood/run.ps1`](../scripts/dogfood/run.ps1): Master runner invoked every 15 minutes. Installs new releases if available, ensures the app is running with CDP, executes all scenarios, captures screenshots + console errors + timings into `dogfood-runs/<timestamp>/report.json` and `summary.md`, and invokes `file-issues.mjs`.
   - [`scripts/dogfood/file-issues.mjs`](../scripts/dogfood/file-issues.mjs): Computes a deterministic signature `sha1(scenario + assertion + version).slice(0, 12)` for each failure, maps known launch blockers (e.g. `v0.4.0` crash → Issue `#15`) or searches `gh issue list --label dogfood --search <sig>`, commenting recurrence counts (`再次出现 N×`) on existing issues or creating a new `agent-found,dogfood,bug` issue with screenshots/logs.
   - [`scripts/dogfood/register-task.ps1`](../scripts/dogfood/register-task.ps1): Registers the Windows Scheduled Task `BCM Dogfood` (current user, interactive logon only, every 15 minutes) to execute `scripts/dogfood/run.ps1`.

## How to Run Manually

```powershell
# Launch smoke only on an installed or locally built exe
pwsh -NoProfile -File scripts/dogfood/launch-smoke.ps1 -Exe "$env:LOCALAPPDATA\Binance\binance-copy-monitor.exe" -Seconds 30

# Full install-if-newer + smoke + all UI scenarios + issue filing
pwsh -NoProfile -File scripts/dogfood/run.ps1

# Dry-run without filing GitHub issues
pwsh -NoProfile -File scripts/dogfood/run.ps1 -SkipFileIssues

# Register 15-minute Windows Task Scheduler job
pwsh -NoProfile -File scripts/dogfood/register-task.ps1
```

## Signature Deduplication

- Every failure emits `sig = sha1("${scenario}:${assertion}:${version}").slice(0, 12)`.
- Issue bodies embed `<!-- dogfood-sig:<sig> -->` and the visible signature token `dogfood-sig:<sig>`.
- Before opening a new issue, `file-issues.mjs` checks known version-matched open bugs (such as `#15` for `v0.4.0` launch failure) and searches existing `dogfood` issues by signature. Recurrences post a timestamped comment with the new `Run ID`, error details, and occurrence count instead of spamming duplicate issues.

## Safety Invariants (Shared User Data Directory)

Because dogfooding runs against the real packaged app sharing `%APPDATA%` / SQLite (`bcm_v2.sqlite3`) with the user:
1. Scenarios that add any temporary entity (e.g., a watched lead trader) **must** record pre-existing state and remove only what they added in a `finally` block; never touch traders already watched by the user.
2. Scenarios **never** edit notification settings, DPAPI secrets, tokens, or personal API keys.
3. Scenarios **never** click phone dial (`拨打测试电话`), PushPlus/WxPusher/Feishu test send, or `模拟信号弹窗` buttons that could trigger external alerts.
4. Personal API usage remains strictly read-only (`GET`) and untouched unless pre-configured by the user.

## Known Limitations (`Not run` Scope)

- **Android `.apk`**: Automated CDP harness targets Windows WebView2 desktop builds; Android verification requires a connected device/emulator via `mobile-mcp`.
- **Live Voice Phone / Push Delivery**: Cannot verify real PushPlus/Miaotixing/WxPusher delivery without user-supplied test credentials.
- **Personal Read-Only API Comparison**: Cannot verify live personal vs. trader position diff without a read-only API key/secret.
- **Windows `arm64` Smoke**: CI runs on `windows-latest` (`x64`), so `arm64` binary launch smoke is not executed in GitHub Actions.
