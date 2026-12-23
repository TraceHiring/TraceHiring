// A drive's invitations (specs/m2-scheduling-invites.md §5 InvitationRow, §6.1, §6.6 "Move to slot", M2-11, M2-14,
// R2-4, R2-11, R3-1, R4-4, R4-5, R5-7, R5-13, R5-44, R5-52 d, R5-59, R5-64 f; AT-M2-02, AT-M2-29). Staff only.
//   GET  /v1/orgs/:orgId/drives/:driveId/invitations                         PageQuery → DriveInvitationPage
//   POST /v1/orgs/:orgId/drives/:driveId/invitations/:invitationId/move      RescheduleRequest → InvitationRow
//   POST /v1/orgs/:orgId/drives/:driveId/invitations/:invitationId/resend    → InvitationRow ("Resend invite")
//   POST /v1/orgs/:orgId/drives/:driveId/invitations/:invitationId/revoke    → InvitationRow
//   POST /v1/orgs/:orgId/drives/:driveId/revoke-not-started                  → RevokeNotStartedResponse
// The list comes from private.drive_invitations as trace_api (it checks the viewer from the verified token itself and
// returns nothing to a fenced recruiter, a reviewer or anyone else, R5-7) and pages by (created_at, id) (R5-44). Names
// are decrypted in memory for owner, admin and recruiter only; hints are stored display hints; the delivery status per
// purpose is the latest message status (M2-14). Every write is the caller's own explicit action through PostgREST or an
// INVOKER function, so RLS, the guard and the audit trigger apply. A revoke (one, or "Revoke all invitations not yet
// started" on a cancelled drive) is never automatic and never an integrity decision (rule 2, R5-13); rows the guard
// refuses (a live session grant, R4-4) are skipped and counted (R5-64 f).
import {
  DriveInvitationPage,
  InvitationRow,
  PageQuery,
  RescheduleRequest,
  RevokeNotStartedResponse,
  type MessageStatus,
} from '@trace/shared/contracts/m2';
import { Hono } from 'hono';
import { z } from 'zod';
import { CryptoUnavailable } from '../candidates/org-keys.js';
import { orgReader, withdrawalTimes } from '../reports/read.js';
import { decodeCursor, encodeCursor } from '../reports/results.js';
import { parseRows } from '../tests/authoring.js';
import { answer, parseBody, readJson, readQuery } from '../tests/http.js';
import {
  eq,
  handleOrg,
  orgFail,
  pathId,
  RestError,
  rpcOf,
  type OrgCaller,
  type OrgDeps,
  type Rest,
} from '../tests/org-context.js';
import { pgTimeInRange } from '../tests/pg-time.js';
import type { DriveBackend, DriveInvitationDbRow } from './backend.js';
import { loadDrive, requireStaff } from './common.js';

export const DRIVE_INVITATIONS_PATH = '/v1/orgs/:orgId/drives/:driveId/invitations';
export const INVITATION_MOVE_PATH =
  '/v1/orgs/:orgId/drives/:driveId/invitations/:invitationId/move';
export const INVITATION_RESEND_PATH =
  '/v1/orgs/:orgId/drives/:driveId/invitations/:invitationId/resend';
export const INVITATION_REVOKE_PATH =
  '/v1/orgs/:orgId/drives/:driveId/invitations/:invitationId/revoke';
export const REVOKE_NOT_STARTED_PATH = '/v1/orgs/:orgId/drives/:driveId/revoke-not-started';

/** Invitations per page (≤ 200, R5-31). */
export const INVITATION_PAGE = 100;
/** Ids per revoke statement of "Revoke all invitations not yet started". */
export const REVOKE_CHUNK = 50;
const LIST_CHUNK = 500;
const NOT_STARTED = 'in.(created,sent,otp_verified)';
const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

/**
 * The keyset of the next page, exactly as DRIVE_INVITATIONS_SQL prints `created_at` (UTC, six fractional digits, `Z`)
 * and only what Postgres takes back (no year 0000): any other cursor is 400 before anything is read (CF-SEC-1).
 */
const InvitationCursor = z.strictObject({
  createdAt: z.iso.datetime({ precision: 6 }).refine(pgTimeInRange),
  id: z.uuid(),
});

const MESSAGE_STATUS: readonly string[] = [
  'planned',
  'queued',
  'sent',
  'delivered',
  'bounced',
  'complained',
  'failed',
  'cancelled',
];
const statusOf = (v: string | null): MessageStatus | null =>
  v !== null && MESSAGE_STATUS.includes(v) ? (v as MessageStatus) : null;

