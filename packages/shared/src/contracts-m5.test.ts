import { describe, expect, it } from 'vitest';
import {
  FollowUps,
  GraderConfig,
  RubricDetail,
  RubricReviewRequest,
  RubricV2,
  SCORING_JOBS,
  ScoringQueueMessage,
  SpeakingCard,
  TYPING_ITEM_LIMITS,
  TypingBenchmark,
  TypingResult,
} from './contracts-m5.js';
import { schemaKeys } from './contracts-schema-walk.js';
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

const criterion = (patch: object = {}) => ({
  id: 'clarity',
  label: 'Clear next step',
  levels: [
    { points: 0, text: 'No next step.' },
    { points: 6, text: 'A next step, without a time.' },
    { points: 10, text: 'A next step and a time.' },
  ],
  examples: [{ points: 10, text: 'I will call you back by 5 pm today.' }],
  ...patch,
});
const rubricOk = (...rows: unknown[]): boolean => RubricV2.safeParse(rows).success;

describe('RubricV2 (M5-18)', () => {
  it('takes levels, examples and optional keywords, and gives them back unchanged', () => {
    const rows = [
      criterion(),
      criterion({ id: 'tone', examples: [], keywords: ['धन्यवाद', 'so'] }),
    ];
    expect(RubricV2.parse(rows)).toEqual(rows);
  });
  it.each([
    ['one level', { levels: [{ points: 0, text: 'x' }] }],
    ['six levels', { levels: [0, 1, 2, 3, 4, 5].map((points) => ({ points, text: 'x' })) }],
    ['no level with 0 points', { levels: [1, 2].map((points) => ({ points, text: 'x' })) }],
    [
      'two levels with equal points',
      { levels: [0, 5, 5].map((points) => ({ points, text: 'x' })) },
    ],
    ['falling points', { levels: [0, 5, 3].map((points) => ({ points, text: 'x' })) }],
    ['half points', { levels: [0, 1.5].map((points) => ({ points, text: 'x' })) }],
    ['a level without words', { levels: [0, 5].map((points) => ({ points, text: '  ' })) }],
    ['four examples', { examples: [1, 2, 3, 4].map((points) => ({ points, text: 'x' })) }],
    ['an example above the last level', { examples: [{ points: 11, text: 'x' }] }],
    ['a keyword without a letter', { keywords: ['--'] }],
    ['an unknown key', { anchors: ['x'] }],
    ['a lone surrogate', { label: 'x\uD800' }],
    ['an id with a space', { id: 'a b' }],
  ])('refuses %s', (_name, patch) => {
    expect(rubricOk(criterion())).toBe(true);
    expect(rubricOk(criterion(patch))).toBe(false);
  });
  it('refuses no criterion, nine, and two with one id', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => criterion({ id: `c${i}` }));
    expect(rubricOk()).toBe(false);
    expect(rubricOk(...many(8))).toBe(true);
    expect(rubricOk(...many(9))).toBe(false);
    expect(rubricOk(criterion(), criterion())).toBe(false);
  });
  it('says itself that a rubric is too long to be stored, counted in octets', () => {
    const long = (letter: string) =>
      Array.from({ length: 5 }, (_, i) =>
        criterion({
          id: `c${i}`,
          examples: [],
          levels: [0, 1, 2, 3, 4].map((points) => ({ points, text: letter.repeat(260) })),
        }),
      );
    expect(rubricOk(...long('a'))).toBe(true);
    expect(rubricOk(...long('क'))).toBe(false);
  });
});

describe('the rubric routes (A5-9)', () => {
  const detail = {
    rubricVersionId: id(1),
    rubricKey: 'support-reply',
    versionNo: 1,
    status: 'draft',
    gradable: true,
    createdAt: '2026-12-24T06:00:00Z',
    criteria: [criterion()],
    createdBy: id(2),
    approvedBy: null,
    approvedAt: null,
  };
  const fits = (patch: object) => RubricDetail.safeParse({ ...detail, ...patch }).success;
  it('a draft names no approver; an old row is approved without one', () => {
    const approver = { approvedBy: id(3), approvedAt: '2026-12-24T07:00:00Z' };
    expect(fits({})).toBe(true);
    expect(fits(approver)).toBe(false);
    expect(fits({ status: 'approved', ...approver })).toBe(true);
    expect(fits({ status: 'approved', criteria: null, gradable: false })).toBe(true);
    expect(fits({ status: 'approved', approvedBy: id(3) })).toBe(false);
  });
  it('a review can only approve', () => {
    expect(RubricReviewRequest.safeParse({ approve: true }).success).toBe(true);
    expect(RubricReviewRequest.safeParse({ approve: false }).success).toBe(false);
  });
});

