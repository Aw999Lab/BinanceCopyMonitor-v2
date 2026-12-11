# Code & Release Standards

Every change, PR review, and release in `BinanceCopyMonitor-v2` is checked against the rules below. A change that misses any rule is not merged or tagged.

---

## 1. What a Change Must Hold

| Rule | What Reviewer & Author Verify |
| --- | --- |
| **Single-goal scope** | Each PR/commit does only what its linked GitHub Issue or milestone task requires. Unrelated refactors go in separate changes. |
| **Whole-path verification** | Trace from UI interaction → TypeScript `invoke` bridge → Tauri command → Rust worker/storage → SQLite/network and back. One unit-tested helper does not prove end-to-end wiring. |
| **Fix every sibling** | `git grep` for the same pattern across all crates and React views (`bcm-binance`, `bcm-anomaly`, `bcm-notify`, `CopyTradingView`, `AnomalyRadarView`, `NotificationAndNetDrawer`) and fix siblings in the same commit. |
| **Failed read means "unknown", never "empty"** | A network timeout, HTTP `451`/`429`, or JSON parse error must return `Err`, never `Ok(vec![])` or default state that could trigger false close/reopen phone calls or wipe cached SQLite state. |
| **Never block under a lock or hot WS select loop** | Never `.await` HTTP/disk I/O while holding a mutex/write lock or inside a real-time WebSocket frame `select!` loop. |
| **Never override user-saved settings** | Schema additions use `#[serde(default = "...")]` and preserve all existing user configuration and DPAPI-encrypted secrets. |
| **Unified rate-limit & IP-ban backoff** | Centralize `429`/`90801003`/`11012005` and `418` detection in `BinanceNetError`, abort sibling-mirror switching on same-egress IP bans/throttles, share cooldowns per egress channel across FAPI/BAPI pools, and align backoff across `EndpointPool`, `copy_poller`, `square_poller`, `anomaly_worker`, and prefetch paths. |

---

## 2. Eight Mandatory Acceptance Checks (Before Merge or Release)

1. **Red Check (Regression Test Must Actually Fail)**
   - Write the test first (or stash the fix and run the new test). It must fail with a real behavioral `FAIL` assertion — a compile error or skipped test does not count. Restore the fix and confirm `PASS`.
2. **Full 6-Stage Quality Gate (`./scripts/check.ps1`)**
   - Always run the full workspace suite (parallel `npm run typecheck` + `npm run build:vite`, `npm test`, `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, static invariants gate `node scripts/check-invariants.mjs`, and privacy/redaction gate), never only the single crate you touched.
3. **Real Surface Verification**
   - Changes to Binance REST/WS clients must be verified against live endpoints (or explicitly state why live verification could not run). Changes affecting desktop packaging, windows, tray, or IPC must verify `npm run tauri:build` output (`WINDOWS_GUI` subsystem, embedded `dist/`).
4. **Explicitly List `Not run`**
   - In PR/commit/Issue verification notes, anything not tested on a real device or live credential (e.g., Android physical `.apk` or live PushPlus voice dial without user token) must be explicitly listed under `Not run:` — never silently omitted.
5. **Green CI Before Tagging a Release**
   - Never push a `v*` release tag until the exact target commit on `main` has completed `.github/workflows/ci.yml` with status `success` (`gh run list --branch main`). A run cancelled by a newer push does not count.
6. **Atomic SHA Merge & Issue Closure**
   - When landing core/Rust/CI/release changes via PR (`AGENTS.md §5.3`), pass `--match-head-commit <reviewed-sha>` to `gh pr merge` (pure `src/**`, docs, styles, and frontend tests may land directly on `main` via the fast-lane after `./scripts/check.ps1` and adversarial review). After `.github/workflows/release.yml` finishes publishing the GitHub Release assets, comment on the corresponding GitHub Issue with the root cause, version tag, and direct Release download URL.
7. **Candidate Dogfooding & Soak Gate**
   - Before cutting any `v*` release tag, verify the candidate build inside the isolated `BCM_PROFILE=dogfood` portable sandbox (`scripts/dogfood/run.ps1`, never installing NSIS over or disturbing the user's daily installed client per `AGENTS.md §0`) and confirm launch smoke passes via `scripts/dogfood/launch-smoke.ps1 -Sandbox -Exe <release-exe>` (and `scripts/smoke-launch.ps1 -Exe <release-exe> -Seconds 15 -CheckSecondInstance` for default-profile single-instance verification when no user client is open; NSIS installer packaging & silent install verification run on clean Windows CI runners in `.github/workflows/release.yml`); continuous post-release `30-minute` soaking runs asynchronously via the sandboxed AI User & scheduled dogfood loops. P0 hotfixes require at least passing launch smoke plus one full scenario sweep (`run.ps1`).
8. **UI Overall Layout Parity vs Official Binance**
   - Any change touching `src/**` layout or UI must run `node scripts/ui-parity/run.mjs --pages <affected>` and attach the `layoutScore` plus column/band diff table as text in the PR description or fast-lane commit / Issue verification comment (`AGENTS.md §5.3`) (fixing any new layout drift or justifying it explicitly).
   - Official Binance pages are captured logged-out only; screenshots stay local and are never uploaded if they could contain personal data; if an official page is challenge-gated (`BLOCKED`), record it under `Not run`; re-extract [docs/ui-spec/binance-extracted-tokens.md](ui-spec/binance-extracted-tokens.md) whenever official tokens diverge from the spec.
