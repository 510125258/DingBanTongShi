import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BrowserWorker } from '../../src/index';
import { startFixtureServer, type FixtureServer } from '../fixture-server';

let fixture: FixtureServer;
let worker: BrowserWorker;
let tempDir: string;

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'dingbantongshi-browser-'));
  fixture = await startFixtureServer();
  worker = await BrowserWorker.launch({ headless: true });
  await worker.open(`${fixture.url}/`);
}, 60000);

afterAll(async () => {
  await worker?.close();
  await fixture?.close();
  await rm(tempDir, { recursive: true, force: true });
});

describe('browser worker e2e', () => {
  it('reads page text', async () => {
    expect(await worker.readText('#title')).toBe('DingBanTongShi 测试页');
  });

  it('fills, clicks, and selects', async () => {
    await worker.type('#name', '张三');
    await worker.click('#submit');
    expect(await worker.readText('#result')).toContain('张三');

    await worker.select('#plan', 'pro');
    expect(await worker.readValue('#plan')).toBe('pro');
  });

  it('reads a table', async () => {
    expect(await worker.readTable('#orders')).toEqual([
      ['订单', '金额'],
      ['A-1', '100'],
      ['B-2', '200'],
    ]);
  });

  it('works inside an iframe', async () => {
    await worker.click('frame=#frame >> #iframe-button');
    expect(await worker.readText('frame=#frame >> #iframe-text')).toBe('iframe clicked');
  });

  it('works inside an open shadow root', async () => {
    await worker.click('my-card >> #shadow-button');
    expect(await worker.readText('my-card >> #shadow-text')).toBe('shadow clicked');
    await worker.assert('my-card >> #shadow-text', {
      kind: 'text',
      expected: 'shadow clicked',
      timeoutMs: 2000,
    });
  });

  it('evaluates page scripts', async () => {
    expect(await worker.evaluate('1 + 2')).toBe(3);
  });

  it('waits for an API response', async () => {
    const [response] = await Promise.all([
      worker.waitForResponse({ url: '/api/orders', status: 200, timeoutMs: 5000 }),
      worker.evaluate("fetch('/api/orders').then((r) => r.text())"),
    ]);
    expect(response.status).toBe(200);
    expect(response.body).toContain('A-1');
  });

  it('exports the page as PDF and HTML', async () => {
    const pdf = join(tempDir, 'page.pdf');
    await worker.savePage(pdf, 'pdf');
    expect((await stat(pdf)).size).toBeGreaterThan(100);
    const html = join(tempDir, 'page.html');
    await worker.savePage(html, 'html', '#title');
    expect(await readFile(html, 'utf8')).toContain('DingBanTongShi');
  });

  it('asserts element existence, count, text and attributes', async () => {
    await worker.assert('#title', { kind: 'exists' });
    await worker.assert('#orders tr', { kind: 'count', expected: '3' });
    await worker.assert('#title', { kind: 'text', expected: 'DingBanTongShi' });
    await worker.assert('#name', { kind: 'attribute', attribute: 'type', expected: 'text' });
    await expect(
      worker.assert('#missing-element', { kind: 'exists', timeoutMs: 200 }),
    ).rejects.toThrow();
  });

  it('downloads a file', async () => {
    const saveTo = join(tempDir, 'report.csv');
    await worker.download('#download', saveTo);

    const content = await readFile(saveTo, 'utf8');
    expect(content).toContain('A-1,100');
  });

  it('uploads a file', async () => {
    const uploadPath = join(tempDir, 'upload.txt');
    await writeFile(uploadPath, 'hello', 'utf8');

    await worker.upload('#upload', [uploadPath]);
    expect(await worker.readText('#upload-name')).toBe('upload.txt');
  });

  it('takes a screenshot', async () => {
    const path = join(tempDir, 'shot.png');
    await worker.screenshot(path);

    expect((await stat(path)).size).toBeGreaterThan(0);
  });

  it('supports right click, drag, dates, cookies and storage', async () => {
    await worker.clearCookies();
    await worker.clearStorage('local');
    await worker.clearStorage('session');

    await worker.rightClick('#context-area');
    expect(await worker.readText('#context-result')).toBe('right clicked');

    await worker.drag('#drag-source', '#drop-target');
    expect(await worker.readText('#context-result')).toBe('dragged');

    await worker.fillDate('#date', '2026-12-08');
    expect(await worker.readValue('#date')).toBe('2026-12-08');

    await worker.setCookie({
      name: 'token',
      value: 'abc123',
      url: `${fixture.url}/`,
    });
    expect(await worker.getCookies()).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'token', value: 'abc123' })]),
    );

    await worker.setStorage('local', 'token', 'abc123');
    expect(await worker.getStorage('local', 'token')).toBe('abc123');
    expect(await worker.getStorage('local')).toEqual({ token: 'abc123' });
    await worker.removeStorage('local', 'token');
    expect(await worker.getStorage('local', 'token')).toBeNull();

    const viewportShot = join(tempDir, 'viewport.png');
    const elementShot = join(tempDir, 'element.png');
    await worker.screenshot(viewportShot, { fullPage: false });
    await worker.screenshot(elementShot, { target: '#title' });
    expect((await stat(viewportShot)).size).toBeGreaterThan(0);
    expect((await stat(elementShot)).size).toBeGreaterThan(0);

    await worker.clearCookies();
    expect(await worker.getCookies()).toHaveLength(0);
  });

  it('takes a failure screenshot', async () => {
    const path = join(tempDir, 'failure.png');

    await expect(
      worker.click('#missing', { failureScreenshot: path, timeoutMs: 1000 }),
    ).rejects.toThrow();
    expect((await stat(path)).size).toBeGreaterThan(0);
  });

  it('opens a new tab', async () => {
    const popup = await worker.openInNewTab('#new-tab');
    expect(popup.url()).toContain('/new-tab.html');
    expect(await popup.locator('#tab-text').innerText()).toBe('新标签页');
    await popup.close();
  });

  it('switches into an iframe and back to the main page', async () => {
    await worker.switchFrame('#frame');
    expect(await worker.readText('#iframe-text')).toContain('iframe');
    await worker.click('#iframe-button');
    expect(await worker.readText('#iframe-text')).toBe('iframe clicked');

    await worker.switchFrame();
    expect(await worker.readText('#title')).toBe('DingBanTongShi 测试页');
  });

  it('opens, switches and closes tabs', async () => {
    await worker.newTab(`${fixture.url}/new-tab.html`);
    expect(await worker.readText('#tab-text')).toBe('新标签页');
    await worker.switchTab('1');
    expect(await worker.readText('#title')).toBe('DingBanTongShi 测试页');
    await worker.closeTab('2');
    expect(worker.getPage().url()).toContain('/');
  });

  it('clicks a link that opens a popup and follows it', async () => {
    await worker.clickPopup('#new-tab');
    expect(worker.getPage().url()).toContain('/new-tab.html');
    expect(await worker.readText('#tab-text')).toBe('新标签页');
    await worker.switchTab('1');
    await worker.closeTab('2');
  });

  it('accepts, dismisses and fills dialogs', async () => {
    await worker.setDialogPolicy(true);
    await worker.click('#dialog-confirm');
    expect(await worker.readText('#dialog-result')).toBe('confirmed');

    await worker.setDialogPolicy(false);
    await worker.click('#dialog-confirm');
    expect(await worker.readText('#dialog-result')).toBe('dismissed');

    await worker.setDialogPolicy(true, 'DingBanTongShi');
    await worker.click('#dialog-prompt');
    expect(await worker.readText('#dialog-result')).toBe('DingBanTongShi');

    await worker.setDialogPolicy(true);
    await worker.click('#dialog-alert');
  });

  it('works inside nested iframes', async () => {
    await worker.open(`${fixture.url}/nested-outer.html`);
    await worker.click('frame=#outer >> frame=#inner >> #iframe-button');
    expect(await worker.readText('frame=#outer >> frame=#inner >> #iframe-text')).toBe(
      'iframe clicked',
    );
  });

  it('works inside a sandboxed cross-origin iframe', async () => {
    await worker.open(`${fixture.url}/cross-origin-frame.html`);
    await worker.click('frame=#frame >> #iframe-button');
    expect(await worker.readText('frame=#frame >> #iframe-text')).toBe('cross clicked');
  });

  it('uploads files through a file chooser button', async () => {
    await worker.open(`${fixture.url}/upload.html`);
    const path = join(tempDir, 'chooser.txt');
    await writeFile(path, 'hello', 'utf8');
    await worker.upload('#upload-trigger', [path]);
    expect(await worker.readText('#upload-result')).toBe('chooser.txt');
  });
});
