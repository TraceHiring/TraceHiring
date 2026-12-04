// Drives (specs/m2-scheduling-invites.md §4 Drive, §5, §6.1, M2-8, M2-13, M2-17, M2-18, M2-21; contracts-m2.ts route
// table; ABH-14, ABH-15). Staff only (owner, admin, recruiter; §2), every read and write as the caller through
// PostgREST so RLS, the DEFINER drives guard (published version of the test, forward-only moves, the 10x pool ratio for
// scheduled mode through private.assert_drive_pool_ratio, a slot before scheduling) and the audit trigger apply:
//   GET  /v1/orgs/:orgId/drives                         PageQuery          → DriveListResponse (newest first)
//   POST /v1/orgs/:orgId/drives                         CreateDriveRequest → DriveDetail (201, draft)
//   GET  /v1/orgs/:orgId/drives/:driveId                                   → DriveDetail
//   POST /v1/orgs/:orgId/drives/:driveId/publish|close|cancel              → DriveDetail
// Publishing runs the pool check for scheduled mode (M2-17); an open-window drive answers `minPoolRatio` as a warning.
// Cancelling plans and cancels messages in the database (lead decision e) and changes no invitation: revoking them is a
// separate explicit staff action (R5-13, R5-59; drives/invitations.ts). Nothing here can reject a candidate (rule 2).
import {
  CreateDriveRequest,
  DriveDetail,
  DriveListResponse,
  PageQuery,
} from '@trace/shared/contracts/m2';
import { Hono } from 'hono';
import { decodeCursor, encodeCursor } from '../reports/results.js';
import { findTest, parseRows } from '../tests/authoring.js';
import { answer, parseBody, readJson, readQuery } from '../tests/http.js';
import { eq, handleOrg, orgFail, pathId, type OrgDeps } from '../tests/org-context.js';
import {
  DRIVE_COLUMNS,
  DriveRow,
  keysetAfter,
  loadDrive,
  minPoolRatioOf,
  offsetsToIntervals,
  requireStaff,
  TimeIdCursor,
  toDriveDetail,
} from './common.js';

export const DRIVES_PATH = '/v1/orgs/:orgId/drives';
export const DRIVE_PATH = '/v1/orgs/:orgId/drives/:driveId';
export const DRIVE_PUBLISH_PATH = '/v1/orgs/:orgId/drives/:driveId/publish';
export const DRIVE_CLOSE_PATH = '/v1/orgs/:orgId/drives/:driveId/close';
export const DRIVE_CANCEL_PATH = '/v1/orgs/:orgId/drives/:driveId/cancel';

/** Drives per list page (≤ 200, R5-31). */
export const DRIVE_PAGE = 50;

const DriveCursor = TimeIdCursor('createdAt');

/** §4: draft → scheduled, scheduled → closed, draft|scheduled → cancelled. */
const TRANSITIONS = {
  publish: { from: ['draft'], to: 'scheduled' },
  close: { from: ['scheduled'], to: 'closed' },
  cancel: { from: ['draft', 'scheduled'], to: 'cancelled' },
} as const;

export interface DrivesRouteDeps {
  org: OrgDeps;
}

const detailOf = async (
  rest: Parameters<typeof minPoolRatioOf>[0],
  orgId: string,
  row: DriveRow,
): Promise<DriveDetail> =>
  toDriveDetail(row, await minPoolRatioOf(rest, orgId, row.default_test_version_id));

