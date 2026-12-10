// Security review F3 (residual of M2-REV-12): the client-decoded keyset cursors of the results list, the reviewer
// queue and the drive lists take only times Postgres stores (pgTimeInRange), so a crafted cursor is a 400 at decode,
// never a 22008/22009 turned into a 5xx. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { TimeIdCursor } from '../drives/common.js';
import { QueueCursor, ResultsCursor } from './results.js';

const ID = '11111111-1111-4111-8111-111111111111';
const OK = ['2026-10-17T08:00:00Z', '2026-10-17T08:00:00.123456+15:59', '0001-01-01T00:00:00Z'];
const REFUSED = [
  '2026-10-17T08:00:00+16:00',
  '2026-10-17T08:00:00-23:59',
  '0000-01-01T00:00:00Z',
  '9999-12-31T23:59:59-15:59',
];

const CASES: [string, (t: string) => boolean][] = [
  [
    'ResultsCursor.submittedAt',
    (t) => ResultsCursor.safeParse({ score: 50, submittedAt: t, reportId: ID }).success,
  ],
  [
    'QueueCursor.submittedAt',
    (t) => QueueCursor.safeParse({ submittedAt: t, reportId: ID }).success,
  ],
  [
    'TimeIdCursor(createdAt).createdAt',
    (t) => TimeIdCursor('createdAt').safeParse({ createdAt: t, id: ID }).success,
  ],
];

describe('cursor times Postgres would refuse are refused at decode (sec F3)', () => {
  it.each(CASES)('%s', (_name, parses) => {
    for (const v of OK) expect(parses(v), v).toBe(true);
    for (const v of REFUSED) expect(parses(v), v).toBe(false);
  });
});
