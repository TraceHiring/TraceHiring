// The InviteOtpDO logic (specs/d1-demo-slice.md §4.2, §4.3, §4.8 RT-6). One object per invitation
// (`idFromName(invitation_id)`, never an IP, Q47). It issues a 6-digit code valid 10 minutes, stored salted-hashed;
// a new challenge replaces the old; resend after 30 s and at most 3 codes per 10 minutes; the 5th wrong code since the
// last success or the end of the last lock, whichever code it was for, locks for 15 minutes (counted per invitation, so
// a new code does not reset it, SEC-3); the compare is constant-time. A successful verify consumes the challenge and stores the hash
// of a fresh lobby nonce, so a new login kills the previous lobby token. Lobby requests check that hash and count
// against a per-route limit here too. Storage is the object's synchronous SQLite-backed KV; every decision is made in
// one synchronous block after the async hashing, so concurrent calls cannot interleave a read and a write.
//
// M2 (specs/m2-scheduling-invites.md R5-19, R5-24): the OTP purpose (`lobby`, or `manage` for the self-reschedule
// portal) is stored in the challenge at issue, and a verify answers that stored purpose; the route mints by it, never by
// anything sent at verify. A `manage` success stores its nonce hash under its own key (`portal:nonce_hash`), so a
// manage login and a lobby login never supersede each other. The resend wait, the 3-per-10-min budget and the lock
// are shared across purposes. Portal requests check the portal nonce and count against their own per-route limits.
//
// M3b (specs/m3b-candidate-experience.md B-29, §3.6): purpose `status` mints a portal nonce too; the purpose is kept with it,
// and a route that needs `manage` refuses a `status` login. While a withdrawal stands in the lobby record (lobby-core.ts),
// every lobby request but the withdrawal's own, a lobby code and a photo slot are refused `withdrawn`, whatever Postgres says.
import type { OtpPurpose, PortalPurpose } from '@trace/shared/contracts/candidate';
import type { AccommodationFlags } from '@trace/shared/contracts/m3b';
import { base64UrlEncode, constantTimeEqual, sha256Hex } from './encoding.js';
import { flagsInForce, LobbyCore, readLobbyRecord, type LobbyCoreDeps } from './lobby-core.js';
import type { LobbyRecord, LobbyRecordApi, WithdrawAnswer } from './lobby-record.js';

export const CODE_TTL_MS = 10 * 60 * 1000;
export const RESEND_AFTER_MS = 30 * 1000;
export const ISSUE_WINDOW_MS = 10 * 60 * 1000;
export const ISSUES_PER_WINDOW = 3;
/** Wrong codes per invitation (across codes) before the lock; a right code or the end of a lock resets the count. */
export const FAILURES_BEFORE_LOCK = 5;
export const LOCK_MS = 15 * 60 * 1000;
export const PHOTO_UPLOADS_PER_SESSION = 3;
export const RATE_WINDOW_MS = 60 * 1000;

/** Per-invitation request limits per minute (§4.2): lobby steps 10/min, session start 6/min. */
export const LOBBY_LIMITS = {
  age: 10,
  notice: 10,
  consent: 10,
  photo: 10,
  start: 6,
  accommodations: 10,
  extra_time: 10,
  /** Next to its own 3 in 10 minutes (lobby-core.ts). */
  netcheck: 10,
  withdraw: 6,
} as const;
export type LobbyBucket = keyof typeof LOBBY_LIMITS;

/**
 * Per-invitation portal request limits per minute (M2 R5-24): the slot list 10/min, like a lobby step; the reschedule
 * write 6/min, like the session start (api allows one self-reschedule anyway, M2-11).
 */
export const PORTAL_LIMITS = {
  portal_slots: 10,
  portal_reschedule: 6,
  portal_status: 10,
  portal_withdraw: 6,
} as const;
export type PortalBucket = keyof typeof PORTAL_LIMITS;
/** The routes a `status` login may not call (M3b B-29): M2's own. */
const MANAGE_ONLY: ReadonlySet<PortalBucket> = new Set(['portal_slots', 'portal_reschedule']);

