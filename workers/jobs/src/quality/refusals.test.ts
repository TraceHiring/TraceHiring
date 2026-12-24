// What the quality stage refuses to score (specs/d1-demo-slice.md §5.4, D1-8; m1-test-authoring.md R5-19, R5-59 a): a row that
// is missing, or of another shape than the test was published with, ends the stage with its constant code, and no score, run,
// card or key is stored. A score made up from half of a test would look like any other. Found by the coverage list
// (M3A-REV-10). Synthetic data only.
import { MockLlmGrader, type LlmGrader } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { inTx, qualityHandlers, table, type FakeDb, type Handler } from './fake-db.test-helpers.js';
import { runQuality } from './handler.js';
import {
  checkServedLayout,
  QUALITY_LAYOUT_CODES,
  type LayoutMessage,
} from '@trace/shared/session-layout';
import { computeAnswerQuality, meetsCutoff, type ScoreInput } from './score.js';
import { SQL } from './store.js';
import { planScoredItems } from './v2.js';
import { rubricSnapshot } from './written.js';
import { Q2, qualityWorldV2 } from './world-v2.test-helpers.js';
import { IDS, qualityWorld } from './world.test-helpers.js';

type Message = Parameters<typeof runQuality>[0];
const mock = new MockLlmGrader();

/** The error of a run, or null; what the stage stored is still to be looked at. */
const failure = async (
  { db, message }: { db: FakeDb; message: Message },
  handlers: Record<string, Handler> = {},
  grader: LlmGrader = mock,
): Promise<(Error & { code?: unknown }) | null> => {
  try {
    await inTx(db, message.orgId, { ...qualityHandlers, ...handlers }, (tx) =>
      runQuality(message, { tx, grader }),
    );
    return null;
  } catch (err) {
    return err as Error;
  }
};
const expectNothing = (db: FakeDb) => {
  for (const name of ['scores', 'quality_cards', 'grader_runs', 'idempotency_keys']) {
    expect([name, table(db, name)]).toEqual([name, []]);
  }
};
const rowOf = (db: FakeDb, name: string, id: string) => {
  const row = table(db, name).find((r) => r['id'] === id || r['session_item_id'] === id);
  if (row === undefined) throw new Error(`no row in ${name}`);
  return row;
};
const drop = (db: FakeDb, name: string, id: string) => {
  db.tables[name] = table(db, name).filter((r) => r['id'] !== id);
};

