import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AiClient } from '../../src/ai';
import { BrowserWorker } from '../../src/index';
import { __resetSelectorStatsCacheForTests, rankStrategies } from '../../src/selectorStats';
import { startFixtureServer, type FixtureServer } from '../fixture-server';

let statsDirectory = '';

let fixture: FixtureServer;
let worker: BrowserWorker;

beforeAll(async () => {
  statsDirectory = mkdtempSync(join(tmpdir(), 'dingbantongshi-selector-e2e-'));
  process.env.DINGBANTONGSHI_SELECTOR_STATS = join(statsDirectory, 'stats.json');
  __resetSelectorStatsCacheForTests();
  fixture = await startFixtureServer();
  worker = await BrowserWorker.launch({ headless: true });
  await worker.open(`${fixture.url}/`);
}, 60000);

afterAll(async () => {
  await worker?.close();
  await fixture?.close();
  rmSync(statsDirectory, { recursive: true, force: true });
  delete process.env.DINGBANTONGSHI_SELECTOR_STATS;
});

describe('AI element repair', () => {
  it('retries a failed click with an AI-selected candidate', async () => {
    const client = new AiClient({
      baseUrl: 'http://127.0.0.1:1/v1',
      model: 'fake',
      autoRepair: true,
    });
    client.chat = async () => ({
      text: '{"selector":"css=#submit","confidence":0.95,"reason":"按钮文字匹配"}',
    });
    worker.setAiClient(client);

    await worker.click('#missing-submit', { timeoutMs: 1000 });

    expect(await worker.readText('#result')).toContain('你好');
  });

  it('falls back across authored strategies and remembers the winner', async () => {
    await worker.type('#name', '多策略');
    const target = '#self-heal-missing || #submit';

    await worker.click(target, { timeoutMs: 2000 });

    expect(await worker.readText('#result')).toContain('多策略');
    expect(rankStrategies(target, ['#self-heal-missing', '#submit'])[0]).toBe('#submit');
  });

  it('does not repair when the setting is disabled', async () => {
    const client = new AiClient({
      baseUrl: 'http://127.0.0.1:1/v1',
      model: 'fake',
      autoRepair: false,
    });
    let called = false;
    client.chat = async () => {
      called = true;
      return { text: '{"selector":"css=#submit","confidence":0.95}' };
    };
    worker.setAiClient(client);

    await expect(worker.click('#missing-submit-disabled', { timeoutMs: 500 })).rejects.toThrow();
    expect(called).toBe(false);
  });
});
