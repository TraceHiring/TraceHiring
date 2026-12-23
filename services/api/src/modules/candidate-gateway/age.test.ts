// AT-M3a-17 (exit: under-18 blocked server-side, rule 9), the gateway's half (specs/m3a-session-authority.md A-17, §6.2,
// E21, §1.8 W1-4): `adult: false` reaches the database as the age declaration through the gateway (the database blocks
// in the same statement: rls_m3a_gateway, the lead's pgTAP half); a later `true` is refused and writes nothing; the
// consent (and so the session id) is refused. Also D1's set-once rules on the gateway, and W1-4's codes for a refused
// write. The database is the fake of candidate.test-helpers.ts. Synthetic data only.
import { createLogger } from '@trace/shared/log';
import { describe, expect, it } from 'vitest';
import { dispatchCandidateMethod, type CandidateRoutes } from '../candidate/candidate-rpc.js';
import {
  DRIVE,
  NOTICE,
  ORG,
  fakeStore,
  makeTestKeys,
  type FakeInvitation,
} from '../candidate/candidate.test-helpers.js';
import { fail } from '../candidate/errors.js';
import { signCandidateToken } from '../candidate/token.js';
import {
  ageDeclare,
  consentRecord,
  consentWithdraw,
  extraTimeStartNow,
  noticeGet,
  statusGet,
} from './steps.js';
import { SQL } from './sql.js';

const NOW = Date.parse('2026-10-17T08:00:00.000Z');
const MIN = 60_000;
const NONCE = 'lobby-nonce-0123456789';

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'ok';
  } catch (err) {
    return err instanceof Error ? err.message : 'non-error';
  }
};

const setup = async () => {
  const fake = fakeStore();
  fake.clock.now = NOW;
  const keys = await makeTestKeys();
  const env = { CANDIDATE_TOKEN_PUBLIC_JWK: keys.publicText };
  const rt = {
    open: fake.gatewayDb(SQL).open,
    now: () => fake.clock.now,
    newId: () => 'eeeeeeee-eeee-4eee-8eee-000000000001',
  };
  const tokenFor = (inv: FakeInvitation) => {
    const iat = Math.floor(fake.clock.now / 1000);
    return signCandidateToken(keys.signer, {
      sub: inv.candidateId,
      candidate_id: inv.candidateId,
      invitation_id: inv.id,
      org_id: ORG,
      typ: 'lobby',
      nonce: NONCE,
      iat,
      exp: iat + 1800,
    });
  };
  const declared = () => fake.gatewayCalls.filter((c) => c.text === SQL.declareAge);
  /** The age step through the RPC dispatcher (its failure log), with the log lines it wrote. */
  const lines: string[] = [];
  const log = createLogger({ service: 'api', version: 'dev', sink: (l) => lines.push(l) });
  const routes: CandidateRoutes = {
    main: () => fail('unavailable'),
    link: () => fail('unavailable'),
    gateway: {
      extraTimeStartNow: (i) => extraTimeStartNow(env, i.lobbyToken, rt),
      consentWithdraw: (i) => consentWithdraw(env, i.token, rt),
      statusGet: (i) => statusGet(env, i.portalToken, rt),
      ageDeclare: (i) => ageDeclare(env, i.lobbyToken, i.adult, rt),
      noticeGet: (i) => noticeGet(env, i.lobbyToken, rt),
      consentRecord: (i) => consentRecord(env, i.lobbyToken, i, rt),
    },
  };
  const rpcAge = (lobbyToken: string, adult: boolean) =>
    dispatchCandidateMethod('ageDeclare', { lobbyToken, adult }, routes, log);
  return {
    fake,
    tokenFor,
    declared,
    lines,
    rpcAge,
    age: (t: string, adult: boolean) => ageDeclare(env, t, adult, rt),
    notice: (t: string) => noticeGet(env, t, rt),
    consent: (t: string) =>
      consentRecord(env, t, { noticeVersionId: NOTICE, renderedSha256: 'a'.repeat(64) }, rt),
  };
};