/** The slice of `ctx.storage.kv` this logic uses (a Map-backed fake implements it in tests). */
export interface SyncKvLike {
  get<T = unknown>(key: string): T | undefined;
  put<T>(key: string, value: T): void;
  delete(key: string): boolean;
}

interface Challenge {
  id: string;
  salt: string;
  hash: string;
  issuedAt: number;
  expiresAt: number;
  /** M2: absent on a challenge stored before M2, which is a `lobby` one. */
  purpose?: OtpPurpose;
}

interface RateWindow {
  start: number;
  n: number;
}

const K = {
  challenge: 'otp:challenge',
  issues: 'otp:issues',
  lockUntil: 'otp:lock_until',
  /** The standing lock came from wrong codes against a `status` challenge. */
  lockedStatus: 'otp:locked_status',
  failures: 'otp:failures',
  lobbyNonce: 'lobby:nonce_hash',
  portalNonce: 'portal:nonce_hash',
  /** What the portal login was for; absent is `manage` (M2). */
  portalPurpose: 'portal:purpose',
  photoUploads: 'photo:uploads',
  photosClosed: 'photo:closed',
  rate: (bucket: LobbyBucket | PortalBucket) => `rate:${bucket}`,
} as const;

/** Anything that is no known purpose is a lobby one. */
const boundPurpose = (purpose: unknown): OtpPurpose =>
  purpose === 'manage' || purpose === 'status' ? purpose : 'lobby';

export type Refusal =
  | {
      ok: false;
      error: 'otp_locked' | 'resend_too_soon' | 'rate_limited';
      retryAfterSeconds: number;
    }
  | {
      ok: false;
      error: 'otp_wrong' | 'token_invalid' | 'superseded' | 'lobby_closed' | 'withdrawn';
    };

export type IssueResult =
  | {
      ok: true;
      code: string;
      challengeId: string;
      resendAfterSeconds: number;
      expiresInSeconds: number;
    }
  | Refusal;
/**
 * `lockedNow` is set only on the wrong attempt that creates the lock (the route logs `otp.locked` once, SR-7).
 * `statusPending`: the wrong code, or the lock, met a `status` challenge. The route needs it on a link that is over, where
 * everything else reads as the link's answer and an honest candidate would take a mistyped code for the end. Only somebody
 * with the link who asked for that code can have one pending, so it tells nobody anything new. No other purpose is named.
 */
export type VerifyResult =
  | { ok: true; nonce: string; purpose: OtpPurpose }
  | ((Refusal | { ok: false; error: 'otp_locked'; retryAfterSeconds: number; lockedNow: true }) & {
      statusPending?: true;
    });
export type GateResult = { ok: true } | Refusal;
/**
 * A photo upload slot, or why not: the 3 uploads are used (`rate_limited`), the session started (`closed`), the candidate
 * withdrew, or their accommodation keeps the camera off (`conflict`, M3b B-9).
 */
export type PhotoSlot =
  | { ok: true; n: number }
  | { ok: false; error: 'rate_limited' | 'closed' | 'withdrawn' | 'conflict' };

/** `now` counts for the lobby record too; the rest of its deps are for a withdrawal's retries. */
export interface OtpCoreDeps extends LobbyCoreDeps {
  /** Epoch milliseconds (the object's own clock). */
  now?: () => number;
  /** Fills a buffer with random bytes. */
  random?: (bytes: Uint8Array) => Uint8Array;
}

const seconds = (ms: number): number => Math.max(1, Math.ceil(ms / 1000));

export class OtpCore implements LobbyRecordApi {
  readonly #kv: SyncKvLike;
  readonly #lobby: LobbyCore;
  readonly #now: () => number;
  readonly #random: (bytes: Uint8Array) => Uint8Array;

  constructor(kv: SyncKvLike, deps: OtpCoreDeps = {}) {
    this.#kv = kv;
    this.#now = deps.now ?? (() => Date.now());
    this.#lobby = new LobbyCore(kv, { ...deps, now: this.#now });
    this.#random = deps.random ?? ((bytes) => crypto.getRandomValues(bytes));
  }

  // ---- the lobby record (lobby-core.ts) -------------------------------------------------------------------------------

