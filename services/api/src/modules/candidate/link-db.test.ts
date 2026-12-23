// AT-M3a-24, the link guard's api half (specs/m3a-session-authority.md A-21 (a), §6.3, SEC2-6): the four link methods
// (inviteResolve, messagingSend, lobbyMint, portalMint) open the separate link login (API_LINK_DB), the rest of the
// service API_DB, and the gateway's three lobby steps neither; a 9th link call in flight in one isolate answers
// `unavailable` before any database open; a call that throws gives its slot back. Also the trap of the pre-flight:
// each of the 17 methods reaches its real handler (none answers `unavailable` for want of one). The database is a
// recording double behind an injected opener (no connection). Synthetic data only.
import { decodeDeclaration, type PortalStatusRes } from '@trace/shared/contracts/m3b';
import { createLogger } from '@trace/shared/log';
import { describe, expect, it } from 'vitest';
import { ORG_KEY_SQL, keyManagerFromEnv } from '../candidates/org-keys.js';
import type { ApiDbEnv, ApiDbHandle, SqlTx } from './api-db.js';
import {
  ApiRpcSchemas,
  LINK_CALL_MAX_MS,
  LINK_IN_FLIGHT_MAX,
  createLinkCap,
  ROUTE,
  dispatchCandidateMethod,
  routesFromEnv,
  type CandidateGateway,
  type CandidateMethod,
  type OpenApiDb,
} from './candidate-rpc.js';
import {
  LOBBY_CONTEXT,
  NOTICE,
  ORG,
  makeTestKeys,
  openDeclaration,
} from './candidate.test-helpers.js';
import { SQL } from './store.js';
import { signCandidateToken } from './token.js';

const NOW_SEC = Math.floor(Date.now() / 1000);
const INV = '66666666-6666-4666-8666-000000000001';
const CAND = '77777777-7777-4777-8777-000000000001';
const SESSION = '88888888-8888-4888-8888-000000000001';
const SLOT = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const NONCE = 'lobby-nonce-0123456789';
const LINK_TOKEN = 'A'.repeat(43);
// Two distinct Hyperdrive stand-ins: which one an opener receives tells the route.
const MAIN_DB = { connectionString: 'postgres://main.invalid/db' };
const LINK_DB = { connectionString: 'postgres://link.invalid/db' };

const log = createLogger({ service: 'api', version: 'dev', sink: () => {} });

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'ok';
  } catch (err) {
    return err instanceof Error ? err.message : 'non-error';
  }
};

/** An opener whose transactions answer every statement with no row, recording which login each open used. */
const recordingOpener = (opts: { gate?: Promise<void>; fail?: unknown } = {}) => {
  const opened: ('main' | 'link' | 'other')[] = [];
  let queries = 0;
  let closed = 0;
  const tx: SqlTx = {
    query: async <R extends object>() => {
      queries += 1;
      if (opts.fail !== undefined) throw opts.fail;
      return [] as R[];
    },
  };
  const open: OpenApiDb = (env: ApiDbEnv): ApiDbHandle => {
    opened.push(env.API_DB === MAIN_DB ? 'main' : env.API_DB === LINK_DB ? 'link' : 'other');
    return {
      db: {
        withOrg: async (_orgId, fn) => {
          if (opts.gate !== undefined) await opts.gate;
          return fn({ ...tx, savepoint: (inner) => inner(tx) });
        },
      },
      close: async () => {
        closed += 1;
      },
    };
  };
  return {
    open,
    opened,
    get queries() {
      return queries;
    },
    get closed() {
      return closed;
    },
  };
};