describe('a test that is not as it was published', () => {
  it.each<[string, string, (db: FakeDb) => void]>([
    ['no version', 'quality_no_cutoff', (db) => drop(db, 'test_versions', IDS.testVersion)],
    [
      'a version without a cutoff (L-15)',
      'quality_no_cutoff',
      (db) => (rowOf(db, 'test_versions', IDS.testVersion)['quality_cutoff'] = null),
    ],
    [
      'an answer key without an option',
      'quality_bad_key',
      (db) => ((table(db, 'item_answer_keys')[0] ?? {})['option_id'] = null),
    ],
    [
      'a written question without a rubric',
      'quality_bad_rubric',
      (db) => (rowOf(db, 'item_versions', IDS.i3)['rubric_version_id'] = null),
    ],
    ['a rubric that is gone', 'quality_bad_rubric', (db) => drop(db, 'rubric_versions', IDS.r3)],
    [
      'a question of a format this stage does not score',
      'quality_bad_item',
      (db) => (rowOf(db, 'item_versions', IDS.i4)['format'] = 'voice'),
    ],
    [
      'a chosen option of a written question',
      'quality_bad_response',
      (db) => (rowOf(db, 'responses', IDS.si3)['answer_kind'] = 'choice'),
    ],
    [
      'a text for a question with options',
      'quality_bad_response',
      (db) => (rowOf(db, 'responses', IDS.si1)['answer_kind'] = 'text'),
    ],
    [
      'an answer to a question that was not served',
      'quality_bad_response',
      (db) => drop(db, 'session_items', IDS.si2),
    ],
    [
      'a section whose id is none',
      'quality_bad_section_scores',
      (db) => {
        for (const name of ['sections', 'item_versions']) {
          for (const row of table(db, name)) {
            for (const column of ['id', 'section_id']) {
              if (row[column] === IDS.s1) row[column] = 'section-1';
            }
          }
        }
      },
    ],
    [
      'more rubrics than a card names',
      'quality_too_many_rubrics',
      (db) => {
        const item = rowOf(db, 'item_versions', IDS.i4);
        const rubric = rowOf(db, 'rubric_versions', IDS.r4);
        for (let n = 1; n <= 19; n += 1) {
          const id = `7e1f0e2a-4b7d-4c3e-9a51-${String(n).padStart(12, '0')}`;
          table(db, 'rubric_versions').push({ ...rubric, id });
          table(db, 'item_versions').push({
            ...{ ...item, id: `8${id.slice(1)}` },
            ...{ position: 4 + n, rubric_version_id: id },
          });
        }
      },
    ],
  ])('%s: %s', async (_what, code, change) => {
    const w = qualityWorld();
    change(w.db);
    expect((await failure(w))?.message).toBe(code);
    expectNothing(w.db);
  });

  it('twenty rubrics are not too many', async () => {
    const w = qualityWorld();
    const item = rowOf(w.db, 'item_versions', IDS.i4);
    const rubric = rowOf(w.db, 'rubric_versions', IDS.r4);
    for (let n = 1; n <= 18; n += 1) {
      const id = `7e1f0e2a-4b7d-4c3e-9a51-${String(n).padStart(12, '0')}`;
      table(w.db, 'rubric_versions').push({ ...rubric, id });
      table(w.db, 'item_versions').push({
        ...{ ...item, id: `8${id.slice(1)}` },
        ...{ position: 4 + n, rubric_version_id: id },
      });
    }
    expect(await failure(w)).toBeNull();
  });

  it('package v2: a key without an option, of a drawn question or of its variant', async () => {
    for (const name of ['item_answer_keys', 'item_variant_keys']) {
      const w = qualityWorldV2();
      for (const row of table(w.db, name)) row['option_id'] = null;
      expect((await failure(w))?.message).toBe('quality_bad_key');
      expectNothing(w.db);
    }
  });
});

describe('two graders in one score', () => {
  it('is no score: a card names one model and one adapter', async () => {
    for (const change of [{ modelId: 'other-model' }, { adapterVersion: 'other-adapter' }]) {
      const w = qualityWorld();
      const si4 = 'c7e1c4a9-2d6f-4f3b-9e85-000000000043';
      const row = { org_id: IDS.org, session_id: IDS.session };
      table(w.db, 'session_items').push({
        ...{ ...row, id: si4, item_version_id: IDS.i4, position: 4 },
      });
      table(w.db, 'responses').push({
        ...{ ...row, session_item_id: si4, answer_kind: 'text', final_text: 'An index helps.' },
      });
      let n = 0;
      const mixed: LlmGrader = {
        grade: async (request) => {
          n += 1;
          const out = await mock.grade(request);
          return n === 2 ? { ...out, ...change } : out;
        },
      };
      expect((await failure(w, {}, mixed))?.message).toBe('quality_grader_mixed');
      expectNothing(w.db);
    }
  });
});

describe('a write the database did not take', () => {
  const none: Handler = () => [];
  it.each<[string, Record<string, Handler>]>([
    ['quality_score_not_stored', { [SQL.scoreId]: none }],
    ['quality_card_not_stored', { [SQL.cardId]: none }],
    ['quality_report_missing', { [SQL.pointer]: none }],
    ['quality_pointer_mismatch', { [SQL.pointer]: () => [{ quality_card_id: 'another-card' }] }],
  ])('%s: nothing is kept', async (code, handlers) => {
    const w = qualityWorld();
    expect((await failure(w, handlers))?.message).toBe(code);
    expectNothing(w.db);
    expect(table(w.db, 'reports')[0]?.['quality_card_id']).toBeNull();
    expect(await failure(w)).toBeNull();
  });
});

