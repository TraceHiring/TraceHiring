// The language of the page (specs/m3b-candidate-experience.md B-5): one choice for every screen, in memory and in the tab's
// storage, so a reload keeps it. It is on <html>, which is what the Hindi font and a screen reader's voice go by. The
// questions of a test stay in the test's own language.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { Problem } from '../refusal';
import { loadLanguage, saveLanguage } from '../session-store';
import { commonCopy } from './common';
import { say, type CopyArea, type Language, type ValuesFor } from './define';

interface LanguageChoice {
  language: Language;
  choose(language: Language): void;
}
const Choice = createContext<LanguageChoice>({ language: 'en', choose: () => undefined });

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
  return <Choice value={choice}>{children}</Choice>;
}

export const useLanguage = (): LanguageChoice => useContext(Choice);

/** The texts of one area in the page's language: `const t = useCopy(lobbyCopy); t('age.title')`. */
export type Copy<A extends CopyArea> = <K extends keyof A & string>(
  key: K,
  ...values: ValuesFor<A[K]['en']>
) => string;

export const useCopy = <const A extends CopyArea>(area: A): Copy<A> => {
  const { language } = useLanguage();
  return useCallback(
    <K extends keyof A & string>(key: K, ...values: ValuesFor<A[K]['en']>) =>
      say(area[key] as A[K], language, ...values),
    [area, language],
  );
};

/** "1 minute", "5 minutes": the only counted words the app has. */
export const useDurations = () => {
  const t = useCopy(commonCopy);
  return useMemo(
    () => ({
      minutes: (n: number) => t(n === 1 ? 'common.minute' : 'common.minutes', { n }),
      seconds: (n: number) => t(n === 1 ? 'common.second' : 'common.seconds', { n }),
    }),
    [t],
  );
};

/** The words of a problem that a step shows and lets the candidate solve (refusal.ts). */
export const useProblemText = (): ((problem: Problem) => string) => {
  const t = useCopy(commonCopy);
  const { seconds } = useDurations();
  return useCallback(
    (problem) =>
      problem.why === 'wait'
        ? t('common.problem.wait', { time: seconds(problem.seconds ?? 10) })
        : t(`common.problem.${problem.why}`),
    [t, seconds],
  );
};
