import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { VisionFallbackBrowser, type VisionBrowserWorker } from '../../src/visionFallback';

class FakeWorker implements VisionBrowserWorker {
  readonly clicks: string[] = [];
  readonly points: Array<{ x: number; y: number; button: string }> = [];
  readonly moves: Array<{ x: number; y: number }> = [];
  readonly screenshots: string[] = [];
  domWorks = false;

  async click(target: string): Promise<void> {
    this.clicks.push(target);
    if (!this.domWorks) {
      throw new Error('locator not found');
    }
  }

  async rightClick(target: string): Promise<void> {
    this.clicks.push(target);
    if (!this.domWorks) {
      throw new Error('locator not found');
    }
  }

  async hover(target: string): Promise<void> {
    this.clicks.push(target);
    if (!this.domWorks) {
      throw new Error('locator not found');
    }
  }

  async clickAt(x: number, y: number, button: 'left' | 'right' = 'left'): Promise<void> {
    this.points.push({ x, y, button });
  }

  async moveAt(x: number, y: number): Promise<void> {
    this.moves.push({ x, y });
  }

  async screenshotViewport(path: string): Promise<void> {
    this.screenshots.push(path);
  }
}

class FakeOcr {
  constructor(private readonly hit: { x: number; y: number } | undefined) {}

  async findText(): Promise<{ text: string; score: number; x: number; y: number } | undefined> {
    return this.hit ? { text: '保存', score: 0.9, ...this.hit } : undefined;
  }
}

let tempDir: string | undefined;

afterEach(async () => {
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

async function options(
  overrides: {
    ocr?: { x: number; y: number };
    image?: { x: number; y: number } | null;
  } = {},
) {
  tempDir = await mkdtemp(join(tmpdir(), 'dingbantongshi-vision-'));
  return {
    screenshotDir: join(tempDir, 'shots'),
    createOcr: async () => new FakeOcr(overrides.ocr),
    locateImage: async () => overrides.image ?? null,
  };
}

describe('VisionFallbackBrowser', () => {
  it('uses the DOM locator first', async () => {
    const worker = new FakeWorker();
    worker.domWorks = true;
    const browser = new VisionFallbackBrowser(worker, await options({ ocr: { x: 1, y: 2 } }));

    await browser.click('css=#save');

    expect(worker.clicks).toEqual(['css=#save']);
    expect(worker.points).toEqual([]);
    expect(worker.screenshots).toEqual([]);
  });

  it('falls back to OCR after the DOM locator fails', async () => {
    const worker = new FakeWorker();
    const browser = new VisionFallbackBrowser(worker, await options({ ocr: { x: 40, y: 60 } }));

    await browser.click('css=#save || ocr=保存');

    expect(worker.points).toEqual([{ x: 40, y: 60, button: 'left' }]);
    expect(worker.screenshots).toHaveLength(1);
  });

  it('falls back to an image template', async () => {
    const worker = new FakeWorker();
    const browser = new VisionFallbackBrowser(worker, await options({ image: { x: 120, y: 80 } }));

    await browser.click('image=data:image/png;base64,AAAA');

    expect(worker.points).toEqual([{ x: 120, y: 80, button: 'left' }]);
  });

  it('supports right click and hover at a vision match', async () => {
    const worker = new FakeWorker();
    const browser = new VisionFallbackBrowser(worker, await options({ image: { x: 10, y: 20 } }));

    await browser.rightClick('image=data:image/png;base64,AAAA');
    await browser.hover('image=data:image/png;base64,AAAA');

    expect(worker.points).toEqual([{ x: 10, y: 20, button: 'right' }]);
    expect(worker.moves).toEqual([{ x: 10, y: 20 }]);
  });

  it('reports both DOM and vision failures', async () => {
    const worker = new FakeWorker();
    const browser = new VisionFallbackBrowser(worker, await options({}));

    await expect(browser.click('css=#save || ocr=保存')).rejects.toThrow(
      /locator not found; vision fallback failed/,
    );
  });
});
