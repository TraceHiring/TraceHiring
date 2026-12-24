// The full-screen reminder on the screen (specs/m3b-candidate-experience.md B-26): an offer, never a warning.
import { useCopy } from '../i18n/language';
import { ui } from '../ui';
import { testCopy } from './copy';
import styles from './Test.module.css';

export function Nudge({ onReturn, onClose }: { onReturn(): void; onClose(): void }) {
  const t = useCopy(testCopy);
  return (
    <div role="status" className={styles.confirm} data-testid="nudge">
      <p className={ui.label}>{t('test.nudge.title')}</p>
      <p className={ui.text}>{t('test.nudge.body')}</p>
      <div className={ui.actions}>
        <button type="button" className={ui.button} onClick={onReturn}>
          {t('test.fullscreen')}
        </button>
        <button type="button" className={ui.secondary} onClick={onClose}>
          {t('test.nudge.stay')}
        </button>
      </div>
    </div>
  );
}
