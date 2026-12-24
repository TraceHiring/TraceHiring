// AT-M2-29 (drive invitation list part; specs/m2-scheduling-invites.md R5-31, R5-44): the drive page lists a
// 2,000-invite drive in pages by (created_at, id) through private.drive_invitations, each invitation once, never a
// 503, always with `nextCursor` (null on the last page); a bad cursor is 400 before anything is read. Plus the drive
// actions: "Move to slot", revoke (live grant → 409), "Revoke all invitations not yet started" (cancelled drives only,
// skipped rows counted, R5-59, R5-64 f) and "Resend invite". No action rejects a candidate (rule 2). Synthetic data only.
import {
  DriveInvitationPage,
  InvitationRow,
  RevokeNotStartedResponse,
} from '@trace/shared/contracts/m2';
import { describe, expect, it } from 'vitest';
import { guardKeyOf, RestError, type Query } from '../tests/org-context.js';
import { CryptoUnavailable } from '../candidates/org-keys.js';
import {
  DRIVE,
  driveHarness,
  expectNoPii,
  inviteRow,
  NOW,
  ORG,
  plantedPii,
  type DriveHarness,
  type HarnessOptions,
} from './drives.test-helpers.js';
import { INVITATION_PAGE } from './invitations.js';
import { encodeCursor } from '../reports/results.js';

const listPath = (cursor?: string) =>
  `/v1/orgs/${ORG}/drives/${DRIVE}/invitations${cursor === undefined ? '' : `?cursor=${cursor}`}`;
const actionPath = (id: string, action: string) =>
  `/v1/orgs/${ORG}/drives/${DRIVE}/invitations/${id}/${action}`;

/** `n` drive invitations in batches of 200 sharing a created_at (one ingest transaction each). */
const seedInvitations = (
  h: DriveHarness,
  n: number,
  patch: Record<string, unknown> = {},
): string[] =>
  Array.from({ length: n }, (_, i) => {
    const id = h.newId();
    h.db.tables.invitations?.push({
      id,
      org_id: ORG,
      drive_id: DRIVE,
      candidate_label: `Candidate ${i + 1}`,
      status: 'sent',
      created_at: new Date(NOW + Math.floor(i / 200) * 1000).toISOString(),
      slot_id: null,
      invite_resend_no: 0,
      ...patch,
    });
    return id;
  });

/** Records every PATCH (table, filters, body) the routes send, then lets it through. */
const spyUpdates = (h: DriveHarness) => {
  const seen: { table: string; query: Query; patch: unknown }[] = [];
  const update = h.db.rest.update.bind(h.db.rest);
  h.db.rest.update = async <T>(table: string, query: Query, patch: unknown): Promise<T[]> => {
    seen.push({ table, query, patch });
    return update<T>(table, query, patch);
  };
  return seen;
};

