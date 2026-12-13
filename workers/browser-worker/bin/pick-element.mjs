#!/usr/bin/env node

import { chromium } from 'playwright';

const url = process.argv[2];
if (!url || !/^https?:\/\//i.test(url)) {
  console.error('usage: dingbantongshi-pick-element <http(s)://url>');
  process.exit(2);
}

const channel = process.env.DINGBANTONGSHI_BROWSER_CHANNEL;
const remoteDebugPort = process.env.DINGBANTONGSHI_PICKER_REMOTE_DEBUG_PORT;
const browser = await chromium.launch({
  headless: false,
  args: remoteDebugPort ? [`--remote-debugging-port=${remoteDebugPort}`] : [],
  ...(channel === 'msedge' || channel === 'chrome' ? { channel } : {}),
});
const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
let finished = false;

async function finish(payload, code = 0) {
  if (finished) {
    return;
  }
  finished = true;
  clearTimeout(timeout);
  if ((payload.screenshotSelector || payload.selector) && !payload.cancelled) {
    try {
      const buffer = await page
        .locator(payload.screenshotSelector || payload.selector)
        .screenshot({ timeout: 1500 });
      if (buffer.length <= 150_000) {
        payload.screenshot = `data:image/png;base64,${buffer.toString('base64')}`;
      }
    } catch {
      // A thumbnail is optional.
    }
  }
  process.stdout.write(`${JSON.stringify(payload)}\n`);
  void browser.close().finally(() => process.exit(code));
}

const timeout = setTimeout(
  () => {
    finish({ cancelled: true, error: '选择超时' }, 2);
  },
  5 * 60 * 1000,
);

browser.on('disconnected', () => {
  finish({ cancelled: true });
});

await page.exposeFunction('dingbantongshiElementPicked', (payload) => {
  finish(payload);
});

await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.evaluate(() => {
  const style = document.createElement('style');
  style.textContent =
    '.__fp-pick-highlight { outline: 3px solid #2563eb !important; outline-offset: 2px !important; cursor: crosshair !important; }';
  document.documentElement.appendChild(style);

  let highlighted = null;
  const quote = (value) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

  function selectorFor(element) {
    if (element.id) {
      return `#${CSS.escape(element.id)}`;
    }
    for (const attribute of ['data-testid', 'data-test', 'name', 'aria-label', 'placeholder']) {
      const value = element.getAttribute(attribute);
      if (value && value.trim().length <= 120) {
        return `[${attribute}="${quote(value.trim())}"]`;
      }
    }
    const parts = [];
    let node = element;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      if (node.id) {
        parts.unshift(`#${CSS.escape(node.id)}`);
        break;
      }
      let part = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (parent) {
        const siblings = [...parent.children].filter((item) => item.tagName === node.tagName);
        if (siblings.length > 1) {
          part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
        }
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(' > ') || 'body';
  }

  function labelFor(element) {
    if (element.labels && element.labels.length > 0) {
      return (element.labels[0].innerText || '').trim().slice(0, 80);
    }
    return '';
  }

  function strategiesFor(element) {
    const strategies = [];
    const add = (strategy) => {
      if (strategy && !strategies.includes(strategy)) {
        strategies.push(strategy);
      }
    };
    if (element.id) {
      add(`css=#${CSS.escape(element.id)}`);
    }
    const testId = element.getAttribute('data-testid') || element.getAttribute('data-test');
    if (testId && testId.trim().length <= 120) {
      add(`testid=${testId.trim()}`);
    }
    const name = element.getAttribute('name');
    if (name && name.trim().length <= 120) {
      add(`css=[name="${quote(name.trim())}"]`);
    }
    const aria = element.getAttribute('aria-label');
    if (aria && aria.trim().length <= 120) {
      add(`label=${aria.trim()}`);
    }
    const placeholder = element.getAttribute('placeholder');
    if (placeholder && placeholder.trim().length <= 120) {
      add(`placeholder=${placeholder.trim()}`);
    }
    const label = labelFor(element);
    if (label) {
      add(`label=${label}`);
    }
    const text = (element.innerText || '').trim().slice(0, 80);
    if (text && text.length <= 80) {
      add(`text=${text.replace(/\s+/g, ' ')}`);
    }
    const title = element.getAttribute('title');
    if (title && title.trim().length <= 120) {
      add(`title=${title.trim()}`);
    }
    const alt = element.getAttribute('alt');
    if (alt && alt.trim().length <= 120) {
      add(`alt=${alt.trim()}`);
    }
    add(`css=${selectorFor(element)}`);
    return strategies.slice(0, 8);
  }

  function clearHighlight() {
    if (highlighted) {
      highlighted.classList.remove('__fp-pick-highlight');
      highlighted = null;
    }
  }

  document.addEventListener(
    'mouseover',
    (event) => {
      clearHighlight();
      const target = event.target;
      if (target instanceof Element) {
        highlighted = target;
        target.classList.add('__fp-pick-highlight');
      }
    },
    true,
  );

  document.addEventListener(
    'click',
    (event) => {
      event.preventDefault();
      event.stopPropagation();
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const text = (
        target.innerText ||
        target.getAttribute('aria-label') ||
        target.getAttribute('title') ||
        ''
      )
        .trim()
        .slice(0, 160);
      const strategies = strategiesFor(target);
      const cssSelector = `css=${selectorFor(target)}`;
      window.dingbantongshiElementPicked({
        selector: strategies[0] || cssSelector,
        strategies,
        screenshotSelector: cssSelector,
        text,
        url: location.href,
      });
    },
    true,
  );

  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        window.dingbantongshiElementPicked({ cancelled: true });
      }
    },
    true,
  );
});

await new Promise(() => {
  // The exposed function or browser close finishes the process.
});
