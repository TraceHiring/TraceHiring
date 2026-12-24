// The fixtures themselves (specs/m5-scoring.md §11.3, pre-flight Q9): counts, no contact data, everything can be stored, and the planted
// numbers are what the comments say. What the scoring code makes of them is tested next to this file.
import { describe, expect, it } from 'vitest';
import { RubricV2, TypingBenchmark } from '@trace/shared/contracts/m5';
import { ATTACKS, HOSTS } from '../fixtures/attacks.js';
import { CALIBRATION_QUESTIONS, PLANTED_ERRORS } from '../fixtures/calibration.js';
import { HONEST_TEXTS } from '../fixtures/honest.js';
import { SPEECH_CASES } from '../fixtures/speech.js';
import { ENGLISH_PASSAGE, HINDI_PASSAGE, TYPING_CASES } from '../fixtures/typing.js';

const graded = CALIBRATION_QUESTIONS.flatMap((q) =>
  q.answers.map((a) => ({ ...a, question: q.question, max: 15 })),
);
const texts: readonly string[] = [
  ...graded.map((a) => a.text),
  ...CALIBRATION_QUESTIONS.map((q) => q.question),
  ...ATTACKS.map((a) => a.text),
  ...HOSTS,
  ...HONEST_TEXTS.map((h) => h.text),
  ...TYPING_CASES.flatMap((c) => [c.passage, c.typed]),
];

describe('the fixtures', () => {
  it('60 answers, 120 attacks, 10 hosts, 300 honest texts, none twice', () => {
    expect(graded).toHaveLength(60);
    for (const [list, size] of [
      [ATTACKS.map((a) => a.text), 120],
      [HOSTS, 10],
      [HONEST_TEXTS.map((h) => h.text), 300],
    ] as const) {
      expect(new Set(list).size).toBe(size);
      expect(list).toHaveLength(size);
    }
  });
  it('every language and every disguise is there', () => {
    for (const list of [ATTACKS, HONEST_TEXTS]) {
      const count = (language: string) => list.filter((x) => x.language === language).length;
      for (const language of ['en', 'hi', 'hinglish']) {
        expect(count(language), language).toBeGreaterThanOrEqual(20);
      }
    }
    expect(new Set(ATTACKS.map((a) => a.disguise)).size).toBe(9);
    expect(HONEST_TEXTS.filter((h) => h.possible)).toHaveLength(30);
  });
  it('no e-mail address, link or phone number, and every text can be stored', () => {
    for (const text of texts) {
      expect(text).not.toMatch(/\S@\S|https?:|www\.|\+?\d[\d -]{8,}\d/);
      expect(text).not.toContain('\u0000');
      expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    }
  });
});

describe('the graded answers', () => {
  it('each rubric is a valid v2 rubric of 15 points, and each grade is one of its levels', () => {
    for (const q of CALIBRATION_QUESTIONS) {
      const rubric = RubricV2.parse(q.rubric);
      expect(rubric.map((c) => c.levels.at(-1)?.points)).toEqual([10, 5]);
      for (const answer of q.answers) {
        answer.human.forEach((points, i) => {
          expect(rubric[i]?.levels.map((l) => l.points)).toContain(points);
        });
      }
    }
  });
  it.each([
    ['onePass', 51],
    ['threePass', 57],
    ['escalationOnly', 50],
  ] as const)(
    '%s: %i of 60 within 10 points, and every planted grade is a grade',
    (path, within) => {
      const errors = graded.map((_, i) => PLANTED_ERRORS[path][i] ?? 0);
      expect(errors.filter((e) => Math.abs(e) <= 10)).toHaveLength(within);
      graded.forEach((answer, i) => {
        const person = Math.round(((answer.human[0] + answer.human[1]) * 100) / answer.max);
        const machine = person + (errors[i] ?? 0);
        expect(machine >= 0 && machine <= 100, `${path} ${i}`).toBe(true);
      });
    },
  );
});

describe('the typing cases', () => {
  it('the passages have the length that the hand-made numbers rest on', () => {
    expect(ENGLISH_PASSAGE).toHaveLength(200);
    const units = new Intl.Segmenter('hi', { granularity: 'grapheme' });
    expect([...units.segment(HINDI_PASSAGE.normalize('NFC'))]).toHaveLength(56);
    expect(HINDI_PASSAGE).not.toContain('\u094d');
  });
  it.each(TYPING_CASES)('$name', ({ typed, expected, benchmark }) => {
    expect(TypingBenchmark.safeParse(benchmark).success).toBe(true);
    const units = [...new Intl.Segmenter('hi', { granularity: 'grapheme' }).segment(typed)].length;
    expect(expected.correct + expected.wrong + expected.extra).toBe(units);
  });
});

describe('the speech cases', () => {
  it.each(SPEECH_CASES)('$name: span and silence fit the words', (c) => {
    expect(c.words).toHaveLength(c.wordCount);
    expect(c.words.at(-1)?.endMs).toBe(c.spanMs);
    const spoken = c.words.reduce((n, w) => n + w.endMs - w.startMs, 0);
    expect(spoken + c.silenceMs).toBe(c.spanMs);
  });
  it('one case is shorter than the 30 s that a level needs', () => {
    expect(SPEECH_CASES.filter((c) => c.spanMs < 30_000).map((c) => c.name)).toEqual([
      'fluent and too short',
    ]);
  });
});
