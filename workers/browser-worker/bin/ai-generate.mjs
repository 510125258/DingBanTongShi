#!/usr/bin/env node
import { createAiClientFromEnv } from '../dist/ai.js';
import {
  buildActionCatalog,
  buildGenerationPrompt,
  validateGeneratedSteps,
} from '../dist/aiGenerate.js';

function readStdin() {
  return new Promise((resolve, reject) => {
    let text = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      text += chunk;
      if (text.length > 20_000) {
        reject(new Error('流程描述过长'));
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
  const description = (await readStdin()).trim();
  if (!description) {
    emit({ ok: false, error: '流程描述不能为空。' });
    process.exit(1);
  }
  const client = createAiClientFromEnv();
  if (!client) {
    emit({ ok: false, error: 'AI 未启用或配置不完整。' });
    process.exit(1);
  }
  const prompt = buildGenerationPrompt(description, buildActionCatalog());
  const result = await client.chat({
    system: prompt.system,
    prompt: prompt.prompt,
    json: true,
    temperature: 0.1,
    maxTokens: 3000,
  });
  const cleaned = result.text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new Error('AI 没有返回可解析的步骤 JSON。');
  }
  const parsed = JSON.parse(cleaned.slice(start, end + 1));
  const generated = validateGeneratedSteps(parsed);
  emit({ ok: true, ...generated, model: result.model });
} catch (error) {
  emit({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
}
