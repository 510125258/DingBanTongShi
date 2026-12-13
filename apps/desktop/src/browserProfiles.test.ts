import { parseWorkflowJson } from '@dingbantongshi/workflow-schema';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BROWSER_PROFILES_KEY,
  dueProfileChecks,
  interpretLoginCheck,
  loadBrowserProfiles,
  loadProfileCheckSettings,
  loginCheckWorkflow,
  loginRescueWorkflow,
  markProfileChecked,
  proxySecretName,
  removeBrowserProfile,
  upsertBrowserProfile,
  type BrowserProfile,
} from './browserProfiles';

class FakeStorage {
  values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
}

describe('browser profiles', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', new FakeStorage());
  });

  it('stores proxy references and fingerprint values', () => {
    upsertBrowserProfile({
      name: '店铺A',
      proxy: {
        server: 'http://127.0.0.1:8080',
        bypass: 'localhost',
        username: 'user',
        passwordSecret: proxySecretName('店铺A'),
      },
      fingerprint: {
        userAgent: 'UA-Test',
        locale: 'zh-CN',
        timezoneId: 'Asia/Shanghai',
        viewportWidth: 1366,
        viewportHeight: 768,
        deviceScaleFactor: 1,
        platform: 'Win32',
        languages: ['zh-CN', 'zh'],
        webglVendor: 'Vendor',
        maskWebdriver: true,
      },
    });

    expect(loadBrowserProfiles()).toEqual([
      {
        name: '店铺A',
        proxy: {
          server: 'http://127.0.0.1:8080',
          bypass: 'localhost',
          username: 'user',
          passwordSecret: 'browser-proxy:店铺A',
        },
        fingerprint: {
          userAgent: 'UA-Test',
          locale: 'zh-CN',
          timezoneId: 'Asia/Shanghai',
          viewportWidth: 1366,
          viewportHeight: 768,
          deviceScaleFactor: 1,
          platform: 'Win32',
          languages: ['zh-CN', 'zh'],
          webglVendor: 'Vendor',
          maskWebdriver: true,
        },
      },
    ]);
  });

  it('updates and removes a profile', () => {
    upsertBrowserProfile({ name: 'A', fingerprint: { locale: 'en-US' } });
    upsertBrowserProfile({ name: 'B' });
    upsertBrowserProfile({ name: 'A', fingerprint: { locale: 'zh-CN' } });

    expect(loadBrowserProfiles()).toHaveLength(2);
    expect(loadBrowserProfiles().find((profile) => profile.name === 'A')?.fingerprint?.locale).toBe(
      'zh-CN',
    );
    expect(removeBrowserProfile('B')).toHaveLength(1);
  });

  it('ignores malformed storage', () => {
    localStorage.setItem(BROWSER_PROFILES_KEY, '{not json');
    expect(loadBrowserProfiles()).toEqual([]);
    localStorage.setItem(BROWSER_PROFILES_KEY, JSON.stringify([{ name: '' }, null, 3]));
    expect(loadBrowserProfiles()).toEqual([]);
  });
});

const loginProfile: BrowserProfile = {
  name: '店铺 A',
  checkUrl: 'https://shop.example.com/account',
  checkTarget: 'text=退出登录',
  loginUrl: 'https://shop.example.com/login',
};

describe('browser profile login checks', () => {
  it('builds a valid login-check workflow', () => {
    const workflow = loginCheckWorkflow(loginProfile);
    expect(workflow).not.toBeNull();
    const parsed = parseWorkflowJson(JSON.stringify(workflow));
    expect(parsed.valid, JSON.stringify(parsed.issues)).toBe(true);
    expect(workflow?.nodes.map((node) => node.type)).toEqual(['browser.open', 'browser.assert']);
  });

  it('requires a check URL and marker', () => {
    expect(loginCheckWorkflow({ name: 'x' })).toBeNull();
    expect(loginCheckWorkflow({ name: 'x', checkUrl: 'https://a' })).toBeNull();
  });

  it('builds a valid login rescue workflow', () => {
    const workflow = loginRescueWorkflow(loginProfile);
    const parsed = parseWorkflowJson(JSON.stringify(workflow));
    expect(parsed.valid, JSON.stringify(parsed.issues)).toBe(true);
    expect(workflow?.nodes[0]?.type).toBe('browser.open');
    expect(loginRescueWorkflow({ name: 'x' })).toBeNull();
  });

  it('computes due scheduled profile checks', () => {
    const settings = {
      enabled: true,
      intervalHours: 6,
      lastChecked: {
        '店铺 A': new Date(Date.now() - 7 * 3_600_000).toISOString(),
        '店铺 B': new Date().toISOString(),
      },
    };
    const due = dueProfileChecks(
      [
        { name: '店铺 A', checkUrl: 'https://a', checkTarget: 'text=退出' },
        { name: '店铺 B', checkUrl: 'https://b', checkTarget: 'text=退出' },
        { name: '未配置' },
      ],
      settings,
    );
    expect(due.map((profile) => profile.name)).toEqual(['店铺 A']);
    expect(dueProfileChecks([], { ...settings, enabled: false })).toEqual([]);

    const marked = markProfileChecked(settings, '店铺 A', '2026-12-12T00:00:00.000Z');
    expect(marked.lastChecked['店铺 A']).toBe('2026-12-12T00:00:00.000Z');
    expect(loadProfileCheckSettings().enabled).toBe(true);
  });

  it('interprets runner results', () => {
    expect(interpretLoginCheck('{"status":"success"}')).toEqual({
      status: 'valid',
      message: '',
    });
    expect(
      interpretLoginCheck(
        '{"status":"failed","error":{"code":"ELEMENT_NOT_FOUND","businessMessage":"页面上找不到"}}',
      ),
    ).toEqual({ status: 'expired', message: '页面上找不到' });
    expect(interpretLoginCheck('not-json')).toEqual({
      status: 'expired',
      message: 'invalid login check result',
    });
  });
});
