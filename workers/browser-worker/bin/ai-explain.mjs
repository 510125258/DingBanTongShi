#!/usr/bin/env node
import { createAiClientFromEnv } from '../dist/ai.js';
import { buildFailurePrompt, parseFailureExplanation } from '../dist/aiExplain.js';

function readStdin() {
  return new Promise((resolve, reject) => {
    let text = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      text += chunk;
      if (text.length > 500_000) {
        reject(new Error('诊断请求过大'));
        process.stdin.destroy();
      }
    });
    process.stdin.on('end', () => resolve(text));
    process.stdin.on('error', reject);
  });
}

function emit(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

try {
  const raw = await readStdin();
  const payload = JSON.parse(raw);
  const client = createAiClientFromEnv();
  if (!client) {
    emit({ ok: false, error: 'AI 未启用或配置不完整。' });
    process.exit(1);
  }
  const prompt = buildFailurePrompt(payload);
  const result = await client.chat({
    system: prompt.system,
    prompt: prompt.prompt,
    json: true,
    temperature: 0.1,
    maxTokens: 900,
  });
  const explanation = parseFailureExplanation(result.text);
  emit({ ok: true, explanation, model: result.model });
} catch (error) {
  emit({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
}
