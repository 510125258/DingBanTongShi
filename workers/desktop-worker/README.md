# workers/desktop-worker

Windows 桌面 Worker，Python + pywinauto（UIA 后端）。

## 状态

**M0 / WP0.5 已完成本地验证：**

- 枚举桌面窗口
- 读取 Notepad 窗口和文档控件
- 向 Notepad 写入文本并读回
- 读取 Calculator 按钮（AutomationId）并点击
- 读取 Calculator 结果
- 枚举 Explorer 窗口和列表项
- 读取 AutomationId、Name、ControlType、ClassName
- per-monitor DPI 感知、显示器枚举；当前 96（100%）单显示器
- 中文输入（剪贴板 + Ctrl+V）
- 锁屏/RDP 断开检测（`OpenInputDesktop`）
- 全屏截图和坐标点击，供 OCR 兜底使用
- 图像模板匹配（OpenCV）和 OCR 文字兜底定位
- 桌面录制器：UIA 取点记录点击控件和窗口（M3）
- 普通用户权限下运行
- Tauri 启动 Python sidecar 并完成一次 UIA 冒烟测试
- PyInstaller one-file 打包验证
- stdin/stdout 行分隔 JSON 长驻服务（`bin/server.py`），接入 Workflow Engine
- 引擎 E2E：Calculator 点击 `1 + 2 =` 并读取结果
- 真实窗口节点矩阵：WPF 测试窗口上执行全部 30 个桌面节点，含 OCR 文字点击和系统文件对话框
- 真实业务软件矩阵：Notepad 输入/读回/另存为、Explorer 文件列表双击/右键/滚动与新建/重命名/删除、WPS Writer 自定义编辑区输入并保存、Microsoft Edge 链接跳转与地址栏导航、双窗口切换焦点
- 录制器真实软件回放：Notepad 输入、Explorer 双击打开文件、Edge 网页链接点击均可录制为 workflow 并回放；输入步骤记录增量文本，Explorer 行目标优先使用行名，回放时保留 Ctrl+A 选区
- 录制器自绘区域锚点：WPS 编辑区等无 UIA 名称的 `Group`/`Custom` 元素记录为图像锚点 + 窗口相对坐标 `image@0.92=... || @x,y`；回放依次尝试 UIA、OCR/图像锚点、窗口相对坐标，窗口移动/缩放后锚点仍可用
- 被应用窗口拥有的系统对话框（`#32770`，如打开/另存为）通过 Win32 句柄枚举识别，不再依赖 UIA 顶层枚举
- Windows 11 另存为对话框优先使用 `auto_id=1001` 文件名输入框，并先全选旧文件名再粘贴
- 屏幕拾取：`bin/server.py --pick [--window <标题>]` 启动一次性全局鼠标钩子，点击目标软件控件即可返回 UIA 目标、窗口与缩略图；指定 `--window` 时只接受该窗口内的点击，自绘控件回退为图像锚点 + 窗口相对坐标
- 启动应用：`launch_app` 打开文件或应用并等待新窗口出现，返回窗口标题，供后续节点通过 `{{windowTitle}}` 等变量引用

## 安装

在仓库根目录：

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r workers/desktop-worker/requirements.txt
```

打包额外安装：

```powershell
.\.venv\Scripts\python -m pip install -r workers/desktop-worker/requirements-build.txt
```

## 命令

```powershell
.\.venv\Scripts\python -m ruff check workers/desktop-worker tests/python
.\.venv\Scripts\python -m pytest                    # 单元测试（默认排除 uia）
.\.venv\Scripts\python -m pytest -m uia -v          # UIA 集成测试，需要桌面
.\.venv\Scripts\python workers/desktop-worker/bin/smoke.py
.\.venv\Scripts\python workers/desktop-worker/bin/server.py   # JSON 行协议服务
.\.venv\Scripts\python workers/desktop-worker/bin/record.py   # 桌面录制，Ctrl+Shift+F12 结束
```

打包：

```powershell
powershell -ExecutionPolicy Bypass -File workers/desktop-worker/build.ps1
```

输出：`workers/desktop-worker/dist/dingbantongshi-desktop-worker.exe`。

## API

```python
from desktop_worker import DesktopWorker

