// The gateway's notice and consent steps and its token checks (specs/m3a-session-authority.md A-16 to A-18, §6.2,
// E22, E23, §1.8 W1-4; D1 AT-D33, AT-D34 moved here from candidate-rpc.test.ts): every step re-verifies the raw lobby
// token before any connection; the claims' own invitation is read first ("not yours" is token_invalid, "no notice" is
// unavailable); the notice is the pinned one; the consent is stored once with its hash and the database mints the
// session id with it; a replay is a no-op; a dead link is refused without writing. The database is the fake of
// candidate.test-helpers.ts. Synthetic data only.
import { createLogger } from '@trace/shared/log';
import { describe, expect, it } from 'vitest';
import { dispatchCandidateMethod, type CandidateRoutes } from '../candidate/candidate-rpc.js';
import {
  NOTICE,
  NOTICE_TEXT,
  ORG,
  ORG_B,
  fakeStore,
  makeTestKeys,
  type FakeInvitation,
} from '../candidate/candidate.test-helpers.js';
import { sha256Hex } from '../candidate/encoding.js';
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
const CONSENT_ID = 'eeeeeeee-eeee-4eee-8eee-000000000001';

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
  const rt = { open: fake.gatewayDb(SQL).open, now: () => fake.clock.now, newId: () => CONSENT_ID };
  const claimsFor = (inv: FakeInvitation) => {
    const iat = Math.floor(fake.clock.now / 1000);
    return {
      sub: inv.candidateId,
      candidate_id: inv.candidateId,
      invitation_id: inv.id,
      org_id: inv.orgId,
      typ: 'lobby',
      nonce: NONCE,
      iat,
      exp: iat + 1800,
    };
  };
  const tokenFor = (inv: FakeInvitation, patch: Record<string, unknown> = {}) =>
    signCandidateToken(keys.signer, { ...claimsFor(inv), ...patch });
  const sha = await sha256Hex(NOTICE_TEXT);
  const shown = { noticeVersionId: NOTICE, renderedSha256: sha };
  /** An adult on a live link, after the one-time code (the age step done). */
  const adult = (patch: Partial<FakeInvitation> = {}) =>
    fake.addInvitation({ status: 'otp_verified', adultSelfDeclared: true, ...patch });
  const steps = (token: string) =>
    [
      ['ageDeclare', ageDeclare(env, token, true, rt)],
      ['noticeGet', noticeGet(env, token, rt)],
      ['consentRecord', consentRecord(env, token, shown, rt)],
    ] as const;
  return {
    fake,
    keys,
    env,
    rt,
    sha,
    shown,
    adult,
    claimsFor,
    tokenFor,
    steps,
    notice: (t: string) => noticeGet(env, t, rt),
    consent: (t: string, s = shown) => consentRecord(env, t, s, rt),
  };
};

describe('each step re-verifies the lobby token before any connection (AT-D33)', () => {
  it('refuses another key, an edited claim, a session token and an expired token', async () => {
    const s = await setup();
    const inv = s.adult();
    const forger = await makeTestKeys();
    const forged = await signCandidateToken(forger.signer, s.claimsFor(inv));
    const session = await s.tokenFor(inv, { typ: 'session' });
    const portal = await s.tokenFor(inv, { typ: 'portal' });
    const iat = Math.floor(NOW / 1000);
    const expired = await s.tokenFor(inv, { iat: iat - 1000, exp: iat - 10 });
    const [h, , sig] = (await s.tokenFor(inv)).split('.');
    const edited = `${h}.${btoa(JSON.stringify({ ...s.claimsFor(inv), org_id: ORG_B }))
      .replace(/=+$/, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')}.${sig}`;
    for (const token of [forged, session, portal, edited]) {
      for (const [name, p] of s.steps(token)) expect(await code(p), name).toBe('token_invalid');
    }
    for (const [name, p] of s.steps(expired)) expect(await code(p), name).toBe('token_expired');
    expect(s.fake.gatewayHandles.opened).toBe(0);
    expect(s.fake.writes).toEqual([]);
  });

  it('fails closed without the verify keys or the gateway login', async () => {
    const s = await setup();
    const inv = s.adult();
    const token = await s.tokenFor(inv);
    expect(await code(noticeGet({}, token, s.rt))).toBe('unavailable');
    expect(await code(noticeGet({ CANDIDATE_TOKEN_PUBLIC_JWK: '[]' }, token, s.rt))).toBe(
      'unavailable',
    );
    expect(await code(noticeGet(s.env, token, { ...s.rt, open: () => null }))).toBe('unavailable');
    expect(await code(noticeGet(s.env, token, { now: s.rt.now }))).toBe('unavailable');
  });
});

