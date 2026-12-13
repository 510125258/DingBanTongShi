#!/usr/bin/env node
// Standalone Android touch recorder. Writes JSON status/steps to a file so the
// desktop app can poll it without owning the adb child process.
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { parseUiNodes } from '../dist/mobile.js';
import { MobileTouchTracker } from '../dist/mobileRecord.js';

const args = process.argv.slice(2);
const statusIndex = args.indexOf('--status');
const statusPath =
  statusIndex >= 0 && args[statusIndex + 1]
    ? args[statusIndex + 1]
    : join(process.env.TEMP || '.', 'dingbantongshi-mobile-record.json');
const stopIndex = args.indexOf('--stop');
const stopPath = stopIndex >= 0 && args[stopIndex + 1] ? args[stopIndex + 1] : '';
if (stopPath) rmSync(stopPath, { force: true });

function adbPath() {
  if (process.env.DINGBANTONGSHI_ADB_PATH) return process.env.DINGBANTONGSHI_ADB_PATH;
  if (process.env.LOCALAPPDATA) {
    return join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe');
  }
  return 'adb';
}

const ADB = adbPath();
const SERIAL = (process.env.DINGBANTONGSHI_MOBILE_DEVICE || '').trim();

function adbArgs(argsList) {
  return SERIAL ? ['-s', SERIAL, ...argsList] : argsList;
}

function adb(argsList) {
  return new Promise((resolve, reject) => {
    execFile(
      ADB,
      adbArgs(argsList),
      { encoding: 'utf8', timeout: 30000, windowsHide: true },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(stdout);
      },
    );
  });
}

function writeStatus(payload) {
  mkdirSync(dirname(statusPath), { recursive: true });
  const temporary = `${statusPath}.tmp`;
  writeFileSync(temporary, JSON.stringify(payload, null, 2));
  renameSync(temporary, statusPath);
}

function parseGeometry(sizeText, propsText) {
  let width = 1080;
  let height = 2400;
  const sizeLine = sizeText.split(/\r?\n/).find((line) => line.includes('x'));
  const size = sizeLine?.split(':')[1]?.trim().split('x').map(Number);
  if (size && size[0] > 0 && size[1] > 0) {
    [width, height] = size;
  }
  let maxX = 32767;
  let maxY = 32767;
  let valueX = null;
  let valueY = null;
  let device = '';
  let current = '';
  let hasPosition = false;
  for (const line of propsText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith('add device')) {
      current = trimmed.split(':')[1]?.trim() ?? '';
      hasPosition = false;
      continue;
    }
    const value = /value\s+(-?\d+)/.exec(trimmed)?.[1];
    if (trimmed.startsWith('0035')) {
      const max = Number(trimmed.split('max')[1]?.split(',')[0]?.trim());
      if (Number.isFinite(max) && max > 0) maxX = max;
      if (valueX === null && value) valueX = Number(value);
      if (!hasPosition && current) {
        hasPosition = true;
        device ||= current;
      }
    }
    if (trimmed.startsWith('0036')) {
      const max = Number(trimmed.split('max')[1]?.split(',')[0]?.trim());
      if (Number.isFinite(max) && max > 0) maxY = max;
      if (valueY === null && value) valueY = Number(value);
    }
  }
  return {
    width,
    height,
    maxX,
    maxY,
    ...(valueX !== null ? { initialX: valueX } : {}),
    ...(valueY !== null ? { initialY: valueY } : {}),
    device: device || '/dev/input/event2',
  };
}

function boundsOf(node) {
  const match = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(node.bounds || '');
  if (!match) return null;
  return {
    left: Number(match[1]),
    top: Number(match[2]),
    right: Number(match[3]),
    bottom: Number(match[4]),
  };
}

function selectorFor(node) {
  const safe = (value) =>
    typeof value === 'string' && value.length > 0 && value.length <= 120 && !value.includes(' || ');
  const parts = [];
  if (safe(node.text) && !/^\s*$/.test(node.text)) parts.push(`text=${node.text}`);
  if (safe(node.resourceId)) parts.push(`id=${node.resourceId}`);
  if (safe(node.contentDesc)) parts.push(`desc=${node.contentDesc}`);
  return parts.join(' || ');
}

let maxNodeArea = Number.POSITIVE_INFINITY;

function pickNode(nodes, x, y) {
  let withText = null;
  let withTextArea = Number.POSITIVE_INFINITY;
  let withId = null;
  let withIdArea = Number.POSITIVE_INFINITY;
  for (const node of nodes) {
    const bounds = boundsOf(node);
    if (!bounds) continue;
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) continue;
    const selector = selectorFor(node);
    if (!selector) continue;
    const area = (bounds.right - bounds.left) * (bounds.bottom - bounds.top);
    if (area > maxNodeArea) continue;
    if (node.text || node.contentDesc) {
      if (area < withTextArea) {
        withText = { selector, node };
        withTextArea = area;
      }
    } else if (area < withIdArea) {
      withId = { selector, node };
      withIdArea = area;
    }
  }
  return withText ?? withId;
}

