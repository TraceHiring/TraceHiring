// Candidate token mint and re-verify in services/api (spec §4.3, ADR-030 D1 acceptance, security review wave0-rest
// S4). Keys are generated at run time with Web Crypto; no key material is committed (gitleaks).
//
// AT-M2-25 (specs/m2-scheduling-invites.md §12, R5-61, R5-63, R5-66 a, b, f): the verifier caps here, and the mint
// side through the candidate service on the fake store (schedule.test-helpers.ts): a drive row's lobby exp
// = min(iat + 5,460, na + 60) at the schema maxima, 1,800 s for D1 rows and resumes, session_grant_exp at consent and
// at each grant, never moved for `submitted`, and the start window of sessionGrant. Synthetic data only.
import { CONNECTIVITY_POLICY_V1 } from '@trace/shared/connectivity-policy';
import { VOICE_POLICY_V1 } from '@trace/shared/voice-policy';
import { describe, expect, it } from 'vitest';
import { TV } from './candidate.test-helpers.js';
import { base64UrlDecode, base64UrlEncode, utf8 } from './encoding.js';
import {
  MIN,
  NONCE,
  T0,
  at,
  claimsOf,
  code,
  grant,
  m2Setup,
  scheduledInvite,
  toConsented,
} from './schedule.test-helpers.js';
import {
  LOBBY_TTL_SECONDS,
  LOBBY_VERIFY_CAP_SECONDS,
  PORTAL_TTL_SECONDS,
  SESSION_TTL_CAP_SECONDS,
  importSigningKey,
  parsePublicJwks,
  signCandidateToken,
  verifyCandidateToken,
  type VerifyKeys,
} from './token.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const INV = '22222222-2222-4222-8222-222222222222';
const CAND = '33333333-3333-4333-8333-333333333333';
const NOW = 1_800_000_000;

interface TestKeys {
  privateText: string;
  publicJwk: Record<string, string | undefined> & { kid: string };
}

const makeKeys = async (kid: string): Promise<TestKeys> => {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const priv = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey;
  const pub = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  const privateText = JSON.stringify({
    kty: priv.kty,
    crv: priv.crv,
    x: priv.x,
    y: priv.y,
    d: priv.d,
    kid,
  });
  return {
    privateText,
    publicJwk: { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y, kid, alg: 'ES256', use: 'sig' },
  };
};

const claimsFor = (typ: 'lobby' | 'session' | 'portal', iat = NOW, exp = NOW + 600) => ({
  sub: CAND,
  candidate_id: CAND,
  invitation_id: INV,
  org_id: ORG,
  typ,
  nonce: 'n'.repeat(24),
  iat,
  exp,
});

const setup = async () => {
  const current = await makeKeys('d1-2026-10');
  const signer = await importSigningKey(current.privateText);
  const keys: VerifyKeys = await parsePublicJwks(JSON.stringify([current.publicJwk]));
  return { current, signer, keys };
};

/** Rebuilds a token with a new header or payload and the original signature. */
const reshape = (
  token: string,
  edit: { header?: Record<string, unknown>; payload?: Record<string, unknown> },
): string => {
  const [h, p, s] = token.split('.') as [string, string, string];
  const header =
    edit.header ?? (JSON.parse(new TextDecoder().decode(base64UrlDecode(h))) as object);
  const payload =
    edit.payload ?? (JSON.parse(new TextDecoder().decode(base64UrlDecode(p))) as object);
  return `${base64UrlEncode(utf8(JSON.stringify(header)))}.${base64UrlEncode(utf8(JSON.stringify(payload)))}.${s}`;
};

