// The test timer (specs/d1-demo-slice.md §4.7): the server's deadline read through the server clock offset. The
// visible clock is not a live region; a separate polite region speaks only at 10, 5 and 1 minutes and 30 seconds.
// At zero it calls `onExpire` (the screen then flushes and submits; the alarm is the backstop), and again when the
// deadline or the offset changed and the time is still over: the page may have gone back to work in between (W2-18).
import { useEffect, useEffectEvent } from 'react';
import { COPY } from '../copy';
import { ui } from '../ui';
import { announcementFor, formatRemaining, remainingMs, useNow } from './clock';
import styles from './Test.module.css';

interface Props {
  deadlineAtMs: number;
  offsetMs: number;
  /** M3a (W2-11): the server time the clock stands at while the test is paused; it neither ends nor speaks then. */
  standsAtMs: number | null;
  onExpire(): void;
}

export function Timer({ deadlineAtMs, offsetMs, standsAtMs, onExpire }: Props) {
  const now = useNow();
  const stands = standsAtMs !== null;
  const left = stands
    ? Math.max(0, deadlineAtMs - standsAtMs)
    : remainingMs(deadlineAtMs, offsetMs, now);
  const expired = !stands && left <= 0;
  const expire = useEffectEvent(() => onExpire());
  useEffect(() => {
    if (expired) expire();
  }, [expired, offsetMs, deadlineAtMs]);

  return (
    <div className={styles.timer}>
      <span className={styles.timerLabel}>{COPY.test.timeLeft}</span>
      <span role="timer" className={styles.timerValue} data-testid="timer">
        {formatRemaining(left)}
      </span>
      <span className={ui.srOnly} aria-live="polite">
        {stands ? '' : announcementFor(left)}
      </span>
    </div>
  );
}
