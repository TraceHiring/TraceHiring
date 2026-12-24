// The time of the open section (R5-9, R5-24), next to the time of the whole test: its answers lock when it is over, so it is said
// aloud too, politely and at the same moments (specs/m3b-candidate-experience.md §4.6; M3B-REV-6). The end itself is the
// screen's to handle, not this file's (the deadline may pass while another section is shown).
import { useState } from 'react';
import { useCopy } from '../i18n/language';
import { pageNow } from '../page-clock';
import { ui } from '../ui';
import { ANNOUNCED_AT_MS, announcementFor, formatRemaining, remainingMs, useNow } from './clock';
import { testCopy } from './copy';
import styles from './Test.module.css';

interface Props {
  deadlineAtMs: number;
  /** A section that ends with the test: the test's timer says it. */
  testDeadlineAtMs: number;
  offsetMs: number;
  /** M3a (W2-11): the server time the section's clock stands at while the test is paused; it says nothing then. */
  standsAtMs: number | null;
}

/** One per section: its `key` is the section's id. */
export function SectionTimer({ deadlineAtMs, testDeadlineAtMs, offsetMs, standsAtMs }: Props) {
  const t = useCopy(testCopy);
  const now = useNow();
  const leftAt = (nowMs: number) =>
    standsAtMs === null
      ? remainingMs(deadlineAtMs, offsetMs, nowMs)
      : Math.max(0, deadlineAtMs - standsAtMs);
  const left = leftAt(now);
  /**
   * What was left when the section was first shown: "10 minutes left" is not said of one that has seven. By the clock itself: on
   * a first render `now` can be an old reading.
   */
  const [from] = useState(() => leftAt(pageNow()));
  const due = standsAtMs === null && deadlineAtMs < testDeadlineAtMs ? announcementFor(left) : null;
  const said = due !== null && ANNOUNCED_AT_MS[due] < from ? due : null;
  return (
    <div className={styles.timer}>
      <span className={styles.timerLabel}>{t('test.sectionTimeLeft')}</span>
      <span role="timer" className={styles.sectionTimerValue} data-testid="section-timer">
        {formatRemaining(left)}
      </span>
      <span className={ui.srOnly} aria-live="polite" data-testid="section-time-said">
        {said === null ? '' : t(`test.announce.section.${said}`)}
      </span>
    </div>
  );
}
