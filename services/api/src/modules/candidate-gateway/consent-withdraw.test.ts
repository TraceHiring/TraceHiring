// AT-M3b-05, the gateway's half (specs/m3b-candidate-experience.md §3.6, B-27, W0-14, W0-24, W0-27): the withdrawal writes the
// request first and the consent second, in one transaction, with a lobby or a portal token; it is idempotent, has no expiry
// and survives one deadlock. The stage and its effects are the database's (rls_m3b_withdrawal). Synthetic data only.
import { describe, expect, it } from 'vitest';
import {
  ORG,
  codeOf,
  gatewayDeps,
  gatewaySetup,
  type FakeInvitation,
} from '../candidate/candidate.test-helpers.js';
import { createCandidateService } from '../candidate/service.js';
import { consentWithdraw } from './steps.js';
import { SQL } from './sql.js';

const setup = async () => {
  const s = await gatewaySetup(SQL);
  const withdraw = async (inv: FakeInvitation, typ: 'lobby' | 'session' | 'portal' = 'lobby') =>
    consentWithdraw(s.env, await s.tokenFor(inv, typ), s.rt);
  const deadlock = () => Object.assign(new Error('deadlock detected'), { code: '40P01' });
  return { ...s, withdraw, deadlock };
};
const PAST = '2026-10-01T00:00:00.000Z';

describe('consentWithdraw', () => {
  it('writes the request, then the consent (W0-24), on one connection', async () => {
    const s = await setup();
    const inv = s.consented();
    expect(await s.withdraw(inv)).toEqual({ state: 'withdrawn' });
    expect(s.fake.gatewayCalls.map((c) => c.text)).toEqual([
      SQL.setRole,
      SQL.setClaims,
      SQL.invitation,
      SQL.requestWithdrawal,
      SQL.withdrawConsent,
    ]);
    expect(s.fake.withdrawals.get(inv.id)).toMatchObject({ stage: 'lobby', consent: true });
    expect(inv.status).toBe('withdrawn');
    expect(s.fake.gatewayHandles).toEqual({ opened: 1, began: 1, closed: 1 });
  });

  it('a repeated call, also with a fresh portal token, changes nothing and answers the same (W0-14)', async () => {
    const s = await setup();
    const inv = s.consented();
    await s.withdraw(inv);
    const stored = structuredClone(s.fake.withdrawals.get(inv.id));
    s.fake.clock.now += 3_600_000;
    expect(await s.withdraw(inv, 'portal')).toEqual({ state: 'withdrawn' });
    expect(await s.withdraw(inv)).toEqual({ state: 'withdrawn' });
    expect(s.fake.withdrawals.get(inv.id)).toEqual(stored);
  });

  it.each([
    ['past its link expiry', { expiresAt: PAST }],
    ['expired', { status: 'expired', expiresAt: PAST }],
    ['revoked (W0-27)', { status: 'revoked' }],
  ] as const)('is possible on an invitation that is %s', async (_name, patch) => {
    const s = await setup();
    const inv = s.consented(patch);
    expect(await s.withdraw(inv, 'portal')).toEqual({ state: 'withdrawn' });
    expect(s.fake.withdrawals.get(inv.id)?.stage).toBe('lobby');
  });

  it('after the start only a portal token withdraws; a lobby token is a conflict and nothing is kept', async () => {
    const s = await setup();
    const inv = s.consented({ status: 'submitted', startedAt: PAST });
    expect(await codeOf(s.withdraw(inv))).toBe('conflict');
    expect(s.fake.withdrawals.size).toBe(0);
    expect(await s.withdraw(inv, 'portal')).toEqual({ state: 'withdrawn' });
    expect(s.fake.withdrawals.get(inv.id)?.stage).toBe('after_end');
    expect(inv.status).toBe('submitted');
  });

  it('refuses without a consent, for a blocked person, and with a session token', async () => {
    const s = await setup();
    expect(await codeOf(s.withdraw(s.adult()))).toBe('step_required');
    expect(await codeOf(s.withdraw(s.adult({ status: 'blocked_age' }), 'portal'))).toBe(
      'not_eligible',
    );
    expect(await codeOf(s.withdraw(s.consented(), 'session'))).toBe('token_invalid');
    expect(s.fake.withdrawals.size).toBe(0);
  });

  it('an expired token of either type is token_expired, so the caller asks for a fresh one', async () => {
    const s = await setup();
    const inv = s.consented();
    const iat = Math.floor(s.fake.clock.now / 1000) - 3600;
    for (const typ of ['lobby', 'portal'] as const) {
      const token = await s.tokenFor(inv, typ, { iat, exp: iat + 1800 });
      expect(await codeOf(consentWithdraw(s.env, token, s.rt))).toBe('token_expired');
    }
    expect(s.fake.gatewayHandles.opened).toBe(0);
  });

  it('a deadlock with a staff slot edit is tried once more, as a whole transaction', async () => {
    const s = await setup();
    const inv = s.consented();
    s.fake.gatewayFaults.push({ text: SQL.withdrawConsent, error: s.deadlock() });
    expect(await s.withdraw(inv)).toEqual({ state: 'withdrawn' });
    expect(s.ran(SQL.requestWithdrawal)).toBe(2);
    expect(s.fake.withdrawals.get(inv.id)?.consent).toBe(true);
    expect(s.fake.gatewayHandles).toEqual({ opened: 2, began: 2, closed: 2 });
  });

  it('a second deadlock, or any other failure, reaches the caller with nothing kept', async () => {
    const s = await setup();
    const inv = s.consented();
    s.fake.gatewayFaults.push(
      { text: SQL.withdrawConsent, error: s.deadlock() },
      { text: SQL.withdrawConsent, error: s.deadlock() },
    );
    expect(await codeOf(s.withdraw(inv))).toBe('deadlock detected');
    s.fake.gatewayFaults.push({
      text: SQL.withdrawConsent,
      error: Object.assign(new Error('lost'), { code: '08006' }),
    });
    expect(await codeOf(s.withdraw(inv))).toBe('lost');
    expect(s.fake.withdrawals.size).toBe(0);
    expect(inv.status).toBe('otp_verified');
  });

  it('after it every other lobby step is refused as withdrawn', async () => {
    const s = await setup();
    const inv = s.consented();
    await s.withdraw(inv);
    const token = await s.tokenFor(inv);
    const steps = await import('./steps.js');
    const shown = { noticeVersionId: 'x', renderedSha256: 'a'.repeat(64) };
    for (const call of [
      steps.ageDeclare(s.env, token, true, s.rt),
      steps.noticeGet(s.env, token, s.rt),
      steps.consentRecord(s.env, token, shown, s.rt),
      steps.extraTimeStartNow(s.env, token, s.rt),
    ]) {
      expect(await codeOf(call)).toBe('withdrawn');
    }
  });
});