describe('drive invitation list pages (AT-M2-29)', () => {
  it('2,000 invitations: every one once across pages, never a 503, nextCursor null at the end', async () => {
    const h = await driveHarness();
    h.seedDrive();
    const ids = seedInvitations(h, 2000);
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 50; page += 1) {
      const res = await h.call('GET', listPath(cursor));
      expect(res.status).toBe(200);
      const body = DriveInvitationPage.parse(res.json);
      expect(body.invitations.length).toBeLessThanOrEqual(INVITATION_PAGE);
      seen.push(...body.invitations.map((r) => r.invitationId));
      if (body.nextCursor === null) break;
      cursor = body.nextCursor;
    }
    expect(seen).toHaveLength(2000);
    expect(new Set(seen)).toEqual(new Set(ids));
    // The viewer passed to drive_invitations is the verified caller only.
    expect(h.viewers.every((v) => v.userId === h.caller.userId && v.aal === h.caller.aal)).toBe(
      true,
    );
    expect(h.closes.n).toBeGreaterThan(0);
  });

  it('a malformed cursor is 400 before drive_invitations is asked', async () => {
    const h = await driveHarness();
    h.seedDrive();
    for (const bad of ['%%%', 'e30', 'bm90LWpzb24']) {
      expect((await h.call('GET', listPath(bad))).status).toBe(400);
    }
    expect(h.viewers).toEqual([]);
  });

  // CF-SEC-1 / CF-DB-1: the cursor time reaches Postgres as text ($5::text::timestamptz). zod's ISO datetime takes
  // offsets up to ±23:59 and year 0000, which Postgres refuses (22009, 22008): that must be 400, not a 500.
  it('a cursor time the server never prints, or Postgres would refuse, is 400 before drive_invitations is asked', async () => {
    const h = await driveHarness();
    h.seedDrive();
    const id = 'f2000000-0000-4000-8000-000000000000';
    for (const createdAt of [
      '2026-10-17T08:00:00.123456+16:00',
      '2026-10-17T08:00:00.123456-23:59',
      '0000-01-01T00:00:00.000000Z',
      '2026-10-17T08:00:00.123456+00:00',
      '2026-10-17T08:00:00.123Z',
      '2026-10-17T08:00:00Z',
    ]) {
      const res = await h.call('GET', listPath(encodeCursor({ createdAt, id })));
      expect(res.status, createdAt).toBe(400);
      expect(res.json).toEqual({ error: { code: 'bad_request' } });
    }
    expect(h.viewers).toEqual([]);
  });

  it('a microsecond cursor as the server prints it still pages', async () => {
    const h = await driveHarness();
    h.seedDrive();
    seedInvitations(h, INVITATION_PAGE + 1);
    const first = DriveInvitationPage.parse((await h.call('GET', listPath())).json);
    expect(first.nextCursor).not.toBeNull();
    const key = JSON.parse(
      atob(String(first.nextCursor).replace(/-/g, '+').replace(/_/g, '/')),
    ) as { createdAt: string };
    expect(key.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
    const res = await h.call('GET', listPath(String(first.nextCursor)));
    expect(res.status).toBe(200);
    expect(DriveInvitationPage.parse(res.json).invitations).toHaveLength(1);
  });

  it('a drive of another org, or one the caller cannot see, is 404', async () => {
    const h = await driveHarness();
    expect((await h.call('GET', listPath())).status).toBe(404);
  });

  it('carries deliveryUncertain per row: true only where drive_invitations says the last link may have gone out', async () => {
    const h = await driveHarness();
    h.seedDrive();
    const [plain] = seedInvitations(h, 1);
    const [unsure] = seedInvitations(h, 1, { invite_status: 'failed', delivery_uncertain: true });
    const page = DriveInvitationPage.parse((await h.call('GET', listPath())).json);
    const byId = new Map(page.invitations.map((r) => [r.invitationId, r]));
    expect(byId.get(String(plain))?.deliveryUncertain).toBe(false);
    expect(byId.get(String(unsure))).toMatchObject({
      deliveryUncertain: true,
      delivery: { invite: 'failed' },
    });
  });
});

