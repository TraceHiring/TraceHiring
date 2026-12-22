// M2-REV-10: the lazy expiry of a drive row follows the binding spec (R3-3, R4-4, R5-6, R5-48). trace_api expires a
// drive row that never started once `expires_at` passed, also with a session id, when its session grant passed and no
// sessions row exists; the booking trigger then releases the seat. A drive row whose sessions row exists stays (the
// guard refuses with 42501, which trace_api cannot see coming: it has no read on sessions); the store maps that one
// refusal to "not expired", inside a savepoint, so the request neither fails with a 500 nor loses its transaction.
// D1 rows keep L-32 (never expired once a session id is set). Synthetic data only.
import { describe, expect, it } from 'vitest';
import type { ApiDb, SqlParam, SqlTx } from './api-db.js';
import { ORG } from './candidate.test-helpers.js';
import {
  LINK,
  MIN,
  T0,
  at,
  code,
  m2Setup,
  scheduledInvite,
  type M2Ctx,
} from './schedule.test-helpers.js';
import { createSqlCandidateStore, SQL } from './store.js';

const SESSION = '88888888-8888-4888-8888-0000000000cc';
const NONCE = 'lobby-nonce-0123456789';
const DAY = 24 * 60 * MIN;

/**
 * A consented drive row that never started: its slot was at T0 + 60 min, a session token was granted (session id
 * set, grant until T0 + 120 min) and the candidate never opened the test. The clock is then moved past expires_at.
 */
const consentedNeverStarted = async (ctx: M2Ctx) => {
  const { slot, inv } = await scheduledInvite(
    ctx,
    60,
    {},
    {
      status: 'otp_verified',
      adultSelfDeclared: true,
      sessionId: SESSION,
      sessionGrantExp: at(T0 + 120 * MIN),
      expiresAt: at(T0 + 8 * DAY),
    },
  );
  ctx.setNow(T0 + 9 * DAY);
  return { slot, inv };
};

describe('lazy expiry of a drive row with a session id (M2-REV-10; R3-3, R4-4, R5-48)', () => {
  it('inviteResolve expires a consented, never-started drive row past expires_at and releases its seat', async () => {
    const ctx = await m2Setup();
    const { slot, inv } = await consentedNeverStarted(ctx);
    expect(slot.booked).toBe(1);
    const out = await ctx.run('inviteResolve', { token: LINK });
    expect(out.state).toBe('expired');
    expect(ctx.fake.invitations.get(inv.id)?.status).toBe('expired');
    expect(slot.booked).toBe(0);
    expect(ctx.fake.writes).toContain('expired');
  });

  it('a lobby step on that row answers link_expired and commits the expiry (seat released)', async () => {
    const ctx = await m2Setup();
    const { slot, inv } = await consentedNeverStarted(ctx);
    expect(await code(ctx.svc.lobbyMint({ invitationId: inv.id, orgId: ORG, nonce: NONCE }))).toBe(
      'link_expired',
    );
    expect(ctx.fake.invitations.get(inv.id)?.status).toBe('expired');
    expect(slot.booked).toBe(0);
  });

  it('a row whose sessions row exists stays: inviteResolve answers its state (no 500), a lobby step link_expired', async () => {
    const ctx = await m2Setup();
    const { slot, inv } = await consentedNeverStarted(ctx);
    ctx.fake.sessionRows.add(inv.id);
    const out = await ctx.run('inviteResolve', { token: LINK });
    expect(out.state).toBe('otp_verified');
    expect(out.invitationId).toBe(inv.id);
    expect(await code(ctx.svc.lobbyMint({ invitationId: inv.id, orgId: ORG, nonce: NONCE }))).toBe(
      'link_expired',
    );
    expect(ctx.fake.invitations.get(inv.id)?.status).toBe('otp_verified');
    expect(slot.booked).toBe(1);
  });

  it('a row whose session grant has not passed yet stays (the statement filters it, R4-4)', async () => {
    const ctx = await m2Setup();
    const { slot, inv } = await consentedNeverStarted(ctx);
    inv.sessionGrantExp = at(T0 + 10 * DAY);
    expect((await ctx.run('inviteResolve', { token: LINK })).state).toBe('otp_verified');
    expect(await code(ctx.svc.lobbyMint({ invitationId: inv.id, orgId: ORG, nonce: NONCE }))).toBe(
      'link_expired',
    );
    expect(inv.status).toBe('otp_verified');
    expect(slot.booked).toBe(1);
  });

  it('a D1 row with a session id is never expired (L-32, R5-48), even after its grant passed', async () => {
    const ctx = await m2Setup();
    const inv = ctx.fake.addInvitation({
      status: 'otp_verified',
      adultSelfDeclared: true,
      sessionId: SESSION,
      sessionGrantExp: at(T0 + 120 * MIN),
      expiresAt: at(T0 + 8 * DAY),
    });
    ctx.setNow(T0 + 9 * DAY);
    expect(await code(ctx.svc.lobbyMint({ invitationId: inv.id, orgId: ORG, nonce: NONCE }))).toBe(
      'link_expired',
    );
    expect(inv.status).toBe('otp_verified');
  });
});

