# 实测扒取 UI 规范档案（Binance PC/Mobile + CoinGlass + 币coin 功能映射）

> 由内置 Chromium 实机访问 `binance.com/zh-CN/futures/BTCUSDT`、`binance.com/zh-CN/copy-trading`、`lead-details/5108371059752839168`、`binance.com/zh-CN/square` 与 `coinglass.com/zh`（含 `1440×900` 桌面视口与 `390×844` 手机视口）实测提取。

## 1. 官方字体与全局色板变量 (`body.theme-root.dark`)
- **字体栈**：`BinanceNova, Arial, sans-serif`（字重 400 Regular / 500 Medium / 600 SemiBold / 700 Bold，来自 `bin.bnbstatic.com/static/fonts/bn/v2/BinanceNova-*.woff2`）
- **核心背景层级**：
  - `--color-SecondaryBg` / `--color-TradeBg`（模块间距底布）：`#0B0E11`
  - `--color-BasicBg`（主面板底色）：`#181A20`
  - `--color-CardBg` / `--color-BasicBg2`：`#202630`
  - `--color-Input` / `--color-TabBg`（输入框、胶囊激活态 `图表`/`全仓`/`20x`/`单`）：`#29313D`
  - `--color-Line` / `--color-Grid`（卡片与分割边框）：`#333B47`
  - `--color-InputLine` / `--color-TagBg`（虚线下划线、次级边框）：`#434C5A`
- **文字与语义色**：
  - `--color-PrimaryText`：`#EAECEF`
  - `--color-SecondaryText`：`#b7bdc6`（已自早期 `#929AA5` 在 `src/design-system/base-tokens.css` 对齐暗色可读性）
  - `--color-TertiaryText` / `--color-IconNormal`：`#707A8A`
  - `--color-BtnBg`（主按钮黄）：`#FCD535`（按钮文字 `#202630`）
  - `--color-PrimaryYellow`：`#F0B90B`
  - `--color-Buy` / `--color-TextBuy`：`#2EBD85`（深度绿底 `--color-DepthBuyBg: #102821`）
  - `--color-Sell` / `--color-TextSell`：`#F6465D`（深度红底 `--color-DepthSellBg: #35141D`）
  - `--color-EmphasizeText`（正资金费率高亮橙）：`#FF693D`

## 2. PC 桌面端实测几何尺寸
- **合约页 (`1440×900`)**：
  - 顶栏 `64px` + 顶部迷你行情条 `28px` + 合约行情头 `60px` + 底部固定连接状态栏 `24px`；
  - K线区左附 `38px` 宽画线工具栏图标，主图含 OHLCV 状态行 + MA(7/25/99) + 底部成交量副图 + 水印；
  - 中栏 `260px` 宽上下二分：上半 `订单簿`（3枚 `16×16` 盘口模式 SVG + `20px` 行高），下半官方原生即为 `最新成交 | 市场异动`（无缝承接短线精灵异动流）；
  - 右栏：`全仓(70×24)` / `10x(70×24)` / `双(36×24)`，`40px` 高 `#29313D` 输入框，5 节点菱形百分比滑轨。
- **跟单大厅与详情页 (`1200px` 居中容器)**：
  - 大厅：**4 列网格**，卡片 `rounded-[16px]`，`border: 1px solid #333B47`，头像 `44×44px` 金边环，`16px` 高 `#29313D` 微标签，右侧 `92×48px` 零轴分色折线（正 `#2EBD85` / 负 `#F6465D`）；
  - 详情页：左栏 `384px`（`项目表现` + `带单员总览`，指标名带 `#434C5A` 虚线下划线）+ 右栏 `792px`（双色面积曲线 + `资产偏好` 环形图），间距 `24px`；底部 `40px` 标签栏原位替换隐藏仓位盲区并新增 `操作时间线`。

## 3. 手机客户端 (`390×844`) 实测布局差异
- 合约页采用 **左操作算仓区 (`202px`) + 右双列订单簿 (`140px`，省去合计列)** 并排双栏结构，K 线收折于币种右侧按钮可展开；底部配 6-Tab 币安 App 原生导航栏（数据与异动 / 跟单交易 / 合约 / AI 策略 / 广场 / 学院）。
