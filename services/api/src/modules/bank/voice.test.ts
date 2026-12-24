// Voice items and item languages in the bank (specs/m3b-candidate-experience.md B-15, B-41, W0-13): created, edited, cloned
// and shown with their two times; the hash names the times; an edit that names no language keeps the stored one. The
// database's shape checks are pgTAP's (rls_m3b_items_voice). Synthetic data only.
import { BankItemDetail, BankItemListResponse, PoolDetail } from '@trace/shared/contracts/m1';
import { itemContentSha256 } from '@trace/shared/item-hash';
import { describe, expect, it } from 'vitest';
import { createPoolsRoutes } from '../pools/routes.js';
import { a2aDb, codeOf, fakeVariants, harness, seedVersion } from './a2a.test-helpers.js';
import { createBankRoutes } from './routes.js';

const VOICE = {
  format: 'voice',
  stem: '[synthetic] Tell a caller where the parcel is.',
  prepSeconds: 20,
  maxAnswerSeconds: 60,
  skillKey: 'spoken_english',
  difficulty: 0.4,
} as const;
const hashOf = (times: { prepSeconds: number; maxAnswerSeconds: number }) =>
  itemContentSha256({
    format: 'voice',
    stem: VOICE.stem,
    options: null,
    media: null,
    paramSpec: null,
    ...times,
  });

const setup = () => {
  const db = a2aDb();
  const { call } = harness((org) => createBankRoutes({ org, variants: () => fakeVariants }), db);
  const last = () => {
    const { p_payload } = db.sentRpcs.at(-1)?.args as { p_payload: Record<string, unknown> };
    return p_payload as { keyOptionId: unknown; content: Record<string, unknown> };
  };
  const create = async (body: object = VOICE) => {
    const res = await call('POST', '/bank/items', body);
    expect(res.status).toBe(201);
    return BankItemDetail.parse(await res.json());
  };
  return { db, call, last, create };
};

// M5 Wave 0: the contract knows more than the bank can store. T4 replaces these two tests with the ones that store it.
describe('what the bank cannot store yet is refused, never dropped (specs/m5-scoring.md §11.3)', () => {
  it.each([
    ['a voice rubric', { ...VOICE, rubricVersionId: '00000000-0000-4000-8000-0000000000f1' }],
    ['follow-up questions', { ...VOICE, followUps: ['Why?', 'How?', 'When?'] }],
    [
      'a typing item',
      {
        format: 'typing',
        stem: '[synthetic] Type the text below.',
        passage: 'The parcel leaves our store tonight. '.repeat(6),
        seconds: 120,
        benchmark: { floorWpm: 15, targetWpm: 35, minAccuracyPermille: 900 },
        skillKey: 'typing',
        difficulty: 0.4,
      },
    ],
  ])('%s is 400 and nothing is written', async (_name, body) => {
    const s = setup();
    const res = await s.call('POST', '/bank/items', body);
    expect(res.status).toBe(400);
    expect(s.db.sentRpcs).toEqual([]);
  });
});

