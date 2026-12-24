// AT-M3b-09, the grant's half (specs/m3b-candidate-experience.md B-11, B-12, B-14, SEC-3): sessionGrant counts the decided
// extra time from the database, waits for a pending decision before a first start, and its longest token fits the cap that
// invitations_guard puts on session_grant_exp (now() + 18,300 s) with the two clocks up to 300 s apart. The guard itself is
// pgTAP's (rls_m3b_sessions). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { ORG, TV, type FakeExtraTime } from './candidate.test-helpers.js';
import {
  MIN,
  NONCE,
  T0,
  claimsOf,
  code,
  grant,
  m2Setup,
  scheduledInvite,
  toConsented,
} from './schedule.test-helpers.js';
import { createCandidateService } from './service.js';
import { SESSION_TTL_CAP_SECONDS } from './token.js';

const decided = (patch: Partial<FakeExtraTime> = {}): FakeExtraTime => ({
  choice: 'ask',
  requestedPct: 100,
  policyMaxPct: 25,
  status: 'approved',
  grantedPct: 100,
  decisionDueAt: null,
  rescheduleUsed: false,
  ...patch,
});
const START = (lobbyToken: string) => ({
  lobbyToken,
  rulesAcknowledged: true as const,
  photo: { skippedReason: 'declined' as const },
});
const PENDING = decided({ status: 'pending', grantedPct: null });

/** A consented invitation of a 7,200 s test at its slot's start. */
const world = async (request: FakeExtraTime | null, seconds = 7200) => {
  const ctx = await m2Setup();
  const tv = ctx.fake.testVersions.get(TV);
  if (tv !== undefined) tv.totalTimeSeconds = seconds;
  const { inv } = await scheduledInvite(ctx, 20);
  const { lobbyToken } = await toConsented(ctx, inv.id);
  if (request !== null) ctx.fake.extraTime.set(inv.id, request);
  ctx.setNow(T0 + 20 * MIN);
  return { ctx, inv, lobbyToken };
};

describe('the longest token fits the database’s cap', () => {
  it.each([-300, -60, 0, 299])('with the Worker’s clock %i s from the database’s', async (skew) => {
    const { ctx, inv, lobbyToken } = await world(decided());
    ctx.deps.now = () => ctx.fake.clock.now + skew * 1000;
    // The start window is judged by the Worker's clock too: stay inside it.
    ctx.setNow(T0 + 26 * MIN);
    const out = await grant(ctx, lobbyToken);
    const { iat, exp } = claimsOf(out.sessionToken) as { iat: number; exp: number };
    expect(exp - iat).toBe(SESSION_TTL_CAP_SECONDS);
    expect(Date.parse(inv.sessionGrantExp ?? '')).toBe(exp * 1000);
  });

  it('a clock further ahead than that is refused by the guard, and nothing is granted', async () => {
    const { ctx, inv, lobbyToken } = await world(decided());
    const before = inv.sessionGrantExp;
    ctx.deps.now = () => ctx.fake.clock.now + 301_000;
    expect(await code(grant(ctx, lobbyToken))).toBe('TRACE_GUARD: refused');
    expect(inv.sessionGrantExp).toBe(before);
  });
});

describe('the granted extra time (B-12)', () => {
  it.each([
    ['none asked', null, 0, 0],
    ['automatic', decided({ choice: 'auto', requestedPct: 25, grantedPct: 25 }), 25, 1800],
    ['approved', decided({ requestedPct: 50, grantedPct: 50 }), 50, 3600],
    ['denied: the automatic amount', decided({ status: 'denied', grantedPct: 10 }), 10, 720],
    ['undecided: the automatic amount', decided({ status: 'expired', grantedPct: 0 }), 0, 0],
  ] as const)('%s', async (_name, request, grantedPct, extraTimeSeconds) => {
    const { ctx, lobbyToken } = await world(request);
    expect(await grant(ctx, lobbyToken)).toMatchObject({
      durationSeconds: 7200,
      grantedPct,
      extraTimeSeconds,
    });
  });

  it('carries the employer’s help contact into the session (W0-21)', async () => {
    const { ctx, lobbyToken } = await world(null);
    const policy = ctx.fake.policies.get(ORG);
    if (policy !== undefined) policy.supportEmail = 'help@example.test';
    expect((await grant(ctx, lobbyToken)).support).toEqual({
      email: 'help@example.test',
      whatsapp: null,
    });
  });

  it('an org without its policy row is unavailable, never a session without a contact (D2-SPEC-8)', async () => {
    const { ctx, lobbyToken } = await world(null);
    ctx.fake.policies.delete(ORG);
    expect(await code(grant(ctx, lobbyToken))).toBe('unavailable');
  });

  it('rounds down to whole seconds, as the database’s cap does', async () => {
    const { ctx, lobbyToken } = await world(decided({ requestedPct: 25, grantedPct: 25 }), 1801);
    expect((await grant(ctx, lobbyToken)).extraTimeSeconds).toBe(450);
  });
});

