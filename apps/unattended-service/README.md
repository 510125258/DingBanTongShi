#顶班同事unattended service

Windows 服务，用于在关闭顶班同事客户端后继续消费云端工作队列并执行本地计划任务。

## 组成

- `dingbantongshi-unattended-service.exe`：服务控制进程，按需在**当前登录用户会话**中启动代理。
- `runtime/unattended-agent/agent.mjs`：队列与本地计划任务代理，使用运行时 Node 执行工作流。
- `runtime/unattended-agent/local-scheduler.js`：与客户端一致的日/周/月/间隔/Cron 下次运行时间计算。
- `%LOCALAPPDATA%\顶班同事\unattended\config.json`：队列、间隔、任务工作流库等非敏感配置。
- `%LOCALAPPDATA%\顶班同事\unattended\session.json`：设备令牌和刷新令牌。
- `%LOCALAPPDATA%\顶班同事\unattended\cancel.json`：客户端写入的当前任务停止请求（itemId/runId）。\n- `%LOCALAPPDATA%\顶班同事\unattended\control.json`：客户端写入的远程点击/按键请求，代理执行前删除。
- `runs.jsonl`、`status.json`、`agent.log`：服务运行记录和状态。
- `live.png`：任务执行期间最近的桌面实时帧，客户端在服务运行时可查看。
- `%ProgramData%\顶班同事\unattended\service.log`：服务控制进程日志。

## 工作方式

1. 服务以 LocalSystem 安装并自动启动，等待交互式用户登录。
2. 使用 `WTSQueryUserToken` + `CreateProcessAsUserW` 在用户会话中启动 Node 代理，因此 UIA/桌面自动化能访问用户桌面。
3. 代理注册本机机器人、心跳、领取队列项、执行工作流并回传结果。
4. 服务停止时通过 Job Object 终止代理及其浏览器/Worker 子进程。
5. 服务配置中的 `scheduledTasks` 由客户端同步；代理在没有客户端时检查到期任务并顺序执行，写回 `schedules.json` 防止重复运行；客户端重新打开后会合并该状态。
6. 日志自动轮转：`agent.log` 和 `service.log` 超过 2MB、`runs.jsonl` 超过 5MB 时转为 `.1`，只保留一份旧文件，避免无人值守长期运行占满磁盘。客户端查看日志时会合并当前文件和轮转文件的最新内容。
7. 任务执行期间每 2.5 秒截取一帧桌面写入 `live.png`；客户端轮询显示实时画面。服务配置 `showBrowser=true` 时浏览器可见，实时画面也能看到网页内容。客户端可在画面上点击、双击、右键或发送按键，代理每 800ms 读取 `control.json` 并通过桌面 Worker 执行。
8. 客户端「停止当前任务」写入 `cancel.json`；代理在任务执行期间每秒检查一次，itemId 或 runId 匹配时终止工作流进程树，运行记录和云端队列项都标记为 `cancelled`，不触发失败告警。

## 版本锁定与自动升级

云端可为每台机器人设置 `targetVersion` 和 `maxConcurrency`。代理注册后如果响应 `updateRequired=true`，会停止领取新队列项并进入 `needs-upgrade` 状态。

在 `%LOCALAPPDATA%\顶班同事\unattended\config.json` 中配置：

```json
{
  "autoUpdate": true,
  "updateCommand": "顶班同事-Setup.exe /S"
}
```

代理只会在首次检测到升级需求时执行一次 `updateCommand`，命令由本机管理员配置，云端不能下发任意命令。安装程序重启服务后，代理会以新版本重新注册。

## 构建与安装

```powershell
# 构建并同步到 Tauri runtime
powershell -ExecutionPolicy Bypass -File apps/unattended-service/build.ps1

# 管理员权限安装
apps/desktop/src-tauri/runtime/service/dingbantongshi-unattended-service.exe --install

# 卸载
apps/desktop/src-tauri/runtime/service/dingbantongshi-unattended-service.exe --uninstall

# 查看状态
apps/desktop/src-tauri/runtime/service/dingbantongshi-unattended-service.exe --status

# 不使用服务管理器，直接调试代理
apps/desktop/src-tauri/runtime/service/dingbantongshi-unattended-service.exe --console --runtime <runtime-dir>
```

客户端「企业管理 → 机器人 → Windows 服务无人值守」提供安装、同步配置、卸载和最近运行记录。

## 限制

- 需要至少一个已登录的交互式用户会话；无人登录时服务只等待，不会在 Session 0 中执行桌面自动化。
- 锁屏后浏览器无头任务仍可执行；桌面任务会被检测并暂缓：队列项退回 pending 且不消耗重试次数，本地计划任务保持到期状态，解锁后自动继续。
- 服务安装/卸载需要管理员授权；配置和会话文件由当前用户写入，无需管理员。
- 配置中的工作流库来自客户端已启用任务；队列项也可以携带内联 workflow。
