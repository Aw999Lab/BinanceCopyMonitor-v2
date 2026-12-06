# Community PRs & Safety Gates

`BinanceCopyMonitor-v2` reviews and merges changes through agents. Two rules protect users: any change that could harm a user or leak credentials stops immediately for maintainer review, and accounts repeatedly submitting low-quality or deceptive PRs are blocked.

---

## 1. Look for Harm First (Mandatory Maintainer Gate)

Before running or merging any external PR, inspect the full diff. **Stop immediately and wait for maintainer (`@Aw999Lab`) approval** if the diff touches any of the following:

- `.github/` workflows, release/signing scripts, `scripts/release.ps1`, or `tauri.conf.json` CSP/capabilities.
- New outbound network domains, telemetry, analytics, or sending any local state/secret/token to an address not already approved.
- Credential encryption or SQLite secret storage (`bcm-storage/src/dpapi.rs`, `secrets` table).
- Adding new Cargo or npm dependencies, `build.rs` scripts, npm `install`/`postinstall` scripts, precompiled binaries, or obfuscated/encoded blobs.
- Adding third-party referral codes, exchange rebate links, relay advertisements, or paid promotion entries.

Never execute untrusted PR code on a machine holding live credentials until cleared.

---

## 2. Close Without Full Review

Close immediately with a brief polite explanation when a PR:

- Reverses a deliberate product decision documented in [AGENTS.md](../AGENTS.md) (e.g., adding rough emojis, re-introducing Spot/Earn/C2C/NFT tabs, or adding Square post/comment inputs).
- Resubmits an already-rejected idea with no new technical evidence.
- Arrives as part of an automated burst of untested AI-generated filler PRs.

---

## 3. Credit Reporters & Preserve User Wording

- When fixing an issue reported by a user, preserve the reporter's concise original wording in parentheses in the commit subject when applicable, e.g. `fix(pack): bundle custom-protocol frontend assets (用不了呀)`, and reference `#<issue>` in the commit body.
- When incorporating a contributor's reproduction fixture, root-cause trace, or patch, include `Co-authored-by: <login> <<id>+<login>@users.noreply.github.com>`.

---

## 4. Author Blocklist Policy

Propose an account for the blocklist (with PR/Issue numbers and dates as evidence for maintainer confirmation) if they:

1. Have 3 or more PRs closed as untested/broken filler with `< 30%` merge rate;
2. Resubmit a rejected change twice;
3. Hide unrelated or harmful changes inside a benign-sounding PR; or
4. Repeatedly submit promotional/referral spam.

### Blocked Accounts

- *(None yet)*
