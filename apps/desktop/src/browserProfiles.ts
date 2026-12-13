import type { Workflow } from '@dingbantongshi/workflow-schema';

import { t } from './i18n';

export const BROWSER_PROFILES_KEY = 'dingbantongshi.browser-profiles.v1';

export interface BrowserProfileProxy {
  server: string;
  bypass?: string;
  username?: string;
  passwordSecret?: string;
}

export interface BrowserProfileFingerprint {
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

export interface BrowserProfile {
  name: string;
  proxy?: BrowserProfileProxy;
  fingerprint?: BrowserProfileFingerprint;
  /** Page used to verify the saved login state. */
  checkUrl?: string;
  /** Selector or text that only exists after a successful login. */
  checkTarget?: string;
  /** Login page opened when the saved session has expired. */
  loginUrl?: string;
}

export function proxySecretName(profileName: string): string {
  return `browser-proxy:${profileName}`;
}

function normalizeProfile(value: unknown): BrowserProfile | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const record = value as Partial<BrowserProfile>;
  const name = typeof record.name === 'string' ? record.name.trim().slice(0, 60) : '';
  if (!name) {
    return null;
  }
  const proxy =
    record.proxy && typeof record.proxy === 'object' && typeof record.proxy.server === 'string'
      ? {
          server: record.proxy.server.trim().slice(0, 500),
          ...(typeof record.proxy.bypass === 'string' && record.proxy.bypass.trim()
            ? { bypass: record.proxy.bypass.trim().slice(0, 1000) }
            : {}),
          ...(typeof record.proxy.username === 'string' && record.proxy.username.trim()
            ? { username: record.proxy.username.trim().slice(0, 200) }
            : {}),
          ...(typeof record.proxy.passwordSecret === 'string' && record.proxy.passwordSecret
            ? { passwordSecret: record.proxy.passwordSecret.slice(0, 200) }
            : {}),
        }
      : undefined;
  const fingerprint =
    record.fingerprint && typeof record.fingerprint === 'object'
      ? Object.fromEntries(
          Object.entries(record.fingerprint).filter(
            ([, item]) => item !== undefined && item !== '',
          ),
        )
      : undefined;
  const checkUrl = typeof record.checkUrl === 'string' ? record.checkUrl.trim().slice(0, 2000) : '';
  const checkTarget =
    typeof record.checkTarget === 'string' ? record.checkTarget.trim().slice(0, 1000) : '';
  const loginUrl = typeof record.loginUrl === 'string' ? record.loginUrl.trim().slice(0, 2000) : '';
  return {
    name,
    ...(proxy?.server ? { proxy } : {}),
    ...(fingerprint && Object.keys(fingerprint).length > 0
      ? { fingerprint: fingerprint as BrowserProfileFingerprint }
      : {}),
    ...(checkUrl ? { checkUrl } : {}),
    ...(checkTarget ? { checkTarget } : {}),
    ...(loginUrl ? { loginUrl } : {}),
  };
}

export function loadBrowserProfiles(): BrowserProfile[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(BROWSER_PROFILES_KEY) ?? '[]') as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .map(normalizeProfile)
      .filter((profile): profile is BrowserProfile => profile !== null);
  } catch {
    return [];
  }
}

export function saveBrowserProfiles(profiles: BrowserProfile[]): void {
  localStorage.setItem(BROWSER_PROFILES_KEY, JSON.stringify(profiles));
}

export function upsertBrowserProfile(profile: BrowserProfile): BrowserProfile[] {
  const normalized = normalizeProfile(profile);
  if (!normalized) {
    return loadBrowserProfiles();
  }
  const profiles = loadBrowserProfiles();
  const index = profiles.findIndex((item) => item.name === normalized.name);
  if (index < 0) {
    profiles.push(normalized);
  } else {
    profiles[index] = normalized;
  }
  saveBrowserProfiles(profiles);
  return profiles;
}

export function removeBrowserProfile(name: string): BrowserProfile[] {
  const profiles = loadBrowserProfiles().filter((item) => item.name !== name);
  saveBrowserProfiles(profiles);
  return profiles;
}

export function browserProfileConfig(name: string): BrowserProfile | null {
  if (!name.trim()) {
    return null;
  }
  return loadBrowserProfiles().find((profile) => profile.name === name) ?? null;
}

export const PROFILE_CHECK_SETTINGS_KEY = 'dingbantongshi.profile-login-check.v1';

export interface ProfileCheckSettings {
  enabled: boolean;
  intervalHours: number;
  lastChecked: Record<string, string>;
}

