// The employer's notice and support fields (specs/m3b-candidate-experience.md B-31, §5.4 org_policies): staff read, owners
// and admins change, and a form that shows an old version changes nothing. Synthetic data only.
import { OrgPoliciesRes } from '@trace/shared/contracts/m3b';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { RestError } from '../tests/org-context.js';
import { fakeDb } from '../tests/rest.test-helpers.js';
import { callerOf, MEMBERSHIP, ORG, USER } from '../tests/tests.test-helpers.js';
import { createOrgPoliciesRoutes } from './routes.js';

const POLICIES = {
  extraTimeAutoMaxPct: 10,
  fiduciaryName: 'Synthetic Employer',
  grievanceContact: 'grievance@example.test',
  supportEmail: null,
  supportWhatsapp: '+910000000000',
  version: 3,
};

const setup = (opts: { role?: string; aal?: 'aal1' | 'aal2' } = {}) => {
  const db = fakeDb(
    {
      memberships: [
        {
          id: MEMBERSHIP,
          org_id: ORG,
          user_id: USER,
          status: 'active',
          roles: [opts.role ?? 'admin'],
        },
      ],
      org_policies: [
        {
          org_id: ORG,
          extra_time_auto_approve_max_pct: 10,
          fiduciary_legal_name: 'Synthetic Employer',
          grievance_contact: 'grievance@example.test',
          support_email: null,
          support_whatsapp: '+910000000000',
          version: 3,
          updated_by: USER,
        },
      ],
    },
    {
      org_policies: {
        update: (old, row) => {
          if (row.version !== old.version) throw new RestError(403, '42501', 'other');
          return { ...row, version: Number(old.version) + 1 };
        },
      },
    },
  );
  const app = new Hono<{ Bindings: Env }>();
  app.route(
    '/',
    createOrgPoliciesRoutes({
      org: {
        context: async () => ({
          caller: callerOf({ aal: opts.aal ?? 'aal2', amr: ['totp'] }),
          rest: db.rest,
        }),
      },
    }),
  );
  const call = (method: 'GET' | 'PUT', body?: unknown) =>
    app.request(
      `https://api.test/v1/orgs/${ORG}/policies`,
      {
        method,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        headers: { 'content-type': 'application/json' },
      },
      {} as Env,
    );
  return { db, call };
};

describe('GET …/policies', () => {
  it.each(['org_owner', 'admin', 'recruiter'])(
    'an %s reads the fields and the version',
    async (role) => {
      const res = await setup({ role }).call('GET');
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(POLICIES);
    },
  );

  it.each(['reviewer', 'hiring_manager'])('a %s gets 404', async (role) => {
    expect((await setup({ role }).call('GET')).status).toBe(404);
  });

  it('an admin without the second factor is asked for it', async () => {
    const res = await setup({ aal: 'aal1' }).call('GET');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: 'aal2_required' } });
  });
});

describe('PUT …/policies', () => {
  it('stores the five fields under the version the form showed and answers the next one', async () => {
    const s = setup();
    const change = {
      ...POLICIES,
      extraTimeAutoMaxPct: 0,
      fiduciaryName: '  Renamed Employer ',
      supportEmail: 'help@example.test',
      supportWhatsapp: null,
    };
    const res = await s.call('PUT', change);
    expect(res.status).toBe(200);
    expect(OrgPoliciesRes.parse(await res.json())).toEqual({
      ...change,
      fiduciaryName: 'Renamed Employer',
      version: 4,
    });
    const [update] = s.db.calls.filter((c) => c.method === 'update');
    expect(update?.query).toMatchObject({ org_id: `eq.${ORG}`, version: 'eq.3' });
  });

  it('a change made meanwhile is 409 and nothing is overwritten', async () => {
    const s = setup();
    const res = await s.call('PUT', { ...POLICIES, version: 2, fiduciaryName: 'Stale form' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: { code: 'conflict' } });
    expect(s.db.tables.org_policies?.[0]?.fiduciary_legal_name).toBe('Synthetic Employer');
  });

  it('a recruiter reads but does not change', async () => {
    const s = setup({ role: 'recruiter' });
    expect((await s.call('PUT', POLICIES)).status).toBe(404);
    expect(s.db.calls.some((c) => c.method === 'update')).toBe(false);
  });

  it.each([
    ['more than 25 % without a decision', { extraTimeAutoMaxPct: 26 }],
    ['a name with a notice marker', { fiduciaryName: 'A [[never]] B' }],
    ['a name with a line break', { fiduciaryName: 'A\nB' }],
    ['no name', { fiduciaryName: ' ' }],
    ['an address a mail link would read', { supportEmail: 'help@example.test?subject=x' }],
    ['a number without its country', { supportWhatsapp: '0000000000' }],
    ['a field nobody knows', { updatedBy: USER }],
  ])('refuses %s', async (_name, patch) => {
    const s = setup();
    expect((await s.call('PUT', { ...POLICIES, ...patch })).status).toBe(400);
    expect(s.db.calls.some((c) => c.method === 'update')).toBe(false);
  });
});
