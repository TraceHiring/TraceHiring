// scripts/lib/e2e-local-secrets.mjs: the local-only, run-time values the e2e-local stack hands its Workers
// (specs/d1-demo-slice.md §4.2 bindings, §4.3 keys, §7.2 "Local stack"; spec review r3a #1). Pure functions:
// nothing here starts a process, opens a database or writes a file. Every secret-shaped value is generated at run
// time, so nothing credential-shaped is committed.
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  LOGIN_ROLES,
  candidateTokenKeys,
  dotenvText,
  dropLoginRolesSql,
  jobsDevConfig,
  kidFor,
  loginRolesSql,
  JOBS_LOCAL_VARS,
  isDevKek,
  loginUrl,
  redactValues,
  workerSecrets,
} from '../lib/e2e-local-secrets.mjs';

const hex = (n) => randomBytes(n).toString('hex');
/** A DevKeyManager key-encryption key as the harness makes it (L1): standard base64 of 32 random bytes. */
const kek = () => randomBytes(32).toString('base64');
const B64URL_43 = /^[A-Za-z0-9_-]{43}$/;
/** The local stack's operator URL, assembled at run time (no credential literal in the repo). */
const stackDbUrl = () => {
  const u = new URL(`${['postgres', 'ql'].join('')}://127.0.0.1:54322/postgres`);
  u.username = 'postgres';
  u.password = hex(4);
  return u.toString();
};
const passwordsOf = () => Object.fromEntries(LOGIN_ROLES.map(({ login }) => [login, hex(24)]));

describe('LOGIN_ROLES', () => {
  it('maps each operator login to exactly one trace_* role (spec §3, L-29, MT-14)', () => {
    expect(LOGIN_ROLES).toEqual([
      { login: 'api_login', role: 'trace_api' },
      { login: 'jobs_mirror_login', role: 'trace_worker' },
      { login: 'jobs_quality_login', role: 'trace_quality_worker' },
      { login: 'jobs_integrity_login', role: 'trace_integrity_worker' },
      // M1 R5-11 (DC-M1-6): the AI drafting job and the member provisioning job.
      { login: 'jobs_authoring_login', role: 'trace_authoring_worker' },
      { login: 'jobs_admin_login', role: 'trace_admin_worker' },
      // M2 R5-9: the messaging worker (claim stage and consumer).
      { login: 'jobs_messaging_login', role: 'trace_messaging_worker' },
      // M3a A-16: the candidate gateway, granted the gateway role only. A-21: the link-path RPCs, a second login on
      // trace_api with its own connection budget.
      { login: 'candidate_gateway_login', role: 'trace_candidate_gateway' },
      { login: 'api_link_login', role: 'trace_api' },
    ]);
  });

  it('never names trace_candidate, and shares a role between logins only for trace_api (A-16, A-21, MT-14)', () => {
    expect(LOGIN_ROLES.map((r) => r.role)).not.toContain('trace_candidate');
    const logins = LOGIN_ROLES.map((r) => r.login);
    expect(new Set(logins).size).toBe(logins.length);
    const shared = LOGIN_ROLES.filter(
      (a) => LOGIN_ROLES.filter((b) => b.role === a.role).length > 1,
    );
    expect(shared.map((r) => [r.login, r.role])).toEqual([
      ['api_login', 'trace_api'],
      ['api_link_login', 'trace_api'],
    ]);
  });
});

describe('loginRolesSql', () => {
  it('recreates every login with its password and one `inherit false, set true` grant, in one transaction', () => {
    const pw = passwordsOf();
    const sql = loginRolesSql(pw);
    const lines = sql.trim().split('\n');
    expect(lines[0]).toBe('begin;');
    expect(lines.at(-1)).toBe('commit;');
    for (const { login, role } of LOGIN_ROLES) {
      expect(sql).toContain(`drop role if exists ${login};\n`);
      expect(sql).toContain(`create role ${login} login noinherit password '${pw[login]}';\n`);
      expect(sql).toContain(`grant ${role} to ${login} with inherit false, set true;\n`);
    }
    // Nothing but the nine logins and their one role each.
    expect(lines).toHaveLength(2 + 3 * LOGIN_ROLES.length);
  });

  it('refuses a missing, short or non-hex password (it is spliced into the SQL text)', () => {
    const pw = passwordsOf();
    expect(() => loginRolesSql({ ...pw, api_login: undefined })).toThrow(/api_login/);
    expect(() => loginRolesSql({ ...pw, jobs_quality_login: hex(8) })).toThrow(
      /jobs_quality_login/,
    );
    expect(() =>
      loginRolesSql({ ...pw, jobs_mirror_login: `${hex(24)}'; drop table x; --` }),
    ).toThrow();
    // The error never carries the value.
    let message = '';
    try {
      loginRolesSql({ ...pw, api_login: `${hex(24)}'` });
    } catch (e) {
      message = e.message;
    }
    expect(message).not.toContain(pw.api_login);
  });
});

