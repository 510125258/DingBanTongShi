#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { createLogger } from '@dingbantongshi/execution-logger';
import {
  MobileWorker,
  acquireDeviceLocks,
  mobileFallbackCandidates,
} from '@dingbantongshi/mobile-worker';
import {
  DataWorkerClient,
  DesktopWorkerClient,
  OcrFallbackDesktopPort,
  OcrWorkerClient,
} from '@dingbantongshi/python-worker-client';
import { ConnectorRuntime } from '@dingbantongshi/connector-runtime';
import { PluginRuntime } from '@dingbantongshi/plugin-runtime';
import { runWorkflow } from '@dingbantongshi/workflow-engine';
import { parseWorkflowJson } from '@dingbantongshi/workflow-schema';

import {
  BrowserWorker,
  FileHumanConfirmationPort,
  VisionFallbackBrowser,
  createAiClientFromEnv,
  createScriptRunner,
} from '../dist/index.js';

import { discoverConnectorDirectories } from './connectorDirs.mjs';
import { resolveDefaultMobileDevice, resolveMobileSerial } from './mobileDevice.mjs';
import { mobilePreflight } from './mobilePreflight.mjs';

const logger = createLogger({
  level: 'info',
  sink: {
    write: (record) => process.stderr.write(`${JSON.stringify(record)}\n`),
  },
});

const args = process.argv.slice(2);
const file = args[0];
const dbIndex = args.indexOf('--db');
const dbPath = dbIndex >= 0 ? args[dbIndex + 1] : undefined;

if (!file) {
  console.error('usage: dingbantongshi-run-workflow <workflow.json>');
  process.exit(2);
}

