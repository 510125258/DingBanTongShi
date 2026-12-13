#!/usr/bin/env node

import { BrowserWorker } from '../dist/index.js';

const startedAt = Date.now();
let worker;

try {
  worker = await BrowserWorker.launch({ headless: true });
  const page = worker.getPage();
  await page.setContent(`
    <button id="go" onclick="document.getElementById('out').textContent = 'clicked'">Go</button>
    <p id="out">ready</p>
  `);
  await worker.click('#go');
  const text = await worker.readText('#out');
  const result = {
    ok: text === 'clicked',
    text,
    browserVersion: worker.browserVersion(),
    durationMs: Date.now() - startedAt,
    nodeRssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
  };

  await worker.close();
  console.log(JSON.stringify(result));
  process.exit(result.ok ? 0 : 1);
} catch (error) {
  if (worker) {
    await worker.close().catch(() => undefined);
  }
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exit(1);
}
