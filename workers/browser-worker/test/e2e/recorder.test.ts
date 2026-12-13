import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runWorkflow } from '@dingbantongshi/workflow-engine';
import { validateWorkflow } from '@dingbantongshi/workflow-schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BrowserRecorder, BrowserWorker, resolveTarget } from '../../src/index';
import { startFixtureServer, type FixtureServer } from '../fixture-server';

let fixture: FixtureServer;
let browser: BrowserWorker;
let tempDir: string;

function browserPort() {
  return {
    open: (url: string) => browser.open(url),
    click: (target: string) => browser.click(target),
    type: (target: string, value: string) => browser.type(target, value),
    select: (target: string, value: string) => browser.select(target, value),
    download: (target: string, saveTo: string) => browser.download(target, saveTo),
    upload: (target: string, files: string[]) => browser.upload(target, files),
    readTable: (target: string) => browser.readTable(target),
    waitFor: (target: string, timeoutMs?: number) => browser.waitFor(target, timeoutMs),
    screenshot: (path: string) => browser.screenshot(path),
    switchTab: (target: string, timeoutMs?: number) => browser.switchTab(target, timeoutMs),
  };
}

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'dingbantongshi-recorder-'));
  fixture = await startFixtureServer();
  browser = await BrowserWorker.launch({ headless: true });
}, 60000);

afterAll(async () => {
  await browser?.close();
  await fixture?.close();
  await rm(tempDir, { recursive: true, force: true });
});

