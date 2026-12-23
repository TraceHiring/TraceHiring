// What stands around every step (specs/m3b-candidate-experience.md B-5): the name, the language switch and the version. The
// switch is in the same place on every screen.
import type { ReactNode } from 'react';
import styles from './Shell.module.css';
import { commonCopy } from './i18n/common';
import { LANGUAGES } from './i18n/define';
import { useCopy, useLanguage } from './i18n/language';
import { APP_VERSION } from './version';

export const PRODUCT_NAME = 'Trace';

/** Each language is named in its own words, so somebody who reads no English finds theirs. */
function LanguageSwitch() {
  const t = useCopy(commonCopy);
  const { language, choose } = useLanguage();
  return (
    <div role="group" aria-label={t('common.language.label')} className={styles.languages}>
      {LANGUAGES.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          className={styles.language}
          aria-pressed={l === language}
          onClick={() => choose(l)}
        >
          {t(`common.language.${l}`)}
        </button>
      ))}
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const t = useCopy(commonCopy);
  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <p className={styles.brand}>{PRODUCT_NAME}</p>
        <LanguageSwitch />
      </header>
      <main className={styles.page}>{children}</main>
      <footer className={styles.footer}>
        <p className={styles.version}>{t('common.version', { version: APP_VERSION })}</p>
      </footer>
    </div>
  );
}