describe('under 18 through the gateway (AT-M3a-17, E21, rule 9)', () => {
  it('`adult: false` reaches the database as the age declaration, and the invitation is blocked', async () => {
    const s = await setup();
    const inv = s.fake.addInvitation({ status: 'otp_verified' });
    const token = await s.tokenFor(inv);
    expect(await s.age(token, false)).toEqual({ blocked: true });
    expect(s.declared()).toHaveLength(1);
    expect(s.declared()[0]?.params).toEqual([ORG, inv.id, false]);
    expect(inv).toMatchObject({ status: 'blocked_age', adultSelfDeclared: false, sessionId: null });
  });

  it('a later `true` is refused: blocked stays, and nothing is sent to the database', async () => {
    const s = await setup();
    const inv = s.fake.addInvitation({ status: 'otp_verified' });
    const token = await s.tokenFor(inv);
    await s.age(token, false);
    expect(await s.age(token, true)).toEqual({ blocked: true });
    expect(s.declared()).toHaveLength(1);
    expect(inv).toMatchObject({ status: 'blocked_age', adultSelfDeclared: false });
  });

  it('a `true` that races past the read is refused by the set-once statement (nothing changes)', async () => {
    const s = await setup();
    const inv = s.fake.addInvitation({ status: 'otp_verified' });
    // Another request answers `false` between this one's read and its write: the UPDATE matches no row.
    s.fake.gatewayRaces.push({
      text: SQL.declareAge,
      run: () => {
        inv.adultSelfDeclared = false;
        inv.status = 'blocked_age';
      },
    });
    expect(await code(s.age(await s.tokenFor(inv), true))).toBe('unavailable');
    expect(inv).toMatchObject({ status: 'blocked_age', adultSelfDeclared: false });
  });

  it('the consent, the notice and so the session id are refused after a minor answer', async () => {
    const s = await setup();
    const inv = s.fake.addInvitation({ status: 'otp_verified' });
    const token = await s.tokenFor(inv);
    await s.age(token, false);
    expect(await code(s.consent(token))).toBe('not_eligible');
    expect(await code(s.notice(token))).toBe('not_eligible');
    expect(s.fake.consents.size).toBe(0);
    expect(inv.sessionId).toBeNull();
    expect(s.fake.gatewayCalls.some((c) => c.text === SQL.insertConsent)).toBe(false);
  });

  it('a minor answer on a drive row releases its seat in the same statement (invitations_book)', async () => {
    const s = await setup();
    s.fake.addDrive();
    const slot = s.fake.addSlot({ startsAt: new Date(NOW + 10 * MIN).toISOString() });
    const inv = s.fake.addDriveInvitation(slot, { status: 'otp_verified', driveId: DRIVE });
    expect(slot.booked).toBe(1);
    expect(await s.age(await s.tokenFor(inv), false)).toEqual({ blocked: true });
    expect(slot.booked).toBe(0);
  });

  it('an inviter "no" is not_eligible before any age write', async () => {
    const s = await setup();
    const inv = s.fake.addInvitation({ status: 'otp_verified', adultConfirmedByInviter: false });
    expect(await code(s.age(await s.tokenFor(inv), true))).toBe('not_eligible');
    expect(s.declared()).toHaveLength(0);
  });
});

describe('the age answer is set once (D1-13, D1 rules on the gateway)', () => {
  it('an adult answer, its replay, and a changed answer', async () => {
    const s = await setup();
    const inv = s.fake.addInvitation({ status: 'otp_verified' });
    const token = await s.tokenFor(inv);
    expect(await s.age(token, true)).toEqual({ blocked: false });
    expect(await s.age(token, true)).toEqual({ blocked: false });
    expect(await code(s.age(token, false))).toBe('step_required');
    expect(s.declared()).toHaveLength(1);
    expect(inv).toMatchObject({ status: 'otp_verified', adultSelfDeclared: true });
  });

  it('before the one-time code is verified the answer is step_required and nothing is written', async () => {
    const s = await setup();
    const inv = s.fake.addInvitation({ status: 'sent' });
    expect(await code(s.age(await s.tokenFor(inv), true))).toBe('step_required');
    expect(s.declared()).toHaveLength(0);
    expect(inv.adultSelfDeclared).toBeNull();
  });

  it('revoked and expired invitations keep their D1 codes', async () => {
    const s = await setup();
    const revoked = s.fake.addInvitation({ status: 'revoked' });
    const expired = s.fake.addInvitation({ status: 'expired' });
    expect(await code(s.age(await s.tokenFor(revoked), true))).toBe('link_revoked');
    expect(await code(s.age(await s.tokenFor(expired), true))).toBe('link_expired');
    expect(s.declared()).toHaveLength(0);
  });
});