describe('a voice item', () => {
  it('is stored with its two times, no key, no rubric and no options, and shown the same way', async () => {
    const s = setup();
    const item = await s.create();
    expect(item.content).toEqual({
      format: 'voice',
      stem: VOICE.stem,
      prepSeconds: 20,
      maxAnswerSeconds: 60,
      skillKey: VOICE.skillKey,
      difficulty: VOICE.difficulty,
    });
    expect(s.last()).toMatchObject({
      keyOptionId: null,
      content: {
        format: 'voice',
        options: null,
        rubric_version_id: null,
        is_parameterised: false,
        prep_seconds: 20,
        max_answer_seconds: 60,
        content_sha256: await hashOf(VOICE),
      },
    });
    const list = BankItemListResponse.parse(
      await (await s.call('GET', '/bank/items?format=voice')).json(),
    );
    expect(list.items.map((i) => i.format)).toEqual(['voice']);
  });

  it('another time is other content: the hash follows it', async () => {
    const s = setup();
    const item = await s.create();
    const res = await s.call('PUT', `/bank/items/${item.itemId}`, { ...VOICE, prepSeconds: 0 });
    expect(res.status).toBe(200);
    expect(BankItemDetail.parse(await res.json()).content).toMatchObject({ prepSeconds: 0 });
    const sha = s.last().content.content_sha256;
    expect(sha).toBe(await hashOf({ prepSeconds: 0, maxAnswerSeconds: 60 }));
    expect(sha).not.toBe(await hashOf(VOICE));
  });

  it('a new version of an approved one keeps its times, its language and its hash', async () => {
    const s = setup();
    const approved = seedVersion(s.db, {
      format: 'voice',
      stem: VOICE.stem,
      prep_seconds: 20,
      max_answer_seconds: 60,
      language: 'hi',
    });
    const res = await s.call('POST', `/bank/items/${String(approved.item_id)}/versions`);
    expect(res.status).toBe(201);
    expect(BankItemDetail.parse(await res.json()).content).toMatchObject({
      format: 'voice',
      prepSeconds: 20,
      maxAnswerSeconds: 60,
      language: 'hi',
    });
    expect(s.last().content.content_sha256).toBe(await hashOf(VOICE));
  });

  it.each([
    ['no preparation time', { prepSeconds: undefined }],
    ['too long to prepare', { prepSeconds: 121 }],
    ['too short an answer', { maxAnswerSeconds: 14 }],
    ['a prompt over 2,000 characters', { stem: 'x'.repeat(2001) }],
    ['options', { options: [{ id: 'a', text: 'A' }] }],
  ])('refuses %s', async (_name, patch) => {
    const s = setup();
    const res = await s.call('POST', '/bank/items', { ...VOICE, ...patch });
    expect([res.status, await codeOf(res)]).toEqual([400, 'bad_request']);
    expect(s.db.sentRpcs).toEqual([]);
  });

  it('a pool of voice items is a pool like any other', async () => {
    const s = setup();
    const pools = harness((org) => createPoolsRoutes({ org }), s.db);
    const res = await pools.call('POST', '/pools', { name: 'Spoken', format: 'voice' });
    expect(res.status).toBe(201);
    expect(PoolDetail.parse(await res.json()).format).toBe('voice');
  });
});

describe('the language of an item (B-41)', () => {
  it('an edit without a language keeps the stored one; naming one changes it; English is not named', async () => {
    const s = setup();
    const item = await s.create({ ...VOICE, language: 'hi' });
    expect(item.content).toMatchObject({ language: 'hi' });
    const put = async (body: object) => {
      const res = await s.call('PUT', `/bank/items/${item.itemId}`, body);
      expect(res.status).toBe(200);
      return BankItemDetail.parse(await res.json()).content;
    };
    expect(await put({ ...VOICE, prepSeconds: 10 })).toMatchObject({ language: 'hi' });
    expect(s.last().content).not.toHaveProperty('language');
    expect(await put({ ...VOICE, language: 'en' })).not.toHaveProperty('language');
    expect(s.last().content.language).toBe('en');
  });

  it('a multiple-choice item may be Hindi; the payload of an English one is what it was before M3b', async () => {
    const s = setup();
    const mcq = {
      format: 'mcq',
      stem: '[synthetic] Which?',
      options: [
        { id: 'a', text: 'A' },
        { id: 'b', text: 'B' },
      ],
      key: { optionId: 'a' },
      skillKey: 'verbal',
      difficulty: 0.3,
    };
    expect((await s.create({ ...mcq, language: 'hi' })).content).toMatchObject({ language: 'hi' });
    await s.create(mcq);
    for (const key of ['language', 'prep_seconds', 'max_answer_seconds']) {
      expect(s.last().content).not.toHaveProperty(key);
    }
  });
});
