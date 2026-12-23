// The lobby record of the InviteOtpDO (specs/m3b-candidate-experience.md B-10, B-43, §3.6, W0-14, W0-22; the shape and the
// methods are lobby-record.ts's): the three accommodation flags, and a withdrawal made before the test. Every decision is
// one synchronous block over the object's KV.
//
// A withdrawal is stored first, then handed to api. What api did not take is repeated by the object's alarm until it does,
// each time with a fresh token from `portalMint` on a nonce nobody keeps, so no token is ever stored. A final refusal stops the
// alarm, is logged with the invitation's id for an operator, and keeps the record: the lobby stays closed.
import { CandidateTokenClaims } from '@trace/shared/contracts/candidate';
import type { AccommodationFlags } from '@trace/shared/contracts/m3b';
import type { Logger } from '@trace/shared/log';
import { base64UrlDecode, randomBase64Url } from './encoding.js';
import {
  EMPTY_LOBBY_RECORD,
  LOBBY_RECORD_KEY,
  type LobbyRecord,
  type LobbyRecordApi,
  type LobbyWithdrawal,
} from './lobby-record.js';
import type { GateResult, SyncKvLike } from './otp-core.js';
import { codeOf } from './rpc.js';
import type { AlarmSlot } from './session-core.js';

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
  log?: Logger;
}

/** What the retry needs besides the record: ids and its next time, never a token. */
interface Pending {
  invitationId: string;
  orgId: string;
  nextAt: number;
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

/** The ids of a token the route has verified. */
const idsOf = (token: string): { invitationId: string; orgId: string } => {
  const text = new TextDecoder().decode(base64UrlDecode(token.split('.')[1] ?? ''));
  const claims = CandidateTokenClaims.parse(JSON.parse(text));
  return { invitationId: claims.invitation_id, orgId: claims.org_id };
};

/** The flags that hold now: the stored ones, else those of a declaration api may have stored (W0-22). */
export const flagsInForce = (record: LobbyRecord): AccommodationFlags | null =>
  record.flags ?? record.proposed?.flags ?? null;

export const readLobbyRecord = (kv: SyncKvLike): LobbyRecord =>
  kv.get<LobbyRecord>(LOBBY_RECORD_KEY) ?? { ...EMPTY_LOBBY_RECORD };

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
    return readLobbyRecord(this.#kv);
  }

  #write(record: LobbyRecord): void {
    this.#kv.put(LOBBY_RECORD_KEY, record);
  }

  lobbyRecord(): Promise<LobbyRecord> {
    return Promise.resolve(this.#read());
  }

  // ---- the declaration (B-10, W0-22) ---------------------------------------------------------------------------------

  /** Declarations whose answer never came and that a later one displaced, oldest first. */
  #earlier(): Proposal[] {
    return this.#kv.get<Proposal[]>(K.earlier) ?? [];
  }

  proposeDeclaration(declarationId: string, flags: AccommodationFlags): Promise<boolean> {
    const record = this.#read();
    if (record.withdrawal !== null) return Promise.resolve(false);
    // A stored declaration is never replaced, and a repeated one keeps the flags it came with first.
    if (!record.declared && record.proposed?.declarationId !== declarationId) {
      const open = [...this.#earlier(), ...(record.proposed === null ? [] : [record.proposed])];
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
      declarationId === undefined || proposed?.declarationId === declarationId
        ? proposed
        : this.#earlier().find((p) => p.declarationId === declarationId);
    if (named == null) return Promise.resolve(record.flags);
    this.#kv.delete(K.earlier);
    this.#write({ ...record, flags: named.flags, declared: true, proposed: null });
    return Promise.resolve(named.flags);
  }

  dropProposal(declarationId: string): Promise<void> {
    const record = this.#read();
    const rest = this.#earlier().filter((p) => p.declarationId !== declarationId);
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

  async withdraw(token: string): Promise<{ pending: boolean }> {
    const record = this.#read();
    if (record.withdrawal !== null) return { pending: record.withdrawal.state !== 'recorded' };
    const ids = idsOf(token);
    const now = this.#now();
    this.#kv.delete(K.earlier);
    this.#kv.put<Pending>(K.pending, { ...ids, nextAt: now + WITHDRAW_LEASE_MS });
    this.#write({
      ...record,
      flags: null,
      proposed: null,
      withdrawal: { at: now, state: 'pending', attempts: 0 },
    });
    await this.#deps.alarm?.set(now + WITHDRAW_LEASE_MS);
    // Whatever api says to this token is not final: a fresh one of the other kind may still be taken.
    return this.#try((api) => api.consentWithdraw({ token, confirm: 'withdraw' }), false);
  }

  /** The object's alarm: the next try of a pending withdrawal. */
  async alarm(): Promise<void> {
    const pending = this.#kv.get<Pending>(K.pending);
    if (pending === undefined || this.#read().withdrawal?.state !== 'pending') return;
    const now = this.#now();
    if (now < pending.nextAt) {
      await this.#deps.alarm?.set(pending.nextAt);
      return;
    }
    const { invitationId, orgId } = pending;
    this.#kv.put<Pending>(K.pending, { ...pending, nextAt: now + WITHDRAW_LEASE_MS });
    await this.#deps.alarm?.set(now + WITHDRAW_LEASE_MS);
    await this.#try(async (api) => {
      const nonce = randomBase64Url(24);
      const minted = await api.portalMint({ invitationId, orgId, nonce, purpose: 'status' });
      await api.consentWithdraw({ token: minted.portalToken, confirm: 'withdraw' });
    }, true);
  }

  async #try(
    call: (api: WithdrawApi) => Promise<unknown>,
    final: boolean,
  ): Promise<{ pending: boolean }> {
    let code: string | null = null;
    try {
      const { api } = this.#deps;
      if (api === undefined) throw new Error('unavailable');
      await call(api);
    } catch (err) {
      code = codeOf(err);
    }
    const record = this.#read();
    const pending = this.#kv.get<Pending>(K.pending);
    const { withdrawal } = record;
    if (withdrawal === null || pending === undefined || withdrawal.state !== 'pending') {
      return { pending: withdrawal?.state !== 'recorded' };
    }
    const move = (state: LobbyWithdrawal['state'], attempts: number) =>
      this.#write({ ...record, withdrawal: { ...withdrawal, state, attempts } });
    // `withdrawn`: an earlier try got through and its answer was lost.
    if (code === null || code === 'withdrawn') {
      move('recorded', withdrawal.attempts);
      this.#kv.delete(K.pending);
      await this.#deps.alarm?.clear();
      return { pending: false };
    }
    const attempts = withdrawal.attempts + 1;
    if (final && !isTransient(code)) {
      move('refused', attempts);
      this.#kv.delete(K.pending);
      await this.#deps.alarm?.clear();
      this.#deps.log?.error('withdrawal.unrecorded', { invitationId: pending.invitationId });
      return { pending: true };
    }
    move('pending', attempts);
    const nextAt = this.#now() + (RETRY_MS[attempts - 1] ?? RETRY_EVERY_MS);
    this.#kv.put<Pending>(K.pending, { ...pending, nextAt });
    await this.#deps.alarm?.set(nextAt);
    return { pending: true };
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
