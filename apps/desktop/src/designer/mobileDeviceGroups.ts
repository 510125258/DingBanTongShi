export interface MobileDeviceGroup {
  id: string;
  name: string;
  serials: string[];
  updatedAt: string;
}

const STORAGE_KEY = 'dingbantongshi.mobile.device-groups.v1';

function storageAvailable(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function normalizeGroups(value: unknown): MobileDeviceGroup[] {
  if (!Array.isArray(value)) return [];
  const groups: MobileDeviceGroup[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    const serials = Array.isArray(record.serials)
      ? Array.from(
          new Set(
            record.serials
              .filter((serial): serial is string => typeof serial === 'string')
              .map((serial) => serial.trim())
              .filter(Boolean),
          ),
        )
      : [];
    if (!name || serials.length === 0) continue;
    groups.push({
      id: typeof record.id === 'string' && record.id ? record.id : name,
      name: name.slice(0, 80),
      serials,
      updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : new Date().toISOString(),
    });
  }
  return groups;
}

export function loadMobileDeviceGroups(): MobileDeviceGroup[] {
  const storage = storageAvailable();
  if (!storage) return [];
  try {
    const text = storage.getItem(STORAGE_KEY);
    return text ? normalizeGroups(JSON.parse(text) as unknown) : [];
  } catch {
    return [];
  }
}

export function saveMobileDeviceGroups(groups: MobileDeviceGroup[]): void {
  const storage = storageAvailable();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(normalizeGroups(groups)));
  } catch {
    // Device groups are a convenience; execution does not depend on them.
  }
}

export function upsertMobileDeviceGroup(
  groups: MobileDeviceGroup[],
  input: { id?: string; name: string; serials: string[] },
): MobileDeviceGroup[] {
  const name = input.name.trim().slice(0, 80);
  const serials = Array.from(new Set(input.serials.map((serial) => serial.trim()).filter(Boolean)));
  if (!name || serials.length === 0) return groups;
  const id = input.id ?? `group-${Date.now().toString(36)}`;
  const next: MobileDeviceGroup = {
    id,
    name,
    serials,
    updatedAt: new Date().toISOString(),
  };
  const index = groups.findIndex((group) => group.id === id);
  if (index >= 0) {
    const copy = [...groups];
    copy[index] = next;
    return copy;
  }
  return [...groups, next];
}

export function removeMobileDeviceGroup(
  groups: MobileDeviceGroup[],
  id: string,
): MobileDeviceGroup[] {
  return groups.filter((group) => group.id !== id);
}

export function mergeGroupSerials(current: string[], group: MobileDeviceGroup): string[] {
  return Array.from(new Set([...current, ...group.serials]));
}
