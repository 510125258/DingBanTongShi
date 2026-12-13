# @dingbantongshi/workflow-engine

顶班同事 流程执行引擎（M1 核心 + M2 Worker 集成）。

## 状态

**M1 核心已完成：**

- JSON DSL 工作流执行
- 变量解析和 secretRef
- 简单条件表达式
- 边条件分支
- 浏览器节点动作
- 重试、超时、`onError` / `continueOnError`
- 业务语言错误信息
- 运行结果和步骤记录
- Playwright 集成测试

**M2 已完成：**

- `DesktopPort` / `DataPort`，以及 `desktop.*`、`data.*`、`file.*` 节点；OCR 仅作为元素视觉兜底，不提供用户节点
- Excel 读写/另存为、CSV 读取、文件操作；文档处理（Word/PDF/PPT）已从产品中废除
- Python Worker 长驻客户端（`@dingbantongshi/python-worker-client`）
- 浏览器表格 → Excel 混合 E2E；Calculator 桌面 E2E

**尚未实现：**

- `logic.forEach` 循环体（M2/M3）
- 浏览器/桌面的完整 OCR 兜底链（当前桌面文本点击已支持）
- 取消传播的完整 UI 交互
- 完整的任务管理 UI（M4）

运行记录由 `@dingbantongshi/run-store` 持久化；长驻 Worker IPC 由 `@dingbantongshi/browser-worker` 的 `BrowserWorkerClient` 提供。

## 使用

```ts
import { runWorkflow } from '@dingbantongshi/workflow-engine';

const result = await runWorkflow(workflow, {
  browser,
  desktop, // 可选：DesktopPort
  data, // 可选：DataPort
  secrets: { get: (name) => vault.get(name) },
});

if (result.status === 'failed') {
  console.error(result.error?.businessMessage);
}
```

`browser` 实现 `BrowserPort`：

```ts
interface BrowserPort {
  open(url: string): Promise<void>;
  click(target: string): Promise<void>;
  type(target: string, value: string): Promise<void>;
  select(target: string, value: string): Promise<void>;
  download(target: string, saveTo: string): Promise<string>;
  upload(target: string, files: string[]): Promise<void>;
  readTable(target: string): Promise<string[][]>;
  waitFor(target: string, timeoutMs?: number): Promise<void>;
  screenshot(path: string): Promise<void>;
}
```

## 支持的节点

| 节点 | 行为 |
|---|---|
| `browser.open` | 打开网页 |
| `browser.click` | 点击 |
| `browser.type` | 填写 |
| `browser.select` | 选择下拉项 |
| `browser.download` | 下载并保存 |
| `browser.upload` | 上传文件 |
| `browser.readTable` | 读取表格，可通过 `output` 写入变量 |
| `browser.wait` | 等待元素/文本（`networkIdle` 暂不支持） |
| `desktop.window` | `focus` / `wait` / `close` 窗口 |
| `desktop.click` | 点击 UIA 控件 |
| `desktop.type` | 向控件输入文本 |
| `data.excel.read` | 读取工作表为二维数组，可写入 `output` |
| `data.excel.write` | 写入二维数组或 `{{表格变量}}` |
| `data.excel.saveAs` | Excel 另存为 |
| `data.csv.read` | 读取 CSV，可写入 `output` |
| `data.csv.write` | 写入二维数组或 `{{表格变量}}` |
| `file.copy` | 复制文件 |
| `file.move` | 移动文件 |
| `file.rename` | 重命名文件 |
| `file.archive` | 按规则归档 |
| `logic.if` | 计算条件，写入 `__lastCondition` |
| `logic.wait` | 等待 `ms`；`until` 只求值一次 |

`desktop.*` 需要 `desktop` 端口，`data.*` / `file.*` 需要 `data` 端口；缺失时返回 `DESKTOP_NOT_AVAILABLE` / `DATA_NOT_AVAILABLE`。其他节点返回 `UNSUPPORTED_NODE`，由 UI 转成业务提示。

## 条件语法

支持：

- 比较：`==`、`!=`、`>`、`>=`、`<`、`<=`
- 文本：`contains`、`startsWith`、`endsWith`
- 逻辑：`&&`、`||`、`!`
- 括号
- 变量：`{{name}}`
- 字面量：字符串、数字、`true`、`false`

示例：

```text
{{amount}} > 100 && {{flag}} == true
{{status}} contains "成功"
({{amount}} < 50) || ({{flag}} == true)
```

`logic.if` 的结果写入内置变量 `__lastCondition`，边条件可以引用：

```json
{ "from": "n1", "to": "n2", "condition": "{{__lastCondition}} == true" }
```

## 错误与重试

- `retry`：重试次数，0～10。
- `timeoutMs`：单步超时。
- `onError`：`stop`、`continue`、`skip`、`retry`。
- `continueOnError: true` 等价于 `onError: continue`。
- 连续失败后默认停止。
- 错误会映射为业务语言，例如 `ELEMENT_NOT_FOUND` → “页面上找不到要操作的内容，请查看截图后重试。”

## 边和遍历

- 从 `startNodeId` 开始，未填写时使用第一个节点。
- 每个节点执行后，按顺序检查出边：
  - 无边：成功结束。
  - 第一条无条件的边：直接走。
  - 第一条条件为真的边：走该边。
  - 所有条件都为假：成功结束（视为分支未命中）。
- 最大 1000 步，防止死循环。

## 开发

```bash
pnpm --filter @dingbantongshi/workflow-engine test
pnpm --filter @dingbantongshi/workflow-engine typecheck
pnpm --filter @dingbantongshi/workflow-engine build
```

浏览器集成测试在 `workers/browser-worker/test/e2e/workflow.test.ts`；浏览器 + Excel 在 `mixed.test.ts`；桌面引擎集成在 `desktop.test.ts`（需 `DINGBANTONGSHI_UIA=1`）。
