# 动作节点测试矩阵

258 个业务动作分两层验证：

1. **契约层（全部 258 个）**：`packages/business-actions/test/catalog.test.ts` 逐一检查节点定义存在、默认答案可构建参数、业务描述非空、select 默认值合法、问题 key 唯一、autocomplete 建议去重。
2. **执行层（按环境）**：用真实浏览器、Python 数据 Worker、Windows UIA 和 Android 设备运行代表性节点，记录在下面的矩阵里。

## 分端覆盖

| 类别 | 节点数 | 执行层覆盖 | 边界 |
|---|---|---|---|
| 浏览器 | 57 | `browser.test.ts` 覆盖打开/点击/填表/iframe/Shadow DOM/下载/上传/断言/标签页/弹窗/右键/拖拽/日期/Cookie/Storage；`nodeMatrix.test.ts` 覆盖 route/清除路由/请求头修改/刷新/waitLoad/waitUrl/waitGone/history/hover/scroll/pressKey/trace/权限/定位/等待下载/WebSocket 帧；`workflow.test.ts` 覆盖引擎端到端；`browser.clickImage` 复用视觉兜底，由引擎单测覆盖目标拼装与点击调用；`browser.clickAt` 已用 data URL 实测坐标点击回写 `[100,100]`，`browser.screenshot` 元素截图实测输出 400×300 图片；新增标签页枚举、控制台日志、网页剪贴板、页面尺寸、User-Agent 和 HTTP Basic 认证，已在本地 HTTP 服务实测认证通过、读取 `sample-error`、剪贴板写入读回、UA 与 390×844 视口生效、枚举 2 个标签页；新增页面性能指标、无障碍树快照和等待脚本条件，实测性能读取 5 个 DOM 节点、无障碍树返回 `button "Submit"`、延迟插入元素后等待条件返回 `true`；新增原生浏览器窗口桥接，通过 CDP 取浏览器进程 ID 后由桌面 Worker 执行聚焦/最小化/最大化/移动/缩放/关闭，实测窗口从 `10,10/1296×888` 移动缩放为 `120,140/900×620`；新增通用 CDP 命令节点，实测 `Runtime.evaluate` 返回页面标题 `DingBanTongShi CDP` | 客户端证书已用本地 CA 和双向 TLS 服务在 BrowserWorker 启动层验证；工作流里的 `browser.clientCert` 仍是启动级配置，不支持运行中切换 |
| 桌面 | 40 | 全部 40 个节点在真实 WPF 窗口上执行；新增电源管理（睡眠/休眠/关机/重启/取消关机），取消关机已实测；新增注册表读取/写入/删除/列出，实测 HKCU 写入 `Version=1.0.0`、读回、列出并删除成功；新增计划任务管理，实测创建、查询、列出、运行、删除 `DingBanTongShiSmokeTask` 全部成功；新增系统环境信息和 Windows 服务管理，实测读取 16 逻辑核/16.8GB 内存/4 个磁盘，并查询到 Spooler 为 Running；新增系统操作（锁定、静音、音量加减、关闭显示器、显示桌面、任务管理器），音量操作已在 Windows 实测成功；窗口信息新增目标/Worker 管理员权限标记，支持 `process:`/`handle:` 定位窗口，UIA 无匹配时回退 Win32 控件查找；新增屏幕信息、窗口信息和按坐标点击，进程节点支持列出进程，实测 1920×1080/96 DPI、Notepad 窗口矩形 `78,78/1440×753`、进程过滤和坐标点击：`test_uia_matrix.py` 覆盖点击/双击/右键/滚动/拖拽/输入/按键/断言/读文本/等待控件/等待消失/等待窗口/窗口动作/列出窗口/截图/剪贴板/打开文件/文件对话框/图像等待；`test_uia_nodes.py` 覆盖下拉/勾选/树/表格/控件枚举/悬停/空闲/多策略；`desktop.test.ts` 用 34 步工作流经引擎跑通同一窗口，含 OCR `clickText`、按图点击（复用图像锚点链路）、窗口移动/调整大小、进程启动后等待退出并读取退出码和系统文件对话框；`test_uia_apps.py` 在真实 Notepad、Explorer、WPS Writer、Microsoft Edge 上验证输入读回/另存为、文件列表双击与右键、滚动、新建文件夹/重命名/删除、WPS 自定义编辑区输入并保存、网页链接跳转与地址栏导航、双窗口切换焦点；`test_uia_recorder.py` 在 Notepad/Explorer/Edge 上录制真实操作并回放生成的 workflow；WPS 自绘编辑区无 UIA 控件时录制为图像锚点 `image@0.92=... || @x,y`，回放依次尝试 UIA → OCR/图像锚点 → 窗口相对坐标；WPS 测试移动窗口后锚点仍能命中 | 依赖交互式 Windows 桌面会话；Microsoft Office 组件在本机无法启动窗口、Paint 未安装、微信需要交互登录，均未覆盖；自绘区域内容大幅变化或滚动后坐标兜底失效，窗口移动/缩放后锚点仍可用；Win11 Notepad 会恢复上次标签页，测试使用独立文件名；OCR 依赖系统截图与识别模型 |
| 移动 | 53 | `mobile-worker/test` 单测覆盖 ADB 命令、节点解析、手势、设备锁、能力探测；`test/device/mobileMatrix.test.ts` 自动发现所有在线设备并逐台执行（也可用 `DINGBANTONGSHI_MOBILE_DEVICES` 限定），在 Xiaomi 真机（Android 14）和模拟器（Android 16）各跑 11 通过 + 1 跳过，覆盖全部 53 个节点的底层动作（按图点击复用选择器兜底）；新增日历事件读取，已在模拟器通过 provider 查询返回空数组：新增模拟定位，通过辅助应用前台服务同时写入 GPS/网络 mock provider，已在模拟器验证 `dumpsys location` 返回 `31.230400,121.473701 mock` 且清除后 provider 移除：新增解锁屏幕和读取联系人，已在模拟器实测点亮并关闭锁屏、联系人查询成功：新增电话/短信、网络信息、性能指标、发送通知和无线调试，已在模拟器实测网络信息、Settings 内存/帧数据、发送并用文字匹配点击通知、打开拨号盘：新增 WLAN/移动数据/飞行模式控制、亮度读取与设置、屏幕点亮/熄灭/解锁/锁定，已在模拟器实测 WLAN 关闭再开启、亮度从 102 调到 100、熄屏后点亮并解锁：新增应用列表/应用信息、Intent 启动页面、屏幕旋转和设备状态读取，已在模拟器实测列出 18 个可启动应用、读取 Settings 16 版信息、旋转到横屏后状态回写 `rotation=1`：新增通知点击、模拟器列出/启动/关闭和 WebView 调试端口转发，已在模拟器发布通知并点击命中 `DingBanTongShi @ 588,730`，枚举出 2 个 AVD 和 1 台在线设备：安装/卸载/清除、启动/停止、前台应用、选择器点击/长按/双击、坐标手势、滑动/拖动/滚动查找、输入/按键/等待文本、截图/录屏、文件推拉、通知开关与解析、剪贴板、打开 URL、Shell、双指缩放；新增控件断言、界面层级导出、权限查看/授予/撤销和系统设置页打开，已在模拟器实测断言通过、导出 72 个控件、读取 Settings 权限并依次打开设置与 WLAN 页面；执行前通过 `capabilities()` 做能力预检。桌面设计器的「多设备试跑」支持按设备/设备分组批量试跑并对比步骤结果 | 双指缩放需要 `/dev/input` 写权限（未 root 真机被拒绝，模拟器通过，预检会提前拦截并提示）；Unicode 输入需要 ADBKeyboard；启动器手势依赖启动器在 UIA 中暴露应用图标（Pixel 模拟器不暴露，真机通过）；真机安装 APK 需开启“USB 安装” |
| 图片识别 | 3 | `workflow-engine` 单测覆盖 `ocr.recognizeText`/`ocr.matchImage`/`ocr.readFields` 的参数、默认阈值、输出变量和缺少端口报错；Runner 冒烟用真实截图跑通 OCR（识别中文界面）、模板匹配（分数 1.0）和字段提取（销售方/发票号/日期/金额全部命中） | 依赖 OCR Worker 与桌面 Worker 的图像匹配；模板需与当前分辨率/缩放匹配；字段提取针对固定版式 |
| 数据 | 26 | `python-worker-client` Excel/CSV/XML/HTTP 测试；新增 create/saveAs/sort/format/template/deleteRows/CSV 追加/HTTP 矩阵；Redis 用本地 RESP 替身验证 PING/SET/GET/DEL；MongoDB 用 mockupdb wire-protocol 替身验证 insert/find/update/delete/count/aggregate；新增表格关联、查找回填、分组汇总、筛选、排序和合并，已在引擎和工作流实测 | 无外部服务依赖 |
| 文件 | 18 | 复制、移动、重命名、归档、删除、创建目录、列表、信息、文本读写、哈希、压缩/解压、路径解析已在 Python Worker 测试覆盖；新增递归搜索，支持文件名通配、内容包含和内容正则，实测从 `dist` 命中 2 个 JSON 文件；新增图片对比，输出差异像素比例并保存差异图，实测相同图片 `match=true`、不同尺寸 `match=false`；新增外部工具文档转换（LibreOffice/自定义工具、输出文件校验），引擎测试覆盖参数拼装和占位符替换 | `file.reveal` 依赖系统文件管理器；内容搜索只读取 UTF-8 文本，跳过符号链接；文档转换依赖本机安装 LibreOffice/WPS 或客户工具 |
| 逻辑 | 22 | `workflow-engine` 单测覆盖条件、循环、异常、子流程、暂停、变量、switch、forEach 等；新增断言条件、主动抛错、并行子流程、重试子流程、JSON 处理、数组处理、等待条件成立，以及文字节点的正则匹配/全部提取/正则替换，实测 JSON 取值、数组追加、正则提取、条件等待和文件内容搜索全部通过 | 并行分支共享同一进程，CPU 密集型分支不会真正提速 |
| 人工 | 5 | 引擎人工确认/输入/救援单测；救援节点生成请求文件并携带标题和截图，实测浏览器截图写入并在人工确认后继续；Tauri 截图命令返回 data URI | 真实弹窗交互依赖桌面会话 |
| 代码 | 4 | `scriptRunner.test.ts` 覆盖 JavaScript/Python/PowerShell 沙箱、超时、trusted 档 | AppContainer 首次运行需要初始化运行时副本 |
| AI | 2 | AI 路由、隐私脱敏、失败分析测试 | 真实模型服务需要配置 API Key |
| 集成 | 27 | 本地 HTTP/连接器契约与运行时测试；邮件发送用本地 SMTP 替身，FTP 用 pyftpdlib，SFTP 用独立进程 Paramiko 服务端，S3 用本地对象存储替身，Redis 用本地 RESP 替身，IMAP 收信用本地协议替身，附件下载用 fake IMAP 验证 PDF 附件保存；新增 SSH 命令执行（Paramiko 服务端实测退出码和 stdout）、数据库事务（SQLite 提交/回滚实测）、MQTT 消息（真实 aedes Broker 验证发布、跨客户端订阅和消费，并修复 QoS 0 发布后强制断开导致消息丢失的问题）、Webhook 监听（实测 202 响应和请求体/头/查询参数回写） | 短信/语音仍需真实服务或运营商网关；AMQP/RabbitMQ 和 Oracle 仍需真实服务实例验证 |

