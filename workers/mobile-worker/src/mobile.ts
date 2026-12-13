import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import WebSocket from 'ws';

import { rankMobileStrategies, recordMobileStrategy } from './selectorStats.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function webviewCssSelector(target: string): string {
  const parts = target
    .split(/\s*\|\|\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  const css = parts.find((part) => /^css=/i.test(part));
  if (css) return css.replace(/^css=/i, '').trim();
  const first = parts[0] ?? '';
  return first.replace(/^(?:css|selector)=/i, '').trim();
}

function cdpEvaluate(
  webSocketDebuggerUrl: string,
  expression: string,
  timeoutMs: number,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(webSocketDebuggerUrl);
    let settled = false;
    const finish = (error?: Error, value?: unknown): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.close();
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(
      () => finish(new Error('WebView evaluation timed out')),
      Math.max(1000, timeoutMs),
    );
    socket.on('open', () => {
      socket.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression, returnByValue: true, awaitPromise: true },
        }),
      );
    });
    socket.on('message', (data) => {
      try {
        const message = JSON.parse(data.toString()) as {
          id?: number;
          result?: { result?: { value?: unknown }; exceptionDetails?: { text?: string } };
          error?: { message?: string };
        };
        if (message.id !== 1) return;
        if (message.error) {
          finish(new Error(message.error.message ?? 'WebView CDP error'));
          return;
        }
        if (message.result?.exceptionDetails) {
          finish(new Error(message.result.exceptionDetails.text ?? 'WebView evaluation failed'));
          return;
        }
        finish(undefined, message.result?.result?.value);
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    });
    socket.on('error', (error) => finish(error));
  });
}

export interface MobileNode {
  text: string;
  resourceId: string;
  contentDesc: string;
  className: string;
  bounds: string;
  package?: string;
  focused?: boolean;
  enabled?: boolean;
  checked?: boolean;
  visible?: boolean;
  selected?: boolean;
}

export type MobileAssertKind =
  'exists' | 'absent' | 'text' | 'count' | 'enabled' | 'visible' | 'checked';

export type MobileSettingsPage =
  | 'settings'
  | 'wifi'
  | 'bluetooth'
  | 'display'
  | 'sound'
  | 'battery'
  | 'apps'
  | 'app'
  | 'location'
  | 'developer'
  | 'notification';

export interface MobilePermission {
  name: string;
  granted: boolean;
}

export interface MobileDeviceInfo {
  serial: string;
  state: string;
  model?: string;
  product?: string;
  device?: string;
}

export interface MobileTouchDevice {
  device: string;
  width: number;
  height: number;
  maxX: number;
  maxY: number;
}

export interface CurrentMobileApp {
  package: string;
  activity: string;
}

export interface MobileNotification {
  package: string;
  title: string;
  text: string;
}

export function parseTouchGeometry(sizeText: string, propsText: string): MobileTouchDevice {
  let width = 1080;
  let height = 2400;
  const sizeMatch = /(\d+)x(\d+)/g;
  let size: RegExpExecArray | null;
  while ((size = sizeMatch.exec(sizeText))) {
    width = Number(size[1]);
    height = Number(size[2]);
  }
  let device = '';
  let current = '';
  let maxX = 32767;
  let maxY = 32767;
  let foundDevice = false;
  for (const line of propsText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith('add device')) {
      current = trimmed.split(':')[1]?.trim() ?? '';
      continue;
    }
    if (/(^|\s)0035\s*:/.test(trimmed) && !foundDevice) {
      const max = Number(trimmed.split('max')[1]?.split(',')[0]?.trim());
      if (Number.isFinite(max) && max > 0) {
        maxX = max;
        device = current;
        foundDevice = true;
      }
    }
    if (/(^|\s)0036\s*:/.test(trimmed) && foundDevice) {
      const max = Number(trimmed.split('max')[1]?.split(',')[0]?.trim());
      if (Number.isFinite(max) && max > 0) maxY = max;
    }
  }
  return {
    device: device || '/dev/input/event2',
    width,
    height,
    maxX,
    maxY,
  };
}

export function buildPinchSequence(
  geometry: MobileTouchDevice,
  centerX: number,
  centerY: number,
  scale: number,
  durationMs = 400,
  trackingBase = 1,
): number[][][] {
  const startDistance = Math.max(40, Math.min(geometry.width, geometry.height) * 0.3);
  const endDistance = Math.max(
    20,
    Math.min(startDistance * scale, Math.min(geometry.width, geometry.height) * 0.9),
  );
  const steps = Math.max(4, Math.min(20, Math.round(Math.max(100, durationMs) / 50)));
  const toRawX = (pixel: number) =>
    Math.round((Math.max(0, Math.min(geometry.width, pixel)) / geometry.width) * geometry.maxX);
  const toRawY = (pixel: number) =>
    Math.round((Math.max(0, Math.min(geometry.height, pixel)) / geometry.height) * geometry.maxY);
  const first = trackingBase;
  const second = trackingBase + 1;
  const down = (distance: number): number[][] => {
    const left = centerX - distance / 2;
    const right = centerX + distance / 2;
    return [
      [1, 330, 1],
      [3, 47, 0],
      [3, 57, first],
      [3, 53, toRawX(left)],
      [3, 54, toRawY(centerY)],
      [3, 58, 1024],
      [3, 47, 1],
      [3, 57, second],
      [3, 53, toRawX(right)],
      [3, 54, toRawY(centerY)],
      [3, 58, 1024],
      [0, 0, 0],
    ];
  };
  const move = (distance: number): number[][] => {
    const left = centerX - distance / 2;
    const right = centerX + distance / 2;
    return [
      [3, 47, 0],
      [3, 53, toRawX(left)],
      [3, 54, toRawY(centerY)],
      [3, 47, 1],
      [3, 53, toRawX(right)],
      [3, 54, toRawY(centerY)],
      [0, 0, 0],
    ];
  };
  const frames: number[][][] = [down(startDistance)];
  for (let index = 1; index <= steps; index += 1) {
    const distance = startDistance + ((endDistance - startDistance) * index) / steps;
    frames.push(move(distance));
  }
  frames.push([
    [3, 47, 0],
    [3, 57, -1],
    [3, 47, 1],
    [3, 57, -1],
    [1, 330, 0],
    [0, 0, 0],
  ]);
  return frames;
}

export function parseCurrentApp(text: string): CurrentMobileApp | null {
  const match =
    /mCurrentFocus=Window\{[^}]*?\s+([A-Za-z0-9_.]+)\/([A-Za-z0-9_.$]+)/.exec(text) ??
    /mFocusedApp=ActivityRecord\{[^}]*?\s+([A-Za-z0-9_.]+)\/([A-Za-z0-9_.$]+)/.exec(text);
  if (!match) return null;
  return { package: match[1] ?? '', activity: match[2] ?? '' };
}

export function parseNotifications(text: string): MobileNotification[] {
  const notifications: MobileNotification[] = [];
  let current: MobileNotification | null = null;
  const push = () => {
    if (current && (current.package || current.title || current.text)) {
      notifications.push(current);
    }
  };
  for (const line of text.split(/\r?\n/)) {
    const record = /NotificationRecord\([^)]*pkg=([^\s)]+)/.exec(line);
    if (record) {
      push();
      current = { package: record[1] ?? '', title: '', text: '' };
      continue;
    }
    if (!current) continue;
    const value = /android\.(title|titleBig|text|bigText|textLines)=String \((.*)\)\s*$/.exec(
      line.trim(),
    );
    if (!value) continue;
    const key = value[1] ?? '';
    const content = value[2] ?? '';
    if ((key === 'title' || key === 'titleBig') && !current.title) current.title = content;
    if ((key === 'text' || key === 'bigText' || key === 'textLines') && !current.text) {
      current.text = content;
    }
  }
  push();
  return notifications;
}

export type AdbRunner = (args: string[], timeoutMs?: number) => Promise<Buffer>;

export interface MobileHealth {
  serial: string;
  batteryLevel: number | null;
  charging: boolean;
  storageFreeBytes: number | null;
  storageTotalBytes: number | null;
  airplaneMode: boolean;
}

export interface MobileCapabilities {
  serial: string;
  model: string;
  androidVersion: string;
  sdk: number | null;
  rooted: boolean;
  adbKeyboard: boolean;
  adbKeyboardActive: boolean;
  touchInjection: boolean;
  clipboardHelper: boolean;
  screenLocked: boolean;
  hints: string[];
}

export interface MobileWorkerOptions {
  /** Target device serial. Empty means "the only attached device". */
  serial?: string;
}

function defaultAdbPath(): string {
  const configured = process.env.DINGBANTONGSHI_ADB_PATH?.trim();
  if (configured) return configured;
  const sdk = process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe')
    : '';
  return sdk && existsSync(sdk) ? sdk : 'adb';
}

