<div align="center">

<img src="src-tauri/crates/bcm-app/icons/128x128@2x.png" width="96" alt="BinanceCopyMonitor v2">

# BinanceCopyMonitor v2

### 币安原皮增强终端：看盘 · 隐藏带单穿透 · 短线精灵 · 清算磁吸带 · 电话防轰炸

**把币安合约看盘、币coin 隐藏实盘穿透与短线精灵、CoinGlass 衍生品清算磁吸墙收进同一个轻量原生客户端。**<br>
去除现货/理财/C2C/NFT 与广告冗余，全量数据本地 SQLite 落盘与系统级密钥加密。

[![Latest Release](https://img.shields.io/github/v/release/Aw999Lab/BinanceCopyMonitor-v2?label=release&color=F0B90B&labelColor=181A20)](https://github.com/Aw999Lab/BinanceCopyMonitor-v2/releases/latest)
[![CI Quality Gates](https://github.com/Aw999Lab/BinanceCopyMonitor-v2/actions/workflows/ci.yml/badge.svg)](https://github.com/Aw999Lab/BinanceCopyMonitor-v2/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-181A20)](./LICENSE)<br>
![Windows](https://img.shields.io/badge/Windows-amd64%20%7C%20arm64-0078D4?logo=windows&logoColor=white)
![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20%7C%20Intel-000000?logo=apple&logoColor=white)
![Linux](https://img.shields.io/badge/Linux-amd64%20%7C%20arm64-FCC624?logo=linux&logoColor=black)
![Android](https://img.shields.io/badge/Android-arm64%20APK-3DDC84?logo=android&logoColor=black)

**[立即下载安装包](https://github.com/Aw999Lab/BinanceCopyMonitor-v2/releases/latest)** &nbsp;·&nbsp; **[界面预览](#界面预览)** &nbsp;·&nbsp; **[全平台下载矩阵](#支持平台与安装包下载)** &nbsp;·&nbsp; **[工程架构](#工程架构)** &nbsp;·&nbsp; **[问题反馈 (Issues)](https://github.com/Aw999Lab/BinanceCopyMonitor-v2/issues)**

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/hero-futures-dark.png">
  <img src="docs/screenshots/hero-futures-light.png" width="960" alt="U本位合约多周期 K 线看盘、带单员开仓均价/强平线与 CoinGlass 8 档清算磁吸带同屏叠加及等比跟单计算器">
</picture>

<sub>▲ U 本位合约终端（GitHub 深/浅色模式自动切换预览图）：多周期 K 线同屏叠加带单员开仓均价线、8 档多空清算磁吸带与步长感知等比跟单计算器</sub>

</div>

---

## 界面预览

### 1. 跟单大厅与隐藏仓位穿透（三口径真实杠杆 + `15s` 拆单时间线）

即使带单员开启“隐藏持仓”，客户端也会基于公开历史成交与平仓锚点自动回放还原当前净持仓与开仓均价，并同时展示**面板标称杠杆、静态本金名义杠杆、实时净值有效杠杆**三重口径，彻底识别浮盈加仓与逆势扛单。

<table>
<tr>
<td width="50%">
  <img src="docs/screenshots/copy-lobby.png" alt="合约跟单交易大厅">
  <p align="center"><sub>1:1 跟单大厅卡片、双区盈亏走势与常用交易员一键直达</sub></p>
</td>
<td width="50%">
  <img src="docs/screenshots/copy-penetration.png" alt="带单员详情与隐藏仓位穿透">
  <p align="center"><sub>交易员详情页：三口径真实杠杆、资产偏好与隐藏持仓穿透表</sub></p>
</td>
</tr>
</table>

### 2. 衍生品筹码与短线精灵异动雷达（联动国内语音电话强提醒）

实时聚合合约未平仓量（OI）、顶级大户多空比、主动吃单买卖比、8 档高倍多空强平磁吸墙与短线精灵实时异动流（急速拉砸、主力巨鲸大单、60 秒连环爆仓瀑布、整数关口突破、目标价闹钟），支持飞书、PushPlus/WxPusher 与国内语音电话直呼（内置 5 分钟防轰炸冷却锁）。

<p align="center">
  <img src="docs/screenshots/anomaly-radar.png" width="960" alt="衍生品筹码清算密集磁吸墙与短线精灵实时异动流">
</p>

### 3. 币安广场 1:1 纯净只读终端 & 12 节离线实战交易学院

严格剥离发帖框、评论输入框与营销弹窗，支持应用内直接阅读长文与置顶评论、监控重点博主发新帖桌面置顶提醒、点击 `$BTC` 等标的标签一键跳回合约 K 线；内置 12 节离线量化风控与杠杆辨析实战课程。

<table>
<tr>
<td width="50%">
  <img src="docs/screenshots/square-readonly.png" alt="币安广场 1:1 纯净只读终端">
  <p align="center"><sub>币安广场三栏只读：端内全文与评论查看、重点作者新帖监控</sub></p>
</td>
<td width="50%">
  <img src="docs/screenshots/trading-academy.png" alt="12 节离线实战交易学院">
  <p align="center"><sub>12 节离线实战交易学院：仓位步长公式推演与随堂自测</sub></p>
</td>
</tr>
</table>

### 4. Android 手机端 1:1 竖屏原生适配（`.apk` 直装）

同一套 Rust 核心引擎与 React 自适应界面原生编译为已签名的 Android `.apk`，手机端完整保留 K 线清算带叠图、隐藏跟单穿透与短线精灵异动流。

<div align="center">
<table>
<tr>
<td align="center" width="360">
  <img src="docs/screenshots/mobile-futures.png" width="320" alt="Android 手机端合约 K 线与清算磁吸带叠图">
  <br><sub>Android 竖屏：合约 K 线与带单/清算带叠图</sub>
</td>
<td align="center" width="360">
  <img src="docs/screenshots/mobile-anomaly.png" width="320" alt="Android 手机端衍生品筹码与短线精灵">
  <br><sub>Android 竖屏：衍生品筹码墙与短线精灵</sub>
</td>
</tr>
</table>
</div>

---

## 支持平台与安装包下载

直接前往 **[GitHub Releases](https://github.com/Aw999Lab/BinanceCopyMonitor-v2/releases/latest)** 下载对应系统产物（每次发版均经三端云端 CI 全绿验证并附带 `SHA256SUMS` 哈希校验清单）：

| 操作系统 | 架构 | 发布产物 |
| --- | --- | --- |
| **Windows 10 / 11** | `amd64` (`x86_64`) / `arm64` | `*-windows-amd64-setup.exe`、`*-windows-amd64.exe`、`*-windows-arm64-setup.exe`、`*-windows-arm64.exe` |
| **macOS** | Apple Silicon `arm64` / Intel `amd64` | `*-darwin-arm64.dmg`、`*-darwin-arm64.zip`、`*-darwin-amd64.dmg`、`*-darwin-amd64.zip` |
| **Linux** | `amd64` (`x86_64`) / `arm64` (`aarch64`) | `*-linux-amd64.deb`、`*-linux-amd64`、`*-linux-arm64.deb`、`*-linux-arm64` |
| **Android 手机端** | `arm64` (`aarch64`) | `*-android-arm64.apk`（已签名，手机直接安装） |

---

## 核心特性

- **原皮轻量终端体验**：统一币安深色 `#181A20` / 浅色 `#FFFFFF` 视觉规范，去除现货/理财/C2C/NFT 等冗余入口，桌面端支持系统托盘常驻与置顶无边框信号卡片，移动端自适应底部五栏导航。
- **跟单穿透与三口径杠杆**：支持公开仓位实时监控与隐藏仓位穿透（历史订单与历史仓位回放校准），精确区分面板标称杠杆、静态本金名义杠杆与实时净值有效杠杆，聚合 `15s` 分片成交生成可视化操作时间线；可选开启本地加密的个人只读 API 持仓偏差对照。
- **短线精灵与衍生品雷达**：内置 8 类盘口异动检测引擎与 8 档多空清算磁吸带估算，支持在合约 K 线上同屏一键开关叠加，可选接入个人 CoinGlass OpenAPI Key。
- **防误报多级通知总线**：支持桌面置顶弹窗、系统语音播报、飞书 Webhook、PushPlus/WxPusher 及国内语音电话通道，内置 5 分钟冷却防轰炸锁与启动快照静默对齐。
- **双模网络自适应与多镜像容灾**：`DirectFirstAuto` 直连优先自动回退系统代理（支持环境变量与 Windows 注册表系统代理自动识别）及自定义 HTTP/SOCKS5 代理，内置 `.com` / `.info` 多镜像自动测速切换。
- **跨平台本地密钥加密**：配置与历史日志落盘本地 SQLite（WAL 模式），Webhook Token 与 API Key 在 Windows 经原生 DPAPI 密封、在 macOS/Linux/Android 经 `ChaCha20-Poly1305`（`0600` 权限主密钥）加密存储，零明文落盘。

---

## 工程架构

项目采用 Cargo Workspace 多 Crate 分层架构、严格 TypeScript 前端与对标 `magpie` 的 Agent 自维护工程规范（[AGENTS.md](./AGENTS.md) · [LESSONS.md](./LESSONS.md) · [docs/code-standards.md](./docs/code-standards.md)）：

```text
BinanceCopyMonitor-v2/
├── src/                          # React 19 + TypeScript 严格模式前端（PC / Android 自适应）
│   ├── bridge/                   # Tauri 强类型 IPC 桥接与浏览器预览演示数据（demoFixtures）
│   ├── design-system/            # 币安 1:1 色彩变量、排版与纯矢量 SVG 图标库
│   └── features/                 # 合约 K 线叠图与算仓、跟单穿透、异动雷达、广场只读、交易学院、设置抽屉
├── src-tauri/
│   ├── Cargo.toml                # Rust Workspace 根配置
│   └── crates/
│       ├── bcm-core/             # 领域模型、隐藏仓位回放、三口径杠杆、15s 拆单聚合与等比算仓引擎
│       ├── bcm-anomaly/          # 短线精灵检测引擎、价格预警规则、清算磁吸带与资金费率模型
│       ├── bcm-binance/          # 多镜像 HTTP 连接池、合约/跟单/衍生品/广场客户端与 WebSocket 实时流
│       ├── bcm-notify/           # 多通道通知派发器与防轰炸冷却锁
│       ├── bcm-storage/          # SQLite WAL 持久化与跨平台密钥加密（Win32 DPAPI + ChaCha20-Poly1305）
│       └── bcm-app/              # Tauri 2 宿主入口、后台轮询与实时监控协程、IPC 命令层
├── docs/                         # 子系统参考、代码与发版六道门禁标准、社区安全闸门与高清界面截图
├── scripts/                      # check.ps1 五阶段全量门禁脚本与 release.ps1 物理发版校验脚本
└── .github/workflows/            # Windows/macOS/Linux 三端 CI 门禁与 7 架构 + APK 自动发版流水线
```

---

## 开发与打包指南

### 环境依赖

- **Node.js** `>= 20`（推荐 `22 LTS`）
- **Rust** `stable` 工具链（含 `cargo`、`clippy`）
- **桌面端系统依赖**：Windows 10/11（内置 WebView2 + VS C++ Build Tools）、macOS（Xcode CLT）或 Ubuntu/Debian（`libwebkit2gtk-4.1-dev`、`libayatana-appindicator3-dev`）

### 常用命令

```powershell
# 1. 安装依赖
npm install

# 2. 开发模式热更新启动
npm run tauri:dev

# 3. 运行全量五阶段质量门禁（TypeScript + Vitest + Vite Build + Cargo Test + Clippy）
./scripts/check.ps1

# 4. 构建当前平台正式版客户端与安装包
npm run tauri:build
```

---

## 免责声明

本项目为独立开发的开源行情与公开数据监控终端，与 Binance（币安）、币coin、CoinGlass 无任何官方隶属或背书关系。软件内展示的合约行情、公开带单持仓、清算估算与异动提醒仅供参考，不构成任何投资或交易建议。

## License

[MIT](./LICENSE)
