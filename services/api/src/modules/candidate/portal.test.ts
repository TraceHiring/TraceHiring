// AT-M2-07 (api half) and AT-M2-21: the portal methods and the SEC-B6-1 manage pre-check (specs/m2-scheduling-invites.md
// §6.6, M2-11, E10, E11, E25, R5-19, R5-21, R5-24, R5-65 e, R5-66 c; build-notes "B4 first reviews" a, e). One
// self-reschedule, up to 2 h before the slot or after a missed window; the portal token (1,800 s) works only while a
// reschedule is still possible (never after a start, a revoke, a used reschedule, or while a DO session is live);
// availability is a boolean and the invitation comes only from the verified token (rule 5). Synthetic data only.
import { PortalSlotsRes } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { ORG } from './candidate.test-helpers.js';
import type { ApiDb } from './api-db.js';
import { PORTAL_SLOT_LIMIT, GuardRefusal, SQL, createSqlCandidateStore } from './store.js';
import { signCandidateToken, verifyCandidateToken } from './token.js';
import {
  MIN,
  NONCE,
  T0,
  at,
  claimsOf,
  code,
  m2Setup,
  type M2Ctx,
} from './schedule.test-helpers.js';

/** A drive with three slots (T0 + 3 h, + 4 h, + 5 h) and one invitation booked on the first. */
const world = async (inv: Parameters<M2Ctx['fake']['addDriveInvitation']>[1] = {}) => {
  const ctx = await m2Setup();
  ctx.fake.addDrive();
  const a = ctx.fake.addSlot({ startsAt: at(T0 + 180 * MIN) });
  const b = ctx.fake.addSlot({ startsAt: at(T0 + 240 * MIN) });
  const c = ctx.fake.addSlot({ startsAt: at(T0 + 300 * MIN), capacity: 1, booked: 1 });
  const invitation = ctx.fake.addDriveInvitation(a, inv);
  return { ctx, a, b, c, inv: invitation };
};

const mint = (ctx: M2Ctx, invitationId: string, sessionLive?: boolean) =>
  ctx.svc.portalMint({
    invitationId,
    orgId: ORG,
    nonce: NONCE,
    ...(sessionLive === undefined ? {} : { sessionLive }),
  });

const check = (ctx: M2Ctx, invitationId: string, sessionLive?: boolean) =>
  ctx.run('portalCheck', {
    invitationId,
    orgId: ORG,
    ...(sessionLive === undefined ? {} : { sessionLive }),
  });

describe('portalMint (R5-19, R5-21)', () => {
  it('mints a portal token of 1,800 s on the verified nonce', async () => {
    const { ctx, inv } = await world();
    const out = await mint(ctx, inv.id);
    const claims = await verifyCandidateToken(out.portalToken, ctx.keys.keys, 'portal', T0 / 1000);
    expect(claims).toMatchObject({
      typ: 'portal',
      invitation_id: inv.id,
      nonce: NONCE,
      org_id: ORG,
    });
    expect(claims.exp - claims.iat).toBe(1800);
    expect(out.expiresAt).toBe(at(T0 + 1800 * 1000));
    // A portal token is never a lobby token (AT-M2-34 api half).
    await expect(
      verifyCandidateToken(out.portalToken, ctx.keys.keys, 'lobby', T0 / 1000),
    ).rejects.toThrow('token_invalid');
  });

  it.each([
    ['a used reschedule', { selfReschedulesUsed: 1 }, 'reschedule_used'],
    ['a started session', { status: 'started' as const }, 'too_late_to_reschedule'],
    ['a submitted session', { status: 'submitted' as const }, 'too_late_to_reschedule'],
    ['a revoked link', { status: 'revoked' as const }, 'link_revoked'],
    ['an expired link', { status: 'expired' as const }, 'link_expired'],
  ])('refuses %s', async (_name, patch, expected) => {
    const { ctx, inv } = await world(patch);
    expect(await code(mint(ctx, inv.id))).toBe(expected);
  });

  it('refuses within 2 h of the slot, allows exactly 2 h before and after a missed window (E11)', async () => {
    const { ctx, inv } = await world();
    ctx.setNow(T0 + 60 * MIN);
    expect(await code(mint(ctx, inv.id))).toBe('ok');
    ctx.setNow(T0 + 60 * MIN + 1);
    expect(await code(mint(ctx, inv.id))).toBe('too_late_to_reschedule');
    ctx.setNow(T0 + 195 * MIN);
    expect(await code(mint(ctx, inv.id))).toBe('too_late_to_reschedule');
    ctx.setNow(T0 + 195 * MIN + 1);
    expect(await code(mint(ctx, inv.id))).toBe('ok');
  });

  it('refuses while the DO holds a session, a drive that switched it off, and a D1 row', async () => {
    const { ctx, inv } = await world();
    expect(await code(mint(ctx, inv.id, true))).toBe('too_late_to_reschedule');
    const drive = ctx.fake.drives.get(inv.driveId ?? '');
    if (drive !== undefined) drive.selfRescheduleAllowed = false;
    expect(await code(mint(ctx, inv.id))).toBe('too_late_to_reschedule');
    const d1 = ctx.fake.addInvitation();
    expect(await code(mint(ctx, d1.id))).toBe('too_late_to_reschedule');
  });
});

