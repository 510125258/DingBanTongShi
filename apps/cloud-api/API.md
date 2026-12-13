#顶班同事Cloud API v1

Base URL（本地开发）：`http://127.0.0.1:8788`

云端保存企业、成员、设备、许可证、签名内容、运行摘要和审计；运行证据附件为可选项，默认不开启自动上传。**不保存业务文件、密码或完整日志。**

## 认证

- `POST /v1/auth/login` 获取 access token 和 refresh token。
- `POST /v1/auth/activate` 使用激活码注册设备，返回设备 token、refresh token 和 Ed25519 许可证 token。
- `POST /v1/auth/refresh` 使用 refresh token 换取新的 access/refresh token。
- `POST /v1/auth/set-password` 用一次性 setup token 设置初始密码（平台创建企业/邀请成员时返回）。
- 除健康检查、公钥、登录、刷新、激活和设置密码外，所有接口需要 `Authorization: Bearer <access token>`。
- access token 默认 12 小时有效，refresh token 默认 30 天有效；refresh token 不能访问业务接口。
- 同一 IP + 邮箱连续 5 次登录失败后，15 分钟内返回 429。
- 带 `deviceId` 的 token 是设备会话，权限固定为 member：只能读授权、同步内容和上传摘要，不能管理企业。
- 账号设置 `totpSecret` 后必须提交 `totpCode`。平台管理员可通过 `DINGBANTONGSHI_ADMIN_TOTP_SECRET` 启用双因素。

开发/测试 seed 账号：

| 角色 | 邮箱 | 密码 |
|---|---|---|
| 平台管理员 | `admin@dingbantongshi.dev` | `DingBanTongShi!2026` |
| 企业 Owner | `owner@yunfan.example` | `Yunfan!2026` |
| 企业成员 | `member@yunfan.example` | `Member!2026` |

这些账号只用于本地开发。`NODE_ENV=production` 时必须设置
`DINGBANTONGSHI_ADMIN_PASSWORD`，否则首次 seed 会失败。

## 公共接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 健康检查 |
| GET | `/v1/meta/keys` | 许可证与内容签名公钥 |
| POST | `/v1/auth/login` | 登录，body `{email,password,deviceId?,totpCode?}` |
| POST | `/v1/auth/refresh` | 刷新，body `{refreshToken}` |
| POST | `/v1/auth/set-password` | 设置邀请账号初始密码，body `{token,password}`；密码至少 10 位 |
| POST | `/v1/auth/activate` | 激活，body `{activationCode,deviceName,deviceId?,version?}` |
| POST | `/v1/public/leads` | 官网线索表单，限流 10 次/分钟 |
| POST | `/v1/public/download-events` | 下载点击事件，限流 60 次/分钟 |

`login` 成功返回：

```json
{
  "token": "access-token",
  "refreshToken": "refresh-token",
  "expiresIn": 43200,
  "user": {},
  "tenant": {},
  "license": {}
}
```

需要双因素但未提交验证码时返回 `{ "mfaRequired": true, "email": "..." }`（HTTP 200），客户端应提示输入 6 位动态验证码后重新提交。验证码错误返回 401。

`activate` 返回：

```json
{
  "token": "access-token",
  "refreshToken": "refresh-token",
  "expiresIn": 43200,
  "licenseToken": "…",
  "publicKey": "-----BEGIN PUBLIC KEY-----…",
  "tenant": {},
  "license": {},
  "device": {}
}
```

