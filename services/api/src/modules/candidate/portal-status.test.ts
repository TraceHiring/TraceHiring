// The OTP purpose `status` (specs/m3b-candidate-experience.md B-29, W0-14, W0-27, AT-M3b-37's api half): portalCheck,
// portalMint and the email admit any invitation with a granted consent, whatever became of it since; never a blocked one, and
// never one without a consent. `manage` keeps its own rule (portal.test.ts). Also the move that a decided extra-time request
// gives (B-11, DB-8). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { ORG, type FakeExtraTime } from './candidate.test-helpers.js';
import { OTP_COPY } from './otp-mail.js';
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
import { extraTimeMove } from './schedule.js';
import { GuardRefusal, type ExtraTimeRow, type InvitationWindow } from './store.js';
import { signCandidateToken } from './token.js';

const call = (ctx: M2Ctx, invitationId: string, purpose: 'manage' | 'status' = 'status') => {
  const input = { invitationId, orgId: ORG, purpose };
  return {
    check: () => ctx.run('portalCheck', input),
    mint: () => ctx.run('portalMint', { ...input, nonce: NONCE }),
    send: () =>
      ctx.run('messagingSend', { ...input, code: '123456', idempotencyKey: 'challenge-1' }),
  };
};
const consented = (ctx: M2Ctx, patch: Record<string, unknown> = {}) => {
  const inv = ctx.fake.addInvitation({ status: 'otp_verified' });
  ctx.fake.lobbyAsGateway(inv.id);
  return Object.assign(inv, patch);
};
const PAST = at(T0 - MIN);

describe('purpose `status`', () => {
  it.each([
    ['not started', {}],
    ['past its link expiry', { expiresAt: PAST }],
    ['started', { status: 'started', startedAt: PAST }],
    ['submitted', { status: 'submitted', startedAt: PAST }],
    ['expired', { status: 'expired', expiresAt: PAST }],
    ['revoked (W0-27)', { status: 'revoked' }],
    ['withdrawn', { status: 'withdrawn' }],
  ])('admits an invitation that is %s, once a consent was given', async (_name, patch) => {
    const ctx = await m2Setup();
    const inv = consented(ctx, patch);
    const status = inv.status;
    const { check, mint, send } = call(ctx, inv.id);
    expect(await check()).toEqual({ ok: true });
    expect(await send()).toEqual({ ok: true });
    const { portalToken } = await mint();
    expect(claimsOf(portalToken)).toMatchObject({
      typ: 'portal',
      invitation_id: inv.id,
      candidate_id: inv.candidateId,
      nonce: NONCE,
    });
    expect(inv.status).toBe(status);
  });

  it.each([
    ['no consent yet', { status: 'otp_verified' }, 'step_required'],
    ['never opened', { status: 'sent' }, 'step_required'],
    ['revoked without a consent', { status: 'revoked' }, 'link_revoked'],
    ['expired without a consent', { status: 'expired' }, 'link_expired'],
    ['blocked', { status: 'blocked_age' }, 'not_eligible'],
  ] as const)('refuses: %s', async (_name, patch, answer) => {
    const ctx = await m2Setup();
    const { check, mint, send } = call(ctx, ctx.fake.addInvitation(patch).id);
    expect([await code(check()), await code(mint()), await code(send())]).toEqual([
      answer,
      answer,
      answer,
    ]);
    expect(await ctx.outbox.list(ORG)).toEqual([]);
  });

  it('a blocked person with an older consent stays refused', async () => {
    const ctx = await m2Setup();
    expect(await code(call(ctx, consented(ctx, { status: 'blocked_age' }).id).mint())).toBe(
      'not_eligible',
    );
  });

  it('never opens what `manage` keeps shut: absent and `manage` are the reschedule rule', async () => {
    const ctx = await m2Setup();
    const inv = consented(ctx, { status: 'submitted', startedAt: PAST });
    for (const m of [call(ctx, inv.id, 'manage').check(), call(ctx, inv.id, 'manage').mint()]) {
      expect(await code(m)).toBe('too_late_to_reschedule');
    }
    expect(await code(ctx.run('portalCheck', { invitationId: inv.id, orgId: ORG }))).toBe(
      'too_late_to_reschedule',
    );
    const revoked = consented(ctx, { status: 'revoked' });
    expect(await code(call(ctx, revoked.id, 'manage').check())).toBe('link_revoked');
  });

  it('the email of a row without a drive says what the code is for (D1 path)', async () => {
    const ctx = await m2Setup();
    await call(ctx, consented(ctx, { status: 'submitted', startedAt: PAST }).id).send();
    const [mail] = await ctx.outbox.list(ORG);
    expect(mail?.bodyText).toBe(OTP_COPY.status.body('123456'));
    expect(ctx.mails).toEqual([]);
  });

  it('the email of a drive row says what the code is for, outside every window', async () => {
    const ctx = await m2Setup();
    ctx.fake.addDrive();
    const slot = ctx.fake.addSlot({ startsAt: at(T0 + 180 * MIN) });
    const inv = ctx.fake.addDriveInvitation(slot, { status: 'otp_verified' });
    ctx.fake.lobbyAsGateway(inv.id);
    Object.assign(inv, { status: 'submitted', startedAt: PAST });
    await call(ctx, inv.id).send();
    expect(ctx.mails.map((m) => m.purpose)).toEqual(['status']);
  });
});

