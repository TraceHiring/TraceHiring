// M2-REV-12 (and CF-R-2): every `time()` of contracts-m2, -d1 and -m1 takes only datetimes Postgres stores as
// timestamptz. zod's z.iso.datetime({ offset: true }) also takes year 0000 and offsets up to ±23:59; Postgres refuses
// year 0 (22008) and offsets from ±16:00 (22009), probed on the local stack (Postgres 17) on 2026-12-10.
import { describe, expect, it } from 'vitest';
import { TestListResponse } from './contracts-d1.js';
import { PageCursor } from './contracts-m1.js';
import { InviteRow, pgTimeInRange, SlotsCreateRequest } from './contracts-m2.js';
import { AuditDetails } from './contracts-tenancy.js';

const OK = [
  '2026-10-17T08:00:00Z',
  '2026-10-17T08:00:00.123456Z',
  '2026-10-17T08:00:00+05:30',
  '2026-10-17T08:00:00+15:59',
  '2026-10-17T08:00:00-15:59',
  '2026-10-17T08:00:00-00:00',
  '0001-01-01T00:00:00Z',
  // db review F1: the UTC instant is what is stored; these stay within 0001-01-01Z .. 9999-12-31T23:59:59.999Z.
  '0001-01-01T00:00:00-01:00',
  '9999-12-31T23:59:59.999Z',
  '9999-12-31T08:00:00+15:59',
];
const REFUSED_BY_POSTGRES = [
  '2026-10-17T08:00:00+16:00',
  '2026-10-17T08:00:00-16:00',
  '2026-10-17T08:00:00+23:59',
  '2026-10-17T08:00:00-23:00',
  '0000-01-01T00:00:00Z',
  '0000-12-31T23:59:59-01:00',
  // db review F1: the literal's year is in range but the UTC instant is not (stored as year 10000, or as 1 BC).
  '9999-12-31T23:59:59-15:59',
  '9999-12-31T23:00:00-01:00',
  '0001-01-01T00:00:00+15:59',
  '0001-01-01T00:59:59+01:00',
  // more than six fraction digits that Postgres rounds up into the year 10000
  '9999-12-31T23:59:59.9999999Z',
];

describe('pgTimeInRange (M2-REV-12)', () => {
  it('takes Z, offsets within ±15:59 and year 0001', () => {
    for (const v of OK) expect(pgTimeInRange(v), v).toBe(true);
  });
  it('refuses year 0000 and offsets from ±16:00 up', () => {
    for (const v of REFUSED_BY_POSTGRES) expect(pgTimeInRange(v), v).toBe(false);
  });
});

const ID = '11111111-1111-4111-8111-111111111111';
/** One schema per contract file whose field is that file's `time()`, and how to wrap a value in it. */
const CASES: [string, (t: string) => boolean][] = [
  [
    'contracts-tenancy AuditDetails staff_grant.create expires_at (sec F3)',
    (t) =>
      AuditDetails['staff_grant.create'].safeParse({ scope: 'support_read', expires_at: t })
        .success,
  ],
  [
    'contracts-m2 SlotsCreateRequest.slots[].startsAt',
    (t) => SlotsCreateRequest.safeParse({ slots: [{ startsAt: t, capacity: 10 }] }).success,
  ],
  [
    'contracts-m2 InviteRow.slotStartsAt',
    (t) =>
      InviteRow.safeParse({
        rowNo: 1,
        fullName: 'Asha Rao',
        email: 'cand1@example.test',
        adult18: 'yes',
        slotStartsAt: t,
      }).success,
  ],
  [
    'contracts-d1 TestListResponse.tests[].createdAt',
    (t) =>
      TestListResponse.safeParse({
        tests: [
          {
            id: ID,
            name: 'Synthetic Test',
            status: 'draft',
            versionNo: 1,
            invitationCount: 0,
            createdAt: t,
          },
        ],
      }).success,
  ],
  [
    'contracts-m1 PageCursor.createdAt',
    (t) => PageCursor.safeParse({ createdAt: t, id: ID }).success,
  ],
];

describe('time() refuses what Postgres refuses, in every contract file (M2-REV-12, CF-R-2)', () => {
  it.each(CASES)('%s', (_name, parses) => {
    for (const v of OK) expect(parses(v), v).toBe(true);
    for (const v of REFUSED_BY_POSTGRES) expect(parses(v), v).toBe(false);
  });
});