describe('drive invitation actions', () => {
  it('Move to slot: reschedule_invitation as the caller, answered with the invitation row', async () => {
    const h = await driveHarness();
    const [, slotB] = h.seedDrive();
    const [id] = seedInvitations(h, 1);
    const res = await h.call('POST', actionPath(String(id), 'move'), { toSlotId: slotB });
    expect(res.status).toBe(200);
    const row = InvitationRow.parse(res.json);
    expect(row.invitationId).toBe(id);
    expect(row.slotStartsAt).toBe(h.db.tables.slots?.find((s) => s.id === slotB)?.starts_at);
    expect(h.db.calls.filter((c) => c.method === 'rpc').map((c) => c.table)).toEqual([
      'reschedule_invitation',
    ]);
  });

  it('Move to slot: a started invitation, a slot of another drive or a full slot is refused', async () => {
    const h = await driveHarness();
    const [slotA] = h.seedDrive();
    const [started] = seedInvitations(h, 1, { status: 'started' });
    expect(
      (await h.call('POST', actionPath(String(started), 'move'), { toSlotId: slotA })).status,
    ).toBe(409);
    const [sent] = seedInvitations(h, 1);
    const elsewhere = 'f2000000-0000-4000-8000-0000000000aa';
    expect(
      (await h.call('POST', actionPath(String(sent), 'move'), { toSlotId: elsewhere })).status,
    ).toBe(404);
    const slot = h.db.tables.slots?.find((s) => s.id === slotA);
    if (slot !== undefined) slot.booked = slot.capacity;
    expect(
      (await h.call('POST', actionPath(String(sent), 'move'), { toSlotId: slotA })).status,
    ).toBe(409);
  });

  it('Move to slot: a deadlock the database broke (40P01) is retried once (DB-B2-2, R5-65 e)', async () => {
    const h = await driveHarness();
    const [, slotB] = h.seedDrive();
    const [id] = seedInvitations(h, 1);
    h.db.failNext('rpc', 'reschedule_invitation', new RestError(500, '40P01'));
    const res = await h.call('POST', actionPath(String(id), 'move'), { toSlotId: slotB });
    expect(res.status).toBe(200);
    expect(InvitationRow.parse(res.json).invitationId).toBe(id);
    expect(h.db.calls.filter((c) => c.method === 'rpc').map((c) => c.table)).toEqual([
      'reschedule_invitation',
      'reschedule_invitation',
    ]);
    expect(h.db.tables.invitations?.find((i) => i.id === id)?.slot_id).toBe(slotB);
  });

  it('Move to slot: a second 40P01 is surfaced (409), with no third attempt and no move', async () => {
    const h = await driveHarness();
    const [, slotB] = h.seedDrive();
    const [id] = seedInvitations(h, 1);
    h.db.failNext('rpc', 'reschedule_invitation', new RestError(500, '40P01'));
    h.db.failNext('rpc', 'reschedule_invitation', new RestError(500, '40P01'));
    const res = await h.call('POST', actionPath(String(id), 'move'), { toSlotId: slotB });
    expect(res.status).toBe(409);
    expect(h.db.calls.filter((c) => c.method === 'rpc')).toHaveLength(2);
    expect(h.db.tables.invitations?.find((i) => i.id === id)?.slot_id).toBeNull();
  });

  it('Move to slot: any other failure is not retried', async () => {
    const h = await driveHarness();
    const [, slotB] = h.seedDrive();
    const [id] = seedInvitations(h, 1);
    h.db.failNext('rpc', 'reschedule_invitation', new RestError(503, null));
    expect((await h.call('POST', actionPath(String(id), 'move'), { toSlotId: slotB })).status).toBe(
      503,
    );
    expect(h.db.calls.filter((c) => c.method === 'rpc')).toHaveLength(1);
  });

  it('revoke: an explicit staff action from created|sent|otp_verified; a live session grant is 409', async () => {
    const h = await driveHarness();
    h.seedDrive();
    const [a, b] = seedInvitations(h, 2, { status: 'otp_verified' });
    const ok = await h.call('POST', actionPath(String(a), 'revoke'));
    expect(ok.status).toBe(200);
    expect(InvitationRow.parse(ok.json).status).toBe('revoked');
    const live = h.db.tables.invitations?.find((i) => i.id === b);
    if (live !== undefined) live.live_grant = true;
    expect((await h.call('POST', actionPath(String(b), 'revoke'))).status).toBe(409);
    expect(live?.status).toBe('otp_verified');
  });

  it('revoke-not-started: only on a cancelled drive; revokes the rest and counts the skipped', async () => {
    const scheduled = await driveHarness();
    scheduled.seedDrive('scheduled');
    seedInvitations(scheduled, 3);
    expect(
      (await scheduled.call('POST', `/v1/orgs/${ORG}/drives/${DRIVE}/revoke-not-started`)).status,
    ).toBe(409);
    expect(scheduled.db.tables.invitations?.every((i) => i.status === 'sent')).toBe(true);

    const h = await driveHarness();
    h.seedDrive('cancelled');
    const ids = seedInvitations(h, 120);
    seedInvitations(h, 2, { status: 'started' });
    const live = h.db.tables.invitations?.find((i) => i.id === ids[60]);
    if (live !== undefined) live.live_grant = true;
    const res = await h.call('POST', `/v1/orgs/${ORG}/drives/${DRIVE}/revoke-not-started`);
    expect(res.status).toBe(200);
    expect(RevokeNotStartedResponse.parse(res.json)).toEqual({ revoked: 119, skipped: 1 });
    expect(h.db.tables.invitations?.filter((i) => i.status === 'started')).toHaveLength(2);
  });

  it('Resend invite: a compare-and-set PATCH of invite_resend_no as the caller, up by one (B2-SR-1)', async () => {
    const h = await driveHarness();
    h.seedDrive();
    const [id] = seedInvitations(h, 1, { invite_resend_no: 2 });
    const patches = spyUpdates(h);
    const res = await h.call('POST', actionPath(String(id), 'resend'));
    expect(res.status).toBe(200);
    expect(InvitationRow.parse(res.json).invitationId).toBe(id);
    expect(patches).toEqual([
      {
        table: 'invitations',
        query: {
          org_id: `eq.${ORG}`,
          drive_id: `eq.${DRIVE}`,
          id: `eq.${String(id)}`,
          status: 'in.(created,sent)',
          invite_resend_no: 'eq.2',
          select: 'id',
        },
        patch: { invite_resend_no: 3 },
      },
    ]);
    expect(h.db.tables.invitations?.find((i) => i.id === id)?.invite_resend_no).toBe(3);
    // No database function is asked for (none exists; the column grant and the guard's +1 rule carry it).
    expect(h.db.calls.filter((c) => c.method === 'rpc')).toEqual([]);
  });

  it('Resend invite: a resend that lost a race (counter moved) is 409 and bumps nothing more', async () => {
    const h = await driveHarness();
    h.seedDrive();
    const [id] = seedInvitations(h, 1);
    const row = h.db.tables.invitations?.find((i) => i.id === id);
    const update = h.db.rest.update.bind(h.db.rest);
    h.db.rest.update = async <T>(table: string, query: Query, patch: unknown): Promise<T[]> => {
      // Another recruiter's resend commits between this request's read and its write.
      if (row !== undefined) row.invite_resend_no = Number(row.invite_resend_no) + 1;
      return update<T>(table, query, patch);
    };
    expect((await h.call('POST', actionPath(String(id), 'resend'))).status).toBe(409);
    expect(row?.invite_resend_no).toBe(1);
  });

  it('Resend invite: otp_verified, started or revoked is 409 before any write', async () => {
    const h = await driveHarness();
    h.seedDrive();
    const patches = spyUpdates(h);
    for (const status of ['otp_verified', 'started', 'revoked']) {
      const [id] = seedInvitations(h, 1, { status });
      expect((await h.call('POST', actionPath(String(id), 'resend'))).status).toBe(409);
      expect(h.db.tables.invitations?.find((i) => i.id === id)?.invite_resend_no).toBe(0);
    }
    expect(patches).toEqual([]);
  });

  // M2-REV-1: a resend or a move plans a message with a link; a cancelled or closed drive gets neither, with the same
  // answer "Revoke all invitations not yet started" gives on a drive in the wrong state. The guard refuses it too.
  it.each(['cancelled', 'closed'])(
    'M2-REV-1: Resend invite and Move to slot on a %s drive are 409 before any write',
    async (status) => {
      const h = await driveHarness();
      const [, slotB] = h.seedDrive(status);
      const [id] = seedInvitations(h, 1);
      const patches = spyUpdates(h);
      const resend = await h.call('POST', actionPath(String(id), 'resend'));
      const move = await h.call('POST', actionPath(String(id), 'move'), { toSlotId: slotB });
      const wrongState = await (async () => {
        const s = await driveHarness();
        s.seedDrive('scheduled');
        return s.call('POST', `/v1/orgs/${ORG}/drives/${DRIVE}/revoke-not-started`);
      })();
      expect(wrongState.status).toBe(409);
      for (const res of [resend, move]) {
        expect(res.status).toBe(409);
        expect(res.json).toEqual(wrongState.json);
      }
      const row = h.db.tables.invitations?.find((i) => i.id === id);
      expect(row?.invite_resend_no).toBe(0);
      expect(row?.slot_id).toBeNull();
      expect(patches).toEqual([]);
      expect(h.db.calls.filter((c) => c.method === 'rpc')).toEqual([]);
    },
  );

  // A-review sec F1: a drive cancelled between the api's read and the write is refused by the guard; that race answers
  // the same 409 as the pre-check, never a 404.
  it('M2-REV-1 race: the guard text "the drive is not scheduled" on resend or move is 409 conflict', async () => {
    const guard = () =>
      new RestError(403, '42501', guardKeyOf('TRACE_GUARD: the drive is not scheduled'));
    expect(guardKeyOf('TRACE_GUARD: the drive is not scheduled')).toBe('drive_state');
    const h = await driveHarness();
    const [, slotB] = h.seedDrive();
    const [id] = seedInvitations(h, 1);
    h.db.failNext('update', 'invitations', guard());
    const resend = await h.call('POST', actionPath(String(id), 'resend'));
    expect(resend.status).toBe(409);
    expect(resend.json).toEqual({ error: { code: 'conflict' } });
    h.db.failNext('rpc', 'reschedule_invitation', guard());
    const move = await h.call('POST', actionPath(String(id), 'move'), { toSlotId: slotB });
    expect(move.status).toBe(409);
    expect(move.json).toEqual({ error: { code: 'conflict' } });
  });

  it('M2-REV-1: revoke on a cancelled drive still works (one explicit staff action)', async () => {
    const h = await driveHarness();
    h.seedDrive('cancelled');
    const [id] = seedInvitations(h, 1);
    const res = await h.call('POST', actionPath(String(id), 'revoke'));
    expect(res.status).toBe(200);
    expect(InvitationRow.parse(res.json).status).toBe('revoked');
  });

  it('a reviewer cannot list or act (404)', async () => {
    const h = await driveHarness({ persona: 'reviewer' });
    h.seedDrive();
    const [id] = seedInvitations(h, 1);
    expect((await h.call('GET', listPath())).status).toBe(404);
    expect((await h.call('POST', actionPath(String(id), 'revoke'))).status).toBe(404);
  });
});

