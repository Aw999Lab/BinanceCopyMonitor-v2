# Notes for Coding Agents

## 0. 北极星目标与主人翁原则（最高准则）

- **北极星目标**：让陌生交易员看 GitHub 30 秒就想下载，打开客户端 10 秒就觉得比官网顺手，绝不让维护者肉眼抓到低级瑕疵（空转、中英文混杂、截图过时、死分支堆积）。
- **对最终成品负责与全权自治**：写完代码不等于完成。维护者已授予全权主人翁自治权——除“绝不泄露隐私、绝不干扰用户日常客户端、绝不向公司飞书外发”三条红线外，所有产品体验、仓库门面、架构与流程改进均直接按主人翁视角自主决策并落地验证，不把琐碎决策推回给维护者。交付前必须自问：**「如果这是我自己的创业产品，现在端出去哪里最丢人？」** 发现尾巴当场清干净。
- **新陈代谢防冗余**：凡是能写成单测、Clippy 或脚本断言的教训，**硬化成代码后立刻从 `LESSONS.md` 活跃区删除/归档**；`LESSONS.md` 活跃区硬上限 **15 条**，超过 30 天未复现自动归档，绝不靠堆砌长文档稀释注意力。
- **项目宪法优先级金字塔（防 AI 好心办坏事）**：当多条规则冲突时，严格按以下优先级裁决，低优先级规则**绝不允许**推翻高优先级事实：
  1. **L0 实盘金融与数据真实性**：移动开仓均价、强平价、盈亏公式严格忠于币安实盘（禁止拿 `position-history.avgCost` 全周期历史累计均价覆盖当前移动持仓均价）。
  2. **L1 币安官方深/浅双主题 1:1 视觉原色还原**：深/浅主题均严格保留币安官方亮色品牌 Token（`#2EBD85` / `#F6465D` / `#F0B90B` / `#C99400` / `#FCD535`，由 `invariants.test.ts` 锁死），**严禁以通用 WCAG 4.5:1 对比度为由擅自压暗币安红/绿/黄品牌原色**。
  3. **L2 隐私、安全与宿主机流畅度红线**。
  4. **L3 通用工程/无障碍/美化最佳实践**：仅在不违背 L0–L2 的前提下生效。

`BinanceCopyMonitor-v2` is maintained in a closed-loop workflow where user feedback enters via **GitHub Issues**, agents reproduce, test, review, merge, and cut **GitHub Releases**, and users install updates directly from GitHub Releases.

## 1. Subsystem Design & Source Map

Before changing any subsystem, read [docs/subsystems/README.md](docs/subsystems/README.md) and inspect the linked Rust crates and React modules. Update that document whenever crate boundaries, IPC commands, or SQLite tables change.

## 2. Code & Release Standards

