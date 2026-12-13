# ADR-0019: 试点安装包与内置 Runtime（M7）

- 状态：Accepted
- 日期：2026-12-07
- 决策者：顶班同事
- 关联：M7；ADR-0004、ADR-0008、ADR-0010、ADR-0018

## 背景

试点客户不能安装 Node、Python、Playwright 浏览器或手工部署 Worker。M7 需要一个可独立安装、激活并运行模板的 Windows 包。

## 决策

### 包内 Runtime

- 安装包通过 Tauri resources 携带 `runtime/`：
  - `node/node.exe`：Node 20 runtime。
  - `workers/browser-worker`：浏览器 Worker、Node 依赖和示例流程；使用本机 Microsoft Edge（`msedge` channel），不打包 Chromium。
  - `workers/data-worker/dingbantongshi-data-worker.exe`：PyInstaller onefile。
  - `workers/desktop-worker/dingbantongshi-desktop-worker.exe`：PyInstaller onefile。
  - `workers/ocr-worker/`：PyInstaller onedir，包含 RapidOCR/ONNX 模型。
- Tauri release 构建从 `resource_dir()/runtime` 查找脚本、Node 和 Worker 可执行文件；debug 构建继续使用仓库路径。
- `DINGBANTONGSHI_BROWSER_CHANNEL=msedge` 由 Tauri 注入。
- Node 客户端通过 `DINGBANTONGSHI_DATA_WORKER_EXE`、`DINGBANTONGSHI_DESKTOP_WORKER_EXE`、`DINGBANTONGSHI_OCR_WORKER_EXE` 启动打包 sidecar；未设置时仍回退到 Python 脚本，方便开发。

### 打包流程

1. `scripts/prepare-pilot-runtime.ps1`：
   - `pnpm deploy --config.node-linker=hoisted` 生成无 junction 的浏览器 Worker runtime；
   - 复制 Node runtime；
   - PyInstaller 构建 Data/Desktop，可选 OCR。
2. `scripts/build-installer.ps1`：
   - 优先 `tauri build --bundles nsis`；
   - 当前 CI/本机若 Tauri NSIS 插件下载超时，回退到缓存 NSIS 脚本和当前 release 二进制，并注入 runtime 文件。
3. `scripts/package-pilot.ps1`：
   - 使用持久化私有试点证书签名；
   - 导出公钥 `.cer`、SHA256SUMS 和 PILOT-README；
   - 不在仓库提交安装包或证书私钥。

### 签名

- 试点包使用 `CN=顶班同事Pilot Signing 2026` 自签名证书，签名和时间戳有效，但根证书需试点机手动信任。
- 这不等同于 OV/EV 公网签名；正式发布必须使用正式证书并重新构建。

## 后果

好处：

- 试点客户无需安装 Node/Python/浏览器 runtime。
- 安装包可独立运行浏览器、Data、Desktop 和 OCR 流程。
- 已在安装后的 Tauri 客户端内执行 5 步打包 runtime 流程成功。
- 签名、SHA256、证书和安装说明随包提供。

代价与约束：

- 安装包约 263.6 MB，主要来自 Node、Data 和 OCR runtime。
- 依赖本机 Microsoft Edge；未安装 Edge 时需要调整浏览器策略。
- 自签名证书需要手动信任，SmartScreen 仍可能提示；不能公开分发。
- Tauri NSIS 插件下载超时导致使用缓存脚本回退；正式 CI 需要稳定下载或缓存。
- OCR onefile 不采用，onedir 体积较大；后续需要裁剪依赖或按需下载。
- 没有做干净 VM/升级/回滚演练，仍属于 M7 剩余项。

## 备选方案

- 要求客户安装 Node/Python：试点不可接受。
- 只打包 Chromium：体积更大且更新复杂；试点使用系统 Edge 更轻。
- 使用 MSI：当前 Tauri NSIS 已可用，且 currentUser 安装更适合试点。
