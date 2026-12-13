# ADR-0011: Workflow 执行引擎（M1）

- 状态：Accepted
- 日期：2026-12-07
- 决策者：顶班同事
- 关联：M1；ADR-0003、ADR-0009、ADR-0010

## 背景

M1 需要把 DSL v0 真正执行起来，并验证浏览器动作、变量、条件、错误和重试是否可组合。

## 决策

- 引擎位于 `packages/workflow-engine`，输入 DSL v0，输出 `RunResult`。
- 引擎通过 `BrowserPort` 与浏览器 Worker 解耦；测试使用 fake port。
- M1 只实现浏览器节点和 `logic.if` / `logic.wait`。
- 变量解析支持 `{{name}}`、嵌套参数和 `secretRef`；结果中的 secret 值替换为 `[REDACTED]`。
- 条件解析使用自研的小型递归下降解析器，不使用 `eval` 或 `Function`。
- 边遍历：按顺序取第一条无条件或条件为真的出边；全部为假时成功结束。
- `logic.if` 把结果写入 `__lastCondition`，供边条件引用。
- 错误模型统一为 `ExecutionErrorCode` + 业务消息。
- 重试、超时、`onError`、`continueOnError` 在引擎层执行。
- 运行结果包含步骤状态、尝试次数、耗时和错误。
- 桌面/数据/文件/OCR 节点在 M1 返回 `UNSUPPORTED_NODE`。
- SQLite 运行记录暂不进入引擎，由客户端运行历史在后续实现。

## 后果

好处：

- 引擎可独立测试，不依赖 Playwright。
- 业务层和 Worker 层解耦。
- 错误、变量和条件语义集中在一处。
- 浏览器集成测试可端到端验证。

代价与约束：

- `logic.if` 的 `__lastCondition` 是 v0 约定，后续应在 DSL 中显式建模分支。
- `logic.forEach` 循环体尚未建模。
- 条件解析器只支持简单表达式，不支持函数调用、算术和复杂类型。
- 引擎是内存执行，没有持久化和断点恢复。
- 长驻 Worker IPC、取消传播和 UI 集成尚未完成。

## 备选方案

- 使用现成工作流引擎（n8n、Temporal）：功能强，但与 DSL/本地执行模型不匹配。
- 用 `eval`/`Function` 解析条件：实现快，但安全和可控性差。
- 引擎直接依赖 Playwright：测试更直接，但无法复用 fake port，桌面/移动扩展也受限。
