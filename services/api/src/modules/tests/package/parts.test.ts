// The bytes of the packages v1, v2 and v3 (specs/m4-capture-integrity.md §12.2; bridge.md §9). The hashes were taken from the
// builder at fba3f648, before the bridge split it into a core and two parts: whoever changes a part sees here that a published
// test of today would change. Rows go in, bytes come out; no fake database in between. Synthetic data only.
import { captureSignalsFor, type IntegritySettingValues } from '@trace/shared';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../../candidate/encoding.js';
import type { ItemRow, RulesetRow, SectionRow, TestRow, VersionRow } from '../authoring.js';
import { buildPackage, encodePackage } from './v1.js';
import { buildPackageV2, type PackageV2Source } from './core.js';
import { STANDARD } from '../tests.test-helpers.js';
import { integrityPart } from './integrity-part.js';
import { itemFields, sectionProblem } from './items-part.js';

const id = (n: number): string => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TEST = id(1);
const VERSION = id(2);
const RULESET = id(3);
const RUBRIC = id(4);

const test = { id: TEST, name: 'Synthetic test' } as TestRow;
const version = {
  id: VERSION,
  ruleset_version_id: RULESET,
  total_time_seconds: 1800,
} as VersionRow;
const ruleset: RulesetRow = {
  id: RULESET,
  settings: { ...STANDARD },
  preset_key: 'standard',
  preset_version: 1,
  catalog_version: 'm1-settings-v1',
  integrity_bundle: null,
  published_at: null,
};

const section = (n: number, over: Partial<SectionRow>): SectionRow => ({
  id: id(100 + n),
  test_version_id: VERSION,
  position: n,
  name: `Section ${n}`,
  format: 'mcq',
  weight: 25,
  time_limit_seconds: 300 + n,
  pool_id: null,
  draw_count: null,
  shuffle_items: false,
  shuffle_options: false,
  navigation: 'free',
  paste_rule: null,
  blueprint: null,
  ...over,
});
const item = (n: number, over: Partial<ItemRow>): ItemRow => ({
  id: id(200 + n),
  item_id: id(300 + n),
  test_version_id: null,
  section_id: null,
  format: 'mcq',
  position: null,
  stem: `Question ${n}`,
  options: [
    { id: 'a', text: 'First' },
    { id: 'b', text: 'Second' },
  ],
  rubric_version_id: null,
  media: null,
  skill_key: null,
  difficulty: null,
  is_parameterised: false,
  ...over,
});
const written = { format: 'written', options: null, rubric_version_id: RUBRIC } as const;
const voice = {
  format: 'voice',
  options: null,
  prep_seconds: 30,
  max_answer_seconds: 90,
} as const;

const tagged = { skill_key: 'grammar', difficulty: 0.5 } as const;

/** Everything a v2 package can hold: a time limit, a pool with a blueprint, a picture, tags, variants, a served count. */
const v2 = (): PackageV2Source => {
  const inline = section(1, {});
  const text = section(2, {
    format: 'written',
    navigation: 'forward_only',
    paste_rule: 'allowed_logged',
  });
  const pool = section(3, {
    ...{ pool_id: id(50), draw_count: 2, shuffle_items: true, shuffle_options: true },
    blueprint: { strata: [{ skillKey: 'grammar', difficultyBand: 2, count: 2 }] },
  });
  const key = `item-media/${id(9)}/${'ab'.repeat(32)}.png`;
  return {
    sections: [pool, text, inline], // in no order
    items: new Map([
      [inline.id, [item(1, { section_id: inline.id, position: 1 })]],
      [text.id, [item(2, { ...written, section_id: text.id, position: 1 })]],
      [
        pool.id,
        [
          item(3, tagged),
          item(4, { ...tagged, media: [{ key, alt: 'A chart' }] }),
          item(5, { ...tagged, is_parameterised: true }),
        ],
      ],
    ]),
    variants: new Map([
      [
        id(205),
        [1, 2].map((n) => ({
          ...{ id: id(400 + n), item_version_id: id(205), variant_no: n },
          stem: `Variant ${n}`,
          options: [
            { id: 'a', text: `${n}` },
            { id: 'b', text: `${n + 1}` },
          ],
        })),
      ],
    ]),
    exposure: new Map([[id(203), 7]]),
  };
};
const v3 = (): PackageV2Source => {
  const base = v2();
  const spoken = section(4, {
    ...{ format: 'voice', navigation: 'forward_only', pool_id: id(51), draw_count: 2 },
  });
  const items = [6, 7, 8].map((n) => item(n, { ...voice, language: n === 6 ? 'hi' : 'en' }));
  return {
    ...base,
    sections: [...base.sections, spoken],
    items: new Map([...base.items, [spoken.id, items]]),
  };
};

