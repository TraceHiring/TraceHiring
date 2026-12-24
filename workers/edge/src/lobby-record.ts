// What the InviteOtpDO keeps about a candidate's lobby (specs/m3b-candidate-experience.md B-10, B-43, §3.6; W0-14). The lead
// fixes the shape and the methods here in Wave 0; stream D1 builds them in otp-core.ts and otp-do.ts, stream D4 reads them
// from the portal and photo routes. Never an accommodation kind, an answer or an address: ids, flags and times only.
import type { CandidateErrorCode } from '@trace/shared/contracts/candidate';
import type { AccommodationFlags } from '@trace/shared/contracts/m3b';
import type { GateResult } from './otp-core.js';

/** The key in `ctx.storage.kv`. One record per invitation; absent means EMPTY_LOBBY_RECORD. */
export const LOBBY_RECORD_KEY = 'lobby:record';

export interface LobbyRecord {
  v: 1;
  /**
   * The three flags of the declaration, once api stored it. Cleared when the SessionDO acknowledged the first start (which
   * pinned them), when the invitation is revoked or blocked, and at withdrawal; never because a link expired (W2-9). A start
   * that failed keeps them for the next try.
   */
  flags: AccommodationFlags | null;
  /** The declaration was made: stays true after `flags` is cleared, so `next` does not go back to the device check (B-43). */
  declared: boolean;
  /**
   * The flags of a declaration sent to api whose answer has not come back. If the edge or api fell over in between, api may
   * have stored it: a lobby answer with `accommodationsDeclared: true` then confirms these, so a candidate who said
   * "no camera" is never asked for one because an answer was lost.
   */
  proposed: { declarationId: string; flags: AccommodationFlags } | null;
  withdrawal: LobbyWithdrawal | null;
}

export interface LobbyWithdrawal {
  /** Epoch ms of the candidate's confirmed request. */
  at: number;
  /**
   * `pending`: api has not committed it yet, and the object's alarm repeats it (W0-14): each try asks api's `portalMint`
   * (purpose `status`) for a fresh token with a nonce nobody keeps, then calls `consentWithdraw` with it. No token is stored,
   * so neither its age nor a key rotation can lose a withdrawal.
   * `refused`: api gave a final answer other than success. The alarm stops, `withdrawal.unrecorded` is logged with ids only
   * for an operator, and the record stays.
   */
  state: 'pending' | 'recorded' | 'refused';
  /** Failed tries so far, for the alarm's backoff. */
  attempts: number;
  /**
   * The session object holds the mark that no test may start (W1-18), so this request can no longer be answered `conflict`:
   * the status page shows a pending one only then (W2-6).
   */
  marked?: boolean;
}

export const EMPTY_LOBBY_RECORD: Readonly<LobbyRecord> = Object.freeze({
  v: 1,
  flags: null,
  declared: false,
  proposed: null,
  withdrawal: null,
});

/**
 * The InviteOtpDO's methods over the record, next to its OTP ones (`OtpApi`). **While `withdrawal` is set, every lobby route
 * (notice, consent, declaration, photo, netcheck, start) answers 409 `withdrawn`, and an OTP with purpose `lobby` is refused
 * the same way**: Postgres may still say `otp_verified`, and a page that believed it would open the camera again.
 */
export interface LobbyRecordApi {
  lobbyRecord(): Promise<LobbyRecord>;
  /**
   * Before the call to api. A second one with the same id keeps the first flags (a replay with other kinds changes nothing in
   * the database either); one with another id replaces a proposal that api refused. False once a withdrawal stands.
   */
  proposeDeclaration(declarationId: string, flags: AccommodationFlags): Promise<boolean>;
  /**
   * api stored it (its answer, or `accommodationsDeclared` in a later lobby answer): the proposed flags become the record's,
   * and are what is answered. Without a proposal nothing changes and the answer is the record's flags.
   * `declarationId`: the one api answered, when it is known; else, of several unanswered ones, the union of their flags.
   */
  confirmDeclaration(declarationId?: string): Promise<AccommodationFlags | null>;
  /** api refused it for good. Not after a transient failure (503, a dead token): that one may have been stored. */
  dropProposal(declarationId: string): Promise<void>;
  /** The SessionDO acknowledged the first start, or the invitation reached a terminal status (never on a link that expired). */
  clearFlags(): Promise<void>;
  /**
   * A withdrawal from the lobby or the status page (§3.6, W1-18): stores it, asks the session object what exists, then tells api
   * with the request's own token. What is missing after that the alarm repeats. A repeated call changes nothing.
   */
  withdraw(token: string): Promise<WithdrawAnswer>;
  /** The `netcheck` bucket: 3 in 10 minutes. */
  netcheck(): Promise<GateResult>;
}

/**
 * `pending`: whether Postgres has yet to learn of it. `error`: it did not go through now: `conflict` for a running test, which is
 * withdrawn from with its own token (with two requests at once the alarm may look once more before it lets this one go); any
 * other code says that the alarm goes on trying and that asking again is right (L8).
 */
export type WithdrawAnswer = { pending: boolean } | { error: CandidateErrorCode };

/** What `SessionDO.withdrawBeforeStart()` answers (SR3-7): the edge picks the path from it, never from Postgres. */
export type WithdrawBeforeStart =
  | { session: 'none' } // the tombstone is written: every later start() refuses
  | { session: 'in_progress' } // 409 `conflict`: the page uses its session token
  /**
   * Finished, settling or suspended: the after-end path. It needs a **portal** token: the database refuses `after_end` under a
   * lobby one, so the InviteOtpDO first asks `portalMint` (purpose `status`) for a fresh one.
   */
  | { session: 'over' };
