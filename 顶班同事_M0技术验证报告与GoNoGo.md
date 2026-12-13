# 顶班同事 M0 技术验证报告与 Go/No-Go

**版本：** v1.0\
**日期：** 2026-12-07\
**结论：** **Conditional Go — 进入 M1**\
**关联文档：** [M0 任务清单与验收测试](顶班同事_M0任务清单与验收测试.md)、[v1 范围表](顶班同事_v1范围表.md)、[ADR 索引](docs/adr/README.md)

------------------------------------------------------------------------

## 1. 结论摘要

M0 的九个工作包已完成，关键技术风险已验证：

- 仓库、CI、脚本和文档基线可用。
- Tauri 客户端可启动、写日志、生成崩溃报告。
- Workflow DSL v0 有 Schema、节点目录、校验器和 CLI。
- Playwright 浏览器 Worker 覆盖点击、填写、下载、上传、iframe、Shadow DOM、多标签页。
- pywinauto UIA Worker 覆盖窗口、控件、Notepad、Calculator、Explorer。
- Excel/CSV Worker 覆盖 openpyxl、win32com、文件锁和 5 万行性能。
- RapidOCR 在 8 张合成票据上字段准确率 100%，离线可用。
- NSIS 按用户安装包可安装、启动、卸载；自签名和时间戳验证通过。
- Tauri updater 可检查并下载本地 feed，签名校验通过。

没有发现需要推翻架构的阻塞项。残留项主要是：

- 真实业务数据、DPI 矩阵、Office 2019 等尚未覆盖。
- Node/Python sidecar 正式打包和浏览器分发方案尚未定型。
- 生产代码签名证书、HTTPS 更新和安装/回滚尚未完成。
- GUI/Excel/OCR/安装包测试未进入 CI 自动回归。

因此结论是 **Conditional Go**：可以进入 M1 执行引擎和浏览器动作实现，但不等于可以公开发布。

------------------------------------------------------------------------

## 2. 验证范围与方法

- 平台：Windows 11，x64。
- 开发工具：Node 20.20、pnpm 10.30.3、Python 3.10.3、Rust 1.96.1 GNU。
- CI：GitHub Actions 配置为 Windows 最新版，但尚未推送运行；本地执行了相同命令。
- GUI 测试：UIA、Excel COM、OCR 集成测试在本地交互桌面执行，默认不进入 CI。
- 测试数据：合成网页、合成票据、临时 Excel/CSV；未使用真实客户数据。
- 代码签名：自签名测试证书；未购买正式证书。

------------------------------------------------------------------------

## 3. 工作包结果

### WP0.1 仓库与工程基线

- pnpm workspaces + Turborepo + TypeScript strict。
- ESLint 10、Prettier 3、Vitest 2、secretlint。
- GitHub Actions Windows CI 配置完成。
- ADR-0001。

### WP0.2 客户端空壳、日志与崩溃报告

- Tauri 2 + React 18 + Vite 6。
- 日志写入 `%LOCALAPPDATA%\com.dingbantongshi.desktop\logs`，5 MB 轮转。
- Rust panic 和前端错误写入 `%APPDATA%\com.dingbantongshi.desktop\crashes`。
- 窗口截图验证界面渲染正常。
- ADR-0002。

### WP0.3 Workflow DSL v0

- 22 个节点类型，逐类型参数 Schema。
- 变量类型、`{{变量}}` 引用、条件结构、图规则、错误字段。
- 30 个 schema 测试。
- CLI 校验示例流程，非法流程返回字段级错误。
- ADR-0003。

### WP0.4 Playwright 浏览器 Worker

- Playwright 1.65.2，Chromium 159.0.8154.6。
- 10 个浏览器 E2E 测试通过。
- 独立 smoke 291 ms；Tauri sidecar smoke 414 ms。
- 浏览器目录约 740 MB（headless shell + full）。
- ADR-0004。

### WP0.5 Windows UIA Worker

