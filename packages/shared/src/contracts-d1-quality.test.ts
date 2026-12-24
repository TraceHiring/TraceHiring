// The states of an Answer Quality result that M5 adds (specs/m5-scoring.md §4.1; rulings A5-22, A5-35, A5-37): on a row of the
// results list and the review queue, and on the quality card.
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  QualityCard,
  QualityProgress,
  RESULT_TEXT,
  readyMarks,
  resultQuality,
} from './contracts-d1-quality.js';

const listed = resultQuality();
const row = { state: 'ready', score: 72, belowCutoff: false };
const card = {
  state: 'ready',
  score: 72,
  sections: [
    {
      sectionId: '00000000-0000-4000-8000-000000000004',
      name: 'Part A',
      weight: 1,
      scoreHundredths: 7200,
    },
  ],
  graderModelId: 'mock-grader-v1',
  rubricVersion: 'rubric-v1',
  scoringVersion: 'd1-scoring-v1',
};
const ok = (schema: z.ZodType, value: unknown): boolean => schema.safeParse(value).success;
const both: [string, z.ZodType, object][] = [
  ['a row of the lists', listed, row],
  ['the quality card', QualityCard, card],
];

describe.each(both)('the states of %s', (_name, schema, ready) => {
  it('a result stored before M5 parses, and nothing is added to it', () => {
    expect(schema.parse(ready)).toEqual(ready);
    for (const old of [{ state: 'pending' }, { state: 'not_scored', reason: 'voice_answers' }]) {
      expect(schema.parse(old)).toEqual(old);
    }
  });

  it.each(['needs_attention', 'not_scorable'])('%s is a state without a score or a cause', (s) => {
    expect(schema.parse({ state: s })).toEqual({ state: s });
    for (const more of [
      { score: 0 },
      { belowCutoff: true },
      { reason: 'voice_answers' },
      { partial: true },
      { calibrated: false },
    ]) {
      expect(ok(schema, { state: s, ...more }), JSON.stringify(more)).toBe(false);
    }
  });

  it('ready may say partial and calibrated, each true or false', () => {
    for (const partial of [true, false]) {
      for (const calibrated of [true, false]) {
        const value = { ...ready, partial, calibrated };
        expect(schema.parse(value)).toEqual(value);
      }
    }
    for (const bad of [null, 'yes', 1]) {
      expect(ok(schema, { ...ready, partial: bad }), `partial ${String(bad)}`).toBe(false);
      expect(ok(schema, { ...ready, calibrated: bad }), `calibrated ${String(bad)}`).toBe(false);
    }
  });

  it('only a ready result says partial or calibrated', () => {
    expect(ok(schema, { state: 'pending', partial: false })).toBe(false);
    expect(ok(schema, { state: 'pending', calibrated: true })).toBe(false);
  });

  // An absent field must never hide the fact, so the reader has to see that one of the two is missing.
  it('ready with only one of the two parses: readyMarks refuses it', () => {
    expect(ok(schema, { ...ready, partial: true })).toBe(true);
    expect(ok(schema, { ...ready, calibrated: false })).toBe(true);
  });
});

describe('the progress of the sections while there is no total (M5-2)', () => {
  const section = {
    sectionId: '00000000-0000-4000-8000-000000000004',
    name: 'Part A',
    state: 'ready',
    scoreHundredths: 8000,
  };
  const grading = { ...section, state: 'grading', scoreHundredths: null };
  it('pending and needs_attention may name each section, the other states and the lists never', () => {
    for (const state of ['pending', 'needs_attention']) {
      const value = { state, progress: [section, grading] };
      expect(QualityCard.parse(value)).toEqual(value);
      expect(ok(listed, value), state).toBe(false);
    }
    expect(ok(QualityCard, { state: 'not_scorable', progress: [section] })).toBe(false);
    expect(ok(QualityCard, { ...card, progress: [section] })).toBe(false);
  });
  it('a section that is not ready has no score, and there is no total anywhere', () => {
    for (const state of ['grading', 'needs_attention', 'not_scorable']) {
      expect(ok(QualityProgress, { ...grading, state }), state).toBe(true);
      expect(ok(QualityProgress, { ...section, state }), state).toBe(false);
    }
    // A machine-graded section is ready without showing its number before the total.
    expect(ok(QualityProgress, { ...section, scoreHundredths: null })).toBe(true);
    expect(ok(QualityCard, { state: 'pending', progress: [section], score: 70 })).toBe(false);
  });
  it('a ready card may count the questions', () => {
    const value = { ...card, partial: true, calibrated: true, itemsAssessed: 5, itemsPlanned: 6 };
    expect(QualityCard.parse(value)).toEqual(value);
  });
});

describe('readyMarks', () => {
  it('both absent: a result from before M5, no mark', () => {
    expect(readyMarks({})).toEqual([]);
  });

  it('both there: one text for each mark that applies, in a fixed order', () => {
    expect(readyMarks({ partial: false, calibrated: true })).toEqual([]);
    expect(readyMarks({ partial: true, calibrated: true })).toEqual([RESULT_TEXT.partial]);
    expect(readyMarks({ partial: false, calibrated: false })).toEqual([RESULT_TEXT.notCalibrated]);
    expect(readyMarks({ partial: true, calibrated: false })).toEqual([
      RESULT_TEXT.partial,
      RESULT_TEXT.notCalibrated,
    ]);
  });

  it('only one of the two: null, so the screen shows no score', () => {
    for (const value of [true, false]) {
      expect(readyMarks({ partial: value }), `partial ${value}`).toBeNull();
      expect(readyMarks({ calibrated: value }), `calibrated ${value}`).toBeNull();
      expect(readyMarks({ partial: value, calibrated: undefined })).toBeNull();
    }
  });
});

describe('RESULT_TEXT', () => {
  it('each new state and field has its text', () => {
    expect(RESULT_TEXT).toEqual({
      needs_attention: 'Score not available yet: a person needs to grade part of this test',
      not_scorable: 'No part of this test could be scored',
      partial: 'Partial: not every question could be assessed',
      notCalibrated: 'Not calibrated',
      couldNotLoad: 'This result could not be loaded',
    });
  });

  // Rules 1, 2 and 5: the same words for every cause.
  it('no text names a cause, an accommodation, integrity or a withdrawal', () => {
    for (const text of Object.values(RESULT_TEXT)) {
      expect(text).not.toMatch(
        /accommodat|assistive|disab|microphone|\bmic\b|voice|spoken|typing|technical|noise|silen|integrity|signal|flag|band|cheat|suspic|instruction|withdr|reject|fail/i,
      );
    }
  });
});
