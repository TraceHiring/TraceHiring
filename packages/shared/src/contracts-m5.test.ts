import { describe, expect, it } from 'vitest';
import { SCORING_JOBS, ScoringQueueMessage } from './contracts-m5.js';
import { SIDE_JOB_NAMES } from './jobs.js';

const id = (n: number): string => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ok = (value: unknown): boolean => ScoringQueueMessage.safeParse(value).success;
const message = (jobKind: string, patch: object = {}) => ({
  ...{ v: 1, jobKind, orgId: id(1), sessionId: id(2), rulesetVersionId: id(3) },
  ...patch,
});
const item = { sessionItemId: id(4) };

describe('ScoringQueueMessage', () => {
  it('a grade names item and pass, a final neither', () => {
    expect(ok(message('grade', { ...item, passNo: 1 }))).toBe(true);
    expect(ok(message('grade', item))).toBe(false);
    expect(ok(message('grade', { passNo: 1 }))).toBe(false);
    expect(ok(message('grade', { ...item, passNo: 4 }))).toBe(false);
    expect(ok(message('scoring_final'))).toBe(true);
    expect(ok(message('scoring_final', item))).toBe(false);
    expect(ok(message('scoring_final', { passNo: 1 }))).toBe(false);
  });

  it('a transcription names its item, and no other job does', () => {
    expect(ok(message('transcribe', { ...item, vendorJobId: id(5) }))).toBe(true);
    expect(ok(message('transcribe'))).toBe(false);
    for (const job of ['scoring_fast', 'probe_check', 'speaking']) {
      expect(ok(message(job)), job).toBe(true);
      expect(ok(message(job, item)), job).toBe(false);
    }
  });

  it('refuses an unknown key and every job of the other side (rule 1)', () => {
    for (const extra of [{ band: 'clear' }, { flags: 1 }, { cause: 'fact' }, { text: 'x' }]) {
      expect(ok(message('scoring_fast', extra))).toBe(false);
    }
    for (const job of SIDE_JOB_NAMES) {
      const mine = (SCORING_JOBS as readonly string[]).includes(job);
      const fits = [{}, item, { ...item, passNo: 1 }].some((patch) => ok(message(job, patch)));
      expect(fits, job).toBe(mine);
    }
  });
});
