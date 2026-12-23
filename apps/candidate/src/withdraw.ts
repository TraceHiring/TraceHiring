// What the answer to a withdrawal means (specs/m3b-candidate-experience.md B-27, §3.6, E17; the table in
// docs/progress/m3b-wave3-preflight.md). The dialog has the words; this decides between them. It is never told that a request
// "did not work" while one may stand.
import type { ApiFailure } from './api';

export type WithdrawOutcome =
  /** Recorded: the app has ended everything and shows the withdrawn screen; the dialog is gone. */
  | { kind: 'done' }
  /** 503: the request stands at the edge and is tried again. Asking again is right and changes nothing. */
  | { kind: 'kept' }
  /** Nothing was heard: it may not have arrived. Tried again only while the dialog is open. */
  | { kind: 'offline' }
  /** The test runs, and it is withdrawn from on its own page. Nothing was withdrawn. */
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
      return { kind: 'done' };
    case 'unavailable':
      return { kind: 'kept' };
    case 'network':
    case 'unexpected':
      return { kind: 'offline' };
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
