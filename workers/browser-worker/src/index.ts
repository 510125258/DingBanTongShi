import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import {
  chromium,
  type Browser,
  type BrowserContext,
  type Frame,
  type FrameLocator,
  type Locator,
  type Page,
  type Request,
  type Response,
  type Route,
  type WebSocket as PwWebSocket,
} from 'playwright';

import type { AiClient } from './ai.js';
import { buildRepairPrompt, parseRepairSelector, type ElementCandidate } from './elementRepair.js';
import { rankStrategies, recordStrategy } from './selectorStats.js';
export { MobileWorker, parseUiNodes, type MobileNode } from '@dingbantongshi/mobile-worker';
export {
  mobileFallbackCandidates,
  type MobileFallbackCandidate,
} from '@dingbantongshi/mobile-worker';

export interface TargetFrameSpec {
  selector?: string;
  url?: string;
}

export interface TargetSpec {
  frame?: string;
  frameUrl?: string;
  /** Nested frame path, outermost first. */
  frames?: TargetFrameSpec[];
  chain: string[];
  /** Ordered fallback strategies separated by " || ". */
  multi?: string[];
}

export function parseTarget(target: string): TargetSpec {
  const raw = target.trim();
  if (!raw) {
    throw new Error('target must not be empty');
  }

  const multi = raw
    .split(' || ')
    .map((part) => part.trim())
    .filter(Boolean);
  if (multi.length > 1) {
    return { chain: [], multi };
  }

  const parts = raw
    .split('>>')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    throw new Error('target must contain at least one selector');
  }

  const frames: TargetFrameSpec[] = [];
  let index = 0;
  while (index < parts.length) {
    const part = parts[index]!;
    if (part.startsWith('frame-url=')) {
      const encoded = part.slice('frame-url='.length).trim();
      if (!encoded) {
        throw new Error('frame URL must not be empty');
      }
      frames.push({ url: decodeURIComponent(encoded) });
      index += 1;
      continue;
    }
    if (part.startsWith('frame=')) {
      const selector = part.slice('frame='.length).trim();
      if (!selector) {
        throw new Error('frame selector must not be empty');
      }
      frames.push({ selector });
      index += 1;
      continue;
    }
    break;
  }

  const chain = parts.slice(index);
  if (chain.length === 0) {
    throw new Error('frame target must include an inner selector');
  }
  if (frames.length === 1) {
    return { frame: frames[0]!.selector, frameUrl: frames[0]!.url, chain };
  }
  if (frames.length > 1) {
    return {
      frames,
      frame: frames[0]!.selector,
      frameUrl: frames[0]!.url,
      chain,
    };
  }
  return { chain };
}

