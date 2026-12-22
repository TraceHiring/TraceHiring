// The candidate gateway's boundary (specs/m3a-session-authority.md A-16, §4.4 (d), SEC2-6, AT-M3a-20).
// The module does not exist yet, so this runs on virtual files.
import { describe, expect, it } from 'vitest';
import { boundaryMessages, lint, lintWithComments, ruleMessages } from './helpers.js';

const API = 'services/api/src';
const GATEWAY = `${API}/modules/candidate-gateway`;
const CANDIDATE = `${API}/modules/candidate`;

/** A binding and its local-only connection-string twin. */
const twins = (name: string): string[] => [name, `${name}_URL`];

const importOf = (source: string): string => `import { x } from '${source}';\nexport { x };\n`;
const crossings = (from: string, source: string): number =>
  boundaryMessages(from, importOf(source)).length;
const count = (file: string, code: string, rule: string): number =>
  ruleMessages(file, code, rule).length;

describe('the two new database credentials are each read by one file', () => {
  const RULE = 'trace/gateway-names';
  const reads = (name: string): string[] => [
    `export const f = (env: any) => env.${name};`,
    `export const f = (env: any) => env['${name}'];`,
    `export const f = (env: any) => env[\`${name}\`];`,
    `export const f = ({ ${name} }: any) => ${name};`,
    `export const f = ({ ${name}: x }: any) => x;`,
    `export type E = Pick<Env, '${name}'>;`,
    `export interface E { ${name}?: string }`,
  ];

  it.each([
    ['API_CANDIDATE_DB', `${GATEWAY}/db.ts`],
    ['API_LINK_DB', `${CANDIDATE}/candidate-rpc.ts`],
  ])('%s and its URL: allowed in %s', (binding, file) => {
    for (const name of twins(binding)) {
      for (const code of reads(name)) expect(count(file, code, RULE), code).toBe(0);
    }
  });

  it.each([
    `${GATEWAY}/index.ts`,
    `${GATEWAY}/sql.ts`,
    `${GATEWAY}/nested/db.ts`,
    `${CANDIDATE}/candidate-rpc.ts`,
    `${CANDIDATE}/service.ts`,
    `${CANDIDATE}/api-db.ts`,
    `${CANDIDATE}/db.ts`,
    `${API}/app.ts`,
    `${API}/modules/report-quality/quality/dto.ts`,
    'workers/edge/src/app.ts',
    'workers/jobs/src/queue/stage-db.ts',
    'packages/shared/src/index.ts',
    'apps/candidate/src/App.tsx',
  ])('API_CANDIDATE_DB and its URL: refused in %s', (file) => {
    for (const name of twins('API_CANDIDATE_DB')) {
      for (const code of reads(name)) expect(count(file, code, RULE), code).toBeGreaterThan(0);
    }
  });

  it.each([
    `${GATEWAY}/db.ts`,
    `${GATEWAY}/index.ts`,
    `${CANDIDATE}/service.ts`,
    `${CANDIDATE}/api-db.ts`,
    `${API}/modules/drives/candidate-rpc.ts`,
    `${API}/app.ts`,
    'workers/jobs/src/queue/stage-db.ts',
  ])('API_LINK_DB and its URL: refused in %s', (file) => {
    for (const name of twins('API_LINK_DB')) {
      for (const code of reads(name)) expect(count(file, code, RULE), code).toBeGreaterThan(0);
    }
  });

  it.each([
    `${CANDIDATE}/env.ts`,
    `${CANDIDATE}/candidate-rpc.test.ts`,
    `${CANDIDATE}/candidate.test-helpers.ts`,
    `${GATEWAY}/db.test.ts`,
    'scripts/lib/hyperdrive.mjs',
    'packages/config/eslint/index.js',
  ])('the Env declaration, tests and the deploy scripts may name them: %s', (file) => {
    expect(count(file, "export const names = ['API_CANDIDATE_DB', 'API_LINK_DB'];", RULE)).toBe(0);
  });

  it('a longer name that only contains one is not the binding', () => {
    expect(count(`${API}/app.ts`, "export const x = 'MY_API_LINK_DB_NOTE';", RULE)).toBe(0);
  });
});

