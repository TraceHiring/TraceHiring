// The lobby record of the InviteOtpDO (specs/m3b-candidate-experience.md B-10, B-43, §3.6, W0-14, W0-22; the shape and the
// methods are lobby-record.ts's): the three accommodation flags, and a withdrawal made before the test. Every decision is
// one synchronous block over the object's KV.
//
// A withdrawal is written down first; then the session object marks that no test may start, or says that one exists; then api
// is told (W1-18). Whatever step is missing, for any reason, is repeated by the object's alarm, whether or not the candidate
// comes back: api is asked each time with a fresh token from `portalMint` on a nonce nobody keeps, so no token is ever stored. A final refusal stops the
// alarm, is logged with the invitation's id for an operator, and keeps the record: the lobby stays closed.
//
// Without a consent there is nothing to withdraw. api says so to the page's own token (`step_required`; its database judges it
// under the invitation's lock, and a consent is never deleted), and the request and the mark are taken back. Not when another
// try began meanwhile: a consent may have come before that one, and what api says to it decides.
import { CandidateTokenClaims, type CandidateErrorCode } from '@trace/shared/contracts/candidate';
import type { AccommodationFlags } from '@trace/shared/contracts/m3b';
import type { Logger } from '@trace/shared/log';
import { base64UrlDecode, randomBase64Url } from './encoding.js';
import {
  EMPTY_LOBBY_RECORD,
  LOBBY_RECORD_KEY,
  type LobbyRecord,
  type LobbyRecordApi,
  type WithdrawAnswer,
} from './lobby-record.js';
import type { GateResult, SyncKvLike } from './otp-core.js';
import { codeOf } from './rpc.js';
import type { AlarmSlot, SessionApi } from './session-core.js';

/** After a failed try: 5 s, 15 s, 60 s, then every 5 min, for as long as it takes. */
const RETRY_MS = [5_000, 15_000, 60_000] as const;
const RETRY_EVERY_MS = 5 * 60_000;
/** While a try is out: when the alarm comes back if the object died in it. */
export const WITHDRAW_LEASE_MS = 60_000;
export const NETCHECKS = 3;
export const NETCHECK_WINDOW_MS = 10 * 60_000;

/** The calls to api a pending withdrawal needs. Each throws a constant code on failure. */
export interface WithdrawApi {
  portalMint(input: {
    invitationId: string;
    orgId: string;
    nonce: string;
    purpose: 'status';
  }): Promise<{ portalToken: string }>;
  consentWithdraw(input: { token: string; confirm: 'withdraw' }): Promise<unknown>;
}

export interface LobbyCoreDeps {
  now?: () => number;
  /** The object's one alarm; nothing else uses it. */
  alarm?: AlarmSlot;
  api?: WithdrawApi;
  /** The invitation's session object, which knows what a withdrawal finds. */
  session?: (
    invitationId: string,
  ) => Pick<SessionApi, 'withdrawBeforeStart' | 'takeBackWithdrawal' | 'withdrawAfterEnd'>;
  log?: Logger;
}

/** What the retry needs besides the record: ids and its next time, never a token. */
interface Pending {
  invitationId: string;
  orgId: string;
  nextAt: number;
  /** The session object holds the mark that no test may start (step 2 of W1-18). */
  marked: boolean;
  /** The try that began last, by a name of its own: whether another one did while api was asked. */
  latest: string | null;
  /** There was no consent: the session's mark is still to be taken back, then this ends. */
  takenBack?: true;
}
type Proposal = NonNullable<LobbyRecord['proposed']>;

const K = {
  pending: 'lobby:withdraw',
  /** Unanswered declarations that a later one displaced: if api refuses the later one, it holds one of these. */
  earlier: 'lobby:proposed_earlier',
  netcheck: 'lobby:netcheck',
} as const;

/** How many displaced declarations are kept; a page sends one. */
const EARLIER_MAX = 20;

/** Failures that say nothing about the request itself: api or the database is down, or a key was rotated meanwhile. */
const TRANSIENT: ReadonlySet<string> = new Set([
  ...['unavailable', 'rate_limited', 'token_invalid', 'token_expired', 'superseded'],
]);
export const isTransient = (code: string): boolean => TRANSIENT.has(code);

/** The claims of a token the route has verified. */
const claimsOf = (token: string): CandidateTokenClaims =>
  CandidateTokenClaims.parse(
    JSON.parse(new TextDecoder().decode(base64UrlDecode(token.split('.')[1] ?? ''))),
  );

/** The flags that hold now: the stored ones, else those of a declaration api may have stored (W0-22). */
export const flagsInForce = (record: LobbyRecord): AccommodationFlags | null =>
  record.flags ?? record.proposed?.flags ?? null;

