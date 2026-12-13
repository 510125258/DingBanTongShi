# apps/cloud-api

顶班同事云服务：租户、成员、设备、许可证、内容同步、运行摘要和平台审计。

## 状态

**M5 核心已完成（本地文件持久化 store）：**

- Bearer 登录、设备激活、Ed25519 许可证 token
- 企业成员/设备/内容/摘要接口
- 平台租户、许可证、设备、内容、审计接口
- 租户隔离和角色权限校验
- 摘要批量上传、幂等去重、字段白名单
- 内容包 Ed25519 签名和公钥分发
- 平台运营后台静态页面（`/admin`）
- 企业账号自助 TOTP 双因素和一次性恢复码
- 成员角色/状态/部门调整、自定义角色、管理员重置密码和账号自助修改密码
- 企业/平台审计 CSV 导出
- 企业云模板内容读取前校验签名
- SCIM 2.0 自动开通（Users 创建/更新/停用）
- PostgreSQL 关系型持久化（租户表、RLS 策略、单实例 advisory lock）
- 旧 JSONB 快照一次性导入关系型表
- 运行证据附件上传/列表/下载（租户隔离，本地或 S3 兼容存储）
- 原子写入、自动备份与损坏恢复的文件存储
- 云服务测试 + 可选 PostgreSQL 集成测试

## 运行

```bash
pnpm --filter @dingbantongshi/cloud-domain build
pnpm --filter @dingbantongshi/cloud-api build
pnpm --filter @dingbantongshi/customer-console build
pnpm --filter @dingbantongshi/platform-admin build
pnpm --filter @dingbantongshi/cloud-api start
```

The console builds write to `apps/*/public`; the API serves them at `/console`
and `/admin`.

打开 `http://127.0.0.1:8788/admin`。开发/测试 seed 账号：

- `admin@dingbantongshi.dev` / `DingBanTongShi!2026`

这些账号只用于本地开发。`NODE_ENV=production` 时必须设置
`DINGBANTONGSHI_ADMIN_PASSWORD`，否则首次 seed 会失败；生产环境也不会打印开发账号。

开发密钥和 token 密钥会写入 `apps/cloud-api/.data/keys.json`（已 gitignore）。生产使用环境变量。

## 文档

- [API 文档](API.md)
- [PostgreSQL schema](migrations/0002_relational_store.sql)

## 数据持久化与恢复

- 默认持久化到 `.data/store.json`，可用 `DINGBANTONGSHI_STORE_FILE` 指定其他路径；首次启动写入 seed 数据。
- 每次写入先写同目录临时文件并 `fsync`，再把旧文件复制为 `store.json.bak`，最后原子替换主文件。进程崩溃不会留下截断的 JSON。
- 首次写入也会生成一份 `.bak`。启动时主文件不可读或不是有效 JSON 对象，会自动回退到 `.bak`，并把损坏文件重命名为 `store.json.corrupt-<时间戳>` 保留排查。
- 主文件和备份都不可用时才写入 seed 数据；两份损坏文件都会保留，不会静默删除。
- 建议定期把 `.data/store.json` 和 `.data/keys.json` 一起复制到异机备份；`keys.json` 丢失会导致已签发许可证无法验证。

### PostgreSQL 模式

设置 `DATABASE_URL` 后，Cloud API 默认使用 PostgreSQL 关系型 repository，不再读写 `.data/store.json`：

```bash
DATABASE_URL='postgres://dingbantongshi:password@127.0.0.1:5432/dingbantongshi'   pnpm --filter @dingbantongshi/cloud-api start
```

- 启动时自动执行 `migrations/` 中尚未应用的 SQL（跳过标记为 legacy 的 0001 快照时代 schema），并记录到 `dingbantongshi_schema_migrations`。
- 数据库为空时写入 seed 数据；如果存在旧的 `dingbantongshi_store_snapshot` 行，会先导入关系型表，再按关系型模式运行。
- 需要回退到旧的单行 JSONB 快照模式时，设置 `DINGBANTONGSHI_STORE_DRIVER=snapshot`。
- 进程持有 PostgreSQL advisory lock 72461935；第二个实例会拒绝启动。当前仍是单实例部署，内存状态最终写入数据库。
- 每次请求后 250ms 防抖保存：在一个事务内清空并重新写入关系型表，规模适合试点；后续可替换为增量 upsert。
- 请求级别的租户隔离和权限校验在 API 层执行；`dingbantongshi_*` 表同时启用 RLS，使用 `app.tenant_id` 作为租户上下文，供受限报表/BI 角色作为第二层防护。API 以表 owner 连接时 RLS 不生效，生产可用独立受限角色连接只读副本。
- 备份使用 `pg_dump -Fc`；恢复使用 `pg_restore`。`backup` 文件命令检测到 `DATABASE_URL` 会拒绝执行，防止误备份空文件。

