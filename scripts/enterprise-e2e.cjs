const path = require('node:path');
const fs = require('node:fs');

const { chromium } = require(
  path.join(__dirname, '..', 'workers', 'browser-worker', 'node_modules', 'playwright'),
);

const webUrl = process.env.DINGBANTONGSHI_WEB_URL || 'http://127.0.0.1:1420/';
const screenshot = process.env.DINGBANTONGSHI_E2E_SCREENSHOT || '';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await page.goto(webUrl, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: '企业管理' }).click();
    await page.getByRole('heading', { name: '连接企业云端' }).waitFor();

    await page.locator('label:has-text("企业账号") input').fill('owner@yunfan.example');
    await page.locator('label:has-text("密码") input').fill('Yunfan!2026');
    await page.getByRole('button', { name: '登录企业工作区' }).click();
    await page.getByRole('heading', { name: '云帆贸易 · 企业管理' }).waitFor({ timeout: 15_000 });

    const overview = await page.locator('.enterprise-grid').innerText();
    assert(overview.includes('运行总数'), 'overview did not render run totals');

    await page.getByRole('button', { name: '成员' }).click();
    await page.getByRole('cell', { name: '张敏' }).waitFor();
    const members = await page.locator('.data-table').innerText();
    assert(members.includes('李娜'), 'members table did not render the seed member');

    await page.getByRole('button', { name: '设备' }).click();
    await page.getByRole('cell', { name: '财务-PC1' }).waitFor();
    const devices = await page.locator('.data-table').innerText();
    assert(devices.includes('财务-PC1'), 'devices table did not render the seed device');

    await page.getByRole('button', { name: '审计' }).click();
    await page.locator('.audit-list').waitFor();
    const audit = await page.locator('.audit-list').innerText();
    assert(audit.length > 0, 'audit list was empty');

    if (screenshot) {
      fs.mkdirSync(path.dirname(screenshot), { recursive: true });
      await page.screenshot({ path: screenshot, fullPage: true });
    }

    console.log('Enterprise workspace E2E passed: overview, members, devices, audit.');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
