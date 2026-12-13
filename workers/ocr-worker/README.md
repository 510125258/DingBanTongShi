# workers/ocr-worker

顶班同事 OCR Worker，负责票据、截图和合成测试票据的字段识别。

## 状态

**M0 / WP0.7 已完成本地验证：**

- 生成 8 张合成票据样本（无真实数据）
- RapidOCR 与 PaddleOCR 对比
- 日期、金额、发票号码、销售方字段提取
- 字段级准确率、单张耗时、离线运行
- 中文 / 英文 / 数字混排
- PyInstaller one-file 和 one-dir 打包测量
- JSON-line 长驻服务（`bin/server.py`），返回文字、置信度和边框坐标
- Node 客户端 `OcrWorkerClient`：识别文字、提取字段、按文字定位

## 安装

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r workers/ocr-worker/requirements.txt
.\.venv\Scripts\python -m pip install -r workers/ocr-worker/requirements-ocr.txt
```

可选 PaddleOCR 对比（仅评估，不随 v1 发布）：

```powershell
.\.venv\Scripts\python -m pip install -r workers/ocr-worker/requirements-paddle.txt
```

## 命令

```powershell
.\.venv\Scripts\python -m ruff check workers/ocr-worker
.\.venv\Scripts\python -m pytest -q                 # 字段和样本单元测试
.\.venv\Scripts\python -m pytest -m ocr -v          # OCR 准确率/速度测试
.\.venv\Scripts\python workers/ocr-worker/bin/smoke.py
.\.venv\Scripts\python workers/ocr-worker/bin/server.py        # JSON 行协议服务
.\.venv\Scripts\python workers/ocr-worker/bin/paddle_eval.py   # 可选对比
```

打包：

```powershell
# 推荐 onedir
powershell -ExecutionPolicy Bypass -File workers/ocr-worker/build.ps1

# onefile（体积更小，但 OCR 性能明显变差）
powershell -ExecutionPolicy Bypass -File workers/ocr-worker/build.ps1 -OneFile
```

## 识别字段

- `vendor`：销售方/供应商
- `invoice_no`：发票号码/单号
- `date`：开票日期，统一为 `YYYY-MM-DD`
- `amount`：合计金额，统一为两位小数

合成样本位于运行时临时目录，不提交真实票据。

## 引擎对比（2026-12-07）

| 指标 | RapidOCR 1.4.4 | PaddleOCR 2.7.3 + PaddlePaddle 2.6.2 |
|---|---|---|
| 字段准确率 | 100%（32/32） | 100%（32/32） |
| 平均单张 | 1.57 秒 | 0.80 秒 |
| 首张冷启动 | 3.3 秒 | 1.38 秒 |
| 安装体积（估算） | 约 195 MB | 约 600 MB+ |
| 模型 | 包内自带 15.4 MB | 首次运行下载约 65.5 MB |
| 离线 | 是 | 预下载后是 |
| 额外依赖 | onnxruntime、opencv、numpy | paddle、scipy、pandas、matplotlib、scikit-image 等 |
| 打包 | onefile 161.4 MB / onedir 382.4 MB | 未打包评估 |

**结论：v1 选择 RapidOCR。** 准确率与 PaddleOCR 持平，安装和依赖更轻，模型自带、离线可用；PaddleOCR 保留为后续高精度/复杂版面评估选项。

## 打包测量

| 方式 | 体积 | 首张 | 后续单张 | 结论 |
|---|---|---|---|---|
| onefile | 161.4 MB | 19.6 秒 | 约 7～8 秒 | 不推荐，性能明显退化 |
| onedir | 382.4 MB | 7.8 秒 | 约 1.2～1.6 秒 | 推荐，性能接近开发环境 |

onefile 的体积更小，但每次推理明显变慢；正式版本应使用 onedir、裁剪依赖或常驻 Worker。

## 离线验证

在 `HTTP_PROXY`、`HTTPS_PROXY`、`ALL_PROXY` 指向不可用地址的情况下，RapidOCR 仍完成 8 张样本识别，准确率 100%。模型位于包内，不依赖网络。

## 已知限制

- 合成样本干净、字段清晰，真实票据的准确率需要更多样本验证。
- 复杂版面、手写、印章、表格嵌套、低分辨率图片需要额外处理。
- 桌面 OCR 兜底使用全屏截图和文字包含匹配，复杂界面可能误命中；高风险动作需确认。
- 首次识别需要加载模型，单次约 1.5 秒；长驻 Worker 可摊销冷启动。
- 100% 字段准确率只代表当前 8 张合成样本，不代表真实业务数据。
- onefile 打包性能不达标；onedir 体积较大，需要后续裁剪。
- PaddleOCR 安装会降级 numpy 并拉入大量依赖，不适合直接作为 v1 默认引擎。

详细决策见 [ADR-0007](../../docs/adr/0007-ocr-engine-and-packaging.md)。