describe('importSigningKey', () => {
  it('signs with the kid inside the private JWK (S4)', async () => {
    const { signer, keys } = await setup();
    expect(signer.kid).toBe('d1-2026-10');
    const token = await signCandidateToken(signer, claimsFor('lobby'));
    const header = JSON.parse(new TextDecoder().decode(base64UrlDecode(token.split('.')[0] ?? '')));
    expect(header).toEqual({ alg: 'ES256', typ: 'JWT', kid: 'd1-2026-10' });
    await expect(verifyCandidateToken(token, keys, 'lobby', NOW)).resolves.toMatchObject({
      typ: 'lobby',
    });
  });

  it.each([
    ['not json', 'nope'],
    ['an array', '[]'],
    ['no d', (k: TestKeys) => JSON.stringify({ ...JSON.parse(k.privateText), d: undefined })],
    ['no kid', (k: TestKeys) => JSON.stringify({ ...JSON.parse(k.privateText), kid: undefined })],
    [
      'a bad kid form',
      (k: TestKeys) => JSON.stringify({ ...JSON.parse(k.privateText), kid: 'key-1' }),
    ],
    [
      'another curve',
      (k: TestKeys) => JSON.stringify({ ...JSON.parse(k.privateText), crv: 'P-384' }),
    ],
  ])('refuses %s with a constant message', async (_name, make) => {
    const keys = await makeKeys('d1-2026-10');
    const text = typeof make === 'string' ? make : make(keys);
    await expect(importSigningKey(text)).rejects.toThrow(/^signing_key_invalid$/);
  });
});

describe('parsePublicJwks', () => {
  it('accepts one or two public keys', async () => {
    const a = await makeKeys('d1-2026-10');
    const b = await makeKeys('d1-2026-09');
    const keys = await parsePublicJwks(JSON.stringify([a.publicJwk, b.publicJwk]));
    expect([...keys.keys()]).toEqual(['d1-2026-10', 'd1-2026-09']);
  });

  // M3a A-20: a second key in one month carries a letter.
  it('accepts a kid with a letter, signing and verifying, and only that form', async () => {
    const a = await makeKeys('d1-2026-10');
    const b = await makeKeys('d1-2026-10-b');
    const keys = await parsePublicJwks(JSON.stringify([a.publicJwk, b.publicJwk]));
    const signer = await importSigningKey(b.privateText);
    const token = await signCandidateToken(signer, claimsFor('lobby'));
    await expect(verifyCandidateToken(token, keys, 'lobby', NOW)).resolves.toMatchObject({
      typ: 'lobby',
    });
    for (const kid of ['d1-2026-10-B', 'd1-2026-10-bc', 'd1-2026-10-1', 'd1-2026-10b']) {
      await expect(
        parsePublicJwks(JSON.stringify([a.publicJwk, { ...b.publicJwk, kid }])),
      ).rejects.toThrow(/^verify_keys_invalid$/);
      await expect(
        importSigningKey(JSON.stringify({ ...JSON.parse(b.privateText), kid })),
      ).rejects.toThrow(/^signing_key_invalid$/);
    }
  });

  it.each([
    ['an object instead of an array', (a: TestKeys) => JSON.stringify(a.publicJwk)],
    ['an empty array', () => '[]'],
    ['three keys', (a: TestKeys) => JSON.stringify([a.publicJwk, a.publicJwk, a.publicJwk])],
    ['a private member d', (a: TestKeys) => JSON.stringify([{ ...a.publicJwk, d: 'AAAA' }])],
    ['another alg', (a: TestKeys) => JSON.stringify([{ ...a.publicJwk, alg: 'ES384' }])],
    ['a duplicate kid', (a: TestKeys) => JSON.stringify([a.publicJwk, a.publicJwk])],
    ['an empty string', () => ''],
  ])('refuses %s', async (_name, make) => {
    const a = await makeKeys('d1-2026-10');
    await expect(parsePublicJwks(make(a))).rejects.toThrow(/^verify_keys_invalid$/);
  });
});