const setup = async () => {
  const keys = await makeTestKeys();
  const forger = await makeTestKeys();
  const env = {
    API_DB: MAIN_DB,
    API_LINK_DB: LINK_DB,
    CANDIDATE_TOKEN_PUBLIC_JWK: keys.publicText,
  } as unknown as Env;
  const claims = (typ: string) => ({
    sub: CAND,
    candidate_id: CAND,
    invitation_id: INV,
    org_id: ORG,
    typ,
    nonce: NONCE,
    iat: NOW_SEC,
    exp: NOW_SEC + 600,
  });
  const lobby = await signCandidateToken(keys.signer, claims('lobby'));
  const portal = await signCandidateToken(keys.signer, claims('portal'));
  const forged = await signCandidateToken(forger.signer, claims('lobby'));
  /** One valid input per method, the answer it reaches on an empty database, and where it runs. */
  const cases: Record<CandidateMethod, [input: unknown, answer: string]> = {
    inviteResolve: [{ token: LINK_TOKEN }, 'invalid_link'],
    messagingSend: [
      { invitationId: INV, orgId: ORG, code: '123456', idempotencyKey: 'k' },
      'invalid_link',
    ],
    lobbyMint: [{ invitationId: INV, orgId: ORG, nonce: NONCE }, 'invalid_link'],
    portalMint: [{ invitationId: INV, orgId: ORG, nonce: NONCE }, 'invalid_link'],
    // A valid token whose invitation the database does not show.
    photoPermit: [{ lobbyToken: lobby }, 'token_invalid'],
    sessionGrant: [
      { lobbyToken: lobby, rulesAcknowledged: true, photo: { skippedReason: 'declined' } },
      'token_invalid',
    ],
    sessionStarted: [
      {
        invitationId: INV,
        orgId: ORG,
        sessionId: SESSION,
        startedAt: new Date(NOW_SEC * 1000).toISOString(),
      },
      'invalid_link',
    ],
    portalSlots: [{ portalToken: portal }, 'token_invalid'],
    portalReschedule: [{ portalToken: portal, toSlotId: SLOT }, 'token_invalid'],
    portalCheck: [{ invitationId: INV, orgId: ORG }, 'invalid_link'],
    accommodationDeclare: [
      { lobbyToken: lobby, declarationId: SLOT, kinds: [], extraTime: null },
      'token_invalid',
    ],
    // The gateway verifies before it opens its own login: a foreign key's token is refused there.
    extraTimeStartNow: [{ lobbyToken: forged }, 'token_invalid'],
    consentWithdraw: [{ token: forged, confirm: 'withdraw' }, 'token_invalid'],
    statusGet: [{ portalToken: forged }, 'token_invalid'],
    ageDeclare: [{ lobbyToken: forged, adult: true }, 'token_invalid'],
    noticeGet: [{ lobbyToken: forged }, 'token_invalid'],
    consentRecord: [
      {
        lobbyToken: forged,
        noticeVersionId: NOTICE,
        renderedSha256: 'a'.repeat(64),
        accepted: true,
      },
      'token_invalid',
    ],
  };
  return { env, cases };
};

describe('each method runs on its route (AT-M3a-24, A-21 (a), A-17)', () => {
  it('the route table names every method once: four link, six gateway, seven main', () => {
    expect(Object.keys(ROUTE).sort()).toEqual(Object.keys(ApiRpcSchemas).sort());
    const on = (r: string) =>
      Object.entries(ROUTE)
        .filter(([, v]) => v === r)
        .map(([k]) => k)
        .sort();
    expect(on('link')).toEqual(['inviteResolve', 'lobbyMint', 'messagingSend', 'portalMint']);
    expect(on('gateway')).toEqual([
      'ageDeclare',
      'consentRecord',
      'consentWithdraw',
      'extraTimeStartNow',
      'noticeGet',
      'statusGet',
    ]);
    expect(on('main')).toHaveLength(7);
    // B-10: the service encrypts the declaration before the gateway sees it.
    expect(on('main')).toContain('accommodationDeclare');
  });

  it('each of the 17 methods reaches its real handler, on the login of its route', async () => {
    const s = await setup();
    const names = Object.keys(s.cases) as CandidateMethod[];
    expect(names.sort()).toEqual(Object.keys(ApiRpcSchemas).sort());
    for (const method of names) {
      const db = recordingOpener();
      const [input, answer] = s.cases[method];
      expect(
        await code(dispatchCandidateMethod(method, input, routesFromEnv(s.env, db.open), log)),
        method,
      ).toBe(answer);
      const expected = ROUTE[method] === 'gateway' ? [] : [ROUTE[method]];
      expect(db.opened, method).toEqual(expected);
      expect(db.closed, method).toBe(db.opened.length);
      // A service method ran a statement on that login (the token methods after verifying).
      if (ROUTE[method] !== 'gateway') expect(db.queries, method).toBeGreaterThan(0);
    }
  });

  it('a link method with no link binding fails closed even when API_DB is bound (no fallback)', async () => {
    const s = await setup();
    const env = { ...s.env, API_LINK_DB: undefined } as unknown as Env;
    expect(
      await code(
        dispatchCandidateMethod('inviteResolve', { token: LINK_TOKEN }, routesFromEnv(env), log),
      ),
    ).toBe('unavailable');
  });
});