function looksLikeSelector(selector: string): boolean {
  if (selector.startsWith('css=') || selector.startsWith('text=')) {
    return true;
  }
  if (selector.startsWith('#') || selector.startsWith('.') || selector.startsWith('[')) {
    return true;
  }
  return /^[A-Za-z][A-Za-z0-9-]*(?:[#.[\]:>]|$)/.test(selector);
}

function baseLocator(root: Page | Frame | FrameLocator, selector: string): Locator {
  if (selector.startsWith('css=')) {
    return root.locator(selector.slice('css='.length));
  }
  if (selector.startsWith('xpath=')) {
    return root.locator(selector);
  }
  if (selector.startsWith('text=')) {
    return root.getByText(selector.slice('text='.length), { exact: false }).first();
  }
  if (selector.startsWith('label=')) {
    return root.getByLabel(selector.slice('label='.length)).first();
  }
  if (selector.startsWith('placeholder=')) {
    return root.getByPlaceholder(selector.slice('placeholder='.length)).first();
  }
  if (selector.startsWith('testid=')) {
    return root.getByTestId(selector.slice('testid='.length)).first();
  }
  if (selector.startsWith('title=')) {
    return root.getByTitle(selector.slice('title='.length)).first();
  }
  if (selector.startsWith('alt=')) {
    return root.getByAltText(selector.slice('alt='.length)).first();
  }
  if (looksLikeSelector(selector)) {
    return root.locator(selector);
  }
  return root.getByText(selector, { exact: false }).first();
}

export function resolveTarget(page: Page, target: string, activeFrame?: string): Locator {
  const spec = parseTarget(target);
  let root: Page | Frame | FrameLocator;
  if (spec.frames && spec.frames.length > 0) {
    root = page;
    for (const frameSpec of spec.frames) {
      if (frameSpec.url) {
        const frame = page.frames().find((candidate) => candidate.url() === frameSpec.url);
        if (!frame) {
          throw new Error(`frame not found: ${frameSpec.url}`);
        }
        root = frame;
      } else if (frameSpec.selector) {
        root = root.frameLocator(frameSpec.selector);
      }
    }
  } else if (spec.frameUrl) {
    const frame = page.frames().find((candidate) => candidate.url() === spec.frameUrl);
    if (!frame) {
      throw new Error(`frame not found: ${spec.frameUrl}`);
    }
    root = frame;
  } else {
    const frameSelector = spec.frame ?? activeFrame;
    root = frameSelector ? page.frameLocator(frameSelector) : page;
  }

  if (spec.multi && spec.multi.length > 0) {
    // Each fallback may target a different frame, so resolve them independently.
    const locators = spec.multi.map((part) => resolveTarget(page, part, activeFrame));
    const combined = locators
      .slice(1)
      .reduce((current, locator) => current.or(locator), locators[0]!);
    return combined.first();
  }

  const [first, ...rest] = spec.chain;

  if (!first) {
    throw new Error('target must contain at least one selector');
  }

  let locator = baseLocator(root, first);
  for (const part of rest) {
    locator = locator.locator(part);
  }
  return locator;
}

export interface BrowserProxyOptions {
  server: string;
  bypass?: string;
  username?: string;
  password?: string;
}

export interface BrowserFingerprintOptions {
  userAgent?: string;
  locale?: string;
  timezoneId?: string;
  viewportWidth?: number;
  viewportHeight?: number;
  deviceScaleFactor?: number;
  platform?: string;
  languages?: string[];
  webglVendor?: string;
  webglRenderer?: string;
  maskWebdriver?: boolean;
}

export interface BrowserClientCertificate {
  origin: string;
  certPath?: string;
  keyPath?: string;
  pfxPath?: string;
  passphrase?: string;
}

export interface LaunchOptions {
  headless?: boolean;
  channel?: 'chromium' | 'chrome' | 'msedge';
  /** Playwright storage-state JSON used to isolate/persist a browser profile. */
  storageStatePath?: string;
  proxy?: BrowserProxyOptions;
  fingerprint?: BrowserFingerprintOptions;
  clientCertificates?: BrowserClientCertificate[];
  /** Accept self-signed/internal CA certificates, e.g. mutual-TLS test endpoints. */
  ignoreHTTPSErrors?: boolean;
}

export interface ActionOptions {
  timeoutMs?: number;
  failureScreenshot?: string;
}

export interface BrowserRouteOptions {
  url: string;
  action: 'mock' | 'block' | 'headers' | 'modify';
  method?: string;
  status?: number;
  body?: string;
  contentType?: string;
  headers?: Record<string, string>;
  requestHeaders?: Record<string, string>;
  requestBody?: string;
  priority?: number;
  times?: number;
}

export interface BrowserCookieRecord {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
  url?: string;
}

export class BrowserWorker {
  private page: Page;
  private activeFrame: string | undefined;
  private dialogAccept = false;
  private dialogPromptText: string | undefined;
  private readonly seenPages = new WeakSet<Page>();
  private readonly routes: Array<{
    pattern: string;
    handler: (route: Route) => Promise<void>;
    priority: number;
    sequence: number;
  }> = [];
  private routeSequence = 0;
  private readonly harRecords: Array<{
    request: Request;
    startedAt: number;
    response?: Response;
    failure?: string;
  }> = [];
  private readonly harByRequest = new WeakMap<
    Request,
    { request: Request; startedAt: number; response?: Response; failure?: string }
  >();
  private readonly consoleRecords: Array<{
    type: string;
    text: string;
    time: string;
    url: string;
  }> = [];
  private cachedBrowserProcessId: number | undefined;

  private constructor(
    private readonly browser: Browser,
    private readonly context: BrowserContext,
    page: Page,
  ) {
    this.page = page;
    this.attachPage(page);
    this.context.on('page', (opened) => this.attachPage(opened));
  }

  private attachPage(page: Page): void {
    if (this.seenPages.has(page)) {
      return;
    }
    this.seenPages.add(page);
    page.on('dialog', (dialog) => {
      if (this.dialogAccept) {
        void dialog.accept(this.dialogPromptText).catch(() => undefined);
      } else {
        void dialog.dismiss().catch(() => undefined);
      }
    });
    page.on('request', (request) => {
      if (this.harRecords.length >= 2000) return;
      const record = { request, startedAt: Date.now() };
      this.harRecords.push(record);
      this.harByRequest.set(request, record);
    });
    page.on('response', (response) => {
      const record = this.harByRequest.get(response.request());
      if (record) record.response = response;
    });
    page.on('requestfailed', (request) => {
      const record = this.harByRequest.get(request);
      if (record) record.failure = request.failure()?.errorText ?? 'request failed';
    });
    const record = (type: string, text: string): void => {
      if (this.consoleRecords.length >= 2000) this.consoleRecords.shift();
      this.consoleRecords.push({ type, text, time: new Date().toISOString(), url: page.url() });
    };
    page.on('console', (message) => record(message.type(), message.text()));
    page.on('pageerror', (error) => record('pageerror', error.message));
  }

  async browserProcessId(): Promise<number> {
    if (this.cachedBrowserProcessId) return this.cachedBrowserProcessId;
    const session = await this.browser.newBrowserCDPSession();
    try {
      const info = (await session.send('SystemInfo.getProcessInfo')) as {
        processInfo?: Array<{ type?: string; id?: number }>;
      };
      const browser = (info.processInfo ?? []).find((item) => item.type === 'browser');
      if (!browser?.id) throw new Error('cannot resolve the browser process id');
      this.cachedBrowserProcessId = browser.id;
      return browser.id;
    } finally {
      await session.detach().catch(() => undefined);
    }
  }

  async listPages(): Promise<
    Array<{ index: number; url: string; title: string; active: boolean }>
  > {
    const pages = this.context.pages();
    return Promise.all(
      pages.map(async (page, index) => ({
        index: index + 1,
        url: page.url(),
        title: await page.title().catch(() => ''),
        active: page === this.page,
      })),
    );
  }

  async consoleLogs(
    options: { clear?: boolean; types?: string[]; limit?: number } = {},
  ): Promise<Array<{ type: string; text: string; time: string; url: string }>> {
    const types = new Set((options.types ?? []).filter(Boolean));
    const records = this.consoleRecords.filter(
      (record) => types.size === 0 || types.has(record.type),
    );
    const limit = Math.max(1, options.limit ?? 200);
    const result = records.slice(-limit);
    if (options.clear) this.consoleRecords.length = 0;
    return result;
  }

  async setViewport(width: number, height: number): Promise<void> {
    await this.page.setViewportSize({
      width: Math.max(1, Math.floor(width)),
      height: Math.max(1, Math.floor(height)),
    });
  }

  async setUserAgent(userAgent: string): Promise<void> {
    const value = userAgent.trim();
    if (!value) throw new Error('user agent must not be empty');
    await this.context.setExtraHTTPHeaders({ 'User-Agent': value });
    await this.context.addInitScript((agent) => {
      Object.defineProperty(navigator, 'userAgent', { get: () => agent, configurable: true });
    }, value);
    for (const page of this.context.pages()) {
      await page
        .evaluate((agent) => {
          Object.defineProperty(navigator, 'userAgent', { get: () => agent, configurable: true });
        }, value)
        .catch(() => undefined);
    }
  }

  async setHTTPAuth(username: string, password: string): Promise<void> {
    await this.context.setHTTPCredentials({ username, password });
  }

  async clearHTTPAuth(): Promise<void> {
    await this.context.setHTTPCredentials(null);
  }

  async readClipboard(): Promise<string> {
    await this.context.grantPermissions(['clipboard-read', 'clipboard-write']);
    return this.page.evaluate(() => navigator.clipboard.readText());
  }

  async writeClipboard(text: string): Promise<void> {
    await this.context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await this.page.evaluate((value) => navigator.clipboard.writeText(value), text);
  }

  static async launch(options: LaunchOptions = {}): Promise<BrowserWorker> {
    const requested =
      options.channel ??
      (process.env.DINGBANTONGSHI_BROWSER_CHANNEL as LaunchOptions['channel'] | undefined) ??
      'chromium';
    const channel = requested === 'chromium' ? undefined : requested;
    const browser = await chromium.launch({
      headless: options.headless ?? true,
      channel,
      ...(options.proxy ? { proxy: options.proxy } : {}),
    });
    const storageState =
      options.storageStatePath && existsSync(options.storageStatePath)
        ? options.storageStatePath
        : undefined;
    const fingerprint = options.fingerprint;
    const context = await browser.newContext({
      acceptDownloads: true,
      viewport: {
        width: fingerprint?.viewportWidth ?? 1280,
        height: fingerprint?.viewportHeight ?? 800,
      },
      ...(fingerprint?.deviceScaleFactor
        ? { deviceScaleFactor: fingerprint.deviceScaleFactor }
        : {}),
      ...(fingerprint?.userAgent ? { userAgent: fingerprint.userAgent } : {}),
      ...(fingerprint?.locale ? { locale: fingerprint.locale } : {}),
      ...(fingerprint?.timezoneId ? { timezoneId: fingerprint.timezoneId } : {}),
      ...(storageState ? { storageState } : {}),
      ...(options.clientCertificates?.length
        ? { clientCertificates: options.clientCertificates }
        : {}),
      ...(options.ignoreHTTPSErrors ? { ignoreHTTPSErrors: true } : {}),
    });
    if (fingerprint) {
      await context.addInitScript((config) => {
        const define = (property: string, value: unknown): void => {
          if (value === undefined || value === null) return;
          Object.defineProperty(navigator, property, { get: () => value, configurable: true });
        };
        if (config.maskWebdriver) define('webdriver', false);
        if (config.platform) define('platform', config.platform);
        if (config.languages && config.languages.length > 0) define('languages', config.languages);
        if (config.webglVendor || config.webglRenderer) {
          const patch = (prototype: { getParameter?: (parameter: number) => unknown }) => {
            const original = prototype.getParameter;
            if (!original) return;
            prototype.getParameter = function (parameter: number) {
              if (parameter === 37445 && config.webglVendor) return config.webglVendor;
              if (parameter === 37446 && config.webglRenderer) return config.webglRenderer;
              return original.call(this, parameter);
            };
          };
          if (typeof WebGLRenderingContext !== 'undefined') patch(WebGLRenderingContext.prototype);
          if (typeof WebGL2RenderingContext !== 'undefined')
            patch(WebGL2RenderingContext.prototype);
        }
      }, fingerprint);
    }
    const page = await context.newPage();
    return new BrowserWorker(browser, context, page);
  }

  getPage(): Page {
    return this.page;
  }

  private targetLocator(target: string): Locator {
    return resolveTarget(this.page, target, this.activeFrame);
  }

  private aiClient: AiClient | undefined;

  setAiClient(client: AiClient | undefined): void {
    this.aiClient = client;
  }

  private async withTargetAction<T>(
    target: string,
    action: (locator: Locator) => Promise<T>,
  ): Promise<T> {
    const spec = parseTarget(target);
    const attempts: string[] = [];
    let lastError: unknown;
    if (spec.multi && spec.multi.length > 1) {
      for (const strategy of rankStrategies(target, spec.multi)) {
        try {
          const locator = this.targetLocator(strategy);
          if ((await locator.count()) === 0) {
            attempts.push(`${strategy} (no match)`);
            continue;
          }
          const result = await action(locator);
          recordStrategy(target, strategy, true);
          return result;
        } catch (error) {
          if (!this.isElementFailure(error)) {
            throw error;
          }
          recordStrategy(target, strategy, false);
          attempts.push(
            `${strategy} (${(error instanceof Error ? error.message : String(error))
              .replace(/\s+/g, ' ')
              .slice(0, 160)})`,
          );
        }
      }
      try {
        return await action(this.targetLocator(target));
      } catch (error) {
        lastError = error;
      }
    } else {
      try {
        return await action(this.targetLocator(target));
      } catch (error) {
        lastError = error;
      }
    }
    if (attempts.length > 0 && this.isElementFailure(lastError)) {
      lastError = new Error(
        `${lastError instanceof Error ? lastError.message : String(lastError)}\n定位策略尝试：${attempts.join('；')}`,
        { cause: lastError },
      );
    }
    if (!this.aiClient?.autoRepair || !this.isElementFailure(lastError)) {
      throw lastError;
    }
    const repaired = await this.repairTarget(target);
    if (!repaired || repaired === target) {
      throw lastError;
    }
    console.warn(`[DingBanTongShi] AI element repair: ${target} -> ${repaired}`);
    return action(this.targetLocator(repaired));
  }

  private targetTimeout(configured?: number): number {
    if (configured && configured > 0) {
      return configured;
    }
    return this.aiClient?.autoRepair ? 4_000 : 10_000;
  }

  private isElementFailure(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return /timeout|waiting for|not found|no element|strict mode violation/i.test(message);
  }

  private async repairTarget(target: string): Promise<string | undefined> {
    if (!this.aiClient) {
      return undefined;
    }
    try {
      const candidates = await this.collectCandidates();
      if (candidates.length === 0) {
        return undefined;
      }
      const prompt = buildRepairPrompt(
        target,
        { url: this.page.url(), title: await this.page.title().catch(() => '') },
        candidates,
      );
      const result = await this.aiClient.chat({
        system: prompt.system,
        prompt: prompt.prompt,
        json: true,
        temperature: 0,
        maxTokens: 600,
      });
      return parseRepairSelector(result.text);
    } catch (error) {
      console.warn(
        `[DingBanTongShi] AI element repair failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return undefined;
    }
  }

  private async collectCandidates(): Promise<ElementCandidate[]> {
    return this.page.evaluate(() => {
      const quote = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      function selectorFor(element: Element): string {
        const html = element as HTMLElement;
        if (html.id) {
          return `css=#${CSS.escape(html.id)}`;
        }
        for (const attribute of ['data-testid', 'data-test', 'name', 'aria-label', 'placeholder']) {
          const value = element.getAttribute(attribute);
          if (value && value.trim().length <= 120) {
            return attribute === 'data-testid' || attribute === 'data-test'
              ? `testid=${value.trim()}`
              : `css=[${attribute}="${quote(value.trim())}"]`;
          }
        }
        const parts: string[] = [];
        let node: Element | null = element;
        while (node && node.nodeType === 1 && node !== document.documentElement) {
          if ((node as HTMLElement).id) {
            parts.unshift(`#${CSS.escape((node as HTMLElement).id)}`);
            break;
          }
          let part = node.tagName.toLowerCase();
          const parent: Element | null = node.parentElement;
          if (parent) {
            const siblings = Array.from(parent.children).filter(
              (item) => item.tagName === node?.tagName,
            );
            if (siblings.length > 1) {
              part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
            }
          }
          parts.unshift(part);
          node = parent;
        }
        return `css=${parts.join(' > ') || 'body'}`;
      }

      const elements = Array.from(
        document.querySelectorAll(
          'button, a, input, select, textarea, [role], [contenteditable="true"], label',
        ),
      );
      const candidates = [];
      const seen = new Set<string>();
      for (const element of elements) {
        if (candidates.length >= 80) break;
        const html = element as HTMLElement;
        const style = window.getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          style.opacity === '0' ||
          rect.width <= 0 ||
          rect.height <= 0
        ) {
          continue;
        }
        const selector = selectorFor(element);
        if (seen.has(selector)) continue;
        seen.add(selector);
        const text = (
          html.innerText ||
          element.getAttribute('aria-label') ||
          element.getAttribute('title') ||
          element.getAttribute('placeholder') ||
          ''
        )
          .trim()
          .replace(/\s+/g, ' ')
          .slice(0, 60);
        candidates.push({
          tag: element.tagName.toLowerCase(),
          selector,
          ...(text ? { text } : {}),
          ...(html.id ? { id: html.id.slice(0, 80) } : {}),
          ...(element.getAttribute('name')
            ? { name: element.getAttribute('name')?.slice(0, 80) }
            : {}),
          ...(element.getAttribute('placeholder')
            ? { placeholder: element.getAttribute('placeholder')?.slice(0, 80) }
            : {}),
          ...(element.getAttribute('aria-label')
            ? { ariaLabel: element.getAttribute('aria-label')?.slice(0, 80) }
            : {}),
          ...(element.getAttribute('role')
            ? { role: element.getAttribute('role')?.slice(0, 40) }
            : {}),
          ...(element.getAttribute('type')
            ? { type: element.getAttribute('type')?.slice(0, 32) }
            : {}),
        });
      }
      return candidates;
    });
  }

  browserVersion(): string {
    return this.browser.version();
  }

  private async withFailureScreenshot<T>(
    path: string | undefined,
    action: () => Promise<T>,
  ): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (path) {
        await this.screenshot(path).catch(() => undefined);
      }
      throw error;
    }
  }

  async open(url: string, options: ActionOptions = {}): Promise<void> {
    this.activeFrame = undefined;
    await this.withFailureScreenshot(options.failureScreenshot, () =>
      this.page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: options.timeoutMs ?? 30000,
      }),
    );
    await this.page.bringToFront().catch(() => undefined);
  }

  async click(target: string, options: ActionOptions = {}): Promise<void> {
    await this.withFailureScreenshot(options.failureScreenshot, () =>
      this.withTargetAction(target, (locator) =>
        locator.click({ timeout: this.targetTimeout(options.timeoutMs) }),
      ),
    );
  }

  async type(target: string, value: string, options: ActionOptions = {}): Promise<void> {
    await this.withFailureScreenshot(options.failureScreenshot, () =>
      this.withTargetAction(target, (locator) =>
        locator.fill(value, { timeout: this.targetTimeout(options.timeoutMs) }),
      ),
    );
  }

  async hover(target: string, options: ActionOptions = {}): Promise<void> {
    await this.withFailureScreenshot(options.failureScreenshot, () =>
      this.withTargetAction(target, (locator) =>
        locator.hover({ timeout: this.targetTimeout(options.timeoutMs) }),
      ),
    );
  }

  async pressKey(key: string, target?: string, options: ActionOptions = {}): Promise<void> {
    await this.withFailureScreenshot(options.failureScreenshot, async () => {
      if (target) {
        await this.withTargetAction(target, (locator) =>
          locator.press(key, { timeout: this.targetTimeout(options.timeoutMs) }),
        );
      } else {
        await this.page.keyboard.press(key);
      }
    });
  }

  async scroll(
    target: string | undefined,
    delta: number,
    options: ActionOptions = {},
  ): Promise<void> {
    await this.withFailureScreenshot(options.failureScreenshot, async () => {
      if (target) {
        await this.withTargetAction(target, (locator) =>
          locator.scrollIntoViewIfNeeded({ timeout: this.targetTimeout(options.timeoutMs) }),
        );
      } else {
        await this.page.mouse.wheel(0, delta);
      }
    });
  }

  async text(target: string, options: ActionOptions = {}): Promise<string> {
    return this.withFailureScreenshot(options.failureScreenshot, () =>
      this.targetLocator(target).innerText({ timeout: options.timeoutMs ?? 10000 }),
    );
  }

  async attribute(target: string, attribute: string, options: ActionOptions = {}): Promise<string> {
    return this.withFailureScreenshot(options.failureScreenshot, async () => {
      const locator = this.targetLocator(target);
      const timeout = options.timeoutMs ?? 10000;
      if (attribute === 'text') {
        return locator.innerText({ timeout });
      }
      if (attribute === 'html') {
        return locator.innerHTML({ timeout });
      }
      return (await locator.getAttribute(attribute, { timeout })) ?? '';
    });
  }

  async evaluate(script: string): Promise<unknown> {
    const expression = script.trim();
    if (!expression) {
      throw new Error('script must not be empty');
    }
    return this.page.evaluate(expression);
  }

  async cdp(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (!method.trim()) throw new Error('CDP method must not be empty');
    const session = await this.context.newCDPSession(this.page);
    try {
      return await session.send(method as never, params as never);
    } finally {
      await session.detach().catch(() => undefined);
    }
  }

  async performance(): Promise<Record<string, unknown>> {
    return this.page.evaluate(() => {
      const navigation = performance.getEntriesByType('navigation')[0] as
        PerformanceNavigationTiming | undefined;
      const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      const memory = (
        performance as Performance & {
          memory?: { usedJSHeapSize?: number; totalJSHeapSize?: number };
        }
      ).memory;
      return {
        url: location.href,
        title: document.title,
        navigation: navigation
          ? {
              redirect: Math.round(navigation.redirectEnd - navigation.redirectStart),
              dns: Math.round(navigation.domainLookupEnd - navigation.domainLookupStart),
              connect: Math.round(navigation.connectEnd - navigation.connectStart),
              ttfb: Math.round(navigation.responseStart - navigation.requestStart),
              domContentLoaded: Math.round(
                navigation.domContentLoadedEventEnd - navigation.startTime,
              ),
              load: Math.round(navigation.loadEventEnd - navigation.startTime),
            }
          : null,
        resources: {
          count: resources.length,
          transferBytes: resources.reduce((total, item) => total + (item.transferSize || 0), 0),
          decodedBytes: resources.reduce((total, item) => total + (item.decodedBodySize || 0), 0),
        },
        domNodes: document.getElementsByTagName('*').length,
        ...(memory
          ? {
              jsHeapUsedBytes: memory.usedJSHeapSize ?? 0,
              jsHeapTotalBytes: memory.totalJSHeapSize ?? 0,
            }
          : {}),
      };
    });
  }

  async accessibilitySnapshot(root?: string): Promise<string> {
    const locator = root?.trim() ? this.targetLocator(root).first() : this.page.locator('body');
    return locator.ariaSnapshot();
  }

  async waitForFunction(expression: string, timeoutMs = 30000, pollingMs = 200): Promise<unknown> {
    const script = expression.trim();
    if (!script) throw new Error('waitForFunction script must not be empty');
    const handle = await this.page.waitForFunction(script, undefined, {
      timeout: timeoutMs,
      polling: Math.max(20, pollingMs),
    });
    try {
      return await handle.jsonValue();
    } finally {
      await handle.dispose().catch(() => undefined);
    }
  }

  async waitForResponse(
    options: {
      url?: string;
      method?: string;
      status?: number;
      timeoutMs?: number;
    } = {},
  ): Promise<{
    status: number;
    url: string;
    headers: Record<string, string>;
    body: string;
  }> {
    const response = await this.page.waitForResponse(
      (candidate) => {
        if (
          options.method &&
          candidate.request().method().toUpperCase() !== options.method.toUpperCase()
        ) {
          return false;
        }
        if (options.url && !new RegExp(options.url).test(candidate.url())) {
          return false;
        }
        if (options.status && candidate.status() !== options.status) {
          return false;
        }
        return true;
      },
      { timeout: options.timeoutMs ?? 30000 },
    );
    let body = '';
    try {
      body = await response.text();
    } catch {
      // Some responses cannot be read as text; keep the empty body.
    }
    return {
      status: response.status(),
      url: response.url(),
      headers: response.headers(),
      body,
    };
  }

  async savePage(path: string, format: 'pdf' | 'html', target?: string): Promise<string> {
    await mkdir(dirname(path), { recursive: true });
    if (format === 'html') {
      const html = target
        ? await this.targetLocator(target).evaluate((element) => element.outerHTML)
        : await this.page.content();
      await writeFile(path, html, 'utf8');
    } else {
      await this.page.pdf({ path, printBackground: true });
    }
    return path;
  }

  async assert(
    target: string,
    options: {
      kind: 'exists' | 'count' | 'text' | 'attribute';
      expected?: string;
      attribute?: string;
      timeoutMs?: number;
    } = { kind: 'exists' },
  ): Promise<void> {
    const locator = this.targetLocator(target);
    const timeout = options.timeoutMs ?? 10000;
    if (options.kind === 'exists') {
      await locator.waitFor({ state: 'visible', timeout });
      return;
    }
    if (options.kind === 'count') {
      await locator
        .first()
        .waitFor({ state: 'attached', timeout })
        .catch(() => undefined);
      const actual = await locator.count();
      const expected = Number(options.expected);
      if (!Number.isFinite(expected) || actual !== expected) {
        throw new Error(
          `assertion failed: expected ${String(options.expected)} elements but found ${actual}`,
        );
      }
      return;
    }
    if (options.kind === 'text') {
      const actual = await locator.innerText({ timeout });
      const expected = options.expected ?? '';
      if (!actual.includes(expected)) {
        throw new Error(
          `assertion failed: expected text to contain "${expected}" but got "${actual}"`,
        );
      }
      return;
    }
    const actual = (await locator.getAttribute(options.attribute ?? '', { timeout })) ?? '';
    if (actual !== (options.expected ?? '')) {
      throw new Error(
        `assertion failed: expected attribute "${options.attribute ?? ''}" to be "${options.expected ?? ''}" but got "${actual}"`,
      );
    }
  }

  async refresh(timeoutMs = 30000): Promise<void> {
    await this.page.reload({ waitUntil: 'domcontentloaded', timeout: timeoutMs });
  }

  async select(target: string, value: string, options: ActionOptions = {}): Promise<void> {
    await this.withFailureScreenshot(options.failureScreenshot, () =>
      this.withTargetAction(target, (locator) =>
        locator.selectOption(value, { timeout: this.targetTimeout(options.timeoutMs) }),
      ),
    );
  }

  async readText(target: string): Promise<string> {
    return this.targetLocator(target).innerText();
  }

  async readValue(target: string): Promise<string> {
    return this.targetLocator(target).inputValue();
  }

  async readTable(target: string): Promise<string[][]> {
    return this.targetLocator(target)
      .locator('tr')
      .evaluateAll((rows) =>
        rows.map((row) =>
          Array.from(row.querySelectorAll('th,td')).map((cell) => cell.textContent?.trim() ?? ''),
        ),
      );
  }

  async waitFor(target: string, timeoutMs = 10000): Promise<void> {
    await this.withTargetAction(target, (locator) =>
      locator.waitFor({ state: 'visible', timeout: timeoutMs }),
    );
  }

  async waitForLoad(timeoutMs = 30000): Promise<void> {
    await this.page.waitForLoadState('networkidle', { timeout: timeoutMs });
  }

  async waitGone(target: string, timeoutMs = 10000): Promise<void> {
    await this.targetLocator(target).waitFor({ state: 'hidden', timeout: timeoutMs });
  }

  async waitForUrl(pattern: string, timeoutMs = 15000): Promise<void> {
    const trimmed = pattern.trim();
    if (!trimmed) {
      throw new Error('waitForUrl pattern must not be empty');
    }
    // The action help asks for a URL fragment (for example /orders or success).
    // Playwright treats a plain string as an exact glob, so wrap fragments.
    const target =
      /[*?[\]]/.test(trimmed) || /^https?:\/\//i.test(trimmed) ? trimmed : `**${trimmed}**`;
    await this.page.waitForURL(target, { timeout: timeoutMs });
  }

  async history(action: 'back' | 'forward', steps = 1): Promise<void> {
    const count = Math.max(1, Math.trunc(steps));
    for (let index = 0; index < count; index += 1) {
      const response = action === 'back' ? await this.page.goBack() : await this.page.goForward();
      if (!response) {
        return;
      }
    }
  }

  async download(target: string, saveTo: string, options: ActionOptions = {}): Promise<string> {
    await this.withFailureScreenshot(options.failureScreenshot, async () => {
      const [download] = await Promise.all([
        this.page.waitForEvent('download', { timeout: options.timeoutMs ?? 30000 }),
        this.targetLocator(target).click(),
      ]);
      await download.saveAs(saveTo);
    });
    return saveTo;
  }

  async upload(target: string, files: string[], options: ActionOptions = {}): Promise<void> {
    await this.withFailureScreenshot(options.failureScreenshot, async () => {
      const timeout = options.timeoutMs ?? 10000;
      try {
        await this.targetLocator(target).setInputFiles(files, { timeout });
        return;
      } catch {
        // Buttons that open the OS file chooser are not file inputs; use the
        // filechooser event and let Playwright supply the files.
      }
      const locator = this.targetLocator(target);
      const [chooser] = await Promise.all([
        this.page.waitForEvent('filechooser', { timeout }),
        locator.click({ timeout }),
      ]);
      await chooser.setFiles(files);
    });
  }

  /** Wait for a download, optionally clicking a trigger, then save it locally. */
  async waitDownload(saveTo: string, target?: string, timeoutMs = 30000): Promise<string> {
    const [download] = await Promise.all([
      this.page.waitForEvent('download', { timeout: timeoutMs }),
      target ? this.targetLocator(target).click({ timeout: timeoutMs }) : Promise.resolve(),
    ]);
    await mkdir(dirname(saveTo), { recursive: true });
    await download.saveAs(saveTo);
    return saveTo;
  }

  private async applyRoutes(): Promise<void> {
    const patterns = [...new Set(this.routes.map((rule) => rule.pattern))];
    for (const pattern of patterns) {
      await this.context.unroute(pattern).catch(() => undefined);
    }
    const sorted = [...this.routes].sort(
      (left, right) => left.priority - right.priority || left.sequence - right.sequence,
    );
    for (const rule of sorted) {
      await this.context.route(rule.pattern, rule.handler);
    }
  }

  /** Intercept matching requests for the rest of this run. */
  async route(options: BrowserRouteOptions): Promise<void> {
    const pattern = options.url.trim() || '**/*';
    let remaining =
      typeof options.times === 'number' && options.times > 0 ? options.times : undefined;
    const handler = async (route: Route): Promise<void> => {
      const request = route.request();
      if (
        options.method &&
        request.method().toUpperCase() !== options.method.trim().toUpperCase()
      ) {
        await route.fallback();
        return;
      }
      if (remaining !== undefined) {
        if (remaining <= 0) {
          await route.fallback();
          return;
        }
        remaining -= 1;
      }
      if (options.action === 'block') {
        await route.abort('blockedbyclient');
        return;
      }
      if (options.action === 'mock') {
        await route.fulfill({
          status: options.status ?? 200,
          ...(options.contentType ? { contentType: options.contentType } : {}),
          ...(options.headers ? { headers: options.headers } : {}),
          body: options.body ?? '',
        });
        return;
      }
      if (options.action === 'modify') {
        await route.continue({
          headers: { ...request.headers(), ...(options.requestHeaders ?? {}) },
          ...(options.requestBody !== undefined ? { postData: options.requestBody } : {}),
        });
        return;
      }
      await route.continue({
        headers: { ...request.headers(), ...(options.headers ?? {}) },
      });
    };
    this.routes.push({
      pattern,
      handler,
      priority: Number(options.priority) || 0,
      sequence: this.routeSequence++,
    });
    await this.applyRoutes();
  }

  async clearRoutes(): Promise<void> {
    const patterns = [...new Set(this.routes.map((rule) => rule.pattern))];
    this.routes.length = 0;
    for (const pattern of patterns) {
      await this.context.unroute(pattern).catch(() => undefined);
    }
  }

  async exportHar(path: string): Promise<void> {
    const headerArray = (headers: Record<string, string>) =>
      Object.entries(headers).map(([name, value]) => ({ name, value: String(value) }));
    const entries: unknown[] = [];
    for (const record of this.harRecords) {
      if (!record.response && !record.failure) continue;
      const request = record.request;
      const requestHeaders = request.headers();
      const response = record.response;
      const responseHeaders = response?.headers() ?? {};
      const timing = request.timing();
      const total = timing.responseEnd >= 0 ? timing.responseEnd : Date.now() - record.startedAt;
      let content: Record<string, unknown> = { size: 0, mimeType: '' };
      if (response) {
        const body = await response.body().catch(() => Buffer.alloc(0));
        const mimeType = responseHeaders['content-type'] ?? '';
        content = {
          size: body.length,
          mimeType,
          ...(body.length > 0 && body.length <= 5 * 1024 * 1024
            ? { text: body.toString('base64'), encoding: 'base64' }
            : {}),
        };
      }
      let query: Array<{ name: string; value: string }> = [];
      try {
        query = [...new URL(request.url()).searchParams].map(([name, value]) => ({
          name,
          value,
        }));
      } catch {
        // Keep the empty query list for malformed URLs.
      }
      const postData = request.postData();
      entries.push({
        startedDateTime: new Date(record.startedAt).toISOString(),
        time: Math.max(0, total),
        request: {
          method: request.method(),
          url: request.url(),
          httpVersion: 'HTTP/1.1',
          cookies: [],
          headers: headerArray(requestHeaders),
          queryString: query,
          ...(postData !== null
            ? {
                postData: {
                  mimeType: requestHeaders['content-type'] ?? '',
                  text: postData,
                },
              }
            : {}),
          headersSize: -1,
          bodySize: postData === null ? 0 : Buffer.byteLength(postData),
        },
        response: {
          status: response?.status() ?? 0,
          statusText: response?.statusText() ?? (record.failure ? 'Failed' : ''),
          httpVersion: 'HTTP/1.1',
          cookies: [],
          headers: headerArray(responseHeaders),
          content,
          redirectURL: responseHeaders.location ?? '',
          headersSize: -1,
          bodySize: typeof content.size === 'number' ? content.size : -1,
        },
        cache: {},
        timings: {
          blocked: -1,
          dns: -1,
          connect: -1,
          send: 0,
          wait: Math.max(0, timing.responseStart >= 0 ? timing.responseStart : 0),
          receive: Math.max(
            0,
            timing.responseStart >= 0 ? timing.responseEnd - timing.responseStart : 0,
          ),
          ssl: -1,
        },
        ...(record.failure ? { comment: record.failure } : {}),
      });
    }
    const started = this.harRecords[0]?.startedAt ?? Date.now();
    const har = {
      log: {
        version: '1.2',
        creator: { name: 'DingBanTongShi', version: '1.0' },
        pages: [
          {
            startedDateTime: new Date(started).toISOString(),
            id: 'page_1',
            title: '',
            pageTimings: { onContentLoad: -1, onLoad: -1 },
          },
        ],
        entries,
      },
    };
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(har, null, 2), 'utf8');
  }

  async startTrace(): Promise<void> {
    await this.context.tracing.start({ screenshots: true, snapshots: true, sources: true });
  }

  async stopTrace(path: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    await this.context.tracing.stop({ path });
  }

  async setPermissions(
    action: 'grant' | 'clear',
    permissions: string[],
    origin?: string,
  ): Promise<void> {
    if (action === 'clear') {
      await this.context.clearPermissions();
      return;
    }
    await this.context.grantPermissions(
      permissions as Parameters<BrowserContext['grantPermissions']>[0],
      origin ? { origin } : {},
    );
  }

  async setGeolocation(latitude: number, longitude: number, accuracy = 10): Promise<void> {
    await this.context.grantPermissions(['geolocation']).catch(() => undefined);
    await this.context.setGeolocation({ latitude, longitude, accuracy });
  }

  async waitWebSocketFrame(options: {
    url?: string;
    direction?: 'sent' | 'received';
    text?: string;
    timeoutMs?: number;
  }): Promise<{ url: string; payload: string }> {
    const timeoutMs = options.timeoutMs ?? 15000;
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanups: Array<() => void> = [];
      const finish = (error?: Error, value?: { url: string; payload: string }): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.page.off('websocket', onSocket);
        for (const cleanup of cleanups) cleanup();
        if (error) reject(error);
        else resolve(value as { url: string; payload: string });
      };
      const timer = setTimeout(
        () => finish(new Error(`WebSocket frame not received: ${options.url ?? '*'}`)),
        timeoutMs,
      );
      const onSocket = (socket: PwWebSocket): void => {
        if (options.url && !socket.url().includes(options.url)) return;
        const handler = (frame: { payload: string | Buffer }): void => {
          const payload =
            typeof frame.payload === 'string'
              ? frame.payload
              : Buffer.from(frame.payload).toString('base64');
          if (options.text && !payload.includes(options.text)) return;
          finish(undefined, { url: socket.url(), payload });
        };
        if (options.direction === 'sent') {
          socket.on('framesent', handler);
          cleanups.push(() => socket.off('framesent', handler));
        } else {
          socket.on('framereceived', handler);
          cleanups.push(() => socket.off('framereceived', handler));
        }
      };
      this.page.on('websocket', onSocket);
    });
  }

  async screenshot(
    path: string,
    options: { fullPage?: boolean; target?: string } = {},
  ): Promise<void> {
    if (options.target) {
      await this.targetLocator(options.target).screenshot({ path });
      return;
    }
    await this.page.screenshot({ path, fullPage: options.fullPage !== false });
  }

  async rightClick(target: string, timeoutMs?: number): Promise<void> {
    await this.withTargetAction(target, (locator) =>
      locator.click({ button: 'right', timeout: this.targetTimeout(timeoutMs) }),
    );
  }

  async clickAt(x: number, y: number, button: 'left' | 'right' = 'left'): Promise<void> {
    await this.page.mouse.click(x, y, { button });
  }

  async moveAt(x: number, y: number): Promise<void> {
    await this.page.mouse.move(x, y);
  }

  async screenshotViewport(path: string): Promise<void> {
    await this.page.screenshot({ path, fullPage: false });
  }

  async drag(source: string, target: string, timeoutMs = 10000): Promise<void> {
    await this.targetLocator(source).dragTo(this.targetLocator(target), { timeout: timeoutMs });
  }

  async fillDate(target: string, value: string): Promise<void> {
    await this.withTargetAction(target, (locator) =>
      locator.fill(value, { timeout: this.targetTimeout() }),
    );
  }

  async getCookies(): Promise<
    Array<{ name: string; value: string; domain?: string; path?: string }>
  > {
    const cookies = await this.context.cookies();
    return cookies.map((cookie) => ({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path,
    }));
  }

  async setCookie(cookie: {
    name: string;
    value: string;
    url?: string;
    domain?: string;
    path?: string;
  }): Promise<void> {
    const target = cookie.url
      ? { url: cookie.url }
      : cookie.domain
        ? { domain: cookie.domain, path: cookie.path ?? '/' }
        : { url: this.page.url() };
    await this.context.addCookies([
      {
        name: cookie.name,
        value: cookie.value,
        ...target,
      },
    ]);
  }

  async clearCookies(): Promise<void> {
    await this.context.clearCookies();
  }

  async exportCookies(path: string): Promise<void> {
    const cookies = await this.context.cookies();
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(cookies, null, 2), 'utf8');
  }

  async importCookies(path: string): Promise<void> {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (!Array.isArray(parsed)) {
      throw new Error(`cookie file must contain a JSON array: ${path}`);
    }
    const sameSiteValues = new Set(['Strict', 'Lax', 'None']);
    const cookies = parsed.map((item, index) => {
      const cookie = item as Partial<BrowserCookieRecord>;
      if (typeof cookie.name !== 'string' || typeof cookie.value !== 'string') {
        throw new Error(`cookie ${index + 1} is missing name or value`);
      }
      if (!cookie.url && (!cookie.domain || !cookie.path)) {
        throw new Error(`cookie ${index + 1} needs url or domain + path`);
      }
      return {
        name: cookie.name,
        value: cookie.value,
        ...(cookie.url ? { url: cookie.url } : {}),
        ...(cookie.domain ? { domain: cookie.domain } : {}),
        ...(cookie.path ? { path: cookie.path } : {}),
        ...(typeof cookie.expires === 'number' ? { expires: cookie.expires } : {}),
        ...(typeof cookie.httpOnly === 'boolean' ? { httpOnly: cookie.httpOnly } : {}),
        ...(typeof cookie.secure === 'boolean' ? { secure: cookie.secure } : {}),
        ...(cookie.sameSite && sameSiteValues.has(cookie.sameSite)
          ? { sameSite: cookie.sameSite }
          : {}),
      };
    });
    await this.context.addCookies(cookies);
  }

  async getStorage(
    type: 'local' | 'session',
    key?: string,
  ): Promise<Record<string, string> | string | null> {
    return this.page.evaluate(
      ({ type: storageType, key: storageKey }) => {
        const storage = storageType === 'local' ? window.localStorage : window.sessionStorage;
        if (storageKey) {
          return storage.getItem(storageKey);
        }
        return Object.fromEntries(
          Array.from({ length: storage.length }, (_, index) => storage.key(index))
            .filter((item): item is string => Boolean(item))
            .map((item) => [item, storage.getItem(item) ?? '']),
        );
      },
      { type, key },
    );
  }

  async setStorage(type: 'local' | 'session', key: string, value: unknown): Promise<void> {
    await this.page.evaluate(
      ({ type: storageType, key: storageKey, value: storageValue }) => {
        const storage = storageType === 'local' ? window.localStorage : window.sessionStorage;
        storage.setItem(
          storageKey,
          typeof storageValue === 'string' ? storageValue : JSON.stringify(storageValue),
        );
      },
      { type, key, value },
    );
  }

  async removeStorage(type: 'local' | 'session', key: string): Promise<void> {
    await this.page.evaluate(
      ({ type: storageType, key: storageKey }) => {
        const storage = storageType === 'local' ? window.localStorage : window.sessionStorage;
        storage.removeItem(storageKey);
      },
      { type, key },
    );
  }

  async clearStorage(type: 'local' | 'session'): Promise<void> {
    await this.page.evaluate(
      ({ type: storageType }) => {
        const storage = storageType === 'local' ? window.localStorage : window.sessionStorage;
        storage.clear();
      },
      { type },
    );
  }

  async switchFrame(frame?: string): Promise<void> {
    this.activeFrame = frame?.trim() || undefined;
  }

  async setDialogPolicy(accept: boolean, promptText?: string): Promise<void> {
    this.dialogAccept = accept;
    this.dialogPromptText = promptText;
  }

  async newTab(url?: string, timeoutMs = 30000): Promise<void> {
    const page = await this.context.newPage();
    this.attachPage(page);
    this.page = page;
    this.activeFrame = undefined;
    if (url) {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    }
  }

  private async findTab(target: string, timeoutMs = 15000): Promise<Page> {
    const trimmed = target.trim();
    if (!trimmed) {
      throw new Error('tab target must not be empty');
    }
    const deadline = Date.now() + timeoutMs;
    while (Date.now() <= deadline) {
      const pages = this.context.pages();
      if (/^\d+$/.test(trimmed)) {
        const page = pages[Number(trimmed) - 1];
        if (page) {
          return page;
        }
      } else {
        for (const page of pages) {
          const url = page.url();
          let title = '';
          try {
            title = await page.title();
          } catch {
            // Closing pages may throw; keep matching by URL.
          }
          if (url.includes(trimmed) || title.includes(trimmed)) {
            return page;
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`tab not found: ${target}`);
  }

  async switchTab(target: string, timeoutMs = 15000): Promise<void> {
    const page = await this.findTab(target, timeoutMs);
    this.page = page;
    this.activeFrame = undefined;
  }

  async closeTab(target?: string): Promise<void> {
    const pages = this.context.pages();
    if (pages.length <= 1) {
      throw new Error('cannot close the last open tab');
    }
    const page = target ? await this.findTab(target, 5000) : this.page;
    await page.close();
    if (page === this.page) {
      this.page = this.context.pages()[0]!;
      this.activeFrame = undefined;
    }
  }

  async clickPopup(target: string, timeoutMs = 10000): Promise<void> {
    const [popup] = await Promise.all([
      this.page.waitForEvent('popup', { timeout: timeoutMs }),
      this.targetLocator(target).click({ timeout: timeoutMs }),
    ]);
    this.page = popup;
    this.activeFrame = undefined;
    await popup.waitForLoadState('domcontentloaded');
  }

  async openInNewTab(target: string, options: ActionOptions = {}): Promise<Page> {
    const [popup] = await Promise.all([
      this.page.waitForEvent('popup', { timeout: options.timeoutMs ?? 10000 }),
      this.targetLocator(target).click(),
    ]);
    await popup.waitForLoadState('domcontentloaded');
    return popup;
  }

  async waitUntilClosed(): Promise<void> {
    if (!this.browser.isConnected()) {
      return;
    }
    await new Promise<void>((resolve) => {
      this.browser.once('disconnected', () => resolve());
    });
  }

  async saveStorageState(path: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    await this.context.storageState({ path });
  }

  async close(): Promise<void> {
    await this.context.close();
    await this.browser.close();
  }
}

export { BrowserRecorder } from './recorder.js';
export { AiClient, createAiClientFromEnv } from './ai.js';
export { buildFailurePrompt, parseFailureExplanation } from './aiExplain.js';
export { buildRepairPrompt, parseRepairSelector } from './elementRepair.js';
export type { ElementCandidate, RepairPrompt } from './elementRepair.js';
export { ScriptRunner, createScriptRunner } from './scriptRunner.js';
export type { ScriptRunnerOptions } from './scriptRunner.js';
export { buildWorkflowCatalog, buildWorkflowPrompt, parseGeneratedWorkflow } from './aiWorkflow.js';
export type { WorkflowCatalogEntry } from './aiWorkflow.js';
export { buildActionCatalog, buildGenerationPrompt, validateGeneratedSteps } from './aiGenerate.js';
export type { CatalogAction, GeneratedStep, GeneratedStepsResult } from './aiGenerate.js';
export type { FailureExplanation, FailurePrompt } from './aiExplain.js';
export type { AiChatRequest, AiChatResult, AiRuntimeConfig } from './ai.js';
export { FileHumanConfirmationPort } from './human.js';
export { VisionFallbackBrowser } from './visionFallback.js';
export type {
  VisionFallbackOptions,
  VisionBrowserWorker,
  VisionImageHit,
} from './visionFallback.js';
