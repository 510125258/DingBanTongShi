import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import { changeLanguage, normalizeLanguage, type Language } from './core';

export function useI18n(): {
  language: Language;
  setLanguage: (language: Language) => void;
  t: TFunction;
} {
  const { t, i18n } = useTranslation();
  const language = normalizeLanguage(i18n.resolvedLanguage ?? i18n.language);
  return {
    language,
    setLanguage: (next) => {
      void changeLanguage(next);
    },
    t,
  };
}
