import { homedir } from 'node:os';
import { join } from 'node:path';

import type { BrowserContext, Download, Frame, Page } from 'playwright';

import {
  buildRecordedWorkflow,
  type RecordedEvent,
  type RecordedWorkflowOptions,
  type RecordedWorkflowResult,
} from '@dingbantongshi/recorder-core';

interface RawRecordedEvent {
  kind:
    | 'browser.click'
    | 'browser.rightClick'
    | 'browser.pressKey'
    | 'browser.type'
    | 'browser.select'
    | 'browser.fileUpload';
  target?: string;
  text?: string;
  value?: string;
  label?: string;
  key?: string;
  files?: string[];
}

function downloadPathFor(filename: string): string {
  const safe = (filename || 'download').replace(/[\\/:*?"<>|]/g, '_').trim() || 'download';
  return join(homedir(), 'Downloads', safe);
}

const contextHandlers = new WeakMap<
  BrowserContext,
  Set<(event: RawRecordedEvent, page: Page) => void>
>();

function tabTargetFor(url: string): string {
  if (!url || url === 'about:blank') return '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `${parsed.origin}${parsed.pathname}`;
    }
  } catch {
    // Fall back to the raw URL.
  }
  return url;
}

const RECORDER_SCRIPT = `
(() => {
  if (window.__dingbantongshiRecorderInstalled === document) return;
  window.__dingbantongshiRecorderInstalled = document;
  const cssEscape = (value) => (window.CSS && CSS.escape ? CSS.escape(value) : value.replace(/[^a-zA-Z0-9_-]/g, '\\\\$&'));
  const quote = (value) => String(value || '').replace(/["\\\\]/g, '\\\\$&');
  const isElement = (node) => !!(node && node.nodeType === 1 && typeof node.getAttribute === 'function');

  function selectorWithin(element, multi) {
    const strategies = [];
    const push = (value) => {
      if (!value || value.indexOf(' || ') >= 0) return;
      if (!strategies.includes(value)) strategies.push(value);
    };
    const tag = element.tagName.toLowerCase();
    const testId = element.getAttribute('data-testid');
    if (testId) push('testid=' + testId);
    if (element.id) push('#' + cssEscape(element.id));
    const name = element.getAttribute('name');
    if (name) push(tag + '[name="' + quote(name) + '"]');
    const aria = element.getAttribute('aria-label');
    if (aria) push('[aria-label="' + quote(aria) + '"]');
    const placeholder = element.getAttribute('placeholder');
    if (placeholder) push('placeholder=' + placeholder);
    const text = (element.innerText || element.textContent || '').trim().replace(/\\s+/g, ' ');
    if (text && text.length <= 40) push('text=' + text);
    if (strategies.length === 0) strategies.push(tag);
    return multi ? strategies.join(' || ') : strategies[0];
  }

  function selectorFor(element, multi) {
    if (!isElement(element)) return '';
    const root = element.getRootNode();
    if (root && root.host) {
      const host = selectorFor(root.host, false);
      const inner = selectorWithin(element, false);
      return host ? host + ' >> ' + inner : inner;
    }
    return selectorWithin(element, multi !== false);
  }

  function framePrefixFor(win) {
    if (!win || win === win.top) return '';
    try {
      const frame = win.frameElement;
      if (frame) {
        return framePrefixFor(win.parent) + 'frame=' + selectorFor(frame) + '>>';
      }
      return '';
    } catch {
      return 'frame-url=' + encodeURIComponent(win.location.href) + '>>';
    }
  }

  function send(payload) {
    if (window.__dingbantongshiRecordEvent) {
      const prefix = framePrefixFor(window);
      if (
        prefix &&
        payload.target &&
        !payload.target.startsWith('frame=') &&
        !payload.target.startsWith('frame-url=')
      ) {
        payload.target = payload.target
          .split(' || ')
          .map((part) => prefix + part)
          .join(' || ');
      }
      window.__dingbantongshiRecordEvent(payload);
    }
  }

  function eventTarget(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    const candidate = path.find(
      (node) =>
        isElement(node) &&
        node.matches('button, a, input, select, textarea, label, [role="button"], [contenteditable="true"]'),
    );
    if (candidate) return candidate;
    return isElement(path[0]) ? path[0] : null;
  }

  function labelFor(element) {
    const aria = element.getAttribute('aria-label');
    if (aria) return aria.trim();
    const id = element.getAttribute('id');
    const scope = element.getRootNode();
    if (id && scope && typeof scope.querySelector === 'function') {
      const label = scope.querySelector('label[for="' + cssEscape(id) + '"]');
      if (label) return (label.innerText || label.textContent || '').trim();
    }
    const wrapping = element.closest ? element.closest('label') : null;
    if (wrapping) return (wrapping.innerText || wrapping.textContent || '').trim();
    const placeholder = element.getAttribute('placeholder');
    if (placeholder) return placeholder.trim();
    const name = element.getAttribute('name');
    if (name) return name.trim();
    return (element.innerText || element.textContent || '').trim().slice(0, 80);
  }

  document.addEventListener('click', (event) => {
    const target = eventTarget(event);
    if (!target || target === document.documentElement) return;
    send({
      kind: 'browser.click',
      target: selectorFor(target),
      text: (target.innerText || target.textContent || '').trim().slice(0, 80),
      label: labelFor(target),
    });
  }, true);

  document.addEventListener('contextmenu', (event) => {
    const target = eventTarget(event);
    if (!target || target === document.documentElement) return;
    send({
      kind: 'browser.rightClick',
      target: selectorFor(target),
      text: (target.innerText || target.textContent || '').trim().slice(0, 80),
      label: labelFor(target),
    });
  }, true);

  document.addEventListener('change', (event) => {
    const target = eventTarget(event);
    if (!(target instanceof HTMLElement)) return;
    if (target instanceof HTMLSelectElement) {
      send({
        kind: 'browser.select',
        target: selectorFor(target),
        value: target.value,
        label: labelFor(target),
      });
      return;
    }
    if (target instanceof HTMLInputElement && target.type === 'file') {
      const files = Array.from(target.files || [])
        .map((file) => file.name)
        .filter(Boolean);
      if (files.length > 0) {
        send({
          kind: 'browser.fileUpload',
          target: selectorFor(target),
          files,
          label: labelFor(target),
        });
      }
      return;
    }
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      send({
        kind: 'browser.type',
        target: selectorFor(target),
        value: target.value,
        label: labelFor(target),
      });
    }
  }, true);

  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.altKey || event.metaKey)) return;
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;
    const parts = [];
    if (event.ctrlKey) parts.push('Control');
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey) parts.push('Shift');
    if (event.metaKey) parts.push('Meta');
    const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
    send({ kind: 'browser.pressKey', key: [...parts, key].join('+') });
  }, true);
})();
`;

