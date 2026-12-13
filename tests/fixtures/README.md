# tests/fixtures

M0 验收测试使用的本地夹具。

## 计划

| 夹具 | 用途 |
|---|---|
| `web/index.html` | 按钮、表单、iframe、Shadow DOM、表格、下载、上传 |
| `data/sample.xlsx` | Excel 读写、筛选、追加 |
| `data/sample.csv` | CSV 编码和分隔符 |
| `data/sample.pdf` | PDF 文本提取 |
| `ocr/receipt-*.png` | 票据字段 OCR |
| `update/` | 自动更新测试 feed |

## 规则

- 所有夹具必须脱敏，不包含真实客户数据、账号或密钥。
- 测试使用本地页面和本地文件，不依赖外部网站。
- 新增夹具时同步更新 M0 验收测试文档。
