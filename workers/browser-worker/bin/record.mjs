#!/usr/bin/env node

import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

import { BrowserRecorder, BrowserWorker } from '../dist/index.js';

const url = process.argv[2];
const readyIndex = process.argv.indexOf('--ready-file');
const readyFile = readyIndex >= 0 ? process.argv[readyIndex + 1] : undefined;

if (!url) {
  console.error('usage: dingbantongshi-record <url>');
  console.error('在浏览器里正常操作，回到终端按 Enter 结束录制。');
  process.exit(2);
}

const worker = await BrowserWorker.launch({ headless: false });

try {
  const recorder = await BrowserRecorder.attach(worker.getPage());
  await worker.open(url);
  if (readyFile) {
    writeFileSync(readyFile, 'ready', 'utf8');
  }

  console.error('录制中：在浏览器里完成一次操作，然后回到终端按 Enter 结束。');

  await new Promise((resolve) => {
    const reader = createInterface({ input: process.stdin });
    reader.once('line', () => {
      reader.close();
      resolve();
    });
  });

  const events = await recorder.stop();
  const result = recorder.toWorkflow({
    workflowId: `recorded-${Date.now()}`,
    name: '录制的新任务',
  });

  console.log(JSON.stringify({ events, ...result }, null, 2));
} finally {
  await worker.close();
}