let text;
try {
  text = readFileSync(file, 'utf8');
} catch (error) {
  console.error(
    `failed to read ${file}: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(2);
}

const validation = parseWorkflowJson(text);
if (!validation.valid) {
  console.error(`Invalid workflow: ${file}`);
  for (const issue of validation.issues) {
    console.error(`- ${issue.path}: ${issue.message}`);
  }
  process.exit(1);
}

const workflow = JSON.parse(text);

let subworkflows;
const libraryPath = process.env.DINGBANTONGSHI_WORKFLOW_LIBRARY;
if (libraryPath) {
  try {
    subworkflows = JSON.parse(readFileSync(libraryPath, 'utf8'));
  } catch (error) {
    console.error(
      `failed to read workflow library ${libraryPath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    process.exit(2);
  }
  if (!subworkflows || typeof subworkflows !== 'object' || Array.isArray(subworkflows)) {
    console.error(`workflow library ${libraryPath} must be a JSON object`);
    process.exit(2);
  }
}

let secrets;
if (process.env.DINGBANTONGSHI_SECRETS_JSON) {
  try {
    const secretMap = JSON.parse(process.env.DINGBANTONGSHI_SECRETS_JSON);
    delete process.env.DINGBANTONGSHI_SECRETS_JSON;
    secrets = {
      get(name) {
        if (!(name in secretMap)) {
          throw new Error(`secret not found in local vault: ${name}`);
        }
        return secretMap[name];
      },
    };
  } catch (error) {
    console.error(
      `failed to read local credentials: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(2);
  }
}

let initialVariables;
if (process.env.DINGBANTONGSHI_INITIAL_VARIABLES) {
  try {
    const parsed = JSON.parse(process.env.DINGBANTONGSHI_INITIAL_VARIABLES);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      initialVariables = parsed;
    }
    delete process.env.DINGBANTONGSHI_INITIAL_VARIABLES;
  } catch (error) {
    console.error(
      `Invalid DINGBANTONGSHI_INITIAL_VARIABLES: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    process.exit(2);
  }
}

const headless = process.env.DINGBANTONGSHI_HEADLESS === '1';
// Ports must also be ready for a workflow-level compensation run, which is
// resolved from the library only when the main workflow fails.
const compensationWorkflow =
  workflow.onFailure?.workflowId && subworkflows
    ? subworkflows[workflow.onFailure.workflowId]
    : undefined;
const portWorkflows = compensationWorkflow ? [workflow, compensationWorkflow] : [workflow];
const needsBrowser = portWorkflows.some((item) =>
  item.nodes.some((node) => node.type.startsWith('browser.')),
);
const keepBrowserOpen =
  process.env.DINGBANTONGSHI_KEEP_BROWSER === '1' && needsBrowser && !headless;
const needsData = portWorkflows.some((item) =>
  item.nodes.some(
    (node) =>
      node.type.startsWith('data.') ||
      node.type.startsWith('file.') ||
      node.type.startsWith('integration.'),
  ),
);
const needsDesktop = portWorkflows.some((item) =>
  item.nodes.some((node) => node.type.startsWith('desktop.') || node.type === 'file.convert'),
);
const needsMobile = portWorkflows.some((item) =>
  item.nodes.some((node) => node.type.startsWith('mobile.')),
);

function parseBrowserJson(name) {
  const raw = process.env[name];
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch (error) {
    console.error(`invalid ${name}: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

const browserProfilePath = process.env.DINGBANTONGSHI_BROWSER_PROFILE || undefined;
const browserProxy = parseBrowserJson('DINGBANTONGSHI_BROWSER_PROXY');
const browserFingerprint = parseBrowserJson('DINGBANTONGSHI_BROWSER_FINGERPRINT');
const clientCertificates = workflow.nodes
  .filter((node) => node.type === 'browser.clientCert')
  .map((node) => {
    const params = node.params ?? {};
    return {
      origin: String(params.origin ?? '').trim(),
      ...(params.certPath ? { certPath: String(params.certPath) } : {}),
      ...(params.keyPath ? { keyPath: String(params.keyPath) } : {}),
      ...(params.pfxPath ? { pfxPath: String(params.pfxPath) } : {}),
      ...(params.passphrase ? { passphrase: String(params.passphrase) } : {}),
    };
  })
  .filter((certificate) => certificate.origin);
const aiClient = createAiClientFromEnv();
let browserWorker;
let browserLaunch;
const ensureBrowser = () => {
  browserLaunch ??= BrowserWorker.launch({
    headless,
    ...(browserProfilePath ? { storageStatePath: browserProfilePath } : {}),
    ...(browserProxy ? { proxy: browserProxy } : {}),
    ...(browserFingerprint ? { fingerprint: browserFingerprint } : {}),
    ...(clientCertificates.length ? { clientCertificates } : {}),
  }).then((instance) => {
    instance.setAiClient(aiClient);
    browserWorker = instance;
    process.stderr.write(
      `${JSON.stringify({ level: 'info', message: 'browser worker launched for a browser node' })}\n`,
    );
    return instance;
  });
  return browserLaunch;
};
// Launch Playwright lazily so desktop/mobile-only workflows never open a
// browser window, even when the workflow contains an unexecuted browser node.
const worker = new Proxy(
  {},
  {
    get:
      (_target, property) =>
      async (...args) => {
        const instance = await ensureBrowser();
        const method = instance[property];
        if (typeof method !== 'function') {
          throw new Error(`browser worker does not support ${String(property)}`);
        }
        return method.apply(instance, args);
      },
  },
);
const scriptRunner = createScriptRunner();
let dataClient;
let pluginRuntime;
let pluginPort;
let connectorRuntime;
let connectorPort;
let desktopPort;
let visionDesktopClient;
let ocrClient;
let deviceLocks;
let exitCode;
let browserKeptOpen = false;

const getOcr = async () => {
  ocrClient ??= await OcrWorkerClient.launch();
  return ocrClient;
};

const vision = {
  recognizeText: async (path) => (await getOcr()).recognizeText(path),
  extractImageFields: async (path) => (await getOcr()).extractImageFields(path),
  matchImage: async (imagePath, templatePath, threshold) => {
    visionDesktopClient ??= await DesktopWorkerClient.launch();
    return visionDesktopClient.locateImage(imagePath, templatePath, threshold);
  },
};

try {
  const visionBrowser = new VisionFallbackBrowser(worker, {
    screenshotDir: join(tmpdir(), 'dingbantongshi-browser-vision'),
    createOcr: getOcr,
    locateImage: async (screenshotPath, template, threshold) => {
      visionDesktopClient ??= await DesktopWorkerClient.launch();
      return visionDesktopClient.locateImage(screenshotPath, template, threshold);
    },
  });

  const browser = {
    open: (url) => worker.open(url),
    close: async () => {
      if (!browserWorker) return;
      await browserWorker.close();
      browserWorker = undefined;
      browserLaunch = undefined;
    },
    click: (target) => visionBrowser.click(target),
    clickAt: (x, y, button) => worker.clickAt(x, y, button),
    type: (target, value) => worker.type(target, value),
    select: (target, value) => worker.select(target, value),
    download: (target, saveTo) => worker.download(target, saveTo),
    upload: (target, files) => worker.upload(target, files),
    readTable: (target) => worker.readTable(target),
    waitFor: (target, timeoutMs) => worker.waitFor(target, timeoutMs),
    waitForLoad: (timeoutMs) => worker.waitForLoad(timeoutMs),
    waitGone: (target, timeoutMs) => worker.waitGone(target, timeoutMs),
    history: (action, steps) => worker.history(action, steps),
    waitForUrl: (url, timeoutMs) => worker.waitForUrl(url, timeoutMs),
    hover: (target) => visionBrowser.hover(target),
    rightClick: (target) => visionBrowser.rightClick(target),
    pressKey: (key, target) => worker.pressKey(key, target),
    scroll: (target, delta) => worker.scroll(target, delta),
    text: (target) => worker.text(target),
    attribute: (target, attribute) => worker.attribute(target, attribute),
    evaluate: (script) => worker.evaluate(script),
    performance: () => worker.performance(),
    cdp: (method, params) => worker.cdp(method, params),
    accessibilitySnapshot: (root) => worker.accessibilitySnapshot(root),
    waitForFunction: (expression, timeoutMs, pollingMs) =>
      worker.waitForFunction(expression, timeoutMs, pollingMs),
    waitForResponse: (options) => worker.waitForResponse(options),
    savePage: (path, format, target) => worker.savePage(path, format, target),
    assert: (target, options) => worker.assert(target, options),
    refresh: (timeoutMs) => worker.refresh(timeoutMs),
    screenshot: (path, options) => worker.screenshot(path, options),
    waitDownload: (path, target, timeoutMs) => worker.waitDownload(path, target, timeoutMs),
    route: (options) => worker.route(options),
    clearRoutes: () => worker.clearRoutes(),
    exportHar: (path) => worker.exportHar(path),
    trace: (action, path) => (action === 'stop' ? worker.stopTrace(path) : worker.startTrace()),
    permissions: (action, permissions, origin) =>
      worker.setPermissions(action, permissions, origin),
    geolocation: (latitude, longitude, accuracy) =>
      worker.setGeolocation(latitude, longitude, accuracy),
    waitWebSocket: (options) => worker.waitWebSocketFrame(options),
    getCookies: () => worker.getCookies(),
    setCookie: (cookie) => worker.setCookie(cookie),
    clearCookies: () => worker.clearCookies(),
    exportCookies: (path) => worker.exportCookies(path),
    importCookies: (path) => worker.importCookies(path),
    saveStorageState: (path) => worker.saveStorageState(path),
    getStorage: (type, key) => worker.getStorage(type, key),
    setStorage: (type, key, value) => worker.setStorage(type, key, value),
    removeStorage: (type, key) => worker.removeStorage(type, key),
    clearStorage: (type) => worker.clearStorage(type),
    newTab: (url, timeoutMs) => worker.newTab(url, timeoutMs),
    switchTab: (target, timeoutMs) => worker.switchTab(target, timeoutMs),
    closeTab: (target) => worker.closeTab(target),
    listPages: () => worker.listPages(),
    windowControl: async (action, options) => {
      visionDesktopClient ??= await DesktopWorkerClient.launch();
      const processId = await worker.browserProcessId();
      return visionDesktopClient.browserWindow(processId, action, options);
    },
    consoleLogs: (options) => worker.consoleLogs(options),
    setViewport: (width, height) => worker.setViewport(width, height),
    setUserAgent: (value) => worker.setUserAgent(value),
    setHTTPAuth: (username, password) => worker.setHTTPAuth(username, password),
    clearHTTPAuth: () => worker.clearHTTPAuth(),
    readClipboard: () => worker.readClipboard(),
    writeClipboard: (text) => worker.writeClipboard(text),
    clickPopup: (target, timeoutMs) => worker.clickPopup(target, timeoutMs),
    switchFrame: (frame) => worker.switchFrame(frame),
    setDialogPolicy: (accept, promptText) => worker.setDialogPolicy(accept, promptText),
  };

  if (needsData) {
    dataClient = await DataWorkerClient.launch();
  }
  if (needsDesktop) {
    desktopPort = new OcrFallbackDesktopPort(await DesktopWorkerClient.launch(), getOcr, {
      screenshotDir: join(tmpdir(), 'dingbantongshi-desktop-fallback'),
      ...(aiClient ? { ai: aiClient } : {}),
    });
  }
  const humanDirectory = process.env.DINGBANTONGSHI_HUMAN_DIR;
  const human = humanDirectory
    ? new FileHumanConfirmationPort({
        directory: humanDirectory,
        sessionId: `run-${process.pid}-${Date.now()}`,
      })
    : undefined;
  const baseScreenshotDir = process.env.DINGBANTONGSHI_SCREENSHOT_DIR || undefined;
  let mobileDeviceFallback = process.env.DINGBANTONGSHI_MOBILE_DEVICE?.trim() ?? '';
  const forceMobileDevice = process.env.DINGBANTONGSHI_MOBILE_DEVICE_FORCE === '1';
  const screenshotDir =
    mobileDeviceFallback && baseScreenshotDir
      ? join(
          baseScreenshotDir,
          `mobile-${mobileDeviceFallback.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80)}`,
        )
      : baseScreenshotDir;
  const debugStepMode = process.env.DINGBANTONGSHI_DEBUG_STEP === '1';
  const pauseOnBreakpoints = process.env.DINGBANTONGSHI_PAUSE_BREAKPOINTS === '1';

  const mobileWorkers = new Map();
  const mobileFor = (device) => {
    const serial = resolveMobileSerial(device, mobileDeviceFallback, forceMobileDevice);
    let instance = mobileWorkers.get(serial);
    if (!instance) {
      instance = new MobileWorker(undefined, undefined, serial ? { serial } : {});
      if (needsMobile) mobileWorkers.set(serial, instance);
    }
    return instance;
  };
  const mobilePoint = async (worker, target) => {
    try {
      return await worker.pointOf(target);
    } catch (error) {
      const candidates = mobileFallbackCandidates(target);
      if (candidates.length === 0) throw error;
      const screenshot = join(
        tmpdir(),
        'dingbantongshi-mobile-vision',
        `mobile-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`,
      );
      await worker.screenshot(screenshot);
      for (const candidate of candidates) {
        if (candidate.kind === 'ocr') {
          const ocr = await getOcr();
          const hit = await ocr.findText(screenshot, candidate.text);
          if (hit) return { x: hit.x, y: hit.y };
        } else {
          visionDesktopClient ??= await DesktopWorkerClient.launch();
          const hit = await visionDesktopClient.locateImage(
            screenshot,
            candidate.template,
            candidate.threshold,
          );
          if (hit) return hit;
        }
      }
      throw error;
    }
  };
  const mobile = needsMobile
    ? {
        launch: (packageName, device) => mobileFor(device).launch(packageName),
        stop: (packageName, device) => mobileFor(device).stop(packageName),
        tapAt: (x, y, device) => mobileFor(device).tap(x, y),
        tapOn: async (target, device) => {
          const workerForDevice = mobileFor(device);
          const point = await mobilePoint(workerForDevice, target);
          await workerForDevice.tap(point.x, point.y);
          return point;
        },
        swipe: (x1, y1, x2, y2, durationMs, device) =>
          mobileFor(device).swipe(x1, y1, x2, y2, durationMs),
        input: (text, device) => mobileFor(device).input(text),
        key: (name, device) => mobileFor(device).key(name),
        waitText: (text, timeoutMs, device) => mobileFor(device).waitForText(text, timeoutMs),
        assert: (selector, kind, expected, timeoutMs, device) =>
          mobileFor(device).assert(selector, kind, expected, timeoutMs),
        dumpUi: (device) => mobileFor(device).dumpUi(),
        permissions: (packageName, device) => mobileFor(device).permissions(packageName),
        setPermission: (action, packageName, permission, device) =>
          mobileFor(device).setPermission(action, packageName, permission),
        openSettings: (page, packageName, device) =>
          mobileFor(device).openSettings(page, packageName),
        listApps: (includeSystem, device) => mobileFor(device).listApps(includeSystem),
        appInfo: (packageName, device) => mobileFor(device).appInfo(packageName),
        startActivity: (options, device) => mobileFor(device).startActivity(options),
        rotate: (rotation, device) => mobileFor(device).rotate(rotation),
        deviceState: (device) => mobileFor(device).deviceState(),
        network: (action, device) => mobileFor(device).network(action),
        brightness: (action, value, device) => mobileFor(device).brightness(action, value),
        screen: (action, device) => mobileFor(device).screen(action),
        phone: (action, number, text, device) => mobileFor(device).phone(action, number, text),
        networkInfo: (device) => mobileFor(device).networkInfo(),
        unlock: (code, device) => mobileFor(device).unlock(code),
        location: (action, latitude, longitude, accuracy, device) =>
          mobileFor(device).location(action, latitude, longitude, accuracy),
        contacts: (limit, device) => mobileFor(device).contacts(limit),
        calendar: (limit, device) => mobileFor(device).calendar(limit),
        performance: (packageName, device) => mobileFor(device).performance(packageName),
        sendNotification: (title, text, tag, device) =>
          mobileFor(device).sendNotification(title, text, tag),
        wireless: (action, address, pairingCode) => {
          const workers = mobileWorkers?.values?.() ?? [];
          const first = workers.next().value ?? mobileFor(undefined);
          return first.wireless(action, address, pairingCode);
        },
        tapNotification: (text, close, timeoutMs, device) =>
          mobileFor(device).tapNotification(text, close, timeoutMs),
        listEmulators: async () => {
          const workers = mobileWorkers?.values?.() ?? [];
          const first = workers.next().value ?? mobileFor(undefined);
          return first.listEmulators();
        },
        startEmulator: async (avd, options) => {
          const workers = mobileWorkers?.values?.() ?? [];
          const first = workers.next().value ?? mobileFor(undefined);
          return first.startEmulator(avd, options);
        },
        stopEmulator: (serial) => mobileFor(serial).stopEmulator(serial),
        webviewDebug: (port, packageName, device) =>
          mobileFor(device).webviewDebug(port, packageName),
        webviewEval: (port, packageName, action, target, timeoutMs, device) =>
          mobileFor(device).webviewEval(port, packageName, action, target, timeoutMs),
        logcat: (options, device) => mobileFor(device).logcat(options),
        screenshot: (path, device) => mobileFor(device).screenshot(path),
        install: (apkPath, reinstall, device) =>
          mobileFor(device)
            .install(apkPath, reinstall)
            .then(() => undefined),
        uninstall: (packageName, device) => mobileFor(device).uninstall(packageName),
        clearApp: (packageName, device) => mobileFor(device).clearApp(packageName),
        pushFile: (localPath, remotePath, device) =>
          mobileFor(device).pushFile(localPath, remotePath),
        pullFile: (remotePath, localPath, device) =>
          mobileFor(device).pullFile(remotePath, localPath),
        longPressOn: async (target, durationMs, device) => {
          const workerForDevice = mobileFor(device);
          const point = await mobilePoint(workerForDevice, target);
          await workerForDevice.longPress(point.x, point.y, durationMs);
          return point;
        },
        longPress: (x, y, durationMs, device) => mobileFor(device).longPress(x, y, durationMs),
        doubleTapOn: async (target, device) => {
          const workerForDevice = mobileFor(device);
          const point = await mobilePoint(workerForDevice, target);
          await workerForDevice.doubleTap(point.x, point.y);
          return point;
        },
        doubleTap: (x, y, device) => mobileFor(device).doubleTap(x, y),
        drag: (x1, y1, x2, y2, durationMs, device) =>
          mobileFor(device).drag(x1, y1, x2, y2, durationMs),
        scrollTo: (target, direction, maxSwipes, device) =>
          mobileFor(device).scrollTo(target, direction, maxSwipes),
        screenRecord: (seconds, path, device) => mobileFor(device).screenRecord(seconds, path),
        notification: (action, device) =>
          action === 'close'
            ? mobileFor(device).closeNotifications()
            : mobileFor(device).openNotifications(),
        pinch: (x, y, scale, durationMs, device) =>
          mobileFor(device).pinch(x, y, scale, durationMs),
        openUrl: (url, packageName, device) => mobileFor(device).openUrl(url, packageName),
        shell: (command, device) => mobileFor(device).shell(command),
        currentApp: (device) => mobileFor(device).currentApp(),
        notifications: (device) => mobileFor(device).notifications(),
        readClipboard: (device) => mobileFor(device).readClipboard(),
        writeClipboard: (text, device) => mobileFor(device).writeClipboard(text),
      }
    : undefined;
  if (needsMobile) {
    const deviceSerials = [];
    const hasAutoDevice = workflow.nodes.some(
      (node) =>
        node.type.startsWith('mobile.') &&
        !(typeof node.params?.device === 'string' && node.params.device.trim()),
    );
    if (forceMobileDevice && mobileDeviceFallback) {
      // A pinned run targets exactly one device; per-node devices are ignored.
      deviceSerials.push(mobileDeviceFallback);
    } else {
      for (const node of workflow.nodes) {
        if (
          node.type.startsWith('mobile.') &&
          typeof node.params?.device === 'string' &&
          node.params.device.trim()
        ) {
          const serial = node.params.device.trim();
          if (!deviceSerials.includes(serial)) deviceSerials.push(serial);
        }
      }
      if (hasAutoDevice) {
        if (mobileDeviceFallback) {
          if (!deviceSerials.includes(mobileDeviceFallback)) {
            deviceSerials.push(mobileDeviceFallback);
          }
        } else {
          const attached = await mobileFor('')
            .devices()
            .catch(() => []);
          const resolved = resolveDefaultMobileDevice(attached);
          if (resolved.error) throw new Error(resolved.error);
          if (resolved.warning) {
            process.stderr.write(
              `${JSON.stringify({ level: 'warn', message: resolved.warning })}\n`,
            );
          }
          if (resolved.serial) {
            mobileDeviceFallback = resolved.serial;
            if (!deviceSerials.includes(resolved.serial)) {
              deviceSerials.push(resolved.serial);
            }
          }
        }
      }
    }
    if (mobileDeviceFallback) {
      const timeoutMs = Number(process.env.DINGBANTONGSHI_DEVICE_RECONNECT_TIMEOUT_MS) || 15000;
      await mobileFor('').waitForDevice(timeoutMs);
    }
    if (deviceSerials.length > 0) {
      const capabilities = await mobileFor(deviceSerials[0])
        .capabilities()
        .catch(() => undefined);
      if (capabilities) {
        const preflight = mobilePreflight(workflow, capabilities);
        for (const hint of preflight.warnings) {
          process.stderr.write(
            `${JSON.stringify({ level: 'warn', message: hint, serial: capabilities.serial })}\n`,
          );
        }
        if (preflight.error) throw new Error(preflight.error);
      }
    }
    if (deviceSerials.length > 0) {
      const timeoutMs = Number(process.env.DINGBANTONGSHI_DEVICE_LOCK_TIMEOUT_MS) || 120000;
      deviceLocks = await acquireDeviceLocks(deviceSerials, { timeoutMs });
    }
  }
  const pluginDirectories = new Set(
    (process.env.DINGBANTONGSHI_PLUGIN_DIRS || '')
      .split(delimiter)
      .map((entry) => entry.trim())
      .filter(Boolean),
  );
  let trustedKeys = {};
  const registryPath = process.env.DINGBANTONGSHI_PLUGIN_REGISTRY;
  if (registryPath) {
    try {
      const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
      trustedKeys = registry.trustedKeys ?? {};
      for (const entry of registry.plugins ?? []) {
        if (entry.enabled && typeof entry.directory === 'string') {
          pluginDirectories.add(entry.directory);
        }
      }
    } catch (error) {
      console.error(`failed to read plugin registry: ${String(error)}`);
    }
  }
  if (process.env.DINGBANTONGSHI_PLUGIN_TRUSTED_KEYS) {
    trustedKeys = {
      ...trustedKeys,
      ...JSON.parse(process.env.DINGBANTONGSHI_PLUGIN_TRUSTED_KEYS),
    };
  }
  if (pluginDirectories.size > 0) {
    pluginRuntime = new PluginRuntime({
      trustedKeys,
      allowUnsigned: process.env.DINGBANTONGSHI_PLUGIN_ALLOW_UNSIGNED === '1',
    });
    for (const directory of pluginDirectories) {
      await pluginRuntime.install(directory);
    }
    pluginPort = { invoke: (request) => pluginRuntime.invoke(request) };
  }
  const connectorDirectories = discoverConnectorDirectories(
    (process.env.DINGBANTONGSHI_CONNECTOR_DIRS ?? '')
      .split(delimiter)
      .map((entry) => entry.trim())
      .filter(Boolean),
  );
  if (connectorDirectories.length > 0) {
    connectorRuntime = new ConnectorRuntime(secrets ? { secrets } : {});
    for (const directory of connectorDirectories) {
      await connectorRuntime.install(directory);
    }
    connectorPort = { invoke: (request) => connectorRuntime.invoke(request) };
  }
  const result = await runWorkflow(workflow, {
    browser,
    data: dataClient,
    desktop: desktopPort,
    mobile,
    ai: aiClient,
    vision,
    script: scriptRunner,
    plugin: pluginPort,
    connector: connectorPort,
    human,
    screenshotDir,
    subworkflows,
    initialVariables,
    debugStepMode,
    pauseOnBreakpoints,
    secrets,
    logger,
    onProgress: (event) => {
      if (process.env.DINGBANTONGSHI_PROGRESS === '1') {
        process.stderr.write(`DINGBANTONGSHI_PROGRESS ${JSON.stringify(event)}\n`);
      }
    },
  });
  let output = result;

  if (dbPath) {
    const { RunStore } = await import('@dingbantongshi/run-store');
    const store = await RunStore.open(dbPath);
    try {
      const runId = store.recordRun(result);
      output = { ...result, runId };
    } finally {
      store.close();
    }
  }

  if (browserProfilePath && browserWorker) {
    try {
      await browserWorker.saveStorageState(browserProfilePath);
    } catch (error) {
      console.error(
        `failed to save browser profile ${browserProfilePath}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
  console.log(JSON.stringify(output, null, 2));
  if (keepBrowserOpen && browserWorker) {
    console.log('DINGBANTONGSHI_KEEP_BROWSER_OPEN');
    browserKeptOpen = true;
  }
  exitCode = result.status === 'success' ? 0 : 1;
} catch (error) {
  exitCode = 1;
  process.stderr.write(
    `${JSON.stringify({
      level: 'error',
      message: error instanceof Error ? error.message : String(error),
    })}\n`,
  );
} finally {
  deviceLocks?.release();
  await dataClient?.close();
  await pluginRuntime?.close();
  await desktopPort?.close();
  await visionDesktopClient?.close();
  await ocrClient?.close();
  if (!browserKeptOpen && browserWorker) {
    await browserWorker.close();
  }
}

if (browserKeptOpen && browserWorker) {
  await browserWorker.waitUntilClosed();
}

process.exit(exitCode ?? 1);