worker = DesktopWorker()
window = worker.find_window(title="无标题 - Notepad")
document = worker.find_control(window, "control_type=Document")
worker.type_text(window, "control_type=Document", "hello")
text = worker.read_text(window, "control_type=Document")
```

支持：

- `list_windows`、`find_window`、`find_control`
- `click`、`type_text`、`read_text`
- `window_action`：`focus`、`wait`、`close`
- `read_controls`
- `send_keys`（用于 Ctrl+N 等组合键）
- `screenshot`、`click_at`
- `screen_info`、`session_locked`

## 定位语法

`target` 使用 `key=value`，多个条件用 `;` 分隔：

| 示例 | 说明 |
|---|---|
| `auto_id=num1Button` | 按 AutomationId |
| `control_type=Button;name=保存` | 控件类型 + 名称 |
| `保存` | 仅按名称 |
| `control_type=Document` | Notepad 文本区 |

支持的键：`title`、`title_re`、`auto_id`、`name`、`control_type`、`class_name`、`framework_id`、`process`。

多个策略用 ` || ` 分隔，执行时按顺序尝试：

| 示例 | 说明 |
|---|---|
| `auto_id=saveButton \|\| ocr=保存` | UIA 失败后按屏幕 OCR 文字定位 |
| `auto_id=saveButton \|\| image=data:image/png;base64,...` | UIA 失败后按图像模板定位 |
| `image@0.9=data:image/png;base64,...` | 可指定模板匹配阈值，默认 0.85 |

OCR 和图像策略会截取主屏幕并在匹配位置执行坐标点击；适用于 Canvas、自绘控件和缺少可访问性信息的应用。图像策略内嵌 PNG data URL，可随工作流一起分发。

窗口重名时使用 `find_window(..., found_index=0)` 取第一个匹配。

动态标题（如 `报告.docx - Notepad` 保存后变成 `最终版.docx - Notepad`）在完整标题匹配失败时，会退回按最后一个 ` - ` / `–` / `—` 之后的应用名（如 `Notepad`）匹配；`wait_window` 同样支持。`tests/test_window_titles.py` 覆盖该规则。

## 实测数据（2026-12-10）

| 项目 | 结果 |
|---|---|
| Python | 3.10.3 |
| pywinauto | 0.6.9 |
| 当前 DPI | 96（100%） |
| DPI 感知 | per-monitor |
| 显示器 | 1（1920×1080） |
| 单元测试 | 84 个通过 |
| UIA 集成测试 | 44 个通过（全部桌面节点 + WPF 测试窗口 + 真实 Notepad/Explorer/WPS/Edge + 录制回放） |
| 独立 smoke | 约 4.1 秒，15～17 个窗口 |
| Tauri sidecar smoke | 约 4.3 秒 |
| PyInstaller one-file | 10.6 MB |
| 打包后冷启动 | 约 10.7 秒（含 Calculator 启动） |

## 已知限制

- Notepad 使用 UWP/标签页，窗口标题会随内容变化；测试用 `found_index` 和 `Document` 控件规避。
- Calculator 的按钮名称会被本地化，使用 AutomationId 更稳定。
- 锁屏、UAC 安全桌面、RDP 断开时无法自动化。
- Canvas/自绘控件、部分 Java/Electron 应用和 Citrix/VDI 可能缺少可访问性信息，可使用图像/OCR 兜底。
- OCR/图像兜底基于主屏幕截图；多显示器或目标在副屏时可能无法命中。
- 图像模板支持 0.67～1.5 倍缩放搜索，但目标尺寸变化过大或界面主题差异明显时仍需重新截取。
- 125%/150% DPI 需要人工切换显示缩放后补测；当前只验证 100%。
- 多显示器只验证了枚举和全屏截图，跨屏坐标矩阵待补。
- 锁屏/RDP 检测已实现，真实锁屏路径待人工验证。
- 操作需要目标窗口前台，会占用鼠标键盘；后台静默操作不支持。
- OCR 兜底在 Node 层（`OcrFallbackDesktopPort`），只覆盖文本点击。
- 正式版本不能依赖系统 Python；需要携带 PyInstaller sidecar 或等效运行时。

详细决策见 [ADR-0005](../../docs/adr/0005-desktop-uia-worker.md)。
