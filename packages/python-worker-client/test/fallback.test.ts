import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  OcrFallbackDesktopPort,
  splitVisionStrategies,
  type FallbackDesktopPort,
  type FallbackOcrPort,
} from '../src/index';

class FakeDesktop implements FallbackDesktopPort {
  readonly clicks: string[] = [];
  readonly clickPoints: Array<[number, number]> = [];
  readonly clickButtons: string[] = [];
  screenshots: string[] = [];
  screenshotWindows: Array<string | undefined> = [];
  windowRects = new Map<string, { left: number; top: number; width: number; height: number }>();
  waitWindows: Array<[string, number | undefined, boolean | undefined, string | undefined]> = [];
  asserts: Array<[string, string, string | undefined]> = [];
  imageHits: Array<{ x: number; y: number } | null> = [];
  controls: Array<Record<string, unknown>> = [];
  validTargets = new Set<string>();
  types: string[] = [];
  closed = false;

  async window(): Promise<void> {}

  async waitWindow(
    title: string,
    timeoutMs?: number,
    appeared?: boolean,
    titleRe?: string,
  ): Promise<void> {
    this.waitWindows.push([title, timeoutMs, appeared, titleRe]);
  }

  async assert(target: string, kind: string, expected?: string): Promise<void> {
    this.asserts.push([target, kind, expected]);
  }

  async windowRect(
    title?: string,
  ): Promise<{ left: number; top: number; width: number; height: number } | undefined> {
    return title ? this.windowRects.get(title) : undefined;
  }

  async open(): Promise<void> {}

  async click(target: string): Promise<void> {
    this.clicks.push(target);
    if (!this.validTargets.has(target)) {
      throw new Error('control not found');
    }
  }

  async doubleClick(): Promise<void> {}
  async rightClick(): Promise<void> {}
  async scroll(): Promise<void> {}
  async drag(): Promise<void> {}
  async waitFor(): Promise<void> {}
  async readClipboard(): Promise<string> {
    return '';
  }
  async writeClipboard(): Promise<void> {}

  async type(target: string): Promise<void> {
    this.types.push(target);
    if (!this.validTargets.has(target)) {
      throw new Error('control not found');
    }
  }

  async keys(): Promise<void> {}

  async readText(): Promise<string> {
    return '';
  }

  async screenshot(path: string, _target?: string, window?: string): Promise<void> {
    this.screenshots.push(path);
    this.screenshotWindows.push(window);
  }

  async clickAt(x: number, y: number, button = 'left'): Promise<void> {
    this.clickPoints.push([x, y]);
    this.clickButtons.push(button);
  }

  async listControls(): Promise<Array<Record<string, unknown>>> {
    return this.controls;
  }

