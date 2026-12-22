// AT-M2-03 (duplicate rows refused with reasons) and AT-M2-16 (under-18 from the file, rule 9), api half
// (specs/m2-scheduling-invites.md §3.2 invite_upload_errors.reason, §6.2, M2-4, M2-5, M2-6, R2-5, E1, E2, E5, E20, E21,
// E22; Q30): every reason of §3.2 comes from a fixture, and no answer, stored error row or stored column carries a
// cell value; a `no` row is `minor` with nothing encrypted or stored about the person; a date-of-birth or age column
// refuses the batch. Ciphertexts only reach the database (M2-3). Synthetic data only.
import { ROW_REFUSAL_REASONS, InviteBatchResponse } from '@trace/shared/contracts/m2';
import { describe, expect, it } from 'vitest';
import { CryptoUnavailable } from '../candidates/org-keys.js';
import {
  DRIVE,
  driveHarness,
  expectNoPii,
  inviteRow,
  ORG,
  plantedPii,
  type DriveHarness,
} from '../drives/drives.test-helpers.js';
import { checkRows } from './rows.js';

const rowsPath = (upload: string) => `/v1/orgs/${ORG}/drives/${DRIVE}/uploads/${upload}/rows`;

const send = async (
  h: DriveHarness,
  upload: string,
  rows: unknown[],
  extra: Record<string, unknown> = {},
) => {
  const res = await h.call('POST', rowsPath(upload), { uploadId: upload, rows, ...extra });
  return res;
};

const results = (json: unknown) =>
  new Map(InviteBatchResponse.parse(json).results.map((r) => [r.rowNo, r]));

const ready = async () => {
  const h = await driveHarness();
  h.seedDrive();
  const upload = await h.openUpload();
  return { h, upload };
};

