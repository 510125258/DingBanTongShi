export const featureFlags = {
  enterpriseWorkspace: true,
  naturalLanguage: false,
  consultantMode: false,
} as const;

const UNATTENDED_KEY = 'dingbantongshi.unattended-agent';
export const UNATTENDED_CONFIG_EVENT = 'dingbantongshi:unattended-config-changed';

export type UnattendedMode = 'app' | 'service';

export interface UnattendedConfig {
  enabled: boolean;
  mode: UnattendedMode;
  queueId: string;
  robotGroupId: string;
  intervalSeconds: number;
  showBrowser: boolean;
}

export function loadUnattendedConfig(): UnattendedConfig {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(UNATTENDED_KEY) ?? '{}',
    ) as Partial<UnattendedConfig>;
    return {
      enabled: parsed.enabled === true,
      mode: parsed.mode === 'service' ? 'service' : 'app',
      queueId: typeof parsed.queueId === 'string' ? parsed.queueId : '',
      robotGroupId: typeof parsed.robotGroupId === 'string' ? parsed.robotGroupId : '',
      intervalSeconds:
        typeof parsed.intervalSeconds === 'number'
          ? Math.max(3, Math.min(300, parsed.intervalSeconds))
          : 5,
      showBrowser: parsed.showBrowser === true,
    };
  } catch {
    return {
      enabled: false,
      mode: 'app',
      queueId: '',
      robotGroupId: '',
      intervalSeconds: 5,
      showBrowser: false,
    };
  }
}

export function saveUnattendedConfig(config: UnattendedConfig): void {
  try {
    localStorage.setItem(UNATTENDED_KEY, JSON.stringify(config));
  } catch {
    // Agent configuration is best-effort; the runtime still works without storage.
  }
  window.dispatchEvent(new CustomEvent(UNATTENDED_CONFIG_EVENT, { detail: config }));
}
