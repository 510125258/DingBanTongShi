# apps/desktop

DingBanTongShi Desktop：Windows 本地客户端，Tauri 2 + React 18 + Vite 6 + TypeScript。

## 状态

**M0 / WP0.2 已完成本地验证：**

- 客户端空壳、侧边栏和首页视图
- 版本信息读取
- Rust 与前端统一写入本地日志文件
- Rust panic 和前端未捕获异常生成崩溃报告
- 日志目录、崩溃目录打开
- 功能开关占位
- 日志敏感字段脱敏（复用 `@dingbantongshi/execution-logger`）
- Playwright sidecar smoke（开发期，使用系统 Node）

未完成（后续里程碑）：

- 单实例启动策略
- 业务工作区和企业管理真实功能
- 安装包、签名和自动更新（WP0.8）
- CSP 收紧（发布前）

## 本地命令

```bash
pnpm --filter @dingbantongshi/desktop dev          # 只启动 Vite
pnpm --filter @dingbantongshi/desktop tauri:dev    # 启动 Tauri 客户端
pnpm --filter @dingbantongshi/desktop build        # 前端构建
cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml
```

## 数据目录

| 内容 | 路径 |
|---|---|
| 日志 | `%LOCALAPPDATA%\com.dingbantongshi.desktop\logs\dingbantongshi.log` |
| 崩溃报告 | `%APPDATA%\com.dingbantongshi.desktop\crashes\crash-*.json` |
| WebView 数据 | `%LOCALAPPDATA%\com.dingbantongshi.desktop\EBWebView` |

日志文件最大 5 MB，保留一个轮转文件。崩溃报告为 JSON，包含类型、消息、堆栈/回溯、版本和时间戳。

## M0 自测

前端错误（PowerShell）：

```powershell
$env:VITE_M0_CRASH='1'
pnpm --filter @dingbantongshi/desktop tauri:dev
```

Rust panic（PowerShell）：

```powershell
$env:DINGBANTONGSHI_M0_PANIC='1'
pnpm --filter @dingbantongshi/desktop tauri:dev
```

两者都只在开发构建中生效，并会在崩溃目录生成 JSON 报告。

Playwright sidecar（先构建 Worker 并安装 Chromium）：

```powershell
pnpm --filter @dingbantongshi/browser-worker build
pnpm --filter @dingbantongshi/browser-worker exec playwright install chromium
$env:DINGBANTONGSHI_M0_BROWSER_SMOKE='1'
pnpm --filter @dingbantongshi/desktop tauri:dev
```

启动后日志会写入 `browser smoke ok: {...}`。首页「诊断」里也有「运行 Playwright 冒烟测试」按钮，调用同一个 Tauri 命令。

Desktop UIA sidecar（先安装 Python Worker 依赖）：

```powershell
.\.venv\Scripts\python -m pip install -r workers/desktop-worker/requirements.txt
$env:DINGBANTONGSHI_M0_DESKTOP_SMOKE='1'
pnpm --filter @dingbantongshi/desktop tauri:dev
```

日志会写入 `desktop smoke ok: {...}`。首页「诊断」里也有「运行桌面 UIA 冒烟测试」按钮。

## 安装包、签名与更新

构建 NSIS 按用户安装包：

```powershell
pnpm --filter @dingbantongshi/desktop exec tauri build --bundles nsis --ci
```

输出：

```text
apps/desktop/src-tauri/target/release/bundle/nsis/DingBanTongShi_1.0.0_x64-setup.exe
```

开发期自签名并验证：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/sign-dev.ps1 -Installer <安装包路径>
```

生成更新签名（测试密钥位于 `%USERPROFILE%\.tauri`，不要提交）：

```powershell
pnpm --filter @dingbantongshi/desktop exec tauri signer sign -f "$env:USERPROFILE\.tauri\dingbantongshi-m0.key" -p "dingbantongshi-m0" --app-version 0.0.1 <安装包路径>
```

生成本地更新 feed：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/update-feed.ps1 -Installer <安装包路径> -SignatureFile <安装包路径>.sig -Version 0.0.1
```

启动本地 feed：

```powershell
python -m http.server 8787 --bind 127.0.0.1 --directory "$env:TEMP\dingbantongshi-update-feed"
```

验证更新：

```powershell
$env:DINGBANTONGSHI_M0_UPDATE_CHECK='1'   # 只检查
$env:DINGBANTONGSHI_M0_UPDATE_DOWNLOAD='1' # 检查并下载
pnpm --filter @dingbantongshi/desktop tauri:dev
```

安装位置：`%LOCALAPPDATA%\DingBanTongShi`。卸载保留 `%LOCALAPPDATA%\com.dingbantongshi.desktop` 和 `%APPDATA%\com.dingbantongshi.desktop` 中的应用数据。

## M1 示例流程

首页「诊断」中的「运行示例流程」按钮会通过系统 Node 启动浏览器 Worker，执行 `workers/browser-worker/examples/demo-workflow.json`，并把结果写入：

```text
%APPDATA%\com.dingbantongshi.desktop\runs.db
```

开发期也可以用环境变量自动验证：

```powershell
$env:DINGBANTONGSHI_M1_RUN_DEMO='1'
pnpm --filter @dingbantongshi/desktop tauri:dev
```

日志会写入 `workflow demo ok: {...}`。该命令只在开发构建中生效，正式版本需要打包 Node sidecar。

## 工具链说明

- 本地当前安装的是 GNU Rust 工具链，没有 MSVC 链接器。Tauri 默认的 `cdylib` 在 GNU 下会报 `export ordinal too large`，因此桌面端 `crate-type` 使用 `["rlib"]`。
- CI 使用 Windows runner 的 MSVC 工具链；正式发布推荐 MSVC。
- `bundle.active` 暂为 `false`，安装包在 WP0.8 处理。
- `app.security.csp` 暂为 `null`，发布前必须收紧。

## 范围

功能范围见根目录 [README](../../README.md)；安全边界见 [威胁模型](../../docs/threat-model.md)；扩展规范见 [插件安全](../../docs/plugin-security.md) 和 [连接器契约](../../docs/connector-contract.md)。
