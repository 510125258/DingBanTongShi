#顶班同事录制能力

更新：2026-12-07

## 1. 当前可用范围

| 能力 | 状态 |
|---|---|
| 客户端「录制操作」入口 | 可用 |
| 网页点击、输入、下拉选择、页面跳转录制 | 可用 |
| 桌面软件点击、窗口、输入框文字、快捷键录制 | 可用（密码框跳过） |
| 录制结果 → 可编辑业务流程草稿 | 可用 |

之前的问题确实存在：录制核心代码和测试在仓库里，但客户端没有任何入口。现在网页和桌面录制都已经从界面打通到 Tauri、Worker 和编排器。

## 2. 用户流程

1. 左侧点击「录制操作」，选择「网页录制」或「桌面软件录制」。
2. 网页录制输入起始网址后点击开始；桌面录制直接点击「开始录制桌面操作」。
3. 等到界面显示「正在录制」再开始操作。此时 Hook / BrowserRecorder 已经就绪，之后的所有操作都会捕获。
4. 正常操作网页或 Windows 软件。
5. 回到顶班同事点击「停止录制并生成草稿」（桌面录制也可以按 Ctrl+Shift+F12）。
6. 检查识别出的步骤，点击「导入为流程草稿」。
7. 在编排器里补充 Excel/桌面输入步骤、调整参数、试跑并发布。

顶班同事自己的「开始录制」「停止录制」按钮、窗口内操作和停止点击不会进入流程，避免把录制器自身的 UI 录成步骤。

## 3. 录制内容

- 页面跳转 → 「打开网页」。
- 点击按钮/链接 → 「点击页面内容」，优先使用 `data-testid`、`id`、`name`、`aria-label`、可见文字。
- 输入框失焦 → 「填写网页内容」。
- 下拉框选择 → 「选择下拉项」。

桌面录制：

- 鼠标左键单击 → 「点击软件按钮」。
- 500ms、8px 内的连续两次左键点击 → 「双击软件按钮」`desktop.doubleClick`。
- 鼠标右键点击 → 「右键点击软件内容」`desktop.rightClick`。
- 鼠标滚轮纵向滚动 → 「滚动软件窗口」`desktop.scroll`，同一位置 0.6 秒内的滚动会合并。
- 按住左键移动超过 6px 后松开 → 「拖动软件内容」`desktop.drag`，保留实际 dx/dy。
- 输入框最终文字 → 「在软件里输入文字」。
- 快捷键组合 → 「按快捷键」，例如 `Ctrl+A`、`Ctrl+S`、`Alt+F4`、`Ctrl+Shift+S`。
- 独立按键 → 生成快捷键步骤：`Enter`、`Tab`、`Esc`、`Delete`、`F1`～`F12`。
- 密码框通过 UIA `IsPassword` 跳过。
- `Ctrl+C` / `Ctrl+V` / `Ctrl+X` 不记录，避免运行时依赖当时剪贴板；粘贴后的文字会由输入框值捕获为输入步骤。
- Win 键组合暂不支持执行，录制时也会跳过。

录制结束后会自动清理明显的冗余输入：

```text
输入 Hello → Ctrl+A → 输入 World
```

会整理为：

```text
Ctrl+A → 输入 World
```

因为后面的输入会完整覆盖前面的内容。若 Ctrl+A 后面不是输入（例如 Delete、Esc），则保留前面的输入步骤。

`recorder-core` 还会尝试识别日期、订单号、金额、文件路径等可变值，并在原始录制结果中生成参数提示。导入草稿时这些提示会还原成具体值，避免草稿引用未定义变量；用户可在步骤里再改成自己的值。

## 4. 技术链路

```text
网页：
客户端 RecordView
  → Tauri start_browser_recording
  → node workers/browser-worker/bin/record.mjs <url>
  → BrowserWorker + BrowserRecorder
  → 用户操作
  → Tauri stop_browser_recording 写入换行
  → record.mjs 输出 {events, workflow, hints}

桌面：
客户端 RecordView
  → Tauri start_desktop_recording
  → desktop-worker/bin/server.py --record
  → pywinauto Hook 捕获鼠标点击、右键和按下/抬起距离
  → 自定义 WH_MOUSE_LL 捕获滚轮 delta
  → 聚焦控件值变化生成 desktop.type（密码框跳过）
  → 键盘 Hook 捕获组合键生成 desktop.keys
  → Tauri stop_desktop_recording 写入换行（或 Ctrl+Shift+F12）
  → server.py --record 输出 {events, workflow}

两者：
  → draftFromRecordedWorkflow
  → 编排器草稿
```

Tauri 命令：

- `start_browser_recording(url)` / `stop_browser_recording()` / `cancel_browser_recording()`。
- `start_desktop_recording()` / `stop_desktop_recording()` / `cancel_desktop_recording()`。

