// AT-D13 (specs/d1-demo-slice.md §9, rules 2, 4, 6): the api serves exactly the allow-list of
// method and path (each module's routes.inventory.ts, and /health)
// and no path or verb that could reject, decide, confirm, overturn, appeal, notify or shortlist.
// Parameter names are normalised to `:p`, so a renamed parameter is not a new route. Only the
// shared `*` middleware and the org CORS middleware (that one handler, by identity; security
// review N1, org-cors.test.ts) are left out; `/media/:jti` is registered for every method so that a
// non-GET gets the same 404 with the R3-6 headers, and the test below proves it serves only GET.
import { noopErrorReporter } from '@trace/shared/log';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { orgCors } from './org-cors.js';

declare global {
  interface ImportMeta {
    glob(
      pattern: string,
      options: { import: 'ROUTES'; eager: true },
    ): Record<string, readonly string[]>;
  }
}

/** The list of each module, in a file of its own since the M4 bridge, so that two milestones do not edit one literal. */
const LISTS = import.meta.glob('./modules/*/routes.inventory.ts', {
  eager: true,
  import: 'ROUTES',
});
/** The modules that have one: a new one is a change of this file. */
const MODULES = [
  'accommodations',
  'ai-drafts',
  'assignments',
  'bank',
  'drives',
  'imports',
  'integrity-settings',
  'invitations',
  'library',
  'media',
  'members',
  'org-policies',
  'outbox',
  'pools',
  'report-integrity',
  'report-quality',
  'reports',
  'slots',
  'templates',
  'tests',
  'uploads',
  'webhooks',
];
const ALLOWED = ['GET /health', ...Object.values(LISTS).flat()].sort();

const FORBIDDEN = /reject|decision|decide|confirm|overturn|appeal|notice|shortlist/i;

const app = () => createApp({ reporter: noopErrorReporter });

/** Every route of the app as `METHOD /path`, the shared `*` and org CORS middleware left out. */
const routes = () =>
  [
    ...new Set(
      app()
        .routes.filter((r) => !(r.method === 'ALL' && (r.path === '*' || r.path === '/*')))
        .filter((r) => r.handler !== orgCors)
        .map((r) => `${r.method} ${r.path.replace(/:[A-Za-z_]\w*/g, ':p')}`),
    ),
  ].sort();

const ENV = { VERSION: 'dev', TRACE_ENV: 'dev' } as unknown as Env;

describe('api route inventory (AT-D13)', () => {
  it('serves exactly the lists of the modules, each route in one of them', () => {
    expect(ALLOWED).toHaveLength(81);
    expect(new Set(ALLOWED).size).toBe(ALLOWED.length);
    expect(routes()).toEqual(ALLOWED);
  });

  it('has a list for exactly these modules, and none is empty', () => {
    const found = Object.keys(LISTS).map((file) => file.split('/')[2]);
    expect(found.sort()).toEqual(MODULES);
    for (const [file, list] of Object.entries(LISTS)) expect(list.length, file).toBeGreaterThan(0);
  });

  it('has no path or verb matching the forbidden words', () => {
    for (const r of app().routes) expect(`${r.method} ${r.path}`).not.toMatch(FORBIDDEN);
  });

  it('the forbidden pattern catches each word (guard self-test)', () => {
    for (const w of [
      'reject',
      'decision',
      'decide',
      'confirm',
      'overturn',
      'appeal',
      'notice',
      'shortlist',
    ])
      expect(`POST /v1/orgs/:p/reports/:p/${w}`).toMatch(FORBIDDEN);
  });

  // M2 R5-37: the SES event webhook may join ALLOWED (it carries no decision word), while the phone-shared
  // confirmation stays a body flag (`confirmPhoneDuplicate`, R2-12): a `…/confirm` route would trip the guard. The drive
  // routes joined ALLOWED with stream B2's merge (as M1 A2a/A2b did).
  it('passes the M2 SES webhook and refuses a confirm route for the phone-shared flag (M2 R5-37)', () => {
    expect('POST /webhooks/ses').not.toMatch(FORBIDDEN);
    expect('POST /v1/orgs/:p/drives/:p/uploads/:p/confirm').toMatch(FORBIDDEN);
    expect('POST /v1/orgs/:p/drives/:p/uploads/:p/confirm-phone-duplicate').toMatch(FORBIDDEN);
  });

  it('/media/:jti answers every method but GET with the constant 404', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const res = await app().fetch(
        new Request('https://api.test/media/00000000-0000-4000-8000-000000000001', { method }),
        ENV,
      );
      expect(res.status, method).toBe(404);
      expect(await res.json(), method).toStrictEqual({ error: { code: 'not_found' } });
    }
  });
});
