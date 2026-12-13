#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { createAiClientFromEnv } from '../dist/ai.js';

function emit(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function jsonKeys(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.keys(value);
}

const fixturePath = resolve(
  process.argv[2] ?? new URL('../test/fixtures/ai-eval.json', import.meta.url).pathname,
);
let fixtures;
try {
  fixtures = JSON.parse(await readFile(fixturePath, 'utf8'));
} catch (error) {
  emit({ ok: false, error: `无法读取评测集：${error instanceof Error ? error.message : error}` });
  process.exit(2);
}
if (!Array.isArray(fixtures) || fixtures.length === 0) {
  emit({ ok: false, error: '评测集必须是非空数组。' });
  process.exit(2);
}

const client = createAiClientFromEnv();
if (!client) {
  emit({ ok: false, error: 'AI 未启用或配置不完整。' });
  process.exit(2);
}

const results = [];
for (const fixture of fixtures) {
  const started = Date.now();
  const name = String(fixture.name ?? 'unnamed');
  try {
    const result = await client.chat({
      prompt: String(fixture.prompt ?? ''),
      ...(fixture.system ? { system: String(fixture.system) } : {}),
      ...(fixture.json ? { json: true } : {}),
      temperature: fixture.temperature ?? 0,
    });
    const text = result.text.trim();
    const failures = [];
    for (const expected of fixture.contains ?? []) {
      if (!text.includes(String(expected))) failures.push(`缺少文本：${expected}`);
    }
    if (fixture.regex && !new RegExp(String(fixture.regex), 'i').test(text)) {
      failures.push(`正则不匹配：${fixture.regex}`);
    }
    if (fixture.jsonKeys?.length) {
      try {
        const parsed = JSON.parse(text);
        const keys = jsonKeys(parsed);
        for (const key of fixture.jsonKeys) {
          if (!keys.includes(String(key))) failures.push(`JSON 缺少字段：${key}`);
        }
      } catch {
        failures.push('输出不是有效 JSON');
      }
    }
    results.push({
      name,
      ok: failures.length === 0,
      durationMs: Date.now() - started,
      model: result.model,
      provider: result.provider,
      failures,
    });
  } catch (error) {
    results.push({
      name,
      ok: false,
      durationMs: Date.now() - started,
      failures: [error instanceof Error ? error.message : String(error)],
    });
  }
}

const passed = results.filter((result) => result.ok).length;
emit({
  ok: passed === results.length,
  passed,
  total: results.length,
  results,
});
process.exit(passed === results.length ? 0 : 1);
