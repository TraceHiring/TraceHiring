// Bulk invite uploads (specs/m2-scheduling-invites.md §3.2 invite_uploads / invite_upload_errors, §6.2, M2-3, M2-5,
// M2-7, R2-12, R3-4, R5-20, R5-37, E18; ABH-13). Staff only. The CSV never reaches the api: the browser posts batches
// of ≤ 200 parsed rows; no file, file name or cell value is stored or answered (Q30).
//   POST /v1/orgs/:orgId/drives/:driveId/uploads                       InviteUploadCreateRequest → InviteUploadView
//   POST /v1/orgs/:orgId/drives/:driveId/uploads/:uploadId/rows        InviteBatchRequest → InviteBatchResponse
//   POST /v1/orgs/:orgId/drives/:driveId/uploads/:uploadId/complete|cancel                   → InviteUploadView
// A batch is validated and encrypted here (rows.ts) with the org's keys (trace_api, drives/backend.ts) and written by
// public.ingest_invite_batch as the caller (INVOKER: RLS, the label, booking and phone-rule triggers apply). A held
// `phone_shared` row is re-sent with the body flag `confirmPhoneDuplicate: true` ("Mark as different people"), never a
// `…/confirm` route (R2-12, R5-37). A key failure is 503 `crypto_unavailable` and nothing is stored (E18).
import {
  InviteBatchResponse,
  InviteRowResult,
  InviteUploadCreateRequest,
  InviteUploadView,
} from '@trace/shared/contracts/m2';
import { Hono } from 'hono';
import { z } from 'zod';
import { CryptoUnavailable } from '../candidates/org-keys.js';
import type { DriveBackend } from '../drives/backend.js';
import { loadDrive, requireStaff } from '../drives/common.js';
import { parseRows } from '../tests/authoring.js';
import { answer, parseBody, readJson } from '../tests/http.js';
import {
  eq,
  handleOrg,
  orgFail,
  pathId,
  rpcOf,
  type Rest,
  type OrgDeps,
} from '../tests/org-context.js';
import { BadBatch, checkRows, toDbRows } from './rows.js';

export const UPLOADS_PATH = '/v1/orgs/:orgId/drives/:driveId/uploads';
export const UPLOAD_ROWS_PATH = '/v1/orgs/:orgId/drives/:driveId/uploads/:uploadId/rows';
export const UPLOAD_COMPLETE_PATH = '/v1/orgs/:orgId/drives/:driveId/uploads/:uploadId/complete';
export const UPLOAD_CANCEL_PATH = '/v1/orgs/:orgId/drives/:driveId/uploads/:uploadId/cancel';

/** A full batch (200 rows of 200-character names in three-byte script) fits; anything larger is 400. */
export const UPLOAD_BODY_BYTES = 512 * 1024;

const UploadRow = z.object({
  id: z.uuid(),
  drive_id: z.uuid(),
  status: z.enum(['open', 'completed', 'cancelled']),
  file_sha256: z.string(),
  rows_total: z.int(),
  rows_invited: z.int(),
  rows_refused: z.int(),
  rows_held: z.int(),
  created_at: z.string(),
  completed_at: z.string().nullable(),
});
type UploadRow = z.infer<typeof UploadRow>;
const UPLOAD_COLUMNS =
  'id,drive_id,status,file_sha256,rows_total,rows_invited,rows_refused,rows_held,created_at,completed_at';

/** The rows body before each row is checked on its own (a bad row is a reason, not a 400). */
const BatchEnvelope = z.strictObject({
  uploadId: z.uuid(),
  rows: z.array(z.unknown()).min(1).max(200),
  confirmPhoneDuplicate: z.boolean().optional(),
});

export interface UploadsRouteDeps {
  org: OrgDeps;
  /** The trace_api half (contact keys); null when the database binding is missing (503 before any write). */
  backend(env: Env): DriveBackend | null;
}

const reuploaded = async (rest: Rest, orgId: string, row: UploadRow): Promise<boolean> => {
  const others = await rest.select('invite_uploads', {
    select: 'id',
    org_id: eq(orgId),
    drive_id: eq(row.drive_id),
    file_sha256: eq(row.file_sha256),
    id: `neq.${row.id}`,
    limit: '1',
  });
  return others.length > 0;
};

const viewOf = async (rest: Rest, orgId: string, row: UploadRow): Promise<InviteUploadView> => ({
  uploadId: row.id,
  driveId: row.drive_id,
  status: row.status,
  rowsInFile: row.rows_total,
  rowsInvited: row.rows_invited,
  rowsRefused: row.rows_refused,
  rowsHeld: row.rows_held,
  reuploadWarning: await reuploaded(rest, orgId, row),
  createdAt: row.created_at,
  completedAt: row.completed_at,
});

const loadUpload = async (
  rest: Rest,
  orgId: string,
  driveId: string,
  uploadId: string,
): Promise<UploadRow> => {
  const [row] = parseRows(
    UploadRow,
    await rest.select('invite_uploads', {
      select: UPLOAD_COLUMNS,
      org_id: eq(orgId),
      drive_id: eq(driveId),
      id: eq(uploadId),
    }),
  );
  return row ?? orgFail('not_found');
};