调试构建网页录制使用仓库 `workers/browser-worker`，桌面录制使用 `.venv` Python；打包构建使用 `resources/runtime/workers/...`。桌面 Worker 的 `--record` 模式已编译进 `dingbantongshi-desktop-worker.exe`。

## 5. 验证

浏览器录制核心 E2E：

```powershell
pnpm --filter @dingbantongshi/browser-worker test -- recorder
```

录制 CLI 冒烟（会打开浏览器）：

```powershell
powershell -File scripts/record-smoke.ps1
```

桌面录制冒烟（会打开记事本并点击一次）：

```powershell
# 先手动打开 notepad.exe，再按 recording.md 的步骤运行
# 或使用 dist/click-notepad.py 作为测试驱动
```

实际 Tauri E2E 已验证：

- 网页：客户端「录制操作」→ 开始录制 → 打开 example.com → 停止 → 识别 1 个 `browser.open` 步骤 → 导入草稿 → 编排器显示「打开网页」。
- 桌面：客户端「桌面软件录制」→ 开始 → 在 Notepad 里点击文本区并输入 `Hello顶班同事` → 停止 → 识别 2 个步骤（`desktop.click` + `desktop.type`，窗口为 Notepad，标题随文档内容变化，目标「文本编辑器」）→ 导入草稿 → 编排器显示点击和输入步骤。
- 桌面快捷键：在 Notepad 里点击、输入 `Hello`、按 `Ctrl+A`、输入 `World` → 停止 → 自动清理掉被覆盖的 `Hello` 输入，识别 3 个步骤（点击、`Ctrl+A`、输入 World）→ 导入草稿 → 编排器显示「按快捷键」。
- 桌面双击：Notepad 文本区双击 → 识别为 `desktop.doubleClick`；客户端试跑「打开下载文件夹 → 双击视频 → 关闭 VLC → 关闭资源管理器」4 步全部成功，不再用 Enter 模拟双击。
- 鼠标手势：Notepad 内右键、向下滚动 3 格、按住拖动 100×50 像素，分别识别为 `desktop.rightClick`、`desktop.scroll(-3)`、`desktop.drag(dx=100, dy=50)`；通过 Worker CLI 执行三种节点均成功。
- 录制起点：桌面录制从点击开始到出现「正在录制」约 858ms，就绪后第一次点击和输入均被捕获；停止录制按钮的点击不再出现在流程里。网页录制就绪约 2.4s。
-顶班同事自身窗口内的点击、输入和快捷键会被忽略，不会生成 `desktop.click`/`desktop.type` 步骤。
- 打包后的 `dingbantongshi-desktop-worker.exe --record` 已验证能捕获输入、通过 stdin 停止并输出 JSON；`normalize_shortcut` 把 `Ctrl+S` 转成 pywinauto `^s`。
- 截图：`dist/record-result.png`、`dist/record-imported.png`、`dist/desktop-record-result.png`、`dist/desktop-record-imported.png`、`dist/desktop-typing-result.png`、`dist/desktop-shortcut-result.png`（构建产物）。

## 6. 已知限制

- 桌面输入按「一个输入框的最终值」记录，不记录逐键过程；快捷键组合会单独生成步骤。
- Win 键组合和 `Ctrl+C/V/X` 不会记录；需要时可在设计器手动添加「按快捷键」。
- 密码框通过 UIA `IsPassword` 自动跳过，不读取内容；银行 U 盾、验证码、生物识别仍需人工处理。
- 桌面点击依赖 UIA 元素信息；自绘界面、Canvas、部分游戏/远程桌面窗口可能只能得到粗略目标。
- 滚轮目前只记录纵向滚动，横向滚轮暂不记录；拖拽按起点控件中心 + 相对 dx/dy 回放，不覆盖跨窗口拖放和复杂 HTML5 拖放。
- 窗口标题会随文档内容变化（例如 Notepad 的未命名文档），录制得到的窗口名可能只在录制时有效；执行前建议改成稳定标题或补「切换窗口」步骤。
- 桌面录制需要 Windows 会话解锁；锁屏和 RDP 断开期间无法录制。
- 网页录制只覆盖点击、输入、下拉和导航；文件上传/下载、复杂 iframe、Canvas 内部操作需要手动补步骤或后续增强。
- 录制得到的是线性步骤，不包含条件分支；分支需在设计器补。
- 录制内容可能包含业务文字和账号，草稿只保存在本机；不要用真实密码录制，建议测试账号或事后改凭证。
- 页面元素定位依赖 Playwright 选择器；页面改版后可能需要调整目标文字或等待步骤。

## 7. 下一步

1. 更智能地合并重复输入、连续相同快捷键和可省略的窗口切换。
2. 录制时同步显示已捕获步骤，允许实时删除。
3. 录制参数面板：日期/订单号/文件路径直接变成任务变量，而不是导入时还原成固定值。
4. 文件上传/下载和 iframe 录制。
5. 录制后自动建议「等待页面出现」步骤，降低页面加载失败率。