const STARTED_NOW = {
  status: 'auto_approved',
  requestedPct: 50,
  grantedPct: 25,
  decisionDueAt: null,
} as const;
const STATUS: PortalStatusRes = {
  title: 'Synthetic Test',
  progress: 'not_started',
  consentLanguage: 'en',
  submittedAt: null,
  receiptRef: null,
  reportDueAt: null,
  extraTime: null,
  support: { email: null, whatsapp: null },
  withdrawal: null,
  media: { startPhoto: false, voiceAnswers: [] },
};
const spyGateway = () => {
  const calls: { fn: string; args: unknown[] }[] = [];
  const gateway: CandidateGateway = {
    ageDeclare: async (...args) => {
      calls.push({ fn: 'ageDeclare', args });
      return { blocked: !args[2] };
    },
    noticeGet: async (...args) => {
      calls.push({ fn: 'noticeGet', args });
      return {
        noticeVersionId: NOTICE,
        language: 'en',
        bodyText: 'Synthetic notice.',
        renderedSha256: 'b'.repeat(64),
      };
    },
    consentRecord: async (...args) => {
      calls.push({ fn: 'consentRecord', args });
      return { ok: true };
    },
    lobbyContext: async (...args) => {
      calls.push({ fn: 'lobbyContext', args });
      return LOBBY_CONTEXT;
    },
    accommodationDeclare: async (...args) => {
      calls.push({ fn: 'accommodationDeclare', args });
      return { extraTime: null, replayed: false };
    },
    extraTimeStartNow: async (...args) => {
      calls.push({ fn: 'extraTimeStartNow', args });
      return { extraTime: STARTED_NOW };
    },
    consentWithdraw: async (...args) => {
      calls.push({ fn: 'consentWithdraw', args });
      return { state: 'withdrawn' };
    },
    statusGet: async (...args) => {
      calls.push({ fn: 'statusGet', args });
      return STATUS;
    },
  };
  return { calls, gateway };
};

