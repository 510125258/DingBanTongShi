# @dingbantongshi/business-actions

顶班同事 业务动作目录（M3）。

## 内容

- 45 张业务动作卡片，覆盖网页、桌面、表格/文档、文件、票据识别。
- 每张卡片最多 2 个问题，包含业务标题、说明、风险级别和默认回答。
- `buildParams` 把回答转成 DSL 节点参数；`describe` 生成业务语言描述。
- 卡片只做业务投影，不改变 Workflow Engine。

## 使用

```ts
import { BUSINESS_ACTIONS, findActionByNodeType } from '@dingbantongshi/business-actions';

const action = findActionByNodeType('browser.type');
const params = action?.buildParams({ target: '用户名', value: 'demo' });
const description = action?.describe(params ?? {});
```

## 开发

```bash
pnpm --filter @dingbantongshi/business-actions test
pnpm --filter @dingbantongshi/business-actions typecheck
pnpm --filter @dingbantongshi/business-actions build
```