  lobbyRecord(): Promise<LobbyRecord> {
    return this.#lobby.lobbyRecord();
  }
  proposeDeclaration(declarationId: string, flags: AccommodationFlags): Promise<boolean> {
    return this.#lobby.proposeDeclaration(declarationId, flags);
  }
  confirmDeclaration(declarationId?: string): Promise<AccommodationFlags | null> {
    return this.#lobby.confirmDeclaration(declarationId);
  }
  dropProposal(declarationId: string): Promise<void> {
    return this.#lobby.dropProposal(declarationId);
  }
  clearFlags(): Promise<void> {
    return this.#lobby.clearFlags();
  }
  withdraw(token: string): Promise<WithdrawAnswer> {
    return this.#lobby.withdraw(token);
  }
  netcheck(): Promise<GateResult> {
    return this.#lobby.netcheck();
  }
  /** The object's one alarm: only a pending withdrawal sets it. */
  alarm(): Promise<void> {
    return this.#lobby.alarm();
  }

  #withdrawn(): boolean {
    return readLobbyRecord(this.#kv).withdrawal !== null;
  }

  /** A uniform 6-digit code (rejection sampling, no modulo bias). */
  #newCode(): string {
    const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
    for (;;) {
      const word = new DataView(this.#random(new Uint8Array(4)).buffer).getUint32(0);
      if (word < limit) return String(word % 1_000_000).padStart(6, '0');
    }
  }

  #token(bytes: number): string {
    return base64UrlEncode(this.#random(new Uint8Array(bytes)));
  }