const storedRecord = (kv: SyncKvLike): LobbyRecord =>
  kv.get<LobbyRecord>(LOBBY_RECORD_KEY) ?? { ...EMPTY_LOBBY_RECORD };
/** Declarations whose answer never came and that a later one displaced, oldest first. */
const earlierOf = (kv: SyncKvLike): Proposal[] => kv.get<Proposal[]>(K.earlier) ?? [];

/**
 * The record as its readers see it. While several declarations are unanswered, api holds one of them and nobody knows which:
 * each flag that any of them set holds, so the camera of a candidate who once said "no camera" stays off (D1-SEC-5).
 */
export const readLobbyRecord = (kv: SyncKvLike): LobbyRecord => {
  const record = storedRecord(kv);
  if (record.proposed === null) return record;
  const all = [record.proposed, ...earlierOf(kv)].map((p) => p.flags);
  const flags = {
    applied: all.some((f) => f.applied),
    cameraOff: all.some((f) => f.cameraOff),
    micMonitoringOff: all.some((f) => f.micMonitoringOff),
  };
  return { ...record, proposed: { ...record.proposed, flags } };
};

export class LobbyCore implements LobbyRecordApi {
  readonly #kv: SyncKvLike;
  readonly #deps: LobbyCoreDeps;
  readonly #now: () => number;

  constructor(kv: SyncKvLike, deps: LobbyCoreDeps = {}) {
    this.#kv = kv;
    this.#deps = deps;
    this.#now = deps.now ?? (() => Date.now());
  }

  #read(): LobbyRecord {
    return storedRecord(this.#kv);
  }