describe('the gateway holds no other credential', () => {
  const RULE = 'trace/gateway-names';

  it.each([
    'export const f = (env: any) => env.API_DB;',
    `export const f = (env: any) => env['${twins('API_DB')[1]}'];`,
    // the signer's key, under any name
    'export const f = (env: any) => env.SOME_PRIVATE_KEY;',
    "export type E = Pick<Env, 'CANDIDATE_TOKEN_PRIVATE'>;",
    "export type E = Pick<Env, 'API_DB'>;",
    // the whole Env
    'export const f = (env: Env) => env;',
    'export type E = Env;',
    'export type E = Omit<Env, "VERSION">;',
    'export type E = Pick<Env, keyof Env>;',
    'export type E = Readonly<Env>;',
    'export interface E extends Env { a: string }',
    'export type E = Cloudflare.Env;',
    // a module that cannot be checked
    "export const f = async () => import('../candidate/api-db.js');",
    'export const f = async (p: string) => import(p);',
  ])('refuses %s', (code) => {
    for (const file of [`${GATEWAY}/db.ts`, `${GATEWAY}/index.ts`]) {
      expect(count(file, code, RULE), file).toBeGreaterThan(0);
    }
  });

  it.each([
    "export type E = Pick<Env, 'CANDIDATE_TOKEN_PUBLIC_JWK'>;",
    "export const f = (env: Pick<Env, 'VERSION'>) => env.VERSION;",
    'export const f = (env: any) => env.CANDIDATE_TOKEN_PUBLIC_JWK;',
  ])('allows %s', (code) => {
    expect(count(`${GATEWAY}/index.ts`, code, RULE)).toBe(0);
  });

  it('db.ts may take its two names and nothing else', () => {
    const pick = (names: string[]): string =>
      `export const f = (env: Pick<Env, '${names.join("' | '")}'>) => env;`;
    const own = twins('API_CANDIDATE_DB');
    expect(count(`${GATEWAY}/db.ts`, pick(own), RULE)).toBe(0);
    expect(count(`${GATEWAY}/db.ts`, pick([...own, 'API_DB']), RULE)).toBe(1);
  });

  it('the same code outside the gateway is not its business', () => {
    const code = 'export const f = (env: Env) => [env.API_DB, env.SOME_PRIVATE_KEY];';
    expect(count(`${CANDIDATE}/service.ts`, code, RULE)).toBe(0);
    expect(count(`${GATEWAY}/index.test.ts`, code, RULE)).toBe(0);
  });
});