- pywinauto 0.6.9。
- Notepad 读写、Calculator 点击、Explorer 枚举。
- 5 个 UIA 测试通过。
- Tauri Python sidecar smoke 约 4.3 秒。
- PyInstaller onefile 10.6 MB；冷启动约 10.7 秒。
- 当前 DPI 96（100%）；125%/150% 未测。
- ADR-0005。

### WP0.6 Excel/CSV 数据 Worker

- openpyxl 3.1.5，Microsoft 365 16.0.20527.20150 x64。
- 12 个单元测试、Excel COM 测试、5 万行性能测试通过。
- 5 万行写入 11.5 秒、读取 13.7 秒、峰值内存 15.4 MB。
- 文件锁返回清晰错误；无运行 Excel 时返回降级错误。
- Office 2019 未测。
- ADR-0006。

### WP0.7 OCR Worker

- RapidOCR 1.4.4，8 张合成票据，32 个字段。
- 准确率 100%，平均 1.57 秒/张，首张 3.3 秒。
- PaddleOCR 对比：100%，0.80 秒/张，但依赖约 600 MB+。
- 离线代理阻断验证通过。
- PyInstaller onefile 161.4 MB（后续 7～8 秒/张）；onedir 382.4 MB（后续 1.2～1.6 秒/张）。
- ADR-0007。

### WP0.8 安装包、签名与更新

- NSIS currentUser 安装包 5.54 MiB，安装体积约 24.3 MB。
- 安装、启动、卸载通过；卸载保留应用数据。
- 自签名 + SHA256 + DigiCert 时间戳；临时信任后验证 Valid。
- Tauri updater 本地 feed 版本 0.0.1，下载 5,818,016 字节，签名通过。
- 更新安装/回滚未执行。
- ADR-0008。

### WP0.9 ADR、风险与 Go/No-Go

- 新增 ADR-0009 混合定位策略、ADR-0010 Worker 架构。
- 本报告和风险登记表完成。
- 结论：Conditional Go。

------------------------------------------------------------------------

## 4. 验收测试状态

| ID | 测试 | 状态 | 说明 |
|---|---|---|---|
| M0-T01 | 干净 Windows 构建 | 通过（本地） | 干净虚拟机矩阵待补 |
| M0-T02 | CI 通过 | 本地通过 | GitHub Actions 尚未推送运行 |
| M0-T03 | 代码规范 | 通过 | lint/format/typecheck |
| M0-T04 | 密钥扫描 | 通过 | secretlint |
| M0-T05 | 客户端启动 | 通过 | 开发版和安装版均启动 |
| M0-T06 | 日志 | 通过 | Rust + 前端统一写入 |
| M0-T07 | 崩溃报告 | 通过 | 前端错误 + Rust panic |
| M0-T08 | DSL 示例通过 | 通过 | simple/full 示例 |
| M0-T09 | DSL 非法拒绝 | 通过 | 字段级错误 |
| M0-T10 | DSL 版本规则 | 通过 | 文档 + 测试 |
| M0-T11 | Playwright 基础 | 通过 | 点击、输入、选择、表格 |
| M0-T12 | 复杂页面 | 通过 | iframe、Shadow DOM、多标签 |
| M0-T13 | 下载/上传 | 通过 | 文件保存和上传 |
| M0-T14 | Playwright sidecar | 通过 | Tauri 启动 Node |
| M0-T15 | Playwright 性能 | 通过 | 冷启动和体积已记录 |
| M0-T16 | UIA 读取 | 通过 | Notepad/Calculator |
| M0-T17 | UIA 写入/点击 | 通过 | Notepad 写入、Calculator 点击 |
| M0-T18 | UIA DPI | **部分** | 100% 通过；125%/150% 待补 |
| M0-T19 | UIA sidecar | 通过 | Tauri 启动 Python |
| M0-T20 | Excel 文件读写 | 通过 | openpyxl |
| M0-T21 | Excel COM | 通过 | 运行中 Excel A1 读写 |
| M0-T22 | Excel 异常 | 通过（部分） | 文件锁/无运行实例通过；未安装 Excel 机器待补 |
| M0-T23 | CSV | 通过 | UTF-8/GBK/分隔符 |
| M0-T24 | OCR 准确率 | 通过（合成） | 100%；真实票据待补 |
| M0-T25 | OCR 速度 | 通过（有保留） | 平均 1.57 秒；首张 3.3 秒；onefile 变慢 |
| M0-T26 | OCR 离线 | 通过 | 代理阻断仍可用 |
| M0-T27 | OCR 打包 | 通过（有保留） | onefile/onedir 已测；onefile 性能不达标 |
| M0-T28 | 安装包 | 通过 | Windows 11；Windows 10 待补 |
| M0-T29 | 签名 | 通过（替代工具） | signtool 不可用；PowerShell 验证 |
| M0-T30 | 自动更新 | **部分** | 检查/下载通过；安装/回滚未测 |
| M0-T31 | ADR 完整 | 通过 | ADR-0001～0010 |
| M0-T32 | 风险与报告 | 通过 | 本报告 |