/** One ingest result as the contract has it (a previously stored refusal comes back without `held`). */
const IngestResult = z.union([
  z.object({ rowNo: z.int(), invitationId: z.uuid() }),
  z.object({ rowNo: z.int(), reason: z.string(), held: z.boolean().optional() }),
]);

/** The sub-router the lead mounts with `app.route('/', createUploadsRoutes({ org, backend: driveBackendFromEnv }))`. */
export const createUploadsRoutes = (deps: UploadsRouteDeps): Hono<{ Bindings: Env }> => {
  const app = new Hono<{ Bindings: Env }>();

  app.post(UPLOADS_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const driveId = pathId(c.req.param('driveId'));
      const ctx = await deps.org.context(c.req.raw, c.env);
      const req = parseBody(InviteUploadCreateRequest, await readJson(c.req.raw));
      await requireStaff(ctx, orgId);
      await loadDrive(ctx.rest, orgId, driveId);
      const [row] = parseRows(
        UploadRow,
        await ctx.rest.insert(
          'invite_uploads',
          {
            org_id: orgId,
            drive_id: driveId,
            source_kind: 'csv',
            file_sha256: req.fileSha256,
            rows_total: req.rowsInFile,
          },
          { select: UPLOAD_COLUMNS },
        ),
      );
      if (row === undefined) return orgFail('not_found');
      return answer(InviteUploadView, await viewOf(ctx.rest, orgId, row), 201);
    }),
  );

  app.post(UPLOAD_ROWS_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const driveId = pathId(c.req.param('driveId'));
      const uploadId = pathId(c.req.param('uploadId'));
      const ctx = await deps.org.context(c.req.raw, c.env);
      const body = parseBody(BatchEnvelope, await readJson(c.req.raw, UPLOAD_BODY_BYTES));
      if (body.uploadId.toLowerCase() !== uploadId) return orgFail('bad_request');
      let checks;
      try {
        checks = checkRows(body.rows);
      } catch (err) {
        if (err instanceof BadBatch) return orgFail('bad_request');
        throw err;
      }
      await requireStaff(ctx, orgId);
      await loadDrive(ctx.rest, orgId, driveId);
      const upload = await loadUpload(ctx.rest, orgId, driveId, uploadId);
      if (upload.status !== 'open') return orgFail('conflict');

      // Encrypt only when a row is accepted; a refusal-only batch needs no key.
      let keys = null;
      if (checks.some((ch) => 'row' in ch)) {
        const backend = deps.backend(c.env) ?? orgFail('unavailable');
        try {
          keys = await backend.contactKeys(orgId);
        } catch (err) {
          if (err instanceof CryptoUnavailable) return orgFail('crypto_unavailable');
          throw err;
        } finally {
          await backend.close();
        }
      }
      let dbRows;
      try {
        dbRows = await toDbRows(orgId, checks, keys, body.confirmPhoneDuplicate === true);
      } catch {
        // An encryption failure (a key or context problem) stores nothing and never falls back (E18).
        return orgFail('crypto_unavailable');
      }
      const stored = new Map<number, z.infer<typeof InviteRowResult>>();
      if (dbRows.length > 0) {
        const raw = await rpcOf(ctx.rest)('ingest_invite_batch', {
          p_upload: uploadId,
          p_rows: dbRows,
        });
        const parsed = z.array(IngestResult).safeParse(raw);
        if (!parsed.success) return orgFail('unavailable');
        for (const r of parsed.data) {
          const result = InviteRowResult.safeParse(
            'invitationId' in r
              ? { rowNo: r.rowNo, invitationId: r.invitationId }
              : { rowNo: r.rowNo, reason: r.reason, held: r.held ?? r.reason === 'phone_shared' },
          );
          if (!result.success) return orgFail('unavailable');
          stored.set(r.rowNo, result.data);
        }
      }
      const results = checks.map((ch) => {
        if (!('row' in ch) && ch.local === true) {
          return { rowNo: ch.rowNo, reason: ch.reason, held: false };
        }
        return stored.get(ch.rowNo) ?? orgFail('unavailable');
      });
      return answer(InviteBatchResponse, { results });
    }),
  );

  for (const [path, to] of [
    [UPLOAD_COMPLETE_PATH, 'completed'],
    [UPLOAD_CANCEL_PATH, 'cancelled'],
  ] as const) {
    app.post(path, (c) =>
      handleOrg(async () => {
        const orgId = pathId(c.req.param('orgId'));
        const driveId = pathId(c.req.param('driveId'));
        const uploadId = pathId(c.req.param('uploadId'));
        const ctx = await deps.org.context(c.req.raw, c.env);
        await requireStaff(ctx, orgId);
        const current = await loadUpload(ctx.rest, orgId, driveId, uploadId);
        if (current.status !== 'open') return orgFail('conflict');
        const [row] = parseRows(
          UploadRow,
          await ctx.rest.update(
            'invite_uploads',
            {
              org_id: eq(orgId),
              drive_id: eq(driveId),
              id: eq(uploadId),
              status: 'eq.open',
              select: UPLOAD_COLUMNS,
            },
            { status: to },
          ),
        );
        if (row === undefined) return orgFail('conflict');
        return answer(InviteUploadView, await viewOf(ctx.rest, orgId, row));
      }),
    );
  }

  return app;
};
