// What staff reads of M4's results (specs/m4-capture-integrity.md §5.2, §6.5; F-M4-2, A4-36). Synthetic data only.
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  EVIDENCE_STRENGTH_MEANS,
  IntegrityCard,
  IntegrityTimelineRes,
  NOT_EVERY_SIGNAL,
  TIMELINE_KINDS,
  TimelineEntry,
} from './contracts-d1-integrity.js';
import { keysMatching } from './contracts-schema-walk.js';
import { MATCH_KINDS, SIGNAL_KIND_NAMES_V2 } from './signal-catalog.js';

const ok = (schema: z.ZodType, value: unknown): boolean => schema.safeParse(value).success;
const flag = {
  ...{ entryKind: 'flag', signalKind: 'paste', family: 'paste', ruleId: 'D1-PASTE', tier: 'T3' },
  ...{ atMs: 5, count: 1, observed: { len: 9 }, position: 1, flagState: 'pending' },
  signalSeqs: [3],
};
const card = {
  ...{ state: 'ready', band: 'review', evidenceStrength: 0.9, coveragePct: 96.5 },
  ...{ photoMissing: false, reasons: ['A reason.'], flags: [], timeline: [flag] },
  signalsByFamily: [{ family: 'paste', flagCount: 1, contextCount: 0 }],
  ...{ ruleTableVersion: 'm4-v1', engineVersion: 'band-engine-3' },
};
const bare = { ...card, reasons: [], timeline: [], signalsByFamily: [] };

describe('the card for staff without an assignment (F-M4-2)', () => {
  it('has the band and no detail: no count, no entry, no zero', () => {
    expect(ok(IntegrityCard, { ...bare, details: 'assigned_only' })).toBe(true);
    for (const more of [
      { reasons: card.reasons },
      { timeline: card.timeline },
      { signalsByFamily: [{ family: 'paste', flagCount: 0, contextCount: 0 }] },
    ]) {
      expect(ok(IntegrityCard, { ...bare, ...more, details: 'assigned_only' })).toBe(false);
    }
  });
  it('an assigned reader has the details, a true zero included, and nothing says otherwise', () => {
    expect(IntegrityCard.parse(card)).toEqual(card);
    expect(ok(IntegrityCard, bare)).toBe(true);
    expect(ok(IntegrityCard, { ...bare, details: 'all' })).toBe(false);
  });
});

// R1: a suppressed family counts as present, so the number may not claim that everything was watched.
describe('the words beside every result', () => {
  it('evidence strength is what has arrived of what was expected, never what was watched', () => {
    expect(EVIDENCE_STRENGTH_MEANS).toBe(
      'Evidence strength is how much of the data that this test expected has arrived.',
    );
  });
  it('one neutral sentence in both languages; it names no signal, no person and no reason', () => {
    expect(NOT_EVERY_SIGNAL.en).toBe(
      'Not every signal is collected in every test. The report never says why.',
    );
    expect(NOT_EVERY_SIGNAL.hi).toBe(
      'हर टेस्ट में हर संकेत दर्ज नहीं किया जाता। रिपोर्ट कभी नहीं बताती कि ऐसा क्यों है।',
    );
  });
});

const entry = {
  ...{ position: 1, entryKind: 'context', signalKind: 'help_windows', family: null },
  ...{ ruleId: null, tier: null, severity: null, item: null, atMs: 0, count: 3 },
  ...{ observed: { durationMs: 240_000 }, note: 'help_open' },
};
const match = {
  ...{ position: 2, entryKind: 'flag', signalKind: 'matched_submission', family: 'match' },
  ...{ ruleId: 'M4-MATCH', tier: 'T1', severity: null, item: null, atMs: 0, count: 1 },
  ...{ observed: {}, note: null },
};

describe('the timeline', () => {
  it('knows every stored kind, the four of a match under one name', () => {
    const kinds = SIGNAL_KIND_NAMES_V2.filter((k) => !MATCH_KINDS.some((m) => m === k));
    expect([...TIMELINE_KINDS].sort()).toEqual([...kinds, 'matched_submission'].sort());
    for (const k of MATCH_KINDS) expect(ok(TimelineEntry, { ...entry, signalKind: k })).toBe(false);
  });

  it('a match tells nothing that would tell the four kinds, or two people, apart (rule 5)', () => {
    expect(TimelineEntry.parse(match)).toEqual(match);
    const context = { ...match, entryKind: 'context', ruleId: null, tier: null };
    expect(ok(TimelineEntry, context)).toBe(true);
    for (const more of [
      ...[{ item: 2 }, { severity: 'hard' }, { count: 2 }, { atMs: 1 }, { note: 'connectivity' }],
      ...[{ ruleId: 'M4-SIMILAR' }, { ruleId: 'M4-STREAM' }, { tier: 'T3' }, { family: 'replay' }],
      ...[{ observed: { count: 2 } }, { otherSession: 'x' }, { ratio: 700 }],
    ]) {
      expect(ok(TimelineEntry, { ...match, ...more }), JSON.stringify(more)).toBe(false);
    }
  });

  it('a flag has its rule, tier, severity and family; context has none of the first three', () => {
    const pasted = {
      ...{ ...entry, entryKind: 'flag', signalKind: 'paste', family: 'paste', note: null },
      ...{ ruleId: 'M4-PASTE', tier: 'T3', severity: 'medium', item: 2, observed: { len: 9 } },
    };
    expect(ok(TimelineEntry, pasted)).toBe(true);
    for (const key of ['ruleId', 'tier', 'severity', 'family']) {
      expect(ok(TimelineEntry, { ...pasted, [key]: null }), key).toBe(false);
    }
    expect(ok(TimelineEntry, { ...entry, tier: 'T3' })).toBe(false);
  });

  it('has pages of 200, names no time of the revision, no result and no other person', () => {
    const page = { revision: 1, entries: Array(200).fill(entry), nextAfter: 200 };
    expect(ok(IntegrityTimelineRes, page)).toBe(true);
    expect(ok(IntegrityTimelineRes, { ...page, entries: Array(201).fill(entry) })).toBe(false);
    const never =
      /score|quality|cutoff|session|candidate|counter|other|computed|created|usable|applicable/i;
    expect(keysMatching(IntegrityTimelineRes, never)).toEqual([]);
  });
});
