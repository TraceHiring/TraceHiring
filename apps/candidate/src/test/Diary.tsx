// "Something happened?" (specs/m3b-candidate-experience.md B-24): one tap tells of an interruption, from the candidate's side. Three
// kinds and no free text. It stays usable while the test is paused: that is when the power has just come back.
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
import { useEffect, useId, useRef, useState } from 'react';
import { useCopy } from '../i18n/language';
import { Status, ui } from '../ui';
import { testCopy } from './copy';
import styles from './Test.module.css';

export type DiaryEntry = Extract<ClientEventV3, { kind: 'diary.entry' }>['entry'];
const ENTRIES = [
  'someone_entered',
  'power_or_network',
  'stepped_away',
] as const satisfies readonly DiaryEntry[];

export function Diary({ onEntry }: { onEntry(entry: DiaryEntry): void }) {
  const t = useCopy(testCopy);
  const [open, setOpen] = useState(false);
  const [noted, setNoted] = useState<DiaryEntry | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  const id = useId();
  // The button that was pressed goes away with the menu: the focus goes back to where it was opened.
  useEffect(() => {
    const active = document.activeElement;
    if (wasOpen.current && !open && (active === null || active === document.body))
      opener.current?.focus();
    wasOpen.current = open;
  }, [open]);
  return (
    <div>
      <button
        ref={opener}
        type="button"
        className={ui.secondary}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          setNoted(null);
          setOpen(!open);
        }}
      >
        {t(open ? 'test.diary.close' : 'test.diary.open')}
      </button>
      {open ? (
        <div id={id} className={styles.panel}>
          <p className={ui.text}>{t('test.diary.about')}</p>
          <div className={ui.actions}>
            {ENTRIES.map((entry) => (
              <button
                key={entry}
                type="button"
                className={ui.secondary}
                onClick={() => {
                  onEntry(entry);
                  setNoted(entry);
                  setOpen(false);
                }}
              >
                {t(`test.diary.${entry}`)}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <Status
        message={noted === null ? '' : t('test.diary.noted', { what: t(`test.diary.${noted}`) })}
      />
    </div>
  );
}