describe('routesFromEnv maps each lobby step to its own gateway function, input for input (A-17, rule 9)', () => {
  it('the age answer is forwarded as given: `false` stays false (a minor), `true` stays true', async () => {
    const s = await setup();
    const spy = spyGateway();
    const db = recordingOpener();
    const routes = routesFromEnv(s.env, db.open, spy.gateway);
    const lobbyToken = 'lobby.token.synthetic';
    expect(
      await dispatchCandidateMethod('ageDeclare', { lobbyToken, adult: false }, routes, log),
    ).toEqual({ blocked: true });
    expect(
      await dispatchCandidateMethod('ageDeclare', { lobbyToken, adult: true }, routes, log),
    ).toEqual({ blocked: false });
    expect(spy.calls).toEqual([
      { fn: 'ageDeclare', args: [s.env, lobbyToken, false] },
      { fn: 'ageDeclare', args: [s.env, lobbyToken, true] },
    ]);
    expect(db.opened).toEqual([]);
  });

  it('each method reaches its own gateway function; the consent forwards the shown version and hash', async () => {
    const s = await setup();
    const spy = spyGateway();
    const routes = routesFromEnv(s.env, recordingOpener().open, spy.gateway);
    const lobbyToken = 'lobby.token.synthetic';
    const shown = {
      noticeVersionId: '12121212-1212-4121-8121-121212121212',
      renderedSha256: 'c'.repeat(64),
    };
    await dispatchCandidateMethod('noticeGet', { lobbyToken }, routes, log);
    await dispatchCandidateMethod('noticeGet', { lobbyToken, language: 'hi' }, routes, log);
    expect(spy.calls).toEqual([
      { fn: 'noticeGet', args: [s.env, lobbyToken, undefined] },
      { fn: 'noticeGet', args: [s.env, lobbyToken, 'hi'] },
    ]);
    await dispatchCandidateMethod(
      'consentRecord',
      { lobbyToken, ...shown, language: 'hi', accepted: true },
      routes,
      log,
    );
    expect(spy.calls.slice(2)).toEqual([
      { fn: 'consentRecord', args: [s.env, lobbyToken, { ...shown, language: 'hi' }] },
    ]);
  });

  it('the M3b steps reach theirs with the token and nothing else (§7.2)', async () => {
    const s = await setup();
    const spy = spyGateway();
    const db = recordingOpener();
    const routes = routesFromEnv(s.env, db.open, spy.gateway);
    const token = 'any.token.synthetic';
    expect(
      await dispatchCandidateMethod('extraTimeStartNow', { lobbyToken: token }, routes, log),
    ).toEqual({ extraTime: STARTED_NOW });
    expect(
      await dispatchCandidateMethod('consentWithdraw', { token, confirm: 'withdraw' }, routes, log),
    ).toEqual({ state: 'withdrawn' });
    expect(await dispatchCandidateMethod('statusGet', { portalToken: token }, routes, log)).toEqual(
      STATUS,
    );
    expect(spy.calls).toEqual(
      ['extraTimeStartNow', 'consentWithdraw', 'statusGet'].map((fn) => ({
        fn,
        args: [s.env, token],
      })),
    );
    expect(db.opened).toEqual([]);
    // The literal confirmation is part of the call (B-27): without it nothing is withdrawn.
    expect(await code(dispatchCandidateMethod('consentWithdraw', { token }, routes, log))).toBe(
      'bad_request',
    );
  });
});

describe('the two service methods that end in the gateway get it bound to this env (D2-SPEC-3)', () => {
  const KEK = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  /** An opener that answers each statement by its text; any other has no row. */
  const answering =
    (rows: Record<string, object>): OpenApiDb =>
    () => {
      const tx: SqlTx = {
        query: async <R extends object>(text: string) =>
          (rows[text] === undefined ? [] : [rows[text]]) as R[],
      };
      return { db: { withOrg: async (_org, fn) => fn(tx) }, close: async () => {} };
    };
  const world = async () => {
    const keys = await makeTestKeys();
    const env = {
      ...{ API_DB: MAIN_DB, API_LINK_DB: LINK_DB, TRACE_ENV: 'dev' },
      ...{ KEY_MANAGER_PROVIDER: 'dev', KEY_MANAGER_DEV_KEK: KEK },
      ...{ CANDIDATE_TOKEN_PRIVATE_JWK: keys.privateText },
      ...{ CANDIDATE_TOKEN_PUBLIC_JWK: keys.publicText },
    } as unknown as Env;
    const km = keyManagerFromEnv(env);
    if (km === null) throw new Error('no key manager');
    const key = await km.generateDataKey(ORG, 'contacts', { keyVersion: 1 });
    const open = answering({
      [SQL.invitation]: {
        ...{ id: INV, org_id: ORG, status: 'otp_verified', candidate_id: CAND },
        ...{ session_id: SESSION, started_at: null, test_version_id: SLOT, drive_id: null },
        ...{ candidate_label: 'Candidate 1', contact_email: 'cand1@example.test' },
        ...{ adult_confirmed_by_inviter: true, adult_self_declared: true },
        ...{ expires_at: '2030-01-01T00:00:00.000Z', session_grant_exp: null },
      },
      [SQL.consent]: { id: NOTICE },
      [ORG_KEY_SQL.latest]: {
        ...{ purpose: 'contacts', key_version: 1 },
        ...{ kms_key_ref: key.kmsKeyRef, wrapped_dek: key.wrapped },
      },
    });
    const spy = spyGateway();
    return { env, keys, key, spy, routes: routesFromEnv(env, open, spy.gateway) };
  };

  it('lobbyMint asks for the lobby’s context with the token it has just minted', async () => {
    const { env, spy, routes } = await world();
    const input = { invitationId: INV, orgId: ORG, nonce: NONCE };
    const out = await dispatchCandidateMethod('lobbyMint', input, routes, log);
    expect(out.lobby).toEqual({ ...LOBBY_CONTEXT, invitationEndsAt: expect.any(String) });
    expect(spy.calls).toEqual([{ fn: 'lobbyContext', args: [env, out.lobbyToken] }]);
  });

  it('accommodationDeclare hands over the ciphertext, its key version and the request, and no kind', async () => {
    const { env, keys, key, spy, routes } = await world();
    const lobbyToken = await signCandidateToken(keys.signer, {
      ...{ sub: CAND, candidate_id: CAND, invitation_id: INV, org_id: ORG, typ: 'lobby' },
      ...{ nonce: NONCE, iat: NOW_SEC, exp: NOW_SEC + 600 },
    });
    const extraTime = { pct: 50, choice: 'ask' } as const;
    const input = { lobbyToken, declarationId: SLOT, kinds: ['no_camera'], extraTime };
    await dispatchCandidateMethod('accommodationDeclare', input, routes, log);
    const payloadCt = expect.stringMatching(/^v1\.1\.[A-Za-z0-9_-]+$/) as string;
    expect(spy.calls).toEqual([
      {
        fn: 'accommodationDeclare',
        args: [env, { lobbyToken, declarationId: SLOT, payloadCt, keyVersion: 1, extraTime }],
      },
    ]);
    const sent = spy.calls[0]?.args[1] as { payloadCt: string };
    expect(
      decodeDeclaration(await openDeclaration(key.plaintext, INV, sent.payloadCt))?.kinds,
    ).toEqual(['no_camera']);
  });
});