## 客户端 / 企业接口

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/v1/me` | 登录 | 当前用户、企业、许可证 |
| GET | `/v1/license/status` | 登录 | 许可证状态、设备状态、是否允许执行 |
| GET | `/v1/org/summary` | `org:read` | 企业概览 |
| GET | `/v1/org/members` | `org:read` | 成员列表 |
| POST | `/v1/org/members/invite` | `member:invite` | 邀请成员 |
| GET | `/v1/org/devices` | `org:read` | 设备列表 |
| POST | `/v1/org/devices/:id/approve` | `device:approve` | 批准设备 |
| POST | `/v1/org/devices/:id/unbind` | `device:approve` | 解绑设备 |
| GET | `/v1/org/summaries` | `summary:read` | 运行摘要 |
| GET | `/v1/org/audit` | `member:invite` | 企业审计（仅 Owner/管理员） |
| GET | `/v1/org/content` | `org:read` | 企业可用内容 |
| POST | `/v1/org/content` | `content:publish` | 发布企业内容 |
| POST | `/v1/summaries` | `summary:upload` | 上传摘要，支持批量与幂等 |
| POST | `/v1/client/artifacts` | `summary:upload` | 上传运行证据附件（失败截图/诊断包，≤5MB） |
| GET | `/v1/org/summaries/:id/artifacts` | `summary:read` | 摘要附件列表 |
| GET | `/v1/org/artifacts` | `summary:read` | 企业运行证据附件列表（最近 500 条） |
| GET | `/v1/org/artifacts/:id` | `summary:read` | 下载附件内容 |
| POST | `/v1/client/session` | `summary:upload` | 记录一次客户端启动会话，body `{sessionId,version?}` |
| POST | `/v1/client/crashes` | `summary:upload` | 上传崩溃元数据（不含消息/堆栈），body `{crashes:[...]}` |
| GET | `/v1/content/manifest?since=` | `org:read` | 签名内容清单 |
| GET | `/v1/content/:id` | `org:read` | 内容详情 |
| GET | `/v1/notifications/poll?since=` | `org:read` | 轮询授权/内容变更 |
| GET | `/v1/client/drafts?since=` | `draft:read` | 企业流程草稿列表（含 payload） |
| GET | `/v1/client/drafts/stream` | `draft:read` | SSE 草稿更新流，事件类型 `draft.updated` |
| PUT | `/v1/client/drafts/:id` | `draft:write` | 乐观锁上传草稿，body `{name,payload,baseVersion}`；版本冲突返回 409 和当前草稿 |

摘要上传只接受以下字段，其他字段会被丢弃：

```json
{
  "summaries": [{
    "id": "run-123",
    "taskId": "task-1",
    "taskName": "每日对账",
    "status": "success",
    "startedAt": "2026-12-07T09:00:00.000Z",
    "durationMs": 18400,
    "trigger": "schedule",
    "errorCode": null
  }]
}
```

返回 `{accepted, duplicates}`。相同 `id` 重复上传不会重复入库。

运行证据附件接受 JSON：

```json
{
  "summaryId": "run-123",
  "kind": "screenshot",
  "filename": "failure.png",
  "contentType": "image/png",
  "data": "<base64>"
}
```

- `kind`：`screenshot` / `diagnostic` / `other`；`contentType` 仅允许 png、jpeg、webp、zip、json、纯文本。
- 附件上限 5MB；服务端校验设备、租户和摘要归属，按租户隔离存储。
- 附件内容默认写入 `DINGBANTONGSHI_ARTIFACT_DIR`（默认 `.data/artifacts`），元数据写入 `dingbantongshi_artifacts` 表并启用 RLS。

崩溃上传只接受以下元数据，`message`、`stack` 等字段会被丢弃：

```json
{
  "crashes": [{
    "id": "crash-20261207-100000-123",
    "source": "frontend",
    "version": "1.0.0-rc.1",
    "occurredAt": "2026-12-07T10:00:00.000Z",
    "errorCode": "WEBVIEW_ERROR"
  }]
}
```

服务端记录 `tenantId`、`deviceId` 和 `receivedAt`。`/v1/admin/metrics` 返回最近 7 天
`clientSessions7d`、`crashReports7d` 和 `crashRate = 崩溃数 / 启动会话数`，以及
`runs7d`、`failedRuns7d`、`successRate7d` 供试点评估。崩溃率是近似值，同一会话多次崩溃会重复计数。

## 平台后台接口

需要 `platform_admin`。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/v1/admin/overview` | 平台概览 |
| GET/POST | `/v1/admin/tenants` | 企业列表 / 创建企业并签发许可证 |
| POST | `/v1/admin/tenants/:id/suspend` | 暂停企业 |
| POST | `/v1/admin/tenants/:id/resume` | 恢复企业 |
| GET | `/v1/admin/licenses` | 许可证列表 |
| POST | `/v1/admin/licenses/:id/revoke` | 撤销许可证 |
| POST | `/v1/admin/licenses/:id/renew` | 续期/恢复 |
| GET | `/v1/admin/devices` | 全局设备 |
| POST | `/v1/admin/devices/:id/approve` | 批准设备 |
| POST | `/v1/admin/devices/:id/unbind` | 强制解绑 |
| GET/POST | `/v1/admin/content` | 官方内容列表/发布 |
| GET | `/v1/admin/leads` | 官网线索 |
| GET | `/v1/admin/downloads` | 下载事件 |
| GET | `/v1/admin/audit` | 平台审计 |

