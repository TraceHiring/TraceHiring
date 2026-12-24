// The shell of the two result cards (specs/d1-demo-slice.md §6.1), so that width, height and visual weight are identical by
// construction. It knows neither result (rule 1).
import { useId, type ReactNode } from 'react';
import type { PollSnapshot } from '../common/poller';
import styles from './Report.module.css';

export function CardShell({
  region,
  title,
  children,
}: {
  region: 'quality-card' | 'integrity-card';
  title: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={styles.card} data-region={region} aria-labelledby={id}>
      <h3 id={id} className={styles.overline}>
        {title}
      </h3>
      {children}
    </section>
  );
}

/** The wait and retry lines shared by both cards. */
export function Waiting<T>({
  snapshot,
  pendingText,
}: {
  snapshot: PollSnapshot<T>;
  pendingText: string;
}) {
  const { state, slow } = snapshot;
  return (
    <>
      <p className={styles.headline} data-headline role="status">
        {state.kind === 'loading' ? 'Loading...' : state.kind === 'unavailable' ? '-' : pendingText}
      </p>
      {state.kind === 'unavailable' && (
        <p className={styles.note}>Not available right now. Retrying.</p>
      )}
      {slow && <p className={styles.note}>Taking longer than usual</p>}
    </>
  );
}
