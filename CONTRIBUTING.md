# 贡献指南

## 分支

- `main`：受保护分支，始终保持可构建。
- `feat/<short-name>`：新功能
- `fix/<short-name>`：缺陷修复
- `chore/<short-name>`：工程、依赖、CI
- `docs/<short-name>`：文档
- `test/<short-name>`：测试和夹具

## 提交信息

使用 Conventional Commits：

```text
feat(desktop): add task list
fix(engine): handle timeout on browser click
chore(ci): cache pnpm store
docs(adr): add monorepo decision
test(schema): cover duplicate node ids
```

提交应聚焦一件事。不要在同一提交里混入格式化、重构和功能变更。

## Pull Request

PR 描述必须包含：

- 变更内容
- 对应的 v1 范围项或里程碑任务
- 测试方式和结果
- 风险、回滚方式
- 是否涉及安全、隐私、许可证

PR 检查清单：

- [ ] `pnpm format:check` 通过
- [ ] `pnpm lint` 通过
- [ ] `pnpm typecheck` 通过
- [ ] `pnpm test` 通过
- [ ] `pnpm build` 通过
- [ ] `pnpm secretlint` 通过
- [ ] 提交已使用 `git commit -s` 签名（DCO）
- [ ] 新增或修改的行为有测试
- [ ] 错误路径有业务语言提示
- [ ] 日志不包含密码、Cookie、业务敏感数据
- [ ] 文档已更新

## Definition of Done

- 代码通过 review。
- 有单元测试或集成测试。
- 错误路径有清晰提示。
- 日志脱敏。
- 有功能开关或灰度策略（如适用）。
- 有文档或使用说明。
- 通过性能基线检查。
- 通过可访问性基础检查。
- 不引入未评估的第三方依赖。

## 许可证与 DCO

开放核心采用 Apache-2.0，贡献通过 Developer Certificate of Origin（DCO）提交，不需要签署 CLA。

每个提交都要签名：

```bash
git commit -s -m "feat(engine): ..."
```

提交信息末尾会自动带有：

```text
Signed-off-by: Your Name <you@example.com>
```

通过提交 PR，即表示你同意 [DCO](DCO) 并确认贡献可以按 Apache-2.0 分发。不要提交来自不兼容许可证项目的代码；新增依赖前先确认许可证。

开源边界见 [README.md](README.md) 和 [NOTICE](NOTICE)。

## 范围

当前主干包含本地自动化、浏览器/桌面/Android Worker、云 API、企业控制台、平台后台和官网。新增能力应优先补平台闭环（执行可靠性、发布治理、可观测与灾备），而不是只增加节点数量。公开路线图见 [ROADMAP.md](ROADMAP.md)。

所有代码均按 Apache-2.0 发布。托管服务、支持和培训可以作为独立商业服务提供，但不得改变本仓库代码的许可证。

## 安全

- 不提交 `.env`、证书、私钥、真实客户数据。
- 测试使用脱敏数据和测试账号。
- 发现疑似密钥泄露时，停止提交并通知维护者。
- 依赖新增前检查许可证和已知漏洞。

## 本地检查

```bash
pnpm install
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm secretlint
```