创建企业 body：

```json
{
  "name": "示例企业",
  "ownerName": "张三",
  "ownerEmail": "owner@example.com",
  "plan": "professional",
  "seats": 10,
  "expiresAt": "2027-12-07T23:59:59.000Z"
}
```

返回 `{tenant, owner, license, passwordSetupToken}`。`license.activationCode` 交给客户激活；`passwordSetupToken` 是 7 天有效的一次性 token，客户通过 `POST /v1/auth/set-password` 设置 Owner 初始密码。邀请成员的响应也包含 `passwordSetupToken`。

`set-password` 成功后 token 立即失效；重复使用返回 401。设置密码前，邀请账号无法登录。

## 许可证与签名

- 许可证 token 使用 Ed25519 签名，claims 包含 `licenseId`、`tenantId`、`plan`、`seats`、`deviceId`、`expiresAt`、`graceDays`、`scopes`。
- 客户端必须用 `/v1/meta/keys` 的公钥校验，签名失败拒绝执行。
- 许可证到期后进入宽限期；宽限期结束或撤销后 `executionAllowed=false`。
- 内容包签名覆盖除 `signature`、`sha256` 外的全部字段；客户端使用 `verifyContentRecord` 校验。
- 签名失败、租户不匹配或设备未批准时，客户端应拒绝执行并提示。

## 证据自动脱敏

- 上传 `application/json` 或 `text/plain` 证据时，服务端自动脱敏邮箱、手机号、身份证号、Bearer Token 和 token/secret/password 字段；JSON 按字段名识别敏感键。
- 脱敏后的内容才写入对象存储，元数据标记 `redaction=redacted`、`redactedBy=auto`，并记录命中的规则。
- 设置 `DINGBANTONGSHI_ARTIFACT_OCR=1` 且 OCR Worker 可用时，截图会先 OCR，命中邮箱/手机号/身份证/Bearer/凭据字段的文本框用黑块覆盖后再存储；OCR 失败时标记 `pending`，保留人工脱敏。
- 自动脱敏规则命中和 OCR 结果写入审计事件。

## 补偿队列项

- 创建队列项时可传 `compensation` 对象；条目进入 `dead_letter` 时自动在同一队列创建补偿项，引用为 `compensation:<原引用>`，幂等键为 `compensation:<原条目 id>`。
- `POST /v1/org/queue-items/:id/compensate` 可对 `failed` / `cancelled` / `dead_letter` 条目手动生成补偿项。
- 补偿项创建后原条目返回 `compensationItemId` 和 `compensatedAt`。

## 机器人版本与并发

