// AT-M3b-30, the api's half (specs/m3b-candidate-experience.md B-15, B-17, B-41, W0-13): a test with a voice section is
// published as TestPackageV3 with the items' two times; every other test gives byte for byte the package it gave before M3b
// (one is pinned). Runs on the fake PostgREST of tests.test-helpers.ts. Synthetic data only.
import { TestPackageV2, TestPackageV3 } from '@trace/shared/contracts/candidate';
import { PublishTestResponse } from '@trace/shared/contracts/d1';
import { TestDraftView, type SaveTestDraftRequest } from '@trace/shared/contracts/m1';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../candidate/encoding.js';
import {
  ORG,
  STANDARD,
  authoringDb,
  fakeBucket,
  rowsOf,
  saveBody,
  seedPool,
  setSettings,
  testsApp,
} from './tests.test-helpers.js';

const POOL = '90000000-0000-4000-8000-000000000001';
type Section = SaveTestDraftRequest['sections'][number];

const setup = async (opts: {
  format: 'mcq' | 'voice';
  count?: number;
  drawCount?: number;
  seed?: (db: ReturnType<typeof authoringDb>) => void;
  only?: boolean;
}) => {
  const db = authoringDb();
  const bucket = fakeBucket();
  const { call } = testsApp(db, bucket);
  const { test, version } = TestDraftView.parse(
    await (await call('POST', `/v1/orgs/${ORG}/tests`, { name: 'Synthetic Test' })).json(),
  );
  seedPool(db, { poolId: POOL, format: opts.format, count: opts.count ?? 3, prefix: 'a7' });
  opts.seed?.(db);
  setSettings(db, version.id, { ...STANDARD }, 'standard');
  const base = saveBody();
  const drawn: Section = {
    mode: 'pool',
    format: opts.format,
    name: 'Drawn',
    weight: 30,
    items: [],
    shuffleItems: true,
    shuffleOptions: opts.format === 'mcq',
    navigation: opts.format === 'mcq' ? 'free' : 'forward_only',
    poolId: POOL,
    drawCount: opts.drawCount ?? 2,
  };
  const inline = base.sections.map((s, i) => ({ ...s, weight: i === 0 ? 30 : 40 }));
  const sections = opts.only === true ? [{ ...drawn, weight: 100 }] : [...inline, drawn];
  const put = await call('PUT', `/v1/orgs/${ORG}/tests/${test.id}/draft`, { ...base, sections });
  expect(put.status).toBe(200);
  const publish = () =>
    call('POST', `/v1/orgs/${ORG}/tests/${test.id}/publish`, { testVersionId: version.id });
  const stored = () => bucket.objects.get(`packages/${version.id}.json`) ?? '';
  const res = await publish();
  return { db, res, text: stored(), publish, stored, puts: bucket.puts };
};

describe('a test with a voice section', () => {
  it('is published as package v3; only its voice items have the two times', async () => {
    const { res, text } = await setup({ format: 'voice' });
    expect(res.status).toBe(200);
    expect(PublishTestResponse.parse(await res.json()).contentSha256).toBe(await sha256Hex(text));
    const pkg = TestPackageV3.parse(JSON.parse(text));
    expect(pkg.language).toBe('en');
    expect(pkg.sections.map((s) => [s.format, s.navigation, s.draw?.count])).toEqual([
      ['mcq', 'free', undefined],
      ['written', 'forward_only', undefined],
      ['voice', 'forward_only', 2],
    ]);
    const times = pkg.items.map((i) => [i.kind, i.prepSeconds, i.maxAnswerSeconds]);
    expect(times).toEqual([
      ['mcq', undefined, undefined],
      ['written', undefined, undefined],
      ...Array.from({ length: 3 }, () => ['voice', 30, 90]),
    ]);
    // Today's edge reads the version first: a v3 package is no v2 package.
    expect(TestPackageV2.safeParse(JSON.parse(text)).success).toBe(false);
  });

  it('published again it is 409, and the package keeps its bytes (D2-SPEC-6)', async () => {
    const s = await setup({ format: 'voice' });
    const writes = s.puts.length;
    // What the draft would give by now.
    for (const row of rowsOf(s.db, 'item_versions')) row.max_answer_seconds = 120;
    const again = await s.publish();
    expect([again.status, await again.json()]).toEqual([409, { error: { code: 'conflict' } }]);
    expect(s.stored()).toBe(s.text);
    expect(s.puts).toHaveLength(writes);
  });

  it('without a spare question for a retake it is 422 pool_too_small and nothing is written (B-17)', async () => {
    const { res, text } = await setup({ format: 'voice', count: 2 });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: { code: 'pool_too_small' } });
    expect(text).toBe('');
  });

  it('two versions of one question are one question, so no spare', async () => {
    const { res } = await setup({
      format: 'voice',
      count: 3,
      seed: (db) => {
        const [first, second] = rowsOf(db, 'item_versions');
        if (first !== undefined && second !== undefined) second.item_id = first.item_id;
      },
    });
    expect(res.status).toBe(422);
  });

  it('is Hindi when every question is Hindi, and English when one is not (B-41)', async () => {
    const hindi = (n: number) => (db: ReturnType<typeof authoringDb>) => {
      for (const row of rowsOf(db, 'item_versions').slice(0, n)) row.language = 'hi';
    };
    const all = await setup({ format: 'voice', only: true, seed: hindi(3) });
    expect(TestPackageV3.parse(JSON.parse(all.text)).language).toBe('hi');
    const mixed = await setup({ format: 'voice', only: true, seed: hindi(2) });
    expect(TestPackageV3.parse(JSON.parse(mixed.text)).language).toBe('en');
  });
});

describe('every other test', () => {
  it('gives byte for byte the package it gave before M3b', async () => {
    const { res, text } = await setup({ format: 'mcq' });
    expect(res.status).toBe(200);
    expect(TestPackageV2.parse(JSON.parse(text)).v).toBe(2);
    expect(text).toHaveLength(2486);
    // Taken from the builder at 7c4517dc, before it knew the voice kind.
    expect(await sha256Hex(text)).toBe(
      'bc9fa24f9ad39b6cff03a9dcba3db0a1d60a6059e1d9a7940c9e8f6428cfa162',
    );
  });
});