describe('verifyCandidateToken (api re-verify, §4.2)', () => {
  it('returns the claims of a good lobby and session token', async () => {
    const { signer, keys } = await setup();
    const lobby = await signCandidateToken(signer, claimsFor('lobby'));
    const session = await signCandidateToken(signer, claimsFor('session', NOW, NOW + 7200));
    await expect(verifyCandidateToken(lobby, keys, 'lobby', NOW)).resolves.toMatchObject({
      invitation_id: INV,
      org_id: ORG,
    });
    await expect(verifyCandidateToken(session, keys, 'session', NOW)).resolves.toMatchObject({
      typ: 'session',
    });
  });

  it('verifies a token of the previous key during rotation', async () => {
    const old = await makeKeys('d1-2026-09');
    const current = await makeKeys('d1-2026-10');
    const keys = await parsePublicJwks(JSON.stringify([current.publicJwk, old.publicJwk]));
    const token = await signCandidateToken(
      await importSigningKey(old.privateText),
      claimsFor('lobby'),
    );
    await expect(verifyCandidateToken(token, keys, 'lobby', NOW)).resolves.toMatchObject({
      typ: 'lobby',
    });
  });

  it.each([
    ['alg none', { alg: 'none', typ: 'JWT', kid: 'd1-2026-10' }],
    ['alg HS256', { alg: 'HS256', typ: 'JWT', kid: 'd1-2026-10' }],
    ['an unknown kid', { alg: 'ES256', typ: 'JWT', kid: 'd1-2020-01' }],
    ['no kid', { alg: 'ES256', typ: 'JWT' }],
  ])('refuses %s', async (_name, header) => {
    const { signer, keys } = await setup();
    const token = reshape(await signCandidateToken(signer, claimsFor('lobby')), { header });
    await expect(verifyCandidateToken(token, keys, 'lobby', NOW)).rejects.toThrow(
      /^token_invalid$/,
    );
  });

  it.each([
    ['org_id', { org_id: '44444444-4444-4444-8444-444444444444' }],
    ['invitation_id', { invitation_id: '44444444-4444-4444-8444-444444444444' }],
    ['typ', { typ: 'session' }],
    ['sub', { sub: '44444444-4444-4444-8444-444444444444' }],
  ])('refuses an edited %s with the original signature', async (_name, change) => {
    const { signer, keys } = await setup();
    const token = reshape(await signCandidateToken(signer, claimsFor('lobby')), {
      payload: { ...claimsFor('lobby'), ...change },
    });
    await expect(verifyCandidateToken(token, keys, 'lobby', NOW)).rejects.toThrow(
      /^token_invalid$/,
    );
  });

  it('refuses a token of another key pair with a known kid', async () => {
    const { keys } = await setup();
    const forger = await makeKeys('d1-2026-10');
    const token = await signCandidateToken(
      await importSigningKey(forger.privateText),
      claimsFor('lobby'),
    );
    await expect(verifyCandidateToken(token, keys, 'lobby', NOW)).rejects.toThrow(
      /^token_invalid$/,
    );
  });

  it('refuses the wrong typ for the method; portal only where portal is asked for (R5-19)', async () => {
    const { signer, keys } = await setup();
    const session = await signCandidateToken(signer, claimsFor('session'));
    await expect(verifyCandidateToken(session, keys, 'lobby', NOW)).rejects.toThrow(
      /^token_invalid$/,
    );
    const portal = await signCandidateToken(signer, claimsFor('portal'));
    await expect(verifyCandidateToken(portal, keys, 'lobby', NOW)).rejects.toThrow(
      /^token_invalid$/,
    );
    await expect(verifyCandidateToken(portal, keys, 'session', NOW)).rejects.toThrow(
      /^token_invalid$/,
    );
    await expect(verifyCandidateToken(portal, keys, 'portal', NOW)).resolves.toMatchObject({
      typ: 'portal',
    });
    const lobby = await signCandidateToken(signer, claimsFor('lobby'));
    await expect(verifyCandidateToken(lobby, keys, 'portal', NOW)).rejects.toThrow(
      /^token_invalid$/,
    );
  });

  it('AT-M2-25, AT-M3b-09 verifier caps: lobby 5,460 s, portal 1,800 s, session 18,000 s (B-14)', async () => {
    const { signer, keys } = await setup();
    expect(LOBBY_TTL_SECONDS).toBe(1800);
    expect(LOBBY_VERIFY_CAP_SECONDS).toBe(5460);
    expect(PORTAL_TTL_SECONDS).toBe(1800);
    expect(SESSION_TTL_CAP_SECONDS).toBe(18_000);
    const session = (seconds: number) =>
      signCandidateToken(signer, claimsFor('session', NOW, NOW + seconds));
    await expect(
      verifyCandidateToken(await session(18_000), keys, 'session', NOW),
    ).resolves.toBeDefined();
    await expect(verifyCandidateToken(await session(18_001), keys, 'session', NOW)).rejects.toThrow(
      /^token_invalid$/,
    );
    const lobbyAtCap = await signCandidateToken(
      signer,
      claimsFor('lobby', NOW, NOW + LOBBY_VERIFY_CAP_SECONDS),
    );
    await expect(verifyCandidateToken(lobbyAtCap, keys, 'lobby', NOW)).resolves.toBeDefined();
    const portalAtCap = await signCandidateToken(
      signer,
      claimsFor('portal', NOW, NOW + PORTAL_TTL_SECONDS),
    );
    await expect(verifyCandidateToken(portalAtCap, keys, 'portal', NOW)).resolves.toBeDefined();
    const longPortal = await signCandidateToken(
      signer,
      claimsFor('portal', NOW, NOW + PORTAL_TTL_SECONDS + 1),
    );
    await expect(verifyCandidateToken(longPortal, keys, 'portal', NOW)).rejects.toThrow(
      /^token_invalid$/,
    );
  });

  it('refuses an expired token, a future iat beyond 60 s and a lifetime over the cap', async () => {
    const { signer, keys } = await setup();
    const expired = await signCandidateToken(signer, claimsFor('lobby', NOW - 700, NOW - 100));
    await expect(verifyCandidateToken(expired, keys, 'lobby', NOW)).rejects.toThrow(
      /^token_expired$/,
    );
    const atExp = await signCandidateToken(signer, claimsFor('lobby', NOW - 600, NOW));
    await expect(verifyCandidateToken(atExp, keys, 'lobby', NOW)).rejects.toThrow(
      /^token_expired$/,
    );
    const future = await signCandidateToken(signer, claimsFor('lobby', NOW + 61, NOW + 600));
    await expect(verifyCandidateToken(future, keys, 'lobby', NOW)).rejects.toThrow(
      /^token_invalid$/,
    );
    const skewOk = await signCandidateToken(signer, claimsFor('lobby', NOW + 60, NOW + 600));
    await expect(verifyCandidateToken(skewOk, keys, 'lobby', NOW)).resolves.toBeDefined();
    const longLobby = await signCandidateToken(
      signer,
      claimsFor('lobby', NOW, NOW + LOBBY_VERIFY_CAP_SECONDS + 1),
    );
    await expect(verifyCandidateToken(longLobby, keys, 'lobby', NOW)).rejects.toThrow(
      /^token_invalid$/,
    );
    const longSession = await signCandidateToken(
      signer,
      claimsFor('session', NOW, NOW + SESSION_TTL_CAP_SECONDS + 1),
    );
    await expect(verifyCandidateToken(longSession, keys, 'session', NOW)).rejects.toThrow(
      /^token_invalid$/,
    );
  });

  it('refuses malformed compact forms and an extra claim', async () => {
    const { signer, keys } = await setup();
    for (const bad of ['', 'a.b', 'a.b.c.d', '!!.??.**']) {
      await expect(verifyCandidateToken(bad, keys, 'lobby', NOW)).rejects.toThrow(
        /^token_invalid$/,
      );
    }
    const extra = await signCandidateToken(signer, {
      ...claimsFor('lobby'),
      email: 'x@example.test',
    });
    await expect(verifyCandidateToken(extra, keys, 'lobby', NOW)).rejects.toThrow(
      /^token_invalid$/,
    );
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
  // M3a (A-18): session_grant_exp at consent is minted by the database (private.consent_mints_session with
  // private.consent_grant_exp, both arms pinned by rls_m3a_gateway "A-18"); the two api cases that checked it here are
  // replaced by those pgTAP cases. toConsented applies the database's effect through the fake.

  it('a D1 row: the grant has no start window and moves no session_grant_exp', async () => {
    const ctx = await m2Setup();
    const inv = ctx.fake.addInvitation();
    await toConsented(ctx, inv.id);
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

// AT-M3a-16 and AT-M3b-09, api half (m3a A-9; m3b B-14, B-20): no session-token re-issue is built, so the token sessionGrant
// mints must outlive the latest moment the SessionDO can still accept a request: the start bounds started_at - iat <= delta
// = 60 s, credit adds at most creditMax, the deadline has a 60 s grace, and voice uploads settle for 900 s more. With
// exp = iat + min(duration + extra + 3,600, 18,000): exp - (D_max + 60 + 900) >= 3,600 - 1,800 - 960 - delta = 780 s > 0.
describe('the session token outlives the latest upload (AT-M3a-16, AT-M3b-09, B-14)', () => {
  const DELTA_SECONDS = 60;
  const GRACE_SECONDS = 60;
  const CASES = [60, 7200].flatMap((d) => [0, 25, 100].map((g) => [d, g] as const));

  it.each(CASES)('duration %i s with +%i %%: 780 s to spare', async (duration, pct) => {
    const ctx = await m2Setup();
    const tv = ctx.fake.testVersions.get(TV);
    if (tv === undefined) throw new Error('no test version');
    tv.totalTimeSeconds = duration;
    const inv = ctx.fake.addInvitation();
    const lobby = await toConsented(ctx, inv.id);
    if (pct > 0) {
      ctx.fake.extraTime.set(inv.id, {
        choice: 'ask',
        requestedPct: pct === 25 ? 25 : 100,
        policyMaxPct: 0,
        status: 'approved',
        grantedPct: pct,
        decisionDueAt: null,
        rescheduleUsed: false,
      });
    }
    const out = await grant(ctx, lobby.lobbyToken);
    expect(out.durationSeconds).toBe(duration);
    const extra = (duration * pct) / 100;
    expect(out.extraTimeSeconds).toBe(extra);
    const c = claimsOf(out.sessionToken);
    const iat = Number(c.iat);
    const exp = Number(c.exp);
    expect(exp - iat).toBe(duration + extra + 3600);
    // The latest start the DO accepts for this grant, then every credited second the policy allows.
    const startedAtMax = iat + DELTA_SECONDS;
    const deadlineMax = startedAtMax + duration + extra + CONNECTIVITY_POLICY_V1.creditMaxSeconds;
    const margin = exp - (deadlineMax + GRACE_SECONDS + VOICE_POLICY_V1.voiceUploadGraceSeconds);
    expect(margin).toBe(780);
  });

  it('the policies and caps the inequality rests on', () => {
    expect(CONNECTIVITY_POLICY_V1.creditMaxSeconds).toBe(1800);
    expect(VOICE_POLICY_V1.voiceUploadGraceSeconds).toBe(900);
    expect(SESSION_TTL_CAP_SECONDS).toBe(18_000);
    // 7,200 s is the longest test (§4.2 durationMinutes <= 120) and 100 % the most extra time: the cap never shortens a
    // token below the bound.
    expect(7200 * 2 + 3600).toBe(SESSION_TTL_CAP_SECONDS);
  });
});
