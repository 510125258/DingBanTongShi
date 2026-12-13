# 插件市场与连接器注册表

插件市场负责审核、发布和在线吊销；连接器注册表负责连接器清单审核，模板库提供可直接安装的官方连接器模板。

## 插件市场

### 提交

企业 Owner/Admin 调用 `POST /v1/org/marketplace/plugins` 提交插件版本，平台管理员也可以调用 `POST /v1/admin/marketplace/plugins` 导入。请求体：

```json
{
  "manifest": {
    "schemaVersion": 1,
    "id": "acme.invoice-helper",
    "name": "发票助手",
    "version": "1.0.0",
    "entry": "index.mjs",
    "permissions": ["workspace:read"]
  },
  "files": {
    "index.mjs": "<sha256 of index.mjs>"
  },
  "package": {
    "downloadUrl": "https://packages.example.com/acme-invoice-1.0.0.zip",
    "sha256": "<sha256 of the zip>",
    "signature": {
      "schemaVersion": 1,
      "algorithm": "ed25519",
      "keyId": "acme-release",
      "publicKey": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----\n",
      "signature": "<base64url>"
    }
  }
}
```

云端会：

1. 用 `@dingbantongshi/plugin-contract` 校验 manifest。
2. 校验文件相对路径和每个文件的 SHA-256。
3. 用发布者公钥验证 Ed25519 签名，签名原文为规范化 JSON `{ manifest, files }`。
4. 保存 `descriptorSha256`，状态置为 `pending`。

客户端下载 zip 后仍应使用本机可信公钥重新验证 `plugin.signature.json`，云端审核不能替代本地信任链。

### 审核与发布

- `GET /v1/admin/marketplace/plugins`：平台管理员查看全部提交。
- `POST /v1/admin/marketplace/plugins/:id/review`：`{ "decision": "approve" | "reject", "note": "…" }`。
- `GET /v1/marketplace/plugins`：只返回 `approved` 的公开条目。
- `GET /v1/org/marketplace/plugins`：返回公开条目和企业自己的提交。

### 在线吊销

- `POST /v1/admin/marketplace/plugins/:id/revoke`：`{ "reason": "…", "version": "1.0.0" }`，`version` 传 `*` 表示吊销该插件全部版本。
- 吊销后条目从公开市场移除，并写入吊销记录。
- `GET /v1/marketplace/revocations` 返回签名吊销列表：

```json
{
  "payload": {
    "schemaVersion": 1,
    "generatedAt": "…",
    "plugins": [
      { "pluginId": "acme.invoice-helper", "version": "1.0.0", "reason": "…", "revokedAt": "…" }
    ],
    "connectors": []
  },
  "sha256": "…",
  "signature": "<base64url>"
}
```

签名使用云端 Ed25519 内容密钥，公钥来自 `GET /v1/meta/keys` 的 `contentPublicKey`。

桌面端在「设置 → 插件」中填写云端地址并点击「同步在线吊销」。客户端先验证吊销列表签名，再通过 `plugin_apply_revocations` 写入本地注册表：命中版本的插件立即停用，且不能重新启用；安装时也会拒绝已吊销版本。

## 连接器注册表与模板库

### 提交与审核

- `POST /v1/org/marketplace/connectors`：企业提交 `{ "kind": "connector", "manifest": {…}, "publisher": {…}, "tags": ["…"] }`。`publisher` 是 Ed25519 签名，签名原文为不含 `signature` 字段的规范化 manifest；企业提交必须携带，平台官方发布由服务端自动签名。
- `POST /v1/admin/marketplace/connectors`：平台直接发布官方连接器或模板（`kind` 为 `connector` / `template`，默认直接 `approved`）。
- `POST /v1/admin/marketplace/connectors/:id/review`：审核企业提交。
- `GET /v1/marketplace/connectors`：已审核连接器。
- `GET /v1/marketplace/connector-templates`：已审核模板。
- `GET /v1/org/marketplace/connectors`：公开条目和企业自己的提交。

清单通过 `@dingbantongshi/connector-contract` 校验；拒绝绝对 URL、缺失 `network`/`secrets` 权限、重复操作 ID、非法分页等。

### 使用模板

模板条目包含完整 manifest 和平台发布者签名。客户端从 `GET /v1/marketplace/connector-templates` 取得后，可调用 `ConnectorRuntime.installManifest(manifest, { publisher, trustedKeys })` 验证签名并安装；也可以写入 `connector.manifest.json` 后通过 `DINGBANTONGSHI_CONNECTOR_DIRS` 加载。

桌面端「设置 → 插件与连接器市场」会列出已审核条目。安装连接器前先验证发布者签名，再写入应用数据目录的 `connectors/<id>/connector.manifest.json`，运行器通过 `DINGBANTONGSHI_CONNECTOR_DIRS` 自动加载。官方模板使用 `dingbantongshi-marketplace` 密钥，客户端用 `/v1/meta/keys` 的 `contentPublicKey` 校验。

内置官方模板：

- `github.issues`：列出仓库 Issue，分页聚合。
- `slack.messages`：向 Slack 频道发送消息。
- `webhook.generic`：向自定义 Webhook 发送 JSON。

### 吊销

连接器与插件共用 `POST /v1/admin/marketplace/connectors/:id/revoke` 和 `/v1/marketplace/revocations` 的 `connectors` 数组。

## 运营后台

平台运营后台新增两个页签：

- **插件市场**：导入提交、审核、吊销、查看吊销记录。
- **连接器注册表**：发布官方连接器/模板、审核企业提交、吊销。

## 插件升级

桌面端插件列表支持「升级」：选择新版本目录后，管理器重新验签并比较权限差异。若新版本新增权限，必须再次确认后才覆盖旧版本；升级成功后旧版本目录被清理。已吊销版本不能安装或升级。

## 发布者账号与分成账本

平台管理员可创建发布者账号并设置分成比例。插件提交可绑定 `publisherId` 和 `priceCents`；公开下载接口会记录一条分成账本：

- `publisherAmountCents`：价格 × 发布者分成比例。
- `platformAmountCents`：剩余平台分成。
- `settledAt`：管理员结算后写入。

`POST /v1/admin/publishers/:id/settle` 只标记账本，不调用支付通道；实际打款、发票和税务在系统边界外。发布者暂停后，其插件下载接口返回 409。

## 仍待补齐

- 插件一键下载、解压与信任公钥写入的一体化安装。
- 自动构建、包托管与真实支付/发票通道。
- 行业连接器扩展、评分与推荐。
