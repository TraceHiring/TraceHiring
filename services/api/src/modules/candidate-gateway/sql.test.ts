// AT-M3a-20 (gateway discipline), the module's own half (specs/m3a-session-authority.md §4.4 (a), §6.2, SEC-4): the
// frozen SQL record; the claims bound as one parameter; the GUC holds the five ids only, in order; the transaction
// helper is not exported; the claims are a brand only the verifier gives. The lint half is packages/config's
// gateway-*.test.ts; the store half is modules/candidate/store.test.ts. The database runs as the fake of
// candidate.test-helpers.ts (the real policies are pgTAP's, rls_m3a_gateway). Synthetic data only.
import type { CandidateTokenClaims } from '@trace/shared/contracts/candidate';
import type { ConnectFn } from '@trace/workers-http/pg-socket';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { fakeStore, makeTestKeys, ORG } from '../candidate/candidate.test-helpers.js';
import {
  signCandidateToken,
  verifyCandidateToken,
  type VerifiedClaims,
} from '../candidate/token.js';
import * as db from './db.js';
import * as gateway from './index.js';
import { ageDeclare, consentRecord, noticeGet } from './steps.js';
import * as sql from './sql.js';
import { SQL } from './sql.js';

const NOW = Date.parse('2026-10-17T08:00:00.000Z');
const NONCE = 'lobby-nonce-0123456789';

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
  const inv = fake.addInvitation({ status: 'otp_verified' });
  const iat = Math.floor(NOW / 1000);
  const claims = {
    sub: inv.candidateId,
    candidate_id: inv.candidateId,
    invitation_id: inv.id,
    org_id: ORG,
    typ: 'lobby',
    nonce: NONCE,
    iat,
    exp: iat + 1800,
  };
  const token = await signCandidateToken(keys.signer, claims);
  return { fake, env, rt, inv, claims, token };
};

describe('the frozen SQL record (§4.4 (a))', () => {
  it('is frozen, and holds exactly the constant statements', () => {
    expect(Object.isFrozen(SQL)).toBe(true);
    expect(Object.keys(SQL).sort()).toEqual(
      [
        'consentGiven',
        'declareAccommodation',
        'declareAge',
        'insertConsent',
        'invitation',
        'lobby',
        'requestExtraTime',
        'requestWithdrawal',
        'setClaims',
        'setRole',
        'startNow',
        'status',
        'withdrawConsent',
      ].sort(),
    );
    for (const text of Object.values(SQL)) expect(typeof text).toBe('string');
    expect(() => {
      (SQL as Record<string, string>).extra = 'select 1';
    }).toThrow(TypeError);
  });

  it('sets the role and the claims only as written, and nothing else touches either', () => {
    expect(SQL.setRole).toBe('set local role trace_candidate');
    expect(SQL.setClaims).toBe("select set_config('request.jwt.claims', $1, true)");
    const others = Object.entries(SQL).filter(([k]) => k !== 'setRole' && k !== 'setClaims');
    for (const [name, text] of others) {
      expect(text, name).not.toMatch(/set_config|\bset\s+(local\s+)?role\b|\breset\b|request\./i);
    }
  });

  it('each statement is one statement on the candidate surface only, with bound values', () => {
    for (const [name, text] of Object.entries(SQL)) {
      expect(text, name).not.toContain(';');
      expect(text, name).not.toContain('${');
      expect(text, name).not.toMatch(/\b[0-9a-f]{8}-[0-9a-f]{4}-/i);
      expect(text, name).not.toMatch(/\b(execute|trace_api|dblink|security\s+definer)\b/i);
      const relations = [...text.matchAll(/\b(public|private)\.([a-z_]+)/g)].map((m) => m[0]);
      for (const r of relations) {
        expect(
          [
            'public.invitations',
            'public.consents',
            'public.accommodations',
            'public.extra_time_requests',
            'public.withdrawal_requests',
            'private.cand_lobby',
            'private.cand_status',
          ],
          name,
        ).toContain(r);
      }
    }
  });

  it('the module exports only the record', () => {
    expect(Object.keys(sql)).toEqual(['SQL']);
  });
});

