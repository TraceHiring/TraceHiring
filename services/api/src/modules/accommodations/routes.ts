// The recruiter's side of extra time (specs/m3b-candidate-experience.md §3.5, B-11, F-M3b-2, AT-M3b-08). Staff only
// (owner, admin, recruiter), as the caller through PostgREST: RLS shows and changes the requests of the caller's own
// workspaces, and the guard decides everything else (granted = asked or the automatic amount, who, when, the message).
//   GET /v1/orgs/:orgId/workspaces/:workspaceId/extra-time-requests?status=&cursor=   → ExtraTimeRequestListRes, oldest first
//   PUT /v1/orgs/:orgId/extra-time-requests/:requestId/grant  { approve }             → ExtraTimeGrantRes
// A row has a percentage and times: no candidate name, contact or reason, and nothing about an accommodation (rule 5,
// W0-19). Neither route touches a result or an invitation (rule 2).
import {
  ExtraTimeGrantReq,
  ExtraTimeGrantRes,
  ExtraTimePct,
  ExtraTimeRequestListRes,
  ExtraTimeStatus,
  type ExtraTimeRequestRow,
} from '@trace/shared/contracts/m3b';
import { Hono } from 'hono';
import { z } from 'zod';
import { keysetAfter, requireStaff, TimeIdCursor } from '../drives/common.js';
import { decodeCursor, encodeCursor } from '../reports/results.js';
import { parseRows } from '../tests/authoring.js';
import { answer, parseBody, readJson, readQuery } from '../tests/http.js';
import { eq, handleOrg, orgFail, pathId, type OrgDeps } from '../tests/org-context.js';

export const EXTRA_TIME_REQUESTS_PATH =
  '/v1/orgs/:orgId/workspaces/:workspaceId/extra-time-requests';
export const EXTRA_TIME_GRANT_PATH = '/v1/orgs/:orgId/extra-time-requests/:requestId/grant';

/** Requests per page (ExtraTimeRequestListRes). */
export const EXTRA_TIME_PAGE = 100;

const Row = z.object({
  id: z.uuid(),
  invitation_id: z.uuid(),
  requested_pct: ExtraTimePct,
  policy_max_pct: z.int(),
  status: ExtraTimeStatus,
  requested_at: z.string(),
  decision_due_at: z.string().nullable(),
  decided_at: z.string().nullable(),
});
const COLUMNS =
  'id,invitation_id,requested_pct,policy_max_pct,status,requested_at,decision_due_at,decided_at';

const ListQuery = z.strictObject({
  status: ExtraTimeStatus.optional(),
  cursor: z.string().max(200).optional(),
});
const Cursor = TimeIdCursor('requestedAt');

const iso = (time: string): string => new Date(time).toISOString();
const view = (r: z.infer<typeof Row>): ExtraTimeRequestRow => ({
  id: r.id,
  invitationId: r.invitation_id,
  requestedPct: r.requested_pct,
  automaticPct: r.policy_max_pct,
  status: r.status,
  requestedAt: iso(r.requested_at),
  decisionDueAt: r.decision_due_at === null ? null : iso(r.decision_due_at),
  decidedAt: r.decided_at === null ? null : iso(r.decided_at),
});

export const createAccommodationsRoutes = (deps: { org: OrgDeps }): Hono<{ Bindings: Env }> => {
  const app = new Hono<{ Bindings: Env }>();

  app.get(EXTRA_TIME_REQUESTS_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const workspaceId = pathId(c.req.param('workspaceId'));
      const { rest, caller } = await deps.org.context(c.req.raw, c.env);
      await requireStaff({ rest, caller }, orgId);
      const { status, cursor } = readQuery(c.req.url, ListQuery);
      const after = cursor === undefined ? null : decodeCursor(Cursor, cursor);
      const workspace = { select: 'id', org_id: eq(orgId), id: eq(workspaceId) };
      if ((await rest.select('workspaces', workspace)).length === 0) return orgFail('not_found');
      const rows = parseRows(
        Row,
        await rest.select('extra_time_requests', {
          select: COLUMNS,
          org_id: eq(orgId),
          workspace_id: eq(workspaceId),
          ...(status === undefined ? {} : { status: eq(status) }),
          order: 'requested_at.asc,id.asc',
          limit: String(EXTRA_TIME_PAGE + 1),
          ...(after === null
            ? {}
            : {
                or: keysetAfter('requested_at', 'asc', String(after.requestedAt), String(after.id)),
              }),
        }),
      );
      const page = rows.slice(0, EXTRA_TIME_PAGE);
      const last = page.at(-1);
      return answer(ExtraTimeRequestListRes, {
        requests: page.map(view),
        nextCursor:
          rows.length > EXTRA_TIME_PAGE && last !== undefined
            ? encodeCursor({ requestedAt: last.requested_at, id: last.id })
            : null,
      });
    }),
  );

  app.put(EXTRA_TIME_GRANT_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const requestId = pathId(c.req.param('requestId'));
      const { rest, caller } = await deps.org.context(c.req.raw, c.env);
      const { approve } = parseBody(ExtraTimeGrantReq, await readJson(c.req.raw));
      await requireStaff({ rest, caller }, orgId);
      const own = { id: eq(requestId), org_id: eq(orgId) };
      const [row] = parseRows(
        Row,
        await rest.update(
          'extra_time_requests',
          { ...own, status: 'eq.pending', select: COLUMNS },
          { status: approve ? 'approved' : 'denied' },
        ),
      );
      if (row === undefined) {
        // Another member, the candidate's "start now" or the clock came first; or the caller cannot see the request.
        const seen = await rest.select('extra_time_requests', { ...own, select: 'id' });
        return orgFail(seen.length === 0 ? 'not_found' : 'conflict');
      }
      return answer(ExtraTimeGrantRes, view(row));
    }),
  );

  return app;
};
