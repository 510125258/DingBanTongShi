import { t } from '../i18n';
export type ElementKind = 'web' | 'desktop' | 'mobile';

export interface ElementRecord {
  id: string;
  name: string;
  kind: ElementKind;
  description?: string;
  strategies: string[];
  screenshot?: string;
  createdAt: string;
  updatedAt: string;
}

const ELEMENT_LIBRARY_KEY = 'dingbantongshi.element-library.v1';
export const ELEMENTS_CHANGED_EVENT = 'dingbantongshi:elements-changed';
export const MULTI_STRATEGY_SEPARATOR = ' || ';

function now(): string {
  return new Date().toISOString();
}

export function isElementRecord(value: unknown): value is ElementRecord {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const record = value as Partial<ElementRecord>;
  return (
    typeof record.id === 'string' &&
    typeof record.name === 'string' &&
    (record.kind === 'web' || record.kind === 'desktop' || record.kind === 'mobile') &&
    Array.isArray(record.strategies) &&
    record.strategies.every((item) => typeof item === 'string') &&
    (record.screenshot === undefined || typeof record.screenshot === 'string')
  );
}

export function loadElements(): ElementRecord[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(ELEMENT_LIBRARY_KEY) ?? '[]') as unknown;
    return Array.isArray(parsed) ? parsed.filter(isElementRecord) : [];
  } catch {
    return [];
  }
}

function persist(elements: ElementRecord[]): void {
  try {
    localStorage.setItem(ELEMENT_LIBRARY_KEY, JSON.stringify(elements));
  } catch {
    // Element library is best-effort; editing still works without storage.
  }
  window.dispatchEvent(new CustomEvent(ELEMENTS_CHANGED_EVENT));
}

export function saveElements(elements: ElementRecord[]): void {
  persist(elements);
}

export function createElement(input: {
  name: string;
  kind: ElementKind;
  strategies: string[];
  description?: string;
  screenshot?: string;
}): ElementRecord {
  const timestamp = now();
  const element: ElementRecord = {
    id: `element-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: input.name.trim(),
    kind: input.kind,
    description: input.description?.trim() || undefined,
    strategies: input.strategies.map((item) => item.trim()).filter(Boolean),
    screenshot: input.screenshot || undefined,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  persist([element, ...loadElements()]);
  return element;
}

export function updateElement(
  id: string,
  patch: Partial<
    Pick<ElementRecord, 'name' | 'kind' | 'description' | 'strategies' | 'screenshot'>
  >,
): ElementRecord | null {
  let updated: ElementRecord | null = null;
  const elements = loadElements().map((element) => {
    if (element.id !== id) {
      return element;
    }
    updated = {
      ...element,
      ...patch,
      name: patch.name?.trim() || element.name,
      strategies: (patch.strategies ?? element.strategies)
        .map((item) => item.trim())
        .filter(Boolean),
      ...(patch.screenshot !== undefined ? { screenshot: patch.screenshot || undefined } : {}),
      updatedAt: now(),
    };
    return updated;
  });
  persist(elements);
  return updated;
}

export function deleteElement(id: string): void {
  persist(loadElements().filter((element) => element.id !== id));
}

export function targetFromElement(element: ElementRecord): string {
  return element.strategies.join(MULTI_STRATEGY_SEPARATOR);
}

export function splitStrategyTarget(target: string): string[] {
  return target
    .split(MULTI_STRATEGY_SEPARATOR)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function strategyLabel(strategy: string): string {
  if (strategy.startsWith('ocr=')) {
    return t('ui.designer.elementLibrary.ocrStrategy', {
      strategy: strategy.slice('ocr='.length).trim(),
    });
  }
  const image = /^image(?:@([0-9]*\.?[0-9]+))?=/.exec(strategy);
  if (image) {
    return image[1]
      ? t('ui.designer.elementLibrary.imageThreshold', { threshold: image[1] })
      : t('ui.designer.elementLibrary.image');
  }
  return strategy;
}