describe('portalSlots (AT-M2-21, E25, rule 5)', () => {
  it('lists other future open slots of the drive with an availability boolean only', async () => {
    const { ctx, inv, b, c } = await world();
    const token = (await mint(ctx, inv.id)).portalToken;
    const out = await ctx.run('portalSlots', { portalToken: token });
    expect(out).toEqual({
      slots: [
        { slotId: b.id, startsAt: b.startsAt, available: true },
        { slotId: c.id, startsAt: c.startsAt, available: false },
      ],
    });
    expect(PortalSlotsRes.safeParse(out).success).toBe(true);
    for (const slot of out.slots)
      expect(Object.keys(slot).sort()).toEqual(['available', 'slotId', 'startsAt']);
    expect(JSON.stringify(out)).not.toMatch(/booked|capacity|Candidate|@/);
  });

  it('refuses a lobby token, and a portal token once the reschedule is used or the session started', async () => {
    const { ctx, inv, b } = await world();
    const token = (await mint(ctx, inv.id)).portalToken;
    const lobbyClaims = { ...claimsOf(token), typ: 'lobby' };
    const lobby = await signCandidateToken(ctx.keys.signer, lobbyClaims);
    expect(await code(ctx.run('portalSlots', { portalToken: lobby }))).toBe('token_invalid');
    await ctx.run('portalReschedule', { portalToken: token, toSlotId: b.id });
    expect(await code(ctx.run('portalSlots', { portalToken: token }))).toBe('reschedule_used');
    inv.selfReschedulesUsed = 0;
    inv.status = 'started';
    expect(await code(ctx.run('portalSlots', { portalToken: token }))).toBe(
      'too_late_to_reschedule',
    );
  });

  it('a portal token past its exp is token_expired', async () => {
    const { ctx, inv } = await world();
    const token = (await mint(ctx, inv.id)).portalToken;
    ctx.setNow(T0 + 1800 * 1000);
    expect(await code(ctx.run('portalSlots', { portalToken: token }))).toBe('token_expired');
  });
});