describe('what leaves the stage when the driver fails', () => {
  it('a constant code, whatever was thrown; a code that is no SQLSTATE is left out', async () => {
    const thrown = (value: unknown): Record<string, Handler> => ({
      [SQL.session]: () => {
        throw value;
      },
    });
    const odd = Object.assign(new Error('Row: secret'), { code: 'ECONNRESET at 10.0.0.1' });
    const w = qualityWorld();
    const out = await failure(w, thrown(odd));
    expect(out?.message).toBe('quality_failed');
    expect(out).not.toHaveProperty('code');
    for (const value of ['text', null]) {
      const err = await inTx(w.db, w.message.orgId, qualityHandlers, () =>
        runQuality(w.message, {
          grader: mock,
          tx: {
            query: () => Promise.reject(value),
          },
        }),
      ).catch((e: unknown) => e);
      expect(err).toEqual(new Error('quality_failed'));
    }
  });
});

describe('checkServedLayout (R5-59 a)', () => {
  const sections = [
    { id: 'pool', drawCount: 2 },
    { id: 'empty', drawCount: null },
    { id: 'inline', drawCount: null },
  ];
  const inline = [{ itemVersionId: 'i', sectionId: 'inline' }];
  const good: LayoutMessage = {
    poolSectionIds: ['pool'],
    draws: [{ sectionId: 'pool', itemVersionIds: ['a', 'b'] }],
    served: [
      { position: 2, itemVersionId: 'b', sectionId: 'pool' },
      // An inline section without questions takes no place.
      { position: 3, itemVersionId: 'i', sectionId: 'inline' },
    ],
  };
  const check = (change: Partial<LayoutMessage>) => () => {
    checkServedLayout(sections, inline, { ...good, ...change }, QUALITY_LAYOUT_CODES);
  };

  it('takes the layout of the version, and each other one is refused', () => {
    expect(check({})).not.toThrow();
    const [draw] = good.draws;
    if (draw === undefined) throw new Error('no draw');
    for (const change of [
      { poolSectionIds: ['inline'] },
      { draws: [draw, draw] },
      { draws: [{ ...draw, sectionId: 'inline' }] },
      { draws: [{ ...draw, sectionId: 'unknown' }] },
      { draws: [] },
      { served: [{ position: 1, itemVersionId: 'a', sectionId: 'pool', attempt: 2 as const }] },
    ]) {
      expect(check(change), JSON.stringify(change)).toThrow('quality_bad_draws');
    }
    expect(check({ served: [{ position: 4, itemVersionId: 'i', sectionId: 'inline' }] })).toThrow(
      'quality_bad_served_position',
    );
  });
});

describe('the arithmetic takes nothing but scores and weights (rule 1)', () => {
  const S = 'section';
  const good: ScoreInput = {
    sections: [{ id: S, weight: 1 }],
    items: [{ id: 'item', sectionId: S, score: 50 }],
  };
  const [section] = good.sections;
  const [item] = good.items;
  it.each<[string, unknown]>([
    ['no object', null],
    ['a list', [good.sections, good.items]],
    ['a section that is none', { ...good, sections: [null] }],
    ['a section with a band', { ...good, sections: [{ ...section, band: 'clear' }] }],
    ['an item that is a list', { ...good, items: [[1, 2, 3]] }],
    ['an item with a flag', { ...good, items: [{ ...item, flag: 1 }] }],
    ['an item without a section', { ...good, items: [{ ...item, sectionId: 7 }] }],
    ['an item whose id is a number', { ...good, items: [{ ...item, id: 7 }] }],
  ])('%s is refused', (_what, input) => {
    expect(computeAnswerQuality(good).score).toBe(50);
    expect(() => computeAnswerQuality(input as ScoreInput)).toThrow(/^quality_bad_input$/);
  });

  it('a score that is none never meets a cutoff', () => {
    for (const score of [101, -1, 49.5, Number.NaN]) {
      expect(() => meetsCutoff(score, 40)).toThrow(/^quality_bad_input$/);
    }
  });

  it('a pool section that draws nothing, or a part of a question, cannot be scored', () => {
    for (const drawCount of [0, 1.5]) {
      expect(() => planScoredItems([{ id: Q2.sP, drawCount }], [], [])).toThrow(
        /^quality_bad_draw$/,
      );
    }
  });
});

describe('rubricSnapshot', () => {
  it.each(['{', '{}', '[]', '7', '[7]', '[null]', '[[]]'])('%s is no rubric', (text) => {
    expect(() => rubricSnapshot(IDS.r3, text)).toThrow(/^quality_bad_rubric$/);
  });
});
