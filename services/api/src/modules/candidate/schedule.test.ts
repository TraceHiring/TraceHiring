// AT-M2-09 (api half), AT-M2-25 (mint side), AT-M2-36 / R5-66 cases on the api: a drive row's schedule phase, the
// lobby window for OTP and lobbyMint, the lobby token lifetime, session_grant_exp at consent and at each grant, and the
// start window of sessionGrant (specs/m2-scheduling-invites.md §6.5, M2-9, M2-10, R5-19, R5-23, R5-53, R5-63, R5-64,
// R5-66; build-notes "B4 first reviews" e, 2026-11-28 h). D1 rows keep the D1 path. The clock is the api's and the
// fake database's (E13: never the client's). Synthetic data only.
import { CandidateSchedule, InviteResolveRpcOut } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { ORG } from './candidate.test-helpers.js';
import { sha256Hex } from './encoding.js';
import { phaseAt, rescheduleRefusal, scheduleFor } from './schedule.js';
import {
  MIN,
  NONCE,
  T0,
  at,
  claimsOf,
  code,
  grant,
  m2Setup,
  toConsented,
  type M2Ctx,
} from './schedule.test-helpers.js';

const LINK = 'S'.repeat(43);

/** A scheduled drive invitation whose slot starts `startsInMin` after T0 (15-min window, lobby 30 min early). */
const scheduledInvite = async (
  ctx: M2Ctx,
  startsInMin: number,
  slot: { startWindowMinutes?: number; lobbyOpensMinutes?: number } = {},
  inv: Parameters<M2Ctx['fake']['addDriveInvitation']>[1] = {},
) => {
  ctx.fake.addDrive();
  const s = ctx.fake.addSlot({ startsAt: at(T0 + startsInMin * MIN), ...slot });
  const i = ctx.fake.addDriveInvitation(s, { linkHash: await sha256Hex(LINK), ...inv });
  return { slot: s, inv: i };
};

const resolve = (ctx: M2Ctx, sessionLive?: boolean) =>
  ctx.run('inviteResolve', { token: LINK, ...(sessionLive === undefined ? {} : { sessionLive }) });