Write, review, merge, and release strictly against [docs/code-standards.md](docs/code-standards.md). Every fix or feature must pass all acceptance checks before merging or tagging. UI/layout changes under `src/**` must also run `node scripts/ui-parity/run.mjs --pages <affected>` against the official Binance layout (see check #8 in `docs/code-standards.md`). Before UI work, read the canvas in `taste/binance`: its `:root` values, header rules and the pieces of the kinds the work needs. Before cutting any Windows release affecting startup, setup, packaging, or runtimes, run `./scripts/smoke-launch.ps1 -Exe <release-exe> -Seconds 15` (pre-flight in `./scripts/release.ps1`) to confirm the standalone release executable stays running without panicking; cross-platform builds and checks are verified by `.github/workflows/ci.yml` and `.github/workflows/release.yml` across Windows, macOS, Linux, and Android.

## 3. Community PRs & Harm Gate

Before reviewing or running any external PR, read [docs/contributors.md](docs/contributors.md): what stops a review for possible harm, what is closed unreviewed, how reporters are credited, and who is blocked.

## 4. Mistake Ledger (`LESSONS.md`)

Before changing code, read [LESSONS.md](LESSONS.md): what recent merged work got wrong, why it happened, and the rule that catches it. Any lesson observed on **3 separate days (`Seen 3×`)** graduates into [docs/code-standards.md](docs/code-standards.md).

## 5. Product Decisions (Do Not Reverse Without Maintainer Approval)

1. **1:1 Binance Native Visual System**: Strictly use `#181A20` dark / `#FFFFFF` light palette, bright official Binance brand hues (`#2EBD85` / `#F6465D` / `#F0B90B` / `#C99400` / `#FCD535` — never darken them to chase generic WCAG 4.5:1), `BinanceNova` typography, and crisp `<svg>` icons. Never introduce rough emojis or re-add stripped bloat (Spot, Earn, C2C, NFT, login ads, or Square write/comment inputs).
2. **Native Client Only**: Deliver standalone native desktop & mobile packages (Windows `.exe` / NSIS Setup installer, macOS `.dmg` / `.zip`, Linux `.deb` / binary, and Android `.apk`) via Tauri 2. Never convert the app into a hosted web service.
3. **GitHub Issue → Release Loop（AI 原生双轨制）**:
   - **主干快车道（纯前端 `src/**` / 文档 / 样式 / 前端测试）**：通过本地 `./scripts/check.ps1`（含构建期不变量门禁）与独立对抗式审查后，直接 rebase 推送合入 `main`，由发版列车统一走三端云端 CI 打包发布，省去单单等待 PR CI 的空转；
   - **核心严谨车道（`src-tauri/**` / `.github/**` / 发版与安全脚本）**：必须走 PR + 三端云端 CI 全绿 Squash 合并，再由发版列车交付。
4. **Public Privacy Redline**: Never post absolute local paths, OS usernames, hostnames, PIDs, IPs, tokens or screenshots containing personal data to GitHub (issues, PRs, comments, release notes, commits); use `%LOCALAPPDATA%`-style placeholders.
5. **GitHub 全中文与防乱码规范（硬红线）**: 发往 GitHub 的所有 Issue 标题与正文、PR 标题与正文、评论、周报与 Release Notes **一律使用简洁自然的简体中文**（专有技术名词如 `WebView2`、`SQLite`、`BTCUSDT` 除外），禁止提交纯英文 Issue/PR 标题或混用英文模板小节；在 PowerShell 中调用 `gh issue/pr` 发送含反引号或中文的正文/评论时，**一律使用 UTF-8 临时文件 `--body-file` 或单引号**，严禁在双引号内直接拼反引号（避免 `` `v ``/`` `f ``/`` `b `` 被吞成控制字符乱码）。

## 6. Continuous Dogfooding & Autonomous Development Policy

1. **Issue Claim Lock (`in-progress`)**: Before creating `.worktrees/<task-slug>`, verify the target Issue does not already carry the `in-progress` label. Claim it first with `gh issue edit <N> --add-label in-progress --add-assignee @me` and post a comment noting your session ID and branch name. Never open a second worktree on an already-claimed Issue.
2. **Autonomous Fix & Trim Scope**: Agents may autonomously open Issues and ship fixes for bugs, data accuracy discrepancies, performance regressions, UI friction, small usability improvements discovered while dogfooding, and pruning unused/redundant features. Every autonomous Issue must include concrete dogfooding evidence (`dogfood-runs/<id>` Run ID, screenshot path, or crash log).
3. **Large Feature Proposals (`proposal` Lazy Consensus)**: New top-level tabs or milestone-sized features must be opened as an Issue with the `proposal` label. If the user does not close it or label it `wontfix` within 24 hours, the agent may proceed with implementation. Section 5 product decisions remain non-negotiable.
4. **Weekly Digest (Informational Only)**: Every Sunday, the autonomous maintainer loop files a weekly health digest Issue summarizing fixes shipped, open `proposal`s, and candidates for feature removal — purely to keep the user informed without blocking releases.
5. **AI User Experience Loop (`agent-found,ux`)**: The `BCM AI User Dogfood` loop continuously operates the isolated `BCM_PROFILE=dogfood` sandbox via `drive.mjs`, inspects screenshots directly, cross-checks live public data, and files at most 3 `agent-found,ux` Issues per session (tagging feature ideas with `proposal` instead of bypassing Section 6.3).