describe('one transaction per call, the claims bound (§6.2, DC-M3a-1)', () => {
  it('begin; role; claims as $1; the statements; on one connection, closed after', async () => {
    const s = await setup();
    await ageDeclare(s.env, s.token, true, s.rt);
    const texts = s.fake.gatewayCalls.map((c) => c.text);
    expect(texts).toEqual([SQL.setRole, SQL.setClaims, SQL.invitation, SQL.declareAge]);
    expect(s.fake.gatewayHandles).toEqual({ opened: 1, began: 1, closed: 1 });
    expect(s.fake.gatewayCalls[0]?.params).toEqual([]);
  });

  it('the GUC holds { sub, org_id, invitation_id, candidate_id, typ } in that order, and never the nonce, iat or exp', async () => {
    const s = await setup();
    await noticeGet(s.env, s.token, s.rt).catch(() => undefined);
    const set = s.fake.gatewayCalls[1];
    expect(set?.text).toBe(SQL.setClaims);
    expect(set?.params).toHaveLength(1);
    const text = String(set?.params[0]);
    expect(text).toBe(
      JSON.stringify({
        sub: s.claims.sub,
        org_id: s.claims.org_id,
        invitation_id: s.claims.invitation_id,
        candidate_id: s.claims.candidate_id,
        typ: 'lobby',
      }),
    );
    expect(Object.keys(JSON.parse(text) as object)).toEqual([
      'sub',
      'org_id',
      'invitation_id',
      'candidate_id',
      'typ',
    ]);
    // Neither the nonce nor a time reaches any statement of the call.
    const all = JSON.stringify(s.fake.gatewayCalls.map((c) => c.params));
    expect(all).not.toContain(NONCE);
    expect(all).not.toContain(String(s.claims.iat));
    expect(all).not.toContain(String(s.claims.exp));
  });

  it('every statement after the claims binds the ids it names from the verified claims', async () => {
    const s = await setup();
    await ageDeclare(s.env, s.token, false, s.rt);
    const byText = (t: string) => s.fake.gatewayCalls.find((c) => c.text === t)?.params;
    expect(byText(SQL.invitation)).toEqual([ORG, s.inv.id]);
    expect(byText(SQL.declareAge)).toEqual([ORG, s.inv.id, false]);
  });

  it('nothing is opened before the token verified', async () => {
    const s = await setup();
    await expect(ageDeclare(s.env, `${s.token}x`, true, s.rt)).rejects.toThrow('token_invalid');
    await expect(ageDeclare({}, s.token, true, s.rt)).rejects.toThrow('unavailable');
    expect(s.fake.gatewayHandles.opened).toBe(0);
  });
});

