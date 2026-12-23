// One language for every screen (specs/m3b-candidate-experience.md B-5), in memory and in the tab's storage, so a reload keeps it. It
// is on <html>, which is what the Hindi font and a screen reader's voice go by.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { loadLanguage, saveLanguage } from '../session-store';
import type { Language } from './define';
import { LanguageContext } from './language';

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState(loadLanguage);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  const choose = useCallback((next: Language) => {
    saveLanguage(next);
    setLanguage(next);
  }, []);
  const choice = useMemo(() => ({ language, choose }), [language, choose]);
  return <LanguageContext value={choice}>{children}</LanguageContext>;
}