describe('inviteResolve schedule (R5-23, R5-64 b, decision h)', () => {
  it('waits for the lobby before it opens, with the slot times, deadline and window end', async () => {
    const ctx = await m2Setup();
    const { slot } = await scheduledInvite(ctx, 60);
    const out = await resolve(ctx);
    expect(out.schedule).toEqual({
      mode: 'scheduled',
      phase: 'wait_lobby',
      slotStartsAt: slot.startsAt,
      lobbyOpensAt: at(T0 + 30 * MIN),
      startWindowEndsAt: at(T0 + 75 * MIN),
      deadlineAt: '2026-12-31T00:00:00.000Z',
    });
    expect(CandidateSchedule.safeParse(out.schedule).success).toBe(true);
    expect(JSON.stringify(out)).not.toMatch(/booked|capacity|@/);
  });

  it('is lobby_open exactly over [lobby_opens_at, na] (scheduled), then the offer or window_missed', async () => {
    const ctx = await m2Setup();
    await scheduledInvite(ctx, 30);
    const phase = async (ms: number) => {
      ctx.setNow(ms);
      return (await resolve(ctx)).schedule?.phase;
    };
    expect(await phase(T0 - 1)).toBe('wait_lobby');
    expect(await phase(T0)).toBe('lobby_open');
    expect(await phase(T0 + 45 * MIN)).toBe('lobby_open');
    expect(await phase(T0 + 45 * MIN + 1)).toBe('reschedule_offer');
  });

  it('after the window: window_missed when the reschedule is used or switched off', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 0, {}, { selfReschedulesUsed: 1 });
    ctx.setNow(T0 + 16 * MIN);
    expect((await resolve(ctx)).schedule?.phase).toBe('window_missed');
    inv.selfReschedulesUsed = 0;
    const drive = ctx.fake.drives.get(inv.driveId ?? '');
    if (drive !== undefined) drive.selfRescheduleAllowed = false;
    expect((await resolve(ctx)).schedule?.phase).toBe('window_missed');
  });

  it('a closed or cancelled drive, or a time past the drive end, is closed', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 30);
    const drive = ctx.fake.drives.get(inv.driveId ?? '');
    if (drive === undefined) throw new Error('drive');
    drive.status = 'cancelled';
    expect((await resolve(ctx)).schedule?.phase).toBe('closed');
    drive.status = 'closed';
    expect((await resolve(ctx)).schedule?.phase).toBe('closed');
    drive.status = 'scheduled';
    ctx.setNow(Date.parse(drive.deadlineAt) + 1);
    expect((await resolve(ctx)).schedule?.phase).toBe('closed');
  });

  it('open window: lobby_open over [opens_at, drive end], no slot time', async () => {
    const ctx = await m2Setup();
    ctx.fake.addDrive({
      mode: 'open_window',
      opensAt: at(T0 + 10 * MIN),
      deadlineAt: at(T0 + 120 * MIN),
    });
    ctx.fake.addDriveInvitation(null, { linkHash: await sha256Hex(LINK) });
    expect((await resolve(ctx)).schedule).toEqual({
      mode: 'open_window',
      phase: 'wait_lobby',
      lobbyOpensAt: at(T0 + 10 * MIN),
      startWindowEndsAt: at(T0 + 120 * MIN),
      deadlineAt: at(T0 + 120 * MIN),
    });
    ctx.setNow(T0 + 10 * MIN);
    expect((await resolve(ctx)).schedule?.phase).toBe('lobby_open');
    ctx.setNow(T0 + 120 * MIN);
    expect((await resolve(ctx)).schedule?.phase).toBe('lobby_open');
    ctx.setNow(T0 + 120 * MIN + 1);
    expect((await resolve(ctx)).schedule?.phase).toBe('closed');
  });

  it('is null once started, while the DO holds a session, or for a dead link; a D1 row has none', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 30);
    expect((await resolve(ctx, true)).schedule).toBeNull();
    inv.status = 'started';
    ctx.setNow(T0 + 120 * MIN);
    const started = await resolve(ctx);
    expect(started.schedule).toBeNull();
    expect(InviteResolveRpcOut.safeParse(started).success).toBe(true);
    inv.status = 'revoked';
    expect((await resolve(ctx)).schedule).toBeNull();

    const d1 = await m2Setup();
    d1.fake.addInvitation({ linkHash: await sha256Hex(LINK) });
    expect(await resolve(d1)).not.toHaveProperty('schedule');
  });

  it('phaseAt and scheduleFor are pure functions of the window, the status and the clock', () => {
    const w = {
      mode: 'scheduled' as const,
      nb: at(T0),
      na: at(T0 + 15 * MIN),
      lobbyOpensAt: at(T0 - 30 * MIN),
      driveEnd: at(T0 + 15 * MIN),
      driveStatus: 'scheduled' as const,
      deadlineAt: at(T0 - MIN),
      selfRescheduleAllowed: true,
      selfReschedulesUsed: 0,
    };
    expect(phaseAt(w, T0 + 15 * MIN + 1)).toBe('closed');
    expect(scheduleFor(w, 'submitted', T0, false)).toBeNull();
    expect(scheduleFor(w, 'otp_verified', T0, false)?.phase).toBe('lobby_open');
  });

  it('rescheduleRefusal: a live session grant (session id and now ≤ session_grant_exp) refuses (DB-B2-3)', () => {
    const w = {
      mode: 'scheduled' as const,
      nb: at(T0 + 180 * MIN),
      na: at(T0 + 195 * MIN),
      lobbyOpensAt: at(T0 + 150 * MIN),
      driveEnd: at(T0 + 600 * MIN),
      driveStatus: 'scheduled' as const,
      deadlineAt: at(T0 + 600 * MIN),
      selfRescheduleAllowed: true,
      selfReschedulesUsed: 0,
    };
    const now = T0 + 196 * MIN;
    const row = (sessionId: string | null, sessionGrantExp: string | null) => ({
      status: 'otp_verified' as const,
      sessionId,
      sessionGrantExp,
    });
    const sid = '88888888-8888-4888-8888-0000000000cc';
    expect(rescheduleRefusal(w, row(null, null), now, false)).toBeNull();
    expect(rescheduleRefusal(w, row(sid, at(now)), now, false)).toBe('too_late_to_reschedule');
    expect(rescheduleRefusal(w, row(sid, at(now + 3 * 3600_000)), now, false)).toBe(
      'too_late_to_reschedule',
    );
    // The guard's v_live_grant counts a session id with no expiry as live.
    expect(rescheduleRefusal(w, row(sid, null), now, false)).toBe('too_late_to_reschedule');
    expect(rescheduleRefusal(w, row(sid, at(now - 1)), now, false)).toBeNull();
  });
});

