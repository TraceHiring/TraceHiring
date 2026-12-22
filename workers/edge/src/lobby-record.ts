// What the InviteOtpDO keeps about a candidate's lobby (specs/m3b-candidate-experience.md B-10, B-43, §3.6; W0-14). The lead
// fixes the shape and the methods here in Wave 0; stream D1 builds them in otp-core.ts and otp-do.ts, stream D4 reads them
// from the portal and photo routes. Never an accommodation kind, an answer or an address: ids, flags and times only.
import type { AccommodationFlags } from '@trace/shared/contracts/m3b';
import type { GateResult } from './otp-core.js';

/** The key in `ctx.storage.kv`. One record per invitation; absent means EMPTY_LOBBY_RECORD. */
export const LOBBY_RECORD_KEY = 'lobby:record';

export interface LobbyRecord {
  v: 1;
  /**
   * The three flags of the declaration, once api stored it. Cleared when the SessionDO acknowledged the first start (which
   * pinned them), at the invitation's expiry and at withdrawal; a start that failed keeps them for the next try.
   */
  flags: AccommodationFlags | null;
  /** The declaration was made: stays true after `flags` is cleared, so `next` does not go back to the device check (B-43). */
  declared: boolean;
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
}

export const EMPTY_LOBBY_RECORD: Readonly<LobbyRecord> = Object.freeze({
  v: 1,
  flags: null,
  declared: false,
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
   * After api stored the declaration. The first flags stay: a replay with other kinds changes nothing in the database either,
   * so the answer is what is kept, not what was sent. Null once a withdrawal stands.
   */
  putDeclaration(flags: AccommodationFlags): Promise<AccommodationFlags | null>;
  /** The SessionDO acknowledged the first start, or the invitation expired. */
  clearFlags(): Promise<void>;
  /**
   * Step 2 of a lobby withdrawal (§3.6), after `SessionDO.withdrawBeforeStart()` said that no session exists: stores the
   * withdrawal, then tries it with the request's own token. `pending` is true when api did not commit it yet. A repeated call
   * changes nothing.
   */
  withdraw(token: string): Promise<{ pending: boolean }>;
  /** The `netcheck` bucket: 3 in 10 minutes. */
  netcheck(): Promise<GateResult>;
}

/** What `SessionDO.withdrawBeforeStart()` answers (SR3-7): the edge picks the path from it, never from Postgres. */
export type WithdrawBeforeStart =
  | { session: 'none' } // the tombstone is written: every later start() refuses
  | { session: 'in_progress' } // 409 `conflict`: the page uses its session token
  | { session: 'over' }; // finished, settling or suspended: the after-end path