/** The sub-router the lead mounts with `app.route('/', createDrivesRoutes({ org }))`. */
export const createDrivesRoutes = (deps: DrivesRouteDeps): Hono<{ Bindings: Env }> => {
  const app = new Hono<{ Bindings: Env }>();

  app.get(DRIVES_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const ctx = await deps.org.context(c.req.raw, c.env);
      await requireStaff(ctx, orgId);
      const { cursor } = readQuery(c.req.url, PageQuery);
      const after = cursor === undefined ? null : decodeCursor(DriveCursor, cursor);
      const rows = parseRows(
        DriveRow,
        await ctx.rest.select('drives', {
          select: DRIVE_COLUMNS,
          org_id: eq(orgId),
          order: 'created_at.desc,id.asc',
          limit: String(DRIVE_PAGE + 1),
          ...(after === null
            ? {}
            : { or: keysetAfter('created_at', 'desc', String(after.createdAt), String(after.id)) }),
        }),
      );
      const page = rows.slice(0, DRIVE_PAGE);
      const last = page.at(-1);
      return answer(DriveListResponse, {
        drives: page.map((r) => ({
          id: r.id,
          name: r.name,
          testId: r.test_id,
          mode: r.mode,
          status: r.status,
          opensAt: r.opens_at,
          deadlineAt: r.deadline_at,
          createdAt: r.created_at,
        })),
        nextCursor:
          rows.length > DRIVE_PAGE && last !== undefined
            ? encodeCursor({ createdAt: last.created_at, id: last.id })
            : null,
      });
    }),
  );

  app.post(DRIVES_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const ctx = await deps.org.context(c.req.raw, c.env);
      const req = parseBody(CreateDriveRequest, await readJson(c.req.raw));
      await requireStaff(ctx, orgId);
      if ((await findTest(ctx.rest, orgId, req.testId)) === null) return orgFail('not_found');
      // A drive starts as a draft (§4); scheduling is the publish action, which runs the pool check (M2-17).
      const [row] = parseRows(
        DriveRow,
        await ctx.rest.insert(
          'drives',
          {
            org_id: orgId,
            test_id: req.testId,
            default_test_version_id: req.defaultTestVersionId,
            name: req.name,
            mode: req.mode,
            status: 'draft',
            opens_at: req.opensAt,
            deadline_at: req.deadlineAt,
            reminder_offsets: offsetsToIntervals(req.reminderOffsetsMinutes),
            self_reschedule_allowed: req.selfRescheduleAllowed,
            lab_mode: req.labMode,
            ...(req.expectedCandidates === undefined
              ? {}
              : { expected_candidates: req.expectedCandidates }),
          },
          { select: DRIVE_COLUMNS },
        ),
      );
      if (row === undefined) return orgFail('not_found');
      return answer(DriveDetail, await detailOf(ctx.rest, orgId, row), 201);
    }),
  );

  app.get(DRIVE_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const driveId = pathId(c.req.param('driveId'));
      const ctx = await deps.org.context(c.req.raw, c.env);
      await requireStaff(ctx, orgId);
      return answer(
        DriveDetail,
        await detailOf(ctx.rest, orgId, await loadDrive(ctx.rest, orgId, driveId)),
      );
    }),
  );

  for (const [path, action] of [
    [DRIVE_PUBLISH_PATH, 'publish'],
    [DRIVE_CLOSE_PATH, 'close'],
    [DRIVE_CANCEL_PATH, 'cancel'],
  ] as const) {
    app.post(path, (c) =>
      handleOrg(async () => {
        const orgId = pathId(c.req.param('orgId'));
        const driveId = pathId(c.req.param('driveId'));
        const ctx = await deps.org.context(c.req.raw, c.env);
        await requireStaff(ctx, orgId);
        const current = await loadDrive(ctx.rest, orgId, driveId);
        const t = TRANSITIONS[action];
        if (!(t.from as readonly string[]).includes(current.status)) return orgFail('conflict');
        const [row] = parseRows(
          DriveRow,
          await ctx.rest.update(
            'drives',
            {
              org_id: eq(orgId),
              id: eq(driveId),
              status: `in.(${t.from.join(',')})`,
              select: DRIVE_COLUMNS,
            },
            { status: t.to },
          ),
        );
        // Nothing moved: the drive changed since the read (another action won the race).
        if (row === undefined) return orgFail('conflict');
        return answer(DriveDetail, await detailOf(ctx.rest, orgId, row));
      }),
    );
  }

  return app;
};