------------------------------------------------------------------------

## 5. 指标汇总

| 指标 | 结果 |
|---|---|
| JS 单元/集成测试 | 42 |
| 浏览器 E2E | 10 |
| Python 单元测试 | 29 |
| UIA 集成测试 | 5 |
| Excel COM 测试 | 1 |
| Excel 5 万行性能测试 | 1 |
| OCR 集成测试 | 1 |
| 浏览器目录体积 | 约 740 MB |
| OCR RapidOCR 安装估算 | 约 195 MB |
| OCR PaddleOCR 安装估算 | 约 600 MB+ |
| NSIS 安装包 | 5.54 MiB |
| 安装体积 | 约 24.3 MB |
| 更新下载 | 5,818,016 字节 |
| 代码签名 | 自签名 + SHA256 + 时间戳 |

------------------------------------------------------------------------

## 6. 风险登记表

| 风险 | 影响 | 概率 | 缓解 | 触发/时间 |
|---|---|---|---|---|
| 浏览器分发体积 740 MB | 高 | 高 | 系统 Chrome/Edge、headless shell、首次下载 | M1/M2 定型 |
| Node/Python sidecar 正式打包 | 高 | 中 | PyInstaller onedir、常驻 Worker、Tauri sidecar | M1/M2 |
| UIA 兼容性/本地化/DPI | 高 | 高 | 手动矩阵、OCR/图像兜底、自动化 ID | M2 前 |
| OCR 真实票据准确率 | 高 | 高 | 扩充真实脱敏样本、人工确认、模板维护 | M2 前 |
| Excel COM 依赖与大盘性能 | 中 | 中 | openpyxl 优先、进度和超时 | M2 |
| 代码签名证书周期/成本 | 高 | 中 | 提前采购 OV/EV，准备签名 CI | 发布前 |
| 更新安装/回滚未验证 | 中 | 中 | 虚拟机测试、回滚方案 | 发布前 |
| CI 不跑 UIA/Excel/OCR/安装包 | 中 | 高 | 手动矩阵 + 发布流水线 | 发布前 |
| 截图/诊断数据隐私 | 高 | 中 | 本地保留、脱敏、用户确认 | M1/M2 |
| 范围蔓延/移动端 | 中 | 高 | v1 范围冻结，移动端后续 | 持续 |
| GNU 与 MSVC 工具链差异 | 中 | 中 | CI MSVC、正式构建统一 | 发布前 |
| 卸载保留应用数据 | 低/中 | 中 | 文档说明、显式清理选项 | 发布前 |
| 更新 feed 使用 HTTP | 中 | 低 | 生产 HTTPS，移除危险开关 | 发布前 |
| PaddleOCR 评估污染本地环境 | 低 | 低 | 仅评估依赖，不进入 v1 | 已记录 |

