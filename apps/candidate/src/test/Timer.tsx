// The test timer (specs/d1-demo-slice.md §4.7): the server's deadline read through the server clock offset. The
// visible clock is not a live region; a separate polite region speaks only at 10, 5 and 1 minutes and 30 seconds.
// At zero it calls `onExpire` (the screen then flushes and submits; the alarm is the backstop), and again when the
// deadline or the offset changed and the time is still over: the page may have gone back to work in between (W2-18).
import { useEffect, useEffectEvent } from 'react';
import { useCopy, useDurations } from '../i18n/language';
import { ui } from '../ui';
import { announcementFor, formatRemaining, remainingMs, useNow } from './clock';
import { testCopy } from './copy';
import styles from './Test.module.css';

interface Props {
  deadlineAtMs: number;
  offsetMs: number;
  /** M3a (W2-11): the server time the clock stands at while the test is paused; it neither ends nor speaks then. */
  standsAtMs: number | null;
  onExpire(): void;
}

export function Timer({ deadlineAtMs, offsetMs, standsAtMs, onExpire }: Props) {
  const t = useCopy(testCopy);
  const now = useNow();
  const stands = standsAtMs !== null;
  const left = stands
    ? Math.max(0, deadlineAtMs - standsAtMs)
    : remainingMs(deadlineAtMs, offsetMs, now);
  const expired = !stands && left <= 0;
  const said = stands ? null : announcementFor(left);
  const expire = useEffectEvent(() => onExpire());
  useEffect(() => {
    if (expired) expire();
  }, [expired, offsetMs, deadlineAtMs]);

  return (
    <div className={styles.timer}>
      <span className={styles.timerLabel}>{t('test.timeLeft')}</span>
      <span role="timer" className={styles.timerValue} data-testid="timer">
        {formatRemaining(left)}
      </span>
      <span className={ui.srOnly} aria-live="polite">
        {said === null ? '' : t(`test.announce.${said}`)}
      </span>
    </div>
  );
}

/** M3b B-12: how much of the time is the candidate's extra time; it is in the deadline already. */
export function ExtraTime({ extraSeconds = 0 }: { extraSeconds?: number | undefined }) {
  const t = useCopy(testCopy);
  const { minutes, seconds } = useDurations();
  if (extraSeconds <= 0) return null;
  const time = extraSeconds < 60 ? seconds(extraSeconds) : minutes(Math.round(extraSeconds / 60));
  return <p className={ui.muted}>{t('test.extraTime', { time })}</p>;
}