describe('every refusal reason from fixtures (AT-M2-03)', () => {
  it('api reasons per row, database reasons from the batch function, never a cell value', async () => {
    const { h, upload } = await ready();
    // Already invited by an earlier upload of this drive (E2), and a sibling sharing a phone (E5).
    expect((await send(h, upload, [inviteRow(1, { phone: '9876543210' })])).status).toBe(200);
    const fixtures: unknown[] = [
      inviteRow(2, { fullName: '' }),
      inviteRow(3, { fullName: `A${'b'.repeat(200)}` }),
      inviteRow(4, { email: '', phone: '' }),
      inviteRow(5, { email: 'not-an-address' }),
      inviteRow(6, { phone: '12345' }),
      inviteRow(7, { email: 'cand7@example.test' }),
      inviteRow(8, { email: 'CAND7@example.test ' }),
      inviteRow(9, { email: 'cand1@example.test' }),
      inviteRow(10, { email: 'cand10@example.test', phone: '+91 98765 43210' }),
      inviteRow(11, { adult18: 'no' }),
      inviteRow(12, { adult18: 'maybe' }),
      inviteRow(13, { slotStartsAt: 'tomorrow morning' }),
      inviteRow(14, { email: undefined, phone: '9876500000' }),
      inviteRow(15, { college: 'Synthetic Institute' }),
    ];
    const res = await send(h, upload, fixtures);
    expect(res.status).toBe(200);
    const r = results(res.json);
    expect(
      Object.fromEntries([...r].map(([n, v]) => [n, 'reason' in v ? v.reason : 'invited'])),
    ).toEqual({
      2: 'missing_name',
      3: 'name_too_long',
      4: 'missing_contact',
      5: 'invalid_email',
      6: 'invalid_phone',
      7: 'invited',
      8: 'duplicate_email_in_file',
      9: 'already_invited',
      10: 'phone_shared',
      11: 'minor',
      12: 'bad_adult_value',
      13: 'bad_slot',
      14: 'missing_email',
      15: 'unknown_column',
    });
    expect(r.get(10)).toMatchObject({ held: true });
    expect(r.get(9)).toMatchObject({ held: false });
    // No cell value in the answer or in any stored error row (Q30).
    for (const value of [
      'not-an-address',
      '12345',
      'maybe',
      'tomorrow morning',
      'Synthetic Institute',
      'cand1@',
    ]) {
      expect(res.text).not.toContain(value);
      expect(JSON.stringify(h.db.tables.invite_upload_errors)).not.toContain(value);
    }
  });

  it('slot_full comes from the database when the named slot has no seat (E7)', async () => {
    const { h, upload } = await ready();
    h.db.functions.ingest_invite_batch = (args) =>
      (args.p_rows as { rowNo: number }[]).map((x) => ({
        rowNo: x.rowNo,
        reason: 'slot_full',
        held: false,
      }));
    const r = results((await send(h, upload, [inviteRow(1)])).json);
    expect(r.get(1)).toEqual({ rowNo: 1, reason: 'slot_full', held: false });
  });

  it('the remaining file-level reasons (row_limit) are the browser’s; every reason is one of §3.2', () => {
    const checks = checkRows([inviteRow(1, { fullName: '' }), inviteRow(2, { adult18: 'no' })]);
    for (const c of checks) if ('reason' in c) expect(ROW_REFUSAL_REASONS).toContain(c.reason);
  });

  it('stores ciphertexts, blind indexes and hints only: no name, address or phone reaches the database (M2-3)', async () => {
    const { h, upload } = await ready();
    await send(h, upload, [inviteRow(1, { fullName: 'Ravi Kumar', phone: '9876501234' })]);
    const dump = JSON.stringify(h.db.tables);
    for (const plain of ['Ravi Kumar', 'cand1@example.test', '9876501234'])
      expect(dump).not.toContain(plain);
    expect(h.db.tables.candidate_contacts?.[0]).toMatchObject({
      email_hint: 'c•••@example.test',
      phone_hint: '••••1234',
    });
    expect(String(h.db.tables.candidates?.[0]?.full_name_ct)).toMatch(/^v1\.1\./);
  });

  it('Devanagari and Tamil names are accepted (E22)', async () => {
    const { h, upload } = await ready();
    const r = results(
      (
        await send(h, upload, [
          inviteRow(1, { fullName: 'अनन्या शर्मा' }),
          inviteRow(2, { fullName: 'கவியா' }),
        ])
      ).json,
    );
    expect([...r.values()].every((x) => 'invitationId' in x)).toBe(true);
  });

  it('re-sending a batch is idempotent on (upload, rowNo)', async () => {
    const { h, upload } = await ready();
    const first = results(
      (await send(h, upload, [inviteRow(1), inviteRow(2, { email: 'bad' })])).json,
    );
    const again = results(
      (await send(h, upload, [inviteRow(1), inviteRow(2, { email: 'bad' })])).json,
    );
    expect(again).toEqual(first);
    expect(h.db.tables.invitations).toHaveLength(1);
  });

  it('the path upload must be the body upload, a repeated or missing row number is 400', async () => {
    const { h, upload } = await ready();
    const other = 'f2000000-0000-4000-8000-0000000000ff';
    expect(
      (await h.call('POST', rowsPath(upload), { uploadId: other, rows: [inviteRow(1)] })).status,
    ).toBe(400);
    expect((await send(h, upload, [inviteRow(1), inviteRow(1)])).status).toBe(400);
    expect((await send(h, upload, [{ ...inviteRow(1), rowNo: 0 }])).status).toBe(400);
    expect(h.db.tables.invitations).toEqual([]);
  });

  it('a closed upload is 409 and writes nothing', async () => {
    const { h, upload } = await ready();
    expect(
      (await h.call('POST', `/v1/orgs/${ORG}/drives/${DRIVE}/uploads/${upload}/complete`)).status,
    ).toBe(200);
    expect((await send(h, upload, [inviteRow(1)])).status).toBe(409);
  });
});

