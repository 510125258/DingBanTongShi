# ADR-0004: Playwright Worker、浏览器分发与 Sidecar

- 状态：Accepted
- 日期：2026-12-07
- 决策者：顶班同事
- 关联：M0 / WP0.4

## 背景

浏览器自动化是 v1 的核心执行能力。需要验证：

- Playwright 能否驱动 Chromium 完成点击、填写、下载、上传、表格读取；
- iframe、Shadow DOM、多标签页是否可用；
- Tauri 客户端能否启动 Node Worker 并通信；
- 浏览器分发对安装包体积的影响。

## 决策

- 浏览器 Worker 使用 **Node.js + Playwright**，作为独立进程运行。
- M0 先使用 Playwright 管理的 Chromium；同时验证系统 Chrome 和 Edge 通道。
- Worker 暴露 `BrowserWorker` 类，方法以业务动作命名。
- 定位语法：
  - CSS、`text=`、纯文本；
  - `>>` 链式 locator（Shadow DOM）；
  - `frame=... >> ...`（iframe）。
- 失败时可选截图，供执行引擎和 UI 做恢复提示。
- Tauri 通过 `run_browser_smoke` 命令启动 `bin/smoke.mjs`，使用系统 `node`，JSON stdout 作为结果。
- M0 采用一次性 smoke 进程验证 sidecar；正式版本改为长驻 Worker + 行分隔 JSON IPC。

## 测量结果（2026-12-07）

| 项目 | 结果 |
|---|---|
| Playwright | 1.65.2 |
| Playwright Chromium | 159.0.8154.6 |
| 系统 Chrome | 158.0.8127.108 |
| 系统 Edge | 143.0.3650.139 |
| Chromium headless shell | 286.7 MB |
| Chromium full | 452.4 MB |
| 当前浏览器目录合计 | 约 740 MB（含 headless shell + full） |
| 独立 smoke 冷启动 | 291 ms |
| Tauri sidecar smoke | 414 ms |
| Node RSS | 88～93 MB |
| E2E 测试 | 10 个通过 |

## 后果

好处：

- Playwright 覆盖浏览器主流程，测试可重复。
- Worker 独立进程，崩溃不拖垮客户端。
- 系统 Chrome/Edge 通道可用，为减小安装包提供选择。

代价与约束：

- 若随包分发 Chromium，安装包会显著增大；若使用系统浏览器，需要检测版本和兼容性。
- 系统 Node 只适合开发期；正式版本必须携带 Node sidecar 或等效运行时。
- iframe 和 Shadow DOM 需要明确的 target 语法，业务用户不应直接接触。
- 下载目录、上传文件、登录态都需要权限和安全边界。
- Worker 的长驻 IPC、并发、取消、超时和崩溃重启在 M1 实现。

## 待决策

- 浏览器分发：Playwright Chromium / 系统 Chrome/Edge / 首次运行时下载。
- Node 运行时：Tauri sidecar / 内嵌 Node / 独立安装包。
- 多任务并发：单 Worker 串行，还是每任务独立 context。
- 是否支持 Firefox/WebKit：v1 暂不支持。

## 备选方案

- Selenium：生态成熟，但启动和依赖更重。
- Puppeteer：Chromium 专用，功能覆盖不如 Playwright。
- 纯图像识别 + 鼠标键盘：覆盖广，但稳定性和数据提取不适合浏览器主流程。
- 在 Tauri WebView 内直接驱动：隔离性和下载/上传控制不足。
