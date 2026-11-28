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
import { RestError } from '../tests/org-context.js';
import { DRIVE, driveHarness, NOW, ORG, type DriveHarness } from './drives.test-helpers.js';
import { INVITATION_PAGE } from './invitations.js';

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
      ...patch,
    });
    return id;
  });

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

  it('a drive of another org, or one the caller cannot see, is 404', async () => {
    const h = await driveHarness();
    expect((await h.call('GET', listPath())).status).toBe(404);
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

  it('Resend invite calls public.resend_invitation as the caller; a missing function is 503', async () => {
    const h = await driveHarness();
    h.seedDrive();
    const [id] = seedInvitations(h, 1);
    const missing = await h.call('POST', actionPath(String(id), 'resend'));
    expect(missing.status).toBe(503);
    h.db.functions.resend_invitation = (args) => {
      if (args.p_invitation !== id) throw new RestError(403, '42501', 'invitation_state');
      return 1;
    };
    const res = await h.call('POST', actionPath(String(id), 'resend'));
    expect(res.status).toBe(200);
    expect(InvitationRow.parse(res.json).invitationId).toBe(id);
  });

  it('a reviewer cannot list or act (404)', async () => {
    const h = await driveHarness({ persona: 'reviewer' });
    h.seedDrive();
    const [id] = seedInvitations(h, 1);
    expect((await h.call('GET', listPath())).status).toBe(404);
    expect((await h.call('POST', actionPath(String(id), 'revoke'))).status).toBe(404);
  });
});