describe('the claims reach their own invitation only (E22, E23, W1-4 read order)', () => {
  it('a valid token naming another candidate, or another invitation of the org, is token_invalid', async () => {
    const s = await setup();
    const mine = s.adult();
    const theirs = s.adult();
    const otherCandidate = await s.tokenFor(mine, {
      sub: theirs.candidateId,
      candidate_id: theirs.candidateId,
    });
    const otherInvitation = await s.tokenFor(mine, { invitation_id: theirs.id });
    for (const token of [otherCandidate, otherInvitation]) {
      for (const [name, p] of s.steps(token)) expect(await code(p), name).toBe('token_invalid');
    }
    expect(s.fake.consents.size).toBe(0);
    expect(s.fake.gatewayCalls.some((c) => c.text === SQL.insertConsent)).toBe(false);
    expect(s.fake.gatewayCalls.some((c) => c.text === SQL.declareAge)).toBe(false);
  });

  it('another invitation’s token replays a consent: refused, nothing written (E22)', async () => {
    const s = await setup();
    const target = s.adult();
    const attacker = s.adult();
    const token = await s.tokenFor(attacker, { invitation_id: target.id });
    expect(await code(s.consent(token))).toBe('token_invalid');
    expect(s.fake.consents.size).toBe(0);
    expect(target.sessionId).toBeNull();
  });

  it('own invitation without a notice: unavailable, not token_invalid (D1 keeps the two apart)', async () => {
    const s = await setup();
    const inv = s.adult();
    s.fake.notices.clear();
    const token = await s.tokenFor(inv);
    expect(await code(s.notice(token))).toBe('unavailable');
    expect(await code(s.consent(token))).toBe('unavailable');
    // The age step needs no notice.
    const fresh = s.fake.addInvitation({ status: 'otp_verified' });
    expect(await ageDeclare(s.env, await s.tokenFor(fresh), true, s.rt)).toEqual({
      blocked: false,
    });
  });

  it('a version without a ruleset is unavailable for the notice and the consent', async () => {
    const s = await setup();
    const inv = s.adult();
    for (const tv of s.fake.testVersions.values()) tv.rulesetVersionId = null;
    const token = await s.tokenFor(inv);
    expect(await code(s.notice(token))).toBe('unavailable');
    expect(await code(s.consent(token))).toBe('unavailable');
    expect(s.fake.consents.size).toBe(0);
  });
});

describe('step order (AT-D34)', () => {
  it('the notice and the consent before the age step are step_required, and nothing is written', async () => {
    const s = await setup();
    const inv = s.fake.addInvitation({ status: 'otp_verified' });
    const token = await s.tokenFor(inv);
    expect(await code(s.notice(token))).toBe('step_required');
    expect(await code(s.consent(token))).toBe('step_required');
    expect(s.fake.consents.size).toBe(0);
  });

  it('a consent before the one-time code (an adult answer from a fixture) is step_required', async () => {
    const s = await setup();
    const inv = s.adult({ status: 'sent' });
    expect(await code(s.consent(await s.tokenFor(inv)))).toBe('step_required');
    expect(s.fake.consents.size).toBe(0);
  });
});

