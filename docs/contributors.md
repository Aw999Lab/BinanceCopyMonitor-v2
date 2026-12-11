# Community PRs & Safety Gates

`BinanceCopyMonitor-v2` reviews and merges changes through agents. Two rules protect users: any change that could harm a user or leak credentials stops immediately for maintainer review, and accounts repeatedly submitting low-quality or deceptive PRs are blocked.

---

## 0. 语言与提交流程规范 / Language & Submission Rules (Mandatory)

- **全中文 GitHub 交互红线（Simplified Chinese Only）**：为保持社区协作一致，**所有提交至 GitHub 的 Issue 标题与正文、PR 标题与正文、评论均须使用简洁自然的简体中文**（`AGENTS.md §5.5` 与 `README.md`；专有技术名词如 `WebView2`、`SQLite`、`BTCUSDT` 除外）。使用英文提交的 Issue/PR 或评论将被要求改写或关闭。
- **质量门禁与双轨合入**：提交前请先阅读 [AGENTS.md](../AGENTS.md) 与 [docs/code-standards.md](code-standards.md)，并确认本地通过 `./scripts/check.ps1`（涉及 `src/**` 界面改动需运行 `node scripts/ui-parity/run.mjs --pages <affected>`）；纯前端/文档/样式改动在维护者闭环下支持走主干快车道，涉及 `src-tauri/**`、`.github/**` 或发版/安全脚本的改动一律走 PR + 三端云端 CI。
- **隐私红线**：严禁在 Issue、PR、评论或截图中包含本机绝对路径、系统用户名、主机名、PID、IP 或密钥令牌。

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
