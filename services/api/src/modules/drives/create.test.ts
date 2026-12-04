// AT-M2-06 (api half; ABH-15 configurable per drive) and the drive / slot routes (specs/m2-scheduling-invites.md §4,
// §5, §6.1, M2-8, M2-13, M2-17): 0-4 distinct reminder offsets of 15 minutes to 7 days, stored as the drive's
// intervals so the planner follows them; a drive starts as a draft; publish, close and cancel move it forward only and
// answer 409 otherwise; the pool refusal of a scheduled drive is 422 pool_too_small; slots by list or generator; staff
// only (a reviewer is 404, a recruiter by password at aal1 is 403). Synthetic data only.
import { DriveDetail, DriveListResponse, SlotsCreateResponse } from '@trace/shared/contracts/m2';
import { describe, expect, it } from 'vitest';
import { RestError } from '../tests/org-context.js';
import { DRIVE, driveHarness, ORG, TEST, TV } from './drives.test-helpers.js';

const create = (patch: Record<string, unknown> = {}) => ({
  name: 'Synthetic campus drive',
  testId: TEST,
  defaultTestVersionId: TV,
  mode: 'scheduled',
  opensAt: '2026-11-01T00:00:00.000Z',
  deadlineAt: '2026-11-30T00:00:00.000Z',
  reminderOffsetsMinutes: [1440, 60],
  selfRescheduleAllowed: true,
  labMode: false,
  ...patch,
});
const drivesPath = `/v1/orgs/${ORG}/drives`;

describe('POST …/drives (AT-M2-06)', () => {
  it('creates a draft with the drive’s reminder offsets stored as intervals (the planner reads them)', async () => {
    const h = await driveHarness();
    const res = await h.call('POST', drivesPath, create());
    expect(res.status).toBe(201);
    const drive = DriveDetail.parse(res.json);
    expect(drive).toMatchObject({
      status: 'draft',
      mode: 'scheduled',
      reminderOffsetsMinutes: [1440, 60],
      minPoolRatio: 12.5,
    });
    const stored = h.db.tables.drives?.[0];
    expect(stored?.reminder_offsets).toEqual(['24:00:00', '01:00:00']);
    expect(stored?.status).toBe('draft');
  });

  it.each([
    [[], 201],
    [[15, 30, 60, 10080], 201],
    [[14], 400],
    [[10081], 400],
    [[60, 60], 400],
    [[15, 30, 60, 120, 240], 400],
    [[60.5], 400],
  ])('offsets %j → %i', async (offsets, status) => {
    const h = await driveHarness();
    expect(
      (await h.call('POST', drivesPath, create({ reminderOffsetsMinutes: offsets }))).status,
    ).toBe(status);
  });

  it('a deadline before the opening, an unknown key or another org’s test is refused', async () => {
    const h = await driveHarness();
    expect(
      (await h.call('POST', drivesPath, create({ deadlineAt: '2026-10-01T00:00:00.000Z' }))).status,
    ).toBe(400);
    expect((await h.call('POST', drivesPath, create({ status: 'scheduled' }))).status).toBe(400);
    expect(
      (await h.call('POST', drivesPath, create({ testId: 'c2000000-0000-4000-8000-0000000000ff' })))
        .status,
    ).toBe(404);
    expect(h.db.tables.drives).toEqual([]);
  });

  it('a reviewer is 404 and a privileged member at aal1 is 403; nothing is written', async () => {
    const reviewer = await driveHarness({ persona: 'reviewer' });
    expect((await reviewer.call('POST', drivesPath, create())).status).toBe(404);
    const admin = await driveHarness({ persona: 'admin', aal: 'aal1' });
    const res = await admin.call('POST', drivesPath, create());
    expect(res.status).toBe(403);
    expect(res.json).toEqual({ error: { code: 'aal2_required' } });
    expect(admin.db.tables.drives).toEqual([]);
  });
});

