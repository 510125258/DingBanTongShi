export const RETENTION_KEY = 'dingbantongshi.local-retention.v1';
export const RETENTION_EVENT = 'dingbantongshi:local-retention-changed';

export interface LocalRetentionConfig {
  days: number;
}

const DEFAULT_DAYS = 30;

export function loadLocalRetention(): LocalRetentionConfig {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(RETENTION_KEY) ?? '{}',
    ) as Partial<LocalRetentionConfig>;
    const days = Number(parsed.days);
    return { days: [7, 30, 90, 365].includes(days) ? days : DEFAULT_DAYS };
  } catch {
    return { days: DEFAULT_DAYS };
  }
}

export function saveLocalRetention(days: number): LocalRetentionConfig {
  const config = { days: [7, 30, 90, 365].includes(days) ? days : DEFAULT_DAYS };
  localStorage.setItem(RETENTION_KEY, JSON.stringify(config));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(RETENTION_EVENT, { detail: config }));
  }
  return config;
}
