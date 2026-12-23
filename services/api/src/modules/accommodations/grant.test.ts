// AT-M3b-08, the recruiter's half (specs/m3b-candidate-experience.md §3.5, B-11, F-M3b-2): a member of the workspace sees
// the requests of that workspace and approves or denies a pending one, once; everybody else gets 404. The row has a
// percentage and times, nothing about the person. The rules behind it are the database's (rls_m3b_extra_time); the fake
// applies the ones the route depends on. Synthetic data only.
import {
  ExtraTimeGrantRes,
  ExtraTimeRequestListRes,
  ExtraTimeRequestRow,
} from '@trace/shared/contracts/m3b';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { guardKeyOf, RestError } from '../tests/org-context.js';
import { fakeDb, type Row } from '../tests/rest.test-helpers.js';
import { callerOf, MEMBERSHIP, ORG, ORG_B, USER, WS } from '../tests/tests.test-helpers.js';
import { createAccommodationsRoutes, EXTRA_TIME_PAGE } from './routes.js';

const OTHER_WS = 'b1000000-0000-4000-8000-0000000000ff';
const id = (n: number) => `ab000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const invitation = (n: number) => `ac000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const time = (n: number) =>
  `2026-12-20T08:${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}.123456+00:00`;

const request = (n: number, patch: Row = {}): Row => ({
  id: id(n),
  org_id: ORG,
  workspace_id: WS,
  invitation_id: invitation(n),
  candidate_id: 'never-shown',
  requested_pct: 50,
  policy_max_pct: 25,
  status: 'pending',
  granted_pct: null,
  requested_at: time(n),
  decision_due_at: '2026-12-22T07:55:00+00:00',
  decided_at: null,
  ...patch,
});

const setup = (
  opts: { roles?: string[]; rows?: Row[]; started?: boolean; workspaces?: Row[] } = {},
) => {
  const db = fakeDb(
    {
      memberships: [
        {
          id: MEMBERSHIP,
          org_id: ORG,
          user_id: USER,
          status: 'active',
          roles: opts.roles ?? ['recruiter'],
        },
      ],
      workspaces: opts.workspaces ?? [{ id: WS, org_id: ORG }],
      extra_time_requests: opts.rows ?? [request(1)],
    },
    {
      extra_time_requests: {
        // RLS: the caller's own workspaces only.
        visible: (row) => (opts.workspaces ?? [{ id: WS }]).some((w) => w.id === row.workspace_id),
        update: (old, row) => {
          if (row.status === 'approved' && opts.started === true) {
            const guard = guardKeyOf('TRACE_GUARD: the test has already started');
            throw new RestError(403, '42501', guard);
          }
          return {
            ...row,
            granted_pct: row.status === 'approved' ? old.requested_pct : old.policy_max_pct,
            decided_at: '2026-12-21T09:00:00.5+00:00',
          };
        },
      },
    },
  );
  const app = new Hono<{ Bindings: Env }>();
  app.route(
    '/',
    createAccommodationsRoutes({
      org: {
        context: async () => ({ caller: callerOf({ aal: 'aal2', amr: ['totp'] }), rest: db.rest }),
      },
    }),
  );
  const call = (method: string, path: string, body?: unknown) =>
    app.request(
      `https://api.test/v1/orgs/${ORG}${path}`,
      {
        method,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        headers: { 'content-type': 'application/json' },
      },
      {} as Env,
    );
  const grant = (approve: unknown, n = 1) =>
    call('PUT', `/extra-time-requests/${id(n)}/grant`, { approve });
  const list = (query = '', ws = WS) =>
    call('GET', `/workspaces/${ws}/extra-time-requests${query}`);
  return { db, call, grant, list };
};
const errorOf = async (res: Response) => [
  res.status,
  ((await res.json()) as { error: { code: string } }).error.code,
];

