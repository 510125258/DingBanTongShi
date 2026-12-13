# ADR-0010: Worker 进程架构与 Sidecar 打包

- 状态：Accepted
- 日期：2026-12-07
- 决策者：顶班同事
- 关联：M0 / WP0.9；ADR-0002、ADR-0004、ADR-0005

## 背景

v1 需要同时运行：

- Tauri + React 桌面壳；
- Node + Playwright 浏览器 Worker；
- Python + UIA 桌面 Worker；
- Python Excel/CSV/文件 Worker；
- Python OCR Worker。

如果把所有能力放进一个进程，任一依赖崩溃都会拖垮客户端；如果每个能力都做独立安装包，部署和升级又会失控。

## 决策

- Tauri 客户端作为壳和 UI，负责任务、日志、崩溃报告和 Worker 生命周期。
- 浏览器 Worker 使用 Node + Playwright，独立进程。
- 桌面、数据、OCR Worker 使用 Python，独立进程。
- M0 使用一次性 CLI/smoke 验证通信：
  - Tauri 通过 `std::process::Command` 启动 `node` 或 `.venv` Python；
  - JSON stdout 返回结果。
- 正式版本改为长驻 Worker + 行分隔 JSON IPC，并处理超时、取消、崩溃重启。
- 开发期允许使用系统 Node/Python；正式版本必须携带 Worker 运行时或使用 Tauri sidecar。
- 浏览器分发和 Python 打包策略在 M1/M2 定型：
  - Chromium 随包 / 系统 Chrome/Edge / 首次下载；
  - PyInstaller onedir / onefile / 常驻进程。

## 后果

好处：

- Worker 崩溃不会拖垮客户端。
- 浏览器、桌面、数据和 OCR 依赖互不干扰。
- 可以按 Worker 独立升级和诊断。
- 统一 JSON 结果和错误模型。

代价与约束：

- 安装包需要包含 Node/Python 运行时和依赖，体积增大。
- 需要设计 IPC、超时、取消、重启和版本兼容。
- 开发期系统运行时与正式运行时行为可能不同。
- OCR onefile 已验证性能明显退化，优先 onedir 或常驻 Worker。
- 需要签名和校验 Worker 包，防止被替换。

## 备选方案

- 单进程：部署简单，但依赖冲突和崩溃隔离差。
- Electron 主进程 + 子进程：生态成熟，但包体和内存更大。
- 全部 Python：桌面/OCR 方便，但 Playwright 和前端生态不如 Node。
- 全部 Node：浏览器方便，但 Windows UIA/Excel/OCR 生态较弱。