describe('drive transitions (§4)', () => {
  it('publish draft → scheduled; close scheduled → closed; anything else is 409', async () => {
    const h = await driveHarness();
    h.seedDrive('draft');
    const pub = await h.call('POST', `${drivesPath}/${DRIVE}/publish`);
    expect(pub.status).toBe(200);
    expect(DriveDetail.parse(pub.json).status).toBe('scheduled');
    expect((await h.call('POST', `${drivesPath}/${DRIVE}/publish`)).status).toBe(409);
    expect(
      DriveDetail.parse((await h.call('POST', `${drivesPath}/${DRIVE}/close`)).json).status,
    ).toBe('closed');
    expect((await h.call('POST', `${drivesPath}/${DRIVE}/cancel`)).status).toBe(409);
  });

  it('the pool guard refusing a scheduled drive is 422 pool_too_small (M2-17)', async () => {
    const h = await driveHarness();
    h.seedDrive('draft');
    h.db.failNext('update', 'drives', new RestError(403, '42501', 'drive_pool_ratio'));
    const res = await h.call('POST', `${drivesPath}/${DRIVE}/publish`);
    expect(res.status).toBe(422);
    expect(res.json).toEqual({ error: { code: 'pool_too_small' } });
  });

  it('cancel changes no invitation (R5-13, E24)', async () => {
    const h = await driveHarness();
    h.seedDrive('scheduled');
    h.db.tables.invitations?.push({ id: h.newId(), org_id: ORG, drive_id: DRIVE, status: 'sent' });
    expect((await h.call('POST', `${drivesPath}/${DRIVE}/cancel`)).status).toBe(200);
    expect(h.db.tables.invitations?.[0]?.status).toBe('sent');
  });

  it('lists drives newest first with nextCursor', async () => {
    const h = await driveHarness();
    for (let i = 0; i < 3; i += 1) await h.call('POST', drivesPath, create({ name: `Drive ${i}` }));
    const res = await h.call('GET', drivesPath);
    const list = DriveListResponse.parse(res.json);
    expect(list.drives.map((d) => d.name)).toEqual(['Drive 2', 'Drive 1', 'Drive 0']);
    expect(list.nextCursor).toBeNull();
  });
});

describe('slots (§5 SlotsCreateRequest)', () => {
  it('creates slots from a generator in start order; staff see booked and capacity', async () => {
    const h = await driveHarness();
    h.seedDrive('draft', 0);
    const res = await h.call('POST', `${drivesPath}/${DRIVE}/slots`, {
      generator: {
        firstStartsAt: '2026-11-02T04:30:00.000Z',
        count: 3,
        intervalMinutes: 60,
        capacity: 50,
      },
    });
    expect(res.status).toBe(201);
    const slots = SlotsCreateResponse.parse(res.json).slots;
    expect(slots.map((s) => s.startsAt)).toEqual([
      '2026-11-02T04:30:00.000Z',
      '2026-11-02T05:30:00.000Z',
      '2026-11-02T06:30:00.000Z',
    ]);
    expect(slots.every((s) => s.capacity === 50 && s.booked === 0)).toBe(true);
  });

  it('two slots at the same time are 400; an open-window drive takes no slot (409)', async () => {
    const h = await driveHarness();
    h.seedDrive('draft', 0);
    const at = '2026-11-02T04:30:00.000Z';
    expect(
      (
        await h.call('POST', `${drivesPath}/${DRIVE}/slots`, {
          slots: [
            { startsAt: at, capacity: 5 },
            { startsAt: at, capacity: 5 },
          ],
        })
      ).status,
    ).toBe(400);
    const ow = await driveHarness();
    ow.seedDrive('draft', 0, 'open_window');
    expect(
      (
        await ow.call('POST', `${drivesPath}/${DRIVE}/slots`, {
          slots: [{ startsAt: at, capacity: 5 }],
        })
      ).status,
    ).toBe(409);
  });
});