describe('drive invitation names never reach a log line or an error report (AT-M2-19, B2-SR-4)', () => {
  const planted = plantedPii(5);
  /** A drive with one invitation ingested from a row carrying the planted name, address and phone. */
  const withNamedInvitation = async (opts: HarnessOptions = {}) => {
    const h = await driveHarness(opts);
    h.seedDrive();
    const upload = await h.openUpload();
    const res = await h.call('POST', `/v1/orgs/${ORG}/drives/${DRIVE}/uploads/${upload}/rows`, {
      uploadId: upload,
      rows: [inviteRow(1, { fullName: planted.name, email: planted.email, phone: planted.phone })],
    });
    expect(res.status).toBe(200);
    return h;
  };

  it('staff read the decrypted name in the answer; nothing is logged', async () => {
    const h = await withNamedInvitation();
    const res = await h.call('GET', listPath());
    expect(res.status).toBe(200);
    expect(DriveInvitationPage.parse(res.json).invitations[0]?.nameDisplay).toBe(planted.name);
    expect(h.lines).toEqual([]);
    expect(h.reports).toEqual([]);
  });

  it('revealNames failing with CryptoUnavailable is a constant 503 and logs nothing', async () => {
    const h = await withNamedInvitation({
      backend: { revealNames: () => Promise.reject(new CryptoUnavailable()) },
    });
    const res = await h.call('GET', listPath());
    expect(res.status).toBe(503);
    expect(res.json).toEqual({ error: { code: 'crypto_unavailable' } });
    expect(h.lines).toEqual([]);
    expectNoPii(planted.all, [res.text, h.reports]);
  });

  it('revealNames failing with the plaintext in its message is a redacted 500', async () => {
    const h = await withNamedInvitation({
      backend: {
        revealNames: () => Promise.reject(new Error(`decrypt failed for ${planted.all.join(' ')}`)),
      },
    });
    const res = await h.call('GET', listPath());
    expect(res.status).toBe(500);
    expect(h.lines).toHaveLength(1);
    expectNoPii(planted.all, [res.text, h.lines, h.reports]);
  });
});

