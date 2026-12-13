import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import i18n, { type TFunction } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { setBusinessActionTranslator } from '@dingbantongshi/business-actions';

import enUS from '../locales/en-US/translation.json';
import zhCN from '../locales/zh-CN/translation.json';

export type Language = string;

export interface LanguageOption {
  code: Language;
  label: string;
}

export const DEFAULT_LANGUAGE = 'zh-CN';
export const LANGUAGE_STORAGE_KEY = 'dingbantongshi.language';
export const LANGUAGE_EVENT = 'dingbantongshi:language-changed';

export const LANGUAGES: LanguageOption[] = [
  { code: 'zh-CN', label: '简体中文' },
  { code: 'en-US', label: 'English' },
];

const RESOURCES = {
  'zh-CN': { translation: zhCN },
  'en-US': { translation: enUS },
};

export function normalizeLanguage(value: string | null | undefined): Language {
  return value && value in RESOURCES ? value : DEFAULT_LANGUAGE;
}

export function loadLanguage(): Language {
  try {
    return normalizeLanguage(localStorage.getItem(LANGUAGE_STORAGE_KEY));
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

export function availableLanguages(): LanguageOption[] {
  return LANGUAGES;
}

i18n.use(initReactI18next).init({
  resources: RESOURCES,
  lng: loadLanguage(),
  fallbackLng: DEFAULT_LANGUAGE,
  supportedLngs: Object.keys(RESOURCES),
  defaultNS: 'translation',
  interpolation: { escapeValue: false },
  initAsync: false,
  returnNull: false,
});

/** Translates a stored value when it is a known key, otherwise returns it as-is. */
export function translateIfKey(value: string): string {
  return i18n.exists(value) ? (t(value as never) as string) : value;
}

/** Translates a key stored in data (catalog ids, variable descriptions). */
export function tData(key: string, options?: Record<string, unknown>): string {
  return i18n.t(key as never, options as never) as unknown as string;
}

/** Global translator for modules and components outside the hook tree. */
export const t: TFunction = i18n.t.bind(i18n) as TFunction;

setBusinessActionTranslator((key, values) => tData(key, values));

function applyDocumentLanguage(language: Language): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = language;
  }
  dayjs.locale(language === 'zh-CN' ? 'zh-cn' : 'en');
}

/** Switches the active language without reloading the window. */
export async function changeLanguage(language: Language): Promise<void> {
  const next = normalizeLanguage(language);
  await i18n.changeLanguage(next);
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
  } catch {
    // The language still applies for the current session.
  }
  applyDocumentLanguage(next);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LANGUAGE_EVENT, { detail: next }));
  }
}

applyDocumentLanguage(normalizeLanguage(i18n.resolvedLanguage ?? i18n.language));

export { i18n };