describe('withCandidate is internal; the claims are branded (SEC-4)', () => {
  it('the gateway exports only its steps; db.ts only its opener and runtime', () => {
    expect(Object.keys(gateway).sort()).toEqual([
      'accommodationDeclare',
      'ageDeclare',
      'consentRecord',
      'consentWithdraw',
      'extraTimeStartNow',
      'lobbyContext',
      'noticeGet',
      'statusGet',
    ]);
    expect(Object.keys(db).sort()).toEqual(['DEFAULT_RUNTIME', 'openCandidateDb']);
    expect(Object.isFrozen(db.DEFAULT_RUNTIME)).toBe(true);
  });

  it('the public steps take no runtime: a caller cannot pass a clock, an opener or an id source', async () => {
    expectTypeOf<Parameters<typeof gateway.ageDeclare>['length']>().toEqualTypeOf<3>();
    expectTypeOf<Parameters<typeof gateway.noticeGet>['length']>().toEqualTypeOf<2 | 3>();
    expectTypeOf<Parameters<typeof gateway.consentRecord>['length']>().toEqualTypeOf<3>();
    // A token that expired an hour ago, and a runtime whose clock is inside its life and whose opener is the fake.
    const s = await setup();
    const keys = await makeTestKeys();
    const iat = Math.floor(Date.now() / 1000) - 3600;
    const token = await signCandidateToken(keys.signer, { ...s.claims, iat, exp: iat + 1800 });
    const portal = await signCandidateToken(keys.signer, {
      ...{ ...s.claims, typ: 'portal' },
      ...{ iat, exp: iat + 1800 },
    });
    const env = { CANDIDATE_TOKEN_PUBLIC_JWK: keys.publicText };
    const rt = { ...s.rt, now: () => (iat + 60) * 1000 };
    const shown = { noticeVersionId: 'x', renderedSha256: 'a'.repeat(64) };
    const declaration = {
      lobbyToken: token,
      declarationId: 'x',
      payloadCt: 'v1.1.x',
      keyVersion: 1,
      extraTime: null,
    };
    // Passed past the types, the extra argument is ignored: the real clock refuses the token before any open.
    const calls = [
      () => Reflect.apply(gateway.ageDeclare, undefined, [env, token, true, rt]) as unknown,
      () => Reflect.apply(gateway.noticeGet, undefined, [env, token, 'en', rt]) as unknown,
      () => Reflect.apply(gateway.consentRecord, undefined, [env, token, shown, rt]) as unknown,
      () => Reflect.apply(gateway.lobbyContext, undefined, [env, token, rt]) as unknown,
      () => Reflect.apply(gateway.accommodationDeclare, undefined, [env, declaration, rt]),
      () => Reflect.apply(gateway.extraTimeStartNow, undefined, [env, token, rt]) as unknown,
      () => Reflect.apply(gateway.consentWithdraw, undefined, [env, token, rt]) as unknown,
      () => Reflect.apply(gateway.statusGet, undefined, [env, portal, rt]) as unknown,
    ];
    // Every step the gateway has: a new one joins this list.
    expect(calls).toHaveLength(Object.keys(gateway).length);
    for (const call of calls) await expect(call()).rejects.toThrow('token_expired');
    expect(s.fake.gatewayHandles.opened).toBe(0);
    expect(s.inv.adultSelfDeclared).toBeNull();
  });

  it('each step takes the raw token, and only the verifier returns VerifiedClaims', () => {
    expectTypeOf(ageDeclare).parameter(1).toEqualTypeOf<string>();
    expectTypeOf(noticeGet).parameter(1).toEqualTypeOf<string>();
    expectTypeOf(consentRecord).parameter(1).toEqualTypeOf<string>();
    expectTypeOf(verifyCandidateToken).returns.resolves.toEqualTypeOf<VerifiedClaims>();
    // Parsed claims are not verified claims; verified ones are still claims.
    expectTypeOf<CandidateTokenClaims>().not.toMatchTypeOf<VerifiedClaims>();
    expectTypeOf<VerifiedClaims>().toMatchTypeOf<CandidateTokenClaims>();
  });
});

describe('openCandidateDb (A-16: its own binding, or a loopback URL)', () => {
  it('is null without either, and for a non-loopback URL alone', () => {
    expect(db.openCandidateDb({})).toBeNull();
    expect(
      db.openCandidateDb({ API_CANDIDATE_DB_URL: 'postgres://u:p@db.example.test:5432/postgres' }),
    ).toBeNull();
  });

  it.each([
    ['a non-loopback URL', 'postgres://u:p@db.example.test:5432/postgres'],
    ['an allowed loopback URL', 'postgres://u:p@127.0.0.1:54322/postgres'],
  ])('a binding wins over %s: the connection dials the binding’s host', async (_name, url) => {
    const dialled: { hostname: string; port: number }[] = [];
    const connect: ConnectFn = (address) => {
      dialled.push(address);
      throw new Error('no network in this test');
    };
    const handle = db.openCandidateDb(
      {
        API_CANDIDATE_DB: {
          connectionString: 'postgres://u:p@binding-host.test:6432/postgres',
        } as Hyperdrive,
        API_CANDIDATE_DB_URL: url,
      },
      connect,
    );
    expect(handle).not.toBeNull();
    await handle?.begin(async (tx) => tx.query('select 1')).catch(() => undefined);
    await handle?.close();
    expect(dialled).toEqual([{ hostname: 'binding-host.test', port: 6432 }]);
  });
});