describe('dropLoginRolesSql', () => {
  it('drops the nine logins (if they exist) in one transaction', () => {
    expect(dropLoginRolesSql()).toBe(
      [
        'begin;',
        ...LOGIN_ROLES.map(({ login }) => `drop role if exists ${login};`),
        'commit;',
        '',
      ].join('\n'),
    );
  });
});

describe('loginUrl', () => {
  it('keeps the stack URL host, port and database and swaps in the login and its password', () => {
    const pw = hex(24);
    const u = new URL(loginUrl(stackDbUrl(), 'api_login', pw));
    expect(u.protocol).toBe('postgresql:');
    expect(u.hostname).toBe('127.0.0.1');
    expect(u.port).toBe('54322');
    expect(u.pathname).toBe('/postgres');
    expect(u.username).toBe('api_login');
    expect(u.password).toBe(pw);
    // No sslmode or other query parameter: the api and jobs clients take a local URL only without a query, and run it
    // over plain TCP (localDbUrlAllowed, ADR-031 amendment 1).
    expect(u.search).toBe('');
  });

  it('refuses a stack URL that is not local or not postgres', () => {
    const remote = new URL(stackDbUrl());
    remote.hostname = 'db.example.test';
    expect(() => loginUrl(remote.toString(), 'api_login', hex(24))).toThrow(/local/);
    expect(() => loginUrl('http://127.0.0.1:54322/postgres', 'api_login', hex(24))).toThrow();
    expect(() => loginUrl('not a url', 'api_login', hex(24))).toThrow();
  });
});

describe('kidFor', () => {
  it('is d1-YYYY-MM in UTC (spec §4.3)', () => {
    expect(kidFor(Date.UTC(2026, 9, 19, 12))).toBe('d1-2026-10');
    expect(kidFor(Date.UTC(2027, 0, 1, 0, 0, 1))).toBe('d1-2027-01');
    // 23:30 on 31 December in UTC is still December, whatever the local zone says.
    expect(kidFor(Date.UTC(2026, 11, 31, 23, 30))).toBe('d1-2026-12');
  });
});

describe('candidateTokenKeys', () => {
  it('makes an ES256 pair: the private JWK the api parses and a one-key public list, signing and verifying', async () => {
    const keys = await candidateTokenKeys(globalThis.crypto.subtle, 'd1-2026-10');
    expect(keys.kid).toBe('d1-2026-10');
    const priv = JSON.parse(keys.privateJwk);
    expect(Object.keys(priv).sort()).toEqual(['alg', 'crv', 'd', 'kid', 'kty', 'use', 'x', 'y']);
    expect(priv).toMatchObject({
      kty: 'EC',
      crv: 'P-256',
      kid: 'd1-2026-10',
      alg: 'ES256',
      use: 'sig',
    });
    for (const c of ['x', 'y', 'd']) expect(priv[c]).toMatch(B64URL_43);
    // The one shape of CANDIDATE_TOKEN_PUBLIC_JWK: a JSON array, signing key first, no private member.
    const list = JSON.parse(keys.publicJwkList);
    expect(list).toEqual([
      {
        kty: 'EC',
        crv: 'P-256',
        x: priv.x,
        y: priv.y,
        kid: 'd1-2026-10',
        alg: 'ES256',
        use: 'sig',
      },
    ]);
    const P256 = { name: 'ECDSA', namedCurve: 'P-256' };
    const ES256 = { name: 'ECDSA', hash: 'SHA-256' };
    const subtle = globalThis.crypto.subtle;
    const signKey = await subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: priv.x, y: priv.y, d: priv.d },
      P256,
      false,
      ['sign'],
    );
    const verifyKey = await subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: list[0].x, y: list[0].y },
      P256,
      false,
      ['verify'],
    );
    const msg = new TextEncoder().encode('e2e-local self-test');
    const sig = await subtle.sign(ES256, signKey, msg);
    expect(await subtle.verify(ES256, verifyKey, sig, msg)).toBe(true);
  });

  it('makes a new pair every time', async () => {
    const a = await candidateTokenKeys(globalThis.crypto.subtle, 'd1-2026-10');
    const b = await candidateTokenKeys(globalThis.crypto.subtle, 'd1-2026-10');
    expect(JSON.parse(a.privateJwk).d).not.toBe(JSON.parse(b.privateJwk).d);
  });

  it.each(['d1-2026-13', 'd1-2026-10-', 'd1-2026-10-B', 'd1-2026-10-ab', 'd1-2026-10-1'])(
    'refuses the kid %s (d1-YYYY-MM, or d1-YYYY-MM-x)',
    async (kid) => {
      await expect(candidateTokenKeys(globalThis.crypto.subtle, kid)).rejects.toThrow(/kid/);
    },
  );

  // M3a A-20: a second key in one month carries one lower-case letter.
  it('accepts a second key of the month (d1-YYYY-MM-x)', async () => {
    const keys = await candidateTokenKeys(globalThis.crypto.subtle, 'd1-2026-10-b');
    expect(keys.kid).toBe('d1-2026-10-b');
    expect(JSON.parse(keys.publicJwkList)[0].kid).toBe('d1-2026-10-b');
  });
});

