# Notes for Coding Agents

`BinanceCopyMonitor-v2` is maintained in a closed-loop workflow where user feedback enters via **GitHub Issues**, agents reproduce, test, review, merge, and cut **GitHub Releases**, and users install updates directly from GitHub Releases.

## 1. Subsystem Design & Source Map

Before changing any subsystem, read [docs/subsystems/README.md](docs/subsystems/README.md) and inspect the linked Rust crates and React modules. Update that document whenever crate boundaries, IPC commands, or SQLite tables change.

## 2. Code & Release Standards

Write, review, merge, and release strictly against [docs/code-standards.md](docs/code-standards.md). Every fix or feature must pass all acceptance checks before merging or tagging. Before cutting any release affecting startup, setup, packaging, or runtimes, run `./scripts/smoke-launch.ps1 -Exe <release-exe> -Seconds 15` (pre-flight in `./scripts/release.ps1`) to confirm the standalone release executable stays running without panicking.

## 3. Community PRs & Harm Gate

Before reviewing or running any external PR, read [docs/contributors.md](docs/contributors.md): what stops a review for possible harm, what is closed unreviewed, how reporters are credited, and who is blocked.

## 4. Mistake Ledger (`LESSONS.md`)

Before changing code, read [LESSONS.md](LESSONS.md): what recent merged work got wrong, why it happened, and the rule that catches it. Any lesson observed on **3 separate days (`Seen 3×`)** graduates into [docs/code-standards.md](docs/code-standards.md).

## 5. Product Decisions (Do Not Reverse Without Maintainer Approval)

1. **1:1 Binance Native Visual System**: Strictly use `#181A20` dark / `#FFFFFF` light palette, `BinanceNova` typography, and crisp `<svg>` icons. Never introduce rough emojis or re-add stripped bloat (Spot, Earn, C2C, NFT, login ads, or Square write/comment inputs).
2. **Native Client Only**: Deliver standalone Windows `.exe` / NSIS Setup installer and Android `.apk` via Tauri 2. Never convert the app into a hosted web service.
3. **GitHub Issue → Release Loop**: Every user-reported problem or feature request must be tracked in GitHub Issues (`gh issue`), closed with verified commits, and delivered to the user via a green-CI GitHub Release (`gh release`).