## 已修复的问题

- `browser.waitUrl` 原先把普通 URL 片段（如 `/orders` 或 `success`）当成完整 glob，导致等待超时。现在自动把非完整 URL 包装为 `**片段**`，与动作帮助中的用法一致。
- `desktop.waitWindow`、`desktop.fileDialog`、`find_window` 和 `desktop.listWindows` 原先只枚举 UIA 顶层元素，遗漏被应用窗口拥有的系统文件对话框（`#32770`），导致真实应用里等待或操作“打开/另存为”对话框失败。现在补充 Win32 句柄枚举并按句柄回包 UIA，文件对话框等待、列表、按标题查找和自动填路径均已实测通过。
- `mobile.input` 原先切换 ADBKeyboard 后固定等待 400ms 就广播文本，MIUI 等 ROM 上 IME 尚未挂载导致输入丢失；现在轮询 `default_input_method` 直到 ADBKeyboard 生效再发送。
- 剪贴板 helper 的 `focus` 标志不可靠：真机上读取已成功但 `focus=false` 时会被误判为“设备锁定”。现在仅在 helper 返回 `ok=false` 时失败，`focus=false` 只作为错误提示补充。
- 真机 `mobile.pinch` 写 `/dev/input` 被系统拒绝时，报错现在明确说明需要模拟器、root 或授予 adb shell 权限。
- 新增移动能力预检：`MobileWorker.capabilities()` 探测型号/Android 版本/root/ADBKeyboard/触摸注入权限/锁屏/剪贴板 helper，并在运行器执行移动工作流前输出可操作提示；`mobile.pinch` 无 `/dev/input` 写权限、Unicode 输入缺 ADBKeyboard、设备锁屏时直接给出明确错误并退出。MIUI 拒绝 APK 安装时提示开启“USB 安装”。
- 触摸设备解析原先只匹配以 `0035` 开头的行，真实 `getevent -p` 的 `ABS (0003): 0035` 行无法识别，一直回退到假定的 `/dev/input/event2`。现在 TS Worker 与桌面设置页的 Rust 探测都按真实格式解析，并在设置页“能力”列展示 ADBKeyboard、触摸注入、剪贴板 helper 与锁屏状态。
- 同时连接真机与模拟器时，未指定设备的移动工作流（如“启动应用”）会以“require exactly one attached device”失败。现在运行器在多台设备中优先选择唯一真机并输出 warning；多个真机或纯模拟器仍要求显式选择设备。`mobile.launch` 找不到启动入口时会提示应用是否已安装。
- 多设备试跑原先无法把同一流程锁定到指定设备（节点里的设备会覆盖运行级选择），也无法横向对比结果。现在批量试跑会向运行器传 `DINGBANTONGSHI_MOBILE_DEVICE_FORCE=1`，忽略节点里显式填写的设备；设计器弹窗按设备展示通过/失败、耗时、首个失败节点，并用步骤 × 设备矩阵对比每一步结果。移动节点矩阵测试也会自动发现全部在线设备，逐台执行并输出带序列号的测试名。
- 移动录制原先只记录触摸手势，输入框里打的字会变成一串键盘按键坐标。现在点击可编辑控件后轮询聚焦输入框，把整段文字合并为一条 `mobile.input`（继续输入时原地更新），并忽略软键盘按键和输入期间的滑动；录制面板实时显示已记录的步骤。Pixel 模拟器上已验证点击搜索框 + 输入 `hello123` 生成 `mobile.tap → mobile.input` 两步。
- 浏览器录制原先只保存一条选择器，DOM 改版后容易回放失败；弹窗/新标签页的交互完全丢失。现在每条 target 同时记录 `testid → #id → name → aria-label → placeholder → 文本` 多策略，回放自动逐个尝试；监听绑定到 BrowserContext，新标签页首次交互前自动插入 `browser.switchTab`。连续输入同一输入框合并为一条 `browser.type`。夹具页已验证「点击 target=_blank 链接 → 切换标签 → 新标签点击」的录制与完整回放。
- 桌面窗口标题带文档名时（如 `报告.docx - Notepad`），保存/改名后完整标题不再匹配。`find_window` 与 `wait_window` 现在在完整标题失败后按最后一个 ` - ` 之后的 app 名回退匹配，`tests/test_window_titles.py` 覆盖中英文破折号。
- 浏览器录制原先完全跳过文件上传，下载也只留下一个普通点击。现在 `input[type=file]` 的 change 会记录文件名并生成 `browser.upload`（浏览器不暴露完整路径，结果页提示导入后补路径）；Playwright `download` 事件会把触发点击替换为 `browser.download`，默认保存到 `~/Downloads/<文件名>`。夹具页已验证上传和下载的录制及完整回放。
- 桌面应用把 `connectors` 父目录传给 `DINGBANTONGSHI_CONNECTOR_DIRS`，运行器原先把父目录当成单个连接器目录读取，缺少 `connector.manifest.json` 时抛 ENOENT 导致试跑整体失败。现在自动展开父目录，只安装带清单的连接器，忽略空目录和普通文件。
- 纯桌面/移动工作流也会先启动一个 Chromium 窗口。运行器现在按需惰性启动浏览器：只有真正执行到浏览器节点时才启动 Playwright；浏览器配置文件的保存也只在浏览器已启动时进行，移动端 OCR/图像兜底改走 OCR/桌面 Worker。试跑不再弹出无关浏览器。
- 开发模式下桌面元素选择器“读取窗口”只查找打包的 `dingbantongshi-desktop-worker.exe`，未构建该文件时提示 `desktop worker not found`。现在 debug 模式回退到 `.venv` + `bin/server.py`（与录制器一致），已通过 Tauri invoke 实测返回 11 个窗口。
- `desktop.fileDialog` 在 Windows 11 的“另存为”对话框里，文件名输入框使用 `auto_id=1001`，原先会退化到第一个 Edit（详细信息窗格的属性框），导致路径写到错误控件、文件保存到默认目录。现在优先尝试 `auto_id=1148`、`auto_id=1001`、`文件名/File name`，并在粘贴前全选旧文件名；真实 Notepad 另存为已实测通过。
- 录制器原先把预填字段的完整最终值写入 `desktop.type`，回放会重复已有文本；现在只记录追加的增量，并把轮询拆分的多个输入片段拼接为一步。
- Explorer 详细信息视图里点击文件会把目标记成 `auto_id=System.DateModified`（列属性单元格）；现在上溯到 ListItem，并优先用行名而不是索引型 `auto_id=0` 作为目标。
- `desktop.type` 在目标控件已有键盘焦点时不再点击控件，避免回放时取消录制到的 Ctrl+A 选区。
- 自绘区域（WPS 编辑区只暴露无名称的 `Group`/`Custom` 元素）原先会记录成无法定位的 `control_type=Group`。现在录制为图像锚点 + 窗口相对坐标 `image@0.92=... || @x,y`，客户端依次尝试 UIA、OCR/图像锚点、窗口相对坐标；近白/纯色裁剪会被跳过，避免锚点误匹配。WPS 画布点击在移动窗口后仍能按图像锚点命中，已实测。