- `POST /v1/org/robots/:id/policy`：设置 `targetVersion` 和 `maxConcurrency`（1–16）。
- 机器人注册/自检响应返回 `updateRequired`；无人值守代理检测到目标版本不一致时停止领取队列项，并在配置 `autoUpdate=true` 且提供 `updateCommand` 时执行本地升级命令。
- 队列领取会检查机器人未过期 lease 数量，达到 `maxConcurrency` 返回 204。

## 远程运维授权

- `POST /v1/org/robots/:id/remote-sessions`：申请远程会话（原因、TTL）；租户默认要求审批。
- `POST /v1/org/remote-sessions/:id/approve` / `end`：审批和结束，所有状态变化写入审计。
- `GET /v1/org/remote-sessions`：列出会话并自动标记过期。
- 租户可通过 `remoteOpsRequireApproval` 关闭强制审批。

## 调度锁与灾备演练

- `POST /v1/org/scheduler/locks/:key/acquire|renew|release`，请求体 `{ ownerId, ttlMs }`；同一租户同一 key 同时只能由一个 owner 持有。
- `GET /v1/org/scheduler/locks` 列出未过期锁。
- `POST /v1/admin/backup/drill` 在内存中恢复当前快照并校验主要集合条目数量，返回 `{ ok, durationMs, counts, mismatches }`，不触碰线上数据。

## 分布式 trace

- 所有请求返回 `X-顶班同事-Trace-Id`；客户端也可通过同名请求头传入上游 trace。
- 队列项和运行摘要支持 `traceId` 字段，用于把云端请求、队列消费和运行结果串起来。
- 运行摘要上传时可携带 `traceId`；未提供时使用当前请求的 trace id。

## 许可证功能门禁

- 许可证包含 `features`；激活 token 和 `/v1/me` 返回该列表。
- `POST /v1/admin/licenses/:id/features`：设置 `cloud.queue`、`cloud.robots`、`sso`、`scim`、`slo`、`audit.export`、`remoteOps`、`marketplace.publish`、`connectors.registry` 等功能。
- SSO/SCIM/SLO/审计导出/远程运维/市场提交按功能门禁；平台管理员不受租户许可证限制。
- 私有部署可用 `DINGBANTONGSHI_DEPLOYMENT_LICENSE` + `DINGBANTONGSHI_DEPLOYMENT_PUBLIC_KEY` 加载厂商签名的离线 license，限制 `maxTenants` / `maxDevices`。

## 租户配额与用量

- `POST /v1/admin/tenants/:id/quotas`：设置 `monthlyRunQuota`、`apiRateLimitPerMinute`、`storageQuotaMb`（0 表示不限/默认）。
- `GET /v1/org/usage`：本月运行数、运行配额、API 限额、证据存储、席位和预估月成本。
- `GET /v1/admin/usage`：平台全部租户的用量与成本汇总。
- `GET /v1/admin/billing/export`：导出计费 CSV（企业、运行数、存储、席位、预估成本、币种）；支付和发票在系统边界外。
- 超出月运行配额或证据存储配额返回 `429 QUOTA_EXCEEDED`；超过租户 API 限额返回 `429 RATE_LIMITED`。
- 成本参数可用 `DINGBANTONGSHI_COST_PER_RUN`、`DINGBANTONGSHI_COST_PER_GB_MONTH`、`DINGBANTONGSHI_COST_PER_SEAT` 覆盖，默认人民币计价。

## 插件发布者与分成账本

- `GET/POST /v1/admin/publishers`：创建和查看发布者；字段含名称、邮箱、分成比例、结算备注。
- `POST /v1/admin/publishers/:id/status`：启用/暂停发布者。
- `GET /v1/admin/publishers/:id/downloads`：下载与分成明细。
- `POST /v1/admin/publishers/:id/settle`：按时间区间标记已结算，返回结算条数和金额；不触发支付。
- `GET /v1/admin/publisher-downloads`：全部下载账本。
- `GET /v1/marketplace/plugins/:id/download`：记录下载后 302 到包地址；发布者暂停时拒绝。
- 插件提交可带 `publisherId` 和 `priceCents`；分成金额 = 价格 × 发布者分成比例。

