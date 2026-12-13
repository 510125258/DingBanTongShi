# PostgreSQL 原生备份、恢复与 RPO/RTO

文件存储使用 `store.json` 快照备份；配置 `DATABASE_URL` 后，Cloud API 的数据在 PostgreSQL 中，应使用 `pg_dump` / `pg_restore` 做原生备份。`backup-cli` 会根据是否配置 `DATABASE_URL` 自动切换模式。

## 前置条件

- PostgreSQL 客户端工具 `pg_dump`、`pg_restore`、`psql`，主版本与服务器一致或更高。
- 工具在 `PATH` 中，或通过 `DINGBANTONGSHI_PG_BIN` 指定目录，或分别指定 `DINGBANTONGSHI_PG_DUMP`、`DINGBANTONGSHI_PG_RESTORE`、`DINGBANTONGSHI_PSQL`。
- 备份目录可写，且仅运维账号可读（转储包含用户、许可证和审计数据）。
- 恢复演练需要目标账号具备 `CREATEDB` 权限。

## 配置

| 环境变量 | 说明 | 默认 |
|---|---|---|
| `DATABASE_URL` | PostgreSQL 连接串；配置后启用原生备份模式 | 空 |
| `DINGBANTONGSHI_PG_BACKUP_DIR` | 转储与清单目录 | `apps/cloud-api/.data/pg-backups` |
| `DINGBANTONGSHI_RPO_MINUTES` | RPO 目标（分钟） | `15` |
| `DINGBANTONGSHI_RTO_MINUTES` | RTO 目标（分钟） | `60` |
| `DINGBANTONGSHI_PG_BIN` | PostgreSQL 客户端工具目录 | 空（使用 PATH） |

## 备份

```powershell
$env:DATABASE_URL = 'postgresql://dingbantongshi:secret@db.internal:5432/dingbantongshi'
pnpm --filter @dingbantongshi/cloud-api backup
```

默认动作：

1. `pg_dump --format=custom --compress=9 --no-owner --no-acl` 写入 `dingbantongshi-pg-<时间戳>.dump`；
2. 计算 SHA-256 和文件大小；
3. 查询核心表行数，写入同名 `.json` 清单；
4. 计算距上次备份的间隔（RPO 实测值）；
5. 按 `--keep`（默认 14）清理旧转储和清单。

输出示例：

```
原生备份完成：...\dingbantongshi-pg-20261210-162000.dump
  大小：12.40 MB
  耗时：3.2 秒
  SHA-256：...
  清单：...\dingbantongshi-pg-20261210-162000.json
  RPO：距上次备份 14.8 分钟 / 目标 15 分钟 OK
```

定时任务建议每 15 分钟执行一次，并把转储同步到异机/对象存储；如果 RPO 要求低于备份间隔，需要额外配置 PostgreSQL WAL 归档 / PITR，本仓库只提供逻辑备份，不替代 WAL 归档。

查看历史：

```powershell
pnpm --filter @dingbantongshi/cloud-api backup --list
```

## 恢复演练

```powershell
pnpm --filter @dingbantongshi/cloud-api backup --drill .\dingbantongshi-pg-20261210-162000.dump
```

演练流程：

1. 校验转储大小与 SHA-256；
2. 在维护库创建临时数据库 `dingbantongshi_drill_<时间戳>_<随机>`；
3. `pg_restore` 恢复到临时库；
4. 重新统计核心表行数，与清单逐表比较；
5. 记录 RTO（演练总耗时）并写入 `dingbantongshi-pg-drill-*.json`；
6. 删除临时数据库。

任一行数不一致或 RTO 超出目标时，命令以非 0 退出。建议每月至少执行一次，重大升级前额外执行。

## 恢复

1. 停止 Cloud API，确认没有写入；
2. 校验转储与清单；
3. 执行恢复（`--clean --if-exists` 会覆盖目标库对象）：

```powershell
pnpm --filter @dingbantongshi/cloud-api backup --restore .\dingbantongshi-pg-20261210-162000.dump --yes
```

4. 启动 Cloud API，检查 `/health`、平台后台和关键租户；
5. 记录实际 RTO，与目标对照。

恢复会覆盖目标数据库，必须显式追加 `--yes`。建议恢复前额外做一次当前库的 `pg_dump`，并保留恢复日志。

## RPO / RTO 口径

- **RPO**：最近一次成功备份完成时间到当前时间的间隔。备份清单记录上一次备份间隔；平台后台“PostgreSQL 原生备份”卡片显示最近备份、距今时间与是否达标。
- **RTO**：从开始恢复到服务可用（演练中为恢复 + 行数校验完成）的耗时。演练报告记录秒数和目标值。

目标值可由 `DINGBANTONGSHI_RPO_MINUTES` / `DINGBANTONGSHI_RTO_MINUTES` 调整；实际能否达标取决于数据库大小、网络、磁盘和 PostgreSQL 客户端版本。逻辑备份的 RPO 不会优于备份调度间隔，严格 RPO 需配合 WAL/PITR 或存储层快照。

## 平台后台状态

平台运营后台概览页新增“PostgreSQL 原生备份”：

- 当前 RPO 状态、上次备份距今、备份数量、RTO 目标；
- 备份目录与最近文件；
- 最近 5 次恢复演练结果（通过/失败、RTO、临时库名）。

文件存储部署会显示“当前使用文件存储”，不展示原生备份状态。

## 安全

- 转储包含密码哈希、许可证与审计数据，目录权限仅授予运维账号，转储离开主机前应加密。
- 不要把 `DATABASE_URL` 写入命令行历史；使用环境变量或密钥管理。
- 恢复和演练使用独立数据库账号，避免把生产写权限暴露给 CI。
- 备份失败、校验失败或演练行数不一致都应告警并保留日志。
