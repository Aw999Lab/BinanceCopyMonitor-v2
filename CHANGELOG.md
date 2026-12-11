# 更新日志（CHANGELOG）

本文档面向终端用户整理各版本的重点功能更新与体验修复；完整构建产物与 `SHA256SUMS` 校验清单请参阅 **[GitHub Releases](https://github.com/Aw999Lab/bcm-terminal/releases)**。

## 最近版本

### [v0.5.34](https://github.com/Aw999Lab/bcm-terminal/releases/tag/v0.5.34)（2026-12-11）
- 前置 `BCM_PROFILE` 沙盒与 `WEBVIEW2_USER_DATA_FOLDER` 隔离，加固后台引擎 panic 监督重启、SQLite 高频批写与互斥锁中毒自愈
- 统一 `bcm-core` / 前端外链白名单与广场时间戳/`f64` 非有限值边界防护，修复 Web Audio 提示音解锁与即时停震
- 修复移动端清算磁吸墙与顶部行情条横向溢出、非调试模式隐藏顶栏测试按钮，并同步完善构建缓存与发版流水线

### [v0.5.33](https://github.com/Aw999Lab/bcm-terminal/releases/tag/v0.5.33)（2026-12-11）
- 修复跨端系统代理识别与在线更新 `302` 重定向跳转问题
- 加固弱网下单容错、本地存储自愈与策略持仓对账精度

### [v0.5.32](https://github.com/Aw999Lab/bcm-terminal/releases/tag/v0.5.32)（2026-12-11）
- 优化跨代理通道限流隔离、在线更新可靠性与等比算仓步长精度
- 提升高 DPI 屏幕 K 线清晰度、策略熔断状态落盘与合约操作体验

### [v0.5.31](https://github.com/Aw999Lab/bcm-terminal/releases/tag/v0.5.31)（2026-12-11）
- 完善桌面端/移动端多屏布局与弹窗避让，优化只读广场交互闭环
- 强化个人只读 API 签名与持仓边界校验

### [v0.5.30](https://github.com/Aw999Lab/bcm-terminal/releases/tag/v0.5.30)（2026-12-11）
- 加固金融数值精度与 SQLite WAL 持久化，优化 K 线渲染性能
- 补齐高频键盘快捷键与深/浅双主题视觉一致性

### [v0.5.29](https://github.com/Aw999Lab/bcm-terminal/releases/tag/v0.5.29)（2026-12-10）
- 强化量化策略精度、链上金狗雷达安全过滤与自定义代理 Fail-Closed 隔离
- 新增 Android 后台监控保活引导与端内响应性能优化

### [v0.5.28](https://github.com/Aw999Lab/bcm-terminal/releases/tag/v0.5.28)（2026-12-10）
- 支持 K 线纵轴自由缩放与浅色主题细节对齐
- 修复带单详情缓存刷新与端内更新说明展示

### [v0.5.27](https://github.com/Aw999Lab/bcm-terminal/releases/tag/v0.5.27)（2026-12-10）
- 强化图床与置顶告警悬浮窗隔离，新增 Android `ntfy` 免费强提醒通道
- 对齐合约等比算仓步长精度与跨端界面细节

### [v0.5.26](https://github.com/Aw999Lab/bcm-terminal/releases/tag/v0.5.26)（2026-12-10）
- 统一自定义代理 Fail-Closed 校验，提升高 DPI K 线与手机端适配体验

### [v0.5.25](https://github.com/Aw999Lab/bcm-terminal/releases/tag/v0.5.25)（2026-12-10）
- 修复合约步长精度与策略多仓风控逻辑，优化异动雷达与学院使用体验

### [v0.5.24](https://github.com/Aw999Lab/bcm-terminal/releases/tag/v0.5.24)（2026-12-10）
- 升级策略回测 / Testnet / 金狗雷达精度与免梯热恢复能力
- 完善 Windows / macOS / Linux / Android 四端数据目录与打包发版链路