describe('OTP purpose lobby on a drive row (R5-19, R5-53, R5-64 a, R5-66 c)', () => {
  const send = (ctx: M2Ctx, invitationId: string, extra: Record<string, unknown> = {}) =>
    ctx.run('messagingSend', {
      invitationId,
      orgId: ORG,
      code: '123456',
      idempotencyKey: 'challenge-1',
      ...extra,
    });

  it('refuses lobby_closed before the lobby opens and after na for a not-started row, sending nothing', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 60);
    expect(await code(send(ctx, inv.id))).toBe('lobby_closed');
    ctx.setNow(T0 + 75 * MIN + 1);
    expect(await code(send(ctx, inv.id))).toBe('lobby_closed');
    expect(ctx.mails).toEqual([]);
    expect(inv.status).toBe('sent');
  });

  it('inside the lobby: decrypts nothing itself, hands the mailer the ciphertext and the stored key', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 20, {}, { status: 'created' });
    await send(ctx, inv.id);
    expect(ctx.mails).toHaveLength(1);
    expect(ctx.mails[0]).toMatchObject({
      orgId: ORG,
      purpose: 'lobby',
      code: '123456',
      idempotencyKey: 'challenge-1',
      recipient: { keyVersion: 1 },
      contactsKey: { purpose: 'contacts', keyVersion: 1, kmsKeyRef: 'dev:1' },
    });
    expect(inv.status).toBe('sent');
  });

  it('sends outside any transaction: read and gate, commit, send, then a second short created->sent (DB-B2-4)', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 20, {}, { status: 'created' });
    let open = 0;
    const events: string[] = [];
    const withOrg = ctx.fake.store.withOrg.bind(ctx.fake.store);
    ctx.deps.store.withOrg = async (orgId, fn) => {
      open += 1;
      events.push('begin');
      try {
        return await withOrg(orgId, fn);
      } finally {
        open -= 1;
        events.push('end');
      }
    };
    ctx.deps.mailer = {
      send: async () => {
        events.push(`send(open=${String(open)})`);
      },
    };
    await send(ctx, inv.id);
    expect(events).toEqual(['begin', 'end', 'send(open=0)', 'begin', 'end']);
    expect(inv.status).toBe('sent');
    // A row already `sent` needs no second transaction.
    events.length = 0;
    await send(ctx, inv.id, { idempotencyKey: 'challenge-2' });
    expect(events).toEqual(['begin', 'end', 'send(open=0)']);
  });

  it('a failed send leaves the row created; a revoke between send and the move is not undone', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 20, {}, { status: 'created' });
    ctx.deps.mailer = {
      send: async () => {
        throw new Error('unavailable');
      },
    };
    expect(await code(send(ctx, inv.id))).toBe('unavailable');
    expect(inv.status).toBe('created');
    ctx.deps.mailer = {
      send: async () => {
        inv.status = 'revoked';
      },
    };
    expect(await code(send(ctx, inv.id))).toBe('ok');
    expect(inv.status).toBe('revoked');
  });

  it('a live DO session (sessionStarted lost) logs in outside the window', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 0, {}, { status: 'otp_verified' });
    ctx.setNow(T0 + 30 * MIN);
    expect(await code(send(ctx, inv.id, { sessionLive: true }))).toBe('ok');
    expect(await code(ctx.svc.lobbyMint({ invitationId: inv.id, orgId: ORG, nonce: NONCE }))).toBe(
      'lobby_closed',
    );
    const minted = await ctx.svc.lobbyMint({
      invitationId: inv.id,
      orgId: ORG,
      nonce: NONCE,
      sessionLive: true,
    });
    const c = claimsOf(minted.lobbyToken);
    expect(Number(c.exp) - Number(c.iat)).toBe(1800);
  });

  it('a started row resumes after na until session_grant_exp, then lobby_closed', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(
      ctx,
      0,
      {},
      {
        status: 'started',
        sessionId: '88888888-8888-4888-8888-0000000000aa',
        sessionGrantExp: at(T0 + 90 * MIN),
        adultSelfDeclared: true,
      },
    );
    ctx.setNow(T0 + 60 * MIN);
    expect(await code(send(ctx, inv.id))).toBe('ok');
    const minted = await ctx.svc.lobbyMint({ invitationId: inv.id, orgId: ORG, nonce: NONCE });
    expect(minted.next).toBe('start');
    ctx.setNow(T0 + 90 * MIN + 1);
    expect(await code(send(ctx, inv.id))).toBe('lobby_closed');
    expect(await code(ctx.svc.lobbyMint({ invitationId: inv.id, orgId: ORG, nonce: NONCE }))).toBe(
      'lobby_closed',
    );
  });

  it('without a mailer a drive row is unavailable; a D1 row keeps the demo outbox', async () => {
    const ctx = await m2Setup({ mailer: false });
    const { inv } = await scheduledInvite(ctx, 20);
    expect(await code(send(ctx, inv.id))).toBe('unavailable');
    const d1 = ctx.fake.addInvitation();
    expect(await code(send(ctx, d1.id))).toBe('ok');
  });

  it('a D1 row never gets a manage code (nothing to reschedule)', async () => {
    const ctx = await m2Setup();
    const d1 = ctx.fake.addInvitation();
    expect(await code(send(ctx, d1.id, { purpose: 'manage' }))).toBe('too_late_to_reschedule');
  });
});