------------------------------------------------------------------------

## 7. Go/No-Go 判定

### 7.1 判定

**Conditional Go — 进入 M1。**

理由：

- 执行引擎的输入格式、浏览器动作、桌面控制、数据读写和 OCR 都已验证。
- 安装、签名、更新链路已有可运行原型。
- 没有发现需要推翻技术路线的阻塞项。

### 7.2 进入 M1 的条件

- DSL v0 冻结，不在 M1 变更节点语义。
- M1 实现执行引擎、浏览器动作映射和标准错误模型。
- 浏览器 Worker API 保持兼容。
- 继续遵守 v1 范围：不做移动端、模拟器、云端执行和远程控制。

### 7.3 M2 前的条件

- 完成 DPI 125%/150% 手动矩阵。
- 扩充真实脱敏票据样本，验证 OCR 准确率。
- 验证 Office 2019 和未安装 Excel 的机器。
- 确定 Node/Python sidecar 正式打包方案。
- 确定浏览器分发方案。

### 7.4 发布前的条件

- 采购 OV/EV 代码签名证书，安装 Windows SDK/signtool。
- 签名安装包和内部 exe。
- 更新 feed 改 HTTPS，移除 `dangerousInsecureTransportProtocol`。
- 在虚拟机验证更新安装和回滚。
- 建立 GUI/Excel/OCR/安装包的手动或自动回归矩阵。
- 完成安全与隐私评审。

### 7.5 No-Go 触发条件

- sidecar 打包无法满足体积/启动/稳定性要求。
- OCR 真实业务样本字段准确率低于 90%。
- 安装包或更新链路出现无法缓解的安全问题。
- 浏览器分发方案导致安装包不可接受或无法更新。

------------------------------------------------------------------------

## 8. M1 准入清单

- [x] DSL v0 Schema、节点目录、校验器、CLI。
- [x] Browser Worker API 和 E2E 测试。
- [x] Desktop/Data/OCR Worker 原型。
- [x] 错误分类文档（`SCHEMA.md`）。
- [x] 测试夹具和 CI 基线。
- [ ] 执行引擎实现。
- [ ] DSL 节点到浏览器动作的映射。
- [ ] 业务语言错误模型实现。
- [ ] 长驻 Worker IPC、超时、取消、重启。
- [ ] UI 与引擎的最小集成。

------------------------------------------------------------------------

## 9. 证据索引

- ADR：`docs/adr/0001` ～ `0010`。
- DSL：`packages/workflow-schema/SCHEMA.md`。
- 浏览器：`workers/browser-worker/README.md`。
- 桌面：`workers/desktop-worker/README.md`。
- 数据：`workers/data-worker/README.md`。
- OCR：`workers/ocr-worker/README.md`。
- 安装/签名/更新：`docs/adr/0008-installer-signing-and-update.md`。
- 签名脚本：`scripts/sign-dev.ps1`。
- 更新 feed 脚本：`scripts/update-feed.ps1`。
- 安装包：`apps/desktop/src-tauri/target/release/bundle/nsis/顶班同事_0.0.0_x64-setup.exe`（构建产物，不提交）。
- 更新私钥：`%USERPROFILE%\.tauri\dingbantongshi-m0.key`（测试密钥，不提交）。

------------------------------------------------------------------------

## 10. 最终判断

M0 已经回答了“技术是否可行”的问题：**可行，可以进入 M1**。

但 M0 还没有回答“能否稳定卖给非技术客户”的问题。M1 的重点不是继续堆能力，而是：

1. 把 DSL 真正执行起来；
2. 把错误变成业务语言；
3. 把浏览器/桌面动作做成可恢复的步骤；
4. 用真实场景验证稳定性。

在完成 M2 的真实数据矩阵和发布前的签名/更新/安全条件之前，不应对外宣称 v1 可正式商用。