describe('a refused write answers W1-4’s code, and writes nothing (§1.8 W1-4, §6.2)', () => {
  it('past expires_at: link_expired, and `expired` is not written by the gateway', async () => {
    const s = await setup();
    const inv = s.fake.addInvitation({
      status: 'otp_verified',
      expiresAt: new Date(NOW - MIN).toISOString(),
    });
    expect(await code(s.age(await s.tokenFor(inv), true))).toBe('link_expired');
    expect(s.declared()).toHaveLength(1);
    expect(inv).toMatchObject({ status: 'otp_verified', adultSelfDeclared: null });
  });

  it('a drive row whose start window has ended (the grant it would mint is over): closed', async () => {
    const s = await setup();
    s.fake.addDrive();
    const slot = s.fake.addSlot({ startsAt: new Date(NOW - 60 * MIN).toISOString() });
    const inv = s.fake.addDriveInvitation(slot, { status: 'otp_verified', driveId: DRIVE });
    expect(await code(s.age(await s.tokenFor(inv), true))).toBe('closed');
    expect(inv.adultSelfDeclared).toBeNull();
  });

  it('any other refusal (42501) of an otp_verified row on a live link: closed', async () => {
    const s = await setup();
    const inv = s.fake.addInvitation({ status: 'otp_verified' });
    s.fake.gatewayFaults.push({
      text: SQL.declareAge,
      error: Object.assign(new Error('TRACE_GUARD: refused'), { code: '42501' }),
    });
    expect(await code(s.age(await s.tokenFor(inv), true))).toBe('closed');
    expect(inv.adultSelfDeclared).toBeNull();
  });

  it('a failure that is not a refusal is passed on (the RPC answers unavailable) and rolls back', async () => {
    const s = await setup();
    const inv = s.fake.addInvitation({ status: 'otp_verified' });
    const cut = Object.assign(new Error('Network connection lost.'), { code: '08006' });
    s.fake.gatewayFaults.push({ text: SQL.declareAge, error: cut });
    await expect(s.age(await s.tokenFor(inv), true)).rejects.toBe(cut);
    expect(inv.adultSelfDeclared).toBeNull();
    expect(s.fake.gatewayHandles.closed).toBe(s.fake.gatewayHandles.opened);
  });

  /** The one line runMethod writes for a failure: the method and the SQLSTATE, nothing of the message. */
  const expectOneFailureLine = (lines: string[]) => {
    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(line.event).toBe('candidate_rpc.failed');
    expect(line.data).toEqual({ method: 'ageDeclare', sqlstate: '42501' });
  };

  it.each([
    ['grant drift', 'permission denied for table invitations'],
    ['RLS drift', 'new row violates row-level security policy for table "invitations"'],
  ])(
    'a 42501 that is not a guard refusal (%s) is unavailable, logged with its SQLSTATE',
    async (_name, message) => {
      const s = await setup();
      const inv = s.fake.addInvitation({ status: 'otp_verified' });
      s.fake.gatewayFaults.push({
        text: SQL.declareAge,
        error: Object.assign(new Error(message), { code: '42501' }),
      });
      expect(await code(s.rpcAge(await s.tokenFor(inv), true))).toBe('unavailable');
      expectOneFailureLine(s.lines);
      expect(s.lines[0]).not.toContain(message.slice(0, 12));
      expect(inv.adultSelfDeclared).toBeNull();
    },
  );

  it('the data fault "no start window" (a drive row without a slot) is unavailable, and logged', async () => {
    const s = await setup();
    s.fake.addDrive();
    const inv = s.fake.addDriveInvitation(null, { status: 'otp_verified', driveId: DRIVE });
    expect(await code(s.rpcAge(await s.tokenFor(inv), true))).toBe('unavailable');
    expectOneFailureLine(s.lines);
    expect(s.lines[0]).not.toContain('TRACE_GUARD');
    expect(inv.adultSelfDeclared).toBeNull();
  });

  it('a guard refusal is still W1-4’s code through the RPC, and logs nothing', async () => {
    const s = await setup();
    const inv = s.fake.addInvitation({ status: 'otp_verified' });
    s.fake.gatewayFaults.push({
      text: SQL.declareAge,
      error: Object.assign(new Error('TRACE_GUARD: the invitation is outside the claims'), {
        code: '42501',
      }),
    });
    expect(await code(s.rpcAge(await s.tokenFor(inv), true))).toBe('closed');
    const dead = s.fake.addInvitation({
      status: 'otp_verified',
      expiresAt: new Date(NOW - MIN).toISOString(),
    });
    expect(await code(s.rpcAge(await s.tokenFor(dead), true))).toBe('link_expired');
    expect(s.lines).toEqual([]);
  });
});