function isEditableNode(node) {
  return (
    !!node &&
    /EditText|AutoCompleteTextView|SearchView|MultiAutoCompleteTextView/.test(
      String(node.className ?? ''),
    )
  );
}

function focusedEditable(nodes) {
  return (nodes ?? []).find((node) => node.focused && isEditableNode(node)) ?? null;
}

let lastNodes = [];
let lastNodesValid = false;
let lastNodesAt = 0;
let preTouchDump = null;
let shuttingDown = false;

async function dumpNodes() {
  await adb(['shell', 'uiautomator', 'dump', '/sdcard/dingbantongshi-record.xml']);
  const xml = (await adb(['exec-out', 'cat', '/sdcard/dingbantongshi-record.xml'])).toString(
    'utf8',
  );
  return parseUiNodes(xml);
}

function hasTextSelector(selector) {
  return typeof selector === 'string' && /(?:^| \|\| )(?:text|desc)=/.test(selector);
}

async function mapPoint(x, y, fast = false) {
  if (shuttingDown) {
    return lastNodesValid ? pickNode(lastNodes, x, y) : null;
  }
  const pendingPre = preTouchDump;
  preTouchDump = null;
  let pre = null;
  if (pendingPre) {
    try {
      pre = await pendingPre;
    } catch {
      pre = null;
    }
  }
  let fresh = null;
  if (!fast) {
    try {
      fresh = await dumpNodes();
    } catch {
      // Keep the previous hierarchy as a fallback.
    }
  }
  const preNode = pre ? pickNode(pre, x, y) : null;
  const cached = lastNodesValid ? pickNode(lastNodes, x, y) : null;
  const latest = fresh ? pickNode(fresh, x, y) : null;
  let picked;
  if (preNode && hasTextSelector(preNode.selector)) {
    picked = preNode;
  } else if (cached && hasTextSelector(cached.selector)) {
    picked = cached;
  } else if (latest && hasTextSelector(latest.selector)) {
    picked = latest;
  } else if (preNode) {
    picked = preNode;
  } else if (cached && Date.now() - lastNodesAt <= 5000) {
    picked = cached;
  } else {
    picked = latest ?? cached;
  }
  if (fresh) {
    lastNodes = fresh;
    lastNodesValid = true;
    lastNodesAt = Date.now();
  }
  return picked;
}

async function refreshCache() {
  try {
    lastNodes = await dumpNodes();
    lastNodesValid = true;
    lastNodesAt = Date.now();
  } catch {
    lastNodesValid = false;
  }
}

const steps = [];
let running = true;
let activeTracker = null;
let chain = Promise.resolve();
let inactivityTimer = null;

function publish(error) {
  writeStatus({
    running,
    ...(error ? { error } : {}),
    steps,
    updatedAt: new Date().toISOString(),
  });
}

function flushPending() {
  if (!activeTracker) return;
  for (const step of activeTracker.flush()) enqueue(step);
}

function resetInactivity() {
  clearTimeout(inactivityTimer);
  inactivityTimer = setTimeout(() => {
    if (running) flushPending();
  }, 1000);
}

function enqueue(step) {
  chain = chain.then(() => emitStep(step)).catch((error) => publish(String(error)));
}

function shutdown() {
  if (!running) return;
  running = false;
  shuttingDown = true;
  clearTimeout(inactivityTimer);
  flushPending();
  chain = chain.then(async () => {
    await pollText();
    stopTextWatch();
  });
  chain.finally(() => {
    publish();
    process.exit(0);
  });
}

let textWatch = null;
let pollingText = false;
let imePackage = '';
/** Text of an already-focused field, captured when a touch starts. */
let pendingTextInitial = null;

function startTextWatch(initialText) {
  if (textWatch) return;
  const watch = {
    initial: initialText ?? '',
    last: initialText ?? '',
    stepIndex: -1,
    emptyPolls: 0,
    timer: null,
  };
  textWatch = watch;
  watch.timer = setInterval(() => void pollText(), 600);
}

/** Read the focused editable field and upsert a single mobile.input step. */
async function pollText() {
  const watch = textWatch;
  if (!watch || pollingText) return;
  pollingText = true;
  try {
    const nodes = await dumpNodes().catch(() => null);
    if (!textWatch || textWatch !== watch) return;
    const field = nodes ? focusedEditable(nodes) : null;
    if (!field) {
      watch.emptyPolls += 1;
      if (watch.emptyPolls >= 3) stopTextWatch();
      return;
    }
    watch.emptyPolls = 0;
    if (field.text === watch.last) return;
    watch.last = field.text;
    const delta = field.text.startsWith(watch.initial)
      ? field.text.slice(watch.initial.length)
      : field.text;
    if (!delta) return;
    if (watch.stepIndex < 0) {
      steps.push({ type: 'mobile.input', params: { text: delta } });
      watch.stepIndex = steps.length - 1;
    } else {
      steps[watch.stepIndex].params.text = delta;
    }
    publish();
  } finally {
    pollingText = false;
  }
}

