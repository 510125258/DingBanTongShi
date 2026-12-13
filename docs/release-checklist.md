#顶班同事v1 发布清单

更新：2026-12-07

打包、部署和干净机器验证的完整步骤见 [packaging.zh-CN.md](packaging.zh-CN.md)、
[deployment.zh-CN.md](deployment.zh-CN.md) 和 [clean-vm-test.md](clean-vm-test.md)。

## 1. 代码冻结与质量

- [ ] 版本号、更新日志、官网版本信息一致。
- [ ] 所有 P0/P1 缺陷有结论。
- [ ] `pnpm format:check` 通过。
- [ ] `pnpm lint` 通过。
- [ ] `pnpm typecheck` 通过。
- [ ] `pnpm test` 通过。
- [ ] `pnpm build` 通过。
- [ ] 浏览器 E2E 通过。
- [ ] Python ruff/pytest 通过。
- [ ] Rust cargo test/check 通过。
- [ ] `pnpm audit --audit-level high` 无高危。
- [ ] `secretlint` 通过。

可一键执行大部分检查：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/release-check.ps1
```

## 2. 安装包

- [ ] `tauri build --bundles nsis --ci` 成功。
- [ ] 使用 OV/EV 证书签名，`signtool verify /pa` 通过。
- [ ] 安装包 SHA256 写入下载页和发布记录。
- [ ] 试点包 runtime 包含 Node/Data/Desktop/OCR，且不需要客户安装 Node/Python。
- [ ] 干净 Windows 10/11 虚拟机安装、启动、卸载通过（脚本与矩阵见 [clean-vm-test.md](clean-vm-test.md)；当前尚未在干净 VM 执行）。
- [ ] 从上一版本升级通过，自动更新可用。
- [ ] 升级失败可回滚。
- [ ] 安装包不含开发密钥、`.data`、测试证书私钥。
- [ ] Node/Python sidecar 和浏览器分发已打包并签名。

## 3. 客户端

- [ ] 首次启动、日志目录、崩溃目录正常。
- [ ] 激活码、设备审批、许可证状态正常。
- [ ] 两个模板在测试环境跑通。
- [ ] 失败恢复五个动作可用。
- [ ] 凭证保险库创建/更新/删除/测试通过。
- [ ] 云端摘要补报和离线队列通过。
- [ ] 锁屏/RDP 提示符合边界。

## 4. 云端

- [ ] PostgreSQL migration 已备份并执行。
- [ ] RLS 和租户隔离测试通过。
- [ ] 平台后台账号双因素开启（TOTP 已实现；生产需配置 `DINGBANTONGSHI_ADMIN_TOTP_SECRET` 并完成绑定/恢复码流程）。
- [ ] HTTPS、密钥托管、限流和 WAF 配置完成。
- [ ] 许可证签发/撤销/续期演练。
- [ ] 官方模板/动作包签名发布。
- [ ] 监控 `/health`、`/v1/admin/metrics`（含 `successRate7d`、`crashRate`）、错误日志和告警。
- [ ] 备份和恢复演练。

## 5. 官网与文档

- [ ] 正式域名、HTTPS、备案/CDN 完成。
- [ ] 29 个页面可访问，移动端正常。
- [ ] sitemap、robots、canonical、JSON-LD 校验。
- [ ] Google/Bing/百度站长验证并提交 sitemap。
- [ ] Lighthouse SEO ≥ 95、移动性能 ≥ 90。
- [ ] 下载页 SHA256、签名说明、系统要求正确。
- [ ] 隐私政策、服务条款、安全说明已审核。
- [ ] 安装、激活、模板、排障和安全文档可访问。
- [ ] 线索通知和下载事件可用。

## 6. 运营与支持

- [ ] 许可证签发/续期/撤销手册可执行。
- [ ] 支持邮箱、响应时间和升级路径确认。
- [ ] 部署负责人和值班安排确认。
- [ ] 试点问题记录和关闭。

## 7. 发布与回滚

- [ ] 发布窗口和负责人确认。
- [ ] 回滚方案演练通过。
- [ ] 更新 feed 和安装包已上传。
- [ ] 官网/文档已更新。
- [ ] 监控和告警已开启。
- [ ] 发布后 24 小时观察计划。

## 8. Go/No-Go

- [ ] 质量和支持准备达到标准。
- [ ] 无未解决 P0。
- [ ] P1 有负责人和截止日期。
- [ ] 评审记录归档。