describe('the grant and what happens at the same moment (D2-DB-1)', () => {
  it('reads the invitation under its lock before anything else', async () => {
    const { ctx, lobbyToken } = await world(null);
    ctx.fake.writes.length = 0;
    await grant(ctx, lobbyToken);
    expect(ctx.fake.writes).toEqual(['lock_invitation', 'move_grant_exp']);
  });

  it('answers no token when the row did not take the new expiry', async () => {
    const { ctx, lobbyToken } = await world(null);
    const { store } = ctx.fake;
    ctx.deps.store = {
      ...store,
      withOrg: (org, fn) =>
        store.withOrg(org, (s) => fn({ ...s, moveGrantExp: async () => false })),
    };
    expect(await code(createCandidateService(ctx.deps).sessionGrant(START(lobbyToken)))).toBe(
      'unavailable',
    );
  });

  it('keeps a grant that already reaches further: a short test, and a second start in the same second', async () => {
    const { ctx, inv, lobbyToken } = await world(null, 60);
    // An open window's consent lets a grant live 5,460 s from then (private.consent_grant_exp).
    const before = new Date(ctx.fake.clock.now + 5_460_000).toISOString();
    inv.sessionGrantExp = before;
    const { sessionToken } = await grant(ctx, lobbyToken);
    expect(Number(claimsOf(sessionToken).exp) * 1000).toBeLessThan(Date.parse(before));
    expect(inv.sessionGrantExp).toBe(before);
    const long = await world(null);
    await grant(long.ctx, long.lobbyToken);
    expect(await code(grant(long.ctx, long.lobbyToken))).toBe('ok');
  });
});

describe('a pending request', () => {
  it('holds back the first start (409 conflict)', async () => {
    const { ctx, lobbyToken } = await world(PENDING);
    expect(await code(grant(ctx, lobbyToken))).toBe('conflict');
    expect(ctx.fake.writes).not.toContain('move_grant_exp');
  });

  it('never stops a running test: it was asked after the start, so it adds nothing', async () => {
    const { ctx, inv, lobbyToken } = await world(PENDING);
    expect(await grant(ctx, lobbyToken, true)).toMatchObject({
      grantedPct: 0,
      extraTimeSeconds: 0,
    });
    Object.assign(inv, { status: 'started', startedAt: '2026-10-17T08:20:00.000Z' });
    expect(await grant(ctx, lobbyToken)).toMatchObject({ resume: true, extraTimeSeconds: 0 });
  });
});

describe('lobbyMint', () => {
  it.each([
    ['not started', {}, false, 'gateway down'],
    ['started', { status: 'started', startedAt: '2026-10-17T07:50:00.000Z' }, false, 'ok'],
    ['live in the SessionDO, its start not yet known here', {}, true, 'ok'],
  ] as const)(
    'when the gateway login fails, an invitation that is %s: %s',
    async (_name, patch, sessionLive, answer) => {
      const ctx = await m2Setup();
      const inv = ctx.fake.addInvitation({ status: 'otp_verified' });
      ctx.fake.lobbyAsGateway(inv.id);
      Object.assign(inv, patch);
      ctx.deps.gateway.lobbyContext = async () => Promise.reject(new Error('gateway down'));
      const mint = ctx.svc.lobbyMint({
        invitationId: inv.id,
        orgId: ORG,
        nonce: NONCE,
        sessionLive,
      });
      expect(await code(mint)).toBe(answer);
      if (answer === 'ok')
        expect(Object.keys(await mint).sort()).toEqual(['expiresAt', 'lobbyToken', 'next']);
    },
  );

  it('adds what the lobby needs, read under the token it has just minted (B-43)', async () => {
    const ctx = await m2Setup();
    const inv = ctx.fake.addInvitation();
    const out = await ctx.run('lobbyMint', { invitationId: inv.id, orgId: ORG, nonce: NONCE });
    expect(ctx.gateway.lobbyTokens).toEqual([out.lobbyToken]);
    expect(out.lobby).toEqual({
      invitationEndsAt: new Date(inv.expiresAt).toISOString(), // E15
      uses: { voice: false, microphone: false },
      extraTimeAutoMaxPct: 25,
      accommodationsDeclared: false,
      extraTime: null,
      support: { email: null, whatsapp: null },
    });
  });
});
