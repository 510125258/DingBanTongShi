import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import {
  isVisionStrategy,
  parseVisionCandidate,
  splitVisionStrategies,
  type OcrHit,
  type VisionCandidate,
} from '@dingbantongshi/python-worker-client';

export interface VisionBrowserWorker {
  click(target: string, options?: { timeoutMs?: number }): Promise<void>;
  rightClick?(target: string, timeoutMs?: number): Promise<void>;
  hover?(target: string, options?: { timeoutMs?: number }): Promise<void>;
  clickAt(x: number, y: number, button?: 'left' | 'right'): Promise<void>;
  moveAt(x: number, y: number): Promise<void>;
  screenshotViewport(path: string): Promise<void>;
}

export interface VisionImageHit {
  x: number;
  y: number;
}

export interface VisionFallbackOptions {
  screenshotDir: string;
  createOcr: () => Promise<{
    findText(imagePath: string, text: string): Promise<OcrHit | undefined>;
  }>;
  locateImage: (
    screenshotPath: string,
    template: string,
    threshold: number,
  ) => Promise<VisionImageHit | null>;
}

type VisionAction = 'click' | 'rightClick' | 'hover';

/**
 * Adds OCR / image-template fallback to browser clicks. DOM locators run first;
 * vision strategies only run after the DOM locator fails.
 */
export class VisionFallbackBrowser {
  private ocr:
    { findText(imagePath: string, text: string): Promise<OcrHit | undefined> } | undefined;

  constructor(
    private readonly worker: VisionBrowserWorker,
    private readonly options: VisionFallbackOptions,
  ) {}

  async click(target: string): Promise<void> {
    await this.withFallback(target, 'click');
  }

  async rightClick(target: string): Promise<void> {
    await this.withFallback(target, 'rightClick');
  }

  async hover(target: string): Promise<void> {
    await this.withFallback(target, 'hover');
  }

  private async withFallback(target: string, action: VisionAction): Promise<void> {
    const strategies = splitVisionStrategies(target);
    if (strategies.length === 0) {
      throw new Error('target must not be empty');
    }

    const domStrategies = strategies.filter((strategy) => !isVisionStrategy(strategy));
    const hasVision = strategies.some((strategy) => isVisionStrategy(strategy));
    let domError: unknown;
    if (domStrategies.length > 0) {
      try {
        await this.runDom(domStrategies.join(' || '), action, hasVision ? 3000 : undefined);
        return;
      } catch (error) {
        domError = error;
      }
    }

    const candidates = strategies
      .map((strategy) => parseVisionCandidate(strategy))
      .filter((candidate): candidate is VisionCandidate => Boolean(candidate));
    if (candidates.length === 0) {
      throw domError instanceof Error ? domError : new Error(String(domError));
    }

    const screenshot = await this.captureScreenshot();
    const failures: string[] = [];
    for (const candidate of candidates) {
      try {
        const hit = await this.locate(candidate, screenshot);
        await this.performAction(action, hit.x, hit.y);
        return;
      } catch (error) {
        const label = candidate.kind === 'ocr' ? `OCR「${candidate.text}」` : '图像';
        failures.push(`${label}：${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const original =
      domError instanceof Error
        ? domError.message
        : domError
          ? String(domError)
          : 'no DOM strategy matched';
    throw new Error(`${original}; vision fallback failed: ${failures.join('; ')}`, {
      cause: domError,
    });
  }

  private async runDom(
    target: string,
    action: VisionAction,
    timeoutMs: number | undefined,
  ): Promise<void> {
    if (action === 'click') {
      await this.worker.click(target, timeoutMs === undefined ? undefined : { timeoutMs });
      return;
    }
    if (action === 'rightClick') {
      if (!this.worker.rightClick) {
        throw new Error('browser worker does not support rightClick');
      }
      await this.worker.rightClick(target, timeoutMs);
      return;
    }
    if (!this.worker.hover) {
      throw new Error('browser worker does not support hover');
    }
    await this.worker.hover(target, timeoutMs === undefined ? undefined : { timeoutMs });
  }

  private async captureScreenshot(): Promise<string> {
    await mkdir(this.options.screenshotDir, { recursive: true });
    const screenshot = join(
      this.options.screenshotDir,
      `browser-fallback-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`,
    );
    await this.worker.screenshotViewport(screenshot);
    return screenshot;
  }

  private async locate(
    candidate: VisionCandidate,
    screenshot: string,
  ): Promise<{ x: number; y: number }> {
    if (candidate.kind === 'ocr') {
      this.ocr ??= await this.options.createOcr();
      const hit = await this.ocr.findText(screenshot, candidate.text);
      if (!hit) {
        throw new Error('text not found on page');
      }
      return { x: hit.x, y: hit.y };
    }

    const hit = await this.options.locateImage(screenshot, candidate.template, candidate.threshold);
    if (!hit) {
      throw new Error('template not matched');
    }
    return { x: hit.x, y: hit.y };
  }

  private async performAction(action: VisionAction, x: number, y: number): Promise<void> {
    if (action === 'hover') {
      await this.worker.moveAt(x, y);
      return;
    }
    await this.worker.clickAt(x, y, action === 'rightClick' ? 'right' : 'left');
  }
}
