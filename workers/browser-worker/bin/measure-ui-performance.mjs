#!/usr/bin/env node

import { chromium } from 'playwright';

const cdpUrl = process.env.DINGBANTONGSHI_CDP_URL?.trim() || 'http://127.0.0.1:9222';
const throttle = Math.max(1, Number(process.env.DINGBANTONGSHI_CPU_THROTTLE) || 6);
const cores = Math.max(1, Number(process.env.DINGBANTONGSHI_CPU_CORES) || 2);
const views = [
  ['我的任务', '全部任务'],
  ['运行历史', '运行历史'],
  ['模板管理', '模板'],
  ['通用设置', '通用设置'],
  ['诊断工具', '选择器健康'],
];

const browser = await chromium.connectOverCDP(cdpUrl);
const page = browser.contexts().flatMap((context) => context.pages())[0];
if (!page) {
  throw new Error(`no page found at ${cdpUrl}`);
}

const session = await page.context().newCDPSession(page);
await session.send('Emulation.setCPUThrottlingRate', { rate: throttle });
await session.send('Emulation.setHardwareConcurrencyOverride', { hardwareConcurrency: cores });

const result = { cpuThrottle: throttle, hardwareConcurrency: cores };
try {
  const started = Date.now();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('新建任务', { exact: true }).first().waitFor({ timeout: 60_000 });
  result.bootMs = Date.now() - started;

  for (const [nav, marker] of views) {
    const viewStarted = Date.now();
    await page.getByText(nav, { exact: true }).first().click({ force: true });
    await page.getByText(marker, { exact: false }).last().waitFor({ timeout: 60_000 });
    result[nav] = Date.now() - viewStarted;
  }
} finally {
  await session.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await session
    .send('Emulation.setHardwareConcurrencyOverride', { hardwareConcurrency: 8 })
    .catch(() => undefined);
  await browser.close();
}

console.log(JSON.stringify(result, null, 2));