describe('under-18 from the file (AT-M2-16, rule 9)', () => {
  it('a `no` row is minor: nothing encrypted, nothing about the person stored, only the row number and reason', async () => {
    const { h, upload } = await ready();
    const res = await send(h, upload, [
      inviteRow(1, { adult18: 'no', fullName: 'Meera Iyer', email: 'meera@example.test' }),
    ]);
    expect(results(res.json).get(1)).toEqual({ rowNo: 1, reason: 'minor', held: false });
    const dump = JSON.stringify(h.db.tables);
    expect(dump).not.toContain('Meera');
    expect(dump).not.toContain('meera@');
    expect(h.db.tables.candidates).toEqual([]);
    expect(h.db.tables.invite_upload_errors).toEqual([
      { org_id: ORG, upload_id: upload, row_no: 1, reason: 'minor', held: false },
    ]);
  });

  it('a `no` row is minor even with other faults (minor is decided first)', () => {
    const [c] = checkRows([inviteRow(1, { adult18: 'no', email: 'bad', extra: 'x' })]);
    expect(c).toEqual({ rowNo: 1, reason: 'minor' });
  });

  it('a refusal-only batch asks for no key at all', async () => {
    const h = await driveHarness({
      backend: { contactKeys: () => Promise.reject(new Error('never asked')) },
    });
    h.seedDrive();
    const upload = await h.openUpload();
    expect((await send(h, upload, [inviteRow(1, { adult18: 'no' })])).status).toBe(200);
  });

  it.each(['dateOfBirth', 'dob', 'birthYear', 'age', 'ageYears', 'yearsOld'])(
    'a %s column refuses the whole batch (M2-6, E21)',
    async (column) => {
      const { h, upload } = await ready();
      const res = await send(h, upload, [inviteRow(1), inviteRow(2, { [column]: '2001-01-01' })]);
      expect(res.status).toBe(400);
      expect(res.text).not.toContain('2001');
      expect(h.db.tables.invitations).toEqual([]);
      expect(h.db.tables.invite_upload_errors).toEqual([]);
    },
  );

  it('blank 18_or_older stores no inviter answer (the candidate declares at the age step, R2-5)', () => {
    const [c] = checkRows([inviteRow(1, { adult18: null })]);
    expect(c && 'row' in c ? c.row.adult : 'refused').toBeNull();
  });
});

describe('no cell value in a log line, an error report or an answer (AT-M2-19, B2-SR-4)', () => {
  const planted = plantedPii(3);
  const row = () =>
    inviteRow(1, { fullName: planted.name, email: planted.email, phone: planted.phone });

  it('a stored batch logs nothing and answers no cell value', async () => {
    const { h, upload } = await ready();
    const res = await send(h, upload, [row()]);
    expect(res.status).toBe(200);
    expect(results(res.json).get(1)).toHaveProperty('invitationId');
    // The leak check itself catches a planted value (guard self-test).
    expect(() => expectNoPii(planted.all, [`x ${planted.phone} y`])).toThrow();
    expect(h.lines).toEqual([]);
    expect(h.reports).toEqual([]);
    expectNoPii(planted.all, [res.text, h.db.tables]);
  });

  it('the key manager down (crypto_unavailable) logs nothing and answers a constant code', async () => {
    const h = await driveHarness({
      backend: { contactKeys: () => Promise.reject(new CryptoUnavailable()) },
    });
    h.seedDrive();
    const upload = await h.openUpload();
    const res = await send(h, upload, [row()]);
    expect(res.status).toBe(503);
    expect(res.json).toEqual({ error: { code: 'crypto_unavailable' } });
    expect(h.lines).toEqual([]);
    expectNoPii(planted.all, [res.text, h.reports]);
  });

  it('a failure carrying the cells in its message is a redacted 500: one log line, no value anywhere', async () => {
    const { h, upload } = await ready();
    h.db.functions.ingest_invite_batch = () => {
      throw new Error(`ingest failed for ${planted.all.join(' ')}`);
    };
    const res = await send(h, upload, [row()]);
    expect(res.status).toBe(500);
    expect(h.lines).toHaveLength(1);
    expect(h.reports).toHaveLength(1);
    expectNoPii(planted.all, [res.text, h.lines, h.reports]);
  });
});
