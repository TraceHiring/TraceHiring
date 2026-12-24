import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  JOB_NAMES,
  SIDE_JOB_NAMES,
  jobKey,
  sideJobKey,
  type EvidenceReader,
  type SqlTx,
} from './jobs.js';

const SESSION = '11111111-1111-4111-8111-111111111111';
const RULESET = '22222222-2222-4222-8222-222222222222';

describe('jobKey (spec d1 §5.1, L-6, L-20)', () => {
  it('is session:job:ruleset for each of the three jobs', () => {
    expect(JOB_NAMES).toEqual(['session_mirror', 'quality_score', 'integrity_band']);
    for (const job of JOB_NAMES) {
      expect(jobKey(SESSION, job, RULESET)).toBe(`${SESSION}:${job}:${RULESET}`);
    }
  });

  it('refuses ids that are not lower-case uuids', () => {
    expect(() => jobKey('not-a-uuid', 'quality_score', RULESET)).toThrow('bad_job_key');
    expect(() => jobKey(SESSION, 'quality_score', 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA')).toThrow(
      'bad_job_key',
    );
  });

  it('refuses an unknown job name', () => {
    // @ts-expect-error not a job name
    expect(() => jobKey(SESSION, 'other', RULESET)).toThrow('bad_job_key');
  });
});

describe('sideJobKey (M4 spec §12.2)', () => {
  const ITEM = '33333333-3333-4333-8333-333333333333';
  it('is session:job:version and what tells two runs apart', () => {
    expect(sideJobKey(SESSION, 'scoring_fast', 'm5-scoring-v1')).toBe(
      `${SESSION}:scoring_fast:m5-scoring-v1`,
    );
    expect(sideJobKey(SESSION, 'grade', 'm5-scoring-v1', ITEM, 2)).toBe(
      `${SESSION}:grade:m5-scoring-v1:${ITEM}:2`,
    );
    expect(sideJobKey(SESSION, 'integrity_band', RULESET, 'r2')).toBe(
      `${SESSION}:integrity_band:${RULESET}:r2`,
    );
  });

  it('refuses every part that is no uuid, version name, revision or whole number', () => {
    for (const bad of [
      '',
      'A sentence',
      'm5-scoring',
      'r0',
      '01',
      '-1',
      '1.5',
      'a:b-v1',
      `${ITEM} `,
    ]) {
      expect(() => sideJobKey(SESSION, 'grade', 'm5-scoring-v1', bad), bad).toThrow('bad_job_key');
      expect(() => sideJobKey(SESSION, 'grade', bad), bad).toThrow('bad_job_key');
    }
    expect(() => sideJobKey('not-a-uuid', 'grade', 'm5-scoring-v1')).toThrow('bad_job_key');
    // @ts-expect-error a job of the mirror consumer has the old key
    expect(() => sideJobKey(SESSION, 'quality_score', 'm5-scoring-v1')).toThrow('bad_job_key');
  });

  it('shares no name with the three jobs of before, whose stored keys stay as they are', () => {
    expect(SIDE_JOB_NAMES.filter((job) => (JOB_NAMES as readonly string[]).includes(job))).toEqual(
      [],
    );
    expect(new Set(SIDE_JOB_NAMES).size).toBe(9);
  });
});

describe('injected interfaces', () => {
  it('SqlTx takes constant text and bound parameters only', () => {
    expectTypeOf<SqlTx['query']>().parameter(0).toEqualTypeOf<string>();
    expectTypeOf<Parameters<SqlTx['query']>[1]>().toEqualTypeOf<
      readonly (string | number | boolean | null)[] | undefined
    >();
  });

  it('EvidenceReader is read-only (get and head)', () => {
    expectTypeOf<keyof EvidenceReader>().toEqualTypeOf<'get' | 'head'>();
  });
});
