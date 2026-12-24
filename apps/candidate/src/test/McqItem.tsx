// A multiple-choice answer (specs/d1-demo-slice.md §4.4): one radio group; each change is one `answer.choice` event,
// and "Clear my choice" sends `option: null`.
import { useCopy } from '../i18n/language';
import { ui } from '../ui';
import { testCopy } from './copy';
import styles from './Test.module.css';

interface Props {
  position: number;
  options: { id: string; label: string }[];
  choice: string | null;
  /** The language of the options, which is the test's and not the page's (WCAG 3.1.2). */
  lang?: string | undefined;
  disabled: boolean;
  onChoose(option: string | null): void;
}

export function McqItem({ position, options, choice, lang, disabled, onChoose }: Props) {
  const t = useCopy(testCopy);
  return (
    <fieldset className={styles.fieldset} disabled={disabled}>
      <legend className={ui.label}>{t('test.chooseOne')}</legend>
      {options.map((option) => (
        <label key={option.id} className={styles.option}>
          <input
            type="radio"
            name={`item-${position}`}
            value={option.id}
            checked={choice === option.id}
            onChange={() => onChoose(option.id)}
          />
          <span lang={lang}>{option.label}</span>
        </label>
      ))}
      <div className={ui.actions}>
        <button
          type="button"
          className={ui.secondary}
          onClick={() => onChoose(null)}
          disabled={disabled || choice === null}
        >
          {t('test.clearChoice')}
        </button>
      </div>
    </fieldset>
  );
}