// What a denial stores (`granted_pct` = the automatic amount) is the guard's: rls_m3b_extra_time, "B-11: denied: the automatic
// amount (a recruiter of that workspace decides)". The answer has no granted amount (ExtraTimeRequestRow).
describe('PUT …/grant', () => {
  it.each([
    [true, 'approved'],
    [false, 'denied'],
  ])('approve %s answers the request as this member decided it', async (approve, status) => {
    const s = setup();
    const res = await s.grant(approve);
    expect(res.status).toBe(200);
    expect(ExtraTimeGrantRes.parse(await res.json())).toEqual({
      id: id(1),
      invitationId: invitation(1),
      requestedPct: 50,
      automaticPct: 25,
      status,
      requestedAt: '2026-12-20T08:00:01.123Z',
      decisionDueAt: '2026-12-22T07:55:00.000Z',
      decidedAt: '2026-12-21T09:00:00.500Z',
    });
    // Only the status is sent: what is granted, by whom and when is the database's.
    const [update] = s.db.calls.filter((c) => c.method === 'update');
    expect(update?.query).toMatchObject({ status: 'eq.pending', org_id: `eq.${ORG}` });
  });

  it('a request that somebody or the clock decided first is 409, and stays as it is', async () => {
    for (const status of ['approved', 'denied', 'expired', 'auto_approved']) {
      const s = setup({ rows: [request(1, { status, decided_at: time(9) })] });
      expect(await errorOf(await s.grant(true))).toEqual([409, 'conflict']);
      expect(s.db.tables.extra_time_requests?.[0]?.status).toBe(status);
    }
  });

  it('an approval after the test has started is 409; a denial still works', async () => {
    const s = setup({ started: true });
    expect(await errorOf(await s.grant(true))).toEqual([409, 'conflict']);
    expect((await s.grant(false)).status).toBe(200);
  });

  it('another workspace’s request, an unknown one and a malformed id are 404', async () => {
    const s = setup({ rows: [request(1, { workspace_id: OTHER_WS })] });
    expect(await errorOf(await s.grant(true))).toEqual([404, 'not_found']);
    expect(await errorOf(await s.grant(true, 7))).toEqual([404, 'not_found']);
    expect((await s.call('PUT', '/extra-time-requests/x/grant', { approve: true })).status).toBe(
      404,
    );
    expect(s.db.tables.extra_time_requests?.[0]?.status).toBe('pending');
  });

  it.each([['reviewer'], ['hiring_manager']])(
    'a %s is refused before anything is read',
    async (role) => {
      const s = setup({ roles: [role] });
      expect((await s.grant(true)).status).toBe(404);
      expect((await s.list()).status).toBe(404);
      expect(s.db.calls.every((c) => c.table === 'memberships')).toBe(true);
    },
  );

  it('takes a boolean and nothing else', async () => {
    const s = setup();
    for (const body of [{}, { approve: 'yes' }, { approve: true, grantedPct: 100 }]) {
      const res = await s.call('PUT', `/extra-time-requests/${id(1)}/grant`, body);
      expect(await errorOf(res)).toEqual([400, 'bad_request']);
    }
  });
});

describe('GET …/extra-time-requests', () => {
  it('lists the workspace’s requests, oldest first, by status when asked', async () => {
    const rows = [
      request(3),
      request(1, { status: 'approved', decided_at: time(5) }),
      request(2),
      request(4, { workspace_id: OTHER_WS }),
    ];
    const s = setup({ rows });
    const all = ExtraTimeRequestListRes.parse(await (await s.list()).json());
    expect(all.requests.map((r) => r.id)).toEqual([id(1), id(2), id(3)]);
    expect(all.nextCursor).toBeNull();
    const pending = ExtraTimeRequestListRes.parse(await (await s.list('?status=pending')).json());
    expect(pending.requests.map((r) => r.id)).toEqual([id(2), id(3)]);
  });

  it('shows only the workspace and the org of the path to a member of several (T5, D2-SPEC-5)', async () => {
    const workspaces = [WS, OTHER_WS].map((ws) => ({ id: ws, org_id: ORG }));
    const rows = [
      request(1),
      request(2, { workspace_id: OTHER_WS }),
      // No such row can exist; it stands for the filter that keeps a second org's rows out.
      request(3, { org_id: ORG_B }),
    ];
    const s = setup({ rows, workspaces });
    const idsOf = async (ws: string) =>
      ExtraTimeRequestListRes.parse(await (await s.list('', ws)).json()).requests.map((r) => r.id);
    expect(await idsOf(WS)).toEqual([id(1)]);
    expect(await idsOf(OTHER_WS)).toEqual([id(2)]);
  });

  it('pages without a gap or a repeat, also inside one second', async () => {
    const n = EXTRA_TIME_PAGE + 5;
    const rows = Array.from({ length: n }, (_, i) => request(i + 1, { requested_at: time(1) }));
    const s = setup({ rows });
    const first = ExtraTimeRequestListRes.parse(await (await s.list()).json());
    expect(first.requests).toHaveLength(EXTRA_TIME_PAGE);
    const next = `?cursor=${encodeURIComponent(first.nextCursor ?? '')}`;
    const second = ExtraTimeRequestListRes.parse(await (await s.list(next)).json());
    expect(second.nextCursor).toBeNull();
    const ids = [...first.requests, ...second.requests].map((r) => r.id);
    expect(new Set(ids).size).toBe(n);
  });

  it('shows nothing about the person (W0-19, rule 5)', async () => {
    const s = setup();
    const { requests } = ExtraTimeRequestListRes.parse(await (await s.list()).json());
    expect(Object.keys(requests[0] ?? {}).sort()).toEqual(
      Object.keys(ExtraTimeRequestRow.shape).sort(),
    );
    const read = s.db.calls.find((c) => c.table === 'extra_time_requests');
    expect(read?.query.select).not.toMatch(/candidate|decided_by|granted/);
  });

  it('a workspace the caller cannot see is 404; an unknown key, status or cursor is 400', async () => {
    const s = setup();
    expect((await s.list('', OTHER_WS)).status).toBe(404);
    for (const q of ['?x=1', '?status=rejected', '?cursor=zz', '?status=pending&status=denied']) {
      expect((await s.list(q)).status, q).toBe(400);
    }
  });
});