export class BrowserRecorder {
  private readonly events: RecordedEvent[] = [];
  private active = true;
  private activePage: Page;
  private readonly onFrameNavigated = (frame: Frame): void => {
    if (frame !== this.page.mainFrame() || this.activePage !== this.page) {
      return;
    }
    const url = frame.url();
    if (!url || url === 'about:blank') {
      return;
    }
    const previous = this.events[this.events.length - 1];
    if (previous?.kind === 'browser.navigate' && previous.url === url) {
      return;
    }
    this.push({ kind: 'browser.navigate', url, title: '' });
  };

  private detach: () => void = () => undefined;
  private pendingDownload: { path: string; timer: ReturnType<typeof setTimeout> } | null = null;

  private constructor(private readonly page: Page) {
    this.activePage = page;
  }

  static async attach(page: Page): Promise<BrowserRecorder> {
    const recorder = new BrowserRecorder(page);
    const context = page.context();
    let handlers = contextHandlers.get(context);
    const installRecorderScript = (target: Page): void => {
      const run = (): void => {
        if (!handlers || handlers.size === 0) return;
        void target.evaluate(RECORDER_SCRIPT).catch(() => undefined);
      };
      target.on('framenavigated', (frame) => {
        if (frame === target.mainFrame()) run();
      });
      run();
    };
    if (!handlers) {
      handlers = new Set();
      contextHandlers.set(context, handlers);
      await context
        .exposeBinding('__dingbantongshiRecordEvent', (source, event: RawRecordedEvent) => {
          for (const handler of handlers ?? []) {
            handler(event, source.page);
          }
        })
        .catch((error: unknown) => {
          if (!String(error).includes('already registered')) throw error;
        });
      await context.addInitScript({ content: RECORDER_SCRIPT });
      context.on('page', (newPage) => installRecorderScript(newPage));
    }
    const handler = (event: RawRecordedEvent, sourcePage: Page): void =>
      recorder.handle(event, sourcePage);
    handlers.add(handler);
    recorder.detach = () => handlers?.delete(handler);
    installRecorderScript(page);
    const watchDownloads = (target: Page): void => {
      target.on('download', (download) => recorder.handleDownload(download));
    };
    watchDownloads(page);
    context.on('page', watchDownloads);
    page.on('framenavigated', recorder.onFrameNavigated);
    return recorder;
  }

