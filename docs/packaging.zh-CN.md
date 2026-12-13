# 打包与发布指南

本文说明如何构建 Windows 桌面运行时、NSIS 安装包和官网发布元数据。本地开发见
[development.zh-CN.md](development.zh-CN.md)，服务器部署见
[deployment.zh-CN.md](deployment.zh-CN.md)。

## 1. 构建模型

桌面安装包包含：

- Tauri 壳和编译后的 React 前端；
- 内置 Node.js 运行时；
- 浏览器和移动 Worker；
- 数据和桌面 Python sidecar；
- 可选的 OCR sidecar；
- Windows 脚本沙箱；
- 无人值守服务和 agent。

Tauri 配置把 `runtime/**/*` 作为资源打包。`runtime` 目录是构建产物，不提交仓库。

## 2. 环境要求

- Windows 10/11 x64 构建机
- Node.js 20.11+ 和 pnpm 10
- Python 3.12，且 `.venv` 已安装依赖
- `.venv` 中可用 PyInstaller
- Rust stable 和 MSVC 工具链（发布构建推荐）
- NSIS，通常由 Tauri 自动安装
- 公开发布需要 OV/EV 代码签名证书

安装 Python 依赖：

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python -m pip install -r workers/desktop-worker/requirements.txt `
  -r workers/data-worker/requirements.txt -r workers/ocr-worker/requirements.txt
.\.venv\Scripts\python -m pip install pyinstaller
```

## 3. 准备运行时

在仓库根目录执行：

```powershell
.\scripts\prepare-pilot-runtime.ps1 -IncludeOcr
```

`-IncludeOcr` 会构建完整 OCR 包；不带该参数安装包更小，但 OCR 节点不可用。如果
已经执行过 `pnpm build`，可加 `-SkipBuild`。

脚本会：

1. 执行 `pnpm build`（除非 `-SkipBuild`）；
2. 把 `node.exe` 复制到 `apps/desktop/src-tauri/runtime/node/`；
3. 部署浏览器和移动 Worker 到 `runtime/workers/`；
4. 构建数据和桌面 Python sidecar；
5. 可选构建 OCR sidecar；
6. 构建脚本沙箱和无人值守服务；
7. 生成 `runtime/manifest.json`。

检查生成结果：

```powershell
Get-ChildItem apps/desktop/src-tauri/runtime -Recurse -File |
  Select-Object FullName, Length
```

## 4. 构建安装包

在仓库根目录执行：

```powershell
.\scripts\build-installer.ps1
```

内部执行：

```powershell
pnpm exec tauri build --bundles nsis --ci
```

如果 NSIS 工具链下载失败，脚本会回退到缓存的 NSIS。输出路径：

```text
apps/desktop/src-tauri/target/release/bundle/nsis/DingBanTongShi_<version>_x64-setup.exe
```

安装包使用当前用户安装模式，不需要管理员权限。版本来自
`apps/desktop/src-tauri/tauri.conf.json`。

## 5. 签名

公开发布必须使用 OV/EV 证书：

```powershell
signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /a `
  "apps/desktop/src-tauri/target/release/bundle/nsis/DingBanTongShi_<version>_x64-setup.exe"

signtool verify /pa `
  "apps/desktop/src-tauri/target/release/bundle/nsis/DingBanTongShi_<version>_x64-setup.exe"
```

`scripts/sign-dev.ps1` 只创建自签名开发证书，不能用于公开分发。
`scripts/package-pilot.ps1` 创建私有试点证书和内部测试材料，也不是公开发布路径。

## 6. 生成发布元数据和官网

签名完成后执行：

```powershell
.\scripts\release.ps1 -SkipBuild
```

脚本会：

1. 找到最新的 NSIS 安装包；
2. 计算 SHA256 和大小；
3. 复制到 `apps/website/static/downloads/DingBanTongShi-setup.exe`；
4. 写入 `apps/website/release.json`；
5. 用版本、日期、大小和哈希重新构建静态官网。

