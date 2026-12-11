<div align="center">

<img src="./src-tauri/crates/bcm-app/icons/128x128@2x.png" width="96" alt="BCM Terminal">

# BCM Terminal

### 币安跟单穿透 · 衍生品清算雷达 · 确定性量化策略终端

**把 U 本位专业看盘、带单员隐藏仓位穿透、短线精灵异动雷达、清算磁吸估算与量化回测模拟盘，收进同一个轻量级原生客户端。**<br>
<sub>原名 `BinanceCopyMonitor v2` · 基于 Tauri 2（Rust + React 19）构建 · 全量本地 SQLite 落盘与系统级密钥加密</sub>

<br>

[![Latest Release](https://img.shields.io/github/v/release/Aw999Lab/bcm-terminal?label=%E6%9C%80%E6%96%B0%E7%89%88%E6%9C%AC&color=F0B90B&labelColor=181A20)](https://github.com/Aw999Lab/bcm-terminal/releases/latest)
[![CI Quality Gates](https://img.shields.io/github/actions/workflow/status/Aw999Lab/bcm-terminal/ci.yml?label=CI%20%E8%B4%A8%E9%87%8F%E9%97%A8%E7%A6%81&labelColor=181A20)](https://github.com/Aw999Lab/bcm-terminal/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/%E5%BC%80%E6%BA%90%E5%8D%8F%E8%AE%AE-MIT-181A20)](./LICENSE)<br>
![Windows](https://img.shields.io/badge/Windows-amd64%20%7C%20arm64-0078D4?logo=windows&logoColor=white)
![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%7C%20Intel-111111?logo=apple&logoColor=white)
![Linux](https://img.shields.io/badge/Linux-amd64%20%7C%20arm64-FCC624?logo=linux&logoColor=black)
![Android](https://img.shields.io/badge/Android-arm64%20APK-3DDC84?logo=android&logoColor=black)

<br>

**[立即下载安装包](https://github.com/Aw999Lab/bcm-terminal/releases/latest)** &nbsp;·&nbsp; **[核心亮点](#核心亮点)** &nbsp;·&nbsp; **[高清界面预览](#高清界面预览)** &nbsp;·&nbsp; **[全平台下载](#全平台下载)** &nbsp;·&nbsp; **[更新日志](./CHANGELOG.md)** &nbsp;·&nbsp; **[架构设计](#架构设计)** &nbsp;·&nbsp; **[中文问题反馈](https://github.com/Aw999Lab/bcm-terminal/issues/new/choose)**

<br>

<img src="./docs/screenshots/hero-futures-dark.png" width="100%" alt="BCM Terminal U本位合约主屏预览">

<sub>▲ U 本位合约终端（暗黑专业交易主题）：多周期实盘 K 线（支持按需叠加带单员开仓均价/强平线与 8 档多空清算磁吸带）与步长感知等比算仓器</sub>

</div>

---

## 核心亮点

| 模块 | 解决什么痛点 | 核心能力 |
| --- | --- | --- |
| **合约看盘 & 仓位对照** | 官方网页卡顿冗余、跟单仓位靠手算、实盘易跟偏 | 1:1 币安深/浅原皮、多周期实盘 K 线、同屏叠加带单员均价/强平线与 8 档清算磁吸带、一键等比算仓与个人只读 API 仓位对照 |
| **隐藏带单仓位穿透** | 带单员隐藏持仓看不清真实风险 | 基于公开历史成交与平仓锚点回放还原净持仓、展示**标称/静态名义/实时有效**三口径杠杆与 `15s` 拆单时间线 |
| **短线精灵 & 清算雷达** | 急拉急砸来不及盯盘、异动提醒轰炸 | 实时聚合 OI、大户多空比、本地估算 8 档清算磁吸带（可选接 CoinGlass Key 增强 1H 爆仓统计）与 10 类盘口异动流，支持多通道强提醒与 5 分钟冷却锁 |
| **量化策略 & 金狗雷达** | 有想法没工具回测模拟、链上土狗难筛真伪 | 内置 `bcm-strategy` 6 套确定性策略（ADX/ATR/突破/均值回归/熬鹰事件驱动/裸K结构）：历史回测、本地模拟盘与 Testnet 托管、可选 AI 二次过滤（默认关闭）+「链上 P 小将 · 枯坐抓金狗」多链纯模拟雷达 |
| **纯净广场 & 交易学院** | 刷广场被广告/发帖流干扰 | 剥离发帖与广告的只读广场（支持 `$BTC` 标签一键跳 K 线）+ 12 节离线量化风控与仓位实战课 |
| **免梯自适应 · 加密 · 在线更新** | 节点易断连、担心密钥泄露、手工更新繁琐 | `.com` / `.info` 多镜像并发测速与自动代理回退；本地 SQLite WAL 落盘，Windows DPAPI / ChaCha20-Poly1305 零明文加密；支持飞书/PushPlus/WxPusher/手机语音及安卓 0 元 `ntfy` 强提醒；Windows（NSIS 安装包）与 macOS（`.app`）支持端内签名自动更新（Linux、Android 移动端与 Windows 便携版提供只读版本提醒） |

---

## 高清界面预览

> 所有截图均支持点击放大查看原图细节。

### 1. 跟单交易大厅 & 隐藏仓位穿透

自动识别公开与隐藏持仓带单员，透视三口径真实杠杆、资产偏好与 `15s` 拆单操作时间线，一眼识破浮盈加仓与逆势扛单。

<p align="center">
  <img src="./docs/screenshots/copy-penetration.png" width="100%" alt="带单员详情与隐藏仓位穿透">
  <br><sub>▲ 带单员详情页：三口径真实杠杆、隐藏持仓穿透表与操作时间线</sub>
</p>

<details>
<summary>展开查看：跟单交易大厅总览</summary>
<br>
<p align="center">
  <img src="./docs/screenshots/copy-lobby.png" width="100%" alt="合约跟单交易大厅">
</p>
</details>

### 2. 数据与异动雷达（短线精灵 + 清算磁吸墙）

实时监控合约持仓量（OI）、资金费率、多空比、爆仓瀑布与目标价预警，异常盘口秒级捕获。

<p align="center">
  <img src="./docs/screenshots/anomaly-radar.png" width="100%" alt="衍生品筹码与短线精灵异动雷达">
  <br><sub>▲ 衍生品筹码墙与短线精灵实时异动流</sub>
</p>

### 3. 量化策略引擎（历史回测 · 模拟盘 · Testnet 托管 · 链上金狗雷达）

支持 6 套确定性策略预设（含自适应状态切换、趋势突破、均值回归、浮盈滚仓、熬鹰事件驱动与裸K结构）基于币安实盘 K 线横向回测（含双边吃单费与滑点），提供本地模拟盘与 `testnet.binancefuture.com` 自动托管、硬风控卫士底线、可选外部 OpenAI 兼容模型二次过滤（默认关闭，需自备 API Key）、**链上 P 小将 · 枯坐抓金狗**多链纯模拟雷达与一键全平。

<p align="center">
  <img src="./docs/screenshots/ai-strategy.png" width="100%" alt="AI 策略回测对比、模拟盘托管与链上金狗雷达">
  <br><sub>▲ AI 策略工作台：6 套策略历史回测对比、资金曲线预览、自动托管风控底线、模拟盘实时持仓与「链上 P 小将 · 枯坐抓金狗」页签</sub>
</p>

### 4. 纯净只读币安广场 & 离线交易学院

<details>
<summary>展开查看：币安广场只读终端 & 12 节离线实战学院截图</summary>
<br>
<p align="center">
  <img src="./docs/screenshots/square-readonly.png" width="100%" alt="币安广场 1:1 纯净只读终端">
  <br><sub>▲ 币安广场三栏只读：端内全文与评论查看、重点博主新帖监控</sub>
</p>
<br>
<p align="center">
  <img src="./docs/screenshots/trading-academy.png" width="100%" alt="12 节离线实战交易学院">
  <br><sub>▲ 12 节离线实战交易学院：仓位步长公式推演与随堂测验</sub>
</p>
</details>

### 5. Android 手机端原生竖屏适配（`.apk` 直装）

同一套 Rust 引擎与 React 自适应界面原生编译，手机端同样保留 K 线清算带叠图、隐藏跟单穿透与短线精灵异动流。

<div align="center">
<table>
<tr>
<td align="center" width="50%">
  <img src="./docs/screenshots/mobile-futures.png" width="320" alt="Android 手机端合约 K 线与清算磁吸带叠图">
  <br><sub>Android 竖屏：多周期合约 K 线与看板（支持按需叠图）</sub>
</td>
<td align="center" width="50%">
  <img src="./docs/screenshots/mobile-anomaly.png" width="320" alt="Android 手机端衍生品筹码与短线精灵">
  <br><sub>Android 竖屏：衍生品筹码与短线精灵</sub>
</td>
</tr>
</table>
</div>

---

## 全平台下载

前往 **[GitHub Releases](https://github.com/Aw999Lab/bcm-terminal/releases/latest)** 下载对应系统安装包（提供 Windows / macOS / Linux / Android 四端构建，并附带 `SHA256SUMS` 校验文件；版本更新摘要见 **[更新日志 (CHANGELOG.md)](./CHANGELOG.md)**）：

| 操作系统 | 架构 | 推荐产物 |
| --- | --- | --- |
| **Windows 10 / 11** | `amd64` / `arm64` | `*-windows-amd64-setup.exe` / `*-windows-arm64-setup.exe`（安装包）或 `*-windows-amd64.exe` / `*-windows-arm64.exe`（免安装便携版；两者均未做 Authenticode 签名，若 SmartScreen 提示已保护电脑可点「更多信息 → 仍要运行」） |
| **macOS** | Apple Silicon / Intel | `*-darwin-arm64.dmg` / `*-darwin-amd64.dmg`（或 `.zip` 免安装压缩包；未公证 ad-hoc 签名首次打开若提示已损坏，可执行 `xattr -cr "/Applications/BCM Terminal.app"`） |
| **Linux** | `amd64` / `arm64` | `*-linux-amd64.deb` / `*-linux-arm64.deb`（及独立二进制 `*-linux-amd64` / `*-linux-arm64`） |
| **Android** | `arm64` | `*-android-arm64.apk`（已签名可直装） |

> **命名与数据目录兼容说明**：应用窗口标题与桌面品牌统一为 **BCM Terminal**，Release 下载产物沿用 `BinanceCopyMonitor-v2-*` 前缀（兼容历史版本与自动更新链接）；产物中的 `*.sig`、`*.apk.idsig`、`latest.json` 与 `SHA256SUMS` 分别供客户端内置在线更新验签、Android 增量调试与完整性校验使用，普通手动安装无需下载。安装与运行时数据目录统一绑定包标识符 `com.bcm.terminal`（Windows 位于 `%APPDATA%\com.bcm.terminal` 与 `%LOCALAPPDATA%\com.bcm.terminal`，macOS 位于 `~/Library/Application Support/com.bcm.terminal`，Linux 位于 `~/.local/share/com.bcm.terminal`；Windows NSIS 安装器会自动迁移旧版 `Binance` 安装目录与快捷方式，不会破坏现有本地数据库或加密密钥）。

---

## 架构设计

采用 **Tauri 2 + Rust Cargo Workspace + React 19 严格 TypeScript** 分层架构，所有核心计算与网络容灾均在 Rust 层原生执行：

```mermaid
flowchart TB
    UI["React 19 + TypeScript 前端 (PC / Android 自适应)<br/>合约K线 · 仓位对照 · 跟单穿透 · 异动雷达 · AI 策略 · 金狗雷达 · 广场 · 学院"]
    IPC["Tauri 2 强类型 IPC 桥接层 (bcm-app)<br/>后台轮询 · 端内签名在线更新"]
    CORE["bcm-core<br/>隐藏仓位回放 · 三口径杠杆 · 15s拆单 · 等比算仓 · 个人只读 API 仓位对照"]
    ANOM["bcm-anomaly<br/>短线精灵 10 类异动 · 8档清算磁吸带 · 价格预警"]
    STRAT["bcm-strategy<br/>6套量化回测 · 模拟盘 · Testnet · 「链上 P 小将 · 枯坐抓金狗」"]
    NET["bcm-binance<br/>多镜像连接池 · 418退避 · WebSocket实时流"]
    NOTIFY["bcm-notify<br/>多通道通知（含 ntfy）· 5分钟冷却防轰炸锁"]
    DB["bcm-storage<br/>SQLite WAL · Win32 DPAPI / ChaCha20-Poly1305"]
    ANDROID["tauri-plugin-bcm-android<br/>Android 13+ 通知权限与前台保活服务"]

    UI <--> IPC
    IPC --> CORE & ANOM & STRAT & NET & NOTIFY & DB & ANDROID
```

- 详细子系统与数据表设计见 [docs/subsystems/README.md](./docs/subsystems/README.md)
- 工程质量门禁与自动化规范见 [AGENTS.md](./AGENTS.md) · [docs/code-standards.md](./docs/code-standards.md) · [LESSONS.md](./LESSONS.md)

---

## 本地开发与构建

```powershell
# 1. 安装前端依赖（需 Node.js >= 22.12 与 Rust stable）
npm install

# 2. 启动桌面开发热更新
npm run tauri:dev

# 3. 运行质量门禁（极速增量 / 全量：TypeScript + Vitest + Vite Build + Cargo Test + Clippy + 不变量；macOS/Linux 需先安装 PowerShell 7 `pwsh`）
pwsh -NoProfile -File ./scripts/check.ps1 -Fast
pwsh -NoProfile -File ./scripts/check.ps1

# 4. 打包当前平台正式版（Linux 需先安装 libwebkit2gtk-4.1-dev / libgtk-3-dev / libayatana-appindicator3-dev / librsvg2-dev / patchelf / build-essential / pkg-config / file）
# 本地默认读取 tauri.conf.json 中的基线版本号；CI 发版会通过 -c 注入 Git Tag 版本号：
# PowerShell: $cfg = @{ version = "<x.y.z>" } | ConvertTo-Json -Compress; npm run tauri:build -- -c $cfg
# macOS / Linux (bash / zsh): CFG_JSON=$(node -e 'console.log(JSON.stringify({version: process.argv[1]}))' "<x.y.z>"); npm run tauri:build -- -c "$CFG_JSON"
npm run tauri:build
```

---

## 参与贡献与反馈

欢迎使用 **[中文 Issue 表单](https://github.com/Aw999Lab/bcm-terminal/issues/new/choose)** 提交 Bug 报告或功能建议。为保持社区交流清晰一致，本仓库所有 Issue、PR 与 Release 说明统一使用**简体中文**。外部 PR 审查与安全规范详见 [docs/contributors.md](./docs/contributors.md)。

## 免责声明

本项目为独立开发的开源行情与公开数据监控终端，与 Binance（币安）、币coin、CoinGlass 无任何官方隶属或背书关系。软件内展示的合约行情、公开带单持仓、清算估算、策略回测与异动提醒仅供参考，不构成任何投资或交易建议。

## 开源协议

[MIT](./LICENSE)