describe('typing and follow-ups', () => {
  it('the benchmark is what private.typing_benchmark_valid accepts', () => {
    const base = { floorWpm: 15, targetWpm: 35, minAccuracyPermille: 900 };
    const fits = (patch: object) => TypingBenchmark.safeParse({ ...base, ...patch }).success;
    expect(TYPING_ITEM_LIMITS.benchmark).toEqual(base);
    expect(fits({})).toBe(true);
    expect(fits({ floorWpm: 0, targetWpm: 1, minAccuracyPermille: 1 })).toBe(true);
    for (const bad of [
      { floorWpm: 35 },
      { floorWpm: -1 },
      { targetWpm: 301 },
      { minAccuracyPermille: 0 },
      { minAccuracyPermille: 1001 },
      { floorWpm: 15.5 },
      { more: 1 },
    ]) {
      expect(fits(bad), JSON.stringify(bad)).toBe(false);
    }
  });
  it('three to ten follow-up questions with words in them', () => {
    const list = (n: number, text = 'Why?') => Array.from({ length: n }, () => text);
    const fits = (value: unknown) => FollowUps.safeParse(value).success;
    expect([2, 3, 10, 11].map((n) => fits(list(n)))).toEqual([false, true, true, false]);
    expect(fits(list(3, ' '))).toBe(false);
    expect(fits(list(3, 'x'.repeat(301)))).toBe(false);
  });
});

describe('GraderConfig (M5-6, M5-7, F-M5-1)', () => {
  const price = { inputPaise: 1, outputPaise: 5 };
  const config = (kind: string, first: string, escalation: string) => ({
    id: id(1),
    kind,
    first: { modelId: first, effort: 'low' },
    escalation: { modelId: escalation, effort: 'medium' },
    promptVersion: 'grade-v1',
    adapterVersion: 'bedrock-1',
    prices: { first: price, escalation: price },
  });
  const fits = (...args: [string, string, string]) =>
    GraderConfig.safeParse(config(...args)).success;
  const haiku = 'in.anthropic.claude-haiku-5-5';
  const sonnet = 'in.anthropic.claude-sonnet-5-6';
  it('a real config names models of the India profile only, a mock none', () => {
    expect(fits('bedrock', haiku, sonnet)).toBe(true);
    expect(fits('mock', 'mock-a', 'mock-b')).toBe(true);
    for (const other of ['global.anthropic.x', 'apac.anthropic.x', 'anthropic.x', 'mock-a']) {
      expect(fits('bedrock', haiku, other), other).toBe(false);
      expect(fits('bedrock', other, sonnet), other).toBe(false);
    }
    expect(fits('mock', haiku, 'mock-b')).toBe(false);
  });
});

// Rule 1 and I-M5-1: nothing that scoring takes in or hands on names the other side, or why something was not assessed.
describe('the contracts of scoring name no integrity value, accommodation or cause', () => {
  it.each([
    ['ScoringQueueMessage', ScoringQueueMessage],
    ['RubricV2', RubricV2],
    ['TypingBenchmark', TypingBenchmark],
    ['TypingResult', TypingResult],
    ['GraderConfig', GraderConfig],
    ['SpeakingCard', SpeakingCard],
  ])('%s', (_name, schema) => {
    const keys = schemaKeys(schema);
    expect(keys.length).toBeGreaterThan(2);
    expect(
      keys.filter((key) =>
        /band|flag|signal|integrity|coverage|accommodat|assistive|cause|reason|retake/i.test(key),
      ),
    ).toEqual([]);
  });
});
