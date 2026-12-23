// scripts/lib/hyperdrive.mjs (ADR-031 amendment 1; specs/d1-demo-slice.md revision 4o §7.1). Synthetic ids only.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LOGIN_ROLES } from '../lib/e2e-local-secrets.mjs';
import {
  CLOUDFLARE_ACCOUNT_ID,
  HYPERDRIVE_PLAN,
  HYPERDRIVE_SSLMODES,
  ORIGIN_CONNECTION_LIMIT,
  PENDING_BINDINGS,
  allHyperdriveProblems,
  bindingsFor,
  hyperdriveProblems,
} from '../lib/hyperdrive.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// Made-up ids, built at run time.
const id = (n) => n.toString(16).padStart(2, '0').repeat(16);
const staging = (entries) => ({ env: { dev: {}, staging: { hyperdrive: entries } } });
const apiOk = () =>
  staging([
    { binding: 'API_DB', id: id(1) },
    { binding: 'API_CANDIDATE_DB', id: id(8) },
    { binding: 'API_LINK_DB', id: id(9) },
  ]);
/** An api block without the two M3a configs: API_DB alone. */
const apiD1 = () => staging([{ binding: 'API_DB', id: id(1) }]);
const jobsOk = () =>
  staging([
    { binding: 'JOBS_MIRROR_DB', id: id(2) },
    { binding: 'JOBS_QUALITY_DB', id: id(3) },
    { binding: 'JOBS_INTEGRITY_DB', id: id(4) },
    { binding: 'JOBS_AUTHORING_DB', id: id(5) },
    { binding: 'JOBS_ADMIN_DB', id: id(6) },
    { binding: 'JOBS_MESSAGING_DB', id: id(7) },
  ]);
/** A jobs block with the D1 bindings only, without the M1 and M2 ones (R5-11, M2 R5-9). */
const jobsD1 = () => {
  const cfg = jobsOk();
  cfg.env.staging.hyperdrive = cfg.env.staging.hyperdrive.slice(0, 3);
  return cfg;
};
const STRICT = { requireStaging: true };
const PENDING_OK = {
  requireStaging: true,
  allowPending: true,
  pendingBindings: ['JOBS_AUTHORING_DB', 'JOBS_ADMIN_DB', 'JOBS_MESSAGING_DB'],
};
const API_PENDING_OK = {
  requireStaging: true,
  allowPending: true,
  pendingBindings: ['API_CANDIDATE_DB', 'API_LINK_DB'],
};