function defaultRunner(adbPath: string): AdbRunner {
  return (args, timeoutMs = 30000) =>
    new Promise((resolve, reject) => {
      execFile(
        adbPath,
        args,
        {
          encoding: 'buffer',
          maxBuffer: 128 * 1024 * 1024,
          timeout: timeoutMs,
          windowsHide: true,
        },
        (error, stdout) => {
          if (error) {
            reject(error);
            return;
          }
          resolve(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout));
        },
      );
    });
}

function isTransientDeviceError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /device offline|device .* not found|device not found|no devices\/emulators found|error: closed|connection reset|cannot connect to daemon|protocol fault|device unauthorized/i.test(
    message,
  );
}

function injectEventsError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (!message.includes('INJECT_EVENTS')) {
    return error instanceof Error ? error : new Error(message);
  }
  return new Error(
    'Android blocked simulated input. Enable "USB debugging (Security settings)" in Developer options (MIUI/HyperOS) so DingBanTongShi can tap and type.',
    { cause: error },
  );
}

function decodeEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function parseUiNodes(xml: string): MobileNode[] {
  const nodes: MobileNode[] = [];
  for (const match of xml.matchAll(/<node\b([^>]*)\/?>/g)) {
    const attributes: Record<string, string> = {};
    for (const attribute of (match[1] ?? '').matchAll(/([\w:-]+)="([^"]*)"/g)) {
      attributes[attribute[1] ?? ''] = decodeEntities(attribute[2] ?? '');
    }
    nodes.push({
      text: attributes.text ?? '',
      resourceId: attributes['resource-id'] ?? '',
      contentDesc: attributes['content-desc'] ?? '',
      className: attributes.class ?? '',
      bounds: attributes.bounds ?? '',
      package: attributes.package ?? '',
      focused: attributes.focused === 'true',
      enabled: attributes.enabled !== 'false',
      checked: attributes.checked === 'true',
      visible: attributes['visible-to-user'] !== 'false',
      selected: attributes.selected === 'true',
    });
  }
  return nodes;
}

function centerOf(node: MobileNode): { x: number; y: number } {
  const match = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(node.bounds);
  if (!match) {
    throw new Error(`cannot read bounds for mobile element: ${node.bounds}`);
  }
  const left = Number(match[1]);
  const top = Number(match[2]);
  const right = Number(match[3]);
  const bottom = Number(match[4]);
  return { x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) };
}

function matchesSelector(node: MobileNode, selector: string): boolean {
  const value = selector.trim();
  if (!value) return false;
  const separator = value.indexOf('=');
  if (separator > 0) {
    const kind = value.slice(0, separator).trim();
    const expected = value.slice(separator + 1).trim();
    if (kind === 'text') return node.text === expected;
    if (kind === 'id') return node.resourceId === expected;
    if (kind === 'desc') return node.contentDesc === expected;
    if (kind === 'class') return node.className === expected;
  }
  return node.text === value;
}

function assertPackageName(packageName: string): void {
  if (!/^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)+$/.test(packageName)) {
    throw new Error(`invalid Android package name: ${packageName}`);
  }
}

function clipboardError(
  result: { error?: string; focus?: boolean },
  operation: 'read' | 'write',
): string {
  const detail = result.error?.trim() || `failed to ${operation} the Android clipboard`;
  if (result.focus === false) {
    return `${detail} (the device may be locked or another window has focus; unlock it and retry)`;
  }
  return detail;
}

export class MobileWorker {
  private adbKeyboardReady = false;
  private adbKeyboardInstalled: boolean | null = null;
  private cachedSize: { width: number; height: number } | null = null;
  private cachedTouch: MobileTouchDevice | null = null;
  private trackingSequence = 1;
  private appCatalogReady = false;
  private locationHelperReady = false;
  private readonly serial: string;

  constructor(
    private readonly adbPath = defaultAdbPath(),
    private readonly run: AdbRunner = defaultRunner(adbPath),
    options: MobileWorkerOptions = {},
  ) {
    this.serial = (options.serial ?? process.env.DINGBANTONGSHI_MOBILE_DEVICE ?? '').trim();
  }

  /** Serial configured for this worker, empty when ADB picks the only device. */
  get targetSerial(): string {
    return this.serial;
  }

  private adbArgs(args: string[]): string[] {
    const global = new Set([
      'devices',
      'connect',
      'disconnect',
      'pair',
      'start-server',
      'kill-server',
    ]);
    if (!this.serial || global.has(args[0] ?? '')) return args;
    return ['-s', this.serial, ...args];
  }

  private async adb(args: string[], timeoutMs?: number): Promise<Buffer> {
    const invoke = async (): Promise<Buffer> => {
      try {
        return await this.run(this.adbArgs(args), timeoutMs);
      } catch (error) {
        throw injectEventsError(error);
      }
    };
    try {
      return await invoke();
    } catch (error) {
      const transient = isTransientDeviceError(error);
      const globalCommand = [
        'devices',
        'connect',
        'disconnect',
        'start-server',
        'kill-server',
      ].includes(args[0] ?? '');
      if (!transient || globalCommand) throw error;
      await this.waitForDevice(15000).catch(() => undefined);
      return invoke();
    }
  }

