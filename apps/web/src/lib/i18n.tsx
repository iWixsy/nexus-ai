import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type Locale = 'en' | 'tr';

const LOCALE_STORAGE_KEY = 'nexus_locale';

let currentLocaleCache: Locale = 'en';

export function getActiveLocale(): Locale {
  return currentLocaleCache;
}

function readInitialLocale(): Locale {
  try {
    const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === 'en' || saved === 'tr') {
      currentLocaleCache = saved;
      return saved;
    }
  } catch {
    // Ignore storage restrictions
  }
  currentLocaleCache = 'en';
  return 'en';
}

export interface I18nContextValue {
  locale: Locale;
  isEn: boolean;
  isTr: boolean;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  tx: (en: string, tr: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => readInitialLocale());

  const setLocale = useCallback((next: Locale) => {
    currentLocaleCache = next;
    setLocaleState(next);
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(locale === 'en' ? 'tr' : 'en');
  }, [locale, setLocale]);

  useEffect(() => {
    currentLocaleCache = locale;
    document.documentElement.lang = locale;
  }, [locale]);

  const tx = useCallback((en: string, tr: string) => (locale === 'en' ? en : tr), [locale]);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      isEn: locale === 'en',
      isTr: locale === 'tr',
      setLocale,
      toggleLocale,
      tx,
    }),
    [locale, setLocale, toggleLocale, tx],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used inside I18nProvider');
  }
  return ctx;
}
