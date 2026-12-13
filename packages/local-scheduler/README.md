# @dingbantongshi/local-scheduler

顶班同事 本地调度计算（M4）。

## 能力

- 手动、每天、每周、每月、间隔五种计划。
- 计算下一次运行时间；间隔计划以最近一次运行时间为锚点。
- 判断到期、禁用，生成可读计划描述。
- 跨月、跨年和错过的间隔运行处理。

## 使用

```ts
import { describeSchedule, isDue, nextRunAt } from '@dingbantongshi/local-scheduler';

const schedule = { type: 'daily', time: '09:00' } as const;
const next = nextRunAt(schedule, new Date());
const due = isDue({ schedule, nextRunAt: next?.toISOString() });
```

调度只负责时间计算；实际运行、队列和失败恢复在客户端 `RuntimeProvider`。

## 开发

```bash
pnpm --filter @dingbantongshi/local-scheduler test
pnpm --filter @dingbantongshi/local-scheduler typecheck
pnpm --filter @dingbantongshi/local-scheduler build
```