describe('after a withdrawal the only way in is purpose `status` (D2-SEC-1)', () => {
  /** The whole path: the status code's portal token from the candidate service, then the gateway's withdrawal with it. */
  const service = (s: Awaited<ReturnType<typeof setup>>) =>
    createCandidateService({
      ...gatewayDeps().deps,
      store: s.fake.store,
      signer: async () => s.keys.signer,
      verifyKeys: async () => s.keys.keys,
      outbox: { write: async () => {} },
      now: s.rt.now,
      newId: () => 'unused',
      newNonce: () => 'session-nonce-0123456789',
    });

  it.each([
    ['suspended', 'started', 'suspended_awaiting_reschedule'],
    ['submitted', 'submitted', 'submitted'],
  ] as const)('a %s test, whose invitation keeps its status', async (_name, status, state) => {
    const s = await setup();
    const svc = service(s);
    const inv = s.consented({ status, startedAt: PAST });
    s.fake.sessions.set(inv.id, {
      ...{ state, submittedAt: null, receiptRef: null, reportDueAt: null },
      ...{ startPhoto: false, voiceAnswers: [] },
    });
    const ids = { invitationId: inv.id, orgId: ORG };
    const nonce = 'portal-nonce-0123456789';
    const { lobbyToken } = await svc.lobbyMint({ ...ids, nonce });
    const waysIn = () => ({
      messagingSend: svc.messagingSend({ ...ids, code: '123456', idempotencyKey: 'c' }),
      lobbyMint: svc.lobbyMint({ ...ids, nonce }),
      lobbyMintLive: svc.lobbyMint({ ...ids, nonce, sessionLive: true }),
      photoPermit: svc.photoPermit({ lobbyToken }),
      sessionGrant: svc.sessionGrant({
        lobbyToken,
        rulesAcknowledged: true,
        photo: { skippedReason: 'declined' },
      }),
    });
    for (const [name, call] of Object.entries(waysIn()))
      expect(await codeOf(call), name).toBe('ok');

    const { portalToken } = await svc.portalMint({ ...ids, nonce, purpose: 'status' });
    await consentWithdraw(s.env, portalToken, s.rt);
    expect(s.fake.withdrawals.get(inv.id)?.stage).toBe('after_end');
    expect(inv.status).toBe(status);
    for (const [name, call] of Object.entries(waysIn())) {
      expect(await codeOf(call), name).toBe('withdrawn');
    }
    expect(await codeOf(svc.portalCheck({ ...ids, purpose: 'manage' }))).toBe('withdrawn');
    expect(await svc.portalCheck({ ...ids, purpose: 'status' })).toEqual({ ok: true });
    expect(await codeOf(svc.portalMint({ ...ids, nonce, purpose: 'status' }))).toBe('ok');
  });

  it('a revoked invitation too: the withdrawal is the answer, not the revoke', async () => {
    const s = await setup();
    const inv = s.consented({ status: 'revoked' });
    await s.withdraw(inv, 'portal');
    const mint = service(s).lobbyMint({ invitationId: inv.id, orgId: ORG, nonce: 'n'.repeat(22) });
    expect(await codeOf(mint)).toBe('withdrawn');
  });
});