## 插件市场与连接器注册表

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/v1/org/marketplace/plugins` | 企业提交插件版本（manifest + files 哈希 + 包签名） |
| GET | `/v1/org/marketplace/plugins` | 公开插件 + 企业自己的提交 |
| POST | `/v1/org/marketplace/connectors` | 企业提交连接器/模板清单（需发布者签名） |
| GET | `/v1/org/marketplace/connectors` | 公开连接器 + 企业自己的提交 |
| GET | `/v1/marketplace/plugins` | 已审核公开插件 |
| GET | `/v1/marketplace/connectors` | 已审核连接器 |
| GET | `/v1/marketplace/connector-templates` | 连接器模板库 |
| GET | `/v1/marketplace/revocations` | Ed25519 签名吊销列表 |
| GET | `/v1/admin/marketplace/plugins` | 平台查看插件提交 |
| POST | `/v1/admin/marketplace/plugins/:id/review` | `{ decision, note }` 审核 |
| POST | `/v1/admin/marketplace/plugins/:id/revoke` | `{ reason, version? }` 吊销 |
| GET/POST | `/v1/admin/marketplace/connectors` | 查看 / 发布官方连接器或模板 |
| POST | `/v1/admin/marketplace/connectors/:id/review` | 审核连接器提交 |
| POST | `/v1/admin/marketplace/connectors/:id/revoke` | 吊销连接器 |
| GET | `/v1/admin/marketplace/revocations` | 全部吊销记录 |

插件提交要求 `files` 提供文件 SHA-256，`package.signature` 为 Ed25519 签名；服务端验证签名后才进入 `pending`。吊销列表使用 `/v1/meta/keys` 的 `contentPublicKey` 验签。详见 [docs/marketplace.md](../../docs/marketplace.md)。

## 错误码

统一格式：

```json
{ "error": { "code": "LICENSE_INVALID", "message": "activation code is invalid" } }
```

| code | HTTP | 说明 |
|---|---|---|
| `UNAUTHORIZED` | 401 | 未登录、token 无效或过期 |
| `FORBIDDEN` | 403 | 角色/权限不足 |
| `NOT_FOUND` | 404 | 资源不存在或跨租户访问 |
| `VALIDATION_ERROR` | 400 | 参数错误 |
| `LICENSE_INVALID` | 404 | 激活码不存在 |
| `LICENSE_REVOKED` | 403 | 许可证已撤销 |
| `LICENSE_EXPIRED` | 403 | 许可证和宽限期均已过期 |
| `SEAT_LIMIT` | 403 | 设备数超过席位 |
| `TENANT_SUSPENDED` | 403 | 企业已暂停 |
| `RATE_LIMITED` | 429 | 公开表单、下载事件或登录失败次数过多 |
| `DUPLICATE` | 409 | 邮箱或资源重复 |
| `INTERNAL_ERROR` | 500 | 服务端错误 |

## 队列与机器人生命周期

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/v1/org/robots` | 列出机器人；心跳超过阈值时返回 `offline`，排空时返回 `draining` |
| POST | `/v1/org/robots` | 管理员创建机器人，body 可带 `version`、`capabilities`、`groupId` |
| POST | `/v1/org/robots/register-self` | 设备会话注册或刷新当前机器人 |
| POST | `/v1/org/robots/:id/heartbeat` | 上报 `status`、`version`、`capabilities`；不会清除 `draining` 或 `disabled` |
| POST | `/v1/org/robots/:id/status` | 设置 `online` / `offline` / `disabled` |
| POST | `/v1/org/robots/:id/drain` | 设置 `{draining:true|false}`；排空后不领取新任务，当前租约继续 |
| POST | `/v1/org/queues` | 创建队列，可设置 `requiredCapabilities` 和 `requiredMinVersion` |
| POST | `/v1/org/queues/:id/items` | 创建队列项；可带 `idempotencyKey`，同队列重复提交返回已有项（200） |
| POST | `/v1/org/queues/:id/claim` | 领取任务；要求已注册、心跳新鲜、非 disabled/draining，且版本满足队列下限；排空机器人返回 204 |

