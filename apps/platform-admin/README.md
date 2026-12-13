# apps/platform-admin

顶班同事 平台运营管理后台，仅 顶班同事 平台方内部使用。

## 状态

M5 提供静态 SPA，由 `apps/cloud-api` 在 `/admin` 路径提供：

- 平台登录
- 概览
- 企业租户创建、暂停/恢复
- 许可证撤销/恢复一年
- 全局设备强制解绑
- 官方模板/动作包/客户端版本发布
- 平台审计

## 开发

```bash
pnpm --filter @dingbantongshi/platform-admin build
pnpm --filter @dingbantongshi/cloud-api build
pnpm --filter @dingbantongshi/cloud-api start
# http://127.0.0.1:8788/admin
```

The build writes the SPA to `apps/platform-admin/public`, which the cloud API
serves at `/admin`.

开发/测试 seed 账号：`admin@dingbantongshi.dev` / `DingBanTongShi!2026`。
生产环境首次启动前必须设置 `DINGBANTONGSHI_ADMIN_PASSWORD`。

## 边界

平台后台不编辑客户流程、不执行客户任务、不读取客户业务数据、不远程控制设备。