describe('workerSecrets', () => {
  const input = async () => ({
    stack: {
      dbUrl: stackDbUrl(),
      apiUrl: 'http://127.0.0.1:54321',
      publishableKey: `sb_publishable_${hex(8)}`,
    },
    passwords: passwordsOf(),
    keys: await candidateTokenKeys(globalThis.crypto.subtle, 'd1-2026-10'),
    hmacKey: hex(32),
    devKek: kek(),
  });

  it('gives each Worker exactly the names its Env reads (spec §4.2 bindings table)', async () => {
    const i = await input();
    const s = workerSecrets(i);
    expect(Object.keys(s.api).sort()).toEqual([
      'API_CANDIDATE_DB_URL',
      'API_DB_URL',
      'API_LINK_DB_URL',
      'CANDIDATE_TOKEN_KID',
      'CANDIDATE_TOKEN_PRIVATE_JWK',
      'CANDIDATE_TOKEN_PUBLIC_JWK',
      'KEY_MANAGER_DEV_KEK',
      'MEDIA_LINK_HMAC_KEY',
      'SUPABASE_PUBLISHABLE_KEY',
      'SUPABASE_URL',
    ]);
    // The edge holds no secret and no database credential: the public key list only (L-10, D1-3).
    expect(s.edge).toEqual({ CANDIDATE_TOKEN_PUBLIC_JWK: i.keys.publicJwkList });
    expect(Object.keys(s.jobs).sort()).toEqual([
      'JOBS_ADMIN_DB_URL',
      'JOBS_AUTHORING_DB_URL',
      'JOBS_INTEGRITY_DB_URL',
      'JOBS_MESSAGING_DB_URL',
      'JOBS_MIRROR_DB_URL',
      'JOBS_QUALITY_DB_URL',
      'KEY_MANAGER_DEV_KEK',
    ]);
    expect(s.api).toMatchObject({
      CANDIDATE_TOKEN_KID: 'd1-2026-10',
      CANDIDATE_TOKEN_PRIVATE_JWK: i.keys.privateJwk,
      CANDIDATE_TOKEN_PUBLIC_JWK: i.keys.publicJwkList,
      MEDIA_LINK_HMAC_KEY: i.hmacKey,
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_PUBLISHABLE_KEY: i.stack.publishableKey,
    });
  });

  it('connects each Worker path with its own login (one login per role, MT-14)', async () => {
    const i = await input();
    const s = workerSecrets(i);
    const user = (url) => new URL(url).username;
    const pass = (url) => new URL(url).password;
    expect(user(s.api.API_DB_URL)).toBe('api_login');
    expect(pass(s.api.API_DB_URL)).toBe(i.passwords.api_login);
    // M3a A-16, A-21: the gateway and the link path connect with their own logins, never with api_login.
    expect(user(s.api.API_CANDIDATE_DB_URL)).toBe('candidate_gateway_login');
    expect(pass(s.api.API_CANDIDATE_DB_URL)).toBe(i.passwords.candidate_gateway_login);
    expect(user(s.api.API_LINK_DB_URL)).toBe('api_link_login');
    expect(pass(s.api.API_LINK_DB_URL)).toBe(i.passwords.api_link_login);
    for (const url of [s.api.API_CANDIDATE_DB_URL, s.api.API_LINK_DB_URL]) {
      expect(new URL(url).hostname).toBe('127.0.0.1');
      expect(new URL(url).search).toBe('');
    }
    expect(user(s.jobs.JOBS_MIRROR_DB_URL)).toBe('jobs_mirror_login');
    expect(pass(s.jobs.JOBS_MIRROR_DB_URL)).toBe(i.passwords.jobs_mirror_login);
    expect(user(s.jobs.JOBS_QUALITY_DB_URL)).toBe('jobs_quality_login');
    expect(user(s.jobs.JOBS_INTEGRITY_DB_URL)).toBe('jobs_integrity_login');
    expect(pass(s.jobs.JOBS_INTEGRITY_DB_URL)).toBe(i.passwords.jobs_integrity_login);
    expect(user(s.jobs.JOBS_AUTHORING_DB_URL)).toBe('jobs_authoring_login');
    expect(pass(s.jobs.JOBS_AUTHORING_DB_URL)).toBe(i.passwords.jobs_authoring_login);
    expect(user(s.jobs.JOBS_ADMIN_DB_URL)).toBe('jobs_admin_login');
    expect(pass(s.jobs.JOBS_ADMIN_DB_URL)).toBe(i.passwords.jobs_admin_login);
    expect(user(s.jobs.JOBS_MESSAGING_DB_URL)).toBe('jobs_messaging_login');
    expect(pass(s.jobs.JOBS_MESSAGING_DB_URL)).toBe(i.passwords.jobs_messaging_login);
  });

  it('refuses a short media-link key (the api needs at least 32 characters)', async () => {
    const i = await input();
    expect(() => workerSecrets({ ...i, hmacKey: hex(8) })).toThrow(/MEDIA_LINK_HMAC_KEY/);
  });

  // M2 BUILD 4 lead decision L1: the api encrypts invite contacts with the org DEK and the jobs consumer decrypts
  // them, so both hold the SAME DevKeyManager key-encryption key (org-keys.ts keyManagerFromEnv, wiring.ts
  // keyManagerFor); without it the api answers 503 crypto_unavailable on the first accepted row.
  it('gives api and jobs the same KEY_MANAGER_DEV_KEK, and the edge none (L1)', async () => {
    const i = await input();
    const s = workerSecrets(i);
    expect(s.api.KEY_MANAGER_DEV_KEK).toBe(i.devKek);
    expect(s.jobs.KEY_MANAGER_DEV_KEK).toBe(i.devKek);
    expect(s.edge).not.toHaveProperty('KEY_MANAGER_DEV_KEK');
    // Standard base64 of at least 32 bytes: what devKekFromBase64 (packages/vendors key-manager-dev.ts) accepts.
    expect(Buffer.from(s.api.KEY_MANAGER_DEV_KEK, 'base64').length).toBe(32);
    expect(s.api.KEY_MANAGER_DEV_KEK).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    // dotenvText writes it back verbatim (no quote, $, backslash or line break in base64).
    expect(dotenvText({ KEY_MANAGER_DEV_KEK: i.devKek })).toBe(
      `KEY_MANAGER_DEV_KEK='${i.devKek}'\n`,
    );
  });

  it('refuses a missing, short or non-base64 KEK and never names its value (L1)', async () => {
    const i = await input();
    const short = randomBytes(16).toString('base64');
    for (const bad of [
      undefined,
      '',
      short,
      `${i.devKek}!`,
      randomBytes(32).toString('base64url'),
      i.devKek.slice(0, -1),
    ]) {
      let message = '';
      try {
        workerSecrets({ ...i, devKek: bad });
      } catch (e) {
        message = e.message;
      }
      expect(message, String(bad)).toMatch(/KEY_MANAGER_DEV_KEK/);
      if (typeof bad === 'string' && bad !== '') expect(message).not.toContain(bad);
    }
  });
});

