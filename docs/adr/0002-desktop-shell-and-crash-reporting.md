# ADR-0002: 桌面客户端空壳、日志与崩溃报告

- 状态：Accepted
- 日期：2026-12-07
- 决策者：顶班同事
- 关联：M0 / WP0.2

## 背景

v1 需要一个 Windows 桌面客户端，先验证：

- 客户端能启动并加载 React 界面
- Rust 和前端日志能统一写入本地文件
- Rust panic 和前端未捕获异常能生成可诊断的崩溃报告
- 版本、日志目录、崩溃目录能显示和打开

M0 不实现业务流程、安装包和自动更新。

## 决策

- 客户端：Tauri 2 + React 18 + Vite 6 + TypeScript。
- 日志：`tauri-plugin-log` 写入 `app_log_dir`，单文件上限 5 MB，保留一个轮转文件。
- 前端日志：通过自定义 `log_message` 命令转发到 Rust `log`，复用 `@dingbantongshi/execution-logger` 做级别过滤和敏感字段脱敏。
- 崩溃报告：
  - Rust panic hook 写入 `app_data_dir/crashes/crash-*.json`，包含消息、回溯、版本和时间戳。
  - 前端 `window.error` 和 `unhandledrejection` 通过 `write_crash_report` 命令写入同目录。
- 诊断命令：`get_app_info`、`open_directory`、`log_message`、`write_crash_report`、`simulate_panic`（仅开发构建生效）。
- 功能开关：客户端本地常量占位，后续接入远端配置。
- 工具链：本地 GNU Rust 使用 `crate-type = ["rlib"]`；CI 使用 MSVC 工具链。

## 后果

好处：

- 日志和崩溃报告路径固定，便于 M0 验收和后续支持。
- 前端日志不依赖插件权限，行为可控。
- 脱敏逻辑与执行引擎共用，避免两套规则。

代价与约束：

- `rlib` 不生成 `cdylib/staticlib`，后续移动端需要恢复对应 crate 类型。
- 单实例启动暂未实现，可能同时打开多个窗口。
- `bundle.active=false`、CSP 为 `null`，安装包和安全策略需在发布前补上。
- 崩溃报告是 JSON 文本，不是 minidump；后续如需完整 dump 再引入专门方案。

## 备选方案

- Electron：生态成熟，但包体和内存开销更大，与本地执行和 Tauri 方案不符。
- WPF/WinUI：Windows 原生体验好，但跨平台和前端复用成本高。
- 仅用 MSVC 工具链：正式发布推荐，但当前开发机没有 MSVC，先以 GNU + `rlib` 完成 M0 验证。
