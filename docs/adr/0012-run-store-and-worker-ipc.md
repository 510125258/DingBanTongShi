# ADR-0012: 运行记录存储与长驻 Worker IPC

- 状态：Accepted
- 日期：2026-12-07
- 决策者：顶班同事
- 关联：M1；ADR-0010、ADR-0011

## 背景

M1 核心引擎完成后，还需要：

- 持久化运行结果和步骤；
- 把一次性 Worker 调用改为长驻进程通信；
- 在客户端提供一个最小可运行的流程入口；
- 记录单步编排开销。

## 决策

### 运行记录

- 使用 SQLite，但通过 **sql.js（WebAssembly）**，不使用原生 `better-sqlite3`。
- 原因：当前构建机没有 MSVC/Visual Studio，原生模块无法编译；sql.js 无需原生构建，CI 和本地可直接运行。
- `RunStore.open(path)` 异步加载 WASM，支持：
  - `recordRun(result)`
  - `listRuns(limit)`
  - `getRun(id)`
- 表：`runs`、`run_steps`。
- 每次写入后导出数据库文件到 `runs.db`。

### 长驻 Worker IPC

- `workers/browser-worker/bin/server.mjs` 启动一个长驻 BrowserWorker。
- 协议：stdin/stdout 行分隔 JSON。
- `workers/browser-worker/src/client.ts` 提供 `BrowserWorkerClient`，实现 `BrowserPort`，负责子进程生命周期、请求 ID、超时和错误。
- 测试 `test/e2e/ipc.test.ts` 通过长驻 Worker 执行完整流程。

### 客户端集成

- 示例流程：`workers/browser-worker/examples/demo-workflow.json`。
- Tauri 命令 `run_workflow_demo` 通过系统 Node 启动 `run-workflow.mjs`，写入 `%APPDATA%\com.dingbantongshi.desktop\runs.db`。
- 客户端「运行示例流程」按钮调用该命令。
- 这是 M1 的最小集成，不是完整任务管理 UI（M4）。

### 单步开销基准

- `packages/workflow-engine/benchmark.mjs` 使用 fake BrowserPort 执行 1000 步。
- 结果：约 7～8 ms 总计，约 0.007～0.008 ms/步（不含浏览器 I/O）。

## 后果

好处：

- 运行记录可查询，SQLite 文件标准格式。
- 无原生构建依赖，CI 稳定。
- 长驻 Worker 避免每次流程重启 Chromium。
- 客户端已有可演示的端到端流程。

代价与约束：

- sql.js 每次写入导出整个数据库，运行记录很大时需要迁移到原生 SQLite 或分页清理。
- IPC 目前没有取消传播、重连和 Worker 崩溃自动重启。
- 客户端示例仍使用系统 Node，正式版本必须打包 Node sidecar。
- 示例流程只用于开发验证，不是最终任务 UI。
- 单步基准不包含浏览器动作真实耗时。

## 备选方案

- better-sqlite3：性能更好，但需要 MSVC 或预编译二进制，当前机器不可用。
- JSON 文件存储：实现简单，但查询和并发能力差。
- 一次性 CLI：简单，但每次启动浏览器成本高。
- 全进程内 Worker：通信简单，但崩溃隔离差。