describe('a withdrawn invitation (§3.6)', () => {
  it('gets no lobby code, no lobby token and no session', async () => {
    const ctx = await m2Setup();
    const inv = consented(ctx);
    const { lobbyToken } = await ctx.svc.lobbyMint({
      invitationId: inv.id,
      orgId: ORG,
      nonce: NONCE,
    });
    inv.status = 'withdrawn';
    const ids = { invitationId: inv.id, orgId: ORG };
    for (const refused of [
      ctx.run('messagingSend', { ...ids, code: '123456', idempotencyKey: 'c' }),
      ctx.run('lobbyMint', { ...ids, nonce: NONCE }),
      ctx.run('photoPermit', { lobbyToken }),
      ctx.run('sessionGrant', {
        lobbyToken,
        rulesAcknowledged: true,
        photo: { skippedReason: 'declined' },
      }),
    ]) {
      expect(await code(refused)).toBe('withdrawn');
    }
  });
});

describe('the move of a decided extra-time request (B-11, E14)', () => {
  /** A consented drive row on a slot that passes at T0 + 3 h + 15 min, with a request the candidate put to the employer. */
  const world = async (patch: Partial<FakeExtraTime> = {}) => {
    const ctx = await m2Setup();
    ctx.fake.addDrive({ selfRescheduleAllowed: false });
    const a = ctx.fake.addSlot({ startsAt: at(T0 + 180 * MIN) });
    const b = ctx.fake.addSlot({ startsAt: at(T0 + 600 * MIN) });
    const full = ctx.fake.addSlot({ startsAt: at(T0 + 660 * MIN), capacity: 1, booked: 1 });
    const inv = ctx.fake.addDriveInvitation(a, { status: 'otp_verified' });
    ctx.setNow(T0 + 170 * MIN);
    ctx.fake.lobbyAsGateway(inv.id);
    ctx.fake.extraTime.set(inv.id, {
      choice: 'ask',
      requestedPct: 50,
      policyMaxPct: 25,
      status: 'approved',
      grantedPct: 50,
      decisionDueAt: at(T0 + 48 * 60 * MIN),
      rescheduleUsed: false,
      ...patch,
    });
    const iat = (T0 + 170 * MIN) / 1000;
    const portalToken = await signCandidateToken(ctx.keys.signer, {
      ...{ sub: inv.candidateId, candidate_id: inv.candidateId, invitation_id: inv.id },
      ...{ org_id: ORG, typ: 'portal', nonce: NONCE, iat, exp: iat + 1800 },
    });
    const move = (toSlotId: string, sessionLive?: boolean) =>
      ctx.run('portalReschedule', {
        portalToken,
        toSlotId,
        ...(sessionLive === undefined ? {} : { sessionLive }),
      });
    return { ctx, a, b, full, inv, move, portalToken };
  };

  it('is offered although the drive has no self-reschedule and a grant is live, and does not use that one up', async () => {
    const w = await world();
    expect(await call(w.ctx, w.inv.id, 'manage').check()).toEqual({ ok: true });
    const { slots } = await w.ctx.run('portalSlots', { portalToken: w.portalToken });
    expect(slots.map((s) => s.slotId)).toContain(w.b.id);
    expect(await w.move(w.b.id)).toEqual({ ok: true, slotStartsAt: w.b.startsAt });
    expect(w.inv.selfReschedulesUsed).toBe(0);
    expect(w.ctx.fake.writes).not.toContain('self_reschedule');
  });

  it('works once, and is not offered again; then the self-reschedule, where the drive has it and no grant is live', async () => {
    const w = await world();
    await w.move(w.b.id);
    // D2-DB-3: neither a code, a token, a slot nor a move.
    const { check, mint } = call(w.ctx, w.inv.id, 'manage');
    const slots = w.ctx.run('portalSlots', { portalToken: w.portalToken });
    for (const refused of [check(), mint(), slots, w.move(w.a.id)]) {
      expect(await code(refused)).toBe('too_late_to_reschedule');
    }
    expect(w.inv.slotId).toBe(w.b.id);
    const drive = w.ctx.fake.drives.get(w.inv.driveId ?? '');
    if (drive !== undefined) drive.selfRescheduleAllowed = true;
    // The grant of the consent has run out: the ordinary rule opens.
    w.inv.sessionGrantExp = at(T0);
    expect(await w.move(w.a.id)).toEqual({ ok: true, slotStartsAt: w.a.startsAt });
    expect(w.inv.selfReschedulesUsed).toBe(1);
  });

  it.each([
    ['pending', { status: 'pending', grantedPct: null }],
    ['the automatic amount', { status: 'auto_approved', choice: 'auto', requestedPct: 25 }],
    ['start now', { status: 'auto_approved', choice: 'start_now', grantedPct: 25 }],
  ] as const)('is not offered for a request that is %s', async (_name, patch) => {
    const w = await world(patch);
    expect(await code(call(w.ctx, w.inv.id, 'manage').check())).toBe('too_late_to_reschedule');
    expect(await code(w.move(w.b.id))).toBe('too_late_to_reschedule');
  });

  it('refuses a slot the portal does not offer, a full one, a live session and a started test', async () => {
    const w = await world();
    const foreign = w.ctx.fake.addSlot({ startsAt: at(T0 + 700 * MIN), driveId: 'other' });
    const past = w.ctx.fake.addSlot({ startsAt: at(T0 + 60 * MIN) });
    expect(await code(w.move(foreign.id))).toBe('bad_request');
    expect(await code(w.move(past.id))).toBe('bad_request');
    expect(await code(w.move(w.full.id))).toBe('slot_full');
    expect(await code(w.move(w.b.id, true))).toBe('too_late_to_reschedule');
    w.inv.status = 'started';
    expect(await code(w.move(w.b.id))).toBe('too_late_to_reschedule');
    expect(w.inv.slotId).toBe(w.a.id);
  });

  it('a second move that crossed the first is refused by the database: reschedule_used', async () => {
    const w = await world();
    w.ctx.fake.rescheduleFaults.push(new GuardRefusal('reschedule_used'));
    expect(await code(w.move(w.b.id))).toBe('reschedule_used');
  });

  it('is for a running drive with slots only: extraTimeMove by mode and drive status', () => {
    const w: InvitationWindow = {
      mode: 'scheduled',
      driveStatus: 'scheduled',
      nb: PAST,
      na: PAST,
      lobbyOpensAt: PAST,
      driveEnd: PAST,
      deadlineAt: PAST,
      selfRescheduleAllowed: false,
      selfReschedulesUsed: 0,
    };
    const request: ExtraTimeRow = {
      choice: 'ask',
      status: 'approved',
      requestedPct: 50,
      grantedPct: 50,
      moved: false,
    };
    const offered = (patch: Partial<InvitationWindow>) =>
      extraTimeMove({ ...w, ...patch }, { status: 'otp_verified' }, request, false);
    expect(offered({})).toBe(true);
    expect(offered({ mode: 'open_window' })).toBe(false);
    for (const driveStatus of ['draft', 'closed', 'cancelled'] as const) {
      expect(offered({ driveStatus }), driveStatus).toBe(false);
    }
  });

  it('a deadlock is retried once', async () => {
    const w = await world();
    w.ctx.fake.rescheduleFaults.push(Object.assign(new Error('deadlock'), { code: '40P01' }));
    expect(await w.move(w.b.id)).toEqual({ ok: true, slotStartsAt: w.b.startsAt });
  });
});
