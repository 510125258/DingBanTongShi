# 连接器契约与版本化

`@dingbantongshi/connector-contract` 定义第三方系统连接器的清单格式、认证类型、操作描述和版本兼容规则；`@dingbantongshi/connector-sdk` 提供 `defineConnector`、`defineOperation` 和认证辅助函数；`@dingbantongshi/connector-runtime` 负责安装清单并执行 HTTP 操作。完整示例见 [`examples/hello-connector`](../examples/hello-connector)。

## 清单示例

```json
{
  "schemaVersion": 1,
  "id": "acme.crm",
  "name": "Acme CRM",
  "version": "1.2.0",
  "baseUrl": "https://api.example.com",
  "auth": { "type": "bearer", "tokenSecret": "crm-token" },
  "permissions": ["network", "secrets"],
  "minClientVersion": "1.0.0",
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

## 认证

- `none`
- `basic`：`usernameSecret`、`passwordSecret`
- `bearer`：`tokenSecret`
- `apiKey`：`in`（header/query）、`name`、`secret`
- `oauth2`：`tokenUrl`、`clientIdSecret`、`clientSecretSecret`、可选 `scopes` 与 `refreshTokenSecret`。配置 refresh token 后运行时使用 refresh grant；响应返回新 refresh token 时会在内存轮换，并在密钥提供者支持 `set` 时写回本机密钥库。

清单只保存**密钥名称**，不保存密钥值。使用认证的连接器必须声明 `secrets` 权限；所有连接器必须声明 `network` 权限。

## 操作

每个操作包含：

- 唯一 `id` 和 HTTP `method`
- 以 `/` 开头的相对 `path`，不能是绝对 URL
- 可选 `headers`、`body`（`none` / `json` / `form`）
- 输入字段名称、类型和是否必填
- 分页：`none` / `page` / `cursor`，以及参数名和最大页数
- 重试次数/退避、每分钟限流

## 版本化

- `version` 使用 semver。
- `minClientVersion` 用于阻止旧客户端加载不兼容连接器。
- `connectorVersionMeets(actual, required)` 比较 major/minor/patch。
- 操作可标记 `deprecated`：`since`、`message`、可选 `replacement`。
- `activeConnectorOperations()` 过滤弃用操作；`connectorOperation()` 按 ID 查询。

## 校验

`validateConnectorManifest(input)` 返回：

```ts
{ valid: boolean, errors: string[], manifest?: ConnectorManifest }
```

会拒绝非法 ID/版本、非 HTTP baseUrl、缺失 network/secrets 权限、重复操作 ID、绝对路径、缺失分页参数和非法重试/限流配置。

## HTTP 执行运行时

`ConnectorRuntime` 从目录读取 `connector.manifest.json`，校验后按连接器 ID 和操作 ID 执行：

- 认证：basic、bearer、API key（header/query）、OAuth2 client credentials（带令牌缓存）。
- 请求：路径参数替换、GET/DELETE 查询参数、JSON/form 请求体、自定义请求头。
- 分页：`page` 和 `cursor` 两种模式聚合结果，输出 `pages`。
- 可靠性：5xx/429/网络错误按操作配置重试和退避；每分钟限流；请求超时。
- 密钥：清单只引用密钥名称，运行时通过密钥提供者读取；缺少密钥时直接失败。

工作流使用 `integration.connector` 节点调用：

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

运行器通过 `DINGBANTONGSHI_CONNECTOR_DIRS`（多个目录使用系统路径分隔符）安装连接器，并复用本机加密密钥库读取认证密钥。

## 分发与安装

- 连接器清单可以随内部工件库、压缩包或企业软件仓库分发。
- 客户端通过 `DINGBANTONGSHI_CONNECTOR_DIRS` 加载本地目录，或调用 `ConnectorRuntime.installManifest(manifest)` 安装。
- 清单通过 HTTPS 传输，并在加载时校验 schema、ID、版本和操作定义。
- 部署方可以维护自己的禁用清单；发布者签名和自动更新仍在路线图中。

## 待补

- 连接器属性面板中的操作浏览器和输入表单生成。
- 发布者签名与自动化构建；当前连接器清单以 HTTPS 传输和加载时校验为主。
