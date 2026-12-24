// How long this device keeps what was never delivered (specs/m3b-candidate-experience.md B-14, B-21; M3a R3 SEC2-2): the longest
// session token (5 h), the credit (30 min) and the settle window (15 min), rounded up. One constant for the events and
// the recordings.
export const STALE_AFTER_MS = 6 * 60 * 60_000;
/** What is stamped further ahead than this was stored under a wrong clock: its age is not known, and it goes too. */
export const AHEAD_MS = 5 * 60_000;

/**
 * Whether a session's store goes, by its newest stamp. `isOwn`: the session that this tab has stored. Its store stays whatever its
 * stamp is ahead: a clock that was fast and is set right during a test must cost nobody an answer (M3B-REV-21).
 */
export const isStale = (touched: number, now: number, isOwn: boolean): boolean => {
  const age = now - touched;
  return age > STALE_AFTER_MS || (age < -AHEAD_MS && !isOwn);
};