describe('isDevKek (L1)', () => {
  it('accepts standard base64 of 32 or more bytes only', () => {
    expect(isDevKek(kek())).toBe(true);
    expect(isDevKek(randomBytes(48).toString('base64'))).toBe(true);
    expect(isDevKek(randomBytes(31).toString('base64'))).toBe(false);
    // url-safe base64 is not what atob-based devKekFromBase64 reads
    expect(isDevKek(randomBytes(32).toString('base64url'))).toBe(false);
    expect(isDevKek(42)).toBe(false);
    expect(isDevKek(` ${kek()}`)).toBe(false);
  });
});

// M2 BUILD 4 lead decisions L2 and L3: the local jobs Worker sends drive invites through the load-sim with transient
// failures only. These go into the jobs .dev.vars of the run (scripts/e2e-local.mjs); the repo's wrangler.jsonc keeps
// `outbox` and never names the profile.
describe('JOBS_LOCAL_VARS (L2, L3)', () => {
  it('is exactly the load-sim provider and the transient-only profile', () => {
    expect(JOBS_LOCAL_VARS).toEqual({
      MESSAGING_EMAIL_PROVIDER: 'loadsim',
      MESSAGING_LOADSIM_PROFILE: 'transient_only',
    });
    expect(Object.isFrozen(JOBS_LOCAL_VARS)).toBe(true);
    // Not secrets, but written with the same checked format.
    expect(dotenvText(JOBS_LOCAL_VARS)).toBe(
      "MESSAGING_EMAIL_PROVIDER='loadsim'\nMESSAGING_LOADSIM_PROFILE='transient_only'\n",
    );
  });
});