// Ruling W2-5: the drive list and the row every action answers say when a candidate withdrew. The status is not changed.
describe('drive invitations: a withdrawal (W2-5)', () => {
  const AT = '2026-10-18T09:30:00+00:00';
  const request = (invitationId: string, patch: Record<string, unknown> = {}) => ({
    id: `request-${invitationId}`,
    org_id: ORG,
    workspace_id: 'mine',
    invitation_id: invitationId,
    stage: 'lobby',
    status: 'recorded',
    requested_at: AT,
    ...patch,
  });
  const seeded = async (statuses: readonly string[]) => {
    const h = await driveHarness();
    const [, slotB] = h.seedDrive();
    const ids = statuses.map((status) => String(seedInvitations(h, 1, { status })[0]));
    h.db.tables.withdrawal_requests = [];
    // RLS: the staff of the request's workspace only.
    h.db.hooks.withdrawal_requests = { visible: (row) => row.workspace_id === 'mine' };
    const rows = async () => {
      const page = DriveInvitationPage.parse((await h.call('GET', listPath())).json);
      const byId = new Map(page.invitations.map((r) => [r.invitationId, r]));
      return ids.map((id) => [byId.get(id)?.status, byId.get(id)?.withdrawnAt]);
    };
    return { h, ids, rows, slotB };
  };

  it('names the time beside withdrawn, a held test, expired and revoked, and leaves the status', async () => {
    const { h, ids, rows } = await seeded(['withdrawn', 'started', 'expired', 'revoked', 'sent']);
    h.db.tables.withdrawal_requests = ids.slice(0, 4).map((id) => request(id));
    expect(await rows()).toEqual([
      ['withdrawn', AT],
      ['started', AT],
      ['expired', AT],
      ['revoked', AT],
      ['sent', null],
    ]);
    for (const c of h.db.calls.filter((call) => call.table === 'withdrawal_requests')) {
      expect(c.query).toMatchObject({ select: 'invitation_id,requested_at', org_id: `eq.${ORG}` });
    }
  });

  it('never shows a request of another org or of a workspace the caller is not staff of', async () => {
    const { h, ids, rows } = await seeded(['sent', 'sent']);
    h.db.tables.withdrawal_requests = [
      request(String(ids[0]), { org_id: 'a1000000-0000-4000-8000-0000000000ff' }),
      request(String(ids[1]), { workspace_id: 'other' }),
    ];
    expect(await rows()).toEqual([
      ['sent', null],
      ['sent', null],
    ]);
  });

  it.each(['move', 'resend', 'revoke'])('the row %s answers carries it', async (action) => {
    const { h, ids, slotB } = await seeded(['sent']);
    h.db.tables.withdrawal_requests = [request(String(ids[0]))];
    const res = await h.call(
      'POST',
      actionPath(String(ids[0]), action),
      action === 'move' ? { toSlotId: slotB } : undefined,
    );
    expect(res.status).toBe(200);
    expect(InvitationRow.parse(res.json).withdrawnAt).toBe(AT);
  });

  // D5-SEC-4: a 503 after the write would make a recruiter resend an invite that has already gone out.
  it.each(['move', 'resend', 'revoke'])(
    'when it cannot be read, %s answers 503 and has changed nothing',
    async (action) => {
      const { h, ids, slotB } = await seeded(['sent']);
      const before = structuredClone(h.db.tables.invitations);
      h.db.failNext('select', 'withdrawal_requests', new RestError(503, null));
      const res = await h.call(
        'POST',
        actionPath(String(ids[0]), action),
        action === 'move' ? { toSlotId: slotB } : undefined,
      );
      expect(res.status).toBe(503);
      expect(h.db.calls.filter((c) => c.method === 'update' || c.method === 'rpc')).toEqual([]);
      expect(h.db.tables.invitations).toEqual(before);
    },
  );
});
