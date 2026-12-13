import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeAll, describe, expect, it } from 'vitest';

import { MobileWorker, type MobileCapabilities, type MobileNode } from '../../src/mobile';

const enabled = process.env.DINGBANTONGSHI_ANDROID === '1';

function attachedDevices(): string[] {
  try {
    const adb = process.env.DINGBANTONGSHI_ADB_PATH?.trim() || 'adb';
    const output = execFileSync(adb, ['devices'], { encoding: 'utf8', timeout: 15000 });
    return output
      .split(/\r?\n/)
      .slice(1)
      .flatMap((line) => {
        const [serial, state] = line.trim().split(/\s+/);
        return serial && state === 'device' ? [serial] : [];
      });
  } catch {
    return [];
  }
}

const requestedDevices = (process.env.DINGBANTONGSHI_MOBILE_DEVICES ?? '')
  .split(',')
  .map((serial) => serial.trim())
  .filter(Boolean);
const matrixDevices = requestedDevices.length > 0 ? requestedDevices : attachedDevices();
const deviceTable = matrixDevices.length > 0 ? matrixDevices : [''];

const APK_PATH = fileURLToPath(
  new URL('../../assets/dingbantongshi-appcatalog.apk', import.meta.url),
);
const HELPER_PACKAGE = 'com.dingbantongshi.appcatalog';
const SETTINGS_PACKAGE = 'com.android.settings';
const SETTINGS_SEARCH_PACKAGE = 'com.google.android.settings.intelligence';