机器人离线阈值默认 120 秒，可用 `DINGBANTONGSHI_ROBOT_OFFLINE_MS` 调整（最低 15 秒）。版本比较只看 `major.minor.patch`，预发布后缀按同一基础版本处理。任务完成、释放或重试后，没有其他 processing 租约的机器人会回到 `online`。失败且达到 `maxAttempts` 的队列项进入 `dead_letter`，仍可通过 retry 重新入队。

## 运行证据治理

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| POST | `/v1/client/artifacts` | 设备会话 | 上传证据；可带 `idempotencyKey`，同设备重复上传返回已有证据（200） |
| GET | `/v1/org/artifacts` | `summary:read` | 证据索引；支持 `kind`、`deviceId`、`summaryId`、`redaction`、`q`、`from`、`to`、`limit` 过滤 |
| GET | `/v1/org/artifacts/:id/audit` | `summary:read` | 查看上传、下载、脱敏、删除等访问记录；证据删除后仍保留审计 |
| POST | `/v1/org/artifacts/:id/redaction` | `evidence:manage` | 设置人工脱敏状态：`none`、`pending`、`redacted` |
| DELETE | `/v1/org/artifacts/:id` | `evidence:manage` | 删除证据文件和元数据，并写入审计 |
| GET | `/v1/org/evidence/retention` | `evidence:manage` | 读取当前租户的证据保留天数 |
| PUT | `/v1/org/evidence/retention` | `evidence:manage` | 设置保留天数（1–3650），清理任务按租户配置执行 |

`redacted` 是人工复核后的状态标记，不会自动修改图片或 HAR 内容；自动脱敏流水线仍待补齐。下载、删除、脱敏和保留期变更都会写入审计事件。

## 发布与变更治理

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/v1/org/releases` | `release:read` | 列出发布记录，可按 `workflowId`、`environment`、`status` 过滤 |
| POST | `/v1/org/releases` | `release:submit` | 提交工作流到 dev/test/prod，自动递增版本并计算 SHA-256 校验和 |
| POST | `/v1/org/releases/:id/approve` | `release:approve` | 批准待审批发布；非 owner 不能批准自己提交的发布 |
| POST | `/v1/org/releases/:id/reject` | `release:approve` | 拒绝待审批或已批准发布 |
| GET | `/v1/org/releases/active?workflowId=&environment=` | `release:read` | 返回当前 stable 和 canary 发布及灰度百分比 |
| POST | `/v1/org/releases/:id/deploy` | `release:deploy` | 部署已批准或灰度中的发布；body `canaryPercent` 为 1–99 时进入 canary，否则全量部署并替换旧部署 |
| POST | `/v1/org/releases/:id/rollback` | `release:deploy` | 回滚到已批准或曾被替换的版本，并记录 `rollbackOf` |

发布记录包含 `workflowId`、`environment`、`version`、`status`、`rolloutPercent`、`payload`、`checksum`、提交人/审批人/部署人及时间。绑定发布环境的本地任务在运行前读取 active 发布：canary 按 runId 稳定哈希命中灰度百分比，否则使用 stable；没有可用发布时任务失败。

## 可观测与 SLO

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/v1/org/metrics` | `metrics:read` | 运行成功率、P50/P95、队列等待/死信、机器人状态、证据和错误趋势；支持 `from`/`to` |
| GET | `/v1/org/slo` | `metrics:read` | 读取租户 SLO 目标；无配置时返回默认值 |
| PUT | `/v1/org/slo` | `slo:manage` | 保存成功率、P95、队列等待目标、Webhook、Webhook 密钥、冷却时间和启用状态 |
| POST | `/v1/org/slo/evaluate` | `slo:manage` | 按当前 24 小时数据评估并立即发送告警；返回指标、投递结果和更新后的 SLO |

