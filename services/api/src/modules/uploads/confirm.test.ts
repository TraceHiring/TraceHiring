// AT-M2-04 (api half; specs/m2-scheduling-invites.md M2-5, R2-12, R3-4, R5-37, R5-59, E5): a phone shared with another
// candidate of the drive (a different email) is held `phone_shared`; the recruiter's "Mark as different people"
// re-sends that row with the body flag `confirmPhoneDuplicate: true`, which replaces the held error row and invites it
// (the database records the confirming user). The confirmation is a body flag on …/rows, never a `…/confirm` route.
// Synthetic data only.
import { InviteBatchResponse } from '@trace/shared/contracts/m2';
import { describe, expect, it } from 'vitest';
import { DRIVE, driveHarness, inviteRow, ORG } from '../drives/drives.test-helpers.js';
import {
  UPLOAD_CANCEL_PATH,
  UPLOAD_COMPLETE_PATH,
  UPLOAD_ROWS_PATH,
  UPLOADS_PATH,
} from './routes.js';

describe('phone shared: held, then confirmed by a body flag (AT-M2-04)', () => {
  it('holds the sibling, then invites it when re-sent with confirmPhoneDuplicate', async () => {
    const h = await driveHarness();
    h.seedDrive();
    const upload = await h.openUpload();
    const path = `/v1/orgs/${ORG}/drives/${DRIVE}/uploads/${upload}/rows`;
    const sibling = inviteRow(2, { email: 'sibling2@example.test', phone: '9876543210' });
    const first = await h.call('POST', path, {
      uploadId: upload,
      rows: [inviteRow(1, { phone: '9876543210' }), sibling],
    });
    const held = InviteBatchResponse.parse(first.json).results.find((r) => r.rowNo === 2);
    expect(held).toEqual({ rowNo: 2, reason: 'phone_shared', held: true });
    expect(h.db.tables.invite_upload_errors).toHaveLength(1);

    const confirmed = await h.call('POST', path, {
      uploadId: upload,
      rows: [sibling],
      confirmPhoneDuplicate: true,
    });
    const invited = InviteBatchResponse.parse(confirmed.json).results[0];
    expect(invited && 'invitationId' in invited).toBe(true);
    expect(h.db.tables.invite_upload_errors).toEqual([]);
    expect(
      h.db.tables.invitations?.find((i) => i.upload_row_no === 2)?.shared_contact_confirmed,
    ).toBe(true);
  });

  it('without the flag a re-send stays held; the flag is a boolean (400 otherwise)', async () => {
    const h = await driveHarness();
    h.seedDrive();
    const upload = await h.openUpload();
    const path = `/v1/orgs/${ORG}/drives/${DRIVE}/uploads/${upload}/rows`;
    await h.call('POST', path, { uploadId: upload, rows: [inviteRow(1, { phone: '9876543210' })] });
    const sibling = inviteRow(2, { email: 'sibling2@example.test', phone: '9876543210' });
    const again = await h.call('POST', path, { uploadId: upload, rows: [sibling] });
    expect(InviteBatchResponse.parse(again.json).results[0]).toMatchObject({
      reason: 'phone_shared',
    });
    expect(
      (
        await h.call('POST', path, {
          uploadId: upload,
          rows: [sibling],
          confirmPhoneDuplicate: 'yes',
        })
      ).status,
    ).toBe(400);
  });

  it('there is no …/confirm route (R5-37): the upload routes are create, rows, complete and cancel', async () => {
    for (const p of [UPLOADS_PATH, UPLOAD_ROWS_PATH, UPLOAD_COMPLETE_PATH, UPLOAD_CANCEL_PATH]) {
      expect(p).not.toMatch(/confirm/);
    }
    const h = await driveHarness();
    h.seedDrive();
    const upload = await h.openUpload();
    const res = await h.call(
      'POST',
      `/v1/orgs/${ORG}/drives/${DRIVE}/uploads/${upload}/confirm`,
      {},
    );
    expect(res.status).toBe(404);
  });
});