const InvitationRef = z.object({
  id: z.uuid(),
  status: z.string(),
  created_at: z.string(),
  drive_id: z.uuid(),
  invite_resend_no: z.number().int().nonnegative(),
});
type InvitationRef = z.infer<typeof InvitationRef>;

export interface DriveInvitationsRouteDeps {
  org: OrgDeps;
  /** The trace_api half; null when the database binding is missing (503). */
  backend(env: Env): DriveBackend | null;
}

/** When each candidate withdrew, whatever the status says (M3b W2-5). */
type Withdrawals = ReadonlyMap<string, string>;
/**
 * Read through `rest`, as the caller. An action reads it before its write: a failed read then answers 503 with nothing
 * done, and nobody sends an invite twice because of it (D5-SEC-4).
 */
const withdrawalsOf = (rest: Rest, orgId: string, ids: readonly string[]): Promise<Withdrawals> =>
  withdrawalTimes(orgReader(rest, orgId), ids);

const viewerOf = (caller: OrgCaller) => ({
  userId: caller.userId,
  aal: caller.aal,
  amr: caller.amr,
});

/** Rows of drive_invitations as InvitationRow; names decrypted for the staff this function already admitted. */
const toRows = async (
  backend: DriveBackend,
  orgId: string,
  rows: readonly DriveInvitationDbRow[],
  withdrawn: Withdrawals,
): Promise<InvitationRow[]> => {
  const named = rows.flatMap((r) =>
    r.fullNameCt === null || r.nameKeyVersion === null
      ? []
      : [{ id: r.invitationId, fullNameCt: r.fullNameCt, keyVersion: r.nameKeyVersion }],
  );
  let names: string[];
  try {
    names = await backend.revealNames(orgId, named);
  } catch (err) {
    if (err instanceof CryptoUnavailable) return orgFail('crypto_unavailable');
    throw err;
  }
  const nameOf = new Map(named.map((n, i) => [n.id, names[i]]));
  return rows.map((r) => {
    const name = nameOf.get(r.invitationId);
    return {
      invitationId: r.invitationId,
      label: r.label,
      ...(name === undefined ? {} : { nameDisplay: name }),
      ...(r.emailHint === null ? {} : { emailHint: r.emailHint }),
      ...(r.phoneHint === null ? {} : { phoneHint: r.phoneHint }),
      ...(r.slotStartsAt === null ? {} : { slotStartsAt: r.slotStartsAt }),
      status: r.status as InvitationRow['status'],
      delivery: {
        invite: statusOf(r.inviteStatus),
        reminder: statusOf(r.reminderStatus),
        reschedule: statusOf(r.rescheduleStatus),
      },
      deliveryUncertain: r.deliveryUncertain,
      withdrawnAt: withdrawn.get(r.invitationId) ?? null,
    };
  });
};

const loadInvitation = async (
  rest: Rest,
  orgId: string,
  driveId: string,
  invitationId: string,
): Promise<InvitationRef> => {
  const [row] = parseRows(
    InvitationRef,
    await rest.select('invitations', {
      select: 'id,status,created_at,drive_id,invite_resend_no',
      org_id: eq(orgId),
      drive_id: eq(driveId),
      id: eq(invitationId),
    }),
  );
  return row ?? orgFail('not_found');
};

/**
 * One invitation as InvitationRow, read through drive_invitations from its own (created_at, id) position: rows of one
 * ingest batch share a created_at, and a batch holds at most 200 rows, so one 200-row page always reaches it.
 */
const oneRow = async (
  backend: DriveBackend,
  orgId: string,
  caller: OrgCaller,
  ref: InvitationRef,
  withdrawn: Withdrawals,
): Promise<InvitationRow> => {
  const rows = await backend.invitations(
    orgId,
    viewerOf(caller),
    ref.drive_id,
    { createdAt: ref.created_at, id: ZERO_UUID },
    200,
  );
  const hit = rows.find((r) => r.invitationId === ref.id);
  if (hit === undefined) return orgFail('unavailable');
  const [row] = await toRows(backend, orgId, [hit], withdrawn);
  return row ?? orgFail('unavailable');
};

/** Runs `fn` with this request's backend, closed afterwards. */
const withBackend = async <T>(
  deps: DriveInvitationsRouteDeps,
  env: Env,
  fn: (b: DriveBackend) => Promise<T>,
): Promise<T> => {
  const backend = deps.backend(env) ?? orgFail('unavailable');
  try {
    return await fn(backend);
  } finally {
    await backend.close();
  }
};