export function loadProfileCheckSettings(): ProfileCheckSettings {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(PROFILE_CHECK_SETTINGS_KEY) ?? '{}',
    ) as Partial<ProfileCheckSettings>;
    return {
      enabled: parsed.enabled === true,
      intervalHours:
        Number.isFinite(parsed.intervalHours) && (parsed.intervalHours ?? 0) > 0
          ? Math.min(168, Math.max(1, Math.floor(parsed.intervalHours!)))
          : 6,
      lastChecked:
        parsed.lastChecked && typeof parsed.lastChecked === 'object'
          ? Object.fromEntries(
              Object.entries(parsed.lastChecked).filter(
                (entry): entry is [string, string] => typeof entry[1] === 'string',
              ),
            )
          : {},
    };
  } catch {
    return { enabled: false, intervalHours: 6, lastChecked: {} };
  }
}

export function saveProfileCheckSettings(settings: ProfileCheckSettings): void {
  localStorage.setItem(PROFILE_CHECK_SETTINGS_KEY, JSON.stringify(settings));
}

/** Profiles whose scheduled login check is due. */
export function dueProfileChecks(
  profiles: BrowserProfile[],
  settings: ProfileCheckSettings,
  now = Date.now(),
): BrowserProfile[] {
  if (!settings.enabled) return [];
  const interval = settings.intervalHours * 3_600_000;
  return profiles.filter((profile) => {
    if (!profile.checkUrl || !profile.checkTarget) return false;
    const last = Date.parse(settings.lastChecked[profile.name] ?? '');
    return !Number.isFinite(last) || now - last >= interval;
  });
}

export function markProfileChecked(
  settings: ProfileCheckSettings,
  profileName: string,
  at = new Date().toISOString(),
): ProfileCheckSettings {
  const next = {
    ...settings,
    lastChecked: { ...settings.lastChecked, [profileName]: at },
  };
  saveProfileCheckSettings(next);
  return next;
}

export type ProfileLoginStatus = 'unknown' | 'valid' | 'expired';

export interface ProfileLoginCheck {
  status: ProfileLoginStatus;
  message: string;
}

/** Builds the temporary workflow used to verify a profile's saved login. */
export function loginCheckWorkflow(profile: BrowserProfile): Workflow | null {
  if (!profile.checkUrl?.trim() || !profile.checkTarget?.trim()) {
    return null;
  }
  return {
    schemaVersion: '0.1',
    workflowId: `profile-check-${profile.name.replace(/[^A-Za-z0-9_-]/g, '_')}`,
    name: t('ui.runtime.browserProfileSettings.loginCheckWorkflowName', { name: profile.name }),
    startNodeId: 'n1',
    nodes: [
      {
        id: 'n1',
        type: 'browser.open',
        title: t('ui.runtime.browserProfileSettings.openLoginCheckPage'),
        params: { url: profile.checkUrl.trim() },
      },
      {
        id: 'n2',
        type: 'browser.assert',
        title: t('ui.runtime.browserProfileSettings.confirmLoggedIn'),
        params: { target: profile.checkTarget.trim(), timeoutMs: 15000 },
      },
    ],
    edges: [{ from: 'n1', to: 'n2' }],
  };
}

/** Builds a workflow that opens the login page and keeps the browser open. */
export function loginRescueWorkflow(profile: BrowserProfile): Workflow | null {
  if (!profile.loginUrl?.trim()) {
    return null;
  }
  return {
    schemaVersion: '0.1',
    workflowId: `profile-login-${profile.name.replace(/[^A-Za-z0-9_-]/g, '_')}`,
    name: t('ui.runtime.browserProfileSettings.loginRescueWorkflowName', { name: profile.name }),
    startNodeId: 'n1',
    nodes: [
      {
        id: 'n1',
        type: 'browser.open',
        title: t('ui.runtime.browserProfileSettings.openLoginPageWorkflow'),
        params: { url: profile.loginUrl.trim() },
      },
    ],
  };
}

/** Interprets the runner result of a login-check workflow. */
export function interpretLoginCheck(text: string): ProfileLoginCheck {
  try {
    const result = JSON.parse(text) as {
      status?: string;
      error?: { code?: string; businessMessage?: string; message?: string };
    };
    if (result.status === 'success') {
      return { status: 'valid', message: '' };
    }
    return {
      status: 'expired',
      message:
        result.error?.businessMessage ??
        result.error?.message ??
        result.error?.code ??
        'login check failed',
    };
  } catch {
    return { status: 'expired', message: 'invalid login check result' };
  }
}
