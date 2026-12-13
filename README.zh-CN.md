# DingBanTongShi 顶班同事

**面向 Windows 的本地优先自动化平台**

在一个工作流中编排浏览器、Windows 桌面应用、Android、Excel、文件、数据和
API。

[English](README.md) | 简体中文

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D4.svg)](#环境要求)
[![Node](https://img.shields.io/badge/node-%3E%3D20.11-339933.svg)](package.json)
[![pnpm](https://img.shields.io/badge/pnpm-10-F69220.svg)](package.json)
[![Status](https://img.shields.io/badge/status-early%20preview-orange.svg)](ROADMAP.md)

**[下载 Windows 客户端](../../releases/latest/download/DingBanTongShi-setup.exe)**
· [所有版本](../../releases)

> **状态：** 早期公开预览。桌面核心可离线、本地运行；云 API、企业控制台、
> 平台后台和官网作为可选、可自托管组件一并开源。API、清单格式和工作流文件在
> 1.0 之前仍可能变化。

## 目录

- [界面预览](#界面预览)
- [为什么选择 DingBanTongShi](#为什么选择-dingbantongshi)
- [功能](#功能)
- [架构](#架构)
- [快速开始](#快速开始)
- [自定义节点](#自定义节点)
- [插件](#插件)
- [连接器](#连接器)
- [仓库结构](#仓库结构)
- [技术栈](#技术栈)
- [开发](#开发)
- [部署](#部署)
- [打包](#打包)
- [文档](#文档)
- [参与贡献](#参与贡献)
- [安全](#安全)
- [许可证](#许可证)

## 界面预览

| 工作台 | 我的任务 |
| --- | --- |
| [![工作台](docs/screenshots/home.png)](docs/screenshots/home.png) | [![我的任务](docs/screenshots/tasks.png)](docs/screenshots/tasks.png) |
| **流程编排：浏览器自动化流程** | **运行历史与失败追踪** |
| [![流程编排](docs/screenshots/designer.png)](docs/screenshots/designer.png) | [![运行历史](docs/screenshots/runs.png)](docs/screenshots/runs.png) |

> 截图来自桌面端真实运行界面，示例任务仅用于展示。

## 为什么选择 DingBanTongShi

- **本地优先。** 工作流、凭证、截图和运行证据留在本机，不依赖云端 Runner。
- **一个流程覆盖多种界面。** 浏览器、Windows 桌面、Android、Excel、文件、
  数据库和 HTTP API 可以在同一个流程中组合。
- **全部开源。** 桌面端、Worker、SDK、云 API、企业控制台、平台后台和官网均采用
  Apache-2.0。
- **不 Fork 也能扩展。** 插件可以新增动作和设计器节点；连接器用清单描述新的
  HTTP 集成。
- **为实际运行而设计。** 变量、条件、循环、重试、检查点、人工接管和失败证据
  都是引擎能力，而不是外挂。

## 功能

- 基于 Playwright 的浏览器自动化：页面、iframe、Shadow DOM、下载、上传、
  标签页、弹窗、网络路由和证据。
- 基于 UI Automation、OCR 和图像兜底的 Windows 桌面自动化。
- 基于 ADB 的 Android 自动化：设备、应用、输入、UI 树、文件、WebView 和截屏。
- Excel/CSV、表格转换、文件操作、压缩包、数据库、SFTP/FTP、云存储、邮件、
  MQTT 和 Webhook。
- 可视化流程设计器：类型化变量、变量选择器、预检校验、运行历史和失败续跑。
- 插件 SDK、连接器 SDK 和签名插件安装。
- Tauri 2 桌面壳与 React 18 + Ant Design 界面。
- 可自托管的云 API：租户、成员、设备、许可证、内容、运行摘要、证据附件、
  SSO/SCIM、审计和远程运维。
- 企业控制台、平台运营后台，以及包含价格、模板页和线索表单的静态官网。

## 架构

顶班同事以本地编排为核心，Worker 和扩展运行时相互隔离，并提供可选的自托管云。
桌面壳负责界面，工作流引擎负责执行，业务数据和凭证在启用云同步前只保存在本机。

```mermaid
flowchart LR
  User["用户"]

  subgraph App["桌面应用"]
    UI["桌面 UI<br/>Tauri 2 + React"]
    Engine["工作流引擎<br/>变量 · 条件 · 循环 · 重试 · 检查点"]
    Schema["工作流 Schema<br/>校验 · 迁移"]
    Store[("运行存储<br/>历史 · 证据")]
    Vault[("DPAPI 保险库<br/>凭证")]
  end

  subgraph Workers["隔离 Worker"]
    Browser["浏览器 Worker<br/>Playwright"]
    Desktop["桌面 Worker<br/>Windows UIA · OCR"]
    Mobile["移动 Worker<br/>Android ADB"]
    Data["数据 Worker<br/>Excel · CSV · DB · 文件"]
  end

  subgraph Extensions["扩展运行时"]
    Plugins["插件宿主<br/>签名的子进程"]
    Connectors["连接器运行时<br/>HTTP · 认证 · 分页"]
  end

  subgraph Cloud["可选的自托管云"]
    API["云 API<br/>租户 · 许可证 · 摘要"]
    Console["企业控制台"]
    Admin["平台后台"]
    CloudDB[("PostgreSQL / 本地存储")]
  end

  PluginSDK["插件 SDK"]
  ConnectorSDK["连接器 SDK"]
  Website["官网"]

  User --> UI
  User --> Website
  UI --> Engine
  UI --> API
  Engine --> Schema
  Engine --> Store
  Engine --> Browser
  Engine --> Desktop
  Engine --> Mobile
  Engine --> Data
  Engine --> Plugins
  Engine --> Connectors
  UI --> Vault
  Console --> API
  Admin --> API
  API --> CloudDB
  PluginSDK -. 打包 .-> Plugins
  ConnectorSDK -. 清单 .-> Connectors
  Plugins -. 自定义节点 .-> UI
```

执行模型：

1. 设计器把画布编译为带版本的工作流文档。
2. 引擎校验并迁移 Schema，解析变量，按顺序执行节点。
3. 浏览器、桌面、移动、数据、插件和连接器工作在 UI 进程之外运行。凭证从本机
   DPAPI 保险库读取。
4. 检查点和运行证据写入本地运行存储。
5. UI 实时显示进度，并提供重试、跳过、续跑和人工接管。
6. 启用云后，云 API 只保存租户、许可证和运行摘要等元数据，供企业控制台和平台
   后台使用；云端不执行工作流。

设计决策见 [ADR-0010](docs/adr/0010-worker-architecture.md) 和
[ADR-0011](docs/adr/0011-workflow-execution-engine.md)。

## 快速开始

### 环境要求

- Windows 10/11 x64
- Node.js 20.11+ 和 pnpm 10
- Python 3.12
- Rust stable 和 WebView2
- 只有移动自动化需要 Android platform tools

桌面客户端仅支持 Windows；当前版本不支持 macOS 和 iOS 自动化。

### 从源码运行

在仓库根目录执行：

```powershell
corepack enable
pnpm install

py -3.12 -m venv .venv
.\.venv\Scripts\python -m pip install -r workers/desktop-worker/requirements.txt `
  -r workers/data-worker/requirements.txt -r workers/ocr-worker/requirements.txt

pnpm --filter @dingbantongshi/browser-worker exec playwright install chromium
pnpm --filter @dingbantongshi/desktop tauri:dev
```

如果只使用浏览器 Worker，安装 Chromium 后运行它的端到端测试：

```powershell
pnpm --filter @dingbantongshi/browser-worker test:e2e
```

### 运行云端组件

桌面客户端不依赖服务器。要自托管可选的云 API、企业控制台和平台后台：

```powershell
pnpm build
pnpm --filter @dingbantongshi/cloud-api start
```

然后打开：

- `http://127.0.0.1:8788/console` —— 企业控制台
- `http://127.0.0.1:8788/admin` —— 平台后台
- `http://127.0.0.1:8788/health` —— 健康检查

开发 seed 会在启动时打印测试账号。生产环境必须在暴露服务前设置
`DINGBANTONGSHI_ADMIN_PASSWORD`、`DATABASE_URL` 和 HTTPS。详见
[apps/cloud-api/README.md](apps/cloud-api/README.md)。

#### 演示账号（仅开发环境）

| 控制台 | 角色 | 邮箱 | 密码 |
|---|---|---|---|
| `/admin` | 平台管理员 | `admin@dingbantongshi.dev` | `DingBanTongShi!2026` |
| `/console` | 企业 Owner | `owner@yunfan.example` | `Yunfan!2026` |
| `/console` | 企业成员 | `member@yunfan.example` | `Member!2026` |

Vite 开发模式下登录页会自动填入这些账号。构建本地演示包时，在 `pnpm build`
前设置 `VITE_DEMO_ACCOUNTS=1`。正式部署前请修改或删除演示账号。

### 下载桌面客户端

打包并发布 Release 后，最新 Windows 安装包地址：

- [下载 DingBanTongShi-setup.exe](../../releases/latest/download/DingBanTongShi-setup.exe)
- [查看所有版本](../../releases)

自托管官网在运行 `scripts/release.ps1` 后会通过 `/download` 提供同一个安装包。
如果还没有发布 Release，请按 [docs/packaging.zh-CN.md](docs/packaging.zh-CN.md)
在本地构建安装包。

官网是静态构建：

```powershell
pnpm --filter @dingbantongshi/website build
pnpm --filter @dingbantongshi/website serve
```

## 自定义节点

自定义节点是设计器中的一张动作卡片，背后由一个插件动作实现。插件清单描述卡片
的字段和输出，插件模块包含实际逻辑。桌面端会自动生成属性表单，并把节点编译为
通用的 `code.pluginAction`，因此新增节点不需要 Fork 设计器。

### 1. 声明节点

在 `plugin.manifest.json` 中增加 `nodes`：

```json
{
  "schemaVersion": 1,
  "id": "com.acme.greeting",
  "name": "Acme Greeting",
  "version": "1.0.0",
  "entry": "dist/index.mjs",
  "permissions": ["workspace:read"],
  "nodes": [
    {
      "id": "greet",
      "name": "Greet someone",
      "description": "Return a greeting message.",
      "icon": "👋",
      "actionId": "greet",
      "fields": [
        {
          "key": "name",
          "label": "Name",
          "kind": "text",
          "required": true,
          "placeholder": "Ada"
        }
      ],
      "output": { "name": "greeting", "type": "string" }
    }
  ]
}
```

支持的字段类型：`text`、`longText`、`number`、`select`、`boolean`、`json`、
`path`。输出类型为 `string` 或 `table`。

### 2. 实现动作

```ts
import { defineAction, definePlugin, inputString } from '@dingbantongshi/plugin-sdk';

export default definePlugin({
  greet: defineAction<{ name?: string }>(({ input, log }) => {
    const name = inputString(input, 'name') ?? 'World';
    log('Greeting', name);
    return `Hello, ${name}!`;
  }),
});
```

清单里的 `actionId` 必须与 `definePlugin` 动作表中的键一致。动作可以读取工作流
变量、写日志并返回结果，返回值会保存到声明的 `output.name` 变量中。

### 3. 构建、签名和安装

```powershell
pnpm exec esbuild src/index.ts --bundle --format=esm --platform=node --target=node20 `
  --outfile=dist/index.mjs

node packages/plugin-loader/bin/plugin-tool.mjs sign .\my-plugin `
  --key .\signing-private.pem `
  --key-id acme-release-2026
```

在 **设置 → 插件** 中添加对应的公钥，然后安装插件目录。已签名的副本在加载时会
再次验签。

完整示例见 [examples/hello-plugin](examples/hello-plugin/README.md)，权限和沙箱
模型见 [docs/plugin-security.md](docs/plugin-security.md)。

## 插件

插件由一个 ESM 包和 `plugin.manifest.json` 组成。它导出动作表，也可以选择声明
自定义节点。

```ts
import { defineAction, definePlugin, inputString } from '@dingbantongshi/plugin-sdk';

export default definePlugin({
  sendMessage: defineAction(({ input, variables, log }) => {
    const text = inputString(input, 'text') ?? '';
    log('Sending', text);
    return { sent: true, workflowVariable: variables.customerId ?? null };
  }),
});
```

清单的 `entry` 必须是插件目录内的相对路径：

```json
{
  "schemaVersion": 1,
  "id": "com.acme.messaging",
  "name": "Acme Messaging",
  "version": "1.0.0",
  "entry": "dist/index.mjs",
  "permissions": ["workspace:read", "network"]
}
```

权限决定插件档位：

| 权限 | 档位 | 说明 |
|---|---|---|
| `workspace:read`、`workspace:write`、`clipboard` | standard | 受限子进程 |
| `network`、`desktop`、`mobile`、`process`、`secrets` | trusted | 更大的本机权限，只安装可信包 |

插件使用 Ed25519 签名。加载器会验签、把包复制到应用数据目录，并在加载时再次
验证副本。不要把签名私钥提交到仓库。

## 连接器

连接器用声明式清单描述 HTTP API：base URL、认证、操作、输入字段、分页、重试和
限流。连接器不执行任意代码。

`connector.manifest.json`：

```json
{
  "schemaVersion": 1,
  "id": "acme.crm",
  "name": "Acme CRM",
  "version": "1.0.0",
  "baseUrl": "https://api.example.com",
  "auth": { "type": "bearer", "tokenSecret": "crm-token" },
  "permissions": ["network", "secrets"],
  "operations": [
    {
      "id": "listContacts",
      "method": "GET",
      "path": "/v1/contacts",
      "input": [
        { "name": "limit", "type": "number" },
        { "name": "query", "type": "string" }
      ],
      "pagination": {
        "mode": "page",
        "pageParam": "page",
        "limitParam": "limit",
        "maxPages": 20
      },
      "retry": { "attempts": 3, "backoffMs": 500 },
      "rateLimitPerMinute": 120
    }
  ]
}
```

SDK 可以用类型检查生成同样的清单：

```ts
import {
  bearerAuth,
  defineConnector,
  defineOperation,
  defineOperationInput,
} from '@dingbantongshi/connector-sdk';

export default defineConnector({
  schemaVersion: 1,
  id: 'acme.crm',
  name: 'Acme CRM',
  version: '1.0.0',
  baseUrl: 'https://api.example.com',
  auth: bearerAuth('crm-token'),
  permissions: ['network', 'secrets'],
  operations: [
    defineOperation({
      id: 'listContacts',
      method: 'GET',
      path: '/v1/contacts',
      input: [defineOperationInput({ name: 'limit', type: 'number' })],
      pagination: { mode: 'page', pageParam: 'page', limitParam: 'limit', maxPages: 20 },
    }),
  ],
});
```

把清单放到 `DINGBANTONGSHI_CONNECTOR_DIRS` 指定的目录（多个目录使用系统路径
分隔符），然后在流程中使用 `integration.connector` 节点：

```json
{
  "type": "integration.connector",
  "params": {
    "connectorId": "acme.crm",
    "operationId": "listContacts",
    "input": "{\"limit\":20}",
    "output": "contacts"
  }
}
```

清单只保存密钥**名称**，不保存密钥值；运行时从本机加密保险库读取。完整契约见
[docs/connector-contract.md](docs/connector-contract.md)，示例见
[hello-connector](examples/hello-connector/README.md)。

## 仓库结构

| 路径 | 内容 |
|---|---|
| `apps/desktop` | Tauri 2 桌面壳、React 设计器和本地运行时 |
| `apps/cloud-api` | 自托管云 API：租户、许可证、摘要、证据、SSO/SCIM |
| `apps/customer-console` | 企业控制台，服务路径 `/console` |
| `apps/platform-admin` | 平台运营后台，服务路径 `/admin` |
| `apps/website` | 静态官网：首页、价格、模板和线索表单 |
| `apps/unattended-service` | 无人值守运行的 Windows 服务宿主 |
| `packages/workflow-schema` | 工作流 DSL、节点 Schema 和校验 |
| `packages/workflow-engine` | 执行引擎、变量、循环、重试和恢复 |
| `packages/business-actions` | 内置动作卡片和参数定义 |
| `packages/plugin-*` | 插件契约、加载器、运行时和 SDK |
| `packages/connector-*` | 连接器契约、HTTP 运行时和 SDK |
| `packages/cloud-domain` | 云许可证、内容签名和共享领域类型 |
| `packages/local-scheduler`、`packages/run-store`、`packages/recorder-core`、`packages/execution-logger`、`packages/python-worker-client` | 本地运行时服务 |
| `workers/browser-worker` | Playwright 浏览器自动化 |
| `workers/desktop-worker` | Windows UIA、OCR 和图像兜底 |
| `workers/mobile-worker` | Android ADB 自动化 |
| `workers/data-worker` | Excel、CSV、数据库、文件和压缩包 |
| `workers/ocr-worker` | OCR 兜底 |
| `workers/script-sandbox` | 代码沙箱 Rust sidecar |
| `examples/hello-plugin` | 自定义节点和插件示例 |
| `examples/hello-connector` | HTTP 连接器示例 |
| `docs` | ADR、安全、云端运维和扩展文档 |

## 技术栈

| 层次 | 技术 |
|---|---|
| 桌面壳 | Tauri 2（Rust） |
| 界面 | React 18、Ant Design、React Flow |
| 核心 | TypeScript 5、Node.js 20 |
| 自动化 | Playwright、Windows UIA、OCR、Android ADB |
| 数据 | Python 3.12、openpyxl、pandas |
| 云端 | Node.js HTTP API、PostgreSQL、S3 兼容存储、Ed25519 |
| 构建与测试 | pnpm、Turborepo、Vite、Vitest、pytest、Cargo |

## 开发

安装依赖、启动桌面客户端并运行检查：

```powershell
pnpm install
pnpm --filter @dingbantongshi/desktop tauri:dev

pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm i18n:check
pnpm secretlint
pnpm audit --audit-level high
```

Python 和 Rust 检查：

```powershell
.\.venv\Scripts\python -m pytest
.\.venv\Scripts\python -m ruff check workers/desktop-worker workers/data-worker workers/ocr-worker
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --lib --locked
cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --locked
```

浏览器矩阵有独立的端到端测试：

```powershell
pnpm --filter @dingbantongshi/browser-worker test:e2e
```

完整环境搭建、各应用启动命令和排障见
[docs/development.zh-CN.md](docs/development.zh-CN.md)。

## 部署

云 API 和控制台是可选的自托管组件：

```powershell
pnpm build
pnpm --filter @dingbantongshi/cloud-api start
```

生产环境设置 `NODE_ENV=production`、`DINGBANTONGSHI_ADMIN_PASSWORD`、
`DATABASE_URL`、`LICENSE_PRIVATE_KEY`、`LICENSE_PUBLIC_KEY` 和
`AUTH_SECRET`，并把 API 放在 HTTPS 反向代理后。PostgreSQL、S3 证据存储、
企业控制台和平台后台的部署步骤见
[docs/deployment.zh-CN.md](docs/deployment.zh-CN.md)。

## 打包

构建 Windows 运行时、NSIS 安装包、签名和官网发布元数据：

```powershell
.\scripts\prepare-pilot-runtime.ps1 -IncludeOcr
.\scripts\build-installer.ps1
signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /a <installer.exe>
.\scripts\release.ps1 -SkipBuild
```

安装包输出到 `apps/desktop/src-tauri/target/release/bundle/nsis/`。运行时内容、
签名、自动更新、干净虚拟机验证和发布闸门见
[docs/packaging.zh-CN.md](docs/packaging.zh-CN.md)。

## 文档

| 文档 | 内容 |
|---|---|
| [开发指南](docs/development.zh-CN.md) | 本地环境、各应用命令、测试和排障 |
| [部署指南](docs/deployment.zh-CN.md) | 云 API、PostgreSQL、TLS、控制台和备份 |
| [打包指南](docs/packaging.zh-CN.md) | 运行时、NSIS 安装包、签名、更新和发布 |
| [插件安全](docs/plugin-security.md) | 清单、签名、权限和沙箱 |
| [连接器契约](docs/connector-contract.md) | 认证、操作、分页和版本化 |
| [威胁模型](docs/threat-model.md) | 资产、信任边界和缓解措施 |
| [许可证](docs/licensing.md) | 租户套餐、功能门禁和私有化许可证 |
| [插件市场](docs/marketplace.md) | 插件与连接器的审核、发布和吊销 |
| [云 API](apps/cloud-api/API.md) | HTTP API 参考 |
| [发布清单](docs/release-checklist.md) | 构建、签名、云端和回滚闸门 |
| [节点生命周期](docs/node-lifecycle.md) | 弃用、迁移和 Schema 变更 |
| [开源决策](docs/open-source.md) | 许可证、公开范围和贡献模式 |
| [ADR](docs/adr/README.md) | 架构决策记录 |
| [路线图](ROADMAP.md) | 开源和核心工程优先级 |

## 参与贡献

欢迎贡献。请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 和
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

### 社区交流

扫码加入 QQ 群「顶班同事」（群号：921122091）：

<a href="docs/community/qq-group.png"><img src="docs/community/qq-group.png" alt="顶班同事 QQ 群二维码" width="320"></a>

- 使用 Issue 模板报告缺陷或提出功能建议。
- 每个提交都要用 `git commit -s` 签署 Developer Certificate of Origin。
- 提交 PR 前运行 `pnpm lint`、`pnpm typecheck` 和 `pnpm test`。
- 扩展清单要保持向后兼容，并记录破坏性变更。
- 不要提交客户数据、凭证或未脱敏的截图。

## 安全

发现安全漏洞时不要开公开 Issue。请按照 [SECURITY.md](SECURITY.md) 使用 GitHub
私有安全公告流程。

顶班同事会执行浏览器、桌面和移动自动化。请只在你有权操作的系统上使用；不得用于
窃取凭证、绕过访问控制、传播恶意软件或进行未经授权的大规模自动化。

## 许可证

桌面端、Worker、SDK、云 API、企业控制台、平台后台和官网均采用 Apache-2.0。
见 [LICENSE](LICENSE)、[NOTICE](NOTICE) 和
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

DingBanTongShi 名称、Logo 和视觉标识不在 Apache-2.0 授权范围内。
