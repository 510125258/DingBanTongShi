# AI 路由、隐私与评测

本地 AI 客户端兼容 OpenAI Chat Completions 协议，支持主备端点、按模态选模型、发送前脱敏和离线评测集。

## 配置

桌面端「设置 → AI 能力」可填写主服务、备用服务、主备 API Key，并开关「发送前脱敏」。运行器读取的 JSON 结构：

```json
{
  "enabled": true,
  "baseUrl": "https://api.deepseek.com/v1",
  "model": "deepseek-chat",
  "apiKey": "…",
  "models": { "json": "deepseek-chat", "vision": "qwen-vl-max" },
  "fallback": {
    "baseUrl": "https://api.openai.com/v1",
    "model": "gpt-4o-mini",
    "apiKey": "…"
  },
  "privacyRedaction": true,
  "autoRepair": true
}
```

- `models.json` / `models.vision` 用于 JSON 输出和图像请求的模型覆盖。
- `fallback` 在主端点网络错误、HTTP 错误或无内容时启用；返回结果的 `provider` 为 `primary` 或 `fallback`。
- `privacyRedaction` 默认开启，发送前隐藏 Bearer Token、API Key、token/secret/password 赋值。邮箱和手机号不默认脱敏，避免破坏业务字段提取。

## 评测

`workers/browser-worker/bin/ai-eval.mjs` 读取评测集并逐条调用当前 AI 配置：

```bash
pnpm --filter @dingbantongshi/browser-worker build
DINGBANTONGSHI_AI_CONFIG='{"enabled":true,"baseUrl":"…","model":"…"}' \
  pnpm --filter @dingbantongshi/browser-worker ai:eval
```

默认评测集：`workers/browser-worker/test/fixtures/ai-eval.json`。每个用例支持 `contains`、`regex`、`jsonKeys` 断言，也可传入自定义评测集路径。输出为 JSON 汇总，失败时退出码为 1。

评测集只验证可机器判定的格式和关键字段，不替代人工质量评估。

## 用量、成本与本地配额

- AiClient 每次成功请求后把 model、provider、prompt/completion/total tokens 和预估成本追加到 `%LOCALAPPDATA%\DingBanTongShi\ai-usage.json`（可用 `DINGBANTONGSHI_AI_USAGE_FILE` 覆盖），最多保留 2000 条。
- 设置页可填写输入/输出每千 Token 价格和每日请求上限；达到上限后新的 AI 请求会直接失败并提示，不会继续消耗额度。
- 设置页显示今日与累计请求数、Token 和预估成本；成本只是按本地价格估算，不等于供应商账单。

## 边界

- 当前不代理云端模型配额和计费；API Key 由本机 DPAPI 保存。成本估算依赖用户填写价格，不自动读取供应商价目表。
- 评测集是固定样例，不包含模型漂移监控、人工评分或在线 A/B。
- 发送前脱敏只处理文本凭据模式，不处理图片内容；图片隐私需要人工确认或在采集端遮罩。
