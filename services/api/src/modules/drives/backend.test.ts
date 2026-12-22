// The drive routes' trace_api half (R4-5, R5-7, M2-3): private.drive_invitations is called in a transaction bound to
// the path org with the verified caller's sub, aal and amr only (an amr entry that is not a plain method name is
// dropped), and its times come back as microsecond ISO strings for exact cursors; without a key manager the key and
// name paths are CryptoUnavailable. Synthetic data only.
import { describe, expect, it } from 'vitest';
import type { ApiDb, SqlParam } from '../candidate/api-db.js';
import { wireValue } from '../candidate/postgres-bind.test-helpers.js';
import { CryptoUnavailable } from '../candidates/org-keys.js';
import { amrLiteral, createDriveBackend, DRIVE_INVITATIONS_SQL } from './backend.js';
import { DRIVE, ORG, USER } from './drives.test-helpers.js';

const recordingDb = (rows: object[] = []) => {
  const calls: { orgId: string | null; text: string; params: readonly SqlParam[] }[] = [];
  const db: ApiDb = {
    withOrg: async (orgId, fn) =>
      fn({
        query: async <R extends object>(text: string, params: readonly SqlParam[] = []) => {
          calls.push({ orgId, text, params });
          return rows as R[];
        },
      }),
  };
  return { db, calls };
};

describe('createDriveBackend', () => {
  it('asks drive_invitations bound to the org with the viewer facts and the cursor', async () => {
    const { db, calls } = recordingDb([
      {
        invitation_id: 'f2000000-0000-4000-8000-000000000001',
        candidate_label: 'Candidate 1',
        status: 'sent',
        created_at: '2026-10-17T08:00:00.123456Z',
        slot_starts_at: null,
        full_name_ct: null,
        name_key_version: null,
        email_hint: 'c•••@example.test',
        phone_hint: null,
        invite_status: 'delivered',
        reminder_status: null,
        reschedule_status: null,
        delivery_uncertain: true,
      },
    ]);
    const backend = createDriveBackend(db, null);
    const out = await backend.invitations(
      ORG,
      { userId: USER, aal: 'aal1', amr: ['otp', 'Bad Method!', 'password'] },
      DRIVE,
      { createdAt: '2026-10-17T08:00:00.000001Z', id: 'f2000000-0000-4000-8000-000000000000' },
      101,
    );
    expect(calls).toEqual([
      {
        orgId: ORG,
        text: DRIVE_INVITATIONS_SQL,
        params: [
          USER,
          'aal1',
          '{otp,password}',
          DRIVE,
          '2026-10-17T08:00:00.000001Z',
          'f2000000-0000-4000-8000-000000000000',
          101,
        ],
      },
    ]);
    expect(out[0]).toMatchObject({
      createdAt: '2026-10-17T08:00:00.123456Z',
      inviteStatus: 'delivered',
      deliveryUncertain: true,
    });
    expect(DRIVE_INVITATIONS_SQL).toContain('HH24:MI:SS.US');
    expect(DRIVE_INVITATIONS_SQL).toContain(', delivery_uncertain from private.drive_invitations(');
  });

  it('a microsecond cursor reaches Postgres unchanged through postgres.js (AT-M2-01)', async () => {
    // One bulk upload shares one microsecond created_at; a cursor cut to milliseconds re-admits the whole tie group
    // (`.123456 > .123`) and the list repeats page 1. The driver serialises by the placeholder's described type.
    const cursor = '2026-12-08T13:05:10.123456Z';
    const { db, calls } = recordingDb();
    await createDriveBackend(db, null).invitations(
      ORG,
      { userId: USER, aal: 'aal1', amr: ['otp'] },
      DRIVE,
      { createdAt: cursor, id: 'f2000000-0000-4000-8000-000000000000' },
      101,
    );
    const call = calls[0];
    if (call === undefined) throw new Error('expected one call');
    expect(call.params[4]).toBe(cursor);
    expect(wireValue(call.text, 5, cursor)).toBe(cursor);
  });

  it('without a key manager, keys and names are CryptoUnavailable (no plaintext path)', async () => {
    const backend = createDriveBackend(recordingDb().db, null);
    await expect(backend.contactKeys(ORG)).rejects.toBeInstanceOf(CryptoUnavailable);
    await expect(
      backend.revealNames(ORG, [{ fullNameCt: 'v1.1.AAAA', keyVersion: 1 }]),
    ).rejects.toBeInstanceOf(CryptoUnavailable);
    expect(await backend.revealNames(ORG, [])).toEqual([]);
  });

  it('amrLiteral keeps plain method names only', () => {
    expect(amrLiteral(['otp', 'totp'])).toBe('{otp,totp}');
    expect(amrLiteral(['x,y', '"}', ''])).toBe('{}');
  });
});
