#!/usr/bin/env node
import { createAiClientFromEnv } from '../dist/ai.js';

function emit(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

const started = Date.now();
try {
  const client = createAiClientFromEnv();
  if (!client) {
    emit({ ok: false, error: 'AI 未启用或配置不完整。' });
    process.exit(1);
  }
  const result = await client.chat({
    prompt: '请只回复两个字：pong',
    maxTokens: 2048,
    temperature: 0,
  });
  emit({
    ok: true,
    text: result.text.trim(),
    model: result.model,
    latencyMs: Date.now() - started,
  });
} catch (error) {
  emit({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    latencyMs: Date.now() - started,
  });
  process.exit(1);
}