const isLiveGrant = (err: unknown) => err instanceof RestError && err.guard === 'live_grant';
const isDeadlock = (err: unknown) => err instanceof RestError && err.sqlstate === '40P01';

/**
 * The sub-router the lead mounts with
 * `app.route('/', createDriveInvitationsRoutes({ org, backend: driveBackendFromEnv }))`.
 */
export const createDriveInvitationsRoutes = (
  deps: DriveInvitationsRouteDeps,
): Hono<{ Bindings: Env }> => {
  const app = new Hono<{ Bindings: Env }>();

  app.get(DRIVE_INVITATIONS_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const driveId = pathId(c.req.param('driveId'));
      const ctx = await deps.org.context(c.req.raw, c.env);
      await requireStaff(ctx, orgId);
      const { cursor } = readQuery(c.req.url, PageQuery);
      const after = cursor === undefined ? null : decodeCursor(InvitationCursor, cursor);
      await loadDrive(ctx.rest, orgId, driveId);
      return withBackend(deps, c.env, async (backend) => {
        const rows = await backend.invitations(
          orgId,
          viewerOf(ctx.caller),
          driveId,
          after,
          INVITATION_PAGE + 1,
        );
        const page = rows.slice(0, INVITATION_PAGE);
        const last = page.at(-1);
        const withdrawn = await withdrawalsOf(
          ctx.rest,
          orgId,
          page.map((r) => r.invitationId),
        );
        return answer(DriveInvitationPage, {
          invitations: await toRows(backend, orgId, page, withdrawn),
          nextCursor:
            rows.length > INVITATION_PAGE && last !== undefined
              ? encodeCursor({ createdAt: last.createdAt, id: last.invitationId })
              : null,
        });
      });
    }),
  );

  app.post(INVITATION_MOVE_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const driveId = pathId(c.req.param('driveId'));
      const invitationId = pathId(c.req.param('invitationId'));
      const ctx = await deps.org.context(c.req.raw, c.env);
      const { toSlotId } = parseBody(RescheduleRequest, await readJson(c.req.raw));
      await requireStaff(ctx, orgId);
      const drive = await loadDrive(ctx.rest, orgId, driveId);
      // M2-REV-1: a move plans a reschedule message with a link; only a scheduled drive sends (the guard agrees).
      if (drive.mode !== 'scheduled' || drive.status !== 'scheduled') return orgFail('conflict');
      const ref = await loadInvitation(ctx.rest, orgId, driveId, invitationId);
      if (ref.status !== 'created' && ref.status !== 'sent') return orgFail('conflict');
      const slot = await ctx.rest.select('slots', {
        select: 'id',
        org_id: eq(orgId),
        drive_id: eq(driveId),
        id: eq(toSlotId.toLowerCase()),
      });
      if (slot.length !== 1) return orgFail('not_found');
      const withdrawn = await withdrawalsOf(ctx.rest, orgId, [ref.id]);
      // public.reschedule_invitation (INVOKER): the guard, the booking trigger (an open future slot with a seat,
      // R5-52 d), the reschedule event and the message planner apply; unlimited for staff, audited (M2-11). The
      // statement-level slots trigger takes invitation locks in id order; a deadlock the database still breaks is
      // retried once (R5-65 e, DB-B2-2), as the candidate's portalReschedule does.
      const move = () =>
        rpcOf(ctx.rest)('reschedule_invitation', {
          p_invitation: invitationId,
          p_to_slot: toSlotId.toLowerCase(),
        });
      try {
        await move();
      } catch (err) {
        if (!isDeadlock(err)) throw err;
        await move();
      }
      return withBackend(deps, c.env, async (backend) =>
        answer(InvitationRow, await oneRow(backend, orgId, ctx.caller, ref, withdrawn)),
      );
    }),
  );

  app.post(INVITATION_RESEND_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const driveId = pathId(c.req.param('driveId'));
      const invitationId = pathId(c.req.param('invitationId'));
      const ctx = await deps.org.context(c.req.raw, c.env);
      await requireStaff(ctx, orgId);
      const drive = await loadDrive(ctx.rest, orgId, driveId);
      // M2-REV-1: a resend plans an invite with a new link; only a scheduled drive sends (the guard agrees).
      if (drive.status !== 'scheduled') return orgFail('conflict');
      const ref = await loadInvitation(ctx.rest, orgId, driveId, invitationId);
      if (ref.status !== 'created' && ref.status !== 'sent') return orgFail('conflict');
      const withdrawn = await withdrawalsOf(ctx.rest, orgId, [ref.id]);
      // "Resend invite" (R2-4, R3-1; fix B2-SR-1, DB-B2-1): one more invite message with a new link. A compare-and-set
      // PATCH of invite_resend_no as the caller: authenticated holds UPDATE (invite_resend_no), the guard allows exactly
      // +1 from created|sent, and invitations_schedule_messages plans the invite when the counter changes. RLS, the
      // guard and the audit trigger apply. Zero rows (a concurrent resend or a state change since the read) is 409.
      const bumped = await ctx.rest.update(
        'invitations',
        {
          org_id: eq(orgId),
          drive_id: eq(driveId),
          id: eq(invitationId),
          status: 'in.(created,sent)',
          invite_resend_no: eq(ref.invite_resend_no),
          select: 'id',
        },
        { invite_resend_no: ref.invite_resend_no + 1 },
      );
      if (bumped.length !== 1) return orgFail('conflict');
      return withBackend(deps, c.env, async (backend) =>
        answer(InvitationRow, await oneRow(backend, orgId, ctx.caller, ref, withdrawn)),
      );
    }),
  );

  app.post(INVITATION_REVOKE_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const driveId = pathId(c.req.param('driveId'));
      const invitationId = pathId(c.req.param('invitationId'));
      const ctx = await deps.org.context(c.req.raw, c.env);
      await requireStaff(ctx, orgId);
      await loadDrive(ctx.rest, orgId, driveId);
      const ref = await loadInvitation(ctx.rest, orgId, driveId, invitationId);
      if (!['created', 'sent', 'otp_verified'].includes(ref.status)) return orgFail('conflict');
      const withdrawn = await withdrawalsOf(ctx.rest, orgId, [ref.id]);
      const moved = await ctx.rest.update(
        'invitations',
        {
          org_id: eq(orgId),
          drive_id: eq(driveId),
          id: eq(invitationId),
          status: NOT_STARTED,
          select: 'id',
        },
        { status: 'revoked' },
      );
      if (moved.length !== 1) return orgFail('conflict');
      return withBackend(deps, c.env, async (backend) =>
        answer(InvitationRow, await oneRow(backend, orgId, ctx.caller, ref, withdrawn)),
      );
    }),
  );

  app.post(REVOKE_NOT_STARTED_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const driveId = pathId(c.req.param('driveId'));
      const ctx = await deps.org.context(c.req.raw, c.env);
      await requireStaff(ctx, orgId);
      const drive = await loadDrive(ctx.rest, orgId, driveId);
      // R5-59: offered only on a cancelled drive, as one explicit staff action.
      if (drive.status !== 'cancelled') return orgFail('conflict');
      const ids: string[] = [];
      for (let after = ZERO_UUID; ;) {
        const page = parseRows(
          z.object({ id: z.uuid() }),
          await ctx.rest.select('invitations', {
            select: 'id',
            org_id: eq(orgId),
            drive_id: eq(driveId),
            status: NOT_STARTED,
            id: `gt.${after}`,
            order: 'id.asc',
            limit: String(LIST_CHUNK),
          }),
        );
        ids.push(...page.map((r) => r.id));
        const last = page.at(-1);
        if (page.length < LIST_CHUNK || last === undefined) break;
        after = last.id;
      }
      const revoke = (chunk: readonly string[]) =>
        ctx.rest.update(
          'invitations',
          {
            org_id: eq(orgId),
            drive_id: eq(driveId),
            id: `in.(${chunk.join(',')})`,
            status: NOT_STARTED,
            select: 'id',
          },
          { status: 'revoked' },
        );
      let revoked = 0;
      for (let i = 0; i < ids.length; i += REVOKE_CHUNK) {
        const chunk = ids.slice(i, i + REVOKE_CHUNK);
        try {
          revoked += (await revoke(chunk)).length;
        } catch (err) {
          // One row with a live session grant refuses the whole statement: retry the chunk row by row (R5-64 f).
          if (!isLiveGrant(err)) throw err;
          for (const id of chunk) {
            try {
              revoked += (await revoke([id])).length;
            } catch (rowErr) {
              if (!isLiveGrant(rowErr)) throw rowErr;
            }
          }
        }
      }
      return answer(RevokeNotStartedResponse, { revoked, skipped: ids.length - revoked });
    }),
  );

  return app;
};
