import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AiClient, readAiUsage, summarizeAiUsage, type AiUsageEntry } from '../../src/ai';

let directory = '';

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-ai-usage-'));
  process.env.DINGBANTONGSHI_AI_USAGE_FILE = join(directory, 'usage.json');
});

afterEach(async () => {
  delete process.env.DINGBANTONGSHI_AI_USAGE_FILE;
  if (directory) {
    await rm(directory, { recursive: true, force: true });
  }
});

describe('AI usage accounting', () => {
  it('summarizes today and total usage', () => {
    const entries: AiUsageEntry[] = [
      {
        at: new Date().toISOString(),
        model: 'm',
        provider: 'primary',
        promptTokens: 100,
        completionTokens: 50,
        totalTokens: 150,
        cost: 0.01,
      },
      {
        at: '2020-01-01T00:00:00.000Z',
        model: 'm',
        provider: 'primary',
        promptTokens: 1000,
        completionTokens: 1000,
        totalTokens: 2000,
        cost: 0.02,
      },
    ];
    expect(summarizeAiUsage(entries)).toMatchObject({
      requestsToday: 1,
      tokensToday: 150,
      requestsTotal: 2,
      tokensTotal: 2150,
    });
  });

  it('records tokens and cost, then enforces the daily request limit', async () => {
    const client = new AiClient(
      {
        baseUrl: 'https://ai.example/v1',
        model: 'm',
        pricing: { inputPer1k: 1, outputPer1k: 2 },
        dailyRequestLimit: 1,
      },
      {
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              model: 'm',
              usage: { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500 },
              choices: [{ message: { content: 'ok' } }],
            }),
            { status: 200 },
          ),
      },
    );

    await expect(client.chat({ prompt: 'hello' })).resolves.toMatchObject({ text: 'ok' });
    const entries = await readAiUsage();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ totalTokens: 1500, cost: 2 });
    await expect(client.chat({ prompt: 'again' })).rejects.toThrow(/daily request limit/i);
  });
});