describe('notice and consent (AT-D33, A-18)', () => {
  it('renders the pinned notice, stores the consent with its hash and the minted session id', async () => {
    const s = await setup();
    const inv = s.adult();
    const token = await s.tokenFor(inv);
    expect(await s.notice(token)).toEqual({
      noticeVersionId: NOTICE,
      language: 'en',
      bodyText: NOTICE_TEXT,
      renderedSha256: s.sha,
    });
    expect(await s.consent(token)).toEqual({ ok: true });
    const insert = s.fake.gatewayCalls.find((c) => c.text === SQL.insertConsent);
    const tv = s.fake.testVersions.get(inv.testVersionId);
    expect(insert?.params).toEqual([
      CONSENT_ID,
      ORG,
      inv.id,
      inv.testVersionId,
      tv?.rulesetVersionId,
      NOTICE,
      s.sha,
      'en',
    ]);
    expect([...s.fake.consents.values()]).toEqual([
      {
        id: CONSENT_ID,
        invitationId: inv.id,
        orgId: ORG,
        noticeVersionId: NOTICE,
        renderedSha256: s.sha,
        language: 'en',
      },
    ]);
    expect(inv.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(inv.status).toBe('otp_verified');
  });

  it('a replayed consent is a no-op: one row, the same session id, ok', async () => {
    const s = await setup();
    const inv = s.adult();
    const token = await s.tokenFor(inv);
    await s.consent(token);
    const first = inv.sessionId;
    expect(await s.consent(token)).toEqual({ ok: true });
    expect(s.fake.consents.size).toBe(1);
    expect(inv.sessionId).toBe(first);
    expect(s.fake.gatewayCalls.filter((c) => c.text === SQL.insertConsent)).toHaveLength(1);
  });

  it('a replay that loses the race still answers ok once the session id exists', async () => {
    const s = await setup();
    const inv = s.adult();
    const token = await s.tokenFor(inv);
    // A double click: the other request commits its consent between this one's read and its insert.
    s.fake.gatewayRaces.push({
      text: SQL.insertConsent,
      run: () => s.fake.lobbyAsGateway(inv.id, true, s.sha),
    });
    expect(await s.consent(token)).toEqual({ ok: true });
    expect(s.fake.consents.size).toBe(1);
    expect(inv.sessionId).not.toBeNull();
  });

  it.each([
    ['hash', { renderedSha256: 'a'.repeat(64) }],
    ['notice', { noticeVersionId: '12121212-1212-4121-8121-121212121212' }],
  ])(
    'a second consent to another %s is a conflict; the same one again stays ok (D2-SEC-5)',
    async (_n, other) => {
      const s = await setup();
      const token = await s.tokenFor(s.adult());
      await s.consent(token);
      const stored = structuredClone([...s.fake.consents]);
      expect(await code(s.consent(token, { ...s.shown, ...other }))).toBe('conflict');
      expect(await s.consent(token)).toEqual({ ok: true });
      expect([...s.fake.consents]).toEqual(stored);
    },
  );

  it('two tabs with two texts at once: the one that came second is told so', async () => {
    const s = await setup();
    const inv = s.adult();
    const race = () => s.fake.lobbyAsGateway(inv.id, true, 'e'.repeat(64));
    s.fake.gatewayRaces.push({ text: SQL.insertConsent, run: race });
    expect(await code(s.consent(await s.tokenFor(inv)))).toBe('conflict');
    expect([...s.fake.consents.values()].map((c) => c.renderedSha256)).toEqual(['e'.repeat(64)]);
  });

  it('refuses a consent for an older text (conflict) or another version (bad_request), and writes nothing', async () => {
    const s = await setup();
    const inv = s.adult();
    const token = await s.tokenFor(inv);
    expect(await code(s.consent(token, { ...s.shown, renderedSha256: 'a'.repeat(64) }))).toBe(
      'conflict',
    );
    expect(
      await code(
        s.consent(token, { ...s.shown, noticeVersionId: '12121212-1212-4121-8121-121212121212' }),
      ),
    ).toBe('bad_request');
    expect(s.fake.consents.size).toBe(0);
    expect(inv.sessionId).toBeNull();
  });

  it('a consent the database stored without minting a session id (a trace_api fixture) is unavailable', async () => {
    const s = await setup();
    const inv = s.adult();
    s.fake.consents.set('fixture', { id: 'fixture', invitationId: inv.id, orgId: ORG, ...s.shown });
    expect(await code(s.consent(await s.tokenFor(inv)))).toBe('unavailable');
  });
});

describe('a dead link is refused without writing (§6.2, W1-4)', () => {
  it('past expires_at before the start: link_expired for the notice and the consent; nothing is written', async () => {
    const s = await setup();
    const inv = s.adult({ expiresAt: new Date(NOW - MIN).toISOString() });
    const token = await s.tokenFor(inv);
    expect(await code(s.notice(token))).toBe('link_expired');
    expect(await code(s.consent(token))).toBe('link_expired');
    expect(inv.status).toBe('otp_verified');
    expect(s.fake.consents.size).toBe(0);
    expect(s.fake.gatewayCalls.some((c) => c.text === SQL.insertConsent)).toBe(false);
  });

  it('a link that dies between the read and the insert: the database refuses (42501) and the answer is link_expired', async () => {
    const s = await setup();
    const inv = s.adult({ expiresAt: new Date(NOW + 1000).toISOString() });
    s.fake.gatewayRaces.push({
      text: SQL.insertConsent,
      run: () => {
        s.fake.clock.now = NOW + 2000;
      },
    });
    expect(await code(s.consent(await s.tokenFor(inv)))).toBe('link_expired');
    expect(s.fake.consents.size).toBe(0);
    expect(inv.status).toBe('otp_verified');
  });

  it('a started invitation past its link expiry still reads its notice (never cut short)', async () => {
    const s = await setup();
    const inv = s.adult({
      status: 'started',
      expiresAt: new Date(NOW - MIN).toISOString(),
      sessionId: '99999999-9999-4999-8999-999999999999',
    });
    expect((await s.notice(await s.tokenFor(inv))).noticeVersionId).toBe(NOTICE);
  });
});

describe('the database double raises what Postgres raises (fidelity)', () => {
  it('a consent outside the claims meets the BEFORE ROW guard before the INSERT policy', async () => {
    const s = await setup();
    const mine = s.adult();
    const theirs = s.adult();
    const handle = s.rt.open();
    const row = (org: string, inv: FakeInvitation) =>
      [CONSENT_ID, org, inv.id, inv.testVersionId, 'rs', NOTICE, s.sha] as const;
    // Another invitation's row, another org's row, and the own row under a session token.
    const cases = [
      { typ: 'lobby', params: row(ORG, theirs) },
      { typ: 'lobby', params: row(ORG_B, mine) },
      { typ: 'session', params: row(ORG, mine) },
    ];
    for (const { typ, params } of cases) {
      const err: unknown = await handle
        .begin(async (tx) => {
          await tx.query(SQL.setRole);
          await tx.query(SQL.setClaims, [JSON.stringify({ ...s.claimsFor(mine), typ })]);
          return tx.query(SQL.insertConsent, params);
        })
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect(err, typ).toMatchObject({
        code: '42501',
        message: 'TRACE_GUARD: consent is outside the claims',
      });
    }
    expect(s.fake.consents.size).toBe(0);
  });
});

describe('through the RPC dispatcher (the gateway route)', () => {
  const log = createLogger({ service: 'api', version: 'dev', sink: () => {} });
  const routesFor = (s: Awaited<ReturnType<typeof setup>>): CandidateRoutes => ({
    main: () => fail('unavailable'),
    link: () => fail('unavailable'),
    gateway: {
      extraTimeStartNow: (i) => extraTimeStartNow(s.env, i.lobbyToken, s.rt),
      consentWithdraw: (i) => consentWithdraw(s.env, i.token, s.rt),
      statusGet: (i) => statusGet(s.env, i.portalToken, s.rt),
      ageDeclare: (i) => ageDeclare(s.env, i.lobbyToken, i.adult, s.rt),
      noticeGet: (i) => noticeGet(s.env, i.lobbyToken, s.rt),
      consentRecord: (i) => consentRecord(s.env, i.lobbyToken, i, s.rt),
    },
  });

  it('validates the input first: an identity key beside the token is bad_request, before any connection', async () => {
    const s = await setup();
    const inv = s.adult();
    const token = await s.tokenFor(inv);
    expect(
      await code(
        dispatchCandidateMethod(
          'noticeGet',
          { lobbyToken: token, invitationId: inv.id },
          routesFor(s),
          log,
        ),
      ),
    ).toBe('bad_request');
    expect(s.fake.gatewayHandles.opened).toBe(0);
  });

  it('a connection failure is unavailable, with only the method and SQLSTATE logged', async () => {
    const s = await setup();
    const inv = s.adult();
    s.fake.gatewayFaults.push({
      text: SQL.lobby,
      error: Object.assign(new Error(`lost (${inv.id})`), { code: '08006' }),
    });
    const lines: string[] = [];
    const logTo = createLogger({ service: 'api', version: 'dev', sink: (l) => lines.push(l) });
    const token = await s.tokenFor(inv);
    expect(
      await code(dispatchCandidateMethod('noticeGet', { lobbyToken: token }, routesFor(s), logTo)),
    ).toBe('unavailable');
    expect(lines.join('\n')).toContain('08006');
    expect(lines.join('\n')).not.toContain(inv.id);
    expect(lines.join('\n')).not.toContain(token);
  });

  it('no log line carries the token, the claims JSON, an id or the consent hash (AT-M3a-28)', async () => {
    const s = await setup();
    const inv = s.adult();
    const token = await s.tokenFor(inv);
    const claimsJson = String(
      JSON.stringify({ sub: inv.candidateId, org_id: ORG, invitation_id: inv.id }),
    );
    const lines: string[] = [];
    const logTo = createLogger({ service: 'api', version: 'dev', sink: (l) => lines.push(l) });
    // Failures whose own text holds every secret of the call, at each statement after the claims.
    for (const text of [SQL.setClaims, SQL.invitation, SQL.lobby, SQL.insertConsent]) {
      s.fake.gatewayFaults.push({
        text,
        error: Object.assign(new Error(`${claimsJson} ${token} ${s.sha} ${NOTICE_TEXT}`), {
          code: '57P01',
        }),
      });
      const input = { lobbyToken: token, ...s.shown, accepted: true };
      expect(await code(dispatchCandidateMethod('consentRecord', input, routesFor(s), logTo))).toBe(
        'unavailable',
      );
    }
    // A refusal is an answer, not a failure: it logs nothing.
    s.fake.gatewayFaults.push({
      text: SQL.insertConsent,
      error: Object.assign(new Error(`TRACE_GUARD: ${claimsJson}`), { code: '42501' }),
    });
    const input = { lobbyToken: token, ...s.shown, accepted: true };
    expect(await code(dispatchCandidateMethod('consentRecord', input, routesFor(s), logTo))).toBe(
      'closed',
    );
    expect(lines).toHaveLength(4);
    const all = lines.join('\n');
    for (const secret of [token, s.sha, NOTICE_TEXT, inv.id, inv.candidateId, ORG, 'TRACE_GUARD']) {
      expect(all).not.toContain(secret);
    }
    for (const line of lines) {
      expect(JSON.parse(line)).toMatchObject({ event: 'candidate_rpc.failed' });
      expect(line).toContain('consentRecord');
      expect(line).toContain('57P01');
    }
  });

  it('the happy path answers the contract shapes', async () => {
    const s = await setup();
    const inv = s.fake.addInvitation({ status: 'otp_verified' });
    const token = await s.tokenFor(inv);
    const routes = routesFor(s);
    expect(
      await dispatchCandidateMethod('ageDeclare', { lobbyToken: token, adult: true }, routes, log),
    ).toEqual({ blocked: false });
    const notice = await dispatchCandidateMethod('noticeGet', { lobbyToken: token }, routes, log);
    expect(
      await dispatchCandidateMethod(
        'consentRecord',
        { lobbyToken: token, ...s.shown, renderedSha256: notice.renderedSha256, accepted: true },
        routes,
        log,
      ),
    ).toEqual({ ok: true });
    expect(inv.sessionId).not.toBeNull();
  });
});
