# 开发指南

本文说明本地环境、常用开发命令和测试矩阵。生产部署见
[deployment.zh-CN.md](deployment.zh-CN.md)，安装包和运行时打包见
[packaging.zh-CN.md](packaging.zh-CN.md)。

## 1. 环境要求

| 工具 | 版本 | 用途 |
|---|---|---|
| Windows | 10/11 x64 | 桌面客户端、桌面 Worker |
| Node.js | 20.11+ | Workspace、Worker、云 API、控制台 |
| pnpm | 10 | Workspace |
| Python | 3.12 | 桌面、数据和 OCR Worker |
| Rust | stable | Tauri 壳、脚本沙箱 |
| WebView2 | 当前版本 | Tauri 桌面客户端 |
| PostgreSQL | 15+ | 可选的云端持久化 |
| Android platform tools | 当前版本 | 仅移动自动化 |

桌面客户端只支持 Windows。浏览器 Worker、云 API 和控制台使用 Node.js，
理论上可运行在其他平台，但当前 CI 以 Windows 为目标。

## 2. 安装

在仓库根目录执行：

```powershell
corepack enable
pnpm install

py -3.12 -m venv .venv
.\.venv\Scripts\python -m pip install -r workers/desktop-worker/requirements.txt `
  -r workers/data-worker/requirements.txt -r workers/ocr-worker/requirements.txt

pnpm --filter @dingbantongshi/browser-worker exec playwright install chromium
```

如果 `pnpm install` 提示 `sharp` 的构建脚本被忽略，在需要云 API 的原生图像处理时
执行 `pnpm approve-builds` 并允许 `sharp`。

只在本地实验时把 `.env.example` 复制为 `.env`。不要提交密钥。桌面端和 Worker
使用本机配置；云 API 在进程启动时读取环境变量。

## 3. 启动桌面客户端

```powershell
pnpm --filter @dingbantongshi/desktop tauri:dev
```

Tauri 开发模式会启动 Vite 前端和 Rust 壳。只调试 React 界面时：

```powershell
pnpm --filter @dingbantongshi/desktop dev
```

纯浏览器模式没有 Tauri API；需要调用 Rust 命令的功能请使用 `tauri:dev`。

## 4. 启动云端组件

先完整构建一次，再启动 API：

```powershell
pnpm build
pnpm --filter @dingbantongshi/cloud-api start
```

打开：

| 地址 | 服务 |
|---|---|
| `http://127.0.0.1:8788/health` | 健康检查 |
| `http://127.0.0.1:8788/console/` | 企业控制台 |
| `http://127.0.0.1:8788/admin/` | 平台后台 |

开发 seed 会创建测试账号并在启动时打印：

| 控制台 | 角色 | 邮箱 | 密码 |
|---|---|---|---|
| `/admin` | 平台管理员 | `admin@dingbantongshi.dev` | `DingBanTongShi!2026` |
| `/console` | 企业 Owner | `owner@yunfan.example` | `Yunfan!2026` |
| `/console` | 企业成员 | `member@yunfan.example` | `Member!2026` |

这些账号**只用于开发**。Vite 开发模式下登录页会自动填入；构建本地演示包时在
`pnpm build` 前设置 `VITE_DEMO_ACCOUNTS=1`。`NODE_ENV=production` 首次 seed
必须设置 `DINGBANTONGSHI_ADMIN_PASSWORD`。正式部署前请修改或删除演示账号。

用 Vite 单独开发控制台：

```powershell
pnpm --filter @dingbantongshi/customer-console dev
pnpm --filter @dingbantongshi/platform-admin dev
```

分别运行在 `http://127.0.0.1:5174` 和 `http://127.0.0.1:5175`，并把 `/v1`
代理到云 API。

## 5. 启动官网

```powershell
pnpm --filter @dingbantongshi/website build
pnpm --filter @dingbantongshi/website serve
```

打开 `http://127.0.0.1:4173`。输出为 `apps/website/dist/` 下的静态站点。

## 6. 测试命令

完整检查：

```powershell
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm i18n:check
pnpm secretlint
pnpm audit --audit-level high
```

按模块运行：

```powershell
pnpm --filter @dingbantongshi/desktop test
pnpm --filter @dingbantongshi/cloud-api test
pnpm --filter @dingbantongshi/browser-worker test
pnpm --filter @dingbantongshi/browser-worker test:e2e
pnpm --filter @dingbantongshi/example-hello-plugin test
pnpm --filter @dingbantongshi/example-hello-connector test
```

Python 和 Rust：

```powershell
.\.venv\Scripts\python -m ruff check workers/desktop-worker workers/data-worker workers/ocr-worker tests/python
.\.venv\Scripts\python -m pytest
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --lib --locked
cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --locked
```

部分云测试需要 PostgreSQL、S3/MinIO 或 LDAP 测试服务；未配置时会跳过。浏览器
证书 E2E 在本机 OpenSSL 无法签发证书时会跳过。

## 7. 项目约定

- 工作流 Schema 变更保持向后兼容；重命名节点时增加迁移别名。
- 节点属性中凡是可插入变量的字段，优先使用统一变量选择器。
- 插件在 `plugin.manifest.json` 声明动作和自定义节点；连接器在
  `connector.manifest.json` 声明 HTTP 操作。
- 不提交 `.env`、签名密钥、证书、客户数据或真实截图。
- 提交使用 `git commit -s` 签署 DCO。

## 8. 常见问题

| 现象 | 处理 |
|---|---|
| 找不到 `pnpm` | 执行 `corepack enable`，使用仓库固定的 pnpm 版本 |
| Playwright 浏览器缺失 | 执行 `pnpm --filter @dingbantongshi/browser-worker exec playwright install chromium` |
| Python Worker 导入失败 | 用 Python 3.12 重建 `.venv`，安装三个 requirements 文件 |
| Tauri 构建时 NSIS 下载失败 | 运行 `scripts/build-installer.ps1`，回退到缓存的 NSIS 工具链 |
| `sharp` 原生模块缺失 | 执行 `pnpm approve-builds` 并允许 `sharp` |
| 8788 端口被占用 | 设置 `PORT` 或停止占用进程 |
| 生产环境首次启动退出 | 设置 `DINGBANTONGSHI_ADMIN_PASSWORD` |
| 构建后控制台空白 | 重新构建控制台；API 从 `apps/*/public` 提供页面 |