describe('redactValues (L1: the KEK never reaches a log)', () => {
  it('replaces every occurrence of each generated value, longest first', () => {
    const a = kek();
    const b = hex(24);
    const text = `x ${a} y ${b} z ${a}`;
    const out = redactValues(text, [b, a]);
    expect(out).toBe('x [REDACTED] y [REDACTED] z [REDACTED]');
    expect(out).not.toContain(a);
  });

  it('ignores short or non-string values (it would blank ordinary words)', () => {
    expect(redactValues('dev dev', ['dev', undefined, 7])).toBe('dev dev');
  });

  it('takes base64 characters literally (no regular-expression meaning)', () => {
    const v = 'ab+/cd+/ef==ab+/cd+/';
    expect(redactValues(`(${v})`, [v])).toBe('([REDACTED])');
    expect(redactValues('abbbcd', [v])).toBe('abbbcd');
  });
});

describe('dotenvText', () => {
  it("writes NAME='value' lines that dotenv reads back verbatim", () => {
    const json = JSON.stringify([{ kty: 'EC', x: hex(4) }]);
    expect(dotenvText({ A_NAME: 'plain', B_JSON: json })).toBe(
      `A_NAME='plain'\nB_JSON='${json}'\n`,
    );
  });

  it('refuses a value dotenv would change or a line break could split ($, quote, newline, empty)', () => {
    expect(() => dotenvText({ A: 'x$y' })).toThrow(/A/);
    expect(() => dotenvText({ A: "it's" })).toThrow(/A/);
    expect(() => dotenvText({ A: 'a\nB=c' })).toThrow(/A/);
    expect(() => dotenvText({ A: '' })).toThrow(/A/);
    expect(() => dotenvText({ 'bad-name': 'x' })).toThrow();
    // The error names the variable, never the value.
    let message = '';
    const value = `${hex(16)}$`;
    try {
      dotenvText({ SECRET_NAME: value });
    } catch (e) {
      message = e.message;
    }
    expect(message).toContain('SECRET_NAME');
    expect(message).not.toContain(value);
  });
});

describe('jobsDevConfig', () => {
  const config = [
    '// comment',
    '{',
    '  "$schema": "./node_modules/wrangler/config-schema.json",',
    '  "name": "trace-jobs",',
    '  "main": "src/index.ts",',
    '  "env": { "dev": { "name": "trace-jobs-dev" } },',
    '}',
    '',
  ].join('\n');

  it('points main at the real entry file and changes nothing else', () => {
    const out = jobsDevConfig(config, 'C:\\repo\\workers\\jobs\\src\\index.ts');
    expect(out).toBe(
      config.replace('"main": "src/index.ts"', '"main": "C:/repo/workers/jobs/src/index.ts"'),
    );
    expect(jobsDevConfig(config, '/repo/workers/jobs/src/index.ts')).toContain(
      '"main": "/repo/workers/jobs/src/index.ts",',
    );
  });

  it('refuses a config whose main is not the one known entry (so a changed config is noticed)', () => {
    expect(() =>
      jobsDevConfig(config.replace('src/index.ts', 'src/other.ts'), '/x/index.ts'),
    ).toThrow(/main/);
    expect(() => jobsDevConfig(`${config}\n"main": "src/index.ts",`, '/x/index.ts')).toThrow(
      /main/,
    );
  });
});
