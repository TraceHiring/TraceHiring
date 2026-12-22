// Slots of a scheduled-mode drive (specs/m2-scheduling-invites.md §3.2 slots, §4 Slot, §5 SlotsCreateRequest /
// SlotView, §6.1, M2-9; ABH-14). Staff only, as the caller through PostgREST: the slots guard keeps a slot inside its
// drive's window, refuses slots on an open-window or a closed or cancelled drive, and keeps `booked` out of every
// grant (only the booking trigger moves it). Staff see `booked` / `capacity`; candidates never do (E25, rule 5).
//   GET  /v1/orgs/:orgId/drives/:driveId/slots   PageQuery          → SlotListResponse (start order)
//   POST /v1/orgs/:orgId/drives/:driveId/slots   SlotsCreateRequest → SlotsCreateResponse (one INSERT, all or none)
// Start window 15 minutes and lobby 30 minutes early are the database defaults (M2-9).
import {
  PageQuery,
  SlotListResponse,
  SlotsCreateRequest,
  SlotsCreateResponse,
  type SlotView,
} from '@trace/shared/contracts/m2';
import { Hono } from 'hono';
import { z } from 'zod';
import { keysetAfter, loadDrive, requireStaff, TimeIdCursor } from '../drives/common.js';
import { decodeCursor, encodeCursor } from '../reports/results.js';
import { parseRows } from '../tests/authoring.js';
import { answer, parseBody, readJson, readQuery } from '../tests/http.js';
import { eq, handleOrg, orgFail, pathId, type OrgDeps } from '../tests/org-context.js';

export const SLOTS_PATH = '/v1/orgs/:orgId/drives/:driveId/slots';

/** Slots per list page (≤ 200, R5-31). */
export const SLOT_PAGE = 200;

const SlotRow = z.object({
  id: z.uuid(),
  starts_at: z.string(),
  capacity: z.int(),
  booked: z.int(),
  start_window_minutes: z.int(),
  lobby_opens_minutes: z.int(),
  status: z.enum(['open', 'closed', 'cancelled']),
});
type SlotRow = z.infer<typeof SlotRow>;
const SLOT_COLUMNS = 'id,starts_at,capacity,booked,start_window_minutes,lobby_opens_minutes,status';

const SlotCursor = TimeIdCursor('startsAt');

const view = (r: SlotRow): SlotView => ({
  id: r.id,
  startsAt: r.starts_at,
  capacity: r.capacity,
  booked: r.booked,
  startWindowMinutes: r.start_window_minutes,
  lobbyOpensMinutes: r.lobby_opens_minutes,
  status: r.status,
});

/** The slot start times a create request names (a list, or the generator's evenly spaced times). */
export const slotTimes = (req: SlotsCreateRequest): { startsAt: string; capacity: number }[] => {
  if ('slots' in req) return req.slots;
  const first = Date.parse(req.generator.firstStartsAt);
  return Array.from({ length: req.generator.count }, (_, i) => ({
    startsAt: new Date(first + i * req.generator.intervalMinutes * 60_000).toISOString(),
    capacity: req.generator.capacity,
  }));
};

export interface SlotsRouteDeps {
  org: OrgDeps;
}

/** The sub-router the lead mounts with `app.route('/', createSlotsRoutes({ org }))`. */
export const createSlotsRoutes = (deps: SlotsRouteDeps): Hono<{ Bindings: Env }> => {
  const app = new Hono<{ Bindings: Env }>();

  app.get(SLOTS_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const driveId = pathId(c.req.param('driveId'));
      const ctx = await deps.org.context(c.req.raw, c.env);
      await requireStaff(ctx, orgId);
      const { cursor } = readQuery(c.req.url, PageQuery);
      const after = cursor === undefined ? null : decodeCursor(SlotCursor, cursor);
      await loadDrive(ctx.rest, orgId, driveId);
      const rows = parseRows(
        SlotRow,
        await ctx.rest.select('slots', {
          select: SLOT_COLUMNS,
          org_id: eq(orgId),
          drive_id: eq(driveId),
          order: 'starts_at.asc,id.asc',
          limit: String(SLOT_PAGE + 1),
          ...(after === null
            ? {}
            : { or: keysetAfter('starts_at', 'asc', String(after.startsAt), String(after.id)) }),
        }),
      );
      const page = rows.slice(0, SLOT_PAGE);
      const last = page.at(-1);
      return answer(SlotListResponse, {
        slots: page.map(view),
        nextCursor:
          rows.length > SLOT_PAGE && last !== undefined
            ? encodeCursor({ startsAt: last.starts_at, id: last.id })
            : null,
      });
    }),
  );

  app.post(SLOTS_PATH, (c) =>
    handleOrg(async () => {
      const orgId = pathId(c.req.param('orgId'));
      const driveId = pathId(c.req.param('driveId'));
      const ctx = await deps.org.context(c.req.raw, c.env);
      const req = parseBody(SlotsCreateRequest, await readJson(c.req.raw));
      await requireStaff(ctx, orgId);
      const drive = await loadDrive(ctx.rest, orgId, driveId);
      if (drive.mode !== 'scheduled') return orgFail('conflict');
      const times = slotTimes(req);
      if (new Set(times.map((t) => Date.parse(t.startsAt))).size !== times.length) {
        return orgFail('bad_request');
      }
      const rows = parseRows(
        SlotRow,
        await ctx.rest.insert(
          'slots',
          times.map((t) => ({
            org_id: orgId,
            drive_id: driveId,
            starts_at: t.startsAt,
            capacity: t.capacity,
          })),
          { select: SLOT_COLUMNS },
        ),
      );
      if (rows.length !== times.length) return orgFail('unavailable');
      return answer(
        SlotsCreateResponse,
        { slots: rows.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at)).map(view) },
        201,
      );
    }),
  );

  return app;
};