describe('browser recorder', () => {
  it('records iframe, shadow DOM, right-click and shortcuts', async () => {
    const page = browser.getPage();
    const recorder = await BrowserRecorder.attach(page);
    await page.goto(`${fixture.url}/recorder.html`);

    await page.click('#main-button');
    await page.click('#shadow-button');
    await page.fill('#shadow-input', '影子输入');
    await page.click('#main-button', { button: 'right' });
    await page.keyboard.press('Control+Shift+K');
    await page.frameLocator('#frame').locator('#iframe-button').click();
    await page.waitForTimeout(300);

    const events = await recorder.stop();
    const clicks = events.filter((event) => event.kind === 'browser.click');
    expect(
      clicks.some(
        (event) => event.kind === 'browser.click' && event.target.startsWith('#shadow-host >> '),
      ),
    ).toBe(true);
    expect(clicks.map((event) => event.kind === 'browser.click' && event.target)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^frame=(?:#frame|iframe#frame)>>/)]),
    );
    expect(events.some((event) => event.kind === 'browser.rightClick')).toBe(true);
    expect(
      events.some((event) => event.kind === 'browser.pressKey' && event.key.includes('Control')),
    ).toBe(true);

    const clickTargets = events.flatMap((event) =>
      event.kind === 'browser.click' ? [event.target] : [],
    );
    const shadowTarget = clickTargets.find((target) => target.startsWith('#shadow-host >> '));
    const frameTarget = clickTargets.find((target) => target.startsWith('frame='));
    expect(shadowTarget).toBeTruthy();
    expect(frameTarget).toBeTruthy();
    expect(await resolveTarget(page, shadowTarget!).count()).toBe(1);
    expect(await resolveTarget(page, frameTarget!).count()).toBe(1);

    const { workflow } = recorder.toWorkflow({ name: '录制覆盖测试' });
    const types = workflow.nodes.map((node) => node.type);
    expect(types).toContain('browser.click');
    expect(types).toContain('browser.rightClick');
    expect(types).toContain('browser.pressKey');
    expect(validateWorkflow(workflow).valid).toBe(true);
  }, 30000);

  it('records interactions as readable workflow steps', async () => {
    const page = browser.getPage();
    const recorder = await BrowserRecorder.attach(page);
    await page.goto(`${fixture.url}/`);

    await page.fill('#name', '张三');
    await page.selectOption('#plan', 'pro');
    await page.click('#submit');
    await page.waitForTimeout(300);

    const events = await recorder.stop();
    expect(events.some((event) => event.kind === 'browser.navigate')).toBe(true);
    expect(events.some((event) => event.kind === 'browser.type')).toBe(true);
    expect(events.some((event) => event.kind === 'browser.select')).toBe(true);
    expect(events.some((event) => event.kind === 'browser.click')).toBe(true);

    const { workflow } = recorder.toWorkflow({
      workflowId: 'recorded-fixture',
      name: '录制测试',
    });

    expect(workflow.nodes.map((node) => node.type)).toContain('browser.open');
    expect(workflow.nodes.map((node) => node.type)).toContain('browser.type');
    expect(workflow.nodes.map((node) => node.type)).toContain('browser.select');
    expect(workflow.nodes.some((node) => node.title?.includes('姓名'))).toBe(true);
    expect(workflow.nodes.some((node) => node.title?.includes('#name'))).toBe(false);
    expect(validateWorkflow(workflow).valid).toBe(true);
  }, 30000);

  it('records fallback selectors and tab switches', async () => {
    const page = browser.getPage();
    const recorder = await BrowserRecorder.attach(page);
    await page.goto(`${fixture.url}/recorder.html`);

    const [popup] = await Promise.all([page.waitForEvent('popup'), page.click('#open-popup')]);
    await popup.waitForLoadState('domcontentloaded');
    await popup.click('#tab-button');
    await popup.waitForTimeout(1000);

    const events = await recorder.stop();
    const clickTargets = events.flatMap((event) =>
      event.kind === 'browser.click' ? [event.target] : [],
    );
    expect(clickTargets).toContain('#open-popup || text=打开新标签');
    expect(clickTargets).toContain('#tab-button || text=新标签按钮');
    const tab = events.find((event) => event.kind === 'browser.tab');
    expect(tab?.kind).toBe('browser.tab');
    if (tab?.kind === 'browser.tab') {
      expect(tab.target).toContain('/new-tab.html');
    }

    const { workflow } = recorder.toWorkflow({ name: '标签页录制' });
    expect(workflow.nodes.map((node) => node.type)).toEqual([
      'browser.open',
      'browser.click',
      'browser.switchTab',
      'browser.click',
    ]);
    expect(validateWorkflow(workflow).valid).toBe(true);

    const result = await runWorkflow(workflow, { browser: browserPort() });
    expect(result.status).toBe('success');
    await browser.switchTab('/recorder.html');
    await popup.close();
  }, 30000);

  it('records an uploaded file and replays it', async () => {
    const page = browser.getPage();
    const recorder = await BrowserRecorder.attach(page);
    await page.goto(`${fixture.url}/upload.html`);
    await page.setInputFiles('#upload', {
      name: 'orders.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('order,amount\nA-1,100\n'),
    });
    await page.waitForTimeout(500);

    const events = await recorder.stop();
    expect(events).toContainEqual(
      expect.objectContaining({ kind: 'browser.fileUpload', files: ['orders.csv'] }),
    );

    const { workflow } = recorder.toWorkflow({ name: '上传录制' });
    const upload = workflow.nodes.find((node) => node.type === 'browser.upload');
    expect(upload?.params).toMatchObject({ files: ['orders.csv'] });

    const filePath = join(tempDir, 'orders.csv');
    await writeFile(filePath, 'order,amount\nA-1,100\n');
    if (upload?.params) upload.params.files = [filePath];
    const result = await runWorkflow(workflow, { browser: browserPort() });
    expect(result.status).toBe('success');
    expect(await page.locator('#upload-result').innerText()).toBe('orders.csv');
  }, 30000);

  it('records a download and replays it', async () => {
    const page = browser.getPage();
    const recorder = await BrowserRecorder.attach(page);
    await page.goto(`${fixture.url}/download.html`);
    await Promise.all([page.waitForEvent('download'), page.click('#download-link')]);
    await page.waitForTimeout(800);

    const events = await recorder.stop();
    const recorded = events.find((event) => event.kind === 'browser.fileDownload');
    expect(recorded?.kind).toBe('browser.fileDownload');
    if (recorded?.kind === 'browser.fileDownload') {
      expect(recorded.path).toContain('report.csv');
      expect(recorded.target).toContain('#download-link');
    }

    const { workflow } = recorder.toWorkflow({ name: '下载录制' });
    const download = workflow.nodes.find((node) => node.type === 'browser.download');
    expect(download).toBeTruthy();
    const saveTo = join(tempDir, 'report.csv');
    if (download?.params) download.params.saveTo = saveTo;
    const result = await runWorkflow(workflow, { browser: browserPort() });
    expect(result.status).toBe('success');
    expect(existsSync(saveTo)).toBe(true);
  }, 30000);
});
