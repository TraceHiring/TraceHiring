// AT-M2-02 (api half; specs/m2-scheduling-invites.md M2-14, R2-11, R4-5, R5-7): the drive list API returns each
// candidate's latest delivery status per purpose (invite, reminder, reschedule) from private.drive_invitations, with
// names decrypted in api memory for owner, admin and recruiter only; a reviewer is 404 before anything is read, and a
// viewer the function does not admit (a fenced recruiter) gets no rows. Bounces and failures are shown, never acted on
// (E14). Synthetic data only.
import { DriveInvitationPage, MessageStatus } from '@trace/shared/contracts/m2';
import { describe, expect, it } from 'vitest';
import { CryptoUnavailable } from '../candidates/org-keys.js';
import { DRIVE, driveHarness, inviteRow, ORG } from '../drives/drives.test-helpers.js';

const listPath = `/v1/orgs/${ORG}/drives/${DRIVE}/invitations`;

describe('per-candidate delivery status (AT-M2-02)', () => {
  it('lists the latest status per purpose with the decrypted name and hints, never an address', async () => {
    const h = await driveHarness();
    h.seedDrive();
    const upload = await h.openUpload();
    await h.call('POST', `/v1/orgs/${ORG}/drives/${DRIVE}/uploads/${upload}/rows`, {
      uploadId: upload,
      rows: [
        inviteRow(1, { fullName: 'Kiran Das', phone: '9876501234' }),
        inviteRow(2, { fullName: 'Lata Menon' }),
      ],
    });
    const [first, second] = h.db.tables.invitations ?? [];
    if (first === undefined || second === undefined) throw new Error('fixture');
    Object.assign(first, { invite_status: 'delivered', reminder_status: 'sent', status: 'sent' });
    Object.assign(second, { invite_status: 'bounced', reschedule_status: 'failed' });
    const res = await h.call('GET', listPath);
    expect(res.status).toBe(200);
    const page = DriveInvitationPage.parse(res.json);
    expect(page.invitations.map((r) => [r.nameDisplay, r.delivery])).toEqual([
      ['Kiran Das', { invite: 'delivered', reminder: 'sent', reschedule: null }],
      ['Lata Menon', { invite: 'bounced', reminder: null, reschedule: 'failed' }],
    ]);
    expect(page.invitations[0]).toMatchObject({
      emailHint: 'c•••@example.test',
      phoneHint: '••••1234',
    });
    expect(res.text).not.toMatch(/cand1@|cand2@|9876501234/);
    for (const r of page.invitations) {
      for (const s of Object.values(r.delivery))
        if (s !== null) expect(MessageStatus.options).toContain(s);
    }
    // A bounce changes nothing about the invitation (E14).
    expect(second.status).toBe('created');
  });

  it('a reviewer is 404 and drive_invitations is never asked (R2-11)', async () => {
    const h = await driveHarness({ persona: 'reviewer' });
    h.seedDrive();
    expect((await h.call('GET', listPath)).status).toBe(404);
    expect(h.viewers).toEqual([]);
  });

  it('a viewer drive_invitations does not admit gets an empty page (fenced recruiter, R5-7)', async () => {
    const h = await driveHarness({ backend: { invitations: async () => [] } });
    h.seedDrive();
    const page = DriveInvitationPage.parse((await h.call('GET', listPath)).json);
    expect(page).toEqual({ invitations: [], nextCursor: null });
  });

  it('names that cannot be decrypted are 503 crypto_unavailable, never shown as ciphertext', async () => {
    const h = await driveHarness({
      backend: { revealNames: () => Promise.reject(new CryptoUnavailable()) },
    });
    h.seedDrive();
    const upload = await h.openUpload();
    await h.call('POST', `/v1/orgs/${ORG}/drives/${DRIVE}/uploads/${upload}/rows`, {
      uploadId: upload,
      rows: [inviteRow(1)],
    });
    const res = await h.call('GET', listPath);
    expect(res.status).toBe(503);
    expect(res.json).toEqual({ error: { code: 'crypto_unavailable' } });
    expect(res.text).not.toMatch(/v1\.1\./);
  });
});