// The store half: SQL.markExpired runs inside a savepoint, and only the guard's live-grant refusal means "not expired".
const ORG_ID = 'a1000000-0000-4000-8000-000000000001';
const INV = 'f1000000-0000-4000-8000-000000000001';
const pgErr = (code: string, message: string) => Object.assign(new Error(message), { code });

const storeWith = (onQuery: (text: string, params: readonly SqlParam[]) => object[]) => {
  const log: string[] = [];
  const tx = (depth: number): SqlTx => ({
    query: async <R extends object>(text: string, params: readonly SqlParam[] = []) => {
      log.push(`${String(depth)}:${text === SQL.markExpired ? 'markExpired' : text}`);
      return onQuery(text, params) as R[];
    },
    ...(depth === 0
      ? {
          savepoint: async <U>(fn: (inner: SqlTx) => Promise<U>): Promise<U> => {
            log.push('savepoint');
            try {
              const out = await fn(tx(1));
              log.push('release');
              return out;
            } catch (err) {
              log.push('rollback to savepoint');
              throw err;
            }
          },
        }
      : {}),
  });
  const db: ApiDb = { withOrg: async (_org, fn) => fn(tx(0)) };
  return { store: createSqlCandidateStore(db), log };
};

describe('SQL.markExpired in the store (M2-REV-10)', () => {
  it('the statement expires a drive row whose grant passed; a D1 row only without a session id', () => {
    expect(SQL.markExpired).toBe(
      "update public.invitations set status = 'expired' where org_id = $1 and id = $2 and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in ('created', 'sent', 'otp_verified') returning id",
    );
  });

  it('runs the update inside a savepoint and answers whether a row moved', async () => {
    const { store, log } = storeWith(() => [{ id: INV }]);
    expect(await store.withOrg(ORG_ID, (s) => s.markExpired(INV))).toBe(true);
    expect(log).toEqual(['savepoint', '1:markExpired', 'release']);
    const none = storeWith(() => []);
    expect(await none.store.withOrg(ORG_ID, (s) => s.markExpired(INV))).toBe(false);
  });

  it("maps the guard's live-grant refusal (a sessions row exists) to not expired, rolled back to the savepoint", async () => {
    const { store, log } = storeWith(() => {
      throw pgErr('42501', 'TRACE_GUARD: a live session grant blocks this change');
    });
    expect(await store.withOrg(ORG_ID, (s) => s.markExpired(INV))).toBe(false);
    expect(log).toEqual(['savepoint', '1:markExpired', 'rollback to savepoint']);
  });

  it('rethrows any other error, another guard text included (fail closed)', async () => {
    for (const err of [
      pgErr('42501', 'TRACE_GUARD: the api cannot set this invitation status'),
      pgErr('42501', 'permission denied for table invitations'),
      pgErr('40P01', 'deadlock detected'),
      new Error('socket closed'),
    ]) {
      const { store } = storeWith(() => {
        throw err;
      });
      await expect(store.withOrg(ORG_ID, (s) => s.markExpired(INV))).rejects.toBe(err);
    }
  });

  it('refuses to run without a savepoint (a guard refusal would abort the whole transaction)', async () => {
    const db: ApiDb = {
      withOrg: async (_org, fn) => fn({ query: async <R extends object>() => [] as R[] }),
    };
    await expect(
      createSqlCandidateStore(db).withOrg(ORG_ID, (s) => s.markExpired(INV)),
    ).rejects.toThrow('savepoint_required');
  });
});