Webhook 密钥使用 AES-256-GCM 加密保存，API 只返回 `webhookSecretConfigured`，不返回密文。告警 Webhook 接收 `{tenantId, checkedAt, alerts, metrics}` JSON，并带 `X-顶班同事-Timestamp` 和 `X-顶班同事-Signature: sha256=<HMAC(timestamp.body)>` 头。启用且配置 Webhook 的租户会由服务端定时评估（`DINGBANTONGSHI_SLO_INTERVAL_MS`，默认 5 分钟）；相同告警指纹在 `alertCooldownMs` 内不会重复发送。Webhook 最多重试 3 次，SLO 会记录最近告警时间、状态和错误。容量/成本视图仍待补齐；多实例调度需要额外 leader lock。

## 备份与恢复

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/v1/admin/backup` | 平台管理员 | 导出完整 store 快照、导出时间和 SHA-256 校验和；响应禁止缓存 |
| POST | `/v1/admin/restore` | 平台管理员 | 恢复快照，body 必须包含 `confirm: "RESTORE"`、`checksum` 和 `snapshot`；校验和不匹配返回 409 |

备份包含用户、设备、许可证、审计和业务记录，属于高敏感接口；生产应限制平台管理员来源、使用 HTTPS，并对备份文件加密保存。请求体上限为 8 MB，超过时请使用 PostgreSQL 原生备份。

## 运行与配置

```bash
pnpm --filter @dingbantongshi/cloud-domain build
pnpm --filter @dingbantongshi/cloud-api build
pnpm --filter @dingbantongshi/cloud-api start
```

环境变量：

- `PORT` 默认 `8788`
- `HOST` 默认 `127.0.0.1`
- `LICENSE_PRIVATE_KEY` / `LICENSE_PUBLIC_KEY`：PEM；不填时使用 `apps/cloud-api/.data/keys.json` 开发密钥
- `AUTH_SECRET`：Bearer token HMAC 密钥
- `DINGBANTONGSHI_ADMIN_TOTP_SECRET`：平台管理员 TOTP base32 密钥；设置后开发管理员登录必须提交动态验证码。可用 `scripts/generate-totp-secret.ps1` 生成密钥和 `otpauth://` 绑定 URL。

PostgreSQL schema：`migrations/0001_init.sql`。本地 API 默认持久化到 `.data/store.json`，可用 `DINGBANTONGSHI_STORE_FILE` 指定路径；首次启动写入 seed 数据，M5 后续接 PostgreSQL repository。

## 安全边界

- 所有企业接口从登录用户推导 `tenantId`，不接受客户端传入的租户 ID。
- 跨租户资源统一返回 404，避免泄露存在性。
- 摘要只保存白名单字段，不接受任意业务 payload。
- 崩溃上传只保存 source/version/时间/错误码和会话计数，不保存消息、堆栈、截图或业务内容。
- 日志不记录密码、Bearer token、许可证 token 或摘要正文。
- 平台管理员不能访问企业业务接口；企业管理员不能访问平台接口。
- 已实现：access/refresh token 分离、登录失败限流、平台管理员 TOTP 双因素、邀请账号一次性密码设置 token。
- setup token 通过邀请渠道传递，7 天有效且设置后失效；生产应通过邮件/企业 IM 单独发送，不写入日志。
- 登录限流是单进程内存计数；多实例部署需要网关限流或 Redis 共享计数。
- refresh token 是无状态 HMAC token，当前没有单会话撤销；生产需加 jti/会话表或短期滚动策略。
- 生产部署仍需：HTTPS、PostgreSQL 连接池、密钥托管、WAF、2FA 恢复码和会话撤销。
