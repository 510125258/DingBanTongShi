# ADR-0013: Python Worker 与 Workflow Engine 集成（M2）
> 2026-12-09 更新：Word/PDF/PPT 文档处理已从产品中废除，相关节点、Worker 方法和依赖已移除。


- 状态：Accepted
- 日期：2026-12-07
- 决策者：顶班同事
- 关联：M2；ADR-0005、ADR-0006、ADR-0011

## 背景

M1 的引擎只支持浏览器和逻辑节点。M2 需要让桌面、Excel/CSV/PDF、文件和 OCR 能力进入同一条流程。

现有 Python Worker 是独立模块：

- `desktop_worker.py`：pywinauto UIA。
- `data_worker.py`：openpyxl、win32com、CSV、文件、PDF。
- `ocr_worker.py`：RapidOCR。

## 决策

- 每个 Python Worker 增加 `bin/server.py`，使用 stdin/stdout 行分隔 JSON。
- 新增 `@dingbantongshi/python-worker-client`：
  - `JsonLineWorkerClient` 管理子进程、请求 ID、超时和关闭。
  - `DataWorkerClient` 实现 `DataPort`。
  - `DesktopWorkerClient` 实现 `DesktopPort`。
- Workflow Engine 增加 `DataPort` / `DesktopPort` 和对应节点映射：
  - `desktop.window/click/type`
  - `data.excel.read/write`、`data.csv.read`、`data.pdf.extract`
  - `file.copy/move/rename/archive`
- `data.excel.read`、`data.csv.read`、`data.pdf.extract` 支持 `output` 变量。
- `data.excel.write.values` 支持二维数组或 `{{表格变量}}`。
- 补充 `data.excel.saveAs`、`data.csv.write`、`data.word.read`、`data.word.replace`（Word COM）。
- 新增 `OcrPort`、`ocr.recognize`、`ocr.extractFields`，OCR Worker 增加 JSON-line 服务。
- `OcrFallbackDesktopPort`：UIA 文本点击失败时截全屏、OCR 定位文字并点击坐标。
- Desktop Worker 增加 DPI 感知、显示器枚举、会话锁检测、中文剪贴板输入、截图与坐标点击。
- `run-workflow.mjs` 检测工作流节点，按需启动 Data/Desktop/OCR Python 子进程。
- 客户端示例流程增加 `data.excel.write`，验证浏览器 → Excel。

## 验证

- Workflow Engine 25 个测试通过，包含 desktop/data/file/ocr fake port 与会话锁错误映射。
- Python Worker Client 8 个测试通过：Excel/文件、OCR 字段、OCR 兜底点击逻辑。
- Data Worker 18 个测试通过，含有效 PDF 样本、Excel 另存为、Word COM（`-m word`）。
- 浏览器 + 数据混合 E2E 通过：读取网页表格并写入 Excel。
- 三个首发模板 E2E 通过：财务对账、电商订单、票据归档（OCR 需 `DINGBANTONGSHI_OCR=1`）。
- 桌面 + 引擎 E2E 通过（`DINGBANTONGSHI_UIA=1`）：Calculator 点击 1 + 2 =。
- 中文输入通过 Notepad UIA 实测；DPI 感知与显示器枚举单测通过。
- Tauri 示例流程写入 `C:/DingBanTongShi/Demo/orders.xlsx`，运行记录 `runId=3`。

## 后果

好处：

- 同一条 DSL 可以混合浏览器、桌面、Excel、文件和 PDF。
- Python Worker 长驻，避免每步启动解释器。
- 引擎通过端口解耦，测试可用 fake port。

代价与约束：

- Python 子进程仍依赖本地 `.venv` 或系统 Python；正式版本需要打包 sidecar。
- `bin/server.py` 目前只支持单 Worker 串行请求。
- OCR 兜底只覆盖文本点击，且依赖全屏截图；复杂界面可能命中错误文字。
- DPI 125%/150%、多显示器、锁屏/RDP 真实路径仍需人工矩阵验证。
- Word COM 依赖本机 Word，且测试清理阶段可能出现 RPC 断开告警。
- 桌面操作需要前台窗口，会占用鼠标键盘。

## 备选方案

- 每步启动一次 Python CLI：实现简单，但延迟高。
- 把 Python 能力重写为 Node：统一运行时，但 UIA/Excel/OCR 生态弱。
- 引擎直接依赖 Python 模块：耦合高，无法用 fake port 测试。