describe('what the gateway imports', () => {
  const RULE = 'trace/gateway-imports';
  const TOKEN = '../candidate/token.js';

  it.each([
    `import { verifyCandidateToken, parsePublicJwks } from '${TOKEN}';`,
    `import { verifyCandidateToken, type VerifyKeys } from '${TOKEN}';`,
    `import type { CandidateTokenTyp, VerifyKeys } from '${TOKEN}';`,
    // the branded claims that withCandidate takes (C2)
    `import { verifyCandidateToken, type VerifiedClaims } from '${TOKEN}';`,
    `import { LOBBY_VERIFY_CAP_SECONDS, IAT_SKEW_SECONDS } from '${TOKEN}';`,
    "import { base64UrlDecode } from '../candidate/encoding.js';",
    "import { fail } from '../candidate/errors.js';",
    "import { SQL } from './sql.js';",
    "import { z } from 'zod';",
    "import { NoticeGetResult } from '@trace/shared/contracts/candidate';",
    "import { pgConnectionString } from '@trace/workers-http/pg-socket';",
  ])('allows %s', (code) => {
    const found = lint(`${GATEWAY}/index.ts`, code).filter(
      (m) => m.ruleId?.startsWith('trace/') || m.ruleId?.startsWith('boundaries/'),
    );
    expect(found).toEqual([]);
  });

  it.each([
    // the signer, by any road
    `import { signCandidateToken } from '${TOKEN}';`,
    `import { importSigningKey } from '${TOKEN}';`,
    `import { verifyCandidateToken, signCandidateToken as s } from '${TOKEN}';`,
    `import type { SigningKey } from '${TOKEN}';`,
    `import { SESSION_TTL_CAP_SECONDS, anythingNew } from '${TOKEN}';`,
    `import * as token from '${TOKEN}';`,
    `import token from '${TOKEN}';`,
    `export * from '${TOKEN}';`,
    `export { signCandidateToken } from '${TOKEN}';`,
    "import { signCandidateToken } from '../candidate/token';",
    "import { signCandidateToken } from '../../modules/candidate/token.ts';",
    // trace_api's database module, and the ambient env
    "import { openApiDb } from '../candidate/api-db.js';",
    "import type { ApiDb } from '../candidate/api-db.js';",
    "import { env } from 'cloudflare:workers';",
    // a test file or a test helper: no rule checks what it holds
    "import { open } from './pg.test-helpers.js';",
    "import { open } from './age.test.js';",
    "import type { Open } from './pg.test-helpers';",
    "export * from './nested/pg.test-helpers.ts';",
    "import { f } from '../candidate/postgres-bind.test-helpers.js';",
    // a path that hides its file from the two patterns above
    "import { openApiDb } from '../candidate/./api-db.js';",
    "import { signCandidateToken } from '../candidate/./token.js';",
    "import { signCandidateToken } from '../candidate//token.js';",
    "import { signCandidateToken } from '../candidate/x/../token.js';",
    "import { SQL } from '././sql.js';",
  ])('refuses %s', (code) => {
    for (const file of [`${GATEWAY}/db.ts`, `${GATEWAY}/index.ts`]) {
      expect(count(file, code, RULE), file).toBeGreaterThan(0);
    }
  });

  it("the gateway's tests import its test helpers", () => {
    const code = "import { open } from './pg.test-helpers.js';\nexport { open };";
    expect(count(`${GATEWAY}/age.test.ts`, code, RULE)).toBe(0);
    expect(count(`${GATEWAY}/pg.test-helpers.ts`, code, RULE)).toBe(0);
  });

  it('modules/candidate itself imports the signer freely', () => {
    const code = `import { signCandidateToken } from './token.js';\nexport { signCandidateToken };`;
    expect(count(`${CANDIDATE}/service.ts`, code, RULE)).toBe(0);
  });

  it.each([
    '../candidate/api-db',
    '../candidate/service',
    '../candidate/candidate-rpc',
    '../candidate/store',
    '../candidate/postgres-bind.test-helpers',
    '../media/links',
    '../../app',
    '../../lib/http',
    '@trace/api',
    '@trace/band-engine',
  ])('crosses no module boundary to %s', (source) => {
    expect(crossings(`${GATEWAY}/index.ts`, source)).toBeGreaterThan(0);
  });

  it.each([
    './sql',
    './db',
    './nested/claims',
    '../candidate/token',
    '../candidate/encoding',
    '../candidate/errors',
    '@trace/shared',
    '@trace/workers-http',
    'postgres',
  ])('may import %s from db.ts', (source) => {
    expect(crossings(`${GATEWAY}/db.ts`, source)).toBe(0);
  });
});

