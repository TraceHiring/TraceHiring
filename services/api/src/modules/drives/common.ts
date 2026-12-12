// Shared pieces of the drive, slot, upload and drive-invitation routes (specs/m2-scheduling-invites.md §2, §3.2, §5,
// §6.1; contracts-m2.ts route table). Staff only (owner, admin, recruiter; §2). Every read is made as the caller
// through PostgREST and filtered by the path org on top of RLS (a member of two orgs sees both through RLS); a drive
// the caller cannot see is 404. Rows are parsed strictly; a shape the contract does not expect is `unavailable`.
import { DriveDetail, pgTimeInRange } from '@trace/shared/contracts/m2';
import { z } from 'zod';
import { parseRows } from '../tests/authoring.js';
import { requireRole } from '../tests/membership.js';
import { eq, orgFail, type OrgContext, type Rest } from '../tests/org-context.js';

export const STAFF = ['org_owner', 'admin', 'recruiter'] as const;

export const DriveRow = z.object({
  id: z.uuid(),
  org_id: z.uuid(),
  test_id: z.uuid(),
  default_test_version_id: z.uuid(),
  name: z.string(),
  mode: z.enum(['open_window', 'scheduled']),
  status: z.enum(['draft', 'scheduled', 'closed', 'cancelled']),
  opens_at: z.string(),
  deadline_at: z.string(),
  reminder_offsets: z.array(z.string()),
  self_reschedule_allowed: z.boolean(),
  lab_mode: z.boolean(),
  expected_candidates: z.int().nullable(),
  created_at: z.string(),
});
export type DriveRow = z.infer<typeof DriveRow>;
export const DRIVE_COLUMNS =
  'id,org_id,test_id,default_test_version_id,name,mode,status,opens_at,deadline_at,reminder_offsets,self_reschedule_allowed,lab_mode,expected_candidates,created_at';

/**
 * Minutes of a Postgres interval as PostgREST prints it (IntervalStyle `postgres`: `01:00:00`, `24:00:00`,
 * `1 day`, `7 days`, `1 day 02:30:00`) or ISO 8601 (`PT1H`, `P1DT2H`). Anything else is null (the row fails closed).
 */
export const intervalMinutes = (text: string): number | null => {
  const pg = /^(?:(\d+) days?)?\s*(?:(\d+):(\d{2}):(\d{2}))?$/.exec(text.trim());
  if (pg !== null && (pg[1] !== undefined || pg[2] !== undefined)) {
    const days = Number(pg[1] ?? 0);
    const h = Number(pg[2] ?? 0);
    const m = Number(pg[3] ?? 0);
    const s = Number(pg[4] ?? 0);
    if (s !== 0) return null;
    return days * 1440 + h * 60 + m;
  }
  const iso = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(text.trim());
  if (iso !== null && text.trim() !== 'P' && text.trim() !== 'PT') {
    return Number(iso[1] ?? 0) * 1440 + Number(iso[2] ?? 0) * 60 + Number(iso[3] ?? 0);
  }
  return null;
};

/** The reminder offsets as the database takes them (an interval per offset, in minutes). */
export const offsetsToIntervals = (minutes: readonly number[]): string[] =>
  minutes.map((m) => `${m} minutes`);

/** A drive row as DriveDetail (offsets in minutes, largest first as the drive stores them). */
export const toDriveDetail = (row: DriveRow, minPoolRatio: number | null): DriveDetail => {
  const offsets = row.reminder_offsets.map(intervalMinutes);
  if (offsets.some((m) => m === null)) return orgFail('unavailable');
  const out = DriveDetail.safeParse({
    id: row.id,
    name: row.name,
    testId: row.test_id,
    defaultTestVersionId: row.default_test_version_id,
    mode: row.mode,
    status: row.status,
    opensAt: row.opens_at,
    deadlineAt: row.deadline_at,
    reminderOffsetsMinutes: offsets as number[],
    selfRescheduleAllowed: row.self_reschedule_allowed,
    labMode: row.lab_mode,
    expectedCandidates: row.expected_candidates,
    minPoolRatio,
    createdAt: row.created_at,
  });
  return out.success ? out.data : orgFail('unavailable');
};

const PoolRatioRow = z.object({ min_pool_ratio: z.union([z.number(), z.string()]).nullable() });

/** test_versions.min_pool_ratio of the drive's default version (the open-window warning, M2-17); never a score. */
export const minPoolRatioOf = async (
  rest: Rest,
  orgId: string,
  versionId: string,
): Promise<number | null> => {
  const [row] = parseRows(
    PoolRatioRow,
    await rest.select('test_versions', {
      select: 'min_pool_ratio',
      org_id: eq(orgId),
      id: eq(versionId),
    }),
  );
  if (row === undefined || row.min_pool_ratio === null) return null;
  const n = Number(row.min_pool_ratio);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** The caller's staff membership in the path org (404 / 403 aal2_required otherwise). */
export const requireStaff = (ctx: OrgContext, orgId: string) =>
  requireRole(ctx.rest, ctx.caller, orgId, STAFF);

/** The drive as the caller sees it in the path org, or 404. */
export const loadDrive = async (rest: Rest, orgId: string, driveId: string): Promise<DriveRow> => {
  const [row] = parseRows(
    DriveRow,
    await rest.select('drives', { select: DRIVE_COLUMNS, org_id: eq(orgId), id: eq(driveId) }),
  );
  return row ?? orgFail('not_found');
};

/**
 * A PostgREST `or` keyset filter: rows strictly after (`value`, `id`) in (`col` dir, id asc). The time is quoted (it
 * holds `.` and `:`, reserved inside a logic tree); both values were validated by the cursor schema.
 */
export const keysetAfter = (col: string, dir: 'asc' | 'desc', value: string, id: string): string =>
  `(${col}.${dir === 'asc' ? 'gt' : 'lt'}."${value}",and(${col}.eq."${value}",id.gt.${id}))`;

/** A keyset cursor; its time is one Postgres stores (sec F3, M2-REV-12), so a crafted cursor is a 400, never a 5xx. */
export const TimeIdCursor = (timeKey: string) =>
  z.strictObject({
    [timeKey]: z.iso.datetime({ offset: true }).refine(pgTimeInRange),
    id: z.uuid(),
  });