## 运行

```powershell
pnpm --filter @dingbantongshi/business-actions test
pnpm --filter @dingbantongshi/workflow-engine test
pnpm --filter @dingbantongshi/browser-worker test
cd workers/browser-worker; npx vitest run test/e2e/nodeMatrix.test.ts
pnpm --filter @dingbantongshi/python-worker-client test
.venv/Scripts/python.exe -m pytest workers/data-worker/tests -q
.venv/Scripts/python.exe -m pytest workers/desktop-worker/tests -q
.venv/Scripts/python.exe -m pytest workers/desktop-worker/tests -m uia -q
cd workers/browser-worker; $env:DINGBANTONGSHI_UIA='1'; npx vitest run test/e2e/desktop.test.ts
pnpm --filter @dingbantongshi/mobile-worker test
$env:DINGBANTONGSHI_ANDROID='1'; pnpm --filter @dingbantongshi/mobile-worker test:device
```

真机测试默认优先选择非模拟器设备；也可设置 `DINGBANTONGSHI_MOBILE_DEVICE=<serial>` 指定设备。

真实外部服务可选联调（未设置环境变量时自动跳过）：

```powershell
$env:DINGBANTONGSHI_RABBITMQ_URL='amqp://guest:guest@127.0.0.1:5672'; pnpm --filter @dingbantongshi/workflow-engine test
$env:DINGBANTONGSHI_ORACLE_DSN='oracle://user:pass@host:1521/service'; .venv/Scripts/python.exe -m pytest workers/data-worker/tests/test_external_oracle.py -q
```

MQTT 使用 aedes 在测试进程内启动真实 MQTT Broker，验证发布、跨客户端订阅和消费；不再依赖外部 Broker。

低配性能检查：

```powershell
pnpm --filter @dingbantongshi/workflow-engine build
cd packages/workflow-engine; node benchmark.mjs --steps=1000 --repeat=3
$env:DINGBANTONGSHI_PERF='1'; pnpm --filter @dingbantongshi/workflow-engine test
cd workers/browser-worker; node bin/measure-ui-performance.mjs
```

UI 脚本需要已启动并开放 9222 调试端口的 Tauri 窗口，默认 6 倍 CPU 降速、2 核；结果和阈值记录在 `docs/desktop-performance.md`。

外部服务替身依赖 `requirements.txt` 中的 `pyftpdlib`、`mockupdb` 和 `paramiko`；SFTP 替身以独立进程启动（`tests/stubs/sftp_server.py`），避免 Paramiko 传输线程影响 pytest。

需要真实外部服务或特定设备的节点在表中明确标为边界，不把本地替身测试当成真实集成结果。
