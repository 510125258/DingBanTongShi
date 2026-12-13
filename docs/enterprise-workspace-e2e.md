# 企业工作区浏览器 E2E

更新：2026-12-07

## 1. 目的

验证客户端企业管理工作区与真实 Cloud API 的登录和数据读取链路：

- Owner 邮箱/密码登录。
- 企业概览、成员、设备、审计读取真实数据。
- access/refresh token 自动续期路径可被触发。
- 页面在 1440×1000 下正常渲染。

这是浏览器 E2E，不替代 Tauri 打包客户端和真机验收；Tauri 专属的日志/Rust 命令在浏览器中会报预期错误。

## 2. 准备

1. 构建 Cloud API：

   ```powershell
   pnpm --filter @dingbantongshi/cloud-api build
   ```

2. 启动 Cloud API（终端 1）：

   ```powershell
   node apps/cloud-api/dist/server.js
   ```

   默认 `http://127.0.0.1:8788`，使用开发 seed：`owner@yunfan.example / Yunfan!2026`。

3. 启动桌面前端（终端 2）：

   ```powershell
   pnpm --filter @dingbantongshi/desktop dev
   ```

   默认 `http://127.0.0.1:1420`。

4. 确认 Microsoft Edge 已安装；脚本使用 `msedge` 通道。

## 3. 执行

```powershell
$env:DINGBANTONGSHI_E2E_SCREENSHOT = 'dist/enterprise-workspace.png'
node scripts/enterprise-e2e.cjs
```

可通过环境变量覆盖地址：

```powershell
$env:DINGBANTONGSHI_WEB_URL = 'http://127.0.0.1:1420/'
```

通过输出：

```text
Enterprise workspace E2E passed: overview, members, devices, audit.
```

截图写入 `dist/enterprise-workspace.png`（构建产物，不提交仓库）。

## 4. 覆盖范围

- 登录页 → 真实 `/v1/auth/login`。
- 概览 `/v1/org/summary`。
- 成员 `/v1/org/members`。
- 设备 `/v1/org/devices`。
- 审计 `/v1/org/audit`（Owner 权限）。

未覆盖：

- 邀请成员和密码设置（需要新企业或清理 seed 数据）。
- 设备审批按钮（缺少 pending 设备）。
- 内容发布、客户端同步、运行摘要的完整跨端 E2E。
- Tauri 打包客户端内的同一流程。

后续可扩展脚本，用平台 Admin 创建临时企业并记录密码设置 token，覆盖邀请/审批/摘要链路。

## 5. 已知噪音

浏览器中没有 Tauri runtime，`src/logger.ts` 调用 `invoke` 会打印一条 `Failed to write log to Tauri`；这是预期现象，不代表企业工作区失败。脚本只断言业务 DOM，不把该日志当作失败。

## 6. 结果记录

| 日期 | 版本 | 结果 | 证据 |
|---|---|---|---|
| 2026-12-07 | 1.0.0-rc.1 | 通过：owner 登录、概览、成员、设备、审计 | `dist/enterprise-workspace.png` |