function stopTextWatch() {
  if (!textWatch) return;
  clearInterval(textWatch.timer);
  textWatch = null;
}

async function emitStep(step) {
  let output = step;
  let mapped = null;
  // A tap may start a text watcher while it is being mapped; only a watcher
  // that was already running before this tap means "this is a keyboard key".
  const hadTextWatch = Boolean(textWatch);
  const coordinateGesture =
    step.type === 'mobile.tapAt' ||
    step.type === 'mobile.longPressAt' ||
    step.type === 'mobile.doubleTapAt';

  if (coordinateGesture) {
    mapped = await mapPoint(step.params.x, step.params.y, hadTextWatch);
    if (hadTextWatch) {
      // Taps on the soft keyboard belong to the text step, not the workflow.
      if (!mapped) return;
      if (imePackage && mapped.node.package === imePackage) return;
      if (isEditableNode(mapped.node)) return;
      await pollText();
      stopTextWatch();
    }
    if (mapped) {
      if (step.type === 'mobile.tapAt') {
        output = { type: 'mobile.tap', params: { target: mapped.selector } };
      } else if (step.type === 'mobile.longPressAt') {
        output = {
          type: 'mobile.longPress',
          params: { target: mapped.selector, durationMs: step.params.durationMs },
        };
      } else {
        output = { type: 'mobile.doubleTap', params: { target: mapped.selector } };
      }
    }
  } else if (hadTextWatch && (step.type === 'mobile.swipe' || step.type === 'mobile.pinch')) {
    // While typing, swipes/pinches are keyboard gestures (swipe input, cursor move).
    return;
  }

  steps.push(output);
  publish();
  if (step.type === 'mobile.swipe') await refreshCache();

  if (coordinateGesture) {
    if (!textWatch) {
      const tapped = mapped?.node ?? null;
      const focused = focusedEditable(lastNodes);
      if (isEditableNode(tapped)) {
        startTextWatch(pendingTextInitial ?? tapped.text);
      } else if (focused) {
        startTextWatch(pendingTextInitial ?? focused.text);
      }
    }
    pendingTextInitial = null;
  }
}

publish();
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
if (stopPath) {
  setInterval(() => {
    if (existsSync(stopPath)) shutdown();
  }, 150).unref();
}

try {
  const [sizeText, propsText] = await Promise.all([
    adb(['shell', 'wm', 'size']),
    adb(['shell', 'getevent', '-p']),
  ]);
  const geometry = parseGeometry(sizeText, propsText);
  maxNodeArea = geometry.width * geometry.height * 0.6;
  try {
    const method = (await adb(['shell', 'settings', 'get', 'secure', 'default_input_method']))
      .toString()
      .trim();
    imePackage = method.split('/')[0] || '';
  } catch {
    imePackage = '';
  }
  const device = process.env.DINGBANTONGSHI_MOBILE_TOUCH_DEVICE || geometry.device;
  const isEmulator =
    (await adb(['shell', 'getprop', 'ro.kernel.qemu']).catch(() => Buffer.from('')))
      .toString()
      .trim() === '1';
  if (isEmulator) {
    // The emulator only reports ABS_MT positions when they change. Prime the
    // kernel with a sentinel position so the first real tap always has one.
    let serial = SERIAL;
    if (!serial) {
      const list = (await adb(['devices']).catch(() => Buffer.from(''))).toString('utf8');
      serial =
        list
          .split(/\r?\n/)
          .slice(1)
          .map((line) => line.trim().split(/\s+/))
          .find((parts) => parts[1] === 'device')?.[0] ?? '';
    }
    await new Promise((resolve) => {
      execFile(
        ADB,
        [
          ...(serial ? ['-s', serial] : []),
          'emu',
          'event',
          'send',
          'EV_ABS:ABS_MT_POSITION_X:5',
          'EV_ABS:ABS_MT_POSITION_Y:5',
        ],
        { encoding: 'utf8', timeout: 10000, windowsHide: true },
        () => resolve(),
      );
    });
  }
  const tracker = new MobileTouchTracker(geometry, () => {
    preTouchDump = dumpNodes().catch(() => null);
    if (!textWatch) {
      const focused = focusedEditable(lastNodes);
      pendingTextInitial = focused ? focused.text : null;
    }
  });
  activeTracker = tracker;
  try {
    lastNodes = await dumpNodes();
    lastNodesValid = true;
    lastNodesAt = Date.now();
  } catch {
    lastNodesValid = false;
  }
  const child = spawn(ADB, adbArgs(['shell', 'getevent', '-lt', device]), {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  publish();
  child.stdout.setEncoding('utf8');
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      for (const step of tracker.feedAll(line)) enqueue(step);
    }
    if (lines.length > 0) resetInactivity();
  });
  child.on('error', (error) => {
    running = false;
    publish(String(error));
    process.exit(1);
  });
  child.on('exit', () => {
    if (running) shutdown();
  });
} catch (error) {
  running = false;
  publish(String(error));
  process.exit(1);
}
