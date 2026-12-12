// pgTimeInRange: the ISO datetimes zod accepts that Postgres refuses as timestamptz text (CF-SEC-1, CF-DB-1).
import { describe, expect, it } from 'vitest';
import { pgTimeInRange } from './pg-time.js';

describe('pgTimeInRange', () => {
  it('takes Z, offsets within ±15:59 and year 0001', () => {
    for (const ok of [
      '2026-10-17T08:00:00.123456Z',
      '2026-10-17T08:00:00Z',
      '2026-10-17T08:00:00.123456+05:30',
      '2026-10-17T08:00:00.123456+15:59',
      '2026-10-17T08:00:00.123456-15:59',
      '2026-10-17T08:00:00-00:00',
      '0001-01-01T00:00:00.000000Z',
    ]) {
      expect(pgTimeInRange(ok), ok).toBe(true);
    }
  });

  it('refuses year 0000 and offsets from ±16:00 up', () => {
    for (const bad of [
      '0000-01-01T00:00:00.000000Z',
      '0000-06-01T00:00:00+05:30',
      '2026-10-17T08:00:00.123456+16:00',
      '2026-10-17T08:00:00.123456-16:00',
      '2026-10-17T08:00:00-23:59',
      '2026-10-17T08:00:00+23:00',
    ]) {
      expect(pgTimeInRange(bad), bad).toBe(false);
    }
  });
});
