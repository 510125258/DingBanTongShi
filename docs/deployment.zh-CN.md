# 部署指南

本文说明如何部署可选的云 API、企业控制台和平台后台。桌面客户端不启用云功能
时不需要服务器。

本地开发见 [development.zh-CN.md](development.zh-CN.md)，安装包见
[packaging.zh-CN.md](packaging.zh-CN.md)。

## 1. 拓扑

```mermaid
flowchart LR
  Browser["浏览器"] --> Proxy["Caddy / Nginx<br/>HTTPS"]
  Desktop["桌面客户端"] --> Proxy
  Proxy --> API["云 API<br/>127.0.0.1:8788"]
  API --> DB[("PostgreSQL")]
  API --> Artifacts[("本地磁盘或 S3")]
  Website["静态官网"] --> Proxy
  CDN["静态托管 / CDN"] --> Website
```

Node 进程同时提供 API、`/console` 企业控制台和 `/admin` 平台后台。反向代理负责
TLS；官网是独立的静态构建，可放在任意静态托管或 CDN。

## 2. 环境要求

- Node.js 20.11+
- 构建机使用 pnpm 10
- PostgreSQL 15+（推荐；文件存储只适合评估）
- 支持 HTTPS 的反向代理（Caddy、Nginx 或云负载均衡）
- 可选：S3 兼容对象存储
- 可选：LDAP/AD 企业登录

## 3. 构建

在仓库根目录执行：

```bash
corepack enable
pnpm install
pnpm build
```

这会构建云 API、企业控制台、平台后台和官网。控制台输出到
`apps/customer-console/public` 和 `apps/platform-admin/public`，由 API 提供。

## 4. 配置

在仓库外创建环境文件，例如 `/etc/dingbantongshi/cloud-api.env`，权限设为
`0600`。

| 变量 | 必需 | 用途 |
|---|---|---|
| `NODE_ENV` | 是 | 设置为 `production` |
| `HOST` | 否 | 监听地址；反向代理后默认 `127.0.0.1` |
| `PORT` | 否 | API 端口，默认 `8788` |
| `DATABASE_URL` | 推荐 | PostgreSQL 连接串 |
| `DINGBANTONGSHI_STORE_DRIVER` | 否 | `postgres` 或 `snapshot`，有 `DATABASE_URL` 时自动推断 |
| `DINGBANTONGSHI_STORE_FILE` | 否 | 不用 PostgreSQL 时的文件存储路径 |
| `DINGBANTONGSHI_ADMIN_PASSWORD` | 首次生产启动必需 | 初始平台管理员密码 |
| `DINGBANTONGSHI_ADMIN_TOTP_SECRET` | 推荐 | 平台管理员 TOTP 密钥 |
| `LICENSE_PRIVATE_KEY` | 生产必需 | Ed25519 许可证/内容签名私钥 PEM |
| `LICENSE_PUBLIC_KEY` | 生产必需 | 对应公钥 PEM |
| `AUTH_SECRET` | 生产必需 | Bearer token HMAC 密钥 |
| `DINGBANTONGSHI_ARTIFACT_DIR` | 否 | 本地证据附件目录 |
| `DINGBANTONGSHI_ARTIFACT_S3_BUCKET` | 否 | S3 兼容存储桶 |
| `DINGBANTONGSHI_ARTIFACT_S3_REGION` | 使用 S3 时 | 存储桶区域 |
| `DINGBANTONGSHI_ARTIFACT_S3_ENDPOINT` | 使用 S3 时 | MinIO 或兼容端点 |
| `DINGBANTONGSHI_ARTIFACT_S3_FORCE_PATH_STYLE` | 使用 S3 时 | MinIO 设为 `1` |
| `DINGBANTONGSHI_ARTIFACT_S3_ACCESS_KEY_ID` | 使用 S3 时 | Access Key |
| `DINGBANTONGSHI_ARTIFACT_S3_SECRET_ACCESS_KEY` | 使用 S3 时 | Secret Key |
| `DINGBANTONGSHI_ARTIFACT_S3_PREFIX` | 否 | 对象键前缀 |
| `DINGBANTONGSHI_ARTIFACT_RETENTION_DAYS` | 否 | 保留天数，默认 30，`0` 关闭清理 |
| `DINGBANTONGSHI_INTERNAL_TOKEN` | 可选 | 实例心跳共享密钥 |
| `DINGBANTONGSHI_DEPLOYMENT_LICENSE` | 可选 | 签名后的离线部署许可证 |
| `DINGBANTONGSHI_DEPLOYMENT_PUBLIC_KEY` | 可选 | 部署许可证公钥 |

完整变量见 [apps/cloud-api/API.md](../apps/cloud-api/API.md) 和
[apps/cloud-api/README.md](../apps/cloud-api/README.md)。

生产环境不要使用 `apps/cloud-api/.data/keys.json` 里的开发密钥。设置
`LICENSE_PRIVATE_KEY` 和 `LICENSE_PUBLIC_KEY`，并把私钥放进密钥管理系统。

## 5. 数据库

