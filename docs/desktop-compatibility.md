# 桌面软件兼容记录

记录 Windows 桌面自动化的真实软件验证结果、定位策略和已知限制。新增兼容项时请更新本表，并附上可复现步骤。

## 定位优先级

1. UIA 控件：`auto_id`、`name`、`control_type`、`class_name` 多策略。
2. AI 控件修复：原策略失效时，从当前控件树选择最接近的控件。
3. 窗口内 OCR：只截取目标窗口，按窗口左上角偏移点击，避免全屏同文字误点。
4. 图像模板：稳定图标或固定区域。
5. 坐标点击：最后兜底。

目标窗口在执行鼠标、滚轮、拖拽和键盘输入前会恢复并聚焦；最小化窗口会先还原。

## 已验证软件

| 软件 | 渲染/框架 | 验证结果 | 建议 |
|---|---|---|---|
| Windows 11 Notepad | WinUI / UIA | 能枚举窗口、标签页、菜单和 `Document` 编辑区 | 优先使用 UIA；多标签页用标签名区分 |
| 自绘 Tk 表单 | Tk / Canvas | UIA 只暴露无名 `Button` 和 `Image`，没有 `Edit`；用 `desktop.keys` 输入文字、窗口内 OCR 点击“确认提交”成功，回写 `Alice\|100` | 无控件时用 OCR + 键盘，不依赖控件名 |
| QQNT | Chromium 自绘窗口 | UIA 仅暴露 `Pane` 层级；OCR 可识别登录窗口文字 | 以 OCR/图像为主，避免依赖 UIA 控件树 |

## 输入与进程

- `desktop.keys` 支持快捷键；当文本不是合法快捷键时，会通过 Unicode 剪贴板粘贴到当前焦点，适用于 Tk、Qt 和自绘界面。
- 中文和 Unicode 文本统一走剪贴板粘贴；桌面 Worker 使用 `SetClipboardText` 写入 Unicode，避免直接调用 `SetClipboardData` 导致堆损坏。
- `desktop.process` 的启动参数保留 Windows 反斜杠路径，不再按 POSIX shell 规则拆分。
- 窗口标题支持 `re:` / `regex:` 前缀，用于标题含时间、文件名或订单号的软件。

## 外部工具桥

文档转换、PDF 生成等能力不内置，统一交给 WPS、Office、LibreOffice 或客户自有命令行工具。`desktop.process` 的 `run` 动作会：

- 启动工具并等待退出，捕获 stdout/stderr（各保留最后 2 万字符）。
- 超时后强制结束进程，并按 `TIMEOUT` 失败。
- 默认在非零退出码时失败；可通过 `failOnExit: false` 只记录结果。
- 可选传入 `expectPath`，退出后校验输出文件是否存在并返回大小。
- 使用无控制台窗口方式启动，适合后台批处理。

示例（LibreOffice 无头转换）：

```text
action=run
target=C:\Program Files\LibreOffice\program\soffice.exe
args=--headless --convert-to pdf --outdir C:\DingBanTongShi\输出 "C:\DingBanTongShi\输入\订单.docx"
expectPath=C:\DingBanTongShi\输出\订单.pdf
```

## 已知限制

- GPU/Canvas 自绘界面通常没有可操作的 UIA 控件，需要 OCR 或图像模板。
- OCR 依赖屏幕可见内容；窗口被遮挡时会先聚焦，但远程桌面断开、锁屏或最小化到托盘时无法保证。
- 剪贴板粘贴要求目标应用允许 `Ctrl+V`；禁止粘贴的控件仍需 UIA 或逐字符输入。
- 定位顺序为 UIA → 名称回退 → Win32 子控件 → UIA LegacyIAccessible（MSAA 桥接，按 Name/Value/Description 匹配）→ Java Access Bridge（仅 Java 窗口）→ OCR/图像/坐标。老式 Delphi/VB6 控件通常能命中 Win32 或 LegacyIAccessible。
- Java 窗口在 UIA 找不到控件时，自动通过 `JABWrapper` 连接 Java Access Bridge，按 name/role 遍历 Swing 控件树，支持读取、聚焦、点击和输入；需要系统已执行 `jabswitch -enable`，并能在 `JAVA_HOME` 或常见 JDK 目录找到 `windowsaccessbridge-64.dll`。设置页「诊断工具」新增 Java 应用兼容面板，显示 JAB 启用状态、`jabswitch`、bridge DLL 和 `JAVA_HOME`，并支持一键执行 `jabswitch -enable`。本机 JDK 17 环境未能建立 JAB 桥接（`isJavaWindow` 返回 false），JAB 代码用模拟控件树验证，真实 Java 应用仍需在目标机联调。极端自绘界面仍以 OCR/坐标兜底。
