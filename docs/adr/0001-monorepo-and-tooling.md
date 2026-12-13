# ADR-0001: Monorepo 与工程工具链

- 状态：Accepted
- 日期：2026-12-07
- 决策者：顶班同事
- 关联：M0 / WP0.1

## 背景

开源仓库包含 Windows 客户端、云 API、企业控制台、平台后台、官网、Workflow Schema、执行引擎、日志、插件/连接器运行时，以及浏览器/桌面/移动/数据 Worker。它们共享类型、DSL 和版本节奏，需要在 Windows 上稳定构建。

M0 需要先建立可重复的工程基线，避免后续各应用各自为政。

## 决策

采用 pnpm workspaces + Turborepo 的 Monorepo：

- 包管理：pnpm 10，单一 `pnpm-lock.yaml`。
- 任务编排：Turborepo 2，统一 `build`、`typecheck`、`test`。
- 语言：TypeScript 5，`strict`、`noUncheckedIndexedAccess`。
- 代码规范：ESLint 9 flat config、Prettier 3。
- 测试：Vitest 2；Python Worker 后续使用 pytest。
- CI：GitHub Actions，`windows-latest`，Node 22、Python 3.12。
- 密钥扫描：secretlint + 推荐规则集。
- 目录：`apps/*`、`packages/*`、`workers/*`。
- 首批包：`@dingbantongshi/workflow-schema`、`@dingbantongshi/execution-logger`。

## 后果

好处：

- 一套依赖、一套脚本、一套 CI。
- DSL、类型和日志可以在客户端、Worker 与扩展包之间复用。
- 版本和发布节奏可控。

代价：

- 仓库体积和安装时间会增加。
- 需要维护 workspace 边界，避免包之间隐式依赖。
- Windows CI 比 Linux 慢，缓存和并发需要关注。

约束：

- 每个包必须显式声明依赖。
- 公共包必须有 README、测试和构建脚本。
- 新增顶层目录前先更新本 ADR 或新增 ADR。

## 备选方案

- npm workspaces：可用，但 pnpm 的严格依赖和磁盘效率更适合多包。
- Nx：能力强，但对当前规模偏重。
- 多仓库：隔离好，但 DSL/类型/日志共享成本高，早期不采用。

## 已知技术债

- secretlint 暂用 9.x，以兼容本地 Node 20；secretlint 14 要求 Node >= 22。CI 已使用 Node 22，本地升级到 Node 22 后迁移并移除 `@secretlint/secretlint-rule-preset-recommend` 包。
- ESLint 已升级到 10.x；后续新增插件时需确认其 ESLint 10 兼容性。
