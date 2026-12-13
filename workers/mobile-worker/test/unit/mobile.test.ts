import { describe, expect, it } from 'vitest';

import {
  MobileWorker,
  buildPinchSequence,
  parseCurrentApp,
  parseNotifications,
  parseTouchGeometry,
  parseUiNodes,
} from '../../src/mobile';

const UI_XML = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node text="登录" resource-id="com.example.app:id/login" content-desc="" class="android.widget.Button" bounds="[10,20][110,80]" />
  <node text="abc" resource-id="com.example.app:id/search" content-desc="搜索" class="android.widget.EditText" bounds="[0,100][200,160]" package="com.example.app" focused="true" />
</hierarchy>`;

function workerWith(handler: (args: string[]) => Promise<Buffer>): {
  worker: MobileWorker;
  calls: string[][];
} {
  const calls: string[][] = [];
  const worker = new MobileWorker('adb', async (args) => {
    calls.push(args);
    return handler(args);
  });
  return { worker, calls };
}

describe('mobile worker', () => {
  it('parses UI nodes and finds elements by selector', async () => {
    const nodes = parseUiNodes(UI_XML);
    expect(nodes).toHaveLength(2);
    expect(nodes[0]?.resourceId).toBe('com.example.app:id/login');
    expect(nodes[1]?.contentDesc).toBe('搜索');
    expect(nodes[1]?.package).toBe('com.example.app');
    expect(nodes[1]?.focused).toBe(true);

    const { worker, calls } = workerWith(async (args) => {
      if (args[0] === 'exec-out') return Buffer.from(UI_XML);
      return Buffer.from('');
    });
    const point = await worker.tapOn('id=com.example.app:id/login');
    expect(point).toEqual({ x: 60, y: 50 });
    expect(calls).toContainEqual(['shell', 'input', 'tap', '60', '50']);
  });

  it('falls back through selector strategies', async () => {
    const { worker, calls } = workerWith(async (args) => {
      if (args[0] === 'exec-out') return Buffer.from(UI_XML);
      return Buffer.from('');
    });
    await worker.tapOn('text=不存在 || id=com.example.app:id/login');
    expect(calls).toContainEqual(['shell', 'input', 'tap', '60', '50']);
  });

  it('waits for text to appear', async () => {
    let dumps = 0;
    const { worker } = workerWith(async (args) => {
      if (args[0] === 'exec-out') {
        dumps += 1;
        return Buffer.from(dumps > 1 ? UI_XML : '<hierarchy />');
      }
      return Buffer.from('');
    });
    await worker.waitForText('登录', 3000);
    expect(dumps).toBeGreaterThan(1);
  });

  it('asserts controls and UI state', async () => {
    const { worker } = workerWith(async (args) => {
      if (args[0] === 'exec-out') return Buffer.from(UI_XML);
      return Buffer.from('');
    });

    await worker.assert('id=com.example.app:id/login', 'exists');
    await worker.assert('text=不存在', 'absent');
    await worker.assert('登录', 'text');
    await worker.assert('text=abc', 'count', '1');
    await worker.assert('id=com.example.app:id/login', 'enabled');
    await worker.assert('id=com.example.app:id/login', 'visible');
    await expect(worker.assert('text=abc', 'checked', undefined, 0)).rejects.toThrow(
      'mobile assertion failed',
    );
  });

  it('lists, grants and revokes Android permissions', async () => {
    const { worker, calls } = workerWith(async (args) => {
      if (args.includes('dumpsys')) {
        return Buffer.from(
          [
            'runtime permissions:',
            '  android.permission.CAMERA: granted=true, flags=[ USER_SET ]',
            '  android.permission.POST_NOTIFICATIONS: granted=false',
          ].join('\n'),
        );
      }
      return Buffer.from('');
    });

    await expect(worker.permissions('com.example.app')).resolves.toEqual([
      { name: 'android.permission.CAMERA', granted: true },
      { name: 'android.permission.POST_NOTIFICATIONS', granted: false },
    ]);
    await worker.setPermission('grant', 'com.example.app', 'android.permission.CAMERA');
    await worker.setPermission('revoke', 'com.example.app', 'android.permission.CAMERA');
    expect(calls).toContainEqual([
      'shell',
      'pm',
      'grant',
      'com.example.app',
      'android.permission.CAMERA',
    ]);
    expect(calls).toContainEqual([
      'shell',
      'pm',
      'revoke',
      'com.example.app',
      'android.permission.CAMERA',
    ]);
  });

  it('opens Android system settings pages', async () => {
    const { worker, calls } = workerWith(async () => Buffer.from(''));

    await worker.openSettings('wifi');
    await worker.openSettings('app', 'com.example.app');

    expect(calls).toContainEqual(['shell', 'am', 'start', '-a', 'android.settings.WIFI_SETTINGS']);
    expect(calls).toContainEqual([
      'shell',
      'am',
      'start',
      '-a',
      'android.settings.APPLICATION_DETAILS_SETTINGS',
      '-d',
      'package:com.example.app',
    ]);
    await expect(worker.openSettings('app')).rejects.toThrow('require a package name');
  });

  it('taps notifications by text and collapses the shade', async () => {
    const { worker, calls } = workerWith(async (args) => {
      if (args[0] === 'exec-out') return Buffer.from(UI_XML);
      return Buffer.from('');
    });

    const hit = await worker.tapNotification('登录', true, 2000);

    expect(hit).toEqual({ text: '登录', x: 60, y: 50 });
    expect(calls).toContainEqual(['shell', 'cmd', 'statusbar', 'expand-notifications']);
    expect(calls).toContainEqual(['shell', 'input', 'tap', '60', '50']);
    expect(calls).toContainEqual(['shell', 'cmd', 'statusbar', 'collapse']);
  });

  it('forwards the WebView debugging socket', async () => {
    const { worker, calls } = workerWith(async (args) => {
      if (args.includes('pidof')) return Buffer.from('1234\n');
      if (args.includes('/proc/net/unix')) {
        return Buffer.from(
          [
            '0000000000000000: 00000002 00000000 00010000 0001 01 12345 @webview_devtools_remote_1234',
            '0000000000000000: 00000002 00000000 00010000 0001 01 12346 @webview_devtools_remote_9999',
          ].join('\n'),
        );
      }
      return Buffer.from('');
    });

    await expect(worker.webviewDebug(9333, 'com.example.app')).resolves.toEqual({
      socket: 'webview_devtools_remote_1234',
      port: 9333,
      url: 'http://127.0.0.1:9333/json',
      pid: '1234',
    });
    expect(calls).toContainEqual([
      'forward',
      'tcp:9333',
      'localabstract:webview_devtools_remote_1234',
    ]);
  });

  it('reads app info and launches activities', async () => {
    const { worker, calls } = workerWith(async (args) => {
      if (args.includes('dumpsys') && args.includes('package')) {
        return Buffer.from(
          [
            'Packages:',
            '  Package [com.example.app] (abc):',
            '    versionCode=123 minSdk=26 targetSdk=34',
            '    versionName=1.2.3',
            '    firstInstallTime=2026-12-01 10:00:00',
            '    lastUpdateTime=2026-12-10 11:00:00',
            '    dataDir=/data/user/0/com.example.app',
          ].join('\n'),
        );
      }
      return Buffer.from('');
    });

    await expect(worker.appInfo('com.example.app')).resolves.toEqual({
      package: 'com.example.app',
      versionName: '1.2.3',
      versionCode: 123,
      firstInstallTime: '2026-12-01 10:00:00',
      lastUpdateTime: '2026-12-10 11:00:00',
      dataDir: '/data/user/0/com.example.app',
      targetSdk: 34,
    });

    await worker.startActivity({
      action: 'android.intent.action.VIEW',
      component: 'com.example.app/.MainActivity',
      data: 'https://example.com',
      extras: { order: 'A-1' },
    });
    expect(calls).toContainEqual([
      'shell',
      'am',
      'start',
      '-W',
      '-a',
      'android.intent.action.VIEW',
      '-n',
      'com.example.app/.MainActivity',
      '-d',
      'https://example.com',
      '--es',
      'order',
      'A-1',
    ]);
  });

  it('locks screen rotation and reads device state', async () => {
    const { worker, calls } = workerWith(async (args) => {
      if (args.includes('battery')) {
        return Buffer.from('level: 88\nstatus: 2\n');
      }
      if (args.includes('df')) {
        return Buffer.from(
          'Filesystem 1K-blocks Used Available Use% Mounted on\n/dev 1000000 1 500000 1% /data\n',
        );
      }
      if (args.includes('airplane_mode_on')) return Buffer.from('0\n');
      if (args.includes('devices')) {
        return Buffer.from('List of devices attached\nSERIAL-1\tdevice\n');
      }
      if (args.includes('power')) return Buffer.from('mWakefulness=Awake\n');
      if (args.includes('user_rotation')) return Buffer.from('1\n');
      if (args.includes('accelerometer_rotation')) return Buffer.from('0\n');
      if (args.includes('window')) {
        return Buffer.from('mDreamingLockscreen=false\nmShowingLockscreen=false\n');
      }
      if (args.includes('wm') && args.includes('size'))
        return Buffer.from('Physical size: 1080x2400\n');
      return Buffer.from('');
    });

    await worker.rotate(1);
    expect(calls).toContainEqual([
      'shell',
      'settings',
      'put',
      'system',
      'accelerometer_rotation',
      '0',
    ]);
    expect(calls).toContainEqual(['shell', 'settings', 'put', 'system', 'user_rotation', '1']);

    await expect(worker.deviceState()).resolves.toEqual({
      batteryLevel: 88,
      charging: true,
      airplaneMode: false,
      screen: 'awake',
      rotation: 1,
      autoRotate: false,
      locked: false,
      width: 1080,
      height: 2400,
    });
  });

  it('controls network, brightness and screen state', async () => {
    const { worker, calls } = workerWith(async (args) => {
      if (args.includes('wifi_on')) return Buffer.from('1\n');
      if (args.includes('mobile_data')) return Buffer.from('0\n');
      if (args.includes('airplane_mode_on')) return Buffer.from('0\n');
      if (args.includes('screen_brightness_mode')) return Buffer.from('1\n');
      if (args.includes('screen_brightness')) return Buffer.from('128\n');
      if (args.includes('power')) return Buffer.from('mWakefulness=Awake\n');
      if (args.includes('window')) return Buffer.from('mDreamingLockscreen=false\n');
      return Buffer.from('');
    });

    await expect(worker.network('status')).resolves.toEqual({
      wifi: true,
      mobileData: false,
      airplaneMode: false,
    });
    await worker.network('wifiOn');
    await worker.network('dataOff');
    await worker.network('airplaneOn');
    expect(calls).toContainEqual(['shell', 'svc', 'wifi', 'enable']);
    expect(calls).toContainEqual(['shell', 'svc', 'data', 'disable']);
    expect(calls).toContainEqual(['shell', 'cmd', 'connectivity', 'airplane-mode', 'enable']);

    await expect(worker.brightness('get')).resolves.toEqual({ brightness: 128, auto: true });
    await expect(worker.brightness('set', 90)).resolves.toEqual({ brightness: 90, auto: false });
    expect(calls).toContainEqual([
      'shell',
      'settings',
      'put',
      'system',
      'screen_brightness_mode',
      '0',
    ]);
    expect(calls).toContainEqual(['shell', 'settings', 'put', 'system', 'screen_brightness', '90']);

    await expect(worker.screen('status')).resolves.toEqual({ screen: 'awake', locked: false });
    await worker.screen('on');
    await worker.screen('off');
    await worker.screen('unlock');
    await worker.screen('lock');
    expect(calls).toContainEqual(['shell', 'input', 'keyevent', '224']);
    expect(calls).toContainEqual(['shell', 'input', 'keyevent', '223']);
    expect(calls).toContainEqual(['shell', 'wm', 'dismiss-keyguard']);
    expect(calls).toContainEqual(['shell', 'input', 'keyevent', '26']);
  });

  it('handles phone, network info, performance and notifications', async () => {
    const { worker, calls } = workerWith(async (args) => {
      if (args.includes('addr')) {
        return Buffer.from('inet 192.168.1.20/24 brd 192.168.1.255 scope global wlan0\n');
      }
      if (args.includes('route')) return Buffer.from('default via 192.168.1.1 dev wlan0\n');
      if (args.includes('status') && args.includes('wifi')) {
        return Buffer.from('Wifi is enabled\nSSID: "DingBanTongShi-WiFi"\n');
      }
      if (args.includes('gsm.operator.alpha')) return Buffer.from('Test Carrier\n');
      if (args.includes('gsm.sim.state')) return Buffer.from('READY\n');
      if (args.includes('cpuinfo')) return Buffer.from('12.5% total\n');
      if (args.includes('meminfo')) {
        return Buffer.from('TOTAL PSS: 12345\nJava Heap: 4567\n');
      }
      if (args.includes('gfxinfo')) {
        return Buffer.from('Total frames rendered: 100\nJanky frames: 3\n');
      }
      if (args.includes('df')) {
        return Buffer.from(
          'Filesystem 1K-blocks Used Available Use% Mounted on\n/dev 1000000 1 500000 1% /data\n',
        );
      }
      if (args.includes('devices')) {
        return Buffer.from('List of devices attached\nSERIAL-1\tdevice\n');
      }
      if (args.includes('connect')) return Buffer.from('connected to 127.0.0.1:5555\n');
      return Buffer.from('');
    });

    await worker.phone('sms', '10086', 'hello');
    expect(calls).toContainEqual([
      'shell',
      'am',
      'start',
      '-a',
      'android.intent.action.SENDTO',
      '-d',
      'smsto:10086',
      '--es',
      'sms_body',
      'hello',
    ]);

    await expect(worker.networkInfo()).resolves.toEqual({
      ip: '192.168.1.20',
      gateway: '192.168.1.1',
      ssid: 'DingBanTongShi-WiFi',
      operator: 'Test Carrier',
      simState: 'READY',
    });

    const performance = await worker.performance('com.example.app');
    expect(performance).toMatchObject({
      package: 'com.example.app',
      cpuPercent: 12.5,
      totalPssKb: 12345,
      javaHeapKb: 4567,
      totalFrames: 100,
      jankyFrames: 3,
    });

    await worker.sendNotification('DingBanTongShi', 'hello');
    expect(calls).toContainEqual([
      'shell',
      'cmd',
      'notification',
      'post',
      '-t',
      'DingBanTongShi',
      'dingbantongshi',
      'hello',
    ]);

    await expect(worker.wireless('connect', '127.0.0.1:5555')).resolves.toContain('connected');
  });

  it('unlocks the screen and reads contacts', async () => {
    const { worker, calls } = workerWith(async (args) => {
      if (args.includes('content')) {
        return Buffer.from(
          ['Row: 0 display_name=Alice, number=10086', 'Row: 1 display_name=Bob, number=10010'].join(
            '\n',
          ),
        );
      }
      return Buffer.from('');
    });

    await worker.unlock('1234');
    expect(calls).toContainEqual(['shell', 'input', 'keyevent', '224']);
    expect(calls).toContainEqual(['shell', 'wm', 'dismiss-keyguard']);
    expect(calls).toContainEqual(['shell', 'input', 'text', '1234']);
    expect(calls).toContainEqual(['shell', 'input', 'keyevent', '66']);

    await expect(worker.contacts(10)).resolves.toEqual([
      { name: 'Alice', number: '10086' },
      { name: 'Bob', number: '10010' },
    ]);
  });

  it('sets and clears a mock location', async () => {
    const { worker, calls } = workerWith(async () => Buffer.from(''));

    await worker.location('set', 31.2304, 121.4737, 5);
    expect(calls).toContainEqual([
      'shell',
      'appops',
      'set',
      'com.dingbantongshi.appcatalog',
      'android:mock_location',
      'allow',
    ]);
    expect(calls).toContainEqual([
      'shell',
      'am',
      'start-foreground-service',
      '-n',
      'com.dingbantongshi.appcatalog/.MockLocationService',
      '--ef',
      'latitude',
      '31.2304',
      '--ef',
      'longitude',
      '121.4737',
      '--ef',
      'accuracy',
      '5',
    ]);

    await worker.location('clear');
    expect(calls).toContainEqual([
      'shell',
      'am',
      'stopservice',
      '-n',
      'com.dingbantongshi.appcatalog/.MockLocationService',
    ]);
  });

  it('reads calendar events', async () => {
    const { worker } = workerWith(async (args) => {
      if (args.includes('content') && args.some((arg) => arg.includes('calendar/events'))) {
        return Buffer.from(
          [
            'Row: 0 title=Standup, dtstart=1765584000000, dtend=1765587600000',
            'Row: 1 title=Review, dtstart=1765670400000, dtend=1765674000000',
          ].join('\n'),
        );
      }
      return Buffer.from('');
    });

    const events = await worker.calendar(10);
    expect(events).toHaveLength(2);
    expect(events[0]?.title).toBe('Standup');
    expect(events[0]?.start).toBe(new Date(1765584000000).toISOString());
    expect(events[1]?.end).toBe(new Date(1765674000000).toISOString());
  });

  it('waits for a reconnecting device and retries the operation once', async () => {
    let taps = 0;
    const worker = new MobileWorker(
      'adb',
      async (args) => {
        if (args.includes('devices')) {
          return Buffer.from('List of devices attached\nSERIAL-1\tdevice\n');
        }
        if (args.includes('tap')) {
          taps += 1;
          if (taps === 1) throw new Error('error: device offline');
        }
        return Buffer.from('');
      },
      { serial: 'SERIAL-1' },
    );

    await worker.tap(10, 20);

    expect(taps).toBe(2);
  });

  it('escapes spaces for ASCII input', async () => {
    const { worker, calls } = workerWith(async () => Buffer.from(''));
    await worker.input('hello world');
    expect(calls).toContainEqual(['shell', 'input', 'text', 'hello%sworld']);
  });

  it('requires ADBKeyboard for Unicode input', async () => {
    const { worker } = workerWith(async () => Buffer.from(''));
    await expect(worker.input('登录')).rejects.toThrow('ADBKeyboard');
  });

  it('uses ADBKeyboard for ASCII when it is installed', async () => {
    const { worker, calls } = workerWith(async (args) => {
      if (args[0] === 'shell' && args[1] === 'pm') {
        return Buffer.from('package:com.android.adbkeyboard\n');
      }
      return Buffer.from('');
    });
    await worker.input('hello world');
    expect(calls).toContainEqual([
      'shell',
      'am',
      'broadcast',
      '-a',
      'ADB_INPUT_B64',
      '--es',
      'msg',
      Buffer.from('hello world', 'utf8').toString('base64'),
    ]);
    expect(calls.some((args) => args.join(' ') === 'shell input text hello%sworld')).toBe(false);
  });

  it('sends Unicode through ADBKeyboard broadcasts', async () => {
    const { worker, calls } = workerWith(async (args) => {
      if (args[0] === 'shell' && args[1] === 'pm') {
        return Buffer.from('package:com.android.adbkeyboard\\n');
      }
      return Buffer.from('');
    });
    await worker.input('登录');
    expect(calls).toContainEqual(['shell', 'ime', 'enable', 'com.android.adbkeyboard/.AdbIME']);
    expect(calls).toContainEqual(['shell', 'ime', 'set', 'com.android.adbkeyboard/.AdbIME']);
    expect(calls).toContainEqual([
      'shell',
      'am',
      'broadcast',
      '-a',
      'ADB_INPUT_B64',
      '--es',
      'msg',
      Buffer.from('登录', 'utf8').toString('base64'),
    ]);
  });

  it('parses attached devices', async () => {
    const { worker } = workerWith(async () =>
      Buffer.from('List of devices attached\nemulator-5554\tdevice\nemulator-5556\toffline\n'),
    );
    expect(await worker.devices()).toEqual(['emulator-5554']);
  });

  it('sends swipe, key and screenshot commands', async () => {
    const { worker, calls } = workerWith(async () => Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    await worker.swipe(0, 10, 100, 10, 500);
    await worker.key('back');
    expect(calls).toContainEqual(['shell', 'input', 'swipe', '0', '10', '100', '10', '500']);
    expect(calls).toContainEqual(['shell', 'input', 'keyevent', '4']);
  });

  it('targets a serial without prefixing device management commands', async () => {
    const calls: string[][] = [];
    const worker = new MobileWorker(
      'adb',
      async (args) => {
        calls.push(args);
        return Buffer.from('List of devices attached\nemulator-5556\tdevice\n');
      },
      { serial: 'emulator-5556' },
    );
    await worker.tap(10, 20);
    await worker.devices();
    expect(calls).toContainEqual(['-s', 'emulator-5556', 'shell', 'input', 'tap', '10', '20']);
    expect(calls).toContainEqual(['devices', '-l']);
    expect(calls.some((args) => args[0] === '-s' && args.includes('devices'))).toBe(false);
  });

  it('parses device metadata from adb devices -l', async () => {
    const { worker } = workerWith(async () =>
      Buffer.from(
        'List of devices attached\n' +
          'emulator-5554 device product:sdk_gphone64_x86_64 model:sdk_gphone64_x86_64 device:emu64xa\n' +
          '10.0.0.2:5555 offline product:pixel model:Pixel_7 device:panther\n',
      ),
    );
    expect(await worker.deviceInfo()).toEqual([
      {
        serial: 'emulator-5554',
        state: 'device',
        product: 'sdk_gphone64_x86_64',
        model: 'sdk_gphone64_x86_64',
        device: 'emu64xa',
      },
      {
        serial: '10.0.0.2:5555',
        state: 'offline',
        product: 'pixel',
        model: 'Pixel_7',
        device: 'panther',
      },
    ]);
  });

  it('sends app management and file transfer commands', async () => {
    const { worker, calls } = workerWith(async () => Buffer.from('Success'));
    await worker.install('E:/apps/demo.apk');
    await worker.uninstall('com.example.app');
    await worker.clearApp('com.example.app');
    await worker.pushFile('E:/tmp/a.txt', '/sdcard/a.txt');
    await worker.pullFile('/sdcard/b.txt', 'E:/tmp/b.txt');
    expect(calls).toContainEqual(['install', '-r', 'E:/apps/demo.apk']);
    expect(calls).toContainEqual(['uninstall', 'com.example.app']);
    expect(calls).toContainEqual(['shell', 'pm', 'clear', 'com.example.app']);
    expect(calls).toContainEqual(['push', 'E:/tmp/a.txt', '/sdcard/a.txt']);
    expect(calls).toContainEqual(['pull', '/sdcard/b.txt', 'E:/tmp/b.txt']);
  });

  it('sends long press, double tap and drag gestures', async () => {
    const { worker, calls } = workerWith(async () => Buffer.from(''));
    await worker.longPress(10, 20, 1200);
    await worker.doubleTap(30, 40);
    await worker.drag(0, 0, 100, 200, 700);
    expect(calls).toContainEqual(['shell', 'input', 'swipe', '10', '20', '10', '20', '1200']);
    expect(calls.filter((args) => args.join(' ') === 'shell input tap 30 40')).toHaveLength(2);
    expect(calls).toContainEqual(['shell', 'input', 'draganddrop', '0', '0', '100', '200', '700']);
  });

  it('scrolls until an element appears', async () => {
    let dumps = 0;
    const { worker, calls } = workerWith(async (args) => {
      if (args[0] === 'exec-out') {
        dumps += 1;
        return Buffer.from(dumps > 1 ? UI_XML : '<hierarchy />');
      }
      if (args.includes('wm')) return Buffer.from('Physical size: 1080x2400\n');
      return Buffer.from('');
    });
    const point = await worker.scrollTo('id=com.example.app:id/login', 'up', 3);
    expect(point).toEqual({ x: 60, y: 50 });
    expect(calls).toContainEqual(['shell', 'input', 'swipe', '540', '1800', '540', '600', '400']);
  });

  it('explains the security setting when input injection is blocked', async () => {
    const worker = new MobileWorker('adb', async () => {
      throw new Error(
        'java.lang.SecurityException: Injecting input events requires the caller to have the INJECT_EVENTS permission',
      );
    });
    await expect(worker.tap(10, 20)).rejects.toThrow('USB debugging (Security settings)');
  });

  it('records the screen and removes the remote file', async () => {
    const { worker, calls } = workerWith(async () => Buffer.from(''));
    await worker.screenRecord(3, 'E:/tmp/record.mp4');
    expect(calls.some((args) => args[1] === 'screenrecord')).toBe(true);
    expect(calls.some((args) => args[0] === 'pull')).toBe(true);
    expect(calls.some((args) => args.join(' ').includes('rm -f'))).toBe(true);
  });

  it('detects the touch device from a real ABS header', () => {
    const geometry = parseTouchGeometry(
      'Physical size: 1080x2400\n',
      [
        'add device 1: /dev/input/event1',
        '  name: "keyboard"',
        'add device 3: /dev/input/event5',
        '  name: "touch"',
        '    ABS (0003): 0035  : value 0, min 0, max 65535, fuzz 0, flat 0',
        '                0036  : value 0, min 0, max 65535, fuzz 0, flat 0',
      ].join('\n'),
    );

    expect(geometry.device).toBe('/dev/input/event5');
    expect(geometry.maxX).toBe(65535);
    expect(geometry.maxY).toBe(65535);
  });

  it('parses touch geometry and current app state', () => {
    const geometry = parseTouchGeometry(
      'Physical size: 1080x2400\n',
      [
        'add device 1: /dev/input/event1',
        '  name: "keyboard"',
        'add device 3: /dev/input/event2',
        '  name: "touch"',
        '    ABS (0003): 0035  : value 0, min 0, max 32767, fuzz 0, flat 0',
        '                0036  : value 0, min 0, max 32767, fuzz 0, flat 0',
      ].join('\n'),
    );
    expect(geometry).toEqual({
      device: '/dev/input/event2',
      width: 1080,
      height: 2400,
      maxX: 32767,
      maxY: 32767,
    });
    expect(
      parseCurrentApp(
        '  mCurrentFocus=Window{1 u0 com.android.settings/com.android.settings.MainSettings}',
      ),
    ).toEqual({
      package: 'com.android.settings',
      activity: 'com.android.settings.MainSettings',
    });
  });

  it('builds a two-finger pinch sequence', () => {
    const frames = buildPinchSequence(
      { device: '/dev/input/event2', width: 1080, height: 2400, maxX: 32767, maxY: 32767 },
      540,
      1200,
      2,
      200,
      1,
    );
    expect(frames[0]).toContainEqual([1, 330, 1]);
    expect(frames[0]).toContainEqual([3, 57, 1]);
    expect(frames[0]).toContainEqual([3, 57, 2]);
    expect(frames.at(-1)).toContainEqual([3, 57, -1]);
    expect(frames.at(-1)).toContainEqual([1, 330, 0]);
    expect(frames.length).toBeGreaterThan(4);
  });

  it('parses notification titles and text', () => {
    const notifications = parseNotifications(
      [
        '    NotificationRecord(0x1: pkg=com.example.app user=0 id=1)',
        '                android.title=String (Order ready)',
        '                android.text=String (Pick up at counter 3)',
        '    NotificationRecord(0x2: pkg=android user=0 id=2)',
        '                android.title=String (USB debugging connected)',
      ].join('\n'),
    );
    expect(notifications).toEqual([
      { package: 'com.example.app', title: 'Order ready', text: 'Pick up at counter 3' },
      { package: 'android', title: 'USB debugging connected', text: '' },
    ]);
  });

  it('pairs wireless debugging and reports device health', async () => {
    const calls: string[][] = [];
    const worker = new MobileWorker('adb', async (args) => {
      calls.push(args);
      if (args[0] === 'pair') return Buffer.from('Successfully paired to 192.168.1.8:37123');
      if (args[0] === 'devices') {
        return Buffer.from('List of devices attached\n192.168.1.8:5555 device product:test\n');
      }
      if (args[1] === 'dumpsys') return Buffer.from('level: 88\nstatus: 2\n');
      if (args[1] === 'df') {
        return Buffer.from(
          'Filesystem 1K-blocks Used Available Use% Mounted on\n/dev/block/dm-0 100000 60000 40000 60% /data\n',
        );
      }
      if (args[1] === 'settings') return Buffer.from('0\n');
      return Buffer.from('');
    });

    await expect(worker.pair('192.168.1.8:37123', '123456')).resolves.toContain('Successfully');
    await expect(worker.pair('bad', '123456')).rejects.toThrow('invalid');
    const health = await worker.health();
    expect(health.serial).toBe('192.168.1.8:5555');
    expect(health.batteryLevel).toBe(88);
    expect(health.charging).toBe(true);
    expect(health.storageFreeBytes).toBe(40000 * 1024);
    expect(health.storageTotalBytes).toBe(100000 * 1024);
    expect(health.airplaneMode).toBe(false);
    expect(calls.some((args) => args[0] === 'pair')).toBe(true);
  });

  it('sends pinch events to the touch device', async () => {
    const calls: string[][] = [];
    const worker = new MobileWorker('adb', async (args) => {
      calls.push(args);
      if (args.includes('wm')) return Buffer.from('Physical size: 1080x2400\n');
      if (args.includes('getevent')) {
        return Buffer.from(
          'add device 3: /dev/input/event2\n    ABS (0003): 0035  : value 0, min 0, max 32767\n                0036  : value 0, min 0, max 32767\n',
        );
      }
      return Buffer.from('');
    });
    await worker.pinch(540, 1200, 1.5, 100);
    const eventCalls = calls.filter(
      (args) => args[0] === 'shell' && args[1]?.includes('sendevent'),
    );
    expect(eventCalls.length).toBeGreaterThan(2);
    expect(eventCalls[0]?.[1]).toContain('sendevent /dev/input/event2');
  });
});

describe('mobile device capabilities', () => {
  it('reports available capabilities without hints', async () => {
    const { worker } = workerWith(async (args) => {
      const command = args.join(' ');
      if (command.includes('ro.product.model')) return Buffer.from('Pixel 8\n');
      if (command.includes('ro.build.version.release')) return Buffer.from('14\n');
      if (command.includes('ro.build.version.sdk')) return Buffer.from('34\n');
      if (command.includes('pm list packages')) {
        return Buffer.from(
          'package:com.android.adbkeyboard\npackage:com.dingbantongshi.appcatalog\n',
        );
      }
      if (command.includes('default_input_method')) {
        return Buffer.from('com.android.adbkeyboard/.AdbIME\n');
      }
      if (command.includes('su -c id')) return Buffer.from('uid=2000(shell) gid=2000(shell)\n');
      if (command.includes('dumpsys window')) return Buffer.from('mDreamingLockscreen=false\n');
      if (command.includes('wm size')) return Buffer.from('Physical size: 1080x2400\n');
      if (command.includes('getevent')) {
        return Buffer.from(
          'add device 3: /dev/input/event2\n    0035  : value 0, min 0, max 32767\n    0036  : value 0, min 0, max 32767\n',
        );
      }
      if (command.includes('test -w')) return Buffer.from('yes\n');
      return Buffer.from('');
    });

    const capabilities = await worker.capabilities();

    expect(capabilities).toMatchObject({
      model: 'Pixel 8',
      androidVersion: '14',
      sdk: 34,
      rooted: false,
      adbKeyboard: true,
      adbKeyboardActive: true,
      touchInjection: true,
      clipboardHelper: true,
      screenLocked: false,
      hints: [],
    });
  });

  it('explains missing capabilities', async () => {
    const { worker } = workerWith(async (args) => {
      const command = args.join(' ');
      if (command.includes('ro.product.model')) return Buffer.from('Redmi\n');
      if (command.includes('ro.build.version.release')) return Buffer.from('13\n');
      if (command.includes('ro.build.version.sdk')) return Buffer.from('33\n');
      if (command.includes('su -c id')) return Buffer.from('uid=0(root) gid=0(root)\n');
      if (command.includes('dumpsys window')) return Buffer.from('mDreamingLockscreen=true\n');
      if (command.includes('wm size')) return Buffer.from('Physical size: 1080x2400\n');
      if (command.includes('getevent')) {
        return Buffer.from(
          'add device 3: /dev/input/event2\n    0035  : value 0, min 0, max 32767\n    0036  : value 0, min 0, max 32767\n',
        );
      }
      if (command.includes('test -w')) return Buffer.from('no\n');
      return Buffer.from('');
    });

    const capabilities = await worker.capabilities();

    expect(capabilities).toMatchObject({
      model: 'Redmi',
      rooted: true,
      adbKeyboard: false,
      touchInjection: false,
      clipboardHelper: false,
      screenLocked: true,
    });
    expect(capabilities.hints).toEqual(
      expect.arrayContaining([
        expect.stringContaining('ADBKeyboard'),
        expect.stringContaining('/dev/input'),
        expect.stringContaining('locked'),
        expect.stringContaining('Install via USB'),
      ]),
    );
  });

  it('explains MIUI install restrictions', async () => {
    const worker = new MobileWorker('adb', async () => {
      throw new Error(
        'adb: failed to install app.apk: Failure [INSTALL_FAILED_USER_RESTRICTED: Install canceled by user]',
      );
    });

    await expect(worker.install('C:\\app.apk')).rejects.toThrow(/Install via USB/);
  });
});

describe('mobile launch errors', () => {
  it('explains a missing launcher activity', async () => {
    const worker = new MobileWorker('adb', async (args) => {
      if (args.includes('monkey')) {
        throw new Error('** No activities found to run, monkey aborted.');
      }
      return Buffer.from('');
    });

    await expect(worker.launch('com.missing.app')).rejects.toThrow(/no launcher activity/);
  });
});
