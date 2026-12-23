// The current section's header on a v2 test screen (R5-9, R5-24, R5-59 e, R5-66 c, g): its name, its own timer
// (the server's `deadlineAt` through the server-clock offset), its rules (order, paste, drop) and "Finish this
// section" with a confirm that says finishing is final. Neutral copy only: a closed section is never worded as
// suspicion. Expiry is handled by the screen, not here (the deadline may pass while another section is shown).
import { useCopy } from '../i18n/language';
import { ui } from '../ui';
import { formatRemaining, remainingMs, useNow } from './clock';
import { testCopy } from './copy';
import type { SectionInfo } from './sections';
import styles from './Test.module.css';

interface SectionTimerProps {
  deadlineAtMs: number;
  offsetMs: number;
  standsAtMs: number | null;
}

function SectionTimer({ deadlineAtMs, offsetMs, standsAtMs }: SectionTimerProps) {
  const t = useCopy(testCopy);
  const now = useNow();
  const left =
    standsAtMs === null
      ? remainingMs(deadlineAtMs, offsetMs, now)
      : Math.max(0, deadlineAtMs - standsAtMs);
  return (
    <div className={styles.timer}>
      <span className={styles.timerLabel}>{t('test.sectionTimeLeft')}</span>
      <span role="timer" className={styles.sectionTimerValue} data-testid="section-timer">
        {formatRemaining(left)}
      </span>
    </div>
  );
}

interface Props {
  section: SectionInfo;
  of: number;
  offsetMs: number;
  /** M3a (W2-11): the server time the section's clock stands at while the test is paused. */
  standsAtMs: number | null;
  /** Whether "Finish this section" is offered (an open section of a test with more than one). */
  canFinish: boolean;
  confirming: boolean;
  onAsk(): void;
  onConfirm(): void;
  onCancel(): void;
}

export function SectionBar(props: Props) {
  const { section, of, offsetMs, standsAtMs, canFinish, confirming } = props;
  const t = useCopy(testCopy);
  const open = section.state === 'open';
  return (
    <div className={styles.section}>
      <div className={styles.bar}>
        <p className={styles.sectionTitle}>
          {t('test.section', { n: section.index + 1, of, title: section.title })}
        </p>
        {open && section.deadlineAtMs !== undefined ? (
          <SectionTimer
            deadlineAtMs={section.deadlineAtMs}
            offsetMs={offsetMs}
            standsAtMs={standsAtMs}
          />
        ) : null}
      </div>
      {open ? (
        <ul className={ui.list}>
          {section.navigation === 'forward_only' ? <li>{t('test.forwardOnly')}</li> : null}
          {section.spoken === true ? <li>{t('test.voiceSection')}</li> : null}
          {section.pasteRule === 'blocked' ? <li>{t('test.pasteBlocked')}</li> : null}
          {section.pasteRule === 'allowed_logged' ? <li>{t('test.pasteAllowed')}</li> : null}
          {section.pasteRule !== undefined ? <li>{t('test.dropBlocked')}</li> : null}
        </ul>
      ) : (
        <p className={ui.text}>
          {section.state === 'closed' ? t('test.sectionClosed') : t('test.sectionNotOpen')}
        </p>
      )}
      {open && canFinish ? (
        confirming ? (
          <div className={styles.confirm}>
            <h2 className={ui.h2}>{t('test.finishTitle')}</h2>
            <p className={ui.text}>{t('test.finishBody')}</p>
            <div className={ui.actions}>
              <button type="button" className={ui.button} onClick={props.onConfirm}>
                {t('test.finishConfirm')}
              </button>
              <button type="button" className={ui.secondary} onClick={props.onCancel}>
                {t('test.finishCancel')}
              </button>
            </div>
          </div>
        ) : (
          <div className={ui.actions}>
            <button type="button" className={ui.secondary} onClick={props.onAsk}>
              {t('test.finishSection')}
            </button>
          </div>
        )
      ) : null}
    </div>
  );
}