  /** Wait until the configured device reports `device`, reconnecting wireless ADB when possible. */
  async waitForDevice(timeoutMs = 15000): Promise<void> {
    const deadline = Date.now() + Math.max(0, timeoutMs);
    for (;;) {
      try {
        const devices = await this.deviceInfo();
        const target = this.serial
          ? devices.find((device) => device.serial === this.serial)
          : devices.find((device) => device.state === 'device');
        if (target?.state === 'device') {
          this.cachedSize = null;
          this.cachedTouch = null;
          return;
        }
      } catch {
        // ADB may be restarting; retry until the deadline.
      }
      if (Date.now() >= deadline) {
        throw new Error(
          this.serial
            ? `mobile device is not available: ${this.serial}`
            : 'no Android device is available',
        );
      }
      if (this.serial.includes(':')) {
        await this.run(['connect', this.serial], 5000).catch(() => undefined);
      } else {
        await this.run(['reconnect', 'offline'], 5000).catch(() => undefined);
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  /** Attached devices with model metadata, as reported by `adb devices -l`. */
  async deviceInfo(): Promise<MobileDeviceInfo[]> {
    const output = (await this.run(['devices', '-l'])).toString('utf8');
    const devices: MobileDeviceInfo[] = [];
    for (const line of output.split(/\r?\n/).slice(1)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const [serial, state, ...rest] = trimmed.split(/\s+/);
      if (!serial || !state) continue;
      const info: MobileDeviceInfo = { serial, state };
      for (const token of rest) {
        const separator = token.indexOf(':');
        if (separator <= 0) continue;
        const key = token.slice(0, separator);
        const value = token.slice(separator + 1);
        if (key === 'model') info.model = value;
        else if (key === 'product') info.product = value;
        else if (key === 'device') info.device = value;
      }
      devices.push(info);
    }
    return devices;
  }

  async devices(): Promise<string[]> {
    return (await this.deviceInfo())
      .filter((device) => device.state === 'device')
      .map((device) => device.serial);
  }

  /** `adb connect host:port` for wireless debugging. */
  /** Pair with Android 11+ wireless debugging using a 6-digit pairing code. */
  async pair(address: string, pairingCode: string): Promise<string> {
    const target = address.trim();
    if (!/^[^\s:]+:\d{2,5}$/.test(target)) {
      throw new Error(`invalid wireless debugging address: ${address}`);
    }
    if (!/^\d{6}$/.test(pairingCode.trim())) {
      throw new Error('pairing code must be 6 digits');
    }
    const output = await this.adb(['pair', target, pairingCode.trim()], 30000);
    const text = output.toString('utf8').trim();
    if (!/successfully paired/i.test(text)) {
      throw new Error(text || 'wireless pairing failed');
    }
    return text;
  }

  /** Battery, storage and airplane-mode health for the current device. */
  async health(): Promise<MobileHealth> {
    const [batteryRaw, dfRaw, airplaneRaw, devices] = await Promise.all([
      this.adb(['shell', 'dumpsys', 'battery']).catch(() => Buffer.from('')),
      this.adb(['shell', 'df', '-k', '/data']).catch(() => Buffer.from('')),
      this.adb(['shell', 'settings', 'get', 'global', 'airplane_mode_on']).catch(() =>
        Buffer.from(''),
      ),
      this.deviceInfo().catch(() => []),
    ]);
    const battery = batteryRaw.toString('utf8');
    const levelMatch = /level:\s*(\d+)/i.exec(battery);
    const statusMatch = /status:\s*(\d+)/i.exec(battery);
    const dfLines = dfRaw.toString('utf8').trim().split(/\r?\n/).filter(Boolean);
    const dfParts = (dfLines[dfLines.length - 1] ?? '').trim().split(/\s+/);
    const totalKb = Number(dfParts[1]);
    const freeKb = Number(dfParts[3]);
    return {
      serial: this.serial || devices.find((device) => device.state === 'device')?.serial || '',
      batteryLevel: levelMatch ? Number(levelMatch[1]) : null,
      charging: statusMatch ? [2, 5].includes(Number(statusMatch[1])) : false,
      storageFreeBytes: Number.isFinite(freeKb) ? freeKb * 1024 : null,
      storageTotalBytes: Number.isFinite(totalKb) ? totalKb * 1024 : null,
      airplaneMode: airplaneRaw.toString('utf8').trim() === '1',
    };
  }

  /**
   * Probe device features that individual mobile nodes depend on. The hints
   * are user-facing and explain how to enable a missing capability.
   */
  async capabilities(): Promise<MobileCapabilities> {
    const read = (args: string[], timeoutMs = 8000): Promise<string> =>
      this.adb(args, timeoutMs)
        .then((output) => output.toString('utf8'))
        .catch(() => '');
    const [model, release, sdkText, packages, activeIme, rootText, windowText, geometry] =
      await Promise.all([
        read(['shell', 'getprop', 'ro.product.model']),
        read(['shell', 'getprop', 'ro.build.version.release']),
        read(['shell', 'getprop', 'ro.build.version.sdk']),
        read(['shell', 'pm', 'list', 'packages']),
        read(['shell', 'settings', 'get', 'secure', 'default_input_method']),
        read(['shell', 'su', '-c', 'id'], 5000),
        read(['shell', 'dumpsys', 'window']),
        this.touchGeometry().catch(() => null),
      ]);

    const adbKeyboard = packages.includes('com.android.adbkeyboard');
    const clipboardHelper = packages.includes('com.dingbantongshi.appcatalog');
    let touchInjection = false;
    if (geometry?.device) {
      const writable = await read(['shell', `test -w ${geometry.device} && echo yes || echo no`]);
      touchInjection = writable.trim() === 'yes';
    }
    const screenLocked =
      /mDreamingLockscreen=true|mShowingLockscreen=true|isKeyguardShowing=true/.test(windowText);
    const rooted = /uid=0\b/.test(rootText);
    const serial =
      this.serial ||
      (await this.deviceInfo().catch(() => [])).find((device) => device.state === 'device')
        ?.serial ||
      '';

    const hints: string[] = [];
    if (!adbKeyboard) {
      hints.push(
        'Unicode text input requires ADBKeyboard (com.android.adbkeyboard) on the device.',
      );
    }
    if (!touchInjection) {
      hints.push(
        'Pinch requires write access to /dev/input; use an emulator, a rooted device, or grant the adb shell user access.',
      );
    }
    if (screenLocked) {
      hints.push('The Android device is locked; unlock it before running mobile nodes.');
    }
    if (!clipboardHelper) {
      hints.push(
        'Clipboard nodes install the bundled helper APK on first use; enable "Install via USB" in Developer options.',
      );
    }

    return {
      serial,
      model: model.trim(),
      androidVersion: release.trim(),
      sdk: Number.isFinite(Number(sdkText.trim())) ? Number(sdkText.trim()) : null,
      rooted,
      adbKeyboard,
      adbKeyboardActive: activeIme.includes('com.android.adbkeyboard'),
      touchInjection,
      clipboardHelper,
      screenLocked,
      hints,
    };
  }

  async connect(address: string): Promise<string> {
    const target = address.trim();
    if (!target) throw new Error('mobile device address must not be empty');
    return (await this.run(['connect', target])).toString('utf8').trim();
  }

  async disconnect(address?: string): Promise<string> {
    const target = address?.trim();
    return (await this.run(target ? ['disconnect', target] : ['disconnect']))
      .toString('utf8')
      .trim();
  }

  async launch(packageName: string): Promise<void> {
    if (!packageName.trim()) throw new Error('mobile package name must not be empty');
    try {
      await this.adb([
        'shell',
        'monkey',
        '-p',
        packageName.trim(),
        '-c',
        'android.intent.category.LAUNCHER',
        '1',
      ]);
    } catch (error) {
      const message = String(error);
      if (/No activities found|monkey aborted|Monkey aborted/i.test(message)) {
        throw new Error(
          `failed to launch ${packageName.trim()}: no launcher activity found (is the app installed?)`,
          { cause: error },
        );
      }
      throw error;
    }
  }

  async stop(packageName: string): Promise<void> {
    if (!packageName.trim()) throw new Error('mobile package name must not be empty');
    await this.adb(['shell', 'am', 'force-stop', packageName.trim()]);
  }

  async install(apkPath: string, reinstall = true): Promise<string> {
    if (!apkPath.trim()) throw new Error('mobile APK path must not be empty');
    const args = ['install'];
    if (reinstall) args.push('-r');
    args.push(apkPath.trim());
    try {
      return (await this.adb(args, 180000)).toString('utf8').trim();
    } catch (error) {
      if (/INSTALL_FAILED_USER_RESTRICTED/.test(String(error))) {
        throw new Error(
          'Android blocked the APK install. Enable "Install via USB" (USB 安装) in Developer options, confirm the on-device prompt, then retry.',
          { cause: error },
        );
      }
      throw error;
    }
  }

  async uninstall(packageName: string): Promise<void> {
    if (!packageName.trim()) throw new Error('mobile package name must not be empty');
    await this.adb(['uninstall', packageName.trim()], 60000);
  }

  async clearApp(packageName: string): Promise<void> {
    if (!packageName.trim()) throw new Error('mobile package name must not be empty');
    await this.adb(['shell', 'pm', 'clear', packageName.trim()]);
  }

  async pushFile(localPath: string, remotePath: string): Promise<void> {
    if (!localPath.trim() || !remotePath.trim()) {
      throw new Error('mobile push requires both a local and a remote path');
    }
    await this.adb(['push', localPath.trim(), remotePath.trim()], 120000);
  }

  async pullFile(remotePath: string, localPath: string): Promise<void> {
    if (!localPath.trim() || !remotePath.trim()) {
      throw new Error('mobile pull requires both a remote and a local path');
    }
    await mkdir(dirname(localPath.trim()), { recursive: true });
    await this.adb(['pull', remotePath.trim(), localPath.trim()], 120000);
  }

  async tap(x: number, y: number): Promise<void> {
    await this.adb(['shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))]);
  }

  async doubleTap(x: number, y: number): Promise<void> {
    await this.tap(x, y);
    await new Promise((resolve) => setTimeout(resolve, 120));
    await this.tap(x, y);
  }

  async longPress(x: number, y: number, durationMs = 800): Promise<void> {
    const duration = Math.max(400, Math.min(10000, Math.round(durationMs)));
    await this.adb([
      'shell',
      'input',
      'swipe',
      String(Math.round(x)),
      String(Math.round(y)),
      String(Math.round(x)),
      String(Math.round(y)),
      String(duration),
    ]);
  }

  async drag(x1: number, y1: number, x2: number, y2: number, durationMs = 500): Promise<void> {
    await this.adb([
      'shell',
      'input',
      'draganddrop',
      String(Math.round(x1)),
      String(Math.round(y1)),
      String(Math.round(x2)),
      String(Math.round(y2)),
      String(Math.max(100, Math.round(durationMs))),
    ]);
  }

  async swipe(x1: number, y1: number, x2: number, y2: number, durationMs = 300): Promise<void> {
    await this.adb([
      'shell',
      'input',
      'swipe',
      String(Math.round(x1)),
      String(Math.round(y1)),
      String(Math.round(x2)),
      String(Math.round(y2)),
      String(Math.max(50, Math.round(durationMs))),
    ]);
  }

  private async hasAdbKeyboard(): Promise<boolean> {
    if (this.adbKeyboardInstalled !== null) return this.adbKeyboardInstalled;
    const packages = await this.adb([
      'shell',
      'pm',
      'list',
      'packages',
      'com.android.adbkeyboard',
    ]).catch(() => Buffer.from(''));
    this.adbKeyboardInstalled = packages.toString('utf8').includes('com.android.adbkeyboard');
    return this.adbKeyboardInstalled;
  }

  private async ensureAdbKeyboard(): Promise<void> {
    if (!(await this.hasAdbKeyboard())) {
      throw new Error(
        'Unicode input requires ADBKeyboard (com.android.adbkeyboard) installed on the device',
      );
    }
    if (this.adbKeyboardReady) return;
    await this.adb(['shell', 'ime', 'enable', 'com.android.adbkeyboard/.AdbIME']).catch(
      () => undefined,
    );
    await this.adb(['shell', 'ime', 'set', 'com.android.adbkeyboard/.AdbIME']).catch(
      () => undefined,
    );
    this.adbKeyboardReady = true;
    // Some ROMs (notably MIUI) need a moment to attach the new IME; poll the
    // default input method instead of assuming a fixed delay.
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const current = await this.adb(['shell', 'settings', 'get', 'secure', 'default_input_method'])
        .then((output) => output.toString('utf8'))
        .catch(() => '');
      if (current.includes('com.android.adbkeyboard')) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }

  async input(text: string): Promise<void> {
    if (!text) throw new Error('mobile input text must not be empty');
    const unicode = [...text].some((character) => character.charCodeAt(0) > 0x7f);
    if (unicode || (await this.hasAdbKeyboard())) {
      await this.ensureAdbKeyboard();
      const encoded = Buffer.from(text, 'utf8').toString('base64');
      await this.adb(['shell', 'am', 'broadcast', '-a', 'ADB_INPUT_B64', '--es', 'msg', encoded]);
      return;
    }
    await this.adb(['shell', 'input', 'text', text.replace(/ /g, '%s')]);
  }

  async key(name: 'back' | 'home' | 'enter' | 'recents'): Promise<void> {
    const codes = { back: 4, home: 3, enter: 66, recents: 187 } as const;
    await this.adb(['shell', 'input', 'keyevent', String(codes[name])]);
  }

  async openNotifications(): Promise<void> {
    await this.adb(['shell', 'cmd', 'statusbar', 'expand-notifications']);
  }

  async closeNotifications(): Promise<void> {
    await this.adb(['shell', 'cmd', 'statusbar', 'collapse']);
  }

  async screenshot(path: string): Promise<void> {
    const data = await this.adb(['exec-out', 'screencap', '-p']);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
  }

  async dumpUi(): Promise<MobileNode[]> {
    await this.adb(['shell', 'uiautomator', 'dump', '/sdcard/window.xml']);
    const xml = (await this.adb(['exec-out', 'cat', '/sdcard/window.xml'])).toString('utf8');
    return parseUiNodes(xml);
  }

  /** Screen size from `wm size`, ignoring any emulator override. */
  async screenSize(): Promise<{ width: number; height: number }> {
    if (this.cachedSize) return this.cachedSize;
    const output = (await this.adb(['shell', 'wm', 'size'])).toString('utf8');
    const sizes = [...output.matchAll(/(\d+)x(\d+)/g)];
    const last = sizes.at(-1);
    if (last) {
      this.cachedSize = { width: Number(last[1]), height: Number(last[2]) };
    } else {
      this.cachedSize = { width: 1080, height: 2400 };
    }
    return this.cachedSize;
  }

  async touchGeometry(): Promise<MobileTouchDevice> {
    if (this.cachedTouch) return this.cachedTouch;
    const [sizeText, propsText] = await Promise.all([
      this.adb(['shell', 'wm', 'size']).then((output) => output.toString('utf8')),
      this.adb(['shell', 'getevent', '-p']).then((output) => output.toString('utf8')),
    ]);
    this.cachedTouch = parseTouchGeometry(sizeText, propsText);
    return this.cachedTouch;
  }

  private async sendTouchFrames(frames: number[][][], frameDelayMs = 40): Promise<void> {
    const geometry = await this.touchGeometry();
    for (const [index, frame] of frames.entries()) {
      const commands = frame
        .map(([type, code, value]) => `sendevent ${geometry.device} ${type} ${code} ${value}`)
        .join('; ');
      await this.adb(['shell', commands], 30000);
      if (index < frames.length - 1 && frameDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, frameDelayMs));
      }
    }
  }

  /** Pinch with two fingers around (x, y); scale > 1 zooms in, < 1 zooms out. */
  async pinch(x: number, y: number, scale = 2, durationMs = 400): Promise<void> {
    const geometry = await this.touchGeometry();
    const trackingBase = this.trackingSequence;
    this.trackingSequence = (this.trackingSequence + 2) % 60000;
    const frames = buildPinchSequence(
      geometry,
      x,
      y,
      Math.max(0.1, Math.min(5, scale)),
      durationMs,
      trackingBase,
    );
    const frameDelay = Math.max(20, Math.round(durationMs / Math.max(1, frames.length - 1)));
    try {
      await this.sendTouchFrames(frames, frameDelay);
    } catch (error) {
      if (/permission denied/i.test(String(error))) {
        throw new Error(
          'pinch requires write access to /dev/input; use an emulator, a rooted device, or grant the adb shell user access',
          { cause: error },
        );
      }
      throw error;
    }
  }

  async openUrl(url: string, packageName?: string): Promise<void> {
    const target = url.trim();
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)) {
      throw new Error('mobile URL must include a scheme, for example https://example.com');
    }
    const args = [
      'shell',
      'am',
      'start',
      '-W',
      '-a',
      'android.intent.action.VIEW',
      '-d',
      target,
      '-f',
      '0x10000000',
    ];
    if (packageName?.trim()) args.push('-p', packageName.trim());
    await this.adb(args);
  }

  async shell(command: string): Promise<string> {
    const script = command.trim();
    if (!script) throw new Error('mobile shell command must not be empty');
    const output = await this.adb(['shell', script], 120000);
    return output.toString('utf8');
  }

  async currentApp(): Promise<CurrentMobileApp> {
    const output = await this.adb(['shell', 'dumpsys', 'window']);
    const app = parseCurrentApp(output.toString('utf8'));
    if (!app) throw new Error('cannot read the current Android app');
    return app;
  }

  async notifications(): Promise<MobileNotification[]> {
    const output = await this.adb(['shell', 'dumpsys', 'notification', '--noredact']).catch(() =>
      this.adb(['shell', 'dumpsys', 'notification']),
    );
    return parseNotifications(output.toString('utf8'));
  }

  async listApps(includeSystem = false): Promise<Array<{ package: string; label: string }>> {
    const catalogPath = '/sdcard/Android/data/com.dingbantongshi.appcatalog/files/apps.json';
    try {
      await this.installAppCatalog();
      await this.adb(['shell', 'rm', '-f', catalogPath]).catch(() => undefined);
      await this.adb(
        ['shell', 'am', 'start', '-W', '-n', 'com.dingbantongshi.appcatalog/.ExportActivity'],
        30000,
      );
      for (let index = 0; index < 50; index += 1) {
        const raw = await this.adb(['exec-out', 'cat', catalogPath]).catch(() => null);
        if (raw) {
          try {
            const parsed = JSON.parse(raw.toString('utf8')) as {
              apps?: Array<{ package?: string; label?: string }>;
            };
            const apps = (parsed.apps ?? [])
              .map((app) => ({
                package: String(app.package ?? '').trim(),
                label: String(app.label ?? '').trim(),
              }))
              .filter((app) => app.package)
              .map((app) => ({ ...app, label: app.label || app.package }));
            if (apps.length > 0) return apps;
          } catch {
            // The helper may still be writing the catalog.
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    } catch {
      // Fall back to package names when the catalog helper is unavailable.
    }
    const packageArgs = ['shell', 'pm', 'list', 'packages'];
    if (!includeSystem) packageArgs.push('-3');
    const output = (await this.adb(packageArgs)).toString('utf8');
    return output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith('package:'))
      .map((line) => line.slice('package:'.length).trim())
      .filter(Boolean)
      .map((packageName) => ({ package: packageName, label: packageName }));
  }

  async appInfo(packageName: string): Promise<{
    package: string;
    versionName?: string;
    versionCode?: number;
    firstInstallTime?: string;
    lastUpdateTime?: string;
    dataDir?: string;
    targetSdk?: number;
  }> {
    assertPackageName(packageName);
    const output = (await this.adb(['shell', 'dumpsys', 'package', packageName])).toString('utf8');
    if (!output.includes(packageName)) {
      throw new Error(`package is not installed: ${packageName}`);
    }
    const grab = (pattern: RegExp): string | undefined => pattern.exec(output)?.[1]?.trim();
    const versionCode = grab(/versionCode=(\d+)/);
    const targetSdk = grab(/targetSdk=(\d+)/);
    const info: {
      package: string;
      versionName?: string;
      versionCode?: number;
      firstInstallTime?: string;
      lastUpdateTime?: string;
      dataDir?: string;
      targetSdk?: number;
    } = { package: packageName };
    const versionName = grab(/versionName=([^\s]+)/);
    const firstInstallTime = grab(/firstInstallTime=(.+)/);
    const lastUpdateTime = grab(/lastUpdateTime=(.+)/);
    const dataDir = grab(/dataDir=(.+)/);
    if (versionName) info.versionName = versionName;
    if (versionCode) info.versionCode = Number(versionCode);
    if (firstInstallTime) info.firstInstallTime = firstInstallTime;
    if (lastUpdateTime) info.lastUpdateTime = lastUpdateTime;
    if (dataDir) info.dataDir = dataDir;
    if (targetSdk) info.targetSdk = Number(targetSdk);
    return info;
  }

  async startActivity(options: {
    action?: string;
    component?: string;
    data?: string;
    packageName?: string;
    extras?: Record<string, string>;
  }): Promise<void> {
    const args = ['shell', 'am', 'start', '-W'];
    if (options.action) args.push('-a', options.action);
    if (options.component) args.push('-n', options.component);
    if (options.data) args.push('-d', options.data);
    if (options.packageName) {
      assertPackageName(options.packageName);
      args.push('-p', options.packageName);
    }
    for (const [key, value] of Object.entries(options.extras ?? {})) {
      if (!/^[A-Za-z0-9_.]+$/.test(key)) {
        throw new Error(`invalid Android intent extra: ${key}`);
      }
      args.push('--es', key, String(value));
    }
    if (!options.action && !options.component) {
      throw new Error('starting an activity requires an action or component');
    }
    const output = (await this.adb(args, 30000)).toString('utf8');
    if (/^Error|Exception|does not exist/im.test(output)) {
      throw new Error(output.trim() || 'failed to start the Android activity');
    }
  }

  async rotate(rotation: number): Promise<void> {
    if (!Number.isInteger(rotation) || rotation < 0 || rotation > 3) {
      throw new Error('rotation must be an integer from 0 to 3');
    }
    await this.adb(['shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0']);
    await this.adb(['shell', 'settings', 'put', 'system', 'user_rotation', String(rotation)]);
  }

  async deviceState(): Promise<{
    batteryLevel: number | null;
    charging: boolean;
    airplaneMode: boolean;
    screen: 'awake' | 'asleep' | 'unknown';
    rotation: number;
    autoRotate: boolean;
    locked: boolean;
    width: number;
    height: number;
  }> {
    const [health, power, rotation, autoRotate, window, size] = await Promise.all([
      this.health().catch(() => null),
      this.adb(['shell', 'dumpsys', 'power']).catch(() => Buffer.from('')),
      this.adb(['shell', 'settings', 'get', 'system', 'user_rotation']).catch(() =>
        Buffer.from('0'),
      ),
      this.adb(['shell', 'settings', 'get', 'system', 'accelerometer_rotation']).catch(() =>
        Buffer.from('0'),
      ),
      this.adb(['shell', 'dumpsys', 'window']).catch(() => Buffer.from('')),
      this.screenSize().catch(() => ({ width: 1080, height: 2400 })),
    ]);
    const powerText = power.toString('utf8');
    const wakefulness = /mWakefulness=(\w+)/.exec(powerText)?.[1]?.toLowerCase();
    return {
      batteryLevel: health?.batteryLevel ?? null,
      charging: health?.charging ?? false,
      airplaneMode: health?.airplaneMode ?? false,
      screen:
        wakefulness === 'awake'
          ? 'awake'
          : wakefulness && wakefulness !== 'unknown'
            ? 'asleep'
            : 'unknown',
      rotation: Number(rotation.toString('utf8').trim()) || 0,
      autoRotate: autoRotate.toString('utf8').trim() === '1',
      locked: /mDreamingLockscreen=true|mShowingLockscreen=true|isKeyguardShowing=true/.test(
        window.toString('utf8'),
      ),
      width: size.width,
      height: size.height,
    };
  }

  async network(action: string): Promise<{
    wifi?: boolean;
    mobileData?: boolean;
    airplaneMode?: boolean;
  }> {
    const read = (key: string): Promise<boolean> =>
      this.adb(['shell', 'settings', 'get', 'global', key])
        .then((output) => output.toString('utf8').trim() === '1')
        .catch(() => false);
    if (action === 'status') {
      const [wifi, mobileData, airplaneMode] = await Promise.all([
        read('wifi_on'),
        read('mobile_data'),
        read('airplane_mode_on'),
      ]);
      return { wifi, mobileData, airplaneMode };
    }
    if (action === 'wifiOn' || action === 'wifiOff') {
      await this.adb(['shell', 'svc', 'wifi', action === 'wifiOn' ? 'enable' : 'disable']);
      return { wifi: action === 'wifiOn' };
    }
    if (action === 'dataOn' || action === 'dataOff') {
      await this.adb(['shell', 'svc', 'data', action === 'dataOn' ? 'enable' : 'disable']);
      return { mobileData: action === 'dataOn' };
    }
    if (action === 'airplaneOn' || action === 'airplaneOff') {
      const enable = action === 'airplaneOn';
      try {
        await this.adb([
          'shell',
          'cmd',
          'connectivity',
          'airplane-mode',
          enable ? 'enable' : 'disable',
        ]);
      } catch {
        await this.adb([
          'shell',
          'settings',
          'put',
          'global',
          'airplane_mode_on',
          enable ? '1' : '0',
        ]);
        await this.adb([
          'shell',
          'am',
          'broadcast',
          '-a',
          'android.intent.action.AIRPLANE_MODE',
          '--ez',
          'state',
          enable ? 'true' : 'false',
        ]);
      }
      return { airplaneMode: enable };
    }
    throw new Error(`unsupported network action: ${action}`);
  }

  async brightness(
    action: 'get' | 'set' | 'auto',
    value?: number,
  ): Promise<{ brightness: number; auto: boolean }> {
    const readNumber = async (key: string): Promise<number> =>
      Number(
        (await this.adb(['shell', 'settings', 'get', 'system', key]).catch(() => Buffer.from('0')))
          .toString('utf8')
          .trim(),
      ) || 0;
    if (action === 'get') {
      const [brightness, mode] = await Promise.all([
        readNumber('screen_brightness'),
        readNumber('screen_brightness_mode'),
      ]);
      return { brightness, auto: mode === 1 };
    }
    if (action === 'auto') {
      await this.adb(['shell', 'settings', 'put', 'system', 'screen_brightness_mode', '1']);
      return { brightness: await readNumber('screen_brightness'), auto: true };
    }
    if (action !== 'set') {
      throw new Error(`unsupported brightness action: ${action}`);
    }
    const level = Number(value);
    if (!Number.isInteger(level) || level < 0 || level > 255) {
      throw new Error('brightness must be an integer from 0 to 255');
    }
    await this.adb(['shell', 'settings', 'put', 'system', 'screen_brightness_mode', '0']);
    await this.adb(['shell', 'settings', 'put', 'system', 'screen_brightness', String(level)]);
    return { brightness: level, auto: false };
  }

  async screen(action: string): Promise<{
    screen?: 'awake' | 'asleep' | 'unknown';
    locked?: boolean;
  }> {
    const status = async (): Promise<{
      screen: 'awake' | 'asleep' | 'unknown';
      locked: boolean;
    }> => {
      const [power, window] = await Promise.all([
        this.adb(['shell', 'dumpsys', 'power']).catch(() => Buffer.from('')),
        this.adb(['shell', 'dumpsys', 'window']).catch(() => Buffer.from('')),
      ]);
      const wakefulness = /mWakefulness=(\w+)/.exec(power.toString('utf8'))?.[1]?.toLowerCase();
      return {
        screen:
          wakefulness === 'awake'
            ? 'awake'
            : wakefulness && wakefulness !== 'unknown'
              ? 'asleep'
              : 'unknown',
        locked: /mDreamingLockscreen=true|mShowingLockscreen=true|isKeyguardShowing=true/.test(
          window.toString('utf8'),
        ),
      };
    };
    if (action === 'status') return status();
    if (action === 'on') {
      await this.adb(['shell', 'input', 'keyevent', '224']);
      return {};
    }
    if (action === 'unlock') {
      await this.adb(['shell', 'input', 'keyevent', '224']);
      await this.adb(['shell', 'wm', 'dismiss-keyguard']);
      return {};
    }
    if (action === 'off') {
      await this.adb(['shell', 'input', 'keyevent', '223']);
      return {};
    }
    if (action === 'lock') {
      await this.adb(['shell', 'input', 'keyevent', '26']);
      return {};
    }
    throw new Error(`unsupported screen action: ${action}`);
  }

  async phone(action: 'dial' | 'call' | 'sms', number: string, text?: string): Promise<void> {
    const value = number.trim().replace(/\s+/g, '');
    if (!value) throw new Error('phone number must not be empty');
    if (action === 'dial' || action === 'call') {
      await this.adb([
        'shell',
        'am',
        'start',
        '-a',
        action === 'dial' ? 'android.intent.action.DIAL' : 'android.intent.action.CALL',
        '-d',
        `tel:${value}`,
      ]);
      return;
    }
    if (action === 'sms') {
      const args = [
        'shell',
        'am',
        'start',
        '-a',
        'android.intent.action.SENDTO',
        '-d',
        `smsto:${value}`,
      ];
      if (text?.trim()) args.push('--es', 'sms_body', text.trim());
      await this.adb(args);
      return;
    }
    throw new Error(`unsupported phone action: ${action}`);
  }

  async location(
    action: 'set' | 'clear',
    latitude?: number,
    longitude?: number,
    accuracy = 5,
  ): Promise<void> {
    const component = 'com.dingbantongshi.appcatalog/.MockLocationService';
    if (action === 'clear') {
      await this.adb(['shell', 'am', 'stopservice', '-n', component]).catch(() => undefined);
      return;
    }
    if (action !== 'set') {
      throw new Error(`unsupported location action: ${action}`);
    }
    const lat = Number(latitude);
    const lon = Number(longitude);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      throw new Error('latitude must be a finite number between -90 and 90');
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
      throw new Error('longitude must be a finite number between -180 and 180');
    }
    const accuracyValue = Number.isFinite(Number(accuracy)) ? Math.max(1, Number(accuracy)) : 5;
    if (!this.locationHelperReady) {
      await this.installAppCatalog(true);
      await this.adb([
        'shell',
        'appops',
        'set',
        'com.dingbantongshi.appcatalog',
        'android:mock_location',
        'allow',
      ]);
      await this.adb([
        'shell',
        'pm',
        'grant',
        'com.dingbantongshi.appcatalog',
        'android.permission.ACCESS_FINE_LOCATION',
      ]).catch(() => undefined);
      await this.adb([
        'shell',
        'pm',
        'grant',
        'com.dingbantongshi.appcatalog',
        'android.permission.POST_NOTIFICATIONS',
      ]).catch(() => undefined);
      this.locationHelperReady = true;
    }
    await this.adb(
      [
        'shell',
        'am',
        'start-foreground-service',
        '-n',
        component,
        '--ef',
        'latitude',
        String(lat),
        '--ef',
        'longitude',
        String(lon),
        '--ef',
        'accuracy',
        String(accuracyValue),
      ],
      30000,
    );
  }

  async unlock(code?: string): Promise<void> {
    await this.adb(['shell', 'input', 'keyevent', '224']);
    await this.adb(['shell', 'wm', 'dismiss-keyguard']);
    const value = code?.trim();
    if (value) {
      await this.adb(['shell', 'input', 'text', value.replace(/\s+/g, '%s')]);
      await this.adb(['shell', 'input', 'keyevent', '66']);
    }
  }

  async contacts(limit = 200): Promise<Array<{ name: string; number: string }>> {
    const output = (
      await this.adb([
        'shell',
        'content',
        'query',
        '--uri',
        'content://contacts/phones',
        '--projection',
        'display_name:number',
      ])
    ).toString('utf8');
    const rows: Array<{ name: string; number: string }> = [];
    for (const line of output.split(/\r?\n/)) {
      const match = /display_name=(.*?), number=(.*)$/.exec(line.trim());
      if (!match) continue;
      rows.push({ name: match[1] ?? '', number: match[2] ?? '' });
      if (rows.length >= Math.max(1, limit)) break;
    }
    return rows;
  }

  async calendar(limit = 200): Promise<Array<{ title: string; start: string; end: string }>> {
    const output = (
      await this.adb([
        'shell',
        'content',
        'query',
        '--uri',
        'content://com.android.calendar/events',
        '--projection',
        'title:dtstart:dtend',
      ])
    ).toString('utf8');
    const rows: Array<{ title: string; start: string; end: string }> = [];
    for (const line of output.split(/\r?\n/)) {
      const match = /title=(.*?), dtstart=(\d+), dtend=(\d+)$/.exec(line.trim());
      if (!match) continue;
      const start = new Date(Number(match[2]));
      const end = new Date(Number(match[3]));
      rows.push({
        title: match[1] ?? '',
        start: Number.isNaN(start.getTime()) ? '' : start.toISOString(),
        end: Number.isNaN(end.getTime()) ? '' : end.toISOString(),
      });
      if (rows.length >= Math.max(1, limit)) break;
    }
    return rows;
  }

  async networkInfo(): Promise<{
    ip?: string;
    gateway?: string;
    ssid?: string;
    operator?: string;
    simState?: string;
  }> {
    const read = (args: string[]): Promise<string> =>
      this.adb(args)
        .then((output) => output.toString('utf8'))
        .catch(() => '');
    const [addresses, route, wifiStatus, operator, simState] = await Promise.all([
      read(['shell', 'ip', '-f', 'inet', 'addr', 'show']),
      read(['shell', 'ip', 'route']),
      read(['shell', 'cmd', 'wifi', 'status']),
      read(['shell', 'getprop', 'gsm.operator.alpha']),
      read(['shell', 'getprop', 'gsm.sim.state']),
    ]);
    const ip = Array.from(
      addresses.matchAll(/inet\s+(\d+\.\d+\.\d+\.\d+)\//g),
      (match) => match[1]!,
    ).find((value) => !value.startsWith('127.'));
    const gateway = /default via (\d+\.\d+\.\d+\.\d+)/.exec(route)?.[1];
    const ssid = /SSID:\s*"?([^"\n,]+)"?/.exec(wifiStatus)?.[1]?.trim();
    return {
      ...(ip ? { ip } : {}),
      ...(gateway ? { gateway } : {}),
      ...(ssid ? { ssid } : {}),
      ...(operator.trim() ? { operator: operator.trim() } : {}),
      ...(simState.trim() ? { simState: simState.trim() } : {}),
    };
  }

  async performance(packageName?: string): Promise<{
    package?: string;
    cpuPercent?: number;
    totalPssKb?: number;
    javaHeapKb?: number;
    totalFrames?: number;
    jankyFrames?: number;
    storageFreeBytes?: number;
    storageTotalBytes?: number;
  }> {
    const pkg = packageName?.trim();
    if (pkg) assertPackageName(pkg);
    const read = (args: string[]): Promise<string> =>
      this.adb(args)
        .then((output) => output.toString('utf8'))
        .catch(() => '');
    const [cpu, mem, gfx, health] = await Promise.all([
      read(['shell', 'dumpsys', 'cpuinfo']),
      read(['shell', 'dumpsys', 'meminfo', ...(pkg ? [pkg] : [])]),
      pkg ? read(['shell', 'dumpsys', 'gfxinfo', pkg]) : Promise.resolve(''),
      this.health().catch(() => null),
    ]);
    const cpuPercent = /([\d.]+)%\s+total/.exec(cpu)?.[1];
    const totalPss = /TOTAL PSS:\s*(\d+)/.exec(mem)?.[1] ?? /TOTAL\s+(\d+)/.exec(mem)?.[1];
    const javaHeap = /Java Heap:\s*(\d+)/.exec(mem)?.[1];
    const totalFrames = /Total frames rendered:\s*(\d+)/.exec(gfx)?.[1];
    const jankyFrames = /Janky frames:\s*(\d+)/.exec(gfx)?.[1];
    const storageFree = health?.storageFreeBytes;
    const storageTotal = health?.storageTotalBytes;
    return {
      ...(pkg ? { package: pkg } : {}),
      ...(cpuPercent ? { cpuPercent: Number(cpuPercent) } : {}),
      ...(totalPss ? { totalPssKb: Number(totalPss) } : {}),
      ...(javaHeap ? { javaHeapKb: Number(javaHeap) } : {}),
      ...(totalFrames ? { totalFrames: Number(totalFrames) } : {}),
      ...(jankyFrames ? { jankyFrames: Number(jankyFrames) } : {}),
      ...(storageFree !== null && storageFree !== undefined
        ? { storageFreeBytes: storageFree }
        : {}),
      ...(storageTotal !== null && storageTotal !== undefined
        ? { storageTotalBytes: storageTotal }
        : {}),
    };
  }

  async sendNotification(title: string, text: string, tag = 'dingbantongshi'): Promise<void> {
    await this.adb([
      'shell',
      'cmd',
      'notification',
      'post',
      '-t',
      title,
      tag || 'dingbantongshi',
      text,
    ]);
  }

  async wireless(
    action: 'pair' | 'connect' | 'disconnect',
    address?: string,
    pairingCode?: string,
  ): Promise<string> {
    if (action === 'pair') {
      if (!address) throw new Error('wireless pairing requires an address');
      return this.pair(address, pairingCode ?? '');
    }
    if (action === 'connect') {
      if (!address) throw new Error('wireless connect requires an address');
      return this.connect(address);
    }
    if (action === 'disconnect') {
      return this.disconnect(address);
    }
    throw new Error(`unsupported wireless action: ${action}`);
  }

  async tapNotification(
    text = '',
    close = false,
    timeoutMs = 5000,
  ): Promise<{ text: string; x: number; y: number }> {
    await this.openNotifications();
    const deadline = Date.now() + Math.max(0, timeoutMs);
    try {
      for (;;) {
        const nodes = await this.dumpUi();
        const visible = nodes.filter((node) => {
          if (!node.bounds || !(node.text.trim() || node.contentDesc.trim())) return false;
          const match = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(node.bounds);
          return match ? Number(match[3]) - Number(match[1]) > 20 : false;
        });
        let candidates = text
          ? visible.filter((node) => node.text.includes(text) || node.contentDesc.includes(text))
          : visible.filter((node) =>
              /systemui|notification|通知/i.test(`${node.package ?? ''}${node.text}`),
            );
        if (candidates.length === 0 && text) {
          const words = text
            .split(/\s+/)
            .map((word) => word.trim())
            .filter((word) => word.length >= 2)
            .sort((left, right) => right.length - left.length);
          for (const word of words) {
            candidates = visible.filter(
              (node) => node.text.includes(word) || node.contentDesc.includes(word),
            );
            if (candidates.length > 0) break;
          }
        }
        const target = candidates[0];
        if (target) {
          const point = centerOf(target);
          await this.tap(point.x, point.y);
          if (close) await this.closeNotifications();
          return { text: target.text || target.contentDesc, ...point };
        }
        if (Date.now() > deadline) {
          throw new Error(`notification not found: ${text || 'any'}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    } catch (error) {
      if (close) await this.closeNotifications().catch(() => undefined);
      throw error;
    }
  }

  emulatorBinary(): string {
    const name = process.platform === 'win32' ? 'emulator.exe' : 'emulator';
    const candidates = [
      join(dirname(this.adbPath), '..', 'emulator', name),
      process.env.ANDROID_HOME ? join(process.env.ANDROID_HOME, 'emulator', name) : '',
      process.env.ANDROID_SDK_ROOT ? join(process.env.ANDROID_SDK_ROOT, 'emulator', name) : '',
    ].filter(Boolean);
    const found = candidates.find((candidate) => existsSync(candidate));
    if (!found) throw new Error('Android emulator binary not found; set ANDROID_HOME');
    return found;
  }

  async listEmulators(): Promise<{
    avds: string[];
    devices: Array<{ serial: string; state: string }>;
  }> {
    const binary = this.emulatorBinary();
    const avds = await new Promise<string[]>((resolve, reject) => {
      execFile(binary, ['-list-avds'], (error, stdout) => {
        if (error) reject(error);
        else
          resolve(
            stdout
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean),
          );
      });
    });
    const output = (await this.run(['devices'])).toString('utf8');
    const devices = output
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.trim().split(/\s+/))
      .filter((parts) => parts.length >= 2)
      .map((parts) => ({ serial: parts[0]!, state: parts[1]! }));
    return { avds, devices };
  }

  async startEmulator(
    avd: string,
    options: { noWindow?: boolean; coldBoot?: boolean } = {},
  ): Promise<{
    avd: string;
    pid?: number;
  }> {
    const binary = this.emulatorBinary();
    const args = ['-avd', avd];
    if (options.noWindow !== false) args.push('-no-window');
    if (options.coldBoot) args.push('-no-snapshot');
    const child = spawn(binary, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
    return { avd, pid: child.pid };
  }

  async stopEmulator(serial?: string): Promise<void> {
    const target = serial?.trim() || this.serial;
    if (!target) throw new Error('stop emulator requires a device serial');
    await this.run(['-s', target, 'emu', 'kill']);
  }

  async webviewDebug(
    port = 9222,
    packageName?: string,
  ): Promise<{ socket: string; port: number; url: string; pid?: string }> {
    let pid: string | undefined;
    if (packageName) {
      const output = (await this.adb(['shell', 'pidof', packageName])).toString('utf8');
      pid = output.trim().split(/\s+/)[0] || undefined;
      if (!pid) throw new Error(`package is not running: ${packageName}`);
    }
    const unix = (await this.adb(['shell', 'cat', '/proc/net/unix'])).toString('utf8');
    const sockets = Array.from(
      unix.matchAll(/@?((?:webview_devtools_remote|chrome_devtools_remote)[^\s]*)/g),
      (match) => match[1]!,
    );
    const socket = pid
      ? (sockets.find((name) => name.endsWith(`_${pid}`)) ??
        sockets.find((name) => !/_\d+$/.test(name)))
      : sockets.at(-1);
    if (!socket) {
      throw new Error(
        'no WebView debugging socket found; enable WebView.setWebContentsDebuggingEnabled in the app',
      );
    }
    await this.adb(['forward', `tcp:${port}`, `localabstract:${socket}`]);
    return { socket, port, url: `http://127.0.0.1:${port}/json`, ...(pid ? { pid } : {}) };
  }

  async logcat(
    options: { packageName?: string; lines?: number; filter?: string; clear?: boolean } = {},
  ): Promise<{ text: string; entries: string[] }> {
    const lines = Math.min(5000, Math.max(1, Math.floor(options.lines ?? 200)));
    if (options.clear) {
      await this.adb(['shell', 'logcat', '-c']);
    }
    const args = ['shell', 'logcat', '-d', '-v', 'time', '-t', String(lines)];
    const packageName = options.packageName?.trim();
    if (packageName) {
      const pid = (await this.adb(['shell', 'pidof', packageName]))
        .toString('utf8')
        .trim()
        .split(/\s+/)[0];
      if (pid) args.push('--pid', pid);
    }
    const raw = (await this.adb(args)).toString('utf8');
    const entries = options.filter?.trim()
      ? raw.split(/\r?\n/).filter((line) => {
          try {
            return new RegExp(options.filter!, 'i').test(line);
          } catch {
            return line.toLowerCase().includes(options.filter!.toLowerCase());
          }
        })
      : raw.split(/\r?\n/).filter(Boolean);
    return { text: entries.join('\n'), entries };
  }

  async webviewEval(
    port = 9222,
    packageName?: string,
    action = 'eval',
    target = '',
    timeoutMs = 15000,
  ): Promise<Record<string, unknown>> {
    const info = await this.webviewDebug(port, packageName);
    const response = await fetch(info.url);
    if (!response.ok) {
      throw new Error(`WebView debug endpoint returned HTTP ${response.status}`);
    }
    const pages = (await response.json()) as Array<{
      webSocketDebuggerUrl?: string;
      url?: string;
      title?: string;
      type?: string;
    }>;
    const page = pages.find((item) => item.webSocketDebuggerUrl && item.type !== 'service_worker');
    if (!page?.webSocketDebuggerUrl) {
      throw new Error('no inspectable WebView page found');
    }
    const selector = JSON.stringify(webviewCssSelector(target));
    let expression: string;
    let value: unknown;
    switch (action) {
      case 'click':
        expression = `(() => { const el = document.querySelector(${selector}); if (!el) return false; el.click(); return true; })()`;
        value = await cdpEvaluate(page.webSocketDebuggerUrl, expression, timeoutMs);
        break;
      case 'text':
        expression = `(() => { const el = document.querySelector(${selector}); return el ? (el.innerText || el.textContent || '') : ''; })()`;
        value = await cdpEvaluate(page.webSocketDebuggerUrl, expression, timeoutMs);
        break;
      case 'url':
        value = await cdpEvaluate(page.webSocketDebuggerUrl, 'location.href', timeoutMs);
        break;
      case 'title':
        value = await cdpEvaluate(page.webSocketDebuggerUrl, 'document.title', timeoutMs);
        break;
      case 'wait': {
        const deadline = Date.now() + Math.max(1000, timeoutMs);
        let found = false;
        while (Date.now() <= deadline) {
          found = Boolean(
            await cdpEvaluate(
              page.webSocketDebuggerUrl,
              `!!document.querySelector(${selector})`,
              Math.min(5000, Math.max(1000, deadline - Date.now())),
            ),
          );
          if (found) break;
          await sleep(300);
        }
        value = found;
        break;
      }
      case 'eval':
        if (!target.trim()) throw new Error('WebView eval requires a JavaScript expression');
        value = await cdpEvaluate(page.webSocketDebuggerUrl, target, timeoutMs);
        break;
      default:
        throw new Error(`unsupported WebView action: ${action}`);
    }
    return {
      socket: info.socket,
      port: info.port,
      ...(info.pid ? { pid: info.pid } : {}),
      action,
      value,
      pageUrl: page.url ?? '',
      pageTitle: page.title ?? '',
    };
  }

  private appCatalogApkPath(): string {
    const configured = process.env.DINGBANTONGSHI_APPCATALOG_APK?.trim();
    if (configured) return configured;
    return join(
      dirname(fileURLToPath(import.meta.url)),
      '..',
      'assets',
      'dingbantongshi-appcatalog.apk',
    );
  }

  private async installAppCatalog(force = false): Promise<void> {
    if (this.appCatalogReady && !force) return;
    if (!force) {
      const packages = await this.adb([
        'shell',
        'pm',
        'list',
        'packages',
        'com.dingbantongshi.appcatalog',
      ]).catch(() => Buffer.from(''));
      if (packages.toString('utf8').includes('com.dingbantongshi.appcatalog')) {
        this.appCatalogReady = true;
        return;
      }
    }
    const apk = this.appCatalogApkPath();
    if (!existsSync(apk)) {
      throw new Error(`app catalog helper not found: ${apk}`);
    }
    try {
      await this.adb(['install', '-r', apk], 120000);
    } catch (error) {
      throw new Error(
        'failed to install the DingBanTongShi app catalog helper; enable USB installation on the device',
        { cause: error },
      );
    }
    this.appCatalogReady = true;
  }

  private async runClipboardHelper(
    operation: 'read' | 'write',
    text?: string,
  ): Promise<{ ok: boolean; text?: string; focus?: boolean; error?: string }> {
    await this.installAppCatalog();
    const file = '/sdcard/Android/data/com.dingbantongshi.appcatalog/files/clipboard.json';
    const args = [
      'shell',
      'am',
      'start',
      '-W',
      '-n',
      'com.dingbantongshi.appcatalog/.ClipboardActivity',
      '--es',
      'op',
      operation,
    ];
    if (operation === 'write') {
      args.push('--es', 'text', Buffer.from(text ?? '', 'utf8').toString('base64'));
    }
    const start = async () => {
      await this.adb(['shell', 'rm', '-f', file]);
      await this.adb(args, 30000);
      for (let index = 0; index < 40; index += 1) {
        const raw = await this.adb(['exec-out', 'cat', file]).catch(() => null);
        if (raw) {
          try {
            return JSON.parse(raw.toString('utf8')) as {
              ok: boolean;
              text?: string;
              focus?: boolean;
              error?: string;
            };
          } catch {
            // The helper may still be writing.
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`mobile clipboard ${operation} timed out`);
    };
    try {
      return await start();
    } catch (error) {
      const message = String(error);
      if (message.includes('does not exist') || message.includes('Unable to find')) {
        await this.installAppCatalog(true);
        return start();
      }
      throw error;
    }
  }

  async readClipboard(): Promise<string> {
    const result = await this.runClipboardHelper('read');
    if (!result.ok) throw new Error(clipboardError(result, 'read'));
    if (typeof result.text !== 'string') {
      throw new Error('the Android clipboard returned no text');
    }
    return result.text;
  }

  async writeClipboard(text: string): Promise<void> {
    const result = await this.runClipboardHelper('write', text);
    if (!result.ok) throw new Error(clipboardError(result, 'write'));
  }

  private async locate(
    selector: string,
  ): Promise<{ point: { x: number; y: number }; node: MobileNode }> {
    const nodes = await this.dumpUi();
    const strategies = selector
      .split(' || ')
      .map((part) => part.trim())
      .filter(Boolean);
    const attempts: string[] = [];
    for (const strategy of rankMobileStrategies(selector, strategies)) {
      const node = nodes.find((candidate) => matchesSelector(candidate, strategy));
      if (!node) {
        recordMobileStrategy(selector, strategy, false);
        attempts.push(`${strategy} (no match)`);
        continue;
      }
      recordMobileStrategy(selector, strategy, true);
      return { point: centerOf(node), node };
    }
    throw new Error(
      `mobile element not found: ${selector}${attempts.length ? `; strategies: ${attempts.join('; ')}` : ''}`,
    );
  }

  async pointOf(selector: string): Promise<{ x: number; y: number }> {
    return (await this.locate(selector)).point;
  }

  async tapOn(selector: string): Promise<{ x: number; y: number }> {
    const { point } = await this.locate(selector);
    await this.tap(point.x, point.y);
    return point;
  }

  async doubleTapOn(selector: string): Promise<{ x: number; y: number }> {
    const { point } = await this.locate(selector);
    await this.doubleTap(point.x, point.y);
    return point;
  }

  async longPressOn(selector: string, durationMs = 800): Promise<{ x: number; y: number }> {
    const { point } = await this.locate(selector);
    await this.longPress(point.x, point.y, durationMs);
    return point;
  }

  /**
   * Scroll until the selector appears. `up` swipes from bottom to top
   * (reveals content below), `down` swipes from top to bottom.
   */
  async scrollTo(
    selector: string,
    direction: 'up' | 'down' = 'up',
    maxSwipes = 5,
  ): Promise<{ x: number; y: number }> {
    const attempt = async () => {
      try {
        return await this.locate(selector);
      } catch {
        return null;
      }
    };
    const first = await attempt();
    if (first) return first.point;
    const { width, height } = await this.screenSize();
    const x = Math.round(width / 2);
    const startY = direction === 'up' ? Math.round(height * 0.75) : Math.round(height * 0.25);
    const endY = direction === 'up' ? Math.round(height * 0.25) : Math.round(height * 0.75);
    for (let index = 0; index < Math.max(1, maxSwipes); index += 1) {
      await this.swipe(x, startY, x, endY, 400);
      await new Promise((resolve) => setTimeout(resolve, 400));
      const found = await attempt();
      if (found) return found.point;
    }
    throw new Error(`mobile element not found after scrolling: ${selector}`);
  }

  /** Records the screen for `seconds` and pulls the MP4 to `path`. */
  async screenRecord(seconds: number, path: string): Promise<void> {
    const duration = Math.max(1, Math.min(180, Math.round(seconds)));
    const remote = `/sdcard/dingbantongshi-record-${Date.now()}.mp4`;
    try {
      await this.adb(
        ['shell', 'screenrecord', '--time-limit', String(duration), remote],
        (duration + 30) * 1000,
      );
      await this.pullFile(remote, path);
    } finally {
      await this.adb(['shell', 'rm', '-f', remote]).catch(() => undefined);
    }
  }

  async assert(
    selector: string,
    kind: MobileAssertKind = 'exists',
    expected?: string,
    timeoutMs = 10000,
  ): Promise<void> {
    const deadline = Date.now() + Math.max(0, timeoutMs);
    for (;;) {
      const nodes = await this.dumpUi();
      const matched = nodes.filter((node) => matchesSelector(node, selector));
      const ok = (() => {
        switch (kind) {
          case 'exists':
            return matched.length > 0;
          case 'absent':
            return matched.length === 0;
          case 'text':
            return nodes.some(
              (node) => node.text.includes(selector) || node.contentDesc.includes(selector),
            );
          case 'count':
            return matched.length === Number(expected ?? '1');
          case 'enabled':
            return matched.some((node) => node.enabled !== false);
          case 'visible':
            return matched.some((node) => node.visible !== false);
          case 'checked':
            return matched.some((node) => node.checked === true);
          default:
            throw new Error(`unsupported mobile assertion: ${String(kind)}`);
        }
      })();
      if (ok) return;
      if (Date.now() > deadline) {
        throw new Error(`mobile assertion failed: ${kind} ${selector}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }

  async permissions(packageName: string): Promise<MobilePermission[]> {
    assertPackageName(packageName);
    const output = (await this.adb(['shell', 'dumpsys', 'package', packageName])).toString('utf8');
    const permissions = new Map<string, boolean>();
    for (const line of output.split(/\r?\n/)) {
      const match = /^\s*([A-Za-z0-9_.]+):\s+granted=(true|false)/.exec(line);
      if (match?.[1]) permissions.set(match[1], match[2] === 'true');
    }
    return Array.from(permissions, ([name, granted]) => ({ name, granted }));
  }

  async setPermission(
    action: 'grant' | 'revoke',
    packageName: string,
    permission: string,
  ): Promise<void> {
    assertPackageName(packageName);
    if (!/^[A-Za-z0-9_.]+$/.test(permission)) {
      throw new Error(`invalid Android permission: ${permission}`);
    }
    await this.adb(['shell', 'pm', action, packageName, permission]);
  }

  async openSettings(page: MobileSettingsPage = 'settings', packageName?: string): Promise<void> {
    const actions: Record<MobileSettingsPage, string> = {
      settings: 'android.settings.SETTINGS',
      wifi: 'android.settings.WIFI_SETTINGS',
      bluetooth: 'android.settings.BLUETOOTH_SETTINGS',
      display: 'android.settings.DISPLAY_SETTINGS',
      sound: 'android.settings.SOUND_SETTINGS',
      battery: 'android.settings.BATTERY_SAVER_SETTINGS',
      apps: 'android.settings.APPLICATION_SETTINGS',
      app: 'android.settings.APPLICATION_DETAILS_SETTINGS',
      location: 'android.settings.LOCATION_SOURCE_SETTINGS',
      developer: 'android.settings.APPLICATION_DEVELOPMENT_SETTINGS',
      notification: 'android.settings.NOTIFICATION_SETTINGS',
    };
    const action = actions[page];
    if (!action) throw new Error(`unsupported Android settings page: ${String(page)}`);
    const args = ['shell', 'am', 'start', '-a', action];
    if (page === 'app') {
      if (!packageName) throw new Error('app settings require a package name');
      assertPackageName(packageName);
      args.push('-d', `package:${packageName}`);
    }
    await this.adb(args);
  }

  async waitForText(text: string, timeoutMs = 10000): Promise<void> {
    const deadline = Date.now() + Math.max(0, timeoutMs);
    for (;;) {
      const nodes = await this.dumpUi();
      if (nodes.some((node) => node.text.includes(text) || node.contentDesc.includes(text))) {
        return;
      }
      if (Date.now() > deadline) {
        throw new Error(`mobile text did not appear: ${text}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
}