  private push(event: RecordedEvent): void {
    if (!this.active) {
      return;
    }
    this.events.push(event);
  }

  private handle(event: RawRecordedEvent, sourcePage: Page): void {
    if (!this.active) {
      return;
    }
    if (sourcePage !== this.activePage) {
      this.activePage = sourcePage;
      const target = tabTargetFor(sourcePage.url());
      if (target) this.push({ kind: 'browser.tab', target });
    }
    if (event.kind === 'browser.pressKey') {
      if (event.key) this.push({ kind: 'browser.pressKey', key: event.key });
      return;
    }
    if (event.kind === 'browser.fileUpload') {
      const files = (event.files ?? []).filter(Boolean);
      if (event.target && files.length > 0) {
        this.push({
          kind: 'browser.fileUpload',
          target: event.target,
          files,
          label: event.label,
        });
      }
      return;
    }
    if (!event.target) {
      return;
    }
    if (event.kind === 'browser.click' && this.pendingDownload) {
      const pending = this.pendingDownload;
      this.pendingDownload = null;
      clearTimeout(pending.timer);
      this.push({
        kind: 'browser.fileDownload',
        target: event.target,
        path: pending.path,
        label: event.label,
      });
      return;
    }
    if (event.kind === 'browser.click' || event.kind === 'browser.rightClick') {
      this.push({
        kind: event.kind,
        target: event.target,
        text: event.text,
        label: event.label,
      });
      return;
    }
    if (event.kind === 'browser.select') {
      this.push({
        kind: 'browser.select',
        target: event.target,
        value: event.value ?? '',
        label: event.label,
      });
      return;
    }
    const previous = this.events[this.events.length - 1];
    if (
      previous?.kind === 'browser.type' &&
      previous.target === event.target &&
      previous.label === event.label
    ) {
      previous.value = event.value ?? '';
      return;
    }
    this.push({
      kind: 'browser.type',
      target: event.target,
      value: event.value ?? '',
      label: event.label,
    });
  }

  private handleDownload(download: Download): void {
    if (!this.active) {
      return;
    }
    const path = downloadPathFor(download.suggestedFilename());
    for (let index = this.events.length - 1; index >= 0; index -= 1) {
      const event = this.events[index];
      if (!event) continue;
      if (event.kind === 'browser.click') {
        this.events[index] = {
          kind: 'browser.fileDownload',
          target: event.target,
          path,
          label: event.label,
        };
        return;
      }
      if (event.kind === 'browser.tab' || event.kind === 'browser.navigate') {
        break;
      }
    }
    this.pendingDownload = {
      path,
      timer: setTimeout(() => {
        if (!this.pendingDownload) return;
        const pendingPath = this.pendingDownload.path;
        this.pendingDownload = null;
        this.push({ kind: 'browser.fileDownload', target: '', path: pendingPath });
      }, 1500),
    };
  }

  getEvents(): RecordedEvent[] {
    return this.events.map((event) => ({ ...event }));
  }

  async stop(): Promise<RecordedEvent[]> {
    if (this.pendingDownload) {
      const pendingPath = this.pendingDownload.path;
      clearTimeout(this.pendingDownload.timer);
      this.pendingDownload = null;
      this.push({ kind: 'browser.fileDownload', target: '', path: pendingPath });
    }
    this.active = false;
    this.detach();
    this.page.off('framenavigated', this.onFrameNavigated);
    return this.getEvents();
  }

  toWorkflow(options: RecordedWorkflowOptions = {}): RecordedWorkflowResult {
    return buildRecordedWorkflow(this.events, options);
  }
}