describe('who imports the gateway', () => {
  it.each([
    [`${CANDIDATE}/service.ts`, '../candidate-gateway/index'],
    [`${CANDIDATE}/candidate-rpc.ts`, '../candidate-gateway/index.js'],
    [`${API}/app.ts`, './modules/candidate-gateway/index.ts'],
    [`${GATEWAY}/age.test.ts`, './db'],
    // the gateway's own tests may use the candidate module's test helpers
    [`${GATEWAY}/age.test.ts`, '../candidate/candidate.test-helpers'],
  ])('%s may import %s', (from, source) => {
    expect(crossings(from, source)).toBe(0);
  });

  it.each([
    [`${CANDIDATE}/service.ts`, '../candidate-gateway/db'],
    [`${CANDIDATE}/service.ts`, '../candidate-gateway/db.js'],
    [`${CANDIDATE}/service.test.ts`, '../candidate-gateway/db'],
    [`${CANDIDATE}/candidate-rpc.ts`, '../candidate-gateway/sql'],
    // steps.ts takes a runtime (the clock that judges a token's expiry): only the gateway's own tests may pass one.
    [`${CANDIDATE}/service.ts`, '../candidate-gateway/steps'],
    [`${CANDIDATE}/candidate-rpc.ts`, '../candidate-gateway/steps.js'],
    [`${CANDIDATE}/candidate-rpc.test.ts`, '../candidate-gateway/steps.js'],
    [`${API}/app.ts`, './modules/candidate-gateway/steps.js'],
    [`${CANDIDATE}/service.ts`, '../candidate-gateway/with-candidate'],
    [`${CANDIDATE}/service.ts`, '../candidate-gateway/nested/index'],
    [`${API}/app.ts`, './modules/candidate-gateway/db'],
    // rule 1 still wins: neither side may reach the gateway at all
    [`${API}/modules/report-quality/dto.ts`, '../candidate-gateway/index'],
    [`${API}/modules/report-integrity/dto.ts`, '../candidate-gateway/index'],
    ['workers/jobs/src/index.ts', '../../../services/api/src/modules/candidate-gateway/index'],
  ])('%s may not import %s', (from, source) => {
    expect(crossings(from, source)).toBeGreaterThan(0);
  });
});

// scripts/check-boundaries.mjs rule 6 reads comments line by line and can miss one that follows `//` in a string.
describe('a disable comment does nothing in the gateway', () => {
  // In pieces: that check refuses the comments themselves, in this file too.
  const E = 'eslint';
  const CODE = [
    `export const u = 'https://x.test'; // ${E}-disable-next-line trace/gateway-constant-sql`,
    "export const f = (tx: any, x: string) => tx.query('select ' + x);",
  ].join('\n');

  it.each([
    CODE,
    `/* ${E}-disable */\n${CODE}`,
    `/* ${E} trace/gateway-constant-sql: "off" */\n${CODE}`,
  ])('%s', (code) => {
    const { found, ignored } = lintWithComments(`${GATEWAY}/index.ts`, code);
    expect(found('trace/gateway-constant-sql')).toBeGreaterThan(0);
    // a warning per comment, which `eslint --max-warnings=0` fails
    expect(ignored).toBeGreaterThan(0);
  });
});

describe('the Postgres driver in services/api', () => {
  const RULE = 'trace/postgres-import';
  const CODE = "import postgres from 'postgres';\nexport { postgres };";

  it.each([
    `${CANDIDATE}/api-db.ts`,
    `${GATEWAY}/db.ts`,
    `${CANDIDATE}/postgres-bind.test-helpers.ts`,
    `${CANDIDATE}/api-db.test.ts`,
    'workers/jobs/src/queue/stage-db.ts',
  ])('is imported by %s', (file) => {
    expect(count(file, CODE, RULE)).toBe(0);
  });

  it.each([
    `${GATEWAY}/index.ts`,
    `${CANDIDATE}/service.ts`,
    `${API}/app.ts`,
    `${API}/modules/drives/db.ts`,
  ])('and never by %s', (file) => {
    expect(count(file, CODE, RULE)).toBeGreaterThan(0);
    const inner = "import postgres from 'postgres/cf/src/index.js';\nexport { postgres };";
    expect(count(file, inner, RULE)).toBeGreaterThan(0);
  });

  it.each([
    `${CANDIDATE}/api-db.ts`,
    `${GATEWAY}/db.ts`,
    `${CANDIDATE}/service.ts`,
    `${API}/app.ts`,
  ])('and by nobody at run time: %s', (file) => {
    for (const code of [
      "export const f = async () => import('postgres');",
      "export const f = async () => (await import('postgres/cf/src/index.js')).default;",
      'export const f = async () => import(`postgres`);',
    ]) {
      expect(count(file, code, 'trace/postgres-dynamic-import'), code).toBe(1);
    }
    const other = "export const f = async () => import('zod');";
    expect(count(file, other, 'trace/postgres-dynamic-import')).toBe(0);
  });
});