async function waitFor<T>(
  check: () => Promise<T | undefined | false>,
  timeoutMs = 10000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('condition was not met in time');
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

describe.skipIf(!enabled).each(deviceTable)('mobile node matrix on device %s', (deviceSerial) => {
  let worker: MobileWorker;
  let chinese = false;
  let capabilities: MobileCapabilities;

  const packages = async (): Promise<string[]> =>
    (await worker.shell('pm list packages'))
      .split(/\r?\n/)
      .map((line) => line.replace(/^package:/, '').trim())
      .filter(Boolean);

  const hasPackage = async (name: string): Promise<boolean> => (await packages()).includes(name);

  const waitForUi = async (
    predicate: (nodes: MobileNode[]) => boolean,
    timeoutMs = 15000,
  ): Promise<MobileNode[]> =>
    waitFor(async () => {
      const nodes = await worker.dumpUi();
      return predicate(nodes) ? nodes : undefined;
    }, timeoutMs);

  const waitForAnyText = async (texts: string[], timeoutMs = 8000): Promise<MobileNode[]> =>
    waitForUi(
      (nodes) =>
        texts.some((text) =>
          nodes.some((node) => node.text.includes(text) || node.contentDesc.includes(text)),
        ),
      timeoutMs,
    );

  const focusLine = async (): Promise<string> =>
    (await worker.shell('dumpsys window | grep -m1 mCurrentFocus')).trim();

  const unlock = async (): Promise<void> => {
    await worker.shell('input keyevent 224').catch(() => undefined);
    await worker.shell('wm dismiss-keyguard').catch(() => undefined);
  };

  const isSettingsRoot = (nodes: MobileNode[]): boolean =>
    nodes.some(
      (node) =>
        node.resourceId === 'com.android.settings:id/search_result_ll' ||
        node.resourceId === 'com.android.settings:id/search_bar_title' ||
        node.text === 'Search Settings' ||
        node.text === '搜索系统设置项' ||
        node.contentDesc === '搜索',
    );

  /** Open the Settings root even when a search session from a previous run is on top. */
  const openSettingsRoot = async (): Promise<MobileNode[]> => {
    await worker.stop(SETTINGS_PACKAGE).catch(() => undefined);
    await worker.shell(`am force-stop ${SETTINGS_SEARCH_PACKAGE}`).catch(() => undefined);
    await worker.launch(SETTINGS_PACKAGE);
    return waitForUi(isSettingsRoot, 20000);
  };

  const launcherIcon = async (): Promise<{ node: MobileNode; label: string } | undefined> => {
    const nodes = await waitForUi(
      (current) =>
        current.some((node) => node.className.includes('Layout') && node.contentDesc && !node.text),
      10000,
    );
    const titles = new Set(
      nodes
        .filter((node) => node.resourceId === 'com.miui.home:id/icon_title')
        .map((node) => node.text),
    );
    const baseLabel = (value: string): string => value.replace(/\s+\d+\s*个未读.*$/, '').trim();
    const isSquare = (node: MobileNode): boolean => {
      const match = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(node.bounds);
      if (!match) return false;
      const width = Number(match[3]) - Number(match[1]);
      const height = Number(match[4]) - Number(match[2]);
      if (width <= 0 || height <= 0) return false;
      const ratio = width / height;
      return ratio > 0.6 && ratio < 1.6;
    };
    const icons = nodes.filter(
      (node) =>
        node.className.includes('Layout') &&
        node.contentDesc &&
        !node.text &&
        node.contentDesc !== '系统应用' &&
        !/文件夹|folder|search|搜索/i.test(node.contentDesc) &&
        isSquare(node) &&
        (titles.size === 0 || titles.has(baseLabel(node.contentDesc))),
    );
    const node =
      icons.find((icon) => ['设置', 'Settings'].includes(baseLabel(icon.contentDesc))) ??
      icons.find((icon) => !/\d/.test(icon.contentDesc)) ??
      icons[0];
    return node ? { node, label: baseLabel(node.contentDesc) } : undefined;
  };

  beforeAll(async () => {
    const probe = new MobileWorker();
    const devices = await probe.deviceInfo().catch(() => []);
    const serial =
      deviceSerial ||
      process.env.DINGBANTONGSHI_MOBILE_DEVICE?.trim() ||
      devices.find((device) => device.state === 'device' && !device.serial.startsWith('emulator-'))
        ?.serial ||
      devices.find((device) => device.state === 'device')?.serial ||
      '';
    worker = new MobileWorker(undefined, undefined, serial ? { serial } : {});
    await worker.waitForDevice(20000);
    await unlock();
    await worker.shell('svc power stayon true').catch(() => undefined);
    await worker.shell('settings put system screen_off_timeout 2147483647').catch(() => undefined);
    chinese = /^zh/i.test((await worker.shell('getprop persist.sys.locale')).trim());
    capabilities = await worker.capabilities();
    await worker.key('home');
  }, 60000);

  it('installs, clears and uninstalls an app', async (ctx) => {
    try {
      await worker.install(APK_PATH, true);
    } catch (error) {
      const detail = [
        String(error),
        (error as { stderr?: string }).stderr ?? '',
        (error as { cause?: unknown }).cause ? String((error as { cause?: unknown }).cause) : '',
      ].join('\n');
      if (
        /INSTALL_FAILED_USER_RESTRICTED|INSTALL_FAILED_VERIFICATION_FAILURE|INSTALL_FAILED_INVALID_APK/.test(
          detail,
        )
      ) {
        ctx.skip();
        return;
      }
      throw error;
    }
    expect(await hasPackage(HELPER_PACKAGE)).toBe(true);

    await worker.clearApp(HELPER_PACKAGE);
    await worker.uninstall(HELPER_PACKAGE);
    expect(await hasPackage(HELPER_PACKAGE)).toBe(false);

    await worker.install(APK_PATH, true);
    expect(await hasPackage(HELPER_PACKAGE)).toBe(true);
  }, 120000);

  it('launches, reports and stops an app', async () => {
    await openSettingsRoot();
    expect((await worker.currentApp()).package).toBe(SETTINGS_PACKAGE);

    await worker.stop(SETTINGS_PACKAGE);
    const current = await waitFor(async () => {
      const app = await worker.currentApp();
      return app.package === SETTINGS_PACKAGE ? undefined : app;
    });
    expect(current.package).not.toBe(SETTINGS_PACKAGE);
    await worker.key('home');
  }, 60000);

  it('searches settings with tap, input, key and waitText', async () => {
    await unlock();
    await openSettingsRoot();

    await worker.tapOn(
      'text=搜索系统设置项 || text=Search Settings || id=com.android.settings:id/search_result_ll || id=com.android.settings:id/search_bar_title',
    );
    await waitForUi((nodes) => nodes.some((node) => node.className === 'android.widget.EditText'));

    const query = chinese ? '蓝牙' : 'bluetooth';
    await worker.input(query);
    await waitForUi(
      (nodes) =>
        nodes.some((node) =>
          `${node.text}${node.contentDesc}`.toLowerCase().includes(query.toLowerCase()),
        ),
      10000,
    );

    await worker.key('enter');
    await waitForUi(
      (nodes) =>
        nodes.some(
          (node) =>
            node.className === 'android.widget.TextView' &&
            node.text.toLowerCase().includes(query.toLowerCase()),
        ),
      10000,
    );

    await worker.key('back');
    await worker.stop(SETTINGS_PACKAGE);
    await worker.key('home');
  }, 90000);

  it('taps, long-presses and double-taps launcher icons', async (ctx) => {
    await unlock();
    await worker.key('home');
    const launcherPackage = (await worker.currentApp()).package;
    const waitForApp = async (): Promise<void> => {
      await waitFor(async () => {
        const app = await worker.currentApp();
        return app.package === launcherPackage ? undefined : app;
      });
    };
    const first = await launcherIcon();
    if (!first) {
      ctx.skip();
      return;
    }

    await worker.longPressOn(`desc=${first!.node.contentDesc}`, 2500);
    await waitForAnyText(['应用信息', 'App info', '移除', 'Remove', '卸载', 'Uninstall']);
    await worker.key('back');
    await new Promise((resolve) => setTimeout(resolve, 500));

    const second = await launcherIcon();
    if (!second) {
      ctx.skip();
      return;
    }
    await worker.tapOn(`desc=${second!.node.contentDesc}`);
    await waitForApp();
    await worker.key('home');

    const third = await launcherIcon();
    if (!third) {
      ctx.skip();
      return;
    }
    await worker.doubleTapOn(`desc=${third!.node.contentDesc}`);
    await waitForApp();
    await worker.key('home');

    const fourth = await launcherIcon();
    if (!fourth) {
      ctx.skip();
      return;
    }
    const pressPoint = await worker.pointOf(`desc=${fourth!.node.contentDesc}`);
    await worker.longPress(pressPoint.x, pressPoint.y, 2500);
    await waitForAnyText(['应用信息', 'App info', '移除', 'Remove', '卸载', 'Uninstall']);
    await worker.key('back');
    await new Promise((resolve) => setTimeout(resolve, 500));

    await worker.tap(pressPoint.x, pressPoint.y);
    await waitForApp();
    await worker.key('home');

    const fifth = await launcherIcon();
    if (!fifth) {
      ctx.skip();
      return;
    }
    const doublePoint = await worker.pointOf(`desc=${fifth!.node.contentDesc}`);
    await worker.doubleTap(doublePoint.x, doublePoint.y);
    await waitForApp();
    await worker.key('home');
  }, 180000);

  it('swipes, drags and scrolls to an off-screen setting', async () => {
    await unlock();
    await openSettingsRoot();
    const visible = new Set(
      (await worker.dumpUi())
        .map((node) => node.text)
        .filter((text): text is string => Boolean(text)),
    );
    await worker.swipe(540, 1900, 540, 600, 400);
    await waitForUi((nodes) => nodes.some((node) => node.text && !visible.has(node.text)), 8000);

    const target = await worker.scrollTo(
      'text=问题反馈 || text=更多设置 || text=About phone || text=About emulated device',
      'up',
      10,
    );
    expect(target.y).toBeGreaterThan(0);

    await worker.drag(400, 250, 800, 250, 500);
    expect([
      SETTINGS_PACKAGE,
      SETTINGS_SEARCH_PACKAGE,
      'com.google.android.settings.intelligence',
    ]).toContain((await worker.currentApp()).package);
    await worker.stop(SETTINGS_PACKAGE);
    await worker.key('home');
  }, 120000);

  it('captures screenshots and records the screen', async () => {
    const stamp = Date.now();
    const screenshot = join(tmpdir(), `mobile-matrix-${stamp}.png`);
    const recording = join(tmpdir(), `mobile-matrix-${stamp}.mp4`);

    await worker.screenshot(screenshot);
    expect(statSync(screenshot).size).toBeGreaterThan(1000);

    await worker.screenRecord(2, recording);
    expect(statSync(recording).size).toBeGreaterThan(1000);
  }, 90000);

  it('pushes and pulls files', async () => {
    const stamp = Date.now();
    const source = join(tmpdir(), `mobile-matrix-${stamp}.txt`);
    const pulled = join(tmpdir(), `mobile-matrix-${stamp}-pulled.txt`);
    const remote = '/sdcard/Download/dingbantongshi-matrix.txt';
    writeFileSync(source, 'mobile matrix', 'utf8');

    await worker.pushFile(source, remote);
    await worker.pullFile(remote, pulled);
    expect(readFileSync(pulled, 'utf8')).toBe('mobile matrix');

    await worker.shell(`rm -f ${remote}`);
  }, 90000);

  it('reads and writes the clipboard', async (ctx) => {
    await worker.closeNotifications().catch(() => undefined);
    await worker.key('home');
    await unlock();
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      await worker.writeClipboard('矩阵剪贴板');
    } catch (error) {
      if (/failed to install|INSTALL_FAILED_USER_RESTRICTED/i.test(String(error))) {
        ctx.skip();
        return;
      }
      throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(await worker.readClipboard()).toBe('矩阵剪贴板');
  }, 60000);

  it('opens a URL, reads the current app and runs a shell command', async () => {
    await unlock();
    await worker.key('home');
    const launcherPackage = (await worker.currentApp()).package;

    await worker.openUrl('https://example.com');
    await waitFor(async () => {
      const app = await worker.currentApp();
      return app.package === launcherPackage ? undefined : app;
    }, 15000);

    const output = await worker.shell('echo mobile-matrix');
    expect(output).toContain('mobile-matrix');
    await worker.key('home');
  }, 90000);

  it('opens and closes notifications', async () => {
    await unlock();
    await worker.openNotifications();
    await waitFor(async () =>
      (await focusLine()).includes('NotificationShade') ? true : undefined,
    );
    expect(Array.isArray(await worker.notifications())).toBe(true);
    await worker.closeNotifications();
    await waitFor(async () =>
      (await focusLine()).includes('NotificationShade') ? undefined : true,
    );
  }, 60000);

  it('reports device capabilities and gating hints', async () => {
    expect(capabilities.serial).toBeTruthy();
    expect(capabilities.model).toBeTruthy();
    expect(capabilities.androidVersion).toBeTruthy();
    if (capabilities.screenLocked) {
      expect(capabilities.hints.join(' ')).toContain('locked');
    }

    if (!capabilities.touchInjection) {
      expect(capabilities.hints.join(' ')).toContain('/dev/input');
      await expect(worker.pinch(540, 1200, 2, 300)).rejects.toThrow(
        /write access|permission denied/i,
      );
    }
    if (!capabilities.adbKeyboard) {
      expect(capabilities.hints.join(' ')).toContain('ADBKeyboard');
    }
  }, 60000);

  it('pinches the screen', async (ctx) => {
    if (!capabilities.touchInjection) {
      ctx.skip();
      return;
    }
    await unlock();
    await worker.key('home');
    const launcherPackage = (await worker.currentApp()).package;
    await worker.openUrl('https://example.com');
    await waitFor(async () => {
      const app = await worker.currentApp();
      return app.package === launcherPackage ? undefined : app;
    }, 15000);

    const geometry = await worker.touchGeometry();
    const { width, height } = await worker.screenSize();
    expect(geometry.device).toBeTruthy();

    try {
      await worker.pinch(width / 2, height / 2, 2, 400);
      await worker.pinch(width / 2, height / 2, 0.5, 400);
    } catch (error) {
      if (/permission denied|write access to \/dev\/input/i.test(String(error))) {
        ctx.skip();
        return;
      }
      throw error;
    }
    expect((await worker.currentApp()).package).not.toBe(launcherPackage);
    await worker.key('home');
  }, 90000);
});
