# @dingbantongshi/execution-logger

顶班同事 的统一日志接口，负责：

- 日志级别过滤
- 结构化上下文
- 敏感字段脱敏
- 可替换的日志 sink
- 子 logger 上下文合并

## 使用

```ts
import { createLogger } from '@dingbantongshi/execution-logger';

const logger = createLogger({ level: 'info', context: { workflowId: 'wf-1' } });

logger.info('任务开始', { deviceId: 'dev-1' });
logger.error('下载失败', { stepId: 'n3', errorCode: 'ELEMENT_NOT_FOUND' });
```

默认 sink 输出 JSON 行。测试或桌面端可以注入自定义 sink，把日志写入本地文件。

## 脱敏规则

键名匹配 `password`、`secret`、`token`、`cookie`、`authorization`、`apiKey` 的字段会被替换为 `[REDACTED]`。日志里不应出现明文凭证、Cookie 或业务敏感数据。

## 开发

```bash
pnpm --filter @dingbantongshi/execution-logger test
pnpm --filter @dingbantongshi/execution-logger build
```
