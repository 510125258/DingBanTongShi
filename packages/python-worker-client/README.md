# @dingbantongshi/python-worker-client

通过行分隔 JSON 协议连接 Python Worker。

## 状态

M2：提供 `DataWorkerClient`、`DesktopWorkerClient`、`OcrWorkerClient`，分别实现 Workflow Engine 的 `DataPort`、`DesktopPort`、`OcrPort`。

`OcrFallbackDesktopPort` 在 UIA 文本点击失败时截全屏、OCR 定位并点击坐标；OCR 不可用或未命中时保留原 UIA 错误。

## 使用

```ts
import {
  DataWorkerClient,
  OcrFallbackDesktopPort,
  DesktopWorkerClient,
  OcrWorkerClient,
} from '@dingbantongshi/python-worker-client';

const data = await DataWorkerClient.launch();
await data.writeExcel('orders.xlsx', [['A-1', 100]]);
const rows = await data.readExcel('orders.xlsx');
await data.close();

const ocr = await OcrWorkerClient.launch();
const fields = await ocr.extractImageFields('invoice.png');
await ocr.close();

const desktop = new OcrFallbackDesktopPort(
  await DesktopWorkerClient.launch(),
  () => OcrWorkerClient.launch(),
  { screenshotDir: 'C:/DingBanTongShi/cache/ocr-fallback' },
);
await desktop.click('保存');
await desktop.close();
```

Python 解析顺序：

1. `DINGBANTONGSHI_PYTHON`
2. 仓库根目录 `.venv/Scripts/python.exe`（Windows）
3. `.venv/bin/python`（非 Windows）
4. `python`

## 协议

stdin/stdout 行分隔 JSON：

```json
{"id":1,"action":"excel.read","params":{"path":"orders.xlsx"}}
{"id":1,"ok":true,"result":[["A-1",100]]}
```

## 开发

```bash
pnpm --filter @dingbantongshi/python-worker-client test
pnpm --filter @dingbantongshi/python-worker-client typecheck
pnpm --filter @dingbantongshi/python-worker-client build
```