describe('lobbyMint lifetime (AT-M2-25 mint side, R5-63, R5-66 f)', () => {
  it('a not-started drive row: exp = min(iat + 5,460 s, na + 60 s); at the schema maxima both are equal', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 60, {
      startWindowMinutes: 30,
      lobbyOpensMinutes: 60,
    });
    const minted = await ctx.svc.lobbyMint({ invitationId: inv.id, orgId: ORG, nonce: NONCE });
    const c = claimsOf(minted.lobbyToken);
    expect(Number(c.iat)).toBe(T0 / 1000);
    expect(Number(c.exp)).toBe(T0 / 1000 + 5460);
    expect(Number(c.exp)).toBe((T0 + 90 * MIN) / 1000 + 60);
    expect(minted.expiresAt).toBe(at(T0 + 5460 * 1000));
  });

  it('later in the lobby the na + 60 s limit wins', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 20);
    const minted = await ctx.svc.lobbyMint({ invitationId: inv.id, orgId: ORG, nonce: NONCE });
    const c = claimsOf(minted.lobbyToken);
    expect(Number(c.exp)).toBe((T0 + 35 * MIN) / 1000 + 60);
    expect(c.typ).toBe('lobby');
  });

  it('open window far from its end: iat + 5,460 s', async () => {
    const ctx = await m2Setup();
    ctx.fake.addDrive({
      mode: 'open_window',
      opensAt: at(T0 - MIN),
      deadlineAt: at(T0 + 600 * MIN),
    });
    const inv = ctx.fake.addDriveInvitation(null);
    const minted = await ctx.svc.lobbyMint({ invitationId: inv.id, orgId: ORG, nonce: NONCE });
    const c = claimsOf(minted.lobbyToken);
    expect(Number(c.exp) - Number(c.iat)).toBe(5460);
  });

  it('D1 rows keep 1,800 s', async () => {
    const ctx = await m2Setup();
    const inv = ctx.fake.addInvitation();
    const c = claimsOf(
      (await ctx.svc.lobbyMint({ invitationId: inv.id, orgId: ORG, nonce: NONCE })).lobbyToken,
    );
    expect(Number(c.exp) - Number(c.iat)).toBe(1800);
  });
});