  #write(record: LobbyRecord): void {
    this.#kv.put(LOBBY_RECORD_KEY, record);
  }

  lobbyRecord(): Promise<LobbyRecord> {
    return Promise.resolve(readLobbyRecord(this.#kv));
  }

  // ---- the declaration (B-10, W0-22) ---------------------------------------------------------------------------------

  proposeDeclaration(declarationId: string, flags: AccommodationFlags): Promise<boolean> {
    const record = this.#read();
    if (record.withdrawal !== null) return Promise.resolve(false);
    // A stored declaration is never replaced, and a repeated one keeps the flags it came with first.
    if (!record.declared && record.proposed?.declarationId !== declarationId) {
      const open = [...earlierOf(this.#kv), ...(record.proposed === null ? [] : [record.proposed])];
      const first = open.find((p) => p.declarationId === declarationId);
      const rest = open.filter((p) => p !== first).slice(0, EARLIER_MAX);
      this.#kv.put(K.earlier, rest);
      this.#write({ ...record, proposed: first ?? { declarationId, flags } });
    }
    return Promise.resolve(true);
  }

  confirmDeclaration(declarationId?: string): Promise<AccommodationFlags | null> {
    const record = this.#read();
    const { proposed } = record;
    const named =
      declarationId === undefined
        ? readLobbyRecord(this.#kv).proposed
        : proposed?.declarationId === declarationId
          ? proposed
          : earlierOf(this.#kv).find((p) => p.declarationId === declarationId);
    if (named == null) return Promise.resolve(record.flags);
    this.#kv.delete(K.earlier);
    this.#write({ ...record, flags: named.flags, declared: true, proposed: null });
    return Promise.resolve(named.flags);
  }

  dropProposal(declarationId: string): Promise<void> {
    const record = this.#read();
    const rest = earlierOf(this.#kv).filter((p) => p.declarationId !== declarationId);
    let { proposed } = record;
    // What api holds is then one it never answered for: the oldest is the likeliest.
    if (proposed?.declarationId === declarationId) proposed = rest.shift() ?? null;
    this.#kv.put(K.earlier, rest);
    this.#write({ ...record, proposed });
    return Promise.resolve();
  }

  clearFlags(): Promise<void> {
    this.#kv.delete(K.earlier);
    this.#write({ ...this.#read(), flags: null, proposed: null });
    return Promise.resolve();
  }

  // ---- the withdrawal before a test (§3.6, W0-14) ------------------------------------------------------------------------

  async withdraw(token: string): Promise<WithdrawAnswer> {
    const { withdrawal, ...record } = this.#read();
    const waiting = this.#kv.get<Pending>(K.pending);
    // One that is being taken back is over: this is a new one.
    if (withdrawal !== null && waiting?.takenBack !== true) {
      // On its way already: the alarm has it. Only one that has not found out yet what exists, or that api never answered, is
      // tried again at once.
      const open = waiting !== undefined && (!waiting.marked || withdrawal.attempts === 0);
      if (withdrawal.state !== 'pending' || !open) {
        return { pending: withdrawal.state !== 'recorded' };
      }
    } else {
      const { invitation_id: invitationId, org_id: orgId } = claimsOf(token);
      const at = this.#now();
      const nextAt = at + WITHDRAW_LEASE_MS;
      const pending: Pending = { invitationId, orgId, nextAt, marked: false, latest: null };
      this.#kv.put<Pending>(K.pending, pending);
      this.#write({ ...record, withdrawal: { at, state: 'pending', attempts: 0 } });
      await this.#deps.alarm?.set(nextAt);
    }
    return this.#run(token);
  }

  /** The object's alarm: whatever step of a pending withdrawal is missing. */
  async alarm(): Promise<void> {
    const pending = this.#kv.get<Pending>(K.pending);
    if (pending === undefined || this.#read().withdrawal?.state !== 'pending') return;
    const now = this.#now();
    if (now < pending.nextAt) {
      await this.#deps.alarm?.set(pending.nextAt);
      return;
    }
    // Set first: an object that dies in a step comes back for it.
    this.#kv.put<Pending>(K.pending, { ...pending, nextAt: now + WITHDRAW_LEASE_MS });
    await this.#deps.alarm?.set(now + WITHDRAW_LEASE_MS);
    await this.#run(null);
  }

  /**
   * §3.6 from the first missing step on (W1-18): the request is written down; the session object says what exists, and marks
   * that none may start; then api. `token`: the page's own, on the first try. What api says to that one is not final: a fresh
   * one of the other kind may still be taken.
   */
  async #run(token: string | null): Promise<WithdrawAnswer> {
    const waiting = this.#kv.get<Pending>(K.pending);
    if (waiting === undefined) return { error: 'unavailable' };
    if (waiting.takenBack === true) return this.#takeBack();
    const pending = { ...waiting, latest: randomBase64Url(9) };
    this.#kv.put<Pending>(K.pending, pending);
    const final = token === null;
    if (pending.marked) return this.#ask(pending, token, final);
    try {
      const session = this.#deps.session?.(pending.invitationId);
      if (session === undefined) throw new Error('unavailable');
      const found = await session.withdrawBeforeStart();
      if (found.session === 'in_progress') {
        // The page uses its session token (SR3-7). Nothing was withdrawn.
        await this.#close(null);
        return { error: 'conflict' };
      }
      if (found.session === 'none') {
        const marked = this.#mark();
        return marked ? await this.#ask(pending, token, final) : { pending: true };
      }
      const ended = await session.withdrawAfterEnd();
      if (!ended.ok) throw new Error(ended.error);
      // Withdrawn from during the test: its last message records that, in its own stage. Asked now, api would record another.
      if (ended.duringTest && ended.mirrorFollows) {
        await this.#close(null);
        return { pending: true };
      }
      // The database refuses `after_end` under a lobby token.
      const own = token !== null && claimsOf(token).typ === 'portal' ? token : null;
      const code = await this.#call(pending, own);
      if (code === null || ended.mirrorFollows) {
        // Told, or carried by the session's last message. The lobby itself was not withdrawn from.
        await this.#close(null);
        return { pending: code !== null };
      }
      await this.#failed(code, final);
      return { error: code };
    } catch (err) {
      const code = codeOf(err);
      await this.#failed(code, false);
      return { error: code };
    }
  }

  /** No session, and none may start: the flags have no use left. */
  #mark(): boolean {
    const pending = this.#kv.get<Pending>(K.pending);
    if (pending === undefined) return false;
    this.#kv.delete(K.earlier);
    this.#kv.put<Pending>(K.pending, { ...pending, marked: true });
    this.#write({ ...this.#read(), flags: null, proposed: null });
    return true;
  }

  async #ask(pending: Pending, token: string | null, final: boolean): Promise<WithdrawAnswer> {
    const code = await this.#call(pending, token);
    if (code === null) {
      const record = this.#read();
      // api holds it, also when another try found no consent before this one did.
      if (record.withdrawal === null) {
        const withdrawal = { at: this.#now(), state: 'recorded' as const, attempts: 0 };
        this.#write({ ...record, withdrawal });
      }
      await this.#close('recorded');
      return { pending: false };
    }
    if (code === 'step_required' && token !== null) return this.#noConsent(pending.latest);
    // Taken back meanwhile: it stands no more, and the page may ask again.
    if (this.#read().withdrawal === null) return { error: code };
    return { pending: await this.#failed(code, final) };
  }

  /** api knows of no consent (RE-SEC-3): nothing was withdrawn. `asked`: the try that heard so. */
  async #noConsent(asked: string | null): Promise<WithdrawAnswer> {
    const pending = this.#kv.get<Pending>(K.pending);
    if (pending === undefined || pending.latest !== asked) return { error: 'step_required' };
    const nextAt = this.#now() + WITHDRAW_LEASE_MS;
    this.#kv.put<Pending>(K.pending, { ...pending, nextAt, takenBack: true });
    await this.#deps.alarm?.set(nextAt);
    return this.#takeBack();
  }

  /** The session's mark first, then the request: an object that dies in between, or an unreachable one, is the alarm's. */
  async #takeBack(): Promise<WithdrawAnswer> {
    const invitationId = this.#kv.get<Pending>(K.pending)?.invitationId ?? '';
    let undone = true;
    try {
      const session = this.#deps.session?.(invitationId);
      if (session === undefined) throw new Error('unavailable');
      await session.takeBackWithdrawal();
    } catch {
      undone = false;
    }
    const pending = this.#kv.get<Pending>(K.pending);
    if (pending?.takenBack === true) {
      if (undone) await this.#close(null);
      else await this.#failed('unavailable', false);
    } else if (pending !== undefined) {
      // Asked for again meanwhile, and its mark may be gone with the old one: set again before api is asked again.
      this.#kv.put<Pending>(K.pending, { ...pending, marked: false });
    }
    return { error: 'step_required' };
  }

  /** Tells api, with a fresh token unless one is given. Null when it holds the withdrawal, else its code. */
  async #call(pending: Pending, token: string | null): Promise<CandidateErrorCode | null> {
    try {
      const { api } = this.#deps;
      if (api === undefined) throw new Error('unavailable');
      const { invitationId, orgId } = pending;
      const mint = { invitationId, orgId, nonce: randomBase64Url(24), purpose: 'status' as const };
      const use = token ?? (await api.portalMint(mint)).portalToken;
      await api.consentWithdraw({ token: use, confirm: 'withdraw' });
      return null;
    } catch (err) {
      const code = codeOf(err);
      // An earlier try got through and its answer was lost.
      return code === 'withdrawn' ? null : code;
    }
  }

  /** A pending withdrawal ends: recorded, or null when it was no lobby one after all. */
  async #close(state: 'recorded' | null): Promise<void> {
    const record = this.#read();
    if (record.withdrawal?.state !== 'pending') return;
    const withdrawal = state === null ? null : { ...record.withdrawal, state };
    this.#write({ ...record, withdrawal });
    this.#kv.delete(K.pending);
    await this.#deps.alarm?.clear();
  }

  /** A failed try: the next one, or the end of them. Whether the withdrawal still waits for Postgres. */
  async #failed(code: CandidateErrorCode, final: boolean): Promise<boolean> {
    const record = this.#read();
    const pending = this.#kv.get<Pending>(K.pending);
    const { withdrawal } = record;
    if (withdrawal?.state !== 'pending' || pending === undefined) {
      return withdrawal?.state !== 'recorded';
    }
    const attempts = withdrawal.attempts + 1;
    if (final && !isTransient(code)) {
      this.#write({ ...record, withdrawal: { ...withdrawal, state: 'refused', attempts } });
      this.#kv.delete(K.pending);
      await this.#deps.alarm?.clear();
      this.#deps.log?.error('withdrawal.unrecorded', { invitationId: pending.invitationId });
      return true;
    }
    this.#write({ ...record, withdrawal: { ...withdrawal, attempts } });
    const nextAt = this.#now() + (RETRY_MS[attempts - 1] ?? RETRY_EVERY_MS);
    this.#kv.put<Pending>(K.pending, { ...pending, nextAt });
    await this.#deps.alarm?.set(nextAt);
    return true;
  }

  // ---- the network check (B-6) --------------------------------------------------------------------------------------------

  netcheck(): Promise<GateResult> {
    const now = this.#now();
    const kept = this.#kv.get<{ start: number; n: number }>(K.netcheck);
    const window =
      kept !== undefined && now >= kept.start && now - kept.start < NETCHECK_WINDOW_MS
        ? kept
        : { start: now, n: 0 };
    if (window.n >= NETCHECKS) {
      const wait = window.start + NETCHECK_WINDOW_MS - now;
      return Promise.resolve({
        ok: false,
        error: 'rate_limited',
        retryAfterSeconds: Math.max(1, Math.ceil(wait / 1000)),
      });
    }
    this.#kv.put(K.netcheck, { start: window.start, n: window.n + 1 });
    return Promise.resolve({ ok: true });
  }
}
