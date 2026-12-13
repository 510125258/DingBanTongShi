# 架构决策记录（ADR）

每个 ADR 记录一个影响架构、技术栈或交付方式的决定。

## 格式

```text
# ADR-000N: 标题

- 状态：Proposed / Accepted / Superseded / Deprecated
- 日期：YYYY-MM-DD
- 决策者：
- 关联：

## 背景

## 决策

## 后果

## 备选方案
```

## 索引

| 编号 | 标题 | 状态 |
|---|---|---|
| [0001](0001-monorepo-and-tooling.md) | Monorepo 与工程工具链 | Accepted |
| [0002](0002-desktop-shell-and-crash-reporting.md) | 桌面客户端空壳、日志与崩溃报告 | Accepted |
| [0003](0003-dsl-v0.md) | Workflow DSL v0 | Accepted |
| [0004](0004-playwright-worker-and-sidecar.md) | Playwright Worker、浏览器分发与 Sidecar | Accepted |
| [0005](0005-desktop-uia-worker.md) | Windows 桌面 Worker 与 UIA | Accepted |
| [0006](0006-excel-and-data-strategy.md) | Excel 与数据读写策略 | Accepted |
| [0007](0007-ocr-engine-and-packaging.md) | OCR 引擎与打包策略 | Accepted |
| [0008](0008-installer-signing-and-update.md) | 安装包、代码签名与自动更新 | Accepted |
| [0009](0009-hybrid-locator-strategy.md) | 统一混合定位策略 | Accepted |
| [0010](0010-worker-architecture.md) | Worker 进程架构与 Sidecar 打包 | Accepted |
| [0011](0011-workflow-execution-engine.md) | Workflow 执行引擎（M1） | Accepted |
| [0012](0012-run-store-and-worker-ipc.md) | 运行记录存储与长驻 Worker IPC | Accepted |
| [0013](0013-python-worker-engine-integration.md) | Python Worker 与 Workflow Engine 集成（M2） | Accepted |
| [0014](0014-designer-and-recorders.md) | 业务编排器与录制器（M3） | Accepted |
| [0015](0015-local-runtime-and-vault.md) | 本地运行闭环、调度与凭证保险库（M4） | Accepted |
| [0016](0016-cloud-api-and-platform-admin.md) | Cloud API、许可证与平台运营后台（M5） | Accepted |
| [0017](0017-website-static-generation.md) | 官网静态生成与发布链路（M6） | Accepted |
| [0018](0018-release-hardening.md) | 发布前加固与质量闸门（M7） | Accepted |
| [0019](0019-pilot-installer-runtime.md) | 试点安装包与内置 Runtime（M7） | Accepted |