  #locked(now: number): Refusal | null {
    const until = this.#kv.get<number>(K.lockUntil);
    if (until !== undefined && until > now) {
      return { ok: false, error: 'otp_locked', retryAfterSeconds: seconds(until - now) };
    }
    return null;
  }

  /**
   * Issues a new challenge for `purpose` (default `lobby`; the old challenge stops working, whatever its purpose), or
   * refuses with the wait. The budget is shared across purposes.
   */
  async issue(purpose: OtpPurpose = 'lobby'): Promise<IssueResult> {
    const bound = boundPurpose(purpose);
    const code = this.#newCode();
    const salt = this.#token(16);
    const id = this.#token(16);
    const hash = await sha256Hex(`${salt}:${code}`);
    // From here on, synchronous: read, decide, write.
    const now = this.#now();
    if (bound === 'lobby' && this.#withdrawn()) return { ok: false, error: 'withdrawn' };
    const locked = this.#locked(now);
    if (locked !== null) return locked;
    const issues = (this.#kv.get<number[]>(K.issues) ?? []).filter(
      (t) => t > now - ISSUE_WINDOW_MS && t <= now,
    );
    const last = issues.length > 0 ? Math.max(...issues) : undefined;
    if (last !== undefined && now - last < RESEND_AFTER_MS) {
      return {
        ok: false,
        error: 'resend_too_soon',
        retryAfterSeconds: seconds(last + RESEND_AFTER_MS - now),
      };
    }
    if (issues.length >= ISSUES_PER_WINDOW) {
      const oldest = Math.min(...issues);
      return {
        ok: false,
        error: 'rate_limited',
        retryAfterSeconds: seconds(oldest + ISSUE_WINDOW_MS - now),
      };
    }
    const challenge: Challenge = {
      id,
      salt,
      hash,
      issuedAt: now,
      expiresAt: now + CODE_TTL_MS,
      purpose: bound,
    };
    this.#kv.put(K.challenge, challenge);
    this.#kv.put(K.issues, [...issues, now]);
    return {
      ok: true,
      code,
      challengeId: id,
      resendAfterSeconds: RESEND_AFTER_MS / 1000,
      expiresInSeconds: CODE_TTL_MS / 1000,
    };
  }

  /**
   * Undoes an issue whose code could not be sent (messaging `unavailable`, SR-2): drops the challenge and gives back its
   * entry in the resend window, but only while it is still the current challenge; otherwise nothing changes.
   */
  releaseIssue(challengeId: string): void {
    const challenge = this.#kv.get<Challenge>(K.challenge);
    if (challenge === undefined || challenge.id !== challengeId) return;
    this.#kv.delete(K.challenge);
    const issues = this.#kv.get<number[]>(K.issues) ?? [];
    const at = issues.indexOf(challenge.issuedAt);
    if (at !== -1) this.#kv.put(K.issues, [...issues.slice(0, at), ...issues.slice(at + 1)]);
  }

  /**
   * Checks a code against the current challenge. A success rotates the nonce of the challenge's stored purpose and
   * returns the raw nonce with that purpose. With `allowed` (M2: the route closes `lobby` outside the lobby window), the
   * code is compared first (build-notes "B4 first reviews" c: no pending-code oracle): a wrong code is `otp_wrong` and
   * counted like any wrong code; only a correct code of another purpose answers `lobby_closed`, and it is not
   * consumed, so it still works once its purpose is allowed again.
   */
  async verify(code: string, allowed?: readonly OtpPurpose[]): Promise<VerifyResult> {
    if (typeof code !== 'string' || !/^[0-9]{6}$/.test(code))
      return { ok: false, error: 'otp_wrong' };
    const before = this.#kv.get<Challenge>(K.challenge);
    const nonce = this.#token(24);
    const nonceHash = await sha256Hex(nonce);
    const candidate = await sha256Hex(`${before?.salt ?? ''}:${code}`);
    // From here on, synchronous.
    const now = this.#now();
    const locked = this.#locked(now);
    if (locked !== null) {
      return this.#kv.get(K.lockedStatus) === true ? { ...locked, statusPending: true } : locked;
    }
    const challenge = this.#kv.get<Challenge>(K.challenge);
    if (challenge === undefined || before === undefined || challenge.id !== before.id) {
      return { ok: false, error: 'otp_wrong' };
    }
    if (challenge.expiresAt <= now) {
      this.#kv.delete(K.challenge);
      return { ok: false, error: 'otp_wrong' };
    }
    const purpose = boundPurpose(challenge.purpose);
    if (constantTimeEqual(candidate, challenge.hash)) {
      if (purpose === 'lobby' && this.#withdrawn()) return { ok: false, error: 'withdrawn' };
      // A correct code of a purpose not allowed now: refused, not consumed (it still works once allowed again).
      if (allowed !== undefined && !allowed.includes(purpose)) {
        return { ok: false, error: 'lobby_closed' };
      }
      this.#kv.delete(K.challenge);
      this.#kv.delete(K.failures);
      // A portal login never touches the lobby nonce, or the reverse.
      this.#kv.put(purpose === 'lobby' ? K.lobbyNonce : K.portalNonce, nonceHash);
      if (purpose !== 'lobby') this.#kv.put<PortalPurpose>(K.portalPurpose, purpose);
      return { ok: true, nonce, purpose };
    }
    // Wrong code: counted per invitation, across codes (SEC-3).
    const pending = purpose === 'status' ? { statusPending: true as const } : {};
    const failures = (this.#kv.get<number>(K.failures) ?? 0) + 1;
    if (failures >= FAILURES_BEFORE_LOCK) {
      this.#kv.delete(K.challenge);
      this.#kv.delete(K.failures); // the end of this lock starts a fresh count
      this.#kv.put(K.lockUntil, now + LOCK_MS);
      this.#kv.put(K.lockedStatus, purpose === 'status');
      const wait = LOCK_MS / 1000;
      return {
        ok: false,
        error: 'otp_locked',
        retryAfterSeconds: wait,
        lockedNow: true,
        ...pending,
      };
    }
    this.#kv.put(K.failures, failures);
    return { ok: false, error: 'otp_wrong', ...pending };
  }

  /**
   * One lobby request: the token's nonce must be the current one (a newer login answers `superseded`, none stored
   * answers `token_invalid`), then the route's per-minute limit counts it. A stale token never uses the budget. After a
   * withdrawal only its own route is let through, to repeat its answer (M3b W0-14).
   */
  async lobbyGate(nonce: string, bucket: LobbyBucket): Promise<GateResult> {
    if (!Object.hasOwn(LOBBY_LIMITS, bucket)) return { ok: false, error: 'token_invalid' };
    return this.#gate(K.lobbyNonce, nonce, bucket, LOBBY_LIMITS[bucket], () =>
      bucket !== 'withdraw' && this.#withdrawn() ? 'withdrawn' : null,
    );
  }

  /**
   * One portal request (M2 R5-24): the portal token's nonce must be the current manage login's (a newer one answers
   * `superseded`, none answers `token_invalid`); then the route's per-minute limit counts it. Lobby nonces never pass, nor
   * does a `status` login where the route needs `manage` (M3b B-29).
   */
  async portalGate(nonce: string, bucket: PortalBucket): Promise<GateResult> {
    if (!Object.hasOwn(PORTAL_LIMITS, bucket)) return { ok: false, error: 'token_invalid' };
    return this.#gate(K.portalNonce, nonce, bucket, PORTAL_LIMITS[bucket], () => {
      const purpose = this.#kv.get<PortalPurpose>(K.portalPurpose) ?? 'manage';
      return purpose !== 'manage' && MANAGE_ONLY.has(bucket) ? 'token_invalid' : null;
    });
  }

  async #gate(
    nonceKeyName: string,
    nonce: string,
    bucket: LobbyBucket | PortalBucket,
    limit: number,
    closed: () => 'withdrawn' | 'token_invalid' | null,
  ): Promise<GateResult> {
    if (typeof nonce !== 'string' || nonce.length < 16 || nonce.length > 128) {
      return { ok: false, error: 'token_invalid' };
    }
    const presented = await sha256Hex(nonce);
    const now = this.#now();
    const stored = this.#kv.get<string>(nonceKeyName);
    if (stored === undefined) return { ok: false, error: 'token_invalid' };
    if (!constantTimeEqual(presented, stored)) return { ok: false, error: 'superseded' };
    const error = closed();
    if (error !== null) return { ok: false, error };
    const key = K.rate(bucket);
    const window = this.#kv.get<RateWindow>(key);
    const current =
      window !== undefined && now >= window.start && now - window.start < RATE_WINDOW_MS
        ? window
        : { start: now, n: 0 };
    if (current.n >= limit) {
      return {
        ok: false,
        error: 'rate_limited',
        retryAfterSeconds: seconds(current.start + RATE_WINDOW_MS - now),
      };
    }
    this.#kv.put(key, { start: current.start, n: current.n + 1 });
    return { ok: true };
  }

  /** Ends the lobby token (called when a session token is granted, §4.3). */
  clearLobbyNonce(): void {
    this.#kv.delete(K.lobbyNonce);
  }

  /**
   * Closes the start photo step for good (set-once; SEC-1). Session start (stream C1b) calls it on the invitation's
   * object before it reads the stored photo, so an upload still in progress can no longer take a slot and overwrite it.
   */
  closePhotos(): void {
    this.#kv.put(K.photosClosed, true);
  }

  #photoSlots(): number[] {
    const slots = this.#kv.get<unknown>(K.photoUploads);
    return Array.isArray(slots) ? slots.filter((n): n is number => typeof n === 'number') : [];
  }

  /**
   * Takes one of the 3 photo uploads of this invitation's session; `n` is its number (1..3), the lowest one free.
   * The slots in use are stored as their numbers, so a release gives back exactly the slot it names.
   */
  takePhotoSlot(): PhotoSlot {
    const record = readLobbyRecord(this.#kv);
    if (record.withdrawal !== null) return { ok: false, error: 'withdrawn' };
    if (flagsInForce(record)?.cameraOff === true) return { ok: false, error: 'conflict' };
    if (this.#kv.get<boolean>(K.photosClosed) === true) return { ok: false, error: 'closed' };
    const used = this.#photoSlots();
    if (used.length >= PHOTO_UPLOADS_PER_SESSION) return { ok: false, error: 'rate_limited' };
    let n = 1;
    while (used.includes(n)) n += 1;
    this.#kv.put(K.photoUploads, [...used, n]);
    return { ok: true, n };
  }

  /** Gives back slot `n` after its upload failed to store (SEC-4). A slot not in use is a no-op. */
  releasePhotoSlot(n: number): void {
    const used = this.#photoSlots();
    if (!used.includes(n)) return;
    this.#kv.put(
      K.photoUploads,
      used.filter((slot) => slot !== n),
    );
  }
}