生产发布不要使用 `-Sign`。先用 OV/EV 证书签名，再执行
`release.ps1 -SkipBuild`。生成的安装包和发布元数据是发布产物，应通过 GitHub
Releases 或下载服务器发布，不要提交到源码仓库。

用 README 下载链接要求的固定资源名发布 GitHub Release：

```powershell
gh release create v1.0.0-rc.1 `
  "apps/website/static/downloads/DingBanTongShi-setup.exe#DingBanTongShi-setup.exe" `
  --title "DingBanTongShi v1.0.0-rc.1" `
  --notes-file RELEASE_NOTES.md
```

README 使用 `/releases/latest/download/DingBanTongShi-setup.exe`，官网使用
`/downloads/DingBanTongShi-setup.exe`。两个资源名必须保持一致，并同时发布
SHA256。

## 7. 干净机器验证

使用干净的 Windows 10/11 虚拟机或 Windows Sandbox：

```powershell
.\scripts\clean-vm-test.ps1 `
  -Installer .\dist\pilot\DingBanTongShi_<version>_x64-setup.exe `
  -TrustCertificate .\dist\pilot\DingBanTongShi-Pilot.cer `
  -ReportPath .\dist\pilot\clean-vm-report.json
```

验证安装、首次启动、激活、浏览器流程、桌面流程、升级、回滚和卸载。参见
[clean-vm-test.md](clean-vm-test.md) 和
[rollback-plan.md](rollback-plan.md)。

## 8. 自动更新配置

`apps/desktop/src-tauri/tauri.conf.json` 当前指向本地开发 feed，并关闭了更新产物：

```json
{
  "createUpdaterArtifacts": false,
  "plugins": {
    "updater": {
      "endpoints": ["http://127.0.0.1:8787/latest.json"],
      "dangerousInsecureTransportProtocol": true
    }
  }
}
```

生产发布前必须：

1. 把 `createUpdaterArtifacts` 改为 `true`；
2. 把 endpoint 改成 HTTPS；
3. 把 `dangerousInsecureTransportProtocol` 改为 `false`；
4. 配置 Tauri 更新签名密钥并发布公钥；
5. 签名 `latest.json` 和安装包，并在干净 VM 验证更新。

参见 [ADR-0008](adr/0008-installer-signing-and-update.md) 和
[update-feed.ps1](../scripts/update-feed.ps1)。

## 9. 发布检查清单

- [ ] `.venv` 已安装全部 Python 依赖和 PyInstaller
- [ ] `prepare-pilot-runtime.ps1` 无错误完成
- [ ] `pnpm typecheck`、`pnpm test`、`pnpm build` 通过
- [ ] 浏览器 E2E 通过
- [ ] `pnpm audit --audit-level high` 无高危
- [ ] `secretlint` 通过
- [ ] 安装包已用 OV/EV 签名，`signtool verify /pa` 通过
- [ ] SHA256 和大小已记录
- [ ] 干净 VM 安装、升级、回滚和卸载通过
- [ ] `release.json` 与官网下载页哈希一致
- [ ] 安装包不含签名密钥、`.env`、`.data` 或测试证书
- [ ] 更新 endpoint 和公钥为生产值

## 10. 常见问题

| 现象 | 处理 |
|---|---|
| 找不到 `pyinstaller.exe` | 激活 `.venv` 并安装 PyInstaller |
| `runtime/manifest.json` 缺失 | 在 Tauri 构建前运行 `prepare-pilot-runtime.ps1` |
| 安装包没有 Worker | 确认构建前 `apps/desktop/src-tauri/runtime/` 存在 |
| Tauri 无法下载 NSIS | 运行 `build-installer.ps1`，使用缓存的 NSIS 工具链 |
| 安装包未签名 | 用 OV/EV 证书签名，不要使用试点证书 |
| 下载页哈希是旧的 | 签名后重新执行 `release.ps1 -SkipBuild` |
| SmartScreen 警告 | 未签名或新证书常见；使用受信任的 OV/EV 证书并积累信誉 |
