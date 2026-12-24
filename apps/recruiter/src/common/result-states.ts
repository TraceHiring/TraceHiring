// The words for the two neutral states of a result (specs/m3b-candidate-experience.md W1-1, W1-12, ruling W2-2).
// Neither is a judgement: no score, no cutoff mark, nothing about integrity, and never a reason or filter for an
// action on several candidates (rules 1, 2 and 6).
import { formatTime } from './format';

/** Promises no later score: a test version published before M5 can score speech is never scored (W2-14). */
export const NOT_SCORED_TEXT = 'Not scored: this test has spoken answers';

const WITHDRAWN = 'Withdrawn by the candidate';
/** With the time when the api names one (it withholds a score only beside a time, W2-10). */
export const withdrawnText = (at: string | null): string =>
  at === null ? WITHDRAWN : `${WITHDRAWN}, ${formatTime(at)}`;

/**
 * The status cell of an invitation list (ruling W2-5): the withdrawal and its time whenever there is one, after the
 * status where that says something else. A status of `withdrawn` says the same, so it is not said twice.
 */
export const invitationStatusText = (
  label: string,
  status: string,
  withdrawnAt: string | null,
): string => {
  if (withdrawnAt === null) return label;
  const withdrawn = withdrawnText(withdrawnAt);
  return status === 'withdrawn' ? withdrawn : `${label} · ${withdrawn}`;
};