describe('HYPERDRIVE_PLAN', () => {
  it('gives each login role exactly one config and one binding, api three and jobs six', () => {
    expect(HYPERDRIVE_PLAN.map((p) => p.login).sort()).toEqual(
      LOGIN_ROLES.map((r) => r.login).sort(),
    );
    expect(bindingsFor('api').map((p) => p.binding)).toEqual([
      'API_DB',
      'API_CANDIDATE_DB',
      'API_LINK_DB',
    ]);
    expect(bindingsFor('jobs').map((p) => p.binding)).toEqual([
      'JOBS_MIRROR_DB',
      'JOBS_QUALITY_DB',
      'JOBS_INTEGRITY_DB',
      'JOBS_AUTHORING_DB',
      'JOBS_ADMIN_DB',
      'JOBS_MESSAGING_DB',
    ]);
    expect(bindingsFor('edge')).toEqual([]);
  });

  it('maps the M1 logins to their bindings and configs (M1 R5-11, DC-M1-6)', () => {
    const m1 = HYPERDRIVE_PLAN.filter((p) => p.login.startsWith('jobs_a'));
    expect(m1).toEqual([
      {
        worker: 'jobs',
        binding: 'JOBS_AUTHORING_DB',
        login: 'jobs_authoring_login',
        config: 'trace-staging-jobs-authoring-login',
      },
      {
        worker: 'jobs',
        binding: 'JOBS_ADMIN_DB',
        login: 'jobs_admin_login',
        config: 'trace-staging-jobs-admin-login',
      },
    ]);
  });

  it('maps the M2 messaging login to its binding and config (M2 R5-9)', () => {
    expect(HYPERDRIVE_PLAN.filter((p) => p.login === 'jobs_messaging_login')).toEqual([
      {
        worker: 'jobs',
        binding: 'JOBS_MESSAGING_DB',
        login: 'jobs_messaging_login',
        config: 'trace-staging-jobs-messaging-login',
      },
    ]);
  });

  // M3a A-16, A-21: nine of the ten Free configs, the two new ones last.
  it('maps the M3a gateway and link logins to their bindings and configs', () => {
    expect(HYPERDRIVE_PLAN.slice(-2)).toEqual([
      {
        worker: 'api',
        binding: 'API_CANDIDATE_DB',
        login: 'candidate_gateway_login',
        config: 'trace-staging-candidate-gateway-login',
      },
      {
        worker: 'api',
        binding: 'API_LINK_DB',
        login: 'api_link_login',
        config: 'trace-staging-api-link-login',
      },
    ]);
    expect(HYPERDRIVE_PLAN).toHaveLength(9);
  });

  // Cloudflare refuses an origin_connection_limit under 5 on every plan, so SEC2-6's 3 for the link config cannot be
  // created (lead, 2026-12-11): one limit for all nine configs.
  it('plans no origin connection limit under the Cloudflare minimum of 5, and no per-config override', () => {
    expect(ORIGIN_CONNECTION_LIMIT).toBeGreaterThanOrEqual(5);
    for (const p of HYPERDRIVE_PLAN) {
      expect(Object.keys(p).sort(), p.config).toEqual(['binding', 'config', 'login', 'worker']);
    }
  });

  it('stays within the Free plan limit of 10 Hyperdrive configs (ADR-031 amendment 1)', () => {
    expect(HYPERDRIVE_PLAN.length).toBeLessThanOrEqual(10);
  });

  it('marks pending only planned bindings, at the end of their Worker list (frozen)', () => {
    expect([...PENDING_BINDINGS]).toEqual([]);
    expect(Object.isFrozen(PENDING_BINDINGS)).toBe(true);
    for (const worker of ['api', 'jobs']) {
      const list = bindingsFor(worker).map((p) => p.binding);
      const firstPending = list.findIndex((b) => PENDING_BINDINGS.includes(b));
      if (firstPending < 0) continue;
      expect(list.slice(firstPending).every((b) => PENDING_BINDINGS.includes(b))).toBe(true);
    }
    for (const b of PENDING_BINDINGS) {
      expect(HYPERDRIVE_PLAN.some((p) => p.binding === b)).toBe(true);
    }
  });

  it('names every config trace-staging-<login> and every binding uniquely', () => {
    for (const p of HYPERDRIVE_PLAN) {
      expect(p.config).toBe(`trace-staging-${p.login.replaceAll('_', '-')}`);
    }
    const bindings = HYPERDRIVE_PLAN.map((p) => p.binding);
    expect(new Set(bindings).size).toBe(bindings.length);
  });

  it('is frozen', () => {
    expect(Object.isFrozen(HYPERDRIVE_PLAN)).toBe(true);
    for (const p of HYPERDRIVE_PLAN) expect(Object.isFrozen(p)).toBe(true);
    expect(Object.isFrozen(HYPERDRIVE_SSLMODES)).toBe(true);
  });

  it('allows only the verifying origin TLS modes and the minimum connection cap', () => {
    expect([...HYPERDRIVE_SSLMODES]).toEqual(['verify-full', 'verify-ca']);
    expect(ORIGIN_CONNECTION_LIMIT).toBe(5);
  });

  it('pins the account id of docs/infra/environments.md', () => {
    const doc = readFileSync(path.join(REPO, 'docs/infra/environments.md'), 'utf8');
    expect(doc).toContain(`account ID \`${CLOUDFLARE_ACCOUNT_ID}\``);
  });
});

