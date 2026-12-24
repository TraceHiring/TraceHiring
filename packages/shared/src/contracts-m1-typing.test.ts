// Typing items in the authoring contracts (specs/m5-scoring.md M5-17, §4.6; bridge B-7). Synthetic values only.
import { describe, expect, it } from 'vitest';
import {
  AiDraftRequest,
  BankItemDetail,
  BankItemDraft,
  ImportRow,
  PoolRequest,
  SectionDraft,
} from './contracts-m1.js';
import { TYPING_ITEM_LIMITS } from './contracts-m5.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ok = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) =>
  schema.safeParse(v).success;

const typing = {
  format: 'typing',
  stem: '[synthetic] Type the text below.',
  passage: 'The parcel leaves our store tonight. '.repeat(6),
  seconds: 120,
  benchmark: { floorWpm: 15, targetWpm: 35, minAccuracyPermille: 900 },
  skillKey: 'typing',
  difficulty: 0.5,
};

describe('a typing bank item', () => {
  it('has an instruction, a passage, a time and a benchmark, and nothing of the other kinds', () => {
    expect(BankItemDraft.parse(typing)).toEqual(typing);
    for (const patch of [
      { options: [{ id: 'a', text: 'x' }] },
      { key: { optionId: 'a' } },
      { rubricVersionId: id(1) },
      { prepSeconds: 30 },
      { followUps: ['Why?', 'How?', 'When?'] },
      { paramSpec: {} },
    ]) {
      expect(ok(BankItemDraft, { ...typing, ...patch }), Object.keys(patch)[0]).toBe(false);
    }
  });
  it.each([
    ['passage', 'x'.repeat(199), false],
    ['passage', 'x'.repeat(200), true],
    ['passage', 'x'.repeat(1500), true],
    ['passage', 'x'.repeat(1501), false],
    ['seconds', 59, false],
    ['seconds', 60, true],
    ['seconds', 300, true],
    ['seconds', 301, false],
    ['benchmark', undefined, false],
    ['benchmark', { floorWpm: 35, targetWpm: 35, minAccuracyPermille: 900 }, false],
    ['stem', 'x'.repeat(2001), false],
  ])('%s: %#', (key, value, expected) => {
    expect(ok(BankItemDraft, { ...typing, [key]: value })).toBe(expected);
  });
  it('is shown again as it was written', () => {
    const detail = {
      itemId: id(2),
      itemVersionId: id(3),
      versionNo: 1,
      workspaceId: id(4),
      status: 'draft',
      origin: 'human',
      isParameterised: false,
      librarySourced: false,
      createdBy: id(5),
      approvedBy: null,
      approvedAt: null,
      exposureCount: 0,
      content: typing,
    };
    expect(BankItemDetail.parse(detail)).toEqual(detail);
  });
});

describe('typing pools, sections and rows', () => {
  const section = {
    mode: 'pool',
    format: 'typing',
    name: 'Typing',
    weight: 10,
    items: [],
    poolId: id(6),
    drawCount: 1,
    shuffleItems: false,
    shuffleOptions: false,
    navigation: 'forward_only',
  };
  it('a section draws from a pool, forward only, without a paste rule', () => {
    expect(ok(PoolRequest, { name: 'Typing pool', format: 'typing' })).toBe(true);
    expect(ok(SectionDraft, section)).toBe(true);
    expect(ok(SectionDraft, { ...section, navigation: 'free' })).toBe(false);
    expect(ok(SectionDraft, { ...section, pasteRule: 'blocked' })).toBe(false);
    const inline = { ...section, mode: 'inline', poolId: undefined, drawCount: undefined };
    expect(ok(SectionDraft, inline)).toBe(false);
  });
  it('time and benchmark are optional in a row: the api fills the defaults before it hashes', () => {
    const { seconds, benchmark, ...rest } = typing;
    const row = { ...rest, rowNo: 2 };
    expect(ImportRow.parse(row)).toEqual(row);
    expect(ok(ImportRow, { ...row, seconds, benchmark })).toBe(true);
    expect(ok(ImportRow, { ...row, rubricKey: 'r1' })).toBe(false);
    expect(ok(ImportRow, { ...row, passage: undefined })).toBe(false);
    expect({ seconds, benchmark }).toEqual({
      seconds: TYPING_ITEM_LIMITS.seconds.default,
      benchmark: TYPING_ITEM_LIMITS.benchmark,
    });
  });
  it('the AI never drafts one', () => {
    const draft = { format: 'typing', skillKey: 'typing', difficulty: 0.5, count: 1, topic: 'x' };
    expect(ok(AiDraftRequest, draft)).toBe(false);
    expect(ok(AiDraftRequest, { ...draft, format: 'mcq' })).toBe(true);
  });
});