创建数据库和专用用户：

```sql
CREATE USER dingbantongshi WITH PASSWORD 'replace-me';
CREATE DATABASE dingbantongshi OWNER dingbantongshi;
```

配置：

```text
DATABASE_URL=postgresql://dingbantongshi:replace-me@127.0.0.1:5432/dingbantongshi
```

API 启动时自动执行未应用的 migration，并持有 PostgreSQL advisory lock，因此只运行
一个写入实例。只读副本仅用于报表。备份和恢复见
[postgres-backup.md](postgres-backup.md)。

## 6. 启动 API

Linux systemd：

```ini
[Unit]
Description=DingBanTongShi Cloud API
After=network.target postgresql.service
Wants=postgresql.service

[Service]
Type=simple
User=dingbantongshi
WorkingDirectory=/opt/dingbantongshi
EnvironmentFile=/etc/dingbantongshi/cloud-api.env
ExecStart=/usr/bin/node apps/cloud-api/dist/server.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now dingbantongshi-cloud
sudo journalctl -u dingbantongshi-cloud -f
```

Windows 可用 NSSM、WinSW 等把同一命令包装成服务，并为服务账号设置环境变量。

手动 smoke：

```bash
curl -fsS http://127.0.0.1:8788/health
curl -fsS http://127.0.0.1:8788/console/ >/dev/null
curl -fsS http://127.0.0.1:8788/admin/ >/dev/null
```

## 7. HTTPS 反向代理

Caddy：

```caddy
cloud.example.com {
  encode zstd gzip
  reverse_proxy 127.0.0.1:8788
}
```

Nginx：

```nginx
server {
  listen 443 ssl http2;
  server_name cloud.example.com;

  ssl_certificate     /etc/letsencrypt/live/cloud.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/cloud.example.com/privkey.pem;

  client_max_body_size 10m;

  location / {
    proxy_pass http://127.0.0.1:8788;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 60s;
  }
}
```

API 自身不终止 TLS。不要把 8788 直接暴露到公网。HTTPS 正常后再在代理层加 HSTS。

## 8. 证据附件存储

未配置 S3 时，附件保存在 `DINGBANTONGSHI_ARTIFACT_DIR`（默认
`apps/cloud-api/.data/artifacts`）。生产建议使用 S3 兼容桶或带备份的持久卷。
默认保留 30 天。

S3/MinIO 示例：

```text
DINGBANTONGSHI_ARTIFACT_S3_BUCKET=dingbantongshi-artifacts
DINGBANTONGSHI_ARTIFACT_S3_REGION=us-east-1
DINGBANTONGSHI_ARTIFACT_S3_ENDPOINT=https://s3.example.com
DINGBANTONGSHI_ARTIFACT_S3_FORCE_PATH_STYLE=1
DINGBANTONGSHI_ARTIFACT_S3_ACCESS_KEY_ID=...
DINGBANTONGSHI_ARTIFACT_S3_SECRET_ACCESS_KEY=...
DINGBANTONGSHI_ARTIFACT_S3_PREFIX=dingbantongshi
```

## 9. 官网

构建并上传静态站点：

```bash
SITE_URL=https://www.example.com \
SITE_API_URL=https://cloud.example.com \
pnpm --filter @dingbantongshi/website build
```

把 `apps/website/dist/` 上传到静态托管。`/downloads/` 和安装包元数据要与
[packaging.zh-CN.md](packaging.zh-CN.md) 生成的发布产物一致。

## 10. 备份、监控与升级

- 用 `pg_dump -Fc` 备份 PostgreSQL，附件单独备份。
- 通过反向代理和外部监控检查 `/health`。
- 升级前保留上一版应用构建和数据库快照。
- 启动新版本时自动执行 migration；不要同时运行两个写入实例。
- 如果 migration 不兼容，同时回滚应用并恢复数据库快照。
- 参见 [postgres-backup.md](postgres-backup.md)、
  [rollback-plan.md](rollback-plan.md) 和
  [instance-telemetry.md](instance-telemetry.md)。

## 11. 生产检查清单

- [ ] `NODE_ENV=production`
- [ ] 首次启动前设置 `DINGBANTONGSHI_ADMIN_PASSWORD`
- [ ] 设置 `LICENSE_PRIVATE_KEY`、`LICENSE_PUBLIC_KEY` 和 `AUTH_SECRET`
- [ ] PostgreSQL 已备份，migration 在副本上验证
- [ ] 证据附件存储已备份
- [ ] HTTPS、HSTS 和防火墙已配置
- [ ] 平台管理员 TOTP 已启用
- [ ] 通过代理访问 `/health`、`/console/` 和 `/admin/`
- [ ] 依赖、密钥和主机扫描为最新
- [ ] 完成回滚演练

## 12. 已知限制

- PostgreSQL 模式为单写入（advisory lock）；水平扩展写入需要队列或重构 repository。
- 登录限流是进程内计数，多实例不共享。
- 通知使用轮询，尚未实现 WebSocket。
- API 以静态文件方式提供控制台；两个控制台要和 API 使用同一构建产物。