describe('hyperdriveProblems', () => {
  it('accepts the exact plan with well-formed distinct ids', () => {
    expect(hyperdriveProblems('api', apiOk(), STRICT)).toEqual([]);
    expect(hyperdriveProblems('jobs', jobsOk(), STRICT)).toEqual([]);
    expect(hyperdriveProblems('edge', { env: { dev: {}, staging: {} } }, STRICT)).toEqual([]);
  });

  it('refuses a missing binding, even with allowPending, now that none is pending', () => {
    const opts = { requireStaging: true, allowPending: true };
    expect(hyperdriveProblems('api', apiD1(), opts)).toHaveLength(1);
    expect(hyperdriveProblems('jobs', jobsD1(), opts)).toHaveLength(1);
  });

  it('for a pending config, accepts its absence only when allowPending is set', () => {
    expect(hyperdriveProblems('jobs', jobsD1(), PENDING_OK)).toEqual([]);
    expect(hyperdriveProblems('jobs', jobsOk(), PENDING_OK)).toEqual([]);
    // The deploy never sets allowPending: a staging deploy without every id is refused.
    expect(hyperdriveProblems('jobs', jobsD1(), STRICT)).toEqual([
      'jobs: env.staging.hyperdrive must be exactly [JOBS_MIRROR_DB, JOBS_QUALITY_DB, JOBS_INTEGRITY_DB, JOBS_AUTHORING_DB, JOBS_ADMIN_DB, JOBS_MESSAGING_DB] in this order',
    ]);
    // Only the pending ones may be missing, and only all of them: a D1 binding is never optional.
    const noQuality = jobsOk();
    noQuality.env.staging.hyperdrive.splice(1, 1);
    const half = jobsOk();
    half.env.staging.hyperdrive.pop();
    for (const cfg of [noQuality, half]) {
      expect(hyperdriveProblems('jobs', cfg, PENDING_OK)).toEqual([
        'jobs: env.staging.hyperdrive must be exactly [JOBS_MIRROR_DB, JOBS_QUALITY_DB, JOBS_INTEGRITY_DB, JOBS_AUTHORING_DB, JOBS_ADMIN_DB, JOBS_MESSAGING_DB] in this order (or without the pending JOBS_AUTHORING_DB, JOBS_ADMIN_DB, JOBS_MESSAGING_DB)',
      ]);
    }
  });

  // M3a: the api Worker has a committed binding (API_DB) beside pending ones, so only the pending names may be
  // absent, and only both at once.
  it('for the two M3a configs pending, accepts the api with API_DB alone, and nothing between that and all three', () => {
    expect(hyperdriveProblems('api', apiD1(), API_PENDING_OK)).toEqual([]);
    expect(hyperdriveProblems('api', apiOk(), API_PENDING_OK)).toEqual([]);
    expect(hyperdriveProblems('api', apiD1(), STRICT)).toEqual([
      'api: env.staging.hyperdrive must be exactly [API_DB, API_CANDIDATE_DB, API_LINK_DB] in this order',
    ]);
    const [main, gateway, link] = apiOk().env.staging.hyperdrive;
    for (const entries of [
      [],
      [gateway, link],
      [gateway],
      [main, gateway],
      [main, link],
      [gateway, main, link],
      [main, link, gateway],
    ]) {
      const got = hyperdriveProblems('api', staging(entries), API_PENDING_OK);
      expect(got, JSON.stringify(entries)).toEqual([
        'api: env.staging.hyperdrive must be exactly [API_DB, API_CANDIDATE_DB, API_LINK_DB] in this order (or without the pending API_CANDIDATE_DB, API_LINK_DB)',
      ]);
    }
    // A staging block with no hyperdrive key at all is refused too: API_DB is not pending.
    expect(hyperdriveProblems('api', { env: { dev: {}, staging: {} } }, API_PENDING_OK)).toEqual([
      'api: env.staging has no hyperdrive bindings (API_DB, API_CANDIDATE_DB, API_LINK_DB)',
    ]);
  });

  it('before the configs exist, accepts a staging block without hyperdrive unless the deploy requires it', () => {
    const none = { env: { dev: {}, staging: {} } };
    expect(hyperdriveProblems('api', none, { requireStaging: false })).toEqual([]);
    expect(hyperdriveProblems('api', none, STRICT)).toEqual([
      'api: env.staging has no hyperdrive bindings (API_DB, API_CANDIDATE_DB, API_LINK_DB)',
    ]);
  });

  it('refuses hyperdrive at the top level or in env.dev', () => {
    const cfg = { ...apiOk(), hyperdrive: [] };
    cfg.env.dev = { hyperdrive: [] };
    expect(hyperdriveProblems('api', cfg, STRICT)).toEqual([
      'api: hyperdrive at the top level',
      'api: hyperdrive in env.dev (local runs use the local database URL)',
    ]);
  });

  it('refuses a missing, extra, renamed or reordered binding', () => {
    expect(
      hyperdriveProblems('jobs', staging([{ binding: 'JOBS_MIRROR_DB', id: id(2) }]), STRICT),
    ).toEqual([
      'jobs: env.staging.hyperdrive must be exactly [JOBS_MIRROR_DB, JOBS_QUALITY_DB, JOBS_INTEGRITY_DB, JOBS_AUTHORING_DB, JOBS_ADMIN_DB, JOBS_MESSAGING_DB] in this order',
    ]);
    expect(
      hyperdriveProblems('api', staging([{ binding: 'HYPERDRIVE', id: id(1) }]), STRICT),
    ).toEqual([
      'api: env.staging.hyperdrive must be exactly [API_DB, API_CANDIDATE_DB, API_LINK_DB] in this order',
    ]);
    expect(hyperdriveProblems('edge', staging([{ binding: 'API_DB', id: id(1) }]), STRICT)).toEqual(
      ['edge: env.staging.hyperdrive must be exactly [] in this order'],
    );
  });

  it('refuses a localConnectionString, a malformed id and a reused id', () => {
    const local = apiOk();
    local.env.staging.hyperdrive[0].localConnectionString = 'x';
    expect(hyperdriveProblems('api', local, STRICT)).toEqual([
      'api: hyperdrive API_DB must have only binding and id (no localConnectionString)',
    ]);
    for (const bad of ['', 'ABCDEF'.repeat(5) + 'AB', id(1).slice(1), 7, undefined]) {
      expect(
        hyperdriveProblems('api', staging([{ binding: 'API_DB', id: bad }]), STRICT),
      ).toContain('api: hyperdrive API_DB has no 32-character lower-case hex id');
    }
    const reused = jobsOk();
    reused.env.staging.hyperdrive[2].id = id(2);
    expect(hyperdriveProblems('jobs', reused, STRICT)).toEqual([
      "jobs: hyperdrive JOBS_INTEGRITY_DB reuses another binding's id (one config per login role)",
    ]);
  });

  it('refuses a non-list and a missing staging block', () => {
    expect(hyperdriveProblems('api', { env: { staging: { hyperdrive: {} } } }, STRICT)).toEqual([
      'api: env.staging.hyperdrive is not a list',
    ]);
    expect(hyperdriveProblems('api', { env: {} }, STRICT)).toEqual(['api: no env.staging block']);
    expect(hyperdriveProblems('api', null, STRICT)).toEqual(['api: no wrangler config']);
  });
});

describe('allHyperdriveProblems', () => {
  it('passes the whole plan and refuses one id across two Workers', () => {
    const edge = { env: { dev: {}, staging: {} } };
    expect(allHyperdriveProblems({ edge, api: apiOk(), jobs: jobsOk() }, STRICT)).toEqual([]);
    const jobs = jobsOk();
    jobs.env.staging.hyperdrive[0].id = id(1);
    expect(allHyperdriveProblems({ edge, api: apiOk(), jobs }, STRICT)).toEqual([
      'jobs: hyperdrive JOBS_MIRROR_DB reuses an id of api',
    ]);
  });
});
