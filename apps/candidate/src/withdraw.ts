// What the answer to a withdrawal means (specs/m3b-candidate-experience.md B-27, §3.6, E17; the table in
// docs/progress/m3b-wave3-preflight.md). The dialog has the words; this decides between them. It is never told that a request
// "did not work" while one may stand, nor that one is kept when nobody knows.
import type { ApiFailure } from './api';

export type WithdrawOutcome =
  /** Recorded: the app has ended everything and shows the withdrawn screen; the dialog is gone. */
  | { kind: 'done' }
  /**
   * No clear answer, a 503 included: the request may stand at the edge and may never have arrived. The dialog says that it could
   * not be confirmed, asks to keep the page open, and asks again while it is open; a second request changes nothing.
   */
  | { kind: 'unconfirmed' }
  /**
   * The test runs, on this device or another, and is withdrawn from on its own page. Nothing was withdrawn. The candidate may be at
   * "Start test" of that very test, so the words fit both.
   */
  | { kind: 'running' }
  | { kind: 'wait'; seconds: number | undefined }
  /** This login is over, or the test ended meanwhile: the status page and its code lead on. */
  | { kind: 'newCode' }
  /** An answer nobody foresaw. */
  | { kind: 'again' };

export const withdrawOutcome = (f: ApiFailure): WithdrawOutcome => {
  switch (f.code) {
    // Withdrawn before, here or on another page: it stands.
    case 'withdrawn':
    case 'unavailable':
      return { kind: 'done' };
    case 'network':
    case 'unexpected':
      return { kind: 'unconfirmed' };
    // On the session route: another page has taken the test over.
    case 'conflict':
      return { kind: 'running' };
    case 'closed':
    case 'suspended':
    case 'superseded':
    case 'token_invalid':
    case 'token_expired':
    case 'step_required':
    case 'link_expired':
    case 'link_revoked':
      return { kind: 'newCode' };
    default:
      return f.status === 429 ? { kind: 'wait', seconds: f.retryAfterSeconds } : { kind: 'again' };
  }
};
