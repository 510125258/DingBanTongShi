# @dingbantongshi/workflow-schema

顶班同事 Workflow DSL v0 的 JSON Schema、TypeScript 类型、节点目录和校验器。

## 当前能力

- `WORKFLOW_SCHEMA_VERSION = "0.1"`
- 46 个 v0 节点类型，覆盖浏览器、桌面、Excel/CSV/PDF、文件和逻辑
- 节点参数逐类型校验
- 变量类型和 `{{变量}}` 引用校验
- 简单条件表达式结构校验
- 图校验：节点 ID 唯一、边引用存在、重复边、起始节点
- 错误字段：`retry`、`timeoutMs`、`onError`、`continueOnError`
- 校验 CLI

完整格式、节点参数和版本规则见 [SCHEMA.md](SCHEMA.md)。

## 使用

```ts
import { validateWorkflow, parseWorkflowJson } from '@dingbantongshi/workflow-schema';

const result = validateWorkflow(workflow);
if (!result.valid) {
  console.error(result.issues);
}

const fromText = parseWorkflowJson(jsonText);
```

## 校验 CLI

```bash
pnpm --filter @dingbantongshi/workflow-schema validate examples/simple.json
```

或构建后直接运行：

```bash
pnpm --filter @dingbantongshi/workflow-schema build
node packages/workflow-schema/bin/validate.mjs packages/workflow-schema/examples/full.json
```

## 示例

- `examples/simple.json`：最小浏览器流程
- `examples/full.json`：覆盖全部 46 个节点类型

## 开发

```bash
pnpm --filter @dingbantongshi/workflow-schema test
pnpm --filter @dingbantongshi/workflow-schema typecheck
pnpm --filter @dingbantongshi/workflow-schema build
```

## 版本规则

- `schemaVersion` 使用 `MAJOR.MINOR`。
- 新增可选字段或节点类型提升 MINOR。
- 删除字段、改变语义或重命名节点提升 MAJOR，并提供迁移器。
- 节点类型命名固定为 `category.action`。







