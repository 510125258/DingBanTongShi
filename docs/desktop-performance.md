# 桌面端构建体积与启动优化

桌面端此前把所有代码打进一个约 2.7 MB 的 JS 文件。现在按视图和第三方依赖拆包，首屏只加载工作台和运行时核心，设计器、模板、任务、运行记录、插件管理和设置页在进入时按需加载。

## 拆分策略

`apps/desktop/vite.config.ts` 中的 `manualChunks`：

| 分块 | 内容 |
|---|---|
| `react` | React / React DOM / scheduler |
| `antd` | Ant Design、图标、rc-* 组件 |
| `xyflow` | 流程画布 `@xyflow/react` |
| `i18n` | i18next / react-i18next |
| `business-actions` | 业务动作目录（258 个动作定义） |
| `workflow-schema` | 工作流 schema、校验和迁移 |
| `recorder-core` | 录制事件与工作流构建 |
| `dayjs` / `vendor` | 其余第三方依赖 |
| `index` | 应用壳、运行时和首页 |
| 视图分块 | `DesignerPage`、`TasksView`、`TemplatesView`、`RecordView`、`RunsView`、`EnterpriseView`、`SettingsView` 等 |

视图使用 `React.lazy` + `Suspense`，切换时显示“加载视图…”。

## 当前产物（生产构建）

- `antd` 约 979 KB（gzip 313 KB）
- `index` 约 574 KB（gzip 174 KB）
- `react` 约 143 KB（gzip 46 KB）
- `vendor` 约 225 KB（gzip 73 KB）
- `business-actions` 约 170 KB（gzip 21 KB）
- `workflow-schema` 约 61 KB（gzip 15 KB）
- 各视图 2–123 KB，进入对应页面才加载

首屏减少的不只是单文件体积，设计器画布（xyflow）、插件管理和设置页都不再阻塞工作台。

## 验证

```powershell
pnpm --filter @dingbantongshi/desktop build
pnpm --filter @dingbantongshi/desktop typecheck
pnpm --filter @dingbantongshi/desktop test
```

构建输出会列出每个分块；`chunkSizeWarningLimit` 设为 1000，用于避免对共享的 antd vendor 分块重复告警，应用代码分块仍应保持在 500 KB 以下。

## 低配模拟基线

用 CDP 把 WebView CPU 降速 6 倍、逻辑核数限制为 2，模拟低配机器；在 Tauri 开发窗口实测（同一台 16 核机器）：

| 场景 | 耗时 |
|---|---|
| 冷启动到“新建任务”可点击 | 约 2.9–4.1 秒 |
| 进入「我的任务」 | 约 1.8–2.0 秒（首次加载懒加载分块） |
| 进入「运行历史」 | 约 0.6 秒 |
| 进入「模板管理」 | 约 0.4 秒 |
| 进入「通用设置」 | 约 0.6 秒 |
| 进入「诊断工具」 | 约 0.7 秒 |

复测命令（需要已启动 Tauri 开发窗口并开放 9222 调试端口）：

```powershell
cd workers/browser-worker
node bin/measure-ui-performance.mjs
```

可用 `DINGBANTONGSHI_CPU_THROTTLE` 和 `DINGBANTONGSHI_CPU_CORES` 调整模拟档位。以上是开发模式 + 模拟节流的基线，正式发布前仍需在真实低配机器上复测。

## 引擎吞吐基线

`packages/workflow-engine/benchmark.mjs` 用 fake BrowserPort 执行 1000/5000 步工作流，输出 p50/p95、每步耗时、吞吐和堆内存：

```powershell
cd packages/workflow-engine
node benchmark.mjs --steps=1000 --repeat=3
node --max-old-space-size=256 benchmark.mjs --steps=5000 --repeat=3 --max-ms-per-step=1 --max-heap-mb=200
```

本机基线：1000 步 p95 约 10 ms、约 14.6 万步/秒；5000 步在 256 MB 堆限制下 p95 约 27 ms、堆约 15 MB。设置 `DINGBANTONGSHI_PERF=1` 会运行引擎性能预算测试（p95 每步 < 5 ms、堆增长 < 200 MB）。

## 后续可做

- 把 antd 组件按使用页面进一步拆分（需要验证 rc-* 循环依赖）。
- 语言包按语言动态加载；当前中英文同时打进 `i18n` 分块。
- 对设置页内部的插件市场、企业设置等重面板继续懒加载。
- 在真实低配目标机上复测冷启动和长时运行内存，并把结果纳入发布检查。