describe('the per-isolate in-flight cap of the link methods (A-21 (a): 8)', () => {
  it('the 9th link call in flight answers unavailable before any database open', async () => {
    const s = await setup();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const blocked = recordingOpener({ gate });
    const routes = routesFromEnv(s.env, blocked.open);
    const inFlight = Array.from({ length: LINK_IN_FLIGHT_MAX }, (_, i) =>
      code(
        dispatchCandidateMethod(
          i % 2 === 0 ? 'inviteResolve' : 'lobbyMint',
          i % 2 === 0 ? { token: LINK_TOKEN } : { invitationId: INV, orgId: ORG, nonce: NONCE },
          routes,
          log,
        ),
      ),
    );
    expect(blocked.opened).toHaveLength(LINK_IN_FLIGHT_MAX);
    // The cap is per isolate, not per route object, and covers each link method.
    const other = recordingOpener();
    for (const method of ['inviteResolve', 'messagingSend', 'lobbyMint', 'portalMint'] as const) {
      const [input] = s.cases[method];
      expect(
        await code(dispatchCandidateMethod(method, input, routesFromEnv(s.env, other.open), log)),
        method,
      ).toBe('unavailable');
    }
    expect(other.opened).toEqual([]);
    expect(blocked.opened).toHaveLength(LINK_IN_FLIGHT_MAX);
    // The main route is not capped.
    expect(
      await code(
        dispatchCandidateMethod(
          'portalCheck',
          s.cases.portalCheck[0],
          routesFromEnv(s.env, other.open),
          log,
        ),
      ),
    ).toBe('invalid_link');
    expect(other.opened).toEqual(['main']);
    release();
    expect(await Promise.all(inFlight)).toEqual(Array(LINK_IN_FLIGHT_MAX).fill('invalid_link'));
    // Every slot is back.
    expect(
      await code(dispatchCandidateMethod('inviteResolve', { token: LINK_TOKEN }, routes, log)),
    ).toBe('invalid_link');
  });

  it('a call that throws gives its slot back (missing binding, a database failure, a bad input)', async () => {
    const s = await setup();
    const noLink = { ...s.env, API_LINK_DB: undefined } as unknown as Env;
    const broken = recordingOpener({ fail: Object.assign(new Error('lost'), { code: '08006' }) });
    for (let i = 0; i < 3 * LINK_IN_FLIGHT_MAX; i += 1) {
      expect(
        await code(
          dispatchCandidateMethod(
            'inviteResolve',
            { token: LINK_TOKEN },
            routesFromEnv(noLink),
            log,
          ),
        ),
      ).toBe('unavailable');
      expect(
        await code(
          dispatchCandidateMethod(
            'lobbyMint',
            s.cases.lobbyMint[0],
            routesFromEnv(s.env, broken.open),
            log,
          ),
        ),
      ).toBe('unavailable');
      expect(
        await code(
          dispatchCandidateMethod('portalMint', { invitationId: 'x' }, routesFromEnv(s.env), log),
        ),
      ).toBe('bad_request');
    }
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const blocked = recordingOpener({ gate });
    const routes = routesFromEnv(s.env, blocked.open);
    const inFlight = Array.from({ length: LINK_IN_FLIGHT_MAX }, () =>
      code(dispatchCandidateMethod('inviteResolve', { token: LINK_TOKEN }, routes, log)),
    );
    expect(blocked.opened).toHaveLength(LINK_IN_FLIGHT_MAX);
    expect(
      await code(dispatchCandidateMethod('inviteResolve', { token: LINK_TOKEN }, routes, log)),
    ).toBe('unavailable');
    release();
    expect(await Promise.all(inFlight)).toEqual(Array(LINK_IN_FLIGHT_MAX).fill('invalid_link'));
  });

  it('a call the runtime abandons (it never settles) holds its slot for 30 s at most', async () => {
    expect(LINK_CALL_MAX_MS).toBe(30_000);
    const s = await setup();
    const clock = { now: Date.parse('2026-10-17T08:00:00.000Z') };
    const cap = createLinkCap(() => clock.now);
    // A client that disconnects: the runtime cancels the request and its awaited promise never settles, so its
    // `finally` never runs.
    const hung = recordingOpener({ gate: new Promise<void>(() => {}) });
    const call = (routes = routesFromEnv(s.env, hung.open)) =>
      code(dispatchCandidateMethod('inviteResolve', { token: LINK_TOKEN }, routes, log, cap));
    for (let i = 0; i < LINK_IN_FLIGHT_MAX; i += 1) void call();
    expect(hung.opened).toHaveLength(LINK_IN_FLIGHT_MAX);
    const fresh = recordingOpener();
    expect(await call(routesFromEnv(s.env, fresh.open))).toBe('unavailable');
    clock.now += LINK_CALL_MAX_MS;
    expect(await call(routesFromEnv(s.env, fresh.open))).toBe('unavailable');
    expect(fresh.opened).toEqual([]);
    // Past the longest legitimate call the abandoned slots expire: the cap recovers in full.
    clock.now += 1;
    expect(await call(routesFromEnv(s.env, fresh.open))).toBe('invalid_link');
    for (let i = 0; i < LINK_IN_FLIGHT_MAX; i += 1) void call();
    expect(hung.opened).toHaveLength(2 * LINK_IN_FLIGHT_MAX);
    // …and still holds: the 9th fresh call in flight is refused before any open.
    expect(await call(routesFromEnv(s.env, fresh.open))).toBe('unavailable');
    expect(fresh.opened).toEqual(['link']);
  });

  it('an expired call that settles late frees no other call’s slot', async () => {
    const clock = { now: Date.parse('2026-10-17T08:00:00.000Z') };
    const cap = createLinkCap(() => clock.now);
    const started: (() => void)[] = [];
    const hold = () =>
      cap(
        () =>
          new Promise<void>((resolve) => {
            started.push(resolve);
          }),
      );
    const early = Array.from({ length: LINK_IN_FLIGHT_MAX }, hold);
    clock.now += LINK_CALL_MAX_MS + 1;
    const late = Array.from({ length: LINK_IN_FLIGHT_MAX }, hold);
    expect(started).toHaveLength(2 * LINK_IN_FLIGHT_MAX);
    for (const resolve of started.slice(0, LINK_IN_FLIGHT_MAX)) resolve();
    await Promise.all(early);
    // The later eight still hold every slot.
    await expect(cap(() => Promise.resolve())).rejects.toThrow('unavailable');
    started[LINK_IN_FLIGHT_MAX]?.();
    await late[0];
    await expect(cap(() => Promise.resolve('ok'))).resolves.toBe('ok');
    for (const resolve of started) resolve();
    await Promise.all(late);
  });
});
