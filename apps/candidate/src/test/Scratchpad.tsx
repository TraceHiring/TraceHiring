// The candidate's notes (specs/m3b-candidate-experience.md B-23, Q49): text beside the questions that is kept with the test and is
// never an answer. Like an answer it is not offered to a browser vendor's spelling service.
import { useId, useState } from 'react';
import { useCopy } from '../i18n/language';
import { ui } from '../ui';
import { testCopy } from './copy';
import styles from './Test.module.css';

export const NOTES_MAX_CHARS = 10_000;

interface Props {
  value: string;
  disabled: boolean;
  onChange(next: string): void;
}

export function Scratchpad({ value, disabled, onChange }: Props) {
  const t = useCopy(testCopy);
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div>
      <button
        type="button"
        className={ui.secondary}
        aria-expanded={open}
        aria-controls={open ? `${id}-panel` : undefined}
        onClick={() => setOpen(!open)}
      >
        {t(open ? 'test.notes.close' : 'test.notes.open')}
      </button>
      {open ? (
        <div id={`${id}-panel`} className={styles.panel}>
          <div className={ui.field}>
            <label htmlFor={id} className={ui.label}>
              {t('test.notes.label')}
            </label>
            <span id={`${id}-about`} className={ui.muted}>
              {t('test.notes.about')}
            </span>
            <textarea
              id={id}
              data-testid="notes"
              className={styles.textarea}
              value={value}
              maxLength={NOTES_MAX_CHARS}
              rows={6}
              disabled={disabled}
              spellCheck={false}
              autoComplete="off"
              aria-describedby={`${id}-about ${id}-count`}
              onFocus={(e) => e.currentTarget.scrollIntoView({ block: 'nearest' })}
              onChange={(e) => onChange(e.target.value)}
            />
            <span id={`${id}-count`} className={ui.muted}>
              {t('test.chars', { n: value.length, max: NOTES_MAX_CHARS })}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
