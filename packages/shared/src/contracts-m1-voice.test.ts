// Voice items in the authoring contracts (specs/m3b-candidate-experience.md B-15, B-41, W0-13). Synthetic values only.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AiDraftJobView,
  AiDraftRequest,
  AuthoringQueueMessage,
  BankItemDetail,
  BankItemDraft,
  BankItemListQuery,
  BlueprintProposal,
  ImportField,
  ImportRow,
  ImportRowsResponse,
  PoolRequest,
  SectionDraft,
  VOICE_ITEM_LIMITS,
} from './contracts-m1.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ok = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) =>
  schema.safeParse(v).success;

const voice = {
  format: 'voice',
  stem: '[synthetic] Tell the caller that the delivery is late.',
  prepSeconds: 30,
  maxAnswerSeconds: 90,
  skillKey: 'spoken_english',
  difficulty: 0.5,
};

describe('a voice bank item (B-15)', () => {
  it('has a prompt and its two times, and nothing of the other kinds', () => {
    expect(BankItemDraft.parse(voice)).toEqual(voice);
    for (const patch of [
      { options: [{ id: 'a', text: 'x' }] },
      { key: { optionId: 'a' } },
      { paramSpec: {} },
      { passage: 'x'.repeat(200) },
      { followUps: ['Why?', 'How?'] },
    ]) {
      expect(ok(BankItemDraft, { ...voice, ...patch }), Object.keys(patch)[0]).toBe(false);
    }
    // M5: a rubric for what was said (A5-1), and follow-up questions for people.
    const scored = { ...voice, rubricVersionId: id(1), followUps: ['Why?', 'How?', 'When?'] };
    expect(BankItemDraft.parse(scored)).toEqual(scored);
    const written = { ...voice, format: 'written', rubricVersionId: id(1) };
    expect(ok(BankItemDraft, written)).toBe(false); // the times belong to voice items only
  });
  it.each([
    ['prepSeconds', 0, true],
    ['prepSeconds', 120, true],
    ['prepSeconds', 121, false],
    ['prepSeconds', -1, false],
    ['prepSeconds', 1.5, false],
    ['prepSeconds', undefined, false],
    ['maxAnswerSeconds', 15, true],
    ['maxAnswerSeconds', 300, true],
    ['maxAnswerSeconds', 14, false],
    ['maxAnswerSeconds', 301, false],
    ['maxAnswerSeconds', undefined, false],
    ['stem', 'x'.repeat(2000), true],
    ['stem', 'x'.repeat(2001), false],
  ])('%s = %s is accepted: %s', (key, value, expected) => {
    expect(ok(BankItemDraft, { ...voice, [key]: value })).toBe(expected);
  });
  it('is shown again as it was written, with its language', () => {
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
      content: { ...voice, language: 'hi' },
    };
    expect(BankItemDetail.parse(detail)).toEqual(detail);
  });
  it('every kind may name its language, English or Hindi (B-41)', () => {
    const mcq = {
      format: 'mcq',
      stem: '[synthetic] 2 + 2?',
      options: [
        { id: 'a', text: '4' },
        { id: 'b', text: '5' },
      ],
      key: { optionId: 'a' },
      skillKey: 'quant',
      difficulty: 0.2,
    };
    for (const item of [mcq, voice]) {
      expect(ok(BankItemDraft, { ...item, language: 'hi' })).toBe(true);
      expect(ok(BankItemDraft, { ...item, language: 'fr' })).toBe(false);
    }
  });
});

describe('voice pools and sections (B-15, W0-13)', () => {
  const section = {
    mode: 'pool',
    format: 'voice',
    name: 'Spoken English',
    weight: 20,
    items: [],
    poolId: id(6),
    drawCount: 2,
    shuffleItems: true,
    shuffleOptions: false,
    navigation: 'forward_only',
  };
  it('a voice section draws from a pool, forward only, without a paste rule', () => {
    expect(ok(SectionDraft, section)).toBe(true);
    expect(ok(SectionDraft, { ...section, navigation: 'free' })).toBe(false);
    expect(ok(SectionDraft, { ...section, pasteRule: 'blocked' })).toBe(false);
    const inline = { ...section, mode: 'inline' } as Record<string, unknown>;
    delete inline.poolId;
    delete inline.drawCount;
    expect(ok(SectionDraft, inline)).toBe(false);
    expect(ok(SectionDraft, { ...inline, format: 'written' })).toBe(true);
  });
  it('pools, the bank filter and a blueprint name the kind', () => {
    expect(ok(PoolRequest, { name: 'Voice pool', format: 'voice' })).toBe(true);
    expect(ok(BankItemListQuery, { format: 'voice' })).toBe(true);
    const proposal = (format: string, available: boolean) => ({
      templateKey: 'bpo_voice',
      version: 2,
      matchPermille: 500,
      sections: [
        { title: 'Speaking', format, skillKey: 'spoken_english', drawCount: 2, available },
      ],
    });
    expect(ok(BlueprintProposal, proposal('voice', true))).toBe(true);
    expect(ok(BlueprintProposal, proposal('typing', true))).toBe(true); // since M5
    expect(ok(BlueprintProposal, proposal('video', true))).toBe(false);
  });
});