describe('portalSlots statement (DB-B2-7)', () => {
  it('caps the list in SQL (limit 500 after the function’s starts_at, id order), not in memory', async () => {
    const texts: string[] = [];
    const rows = Array.from({ length: 3 }, (_, i) => ({
      slot_id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(i + 1).padStart(12, '0')}`,
      starts_at: at(T0 + (i + 1) * 60 * MIN),
      available: true,
    }));
    const db: ApiDb = {
      withOrg: async (_org, fn) =>
        fn({
          query: async <R extends object>(text: string): Promise<R[]> => {
            texts.push(text);
            return rows as unknown as R[];
          },
        }),
    };
    const out = await createSqlCandidateStore(db).withOrg(ORG, (s) =>
      s.portalSlots('66666666-6666-4666-8666-000000000001'),
    );
    expect(out).toHaveLength(3);
    expect(texts).toEqual([SQL.portalSlots]);
    expect(SQL.portalSlots).toMatch(
      /from private\.portal_slots\(\$1::uuid, \$2::uuid\) limit 500$/,
    );
    expect(PORTAL_SLOT_LIMIT).toBe(500);
  });
});

describe('portalReschedule (AT-M2-07 api half, E10)', () => {
  it('moves to the chosen slot once and answers its start; a second time is reschedule_used', async () => {
    const { ctx, inv, a, b } = await world();
    const token = (await mint(ctx, inv.id)).portalToken;
    const out = await ctx.run('portalReschedule', { portalToken: token, toSlotId: b.id });
    expect(out).toEqual({ ok: true, slotStartsAt: b.startsAt });
    expect(inv.slotId).toBe(b.id);
    expect(inv.selfReschedulesUsed).toBe(1);
    expect([a.booked, b.booked]).toEqual([0, 1]);
    expect(await code(ctx.run('portalReschedule', { portalToken: token, toSlotId: a.id }))).toBe(
      'reschedule_used',
    );
  });

  it('a full slot is slot_full; another drive’s slot is bad_request; nothing moves', async () => {
    const { ctx, inv, a, c } = await world();
    const other = ctx.fake.addSlot({
      startsAt: at(T0 + 360 * MIN),
      driveId: '99999999-9999-4999-8999-000000000002',
    });
    const token = (await mint(ctx, inv.id)).portalToken;
    expect(await code(ctx.run('portalReschedule', { portalToken: token, toSlotId: c.id }))).toBe(
      'slot_full',
    );
    expect(
      await code(ctx.run('portalReschedule', { portalToken: token, toSlotId: other.id })),
    ).toBe('bad_request');
    expect(inv.slotId).toBe(a.id);
    expect(inv.selfReschedulesUsed).toBe(0);
  });

  it('refuses while the DO holds a session (R5-66 c)', async () => {
    const { ctx, inv, b } = await world();
    const token = (await mint(ctx, inv.id)).portalToken;
    expect(
      await code(
        ctx.run('portalReschedule', { portalToken: token, toSlotId: b.id, sessionLive: true }),
      ),
    ).toBe('too_late_to_reschedule');
    expect(inv.selfReschedulesUsed).toBe(0);
  });

  it('another invitation’s id in the body is refused by the strict input, never read (AT-M2-21)', async () => {
    const { ctx, inv, b } = await world();
    const other = ctx.fake.addDriveInvitation(null);
    const token = (await mint(ctx, inv.id)).portalToken;
    expect(
      await code(
        ctx.run('portalReschedule', { portalToken: token, toSlotId: b.id, invitationId: other.id }),
      ),
    ).toBe('bad_request');
    expect(other.selfReschedulesUsed).toBe(0);
  });

  it('retries once after a deadlock (40P01), and fails closed after a second one (R5-65 e)', async () => {
    const deadlock = () => Object.assign(new Error('deadlock detected'), { code: '40P01' });
    const { ctx, inv, b } = await world();
    const token = (await mint(ctx, inv.id)).portalToken;
    ctx.fake.rescheduleFaults.push(deadlock());
    expect(await ctx.run('portalReschedule', { portalToken: token, toSlotId: b.id })).toEqual({
      ok: true,
      slotStartsAt: b.startsAt,
    });

    const again = await world();
    const t2 = (await mint(again.ctx, again.inv.id)).portalToken;
    again.ctx.fake.rescheduleFaults.push(deadlock(), deadlock());
    expect(
      await code(again.ctx.run('portalReschedule', { portalToken: t2, toSlotId: again.b.id })),
    ).toBe('unavailable');
    expect(again.inv.selfReschedulesUsed).toBe(0);
    expect(again.ctx.lines.join('\n')).toContain('40P01');
  });
});

describe('portalCheck (SEC-B6-1 server half)', () => {
  it('answers ok while a self-reschedule is possible', async () => {
    const { ctx, inv } = await world();
    expect(await check(ctx, inv.id)).toEqual({ ok: true });
  });

  it('refuses reschedule_used, too_late_to_reschedule (2 h, started, live session) and dead links', async () => {
    const used = await world({ selfReschedulesUsed: 1 });
    expect(await code(check(used.ctx, used.inv.id))).toBe('reschedule_used');
    const late = await world();
    late.ctx.setNow(T0 + 120 * MIN);
    expect(await code(check(late.ctx, late.inv.id))).toBe('too_late_to_reschedule');
    const started = await world({ status: 'started' });
    expect(await code(check(started.ctx, started.inv.id))).toBe('too_late_to_reschedule');
    const live = await world();
    expect(await code(check(live.ctx, live.inv.id, true))).toBe('too_late_to_reschedule');
    const revoked = await world({ status: 'revoked' });
    expect(await code(check(revoked.ctx, revoked.inv.id))).toBe('link_revoked');
    const missed = await world();
    missed.ctx.setNow(T0 + 196 * MIN);
    expect(await check(missed.ctx, missed.inv.id)).toEqual({ ok: true });
  });

  it('refuses an unknown key (the input is strict) and never mints anything', async () => {
    const { ctx, inv } = await world();
    expect(
      await code(ctx.run('portalCheck', { invitationId: inv.id, orgId: ORG, nonce: NONCE })),
    ).toBe('bad_request');
    expect(ctx.mails).toEqual([]);
  });
});

describe('a live session grant blocks every portal step (DB-B2-3, R4-4)', () => {
  // A grant minted at na − 10 s moved session_grant_exp to the session token's exp (≤ 3 h later). The SessionDO is not
  // created yet (peek: not live) and the window counts as missed right after na, yet the candidate still holds a valid
  // session token for the old slot. No portal step may answer until that grant has expired.
  const SESSION = '88888888-8888-4888-8888-0000000000bb';
  const grantExp = T0 + 195 * MIN - 10_000 + (1800 + 3600) * 1000;
  const granted = () =>
    world({
      status: 'otp_verified',
      adultSelfDeclared: true,
      sessionId: SESSION,
      sessionGrantExp: at(grantExp),
    });

  it('portalCheck, portalMint and the manage email refuse until the grant expires', async () => {
    const { ctx, inv } = await granted();
    ctx.setNow(T0 + 196 * MIN);
    expect(await code(check(ctx, inv.id))).toBe('too_late_to_reschedule');
    expect(await code(mint(ctx, inv.id))).toBe('too_late_to_reschedule');
    expect(
      await code(
        ctx.run('messagingSend', {
          invitationId: inv.id,
          orgId: ORG,
          code: '654321',
          idempotencyKey: 'challenge-11',
          purpose: 'manage',
        }),
      ),
    ).toBe('too_late_to_reschedule');
    expect(ctx.mails).toEqual([]);
    ctx.setNow(grantExp);
    expect(await code(check(ctx, inv.id))).toBe('too_late_to_reschedule');
    ctx.setNow(grantExp + 1);
    expect(await check(ctx, inv.id)).toEqual({ ok: true });
    expect(await code(mint(ctx, inv.id))).toBe('ok');
  });

  it('portalSlots and portalReschedule refuse a portal token minted before the grant, and nothing moves', async () => {
    const { ctx, inv, a, b } = await world();
    const token = (await mint(ctx, inv.id)).portalToken;
    inv.status = 'otp_verified';
    inv.sessionId = SESSION;
    inv.sessionGrantExp = at(T0 + 1000 * MIN);
    expect(await code(ctx.run('portalSlots', { portalToken: token }))).toBe(
      'too_late_to_reschedule',
    );
    expect(await code(ctx.run('portalReschedule', { portalToken: token, toSlotId: b.id }))).toBe(
      'too_late_to_reschedule',
    );
    expect(inv.slotId).toBe(a.id);
    expect(inv.selfReschedulesUsed).toBe(0);
    expect(ctx.fake.writes).not.toContain('self_reschedule');
  });

  it('the database refusal of a live grant (lead ask, guard text) maps to too_late_to_reschedule', async () => {
    const { ctx, inv, b } = await world();
    const token = (await mint(ctx, inv.id)).portalToken;
    ctx.fake.rescheduleFaults.push(new GuardRefusal('a live session grant blocks this change'));
    expect(await code(ctx.run('portalReschedule', { portalToken: token, toSlotId: b.id }))).toBe(
      'too_late_to_reschedule',
    );
    expect(inv.selfReschedulesUsed).toBe(0);
  });

  it('a consented row whose grant has expired (window missed) may still reschedule', async () => {
    const { ctx, inv } = await world({
      status: 'otp_verified',
      adultSelfDeclared: true,
      sessionId: SESSION,
      sessionGrantExp: at(T0 + 196 * MIN),
    });
    ctx.setNow(T0 + 196 * MIN + 1);
    expect(await check(ctx, inv.id)).toEqual({ ok: true });
  });
});

describe('the manage OTP email (messagingSend purpose manage)', () => {
  it('sends the manage copy only while a reschedule is possible', async () => {
    const { ctx, inv } = await world();
    await ctx.run('messagingSend', {
      invitationId: inv.id,
      orgId: ORG,
      code: '654321',
      idempotencyKey: 'challenge-9',
      purpose: 'manage',
    });
    expect(ctx.mails.map((m) => m.purpose)).toEqual(['manage']);
    inv.selfReschedulesUsed = 1;
    expect(
      await code(
        ctx.run('messagingSend', {
          invitationId: inv.id,
          orgId: ORG,
          code: '654321',
          idempotencyKey: 'challenge-10',
          purpose: 'manage',
        }),
      ),
    ).toBe('reschedule_used');
    expect(ctx.mails).toHaveLength(1);
  });
});
