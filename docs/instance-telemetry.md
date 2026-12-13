# 跨实例遥测：实例心跳、日志与容量趋势

云端多实例部署时，每个 API / Worker / Runner 实例向同一入口上报心跳、日志和容量指标；平台运营后台统一查看实例状态、跨实例日志和容量趋势。

## 配置

| 环境变量 | 说明 | 默认 |
|---|---|---|
| `DINGBANTONGSHI_INTERNAL_TOKEN` | 实例心跳共享密钥；未配置时心跳接口返回 503 | 空 |
| `DINGBANTONGSHI_INSTANCE_OFFLINE_MS` | 超过该时间未心跳即视为离线 | `120000`（2 分钟） |

所有实例必须配置相同的 `DINGBANTONGSHI_INTERNAL_TOKEN`，并通过 HTTPS 或受信内网访问控制面。

## 心跳接口

`POST /v1/internal/instances/heartbeat`

请求头：`x-internal-token: <DINGBANTONGSHI_INTERNAL_TOKEN>`

```json
{
  "instanceId": "api-east-1",
  "version": "1.0.0-rc.1",
  "role": "cloud-api",
  "region": "cn-east",
  "startedAt": "2026-12-10T08:00:00.000Z",
  "metrics": {
    "cpuPercent": 42.5,
    "memoryMb": 512,
    "diskFreeMb": 10240,
    "queueDepth": 3,
    "activeRuns": 2,
    "requestsPerMinute": 120
  },
  "logs": [
    { "level": "warn", "message": "queue depth high", "fields": { "queue": "default" } }
  ]
}
```

约束：

- `instanceId` 1–128 位字母、数字、点、下划线、冒号或短横线。
- 每次最多 100 条日志，单条 1–2000 字符；级别为 `debug` / `info` / `warn` / `error`。
- 心跳同时写入一条容量样本；响应 `202`，返回接收日志数与实例记录。

## 聚合接口

平台管理员令牌访问：

| 接口 | 说明 |
|---|---|
| `GET /v1/admin/instances` | 实例列表、在线/离线状态、最新指标和合计 |
| `GET /v1/admin/instances/logs?level=&instanceId=&q=&since=&limit=` | 跨实例日志查询，默认最近 200 条，最多 1000 条 |
| `GET /v1/admin/capacity?hours=&instanceId=&points=` | 容量时间序列，默认 24 小时、最多 240 个桶；返回按实例汇总与峰值 |

容量序列会把解析后的样本按自动计算的桶大小取平均（CPU、队列、运行中）并保留内存峰值；`byInstance` 给出每个实例的样本数、CPU 均值/峰值、内存峰值、队列峰值和最后样本时间。

## 保留策略

- 日志与容量样本最多保留 7 天。
- 内存中最多保留 10,000 条日志、20,000 条容量样本，超出时丢弃最旧记录。
- PostgreSQL 部署新增 `dingbantongshi_instances`、`dingbantongshi_instance_logs`、`dingbantongshi_capacity_samples` 三张表（迁移 `0022_instance_telemetry.sql`），随整体快照一起备份和恢复。

## 平台后台

「实例与容量」标签页展示：

- 在线实例数、平均 CPU、内存合计、队列深度、活跃运行；
- 实例列表（角色、版本、区域、状态、最后心跳、最新指标）；
- 24 小时容量趋势图（CPU、内存、队列）与峰值汇总；
- 跨实例日志，可按级别、实例和关键字过滤。
