# ADR-0005: Windows 桌面 Worker 与 UIA

- 状态：Accepted
- 日期：2026-12-07
- 决策者：顶班同事
- 关联：M0 / WP0.5

## 背景

v1 需要自动化 Windows 桌面软件。M0 要验证：

- 能否读取窗口、控件、AutomationId、Name、ControlType；
- 能否向 Notepad 写入和读取文本；
- 能否通过 AutomationId 操作 Calculator；
- 能否枚举 Explorer 窗口和列表项；
- 能否从 Tauri 启动 Python sidecar；
- Python 打包体积和启动时间是否可接受。

## 决策

- 使用 **pywinauto 0.6.9**，UIA 后端。
- 选择 pywinauto 而不是 `uiautomation`：
  - 同时具备 UIA 和 Win32 后端，后续可以做控件兜底；
  - 窗口/控件查找、键盘输入、窗口操作更完整；
  - 已有较成熟的 PyInstaller 打包路径。
- Worker 是独立 Python 进程，暴露 `DesktopWorker`。
- target 语法为 `key=value;key=value`，支持 `auto_id`、`name`、`control_type`、`class_name`、`title`、`process`。
- 窗口重名时使用 `found_index=0` 消歧。
- 开发期 Tauri 通过 `.venv\Scripts\python.exe` 启动 `bin/smoke.py`。
- 桌面 smoke 在 Tauri 中用后台线程执行，避免 UIA 枚举卡住主线程。
- 正式版本使用 PyInstaller one-file sidecar，不依赖系统 Python。
- 策略：UIA 优先；图像/OCR、键盘鼠标兜底在 M2 实现。

## 测量结果（2026-12-07）

| 项目 | 结果 |
|---|---|
| Python | 3.10.3 |
| pywinauto | 0.6.9 |
| DPI | 96（100%） |
| UIA 集成测试 | 5 个通过 |
| 独立 smoke | 约 4.1 秒 |
| Tauri sidecar smoke | 约 4.3 秒 |
| PyInstaller one-file | 10.6 MB |
| 打包后冷启动 | 约 10.7 秒（含 Calculator 启动） |

Notepad 使用 `control_type=Document` 读取和写入文本；Calculator 使用 `auto_id=num1Button` 等 AutomationId。

## 后果

好处：

- 覆盖 Win32/UWP 常见控件，元素识别稳定。
- 控件名称、AutomationId、ControlType 可用于业务语言映射。
- Python sidecar 与浏览器 Worker 隔离，崩溃不拖垮客户端。

代价与约束：

- UWP/标签页窗口标题不稳定，需要 `found_index` 和控件类型。
- 本地化界面下按钮 Name 不可靠，优先 AutomationId。
- 锁屏、UAC 安全桌面、RDP 断开无法自动化。
- 自绘/Canvas/部分 Java/Electron 应用可能没有 UIA 信息。
- 125%/150% DPI 需要人工矩阵补测。
- PyInstaller one-file 冷启动约 10 秒，后续评估 onedir、延迟加载或常驻 Worker。
- 正式打包需要在 CI/构建机安装 PyInstaller，并签名 sidecar。

## 备选方案

- `uiautomation`：轻量、直接，但没有 Win32 后端，扩展性较弱。
- Win32 backend：老应用可用，但现代 UWP/Electron 覆盖不足。
- 纯图像识别：覆盖广，但稳定性、速度和数据读取不适合主路径。
- .NET UIAutomation：Windows 原生，但需要额外运行时和 C# 构建链。
