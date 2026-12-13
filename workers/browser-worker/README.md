# @dingbantongshi/browser-worker

浏览器 Worker，Node.js + Playwright，驱动 Chromium 内核浏览器。

## 状态

**M0 / WP0.4 已完成本地验证：**

- Chromium、系统 Chrome、系统 Edge 通道
- 导航、点击、填写、下拉、读取文本和表格
- iframe、开放 Shadow DOM
- 下载、上传
- 截图和失败截图
- 多标签页
- Tauri 启动 Node sidecar 并完成一次 Playwright 自动化
- 浏览器录制器：导航、点击、填写、下拉 → 可读步骤和 DSL（M3）
- OCR / 图像模板兜底定位（DOM 定位失败后使用）

## 安装

```bash
pnpm install
pnpm --filter @dingbantongshi/browser-worker exec playwright install chromium
```

## 命令

```bash
pnpm --filter @dingbantongshi/browser-worker build
pnpm --filter @dingbantongshi/browser-worker typecheck
pnpm --filter @dingbantongshi/browser-worker test        # 目标解析单元测试
pnpm --filter @dingbantongshi/browser-worker test:e2e    # 本地浏览器端到端测试
pnpm --filter @dingbantongshi/browser-worker smoke       # sidecar 冒烟测试
pnpm --filter @dingbantongshi/browser-worker run-workflow <workflow.json>
pnpm --filter @dingbantongshi/browser-worker record <url>
```

`record` 打开有头浏览器；正常操作后回到终端按 Enter，输出录制事件、参数提示和 DSL。

`run-workflow` 会校验 DSL、启动 Chromium、通过 Workflow Engine 执行并输出运行结果。流程包含 `data.*`、`file.*` 或 `desktop.*` 时，会按需启动 Python Worker。运行前需要先构建引擎和 Worker：

```bash
pnpm --filter @dingbantongshi/workflow-engine build
pnpm --filter @dingbantongshi/browser-worker build
```

`smoke` 输出一行 JSON，例如：

```json
{"ok":true,"text":"clicked","browserVersion":"159.0.8154.6","durationMs":291,"nodeRssMb":88}
```

## API

```ts
import { BrowserWorker } from '@dingbantongshi/browser-worker';

const worker = await BrowserWorker.launch({ headless: true });
await worker.open('https://example.com');
await worker.type('#name', '张三');
await worker.click('#submit');
const text = await worker.readText('#result');
await worker.close();
```

支持的方法：

- `launch`、`close`、`getPage`、`browserVersion`
- `open`、`click`、`type`、`select`、`readText`、`readValue`
- `readTable`、`waitFor`、`download`、`upload`
- `screenshot`、`openInNewTab`

## 定位语法

v0 的 `target` 支持：

| 语法 | 示例 | 说明 |
|---|---|---|
| CSS | `#submit`、`.primary`、`button[type=submit]` | 直接作为 Playwright locator |
| 文本 | `text=提交` | 按文本匹配 |
| 纯文本 | `提交` | 非选择器时按文本匹配 |
| Shadow DOM 链 | `my-card >> #shadow-button` | 逐层 locator |
| iframe | `frame=#frame >> #iframe-button` | frameLocator + 内部 locator |
| OCR 兜底 | `#submit \|\| ocr=提交` | DOM 失败后识别页面文字并点击 |
| 图像兜底 | `#submit \|\| image=data:image/png;base64,...` | DOM 失败后按模板截图定位 |
| 阈值 | `image@0.9=data:image/png;base64,...` | 图像匹配阈值，默认 0.85 |

` || ` 分隔的多个策略中，普通 DOM 策略优先执行；全部失败后按顺序尝试 OCR 和图像策略。带兜底策略时，DOM 定位超时缩短为 3 秒，避免长时间等待。

## Workflow Engine 集成

`test/e2e/workflow.test.ts` 使用真实 Chromium 执行一条 DSL 流程：

```text
browser.open → browser.type → browser.click → browser.download
```

该测试验证 Workflow Engine、BrowserPort 适配和下载文件内容。

- `test/e2e/mixed.test.ts`：浏览器读取表格 → `data.excel.write`，验证浏览器与 Data Worker 混合执行。
- `test/e2e/desktop.test.ts`：Calculator 桌面流程，默认跳过；设置 `DINGBANTONGSHI_UIA=1` 后运行。

## 浏览器录制

`src/recorder.ts` 通过 `addInitScript` 注入点击/输入/下拉监听，记录导航事件，再用 `@dingbantongshi/recorder-core` 转成业务步骤。

- target 现在按 `testid= → #id → name → aria-label → placeholder → 文本` 生成多策略，用 ` || ` 连接；回放时第一个失效会自动尝试下一个。iframe 前缀会加到每一条策略上，shadow DOM 仍使用单条 `host >> inner` 链。
- 连续输入同一个输入框会合并为一条 `browser.type`，避免每次 change 生成重复步骤。
- 文件上传：监听 `input[type=file]` 的 change，记录选择器和文件名并生成 `browser.upload`。浏览器不暴露上传文件的完整路径，录制结果会提示导入后把文件名改成完整路径或变量。
- 文件下载：监听 Playwright `download` 事件，把触发下载的点击替换成 `browser.download`，`saveTo` 默认 `~/Downloads/<建议文件名>`；回放直接保存到该路径。下载事件早于点击回调时会先挂起，点击到达后再合并。
- 监听绑定在 BrowserContext 上，每个文档按需安装一次监听；新标签页/弹窗中的第一次交互会先记录 `browser.switchTab`（使用 `origin + pathname`），再记录该页上的操作。录制结果可回放：点击 `target=_blank` 链接 → 切换标签 → 在新标签继续操作。
- 日期、订单号、URL、金额、文件路径会被识别为可变参数并提问。
- `test/e2e/recorder.test.ts` 在夹具页真实录制，并覆盖弹窗切换标签后的完整回放。

## 长驻 Worker IPC

- `bin/server.mjs`：长驻 Worker，stdin/stdout 行分隔 JSON。
- `src/client.ts`：`BrowserWorkerClient`，实现 `BrowserPort`，启动并管理子进程。
- `test/e2e/ipc.test.ts`：通过长驻 Worker 执行完整流程。

协议示例：

```json
{"id":1,"action":"open","params":{"url":"https://example.com"}}
{"id":1,"ok":true,"result":null}
```

## 示例流程与运行记录

- `examples/demo-workflow.json`：客户端示例流程（打开 data URL、填写、点击、读表格、写入 Excel）。
- `run-workflow --db <path>`：执行后写入 SQLite 运行记录（`@dingbantongshi/run-store`）。
- 桌面客户端「运行示例流程」按钮通过 Tauri 命令调用该流程，并写入 `%APPDATA%\com.dingbantongshi.desktop\runs.db`。

## 端到端测试夹具

- `tests/fixtures/web/index.html`
- `tests/fixtures/web/iframe.html`
- `tests/fixtures/web/new-tab.html`

测试服务器由 `test/fixture-server.ts` 启动，提供下载接口 `/download/report.csv`。

## Sidecar 集成

M0 使用 Tauri 的 `run_browser_smoke` 命令通过系统 `node` 启动 `bin/smoke.mjs`，验证 sidecar 通信。正式版本需要决定：

- 随安装包携带 Node sidecar；
- 或改用 Tauri sidecar 打包；
- 以及 Chromium 是随包分发还是使用系统 Chrome/Edge。

详细决策见 [ADR-0004](../../docs/adr/0004-playwright-worker-and-sidecar.md)。
