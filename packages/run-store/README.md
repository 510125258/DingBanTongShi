# @dingbantongshi/run-store

顶班同事 本地运行记录存储，基于 SQLite（`sql.js` / WebAssembly）。

## 状态

M1：记录运行结果和步骤。

使用 `sql.js` 而不是原生 `better-sqlite3`，原因是当前构建机没有 MSVC/Visual Studio，原生模块无法编译；`sql.js` 无原生构建，CI 和本地都可直接使用。

## 使用

```ts
import { RunStore } from '@dingbantongshi/run-store';

const store = await RunStore.open('C:/Users/me/AppData/Local/顶班同事/runs.db');
const runId = store.recordRun(result);
const runs = store.listRuns(20);
const detail = store.getRun(runId);
store.close();
```

## 表结构

- `runs`：工作流 ID、状态、开始时间、耗时、错误、变量 JSON。
- `run_steps`：节点 ID、类型、标题、状态、尝试次数、耗时、错误、截图。

## 开发

```bash
pnpm --filter @dingbantongshi/run-store test
pnpm --filter @dingbantongshi/run-store typecheck
pnpm --filter @dingbantongshi/run-store build
```
