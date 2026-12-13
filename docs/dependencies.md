# 依赖与许可证清单

## 规则

- 新增依赖前检查许可证、维护状态和已知漏洞。
- 不使用未经评估的 AGPL、SSPL、商业限制或限制商业托管的依赖。
- 优先选择适合商业分发的基础库。
- 间接依赖、字体、浏览器二进制、OCR 模型权重也要检查。
- 发布前生成 NOTICE 和第三方依赖清单。

## 清单模板

| 依赖 | 版本 | 用途 | 许可证 | 商业使用 | 备注 |
|---|---|---|---|---|---|
|  |  |  |  |  |  |

## 当前关键依赖

| 依赖 | 用途 | 许可证（待核对） |
|---|---|---|
| React / React DOM | 客户端 UI | MIT |
| Tauri | 桌面壳 | MIT / Apache-2.0 |
| tauri-plugin-notification | Windows 桌面通知 | MIT / Apache-2.0 |
| base64 (Rust) | 凭证密文编码 | MIT / Apache-2.0 |
| Windows DPAPI | 凭证加密（系统 API） | Windows 系统组件 |
| ring | Ed25519 本地许可证验签 | ISC |
| Vite | 前端构建 | MIT |
| React Flow (`@xyflow/react`) | 业务流程画布 | MIT |
| Playwright | 浏览器自动化（M1 引入） | Apache-2.0 |
| pywinauto | Windows UIA 桌面自动化 | BSD-3-Clause |
| PyInstaller | Python Worker 打包 | GPLv2 + bootloader 例外（发布前核对） |
| comtypes | UIA COM 绑定 | MIT |
| openpyxl | Excel 文件读写 | MIT |
| pywin32 | Excel/Word COM | PSF |
| Pillow | 截图与 OCR 样本 | HPND |
| sql.js | SQLite（WASM）运行记录 | MIT |
| RapidOCR | 本地 OCR（v1 默认） | Apache-2.0 |
| ONNX Runtime | OCR 推理运行时 | MIT |
| OpenCV | 图像处理 | Apache-2.0 |
| PaddleOCR / PaddlePaddle | OCR 对比评估（不随 v1 发布） | Apache-2.0 |
| RapidOCR 模型 | OCR 模型权重 | 随 RapidOCR 发布，待发布前复核 |
| PaddleOCR / RapidOCR | OCR（M2 评估） | Apache-2.0 / 待核对 |
| Ajv | JSON Schema 校验 | MIT |
| sharp | 图片证据区域脱敏 | Apache-2.0 |
| windows-sys | 脚本沙箱 / Windows API | MIT / Apache-2.0 |
| pg | 云 API PostgreSQL 客户端 | MIT |
| @aws-sdk/client-s3 | 云证据附件 S3 存储 | Apache-2.0 |
| ldapts | 云 API LDAP/AD 登录 | MIT |
| sharp | 云证据图片脱敏 | Apache-2.0；平台二进制 LGPL-3.0-or-later |
| ECharts | 企业控制台和平台后台图表 | Apache-2.0 |

许可证以实际安装版本和发布前扫描结果为准。

## 命令

```bash
pnpm licenses list
cargo license
```

发布前必须由人工复核。