  async locateImage(): Promise<{
    x: number;
    y: number;
    score: number;
    scale: number;
    width: number;
    height: number;
  } | null> {
    return this.imageHits.length > 0
      ? (() => {
          const hit = this.imageHits.shift() ?? null;
          return hit ? { ...hit, score: 0.95, scale: 1, width: 20, height: 10 } : null;
        })()
      : { x: 200, y: 100, score: 0.95, scale: 1, width: 20, height: 10 };
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

class FakeAi {
  calls = 0;

  constructor(
    private readonly target: string,
    readonly autoRepair = true,
  ) {}

  async chat(): Promise<{ text: string }> {
    this.calls += 1;
    return {
      text: JSON.stringify({
        target: this.target,
        confidence: this.target ? 0.9 : 0,
        reason: 'name matches',
      }),
    };
  }
}

class FakeOcr implements FallbackOcrPort {
  closed = false;

  constructor(private readonly hit: { x: number; y: number } | undefined) {}

  async findText(): Promise<
    { text: string; score: number | null; x: number; y: number } | undefined
  > {
    return this.hit ? { text: '保存', score: 0.9, ...this.hit } : undefined;
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

let tempDir: string | undefined;

afterEach(async () => {
  if (tempDir) {
    await rm(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

async function screenshotDir(): Promise<string> {
  tempDir = await mkdtemp(join(tmpdir(), 'dingbantongshi-fallback-'));
  return join(tempDir, 'shots');
}

describe('splitVisionStrategies', () => {
  it('accepts compact and spaced separators', () => {
    expect(splitVisionStrategies('control_type=Text;name=保存||保存')).toEqual([
      'control_type=Text;name=保存',
      '保存',
    ]);
    expect(splitVisionStrategies('a || b')).toEqual(['a', 'b']);
  });
});

describe('OcrFallbackDesktopPort', () => {
  it('falls back to OCR and clicks the matched text', async () => {
    const desktop = new FakeDesktop();
    const ocr = new FakeOcr({ x: 120, y: 80 });
    const port = new OcrFallbackDesktopPort(desktop, async () => ocr, {
      screenshotDir: await screenshotDir(),
    });

    await port.click('保存');

    expect(desktop.clicks).toEqual(['保存']);
    expect(desktop.clickPoints).toEqual([[120, 80]]);
    expect(desktop.screenshots).toHaveLength(1);
  });

  it('crops OCR to the target window and offsets clicks to screen coordinates', async () => {
    const desktop = new FakeDesktop();
    desktop.windowRects.set('QQ', { left: 100, top: 200, width: 600, height: 400 });
    const port = new OcrFallbackDesktopPort(desktop, async () => new FakeOcr({ x: 10, y: 20 }), {
      screenshotDir: await screenshotDir(),
    });

    await port.click('ocr=登录', 'QQ');

    expect(desktop.screenshotWindows).toEqual(['QQ']);
    expect(desktop.clickPoints).toEqual([[110, 220]]);
  });

  it('clicks window-relative coordinates from the recorder', async () => {
    const desktop = new FakeDesktop();
    desktop.windowRects.set('WPS', { left: 100, top: 50, width: 800, height: 600 });
    const port = new OcrFallbackDesktopPort(desktop, async () => new FakeOcr(undefined), {
      screenshotDir: await screenshotDir(),
    });

    await port.click('@120,80', 'WPS');

    expect(desktop.clicks).toEqual([]);
    expect(desktop.clickPoints).toEqual([[220, 130]]);
  });

  it('right-clicks window-relative coordinates', async () => {
    const desktop = new FakeDesktop();
    desktop.windowRects.set('WPS', { left: 100, top: 50, width: 800, height: 600 });
    const port = new OcrFallbackDesktopPort(desktop, async () => new FakeOcr(undefined), {
      screenshotDir: await screenshotDir(),
    });

    await port.rightClick('@10,20', 'WPS');

    expect(desktop.clickPoints).toEqual([[110, 70]]);
    expect(desktop.clickButtons).toEqual(['right']);
  });

  it('falls back to window-relative coordinates when the image anchor misses', async () => {
    const desktop = new FakeDesktop();
    desktop.windowRects.set('WPS', { left: 100, top: 50, width: 800, height: 600 });
    desktop.imageHits = [null];
    const port = new OcrFallbackDesktopPort(desktop, async () => new FakeOcr(undefined), {
      screenshotDir: await screenshotDir(),
    });

    await port.click('image=data:image/png;base64,AAAA || @10,20', 'WPS');

    expect(desktop.clickPoints).toEqual([[110, 70]]);
  });

  it('uses the image anchor before window-relative coordinates', async () => {
    const desktop = new FakeDesktop();
    desktop.windowRects.set('WPS', { left: 100, top: 50, width: 800, height: 600 });
    desktop.imageHits = [{ x: 20, y: 30 }];
    const port = new OcrFallbackDesktopPort(desktop, async () => new FakeOcr(undefined), {
      screenshotDir: await screenshotDir(),
    });

    await port.click('image=data:image/png;base64,AAAA || @10,20', 'WPS');

    expect(desktop.clickPoints).toEqual([[120, 80]]);
  });

  it('falls back to relative coordinates when OCR misses', async () => {
    const desktop = new FakeDesktop();
    desktop.windowRects.set('WPS', { left: 100, top: 50, width: 800, height: 600 });
    const port = new OcrFallbackDesktopPort(desktop, async () => new FakeOcr(undefined), {
      screenshotDir: await screenshotDir(),
    });

    await port.click('ocr=保存 || @10,20', 'WPS');

    expect(desktop.clickPoints).toEqual([[110, 70]]);
  });

  it('rejects window-relative coordinates without a window rectangle', async () => {
    const desktop = new FakeDesktop();
    const port = new OcrFallbackDesktopPort(desktop, async () => new FakeOcr(undefined), {
      screenshotDir: await screenshotDir(),
    });

    await expect(port.click('@10,20', 'WPS')).rejects.toThrow(/window-relative/);
  });

  it('delegates optional desktop capabilities instead of hiding them', async () => {
    const desktop = new FakeDesktop();
    const port = new OcrFallbackDesktopPort(desktop, async () => new FakeOcr(undefined), {
      screenshotDir: await screenshotDir(),
    });

    await port.waitWindow('QQ', 5000, true);
    await port.assert('auto_id=save', 'exists');
    await port.screenshot('window.png', 'Button', 'QQ', '0,0,10,10');

    expect(desktop.waitWindows).toEqual([['QQ', 5000, true, undefined]]);
    expect(desktop.asserts).toEqual([['auto_id=save', 'exists', undefined]]);
    expect(desktop.screenshots).toEqual(['window.png']);
    expect(desktop.screenshotWindows).toEqual(['QQ']);
  });

  it('does not use OCR for locator targets', async () => {
    const desktop = new FakeDesktop();
    let created = false;
    const port = new OcrFallbackDesktopPort(
      desktop,
      async () => {
        created = true;
        return new FakeOcr({ x: 1, y: 2 });
      },
      { screenshotDir: await screenshotDir() },
    );

    await expect(port.click('auto_id=saveButton')).rejects.toThrow('control not found');

    expect(created).toBe(false);
  });

  it('reports when OCR cannot find the text', async () => {
    const desktop = new FakeDesktop();
    const port = new OcrFallbackDesktopPort(desktop, async () => new FakeOcr(undefined), {
      screenshotDir: await screenshotDir(),
    });

    await expect(port.click('保存')).rejects.toThrow('vision fallback');

    expect(desktop.clickPoints).toEqual([]);
  });

  it('supports an explicit ocr= prefix', async () => {
    const desktop = new FakeDesktop();
    const ocr = new FakeOcr({ x: 5, y: 6 });
    const port = new OcrFallbackDesktopPort(desktop, async () => ocr, {
      screenshotDir: await screenshotDir(),
    });

    await port.click('ocr=保存');

    expect(desktop.clickPoints).toEqual([[5, 6]]);
  });

  it('falls back to an image template', async () => {
    const desktop = new FakeDesktop();
    const ocr = new FakeOcr(undefined);
    const port = new OcrFallbackDesktopPort(desktop, async () => ocr, {
      screenshotDir: await screenshotDir(),
    });

    await port.click('image=data:image/png;base64,AAAA');

    expect(desktop.clickPoints).toEqual([[200, 100]]);
    expect(desktop.screenshots).toHaveLength(1);
  });

  it('tries OCR then image in order', async () => {
    const desktop = new FakeDesktop();
    desktop.imageHits = [{ x: 77, y: 66 }];
    const ocr = new FakeOcr(undefined);
    const port = new OcrFallbackDesktopPort(desktop, async () => ocr, {
      screenshotDir: await screenshotDir(),
    });

    await port.click('ocr=保存 || image=data:image/png;base64,AAAA');

    expect(desktop.clickPoints).toEqual([[77, 66]]);
  });

  it('tries UIA before vision fallbacks', async () => {
    const desktop = new FakeDesktop();
    const ocr = new FakeOcr({ x: 1, y: 2 });
    const port = new OcrFallbackDesktopPort(desktop, async () => ocr, {
      screenshotDir: await screenshotDir(),
    });

    await port.click('auto_id=saveButton || ocr=保存');

    expect(desktop.clicks).toEqual(['auto_id=saveButton']);
    expect(desktop.clickPoints).toEqual([[1, 2]]);
  });

  it('uses a right click on an image match', async () => {
    const desktop = new FakeDesktop();
    const port = new OcrFallbackDesktopPort(desktop, async () => new FakeOcr(undefined), {
      screenshotDir: await screenshotDir(),
    });

    await port.rightClick('image=data:image/png;base64,AAAA');

    expect(desktop.clickButtons).toEqual(['right']);
  });

  it('repairs a failed UIA target with AI-selected controls', async () => {
    const desktop = new FakeDesktop();
    desktop.validTargets.add('auto_id=saveButton');
    desktop.controls = [
      {
        control_type: 'Button',
        name: '保存',
        automation_id: 'saveButton',
        class_name: 'Button',
      },
    ];
    const ai = new FakeAi('auto_id=saveButton');
    const port = new OcrFallbackDesktopPort(desktop, async () => new FakeOcr(undefined), {
      screenshotDir: await screenshotDir(),
      ai,
    });

    await port.click('auto_id=missing');

    expect(desktop.clicks).toEqual(['auto_id=missing', 'auto_id=saveButton']);
    expect(ai.calls).toBe(1);
  });

  it('waits for a window control while the desktop app is still loading', async () => {
    class RetryDesktop extends FakeDesktop {
      attempts = 0;

      override async click(target: string): Promise<void> {
        this.attempts += 1;
        if (this.attempts < 3) {
          throw new Error('control not found');
        }
        this.clicks.push(target);
      }
    }

    const desktop = new RetryDesktop();
    const port = new OcrFallbackDesktopPort(desktop, async () => new FakeOcr(undefined), {
      screenshotDir: await screenshotDir(),
    });

    await port.click('control_type=Image;name=close', 'MusicTransform');

    expect(desktop.attempts).toBe(3);
    expect(desktop.clicks).toEqual(['control_type=Image;name=close']);
  });

  it('repairs a failed desktop type action', async () => {
    const desktop = new FakeDesktop();
    desktop.validTargets.add('control_type=Edit;name=文件名');
    desktop.controls = [
      {
        control_type: 'Edit',
        name: '文件名',
        automation_id: '',
        class_name: 'Edit',
      },
    ];
    const ai = new FakeAi('control_type=Edit;name=文件名');
    const port = new OcrFallbackDesktopPort(desktop, async () => new FakeOcr(undefined), {
      screenshotDir: await screenshotDir(),
      ai,
    });

    await port.type('auto_id=missing-edit', 'report.txt');

    expect(desktop.types).toEqual(['auto_id=missing-edit', 'control_type=Edit;name=文件名']);
  });

  it('does not repair when auto repair is disabled', async () => {
    const desktop = new FakeDesktop();
    desktop.controls = [
      { control_type: 'Button', name: '保存', automation_id: 'saveButton', class_name: 'Button' },
    ];
    const ai = new FakeAi('auto_id=saveButton', false);
    const port = new OcrFallbackDesktopPort(desktop, async () => new FakeOcr(undefined), {
      screenshotDir: await screenshotDir(),
      ai,
    });

    await expect(port.click('auto_id=missing')).rejects.toThrow('control not found');
    expect(ai.calls).toBe(0);
  });

  it('closes the fallback worker and desktop once', async () => {
    const desktop = new FakeDesktop();
    const ocr = new FakeOcr({ x: 1, y: 1 });
    const port = new OcrFallbackDesktopPort(desktop, async () => ocr, {
      screenshotDir: await screenshotDir(),
    });

    await port.click('保存');
    await port.close();

    expect(ocr.closed).toBe(true);
    expect(desktop.closed).toBe(true);
  });
});