describe('importing voice items', () => {
  const row = {
    rowNo: 2,
    format: 'voice',
    skillKey: 'spoken_english',
    difficulty: 0.5,
    stem: '[synthetic] Greet the caller.',
  };
  it('the times are optional in a row: the api fills the defaults before it hashes', () => {
    expect(ImportRow.parse(row)).toEqual(row);
    expect(ok(ImportRow, { ...row, prepSeconds: 0, maxAnswerSeconds: 15, language: 'hi' })).toBe(
      true,
    );
    expect(ok(ImportRow, { ...row, prepSeconds: 121 })).toBe(false);
    expect(ok(ImportRow, { ...row, rubricKey: 'r1' })).toBe(true); // since M5 (A5-1)
    expect(ok(ImportRow, { ...row, rubricKey: 'R 1' })).toBe(false);
    expect(ok(ImportRow, { ...row, stem: 'x'.repeat(2001) })).toBe(false);
    expect(VOICE_ITEM_LIMITS.prepSeconds.default).toBe(30);
    expect(VOICE_ITEM_LIMITS.maxAnswerSeconds.default).toBe(90);
  });
  it('an image and its alt text still come together', () => {
    expect(ok(ImportRow, { ...row, imageSha256: 'a'.repeat(64) })).toBe(false);
  });
  it('a full batch of errors fits, one per column', () => {
    const errors = Array.from({ length: 100 }, (_, r) =>
      ImportField.options
        .filter((f) => f !== 'row')
        .map((field) => ({
          rowNo: r + 2,
          field,
          code: 'bad_format',
        })),
    ).flat();
    expect(ok(ImportRowsResponse, { accepted: 0, errors })).toBe(true);
  });
});

describe('the AI never drafts a voice item (ABH-84)', () => {
  it('in the request, the job and the queue message', () => {
    const draft = { format: 'voice', skillKey: 'sales', difficulty: 0.5, count: 1 };
    const cases = [
      [AiDraftRequest, { ...draft, topic: 'x' }],
      [AiDraftJobView, { ...draft, id: id(7), status: 'queued', draftsCreated: 0 }],
      [
        AuthoringQueueMessage,
        {
          ...draft,
          v: 1,
          kind: 'ai_draft',
          jobId: id(8),
          orgId: id(9),
          workspaceId: id(10),
          topic: 'x',
        },
      ],
    ] as const;
    for (const [schema, value] of cases) {
      expect(ok(schema, value)).toBe(false);
      expect(ok(schema, { ...value, format: 'written' })).toBe(true);
    }
  });
});

describe('one list of limits and columns', () => {
  const sql = readFileSync(
    resolve(import.meta.dirname, '../../..', 'supabase/migrations/20261222110000_m3b_runtime.sql'),
    'utf8',
  );
  it('the limits are those of the database', () => {
    const { prepSeconds: p, maxAnswerSeconds: m, stemMax } = VOICE_ITEM_LIMITS;
    expect(sql).toContain(`check (prep_seconds between ${String(p.min)} and ${String(p.max)})`);
    expect(sql).toContain(
      `check (max_answer_seconds between ${String(m.min)} and ${String(m.max)})`,
    );
    expect(sql).toContain(`char_length(i.stem) > ${String(stemMax)}`);
  });
  it('the import columns are those of import_row_errors', () => {
    const list = /field in \(([^)]*'max_answer_seconds'[^)]*)\)/.exec(sql)?.[1] ?? '';
    const fields = [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect([...fields].sort()).toEqual([...ImportField.options].sort());
  });
});