describe('session_grant_exp and the start window (R5-63, R5-66 a, b; AT-M2-09, AT-M2-25)', () => {
  it('consent writes min(consent + 5,460 s, na + 60 s) with the session id (scheduled)', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 20);
    await toConsented(ctx, inv.id);
    expect(inv.sessionId).not.toBeNull();
    expect(inv.sessionGrantExp).toBe(at(T0 + 35 * MIN + 60_000));
    expect(ctx.fake.writes).toContain('session_grant_exp');
  });

  it('consent on an open window far from its end writes consent + 5,460 s (never past the guard cap)', async () => {
    const ctx = await m2Setup();
    ctx.fake.addDrive({
      mode: 'open_window',
      opensAt: at(T0 - MIN),
      deadlineAt: at(T0 + 600 * MIN),
    });
    const inv = ctx.fake.addDriveInvitation(null);
    await toConsented(ctx, inv.id);
    expect(inv.sessionGrantExp).toBe(at(T0 + 5460 * 1000));
    expect(Date.parse(inv.sessionGrantExp ?? '')).toBeLessThanOrEqual(T0 + 16_200_000);
  });

  it('a D1 row leaves session_grant_exp to the guard default (no explicit write)', async () => {
    const ctx = await m2Setup();
    const inv = ctx.fake.addInvitation();
    await toConsented(ctx, inv.id);
    expect(ctx.fake.writes).not.toContain('session_grant_exp');
    const out = await grant(
      ctx,
      (await ctx.svc.lobbyMint({ invitationId: inv.id, orgId: ORG, nonce: NONCE })).lobbyToken,
    );
    expect(out).not.toHaveProperty('sw');
    expect(ctx.fake.writes).not.toContain('move_grant_exp');
  });

  it('a first start before nb or after na is outside_start_window; inside it returns sw and moves the grant', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 20);
    const lobby = await toConsented(ctx, inv.id);
    expect(await code(grant(ctx, lobby.lobbyToken))).toBe('outside_start_window');
    ctx.setNow(T0 + 20 * MIN);
    const out = await grant(ctx, lobby.lobbyToken);
    expect(out.sw).toEqual({ nb: at(T0 + 20 * MIN), na: at(T0 + 35 * MIN) });
    expect(out.resume).toBe(false);
    const exp = Number(claimsOf(out.sessionToken).exp);
    expect(inv.sessionGrantExp).toBe(at(exp * 1000));
    expect(exp - (T0 + 20 * MIN) / 1000).toBe(1800 + 3600);
    ctx.setNow(T0 + 35 * MIN + 1);
    expect(await code(grant(ctx, lobby.lobbyToken))).toBe('outside_start_window');
  });

  it('the lobby token minted at the lobby’s first minute is still valid at na (AT-M2-10 api part)', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 30);
    const lobby = await toConsented(ctx, inv.id);
    ctx.setNow(T0 + 45 * MIN);
    expect((await grant(ctx, lobby.lobbyToken)).sw?.na).toBe(at(T0 + 45 * MIN));
  });

  it('open window: start anywhere in [opens_at, drive end], sw = that window', async () => {
    const ctx = await m2Setup();
    ctx.fake.addDrive({
      mode: 'open_window',
      opensAt: at(T0 - MIN),
      deadlineAt: at(T0 + 600 * MIN),
    });
    const inv = ctx.fake.addDriveInvitation(null);
    const lobby = await toConsented(ctx, inv.id);
    const out = await grant(ctx, lobby.lobbyToken);
    expect(out.sw).toEqual({ nb: at(T0 - MIN), na: at(T0 + 600 * MIN) });
  });

  it('a cancelled drive refuses a first start', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 20);
    const lobby = await toConsented(ctx, inv.id);
    ctx.setNow(T0 + 20 * MIN);
    const drive = ctx.fake.drives.get(inv.driveId ?? '');
    if (drive !== undefined) drive.status = 'cancelled';
    expect(await code(grant(ctx, lobby.lobbyToken))).toBe('outside_start_window');
  });

  it('a resume (started) or a live DO session skips the window and returns no sw', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 20);
    await toConsented(ctx, inv.id);
    ctx.setNow(T0 + 50 * MIN);
    const fresh = await ctx.svc.lobbyMint({
      invitationId: inv.id,
      orgId: ORG,
      nonce: NONCE,
      sessionLive: true,
    });
    const live = await grant(ctx, fresh.lobbyToken, true);
    expect(live.sw).toBeUndefined();
    inv.status = 'started';
    inv.startedAt = at(T0 + 21 * MIN);
    const resumed = await grant(ctx, fresh.lobbyToken);
    expect(resumed.resume).toBe(true);
    expect(resumed.sw).toBeUndefined();
  });

  it('a submitted drive row re-entering start gets its grant with no session_grant_exp UPDATE (R5-66 b)', async () => {
    const ctx = await m2Setup();
    const { inv } = await scheduledInvite(ctx, 20);
    await toConsented(ctx, inv.id);
    const before = inv.sessionGrantExp;
    inv.status = 'submitted';
    inv.startedAt = at(T0 + 21 * MIN);
    ctx.setNow(T0 + 80 * MIN);
    const fresh = await ctx.svc.lobbyMint({ invitationId: inv.id, orgId: ORG, nonce: NONCE });
    const out = await grant(ctx, fresh.lobbyToken);
    expect(out.resume).toBe(true);
    expect(inv.sessionGrantExp).toBe(before);
  });
});
