# workers/data-worker

顶班同事 数据 Worker，负责 Excel、CSV、PDF 和文件操作，以及运行中 Excel 的 COM 交互。

## 状态

**M0 / WP0.6 已完成本地验证：**

- openpyxl 创建、读取、写入 xlsx
- 多工作表、区域读取、追加、筛选
- CSV 读写，支持 UTF-8 BOM、UTF-8、GBK
- win32com 连接运行中的 Excel，读写单元格
- 文件被占用时给出清晰错误
- 5 万行 xlsx 写入/读取性能测量
- Excel 未运行/不可用时的降级错误
- Office 365 x64 实测
- pypdf 文本提取（有效 PDF 样本与页码测试）
- Excel 另存为（保留原文件）
- Word COM 读取正文、批量替换并另存
- 文件复制、移动、重命名、归档
- SFTP 上传、下载、列目录、删除，支持密码/私钥、主机校验和递归删除开关
- FTP / 显式 FTPS 上传、下载、列目录、删除，支持被动模式和目录编码
- S3 兼容对象存储（S3/OSS/COS/MinIO/R2/OBS）和 WebDAV 云盘上传、下载、列目录、删除
- 阿里云、腾讯云模板短信发送
- 阿里云、腾讯云 TTS 语音通知
- 生成二维码 PNG，识别图片中的二维码和常见条形码
- stdin/stdout 行分隔 JSON 长驻服务（`bin/server.py`），供 Node 客户端调用

## 安装

在仓库根目录：

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r workers/data-worker/requirements.txt
```

## 命令

```powershell
.\.venv\Scripts\python -m ruff check workers/data-worker
.\.venv\Scripts\python -m pytest                      # 单元测试，默认排除 excel/slow/uia
.\.venv\Scripts\python -m pytest -m excel -v          # 需要运行中的 Excel
.\.venv\Scripts\python -m pytest -m slow -v -s        # 5 万行性能测试
.\.venv\Scripts\python workers/data-worker/bin/smoke.py
.\.venv\Scripts\python workers/data-worker/bin/server.py   # JSON 行协议服务
```

## API

```python
from data_worker import DataWorker

worker = DataWorker()
worker.write_xlsx("orders.xlsx", [["order", "amount"], ["A-1", 100]])
rows = worker.read_xlsx("orders.xlsx")
worker.append_xlsx("orders.xlsx", [["B-2", 200]])
filtered = worker.filter_rows(rows, 1, 100)

worker.write_csv("orders.csv", [["订单", "金额"], ["A-1", "100"]])
csv_rows = worker.read_csv("orders.csv")

result = worker.com_read_write("orders.xlsx", "A1", "dingbantongshi")
text = worker.read_pdf("invoice.pdf")
worker.save_xlsx_as("orders.xlsx", "backup/orders-copy.xlsx")
worker.read_word("contract.docx")
worker.replace_word("contract.docx", "甲方", "客户 A", save_as="contract-filled.docx")
worker.copy_file("a.xlsx", "backup/a.xlsx")
worker.archive_file("a.xlsx", "archive")

connection = "sftp://user:password@host:22/upload"
worker.sftp_upload(connection, "orders.xlsx", "orders/orders.xlsx")
worker.sftp_download(connection, "reports/orders.xlsx", "download/orders.xlsx")
rows = worker.sftp_list(connection, "reports", pattern="*.xlsx")
worker.sftp_delete(connection, "reports/old.xlsx")

ftp = "ftp://user:password@host:21/upload"
worker.ftp_upload(ftp, "orders.xlsx", "orders/orders.xlsx")
worker.ftp_download(ftp, "reports/orders.xlsx", "download/orders.xlsx")
rows = worker.ftp_list(ftp, "reports")
worker.ftp_delete(ftp, "reports/old.xlsx")

cloud = "s3://ACCESS:SECRET@bucket/prefix?endpoint=https%3A%2F%2Fminio.example.com"
worker.cloud_upload(cloud, "orders.xlsx", "orders/")
worker.cloud_download(cloud, "orders/orders.xlsx", "download/orders.xlsx")
rows = worker.cloud_list(cloud, "orders")
worker.cloud_delete(cloud, "orders/old.xlsx")

worker.send_sms(
    "aliyun://AccessKeyId:AccessKeySecret@cn-hangzhou",
    ["13800138000"],
    "顶班同事",
    "SMS_123456",
    {"code": "123456"},
)

worker.generate_qr("https://example.com/order/A-1", "qr/order.png")
rows = worker.decode_qr("qr/order.png")

worker.send_voice(
    "aliyun://AccessKeyId:AccessKeySecret@cn-hangzhou",
    ["13800138000"],
    "TTS_123456",
    {"code": "123456"},
    play_times=1,
)
```

支持：

- `write_xlsx`、`create_xlsx`、`read_xlsx`、`append_xlsx`
- `filter_rows`
- `read_csv`、`write_csv`
- `excel_installed`、`excel_version`
- `com_read_write`
- `save_xlsx_as`
- `read_pdf`
- `read_word`、`replace_word`
- `copy_file`、`move_file`、`rename_file`、`archive_file`
- `sftp_upload`、`sftp_download`、`sftp_list`、`sftp_delete`
- `ftp_upload`、`ftp_download`、`ftp_list`、`ftp_delete`
- `cloud_upload`、`cloud_download`、`cloud_list`、`cloud_delete`
- `send_sms`（阿里云、腾讯云）
- `send_voice`（阿里云、腾讯云 TTS）
- `generate_qr`、`decode_qr`
- `measure_xlsx`

## 实测数据（2026-12-07）

| 项目 | 结果 |
|---|---|
| Python | 3.10.3 |
| openpyxl | 3.1.5 |
| Office | Microsoft 365 企业应用版 16.0.20527.20150 x64 |
| 单元测试 | 18 个通过 |
| Excel COM 测试 | 通过 |
| 5 万行写入 | 11.5 秒 |
| 5 万行读取 | 13.7 秒 |
| 5 万行峰值内存 | 15.4 MB |
| 文件锁定测试 | 通过，返回清晰错误 |
| CSV 编码 | UTF-8 BOM / UTF-8 / GBK 通过 |

## 策略

- 文件级 Excel 操作使用 openpyxl，不依赖本机安装 Excel。
- 运行中 Excel 的界面/单元格操作使用 win32com。
- 大文件使用 `write_only` 和 `read_only`。
- CSV 使用标准库 `csv`，避免引入 pandas 依赖。
- PDF 文本提取使用 pypdf，后续由 OCR Worker 处理扫描件。
- 文件被占用时抛出 `DataWorkerError`，由 UI 转成业务语言提示。

## 已知限制

- openpyxl 处理 5 万行约 25 秒，正式任务需要进度提示和超时预算。
- COM 依赖本机 Excel，且需要活动桌面；未安装或未运行时走降级错误。
- Office 2019 未在当前机器测试；矩阵待补。
- 文件锁定检测依赖 Windows 共享模式，跨网络盘行为可能不同。
- 复杂公式、宏、图表、合并单元格和条件格式的支持范围需要后续验证。
- PDF 文本层缺失（扫描件）时返回空或报错，需要 OCR 兜底。
- Word 依赖本机安装 Word；替换参数必须按位置传递，命名参数会被 COM 忽略。
- Word COM 测试清理阶段可能出现 RPC 断开告警，但操作结果正常。

详细决策见 [ADR-0006](../../docs/adr/0006-excel-and-data-strategy.md)。
