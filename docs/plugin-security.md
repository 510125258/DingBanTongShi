# 代码节点与插件权限边界

## 当前状态

顶班同事目前公开的扩展入口是三种代码节点：JavaScript、Python 和 PowerShell。插件契约由 [`packages/plugin-contract`](../packages/plugin-contract/src/index.ts) 定义，开发者 SDK 在 [`packages/plugin-sdk`](../packages/plugin-sdk/src/index.ts)，插件包加载器和 Ed25519 签名验证由 [`packages/plugin-loader`](../packages/plugin-loader/src/index.ts) 提供；插件动作运行时由 [`packages/plugin-runtime`](../packages/plugin-runtime/src/index.ts) 提供，在验签后启动独立子进程执行。完整示例见 [`examples/hello-plugin`](../examples/hello-plugin)。安装确认 UI、市场和在线审核仍在路线图中。

## 代码节点权限档位

| 档位 | JavaScript | Python / PowerShell | 密钥变量 |
|---|---|---|---|
| `standard`（默认） | 在 `node:vm` 上下文中运行，没有 `require`、`process`、`fetch`、定时器和宿主函数；只能读取 `input`、非密钥变量和受限 `console` | 在临时工作目录运行，使用净化环境变量和工作目录；仍能访问文件系统和网络 | 从 `variables` 中移除 |
| `trusted` | 保留完整 Node 宿主能力，包括 `require` 和 `process` | 继承完整进程环境和宿主能力 | 可见 |

`standard` 的目标是防止误用和密钥泄露，不是操作系统级沙箱。Python/PowerShell 本质上是宿主进程，当前无法阻止它们读取文件、访问网络或启动子进程；需要强隔离的场景必须使用 `trusted` 并配合操作系统账户、网络策略或虚拟机。

## JavaScript 沙箱

- 使用 `vm.createContext`，关闭字符串代码生成和 WebAssembly。
- 沙箱内不注入宿主 `require`、`process`、`fetch`、`setTimeout` 或文件系统 API。
- `input` 和 `variables` 通过 JSON 注入；`standard` 档位在引擎侧先移除 `secretRef` 变量。
- 进程级超时仍由 ScriptRunner 通过终止子进程执行；`vm` 自带超时只能约束同步执行。
- `standard` 不适合需要异步等待、第三方 npm 包或网络请求的代码；这些场景显式选择 `trusted`。

## 插件清单契约

公开插件必须提供 `plugin.manifest.json`：

```json
{
  "schemaVersion": 1,
  "id": "acme.invoice-helper",
  "name": "Invoice Helper",
  "version": "1.2.0",
  "entry": "dist/index.mjs",
  "permissions": ["workspace:read", "workspace:write"],
  "minClientVersion": "1.0.0"
}
```

权限：

- `workspace:read` / `workspace:write`：只访问插件工作目录。
- `network`：访问网络。
- `clipboard`：读写剪贴板。
- `desktop` / `mobile`：调用桌面或移动自动化能力。
- `process`：启动子进程。
- `secrets`：读取密钥变量。

插件还可以在清单的 `nodes` 中声明自定义画布节点。每个节点引用一个 `actionId`，并声明 `fields`（字段名、控件类型、是否必填、选项）和可选 `output`。设计器会把自定义节点加入动作面板，属性面板按字段动态渲染；工作流保存时编译成 `code.pluginAction`，运行时仍走插件动作子进程。没有对应启用动作的节点不会出现在面板中。完整示例见 [`examples/hello-plugin`](../examples/hello-plugin)。

`pluginPermissionProfile()` 将 `network`、`desktop`、`mobile`、`process` 和 `secrets` 映射为 `trusted`，仅工作区权限映射为 `standard`。加载器已校验 manifest 和签名；客户端版本检查、权限展示和安装审核 UI 尚未接入，未实现这些步骤前，不要在生产环境加载第三方插件包。

## 插件包与签名

插件目录必须包含：

- `plugin.manifest.json`：清单。
- 入口文件和资源：例如 `dist/index.mjs`。
- `plugin.signature.json`：签名文件，由发布者私钥生成。

签名覆盖“清单 + 所有文件 SHA-256”的规范化 JSON，因此修改入口、添加文件或替换清单都会导致验证失败。加载器默认要求签名、拒绝未知文件、符号链接和 `node_modules`，并核对可信公钥表。

```bash
pnpm --filter @dingbantongshi/plugin-loader build

# 用发布者私钥签名
node packages/plugin-loader/bin/plugin-tool.mjs sign ./my-plugin   --key ./signing-private.pem --key-id acme-release-2026

# 用可信公钥表验证
node packages/plugin-loader/bin/plugin-tool.mjs verify ./my-plugin   --trusted ./trusted-keys.json
```

`trusted-keys.json` 格式：

```json
{
  "acme-release-2026": "-----BEGIN PUBLIC KEY-----\n..."
}
```

只有本地开发可以通过 `allowUnsigned: true` 加载缺少签名的包；已有的无效签名不会被该选项绕过。生产环境必须使用可信公钥、HTTPS 分发、签名私钥隔离，并记录安装/升级审计。

## 安装与权限确认

桌面端“设置 → 插件”提供安装管理：

1. 先添加发布者公钥：公钥 ID 必须与 `plugin.signature.json` 的 `keyId` 一致。
2. 选择插件目录安装；管理器使用加载器验签，通过后复制到应用数据目录 `plugins/<id>/<version>`。
3. 列表展示插件 ID、版本、权限档位、权限列表、签名状态和启用状态。
4. 支持启用/禁用、卸载；禁用后该插件目录不会传给 Runner。
5. Runner 通过应用数据目录下的 `plugins/registry.json` 读取可信公钥和已启用插件。

插件文件不会从原目录直接运行；安装时复制并重新验证副本。未签名或签名无效的插件不会安装。市场审核、在线吊销和自动更新仍未实现。

## 发布与审核要求

1. 插件 ID、版本和入口路径必须通过 `validatePluginManifest`。
2. 插件包需要内容哈希和发布者签名；客户端只加载受信任的公钥签名包。
3. `trusted` 权限必须逐项展示给安装者，并记录审计事件。
4. 插件升级需要重新审核权限差异；新增高风险权限必须重新确认。
5. 插件市场应支持下架、吊销和版本回滚。

## 已知限制

- Windows 标准档 Python/PowerShell 由原生助手运行在 AppContainer + Job Object 中：无网络能力，仅授权工作目录和运行时只读路径，用户目录与网络访问被阻断。
- JavaScript `vm` 不是安全边界，恶意代码仍应视为不可信；高安全场景使用隔离账户或虚拟机。
- 插件加载器、签名验证、子进程动作运行时和安装/启用/卸载/权限展示 UI 已实现；市场审核、在线吊销和自动更新仍未实现。
