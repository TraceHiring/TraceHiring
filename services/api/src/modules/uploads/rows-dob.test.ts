// M2-REV-14 (M2-6, I-M2-9, rule 9): the api refuses a batch with a date-of-birth or age key by the same rule as the
// browser's header check (contracts-m2 isDobOrAgeColumn), so "Age in years" is refused on both sides. The value is
// never read or answered. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { DRIVE, driveHarness, inviteRow, ORG } from '../drives/drives.test-helpers.js';
import { BadBatch, checkRows } from './rows.js';

describe('a date-of-birth or age key refuses the whole batch (M2-REV-14)', () => {
  it.each([
    'Age in years',
    'age_in_years',
    'ageInYears',
    'Age (years)',
    'years old',
    'D.O.B',
    'candidateAge',
    'age_group',
    'dateOfBirth',
    'dob',
    'age',
  ])('%s', (key) => {
    expect(() => checkRows([inviteRow(1), inviteRow(2, { [key]: '24' })])).toThrow(BadBatch);
  });

  it('a key that only contains the letters "age" is an unknown column of that row, not a batch refusal', () => {
    expect(checkRows([inviteRow(1, { manager: 'x' })])).toEqual([
      { rowNo: 1, reason: 'unknown_column' },
    ]);
  });

  it('the route answers 400 and stores nothing for "Age in years"', async () => {
    const h = await driveHarness();
    h.seedDrive();
    const upload = await h.openUpload();
    const res = await h.call('POST', `/v1/orgs/${ORG}/drives/${DRIVE}/uploads/${upload}/rows`, {
      uploadId: upload,
      rows: [inviteRow(1), inviteRow(2, { 'Age in years': '24' })],
    });
    expect(res.status).toBe(400);
    expect(res.text).not.toContain('24');
    expect(h.db.tables.invitations).toEqual([]);
    expect(h.db.tables.invite_upload_errors).toEqual([]);
  });
});
