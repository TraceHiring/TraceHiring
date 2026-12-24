// What stands around every step (specs/m3b-candidate-experience.md B-5, B-25, B-33): the name, the language switch, the help button
// and the version. The switch and the button are in the same place and order on every screen (WCAG 3.2.6). The help panel
// opens right below them; closing it takes the focus back to the button.
import { useEffect, useRef, type ReactNode } from 'react';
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

/** Where the skip link goes: the heading of the question (Test.tsx). By script: a fragment in the address is a link's (W2-17). */
export const QUESTION_ID = 'question';

interface ShellProps {
  children: ReactNode;
  /** The open help panel, or null. */
  help: ReactNode | null;
  onHelp(open: boolean): void;
  /** Only the test has a question to skip to. */
  skip: boolean;
}

const HELP_ID = 'help';

export function Shell({ children, help, onHelp, skip }: ShellProps) {
  const t = useCopy(commonCopy);
  const helpButton = useRef<HTMLButtonElement>(null);
  const open = help !== null;
  const wasOpen = useRef(open);
  useEffect(() => {
    // Not when the step itself moved on: its heading has the focus then.
    const focus = document.activeElement;
    if (wasOpen.current && !open && (focus === null || focus === document.body))
      helpButton.current?.focus();
    wasOpen.current = open;
  }, [open]);
  return (
    <div className={styles.shell}>
      {skip ? (
        <button
          type="button"
          className={styles.skip}
          onClick={() => document.getElementById(QUESTION_ID)?.focus()}
        >
          {t('common.skip')}
        </button>
      ) : null}
      <header className={styles.header}>
        <p className={styles.brand}>{PRODUCT_NAME}</p>
        <LanguageSwitch />
        <button
          ref={helpButton}
          type="button"
          className={styles.help}
          aria-expanded={open}
          aria-controls={open ? HELP_ID : undefined}
          onClick={() => onHelp(!open)}
        >
          {t('common.help')}
        </button>
      </header>
      {open ? (
        <div id={HELP_ID} className={styles.panel}>
          {help}
        </div>
      ) : null}
      <main className={styles.page}>{children}</main>
      <footer className={styles.footer}>
        <p className={styles.version}>{t('common.version', { version: APP_VERSION })}</p>
      </footer>
    </div>
  );
}
