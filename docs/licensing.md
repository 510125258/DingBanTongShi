# 许可证与商业功能门禁

顶班同事采用“本地核心免费 + 云端/企业能力授权”的边界。许可证只控制可售的云端和企业功能，不阻断本地工作流、插件安装与离线执行。

## 租户许可证

许可证记录包含：

- `plan`、`seats`、`activationCode`
- `expiresAt`、`graceDays`
- `features`：可售功能列表
- `status`、`revokedAt`

激活时签发 Ed25519 license token，claims 中包含 `features`。设备审批、席位上限、过期宽限和吊销沿用原有流程。

## 功能列表

| 功能 | 说明 |
|---|---|
| `cloud.queue` | 云端工作队列 |
| `cloud.robots` | 机器人、心跳和租约 |
| `sso` | 企业 SSO |
| `scim` | SCIM 自动开通 |
| `slo` | SLO、告警与评估 |
| `audit.export` | 审计 CSV 导出 |
| `remoteOps` | 远程运维会话 |
| `marketplace.publish` | 企业向插件市场提交 |
| `connectors.registry` | 企业连接器/模板提交 |
| `evidence.extended` | 扩展证据保留（预留） |

套餐默认：

- `community` / `free`：无云端商业功能。
- `team` / `starter`：队列、机器人、市场与连接器提交。
- `business` / `professional`：全部功能。
- `enterprise`：全部功能。
- 未知套餐名：按 `professional` 处理，避免自定义套餐静默失效。

后端在相关路由调用 `requireFeature`；平台管理员不受租户许可证限制。`/v1/me` 返回的 `license.features` 可供客户端隐藏菜单。

## 运营后台

- 许可证表新增「功能」列和「功能」按钮。
- `POST /v1/admin/licenses/:id/features` 设置功能列表，只接受已知功能键。

## 私有化部署离线许可证

私有部署可用厂商签名的 deployment license 固定租户数、设备数和功能：

```json
{
  "licenseId": "deploy-acme-2026",
  "deploymentId": "acme-site",
  "customer": "Acme",
  "issuedAt": "2026-01-01T00:00:00.000Z",
  "expiresAt": "2027-01-01T00:00:00.000Z",
  "graceDays": 30,
  "maxTenants": 2,
  "maxDevices": 100,
  "features": ["cloud.queue", "cloud.robots", "sso", "scim", "slo", "audit.export"]
}
```

签发：

```bash
node scripts/sign-deployment-license.mjs --claims deployment.json --key private.pem --out deployment.token
```

云端启动时配置：

```bash
DINGBANTONGSHI_PRIVATE_DEPLOYMENT=1
DINGBANTONGSHI_DEPLOYMENT_LICENSE=<token 或文件内容>
DINGBANTONGSHI_DEPLOYMENT_PUBLIC_KEY=<vendor public key PEM>
# 也可用 DINGBANTONGSHI_DEPLOYMENT_LICENSE_FILE / DINGBANTONGSHI_DEPLOYMENT_PUBLIC_KEY_FILE
```

启动时验签并检查过期；租户创建和设备激活分别受 `maxTenants` / `maxDevices` 限制。私有部署激活时功能以 deployment license 为准，租户许可证仍用于席位和设备审批。

## 边界

- 支付、发票、退款和自动打款不在仓库内。
- 没有实现时钟回拨检测、硬件指纹绑定和代码混淆；许可依赖 Ed25519 签名与服务端校验。
- 私有部署的演示数据种子仍会创建默认租户；正式交付时应提供空库初始化流程。