/** The bytes the api would store, of a source that must build. */
const bytesOf = async (src: PackageV2Source): Promise<{ v: number; text: string }> => {
  const built = await buildPackageV2(test, version, ruleset, src);
  if (!built.ok) throw new Error(built.problem);
  expect(built.sha256).toBe(await sha256Hex(built.text));
  return { v: built.pkg.v, text: built.text };
};

describe('the bytes of v1, v2 and v3 packages are the recorded ones', () => {
  it('v1', async () => {
    const sections = [section(1, {}), section(2, { format: 'written' })];
    const items = [
      item(1, { section_id: id(101), position: 1 }),
      item(2, { ...written, section_id: id(102), position: 1 }),
    ];
    const built = buildPackage(test, version, {
      ...{ sections, items, keys: new Map([[id(201), 'a']]) },
      rubrics: new Map([[RUBRIC, []]]),
    });
    if (!built.ok) throw new Error(built.problem);
    const { text, sha256 } = await encodePackage(built.pkg);
    expect([built.pkg.v, text.length, sha256]).toEqual([
      ...[1, 829],
      '2ceba1f24ae2f7ea2ee4007da7fb31180b0185bb932f06bfbd292fc6d128538b',
    ]);
  });

  it('v2', async () => {
    const { v, text } = await bytesOf(v2());
    expect([v, text.length, await sha256Hex(text)]).toEqual([
      ...[2, 3019],
      '18147a63ed7137e90ec2fd6ff26d35a4ba7ee787a920adc0fcf48d55b5a74cc7',
    ]);
  });

  it('v3', async () => {
    const { v, text } = await bytesOf(v3());
    expect([v, text.length, await sha256Hex(text)]).toEqual([
      ...[3, 4003],
      '013628a84cc721adebcba83a61121bb5275a853982112f9b0ffe326f041229c7',
    ]);
  });
});

describe('the two parts', () => {
  const settings = { ...STANDARD } as IntegritySettingValues;
  it('integrity: the signals of the settings, no block for b1 or a ruleset of before M4', () => {
    const catalogVersion = 'm1-settings-v1';
    for (const bundle of [null, 'b1'] as const) {
      const part = integrityPart({ settings, catalogVersion, bundle });
      expect(part).toEqual({
        ...{ ok: true, captureSignals: captureSignalsFor(settings, catalogVersion) },
      });
    }
    const unknown = integrityPart({ settings, catalogVersion: 'none', bundle: null });
    expect(unknown).toEqual({ ok: false, problem: 'no_settings' });
  });

  it('a ruleset of bundle b2 is not published before M4 builds its block', async () => {
    const built = await buildPackageV2(test, version, { ...ruleset, integrity_bundle: 'b2' }, v2());
    expect(built).toEqual({ ok: false, problem: 'no_settings' });
  });

  it('items: the two times of a voice item, and nothing for the other kinds', () => {
    const row = { prep_seconds: 30, max_answer_seconds: 90 };
    expect(itemFields({ format: 'voice', ...row }, 3)).toEqual({
      ...{ prepSeconds: 30, maxAnswerSeconds: 90 },
    });
    for (const format of ['mcq', 'written']) expect(itemFields({ format, ...row }, 2)).toEqual({});
  });

  it('a voice section keeps a question to spare; versions of one item are one question', () => {
    const spoken = { format: 'voice', draw_count: 2 };
    const of = (...ids: string[]) => ids.map((item_id) => ({ item_id }));
    expect(sectionProblem(spoken, of('a', 'b', 'c'))).toBeNull();
    expect(sectionProblem(spoken, of('a', 'b', 'b'))).toBe('pool_too_small');
    expect(sectionProblem({ ...spoken, format: 'mcq' }, of('a', 'b'))).toBeNull();
  });
});