### 运行证据附件

- 客户端通过 `POST /v1/client/artifacts` 上传失败截图或诊断包（≤5MB），企业成员通过 `GET /v1/org/summaries/:id/artifacts` 查看、`GET /v1/org/artifacts/:id` 下载。
- 文件默认写入 `DINGBANTONGSHI_ARTIFACT_DIR`（默认 `.data/artifacts`），元数据进入 `dingbantongshi_artifacts` 表并受 RLS 保护。
- 存储层通过 `ArtifactStorage` 接口抽象，支持本地目录和 S3 兼容对象存储。
- S3 配置（MinIO、AWS S3、其他兼容网关）：

```bash
DINGBANTONGSHI_ARTIFACT_S3_BUCKET=dingbantongshi-artifacts
DINGBANTONGSHI_ARTIFACT_S3_REGION=us-east-1
DINGBANTONGSHI_ARTIFACT_S3_ENDPOINT=https://s3.example.com   # MinIO 等兼容网关
DINGBANTONGSHI_ARTIFACT_S3_FORCE_PATH_STYLE=1
DINGBANTONGSHI_ARTIFACT_S3_ACCESS_KEY_ID=...
DINGBANTONGSHI_ARTIFACT_S3_SECRET_ACCESS_KEY=...
DINGBANTONGSHI_ARTIFACT_S3_PREFIX=dingbantongshi
```

- 设置 `DINGBANTONGSHI_ARTIFACT_S3_BUCKET` 后使用 S3；未设置时使用本地目录。
- 默认每天清理超过 30 天的附件（元数据 + 对象），启动时执行一次；`DINGBANTONGSHI_ARTIFACT_RETENTION_DAYS=0` 关闭。
- 备份时需同时备份数据库与附件目录；使用 S3 时按对象存储策略做版本/跨区备份。

### 备份与恢复命令

```bash
pnpm --filter @dingbantongshi/cloud-api build
pnpm --filter @dingbantongshi/cloud-api backup
pnpm --filter @dingbantongshi/cloud-api backup:list

# 停止 Cloud API 后恢复；--yes 为必填确认
node apps/cloud-api/dist/backup-cli.js --restore .data/backups/dingbantongshi-store-20261208-213527.json --yes
```

- 默认备份目录 `.data/backups`，可用 `DINGBANTONGSHI_BACKUP_DIR` 覆盖；保留最近 14 份，可用 `--keep 30` 调整。
- 备份命令只读主快照，主文件损坏时自动改用 `.bak`，不会移动或覆盖损坏文件。
- 恢复使用原子写入，恢复前的主文件会保存为 `.bak` 和 `store.json.before-restore-<时间戳>`，便于回滚。
- 恢复前必须停止 Cloud API，否则内存中的旧状态会在下一次请求后覆盖恢复结果。

## 当前限制

- PostgreSQL 关系型模式为单实例写入（advisory lock），不适合多实例同时写；文件模式同样只适合单实例。
- 密码使用 scrypt；已支持 access/refresh token、平台管理员 TOTP 双因素和登录失败限流。登录限流为单进程内存计数。
- 平台创建企业/邀请成员时返回一次性密码设置 token；设置前账号不能登录。
- 通知使用轮询，WebSocket 待接。
- 运行证据附件支持本地目录（`DINGBANTONGSHI_ARTIFACT_DIR`）和 S3 兼容对象存储（`DINGBANTONGSHI_ARTIFACT_S3_BUCKET`）；默认保留 30 天，可用 `DINGBANTONGSHI_ARTIFACT_RETENTION_DAYS` 调整，0 表示不自动清理。
