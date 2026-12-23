// The words for the two neutral states of a result (specs/m3b-candidate-experience.md W1-1, W1-12, ruling W2-2).
// Neither is a judgement: no score, no cutoff mark, nothing about integrity, and never a reason or filter for an
// action on several candidates (rules 1, 2 and 6).
import { formatTime } from './format';

/** M5 scores speech and takes this state away. */
export const NOT_SCORED_TEXT =
  'Not ready: this test has spoken answers, which cannot be scored yet';

export const withdrawnText = (at: string): string =>
  `Withdrawn by the candidate, ${formatTime(at)}`;
