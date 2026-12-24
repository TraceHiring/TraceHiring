// Import rows of kind voice and the `language` column (specs/m3b-candidate-experience.md B-15, B-41; AT-M3b-29's import part):
// an empty time cell becomes the default before the hash, and every bad cell is named by its column. Synthetic data only.
import { ImportRowsResponse } from '@trace/shared/contracts/m1';
import { itemContentSha256 } from '@trace/shared/item-hash';
import { describe, expect, it } from 'vitest';
import { importsSetup, JOB } from './imports.test-helpers.js';

const voice = (rowNo: number, patch: Record<string, unknown> = {}) => ({
  rowNo,
  format: 'voice',
  skillKey: 'spoken_english',
  difficulty: 0.4,
  stem: `[synthetic] Spoken prompt ${String(rowNo)}`,
  ...patch,
});
const send = async (rows: object[]) => {
  const s = importsSetup();
  const res = await s.call('POST', `/imports/${JOB}/rows`, { rows });
  expect(res.status).toBe(200);
  const sent = (s.db.sentRpcs[0]?.args.p_rows ?? []) as Record<string, unknown>[];
  return { out: ImportRowsResponse.parse(await res.json()), sent };
};

// M5 Wave 0, as in bank/voice.test.ts: T4 replaces it.
it('a typing row, a voice rubric and follow-ups are row errors, never stored without them', async () => {
  const passage = 'The parcel leaves our store tonight. '.repeat(6);
  const { out, sent } = await send([
    voice(2),
    voice(3, { rubricKey: 'r1' }),
    voice(4, { followUps: ['Why?', 'How?', 'When?'] }),
    { ...voice(5), format: 'typing', passage },
  ]);
  expect(out.accepted).toBe(1);
  expect([...new Set(out.errors.map((e) => e.rowNo))]).toEqual([3, 4, 5]);
  // The batch carries a refused row by its errors alone.
  expect(sent.map((r) => [r.rowNo, 'errors' in r, 'stem' in r])).toEqual([
    [2, false, true],
    [3, true, false],
    [4, true, false],
    [5, true, false],
  ]);
});

describe('voice rows', () => {
  it('fills 30 and 90 seconds for empty cells before the hash, and keeps the times a row names', async () => {
    const { out, sent } = await send([
      voice(2),
      voice(3, { prepSeconds: 0, maxAnswerSeconds: 300 }),
    ]);
    expect(out).toEqual({ accepted: 2, errors: [] });
    expect(sent).toEqual([
      {
        ...voice(2),
        prepSeconds: 30,
        maxAnswerSeconds: 90,
        contentSha256: await itemContentSha256({
          format: 'voice',
          stem: voice(2).stem,
          options: null,
          media: null,
          paramSpec: null,
          prepSeconds: 30,
          maxAnswerSeconds: 90,
        }),
      },
      expect.objectContaining({ prepSeconds: 0, maxAnswerSeconds: 300 }),
    ]);
  });

  it('a row that names the default repeats one that leaves it empty', async () => {
    const stem = '[synthetic] The same prompt';
    const { out } = await send([voice(2, { stem }), voice(3, { stem, prepSeconds: 30 })]);
    expect(out.errors).toEqual([{ rowNo: 3, field: 'row', code: 'duplicate_in_file' }]);
  });

  it('names the column of every bad cell, never its value', async () => {
    const { out } = await send([
      voice(2, { prepSeconds: 121 }),
      voice(3, { maxAnswerSeconds: 14 }),
      voice(4, { prepSeconds: '30' }),
      voice(5, { maxAnswerSeconds: 90.5 }),
      voice(6, { language: 'fr' }),
      voice(7, { stem: 'x'.repeat(2001) }),
      voice(8, { correct: 'a' }),
      voice(9, { rubricKey: 'any' }),
      voice(10, { paramSpec: {} }),
      { ...voice(11), format: 'written', rubricKey: 'any', prepSeconds: 30 },
    ]);
    expect(out.accepted).toBe(0);
    expect(out.errors).toEqual([
      { rowNo: 2, field: 'prep_seconds', code: 'bad_format' },
      { rowNo: 3, field: 'max_answer_seconds', code: 'bad_format' },
      { rowNo: 4, field: 'prep_seconds', code: 'bad_format' },
      { rowNo: 5, field: 'max_answer_seconds', code: 'bad_format' },
      { rowNo: 6, field: 'language', code: 'bad_format' },
      { rowNo: 7, field: 'stem', code: 'too_long' },
      { rowNo: 8, field: 'row', code: 'bad_format' },
      { rowNo: 9, field: 'row', code: 'bad_format' },
      { rowNo: 10, field: 'param_spec_json', code: 'bad_param_spec' },
      { rowNo: 11, field: 'prep_seconds', code: 'bad_format' },
    ]);
  });
});

describe('the language column', () => {
  it('is passed on for every kind and left out when the cell is empty', async () => {
    const written = { ...voice(3), format: 'written', rubricKey: 'email', language: 'hi' };
    const { sent } = await send([voice(2, { language: 'hi' }), written, voice(4)]);
    expect(sent.map((r) => r.language)).toEqual(['hi', 'hi', undefined]);
  });
});
