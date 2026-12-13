# @dingbantongshi/recorder-core

浏览器和桌面录制器的共享核心（M3）。

## 能力

- 统一录制事件：导航、点击、填写、下拉、桌面窗口、桌面点击。
- 把事件转成业务步骤和 Workflow DSL。
- 识别 URL、日期、订单号/编号、金额、文件位置等可变内容，生成参数问题。
- 把读取表格的输出自动接到后续 Excel/CSV 写入。

## 使用

```ts
import { buildRecordedWorkflow, inferParameters } from '@dingbantongshi/recorder-core';

const { workflow, hints } = buildRecordedWorkflow(events, {
  workflowId: 'recorded-orders',
  name: '每日订单查询',
});
```

`hints` 包含每个可变字段的问题、原值和变量名；画布可以用它生成录制后的参数提问。

## 开发

```bash
pnpm --filter @dingbantongshi/recorder-core test
pnpm --filter @dingbantongshi/recorder-core typecheck
pnpm --filter @dingbantongshi/recorder-core build
```
