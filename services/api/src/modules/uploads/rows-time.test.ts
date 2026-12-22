// M2-REV-12: a slot time zod would take but Postgres refuses (an offset of ±16:00 or more, year 0000) is that row's
// `bad_slot`, answered by the api; it never reaches ingest_invite_batch, where it would roll back the whole batch as a
// 400 (the function's 22023 "a row field has the wrong type"). Synthetic data only.
import { InviteBatchResponse } from '@trace/shared/contracts/m2';
import { describe, expect, it } from 'vitest';
import { DRIVE, driveHarness, inviteRow, ORG } from '../drives/drives.test-helpers.js';
import { checkRows } from './rows.js';

const OUT_OF_RANGE = [
  '2026-12-20T10:00:00+16:00',
  '2026-12-20T10:00:00-23:59',
  '0000-12-20T10:00:00Z',
  // db review F1: stored as the year 10000
  '9999-12-31T23:59:59-15:59',
];

describe('a slot time Postgres refuses is a per-row bad_slot (M2-REV-12)', () => {
  it.each(OUT_OF_RANGE)('%s is bad_slot, answered locally', (slotStartsAt) => {
    expect(checkRows([inviteRow(1, { slotStartsAt })])).toEqual([
      { rowNo: 1, reason: 'bad_slot', local: true },
    ]);
  });

  it('an offset within ±15:59 is still read as a slot time', () => {
    const [c] = checkRows([inviteRow(1, { slotStartsAt: '2026-12-20T10:00:00+15:59' })]);
    expect(c && 'row' in c ? c.row.slotStartsAt : c).toBe('2026-12-20T10:00:00+15:59');
  });

  it('one such row in a batch leaves the other rows invited (200, not a whole-batch 400)', async () => {
    const h = await driveHarness();
    h.seedDrive();
    const upload = await h.openUpload();
    const res = await h.call('POST', `/v1/orgs/${ORG}/drives/${DRIVE}/uploads/${upload}/rows`, {
      uploadId: upload,
      rows: [inviteRow(1), inviteRow(2, { slotStartsAt: '2026-12-20T10:00:00+16:00' })],
    });
    expect(res.status).toBe(200);
    const results = InviteBatchResponse.parse(res.json).results;
    expect(results.map((r) => ('reason' in r ? r.reason : 'invited'))).toEqual([
      'invited',
      'bad_slot',
    ]);
    expect(res.text).not.toContain('+16:00');
  });
});
