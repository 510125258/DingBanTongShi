#!/usr/bin/env node
import { createAiClientFromEnv } from '../dist/ai.js';
import {
  buildWorkflowCatalog,
  buildWorkflowPrompt,
  parseGeneratedWorkflow,
} from '../dist/aiWorkflow.js';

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
  const prompt = buildWorkflowPrompt(description, buildWorkflowCatalog());
  const result = await client.chat({
    system: prompt.system,
    prompt: prompt.prompt,
    json: true,
    temperature: 0.1,
    maxTokens: 6000,
  });
  const generated = parseGeneratedWorkflow(result.text);
  emit({ ok: true, ...generated, model: result.model });
} catch (error) {
  emit({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
}
