# BinanceCopyMonitor v2

基于 **Tauri 2 (Rust + React 19 + TypeScript)** 从零构建的全平台原生增强终端（**Windows `amd64/arm64` · macOS `arm64/amd64` · Linux `amd64/arm64` · Android `arm64 APK`**），统一采用币安官方设计规范（`#181A20` 深色 / `#FFFFFF` 浅色），集成 **U 本位合约行情看盘、带单员隐藏仓位穿透与操作时间线、短线精灵异动雷达、CoinGlass 衍生品清算磁吸带，以及多通道强提醒（置顶弹窗 / 语音播报 / 飞书 / PushPlus / 国内语音电话防轰炸）**。

---

## 支持平台与安装包下载

直接前往 **[GitHub Releases](https://github.com/Aw999Lab/BinanceCopyMonitor-v2/releases)** 下载对应系统产物（每次发版均附带 `SHA256SUMS` 哈希校验清单）：

| 操作系统 | 架构 | 发布产物 |
| --- | --- | --- |
| **Windows 10 / 11** | `amd64` (`x86_64`) / `arm64` | `*-windows-amd64-setup.exe`、`*-windows-amd64.exe`、`*-windows-arm64-setup.exe`、`*-windows-arm64.exe` |
| **macOS** | Apple Silicon `arm64` / Intel `amd64` | `*-darwin-arm64.dmg`、`*-darwin-arm64.zip`、`*-darwin-amd64.dmg`、`*-darwin-amd64.zip` |
| **Linux** | `amd64` (`x86_64`) / `arm64` (`aarch64`) | `*-linux-amd64.deb`、`*-linux-amd64`、`*-linux-arm64.deb`、`*-linux-arm64` |
| **Android 手机端** | `arm64` (`aarch64`) | `*-android-arm64.apk`（已签名，手机直接安装） |

---

## 核心特性

- **原皮轻量终端体验**：去除现货/理财/C2C/NFT 等冗余入口，桌面端支持系统托盘常驻与置顶无边框信号卡片，移动端自适应纵向布局。
- **跟单穿透与三口径杠杆**：支持公开仓位实时监控与隐藏仓位穿透（基于历史订单与历史仓位回放校准），精确区分账户实际杠杆、仓位逐笔杠杆与已验证页面标称杠杆，并聚合 `15s` 分片成交生成可视化操作时间线。
- **短线精灵与衍生品雷达**：内置 8 类异动检测引擎（大单主动买卖、强平瀑布、闪电拉砸、阶段极值、资金费率极端排行）与 8 档多空清算磁吸带估算，可选接入个人 CoinGlass OpenAPI Key。
- **防误报多级通知总线**：支持桌面置顶弹窗、系统语音、飞书 Webhook、PushPlus/WxPusher 及国内语音电话通道，内置 5 分钟冷却防轰炸锁与启动快照静默对齐。
- **双模网络自适应与多镜像容灾**：`DirectFirstAuto` 直连优先自动回退系统代理（支持环境变量与 Windows 注册表系统代理自动识别）及自定义 HTTP/SOCKS5 代理，内置多域名镜像自动测速切换。
- **本地加密存储**：配置与历史日志落盘本地 SQLite（WAL 模式），Webhook Token 与 API Key 全部经操作系统级加密（Windows DPAPI）存储，仓库与日志零明文密钥。

---

## 工程架构

项目采用 Cargo Workspace 多 Crate 分层架构与严格 TypeScript 前端解耦：

```text
BinanceCopyMonitor-v2/
├── src/                          # React 19 + TypeScript 严格模式前端（PC / 移动端自适应）
│   ├── components/               # 币安 1:1 导航栏、底部状态栏、网络与通知设置抽屉、SVG 图标库
│   └── features/                 # 跟单大厅与交易员详情穿透、短线精灵与衍生品雷达视图
├── src-tauri/
│   ├── Cargo.toml                # Rust Workspace 根配置
│   └── crates/
│       ├── bcm-core/             # 领域模型、隐藏仓位回放引擎、杠杆计算、15s 拆单聚合器
│       ├── bcm-anomaly/          # 短线精灵检测引擎、价格预警规则、清算磁吸带与资金费率模型
│       ├── bcm-binance/          # 多镜像 HTTP 连接池、跟单/衍生品 REST 客户端、WebSocket 实时流
│       ├── bcm-notify/           # 多通道通知派发器与防轰炸冷却锁
│       ├── bcm-storage/          # SQLite WAL 持久化与 Windows DPAPI 密钥加密存储
│       └── bcm-app/              # Tauri 2 宿主入口、后台轮询与实时监控协程、IPC 命令层
├── contracts/fixtures/           # 接口契约测试样本数据
├── scripts/check.ps1             # 本地/CI 五阶段全量质量门禁脚本
└── .github/workflows/            # GitHub Actions CI 检查与 Release 自动打包流水线
```

---

## 开发与打包指南

### 环境依赖

- **Node.js** `>= 20`（推荐 `22 LTS`）
- **Rust** `stable` 工具链（含 `cargo`、`clippy`）
- **Windows**：Microsoft Edge WebView2 Runtime（Windows 10/11 默认内置）与 Visual Studio C++ Build Tools

### 1. 安装依赖

```powershell
npm install
```

### 2. 开发模式启动（热更新）

```powershell
npm run tauri:dev
```

### 3. 运行全量质量门禁（与 GitHub Actions CI 完全一致）

```powershell
./scripts/check.ps1
```

包含以下 5 道检查（任一未通过即阻断合并）：
1. `npm run typecheck`（TypeScript 零错误）
2. `npm test`（Vitest 前端组件与交互测试）
3. `npm run build`（前端生产包构建验证）
4. `cargo test --workspace`（Rust 全量单元与集成测试）
5. `cargo clippy --workspace --all-targets -- -D warnings`（Rust 零告警静态检查）

### 4. 构建独立运行的正式版客户端与安装包

```powershell
npm run tauri:build
```

构建产物位于：
- **免安装单文件客户端**：`src-tauri/target/release/binance-copy-monitor.exe`
- **Windows 安装程序**：`src-tauri/target/release/bundle/nsis/` 与 `src-tauri/target/release/bundle/msi/`

---

## 免责声明

本项目为独立开发的开源行情与公开数据监控终端，与 Binance（币安）、币coin、CoinGlass 无任何官方隶属或背书关系。软件内展示的合约行情、公开带单持仓、清算估算与异动提醒仅供参考，不构成任何投资或交易建议。

## License

[MIT](./LICENSE)
