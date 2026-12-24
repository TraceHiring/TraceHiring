// What a refused call of a lobby step means for the page (specs/m3b-candidate-experience.md §3.1, W2-7; the table in
// docs/progress/m3b-wave3-preflight.md): another screen, or a problem that the step says in words and lets the candidate
// solve. One place, so every step treats the same answer the same way.
import { isOffline, type ApiFailure } from './api';
import type { Action } from './flow';

/** A problem the step shows; the candidate can try again there. `useProblemText` has the words. */
export type Problem =
  | { why: 'network' | 'generic' | 'changed' | 'outsideWindow' | 'notReady' | 'parts' }
  | { why: 'wait'; seconds?: number | undefined };

export type Refusal = { go: Action } | { problem: Problem };

export const refusalOf = (f: ApiFailure): Refusal => {
  switch (f.code) {
    case 'not_eligible':
      return { go: { type: 'blocked' } };
    // It was asked for before, on this page or another one, and it stands (W0-14).
    case 'withdrawn':
      return { go: { type: 'withdrawn', pending: false } };
    case 'link_expired':
      return { go: { type: 'unavailable', why: 'expired' } };
    case 'link_revoked':
      return { go: { type: 'unavailable', why: 'revoked' } };
    case 'invalid_link':
      return { go: { type: 'unavailable', why: 'invalid' } };
    // This page's login is over, or the test started on another page: the link and a new code lead to the right screen.
    case 'closed':
    case 'lobby_closed':
    case 'step_required':
    case 'superseded':
    case 'token_invalid':
    case 'token_expired':
      return { go: { type: 'error', why: 'step' } };
    case 'conflict':
      return { problem: { why: 'changed' } };
    // The employer has not completed its details (E25).
    case 'notice_unavailable':
      return { problem: { why: 'notReady' } };
    case 'outside_start_window':
      return { problem: { why: 'outsideWindow' } };
    default:
      if (f.status === 429) return { problem: { why: 'wait', seconds: f.retryAfterSeconds } };
      return { problem: { why: isOffline(f) ? 'network' : 'generic' } };
  }
};
