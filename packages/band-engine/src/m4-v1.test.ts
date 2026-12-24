// The rule table m4-v1 against spec 5.4 (specs/m4-capture-integrity.md; AT-M4-04, A4-36). The file is the single source: migration
// M4-a seeds it, and scripts/test/band-rules-sync.test.mjs compares the two. Its parser is engine 3's; engine 2 refuses it.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseRuleTable, RuleTableError } from './index.js';
import m4v1 from './rules/m4-v1.json' with { type: 'json' };

interface Row {
  id: string;
  kinds: string[];
  family: string;
  tier: string;
  severity: string;
  validated: boolean;
  untrusted?: boolean;
  rawMedia?: boolean;
  cap?: string;
  needsOther?: boolean;
  minCount?: number;
  where?: Record<string, string>;
}
const rules = m4v1.rules as Row[];
const spec = readFileSync(
  resolve(import.meta.dirname, '../../..', 'specs/m4-capture-integrity.md'),
  'utf8',
);

/** The table of spec 5.4, a row for each rule: a cell with two names is two rules, taken in turn. */
const specRows = () => {
  const start = spec.indexOf('| Rule id | Signal | Family |');
  const rows = spec
    .slice(start, spec.indexOf('\nNo rule row for:', start))
    .split('\n')
    .slice(2)
    .map((r) =>
      r
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim()),
    );
  return rows.flatMap(
    ([ids = '', signals = '', family = '', tier = '', extra = '', valid = '']) => {
      const names = ids.split(', ');
      const at = <T>(list: T[], i: number) => (list.length === names.length ? list[i] : list[0]);
      return names.map((id, i) => ({
        id,
        kinds:
          names.length === 1
            ? signals.replace(/ `.*`$/, '').split(', ')
            : [at(signals.split(', '), i)],
        family: at(family.split(', '), i),
        tier: tier.split(' ')[0],
        severity: tier.split(' ')[1],
        extra,
        validated: valid === '**true**',
      }));
    },
  );
};

describe('rule table m4-v1', () => {
  it('is the table of spec 5.4, row by row', () => {
    const rows = specRows();
    expect(rows).toHaveLength(15);
    const plain = rules.map(({ id, kinds, family, tier, severity, validated }) => ({
      ...{ id, kinds, family, tier, severity, validated },
    }));
    expect(plain).toEqual(rows.map(({ extra, ...row }) => (void extra, row)));
    for (const { id, extra } of rows) {
      const rule = rules.find((r) => r.id === id);
      expect(rule?.untrusted === true, id).toBe(/\buntrusted\b/.test(extra));
      expect(rule?.rawMedia === true, id).toBe(extra.includes('rawMedia'));
      expect(rule?.cap === 'review', id).toBe(extra.includes('cap review'));
      expect(rule?.needsOther === true, id).toBe(extra.includes('needsOther'));
      expect(String(rule?.minCount ?? ''), id).toBe(/minCount (\d+)/.exec(extra)?.[1] ?? '');
    }
  });

  it('only three rules may raise a band before the study (founder, F-M4-1)', () => {
    expect(rules.filter((r) => r.validated).map((r) => r.id)).toEqual([
      ...['M4-PASTE', 'M4-UNTRUSTED', 'M4-GRADER'],
    ]);
    // Text aimed at the grader counts as one medium flag at most; the last question never counts alone.
    expect(rules.find((r) => r.id === 'M4-GRADER')?.cap).toBe('review');
    expect(rules.find((r) => r.id === 'M4-PROBE')).toMatchObject({
      ...{ needsOther: true, cap: 'review', where: { result: 'inconsistent' } },
    });
  });

  it('no shipped table has a proven match rule', () => {
    const match = ['similarity', 'copied_stream', 'stream_was_copied', 'duplicate_material'];
    const proven = rules.filter((r) => r.validated && r.kinds.some((k) => match.includes(k)));
    expect(
      proven,
      'a match rule is validated: decide the match kinds again (A4-36, AT-M4-10)',
    ).toEqual([]);
    // The constant T1 of a public match entry is true only while every such rule is T1.
    const tiers = rules.filter((r) => r.kinds.some((k) => match.includes(k))).map((r) => r.tier);
    expect(new Set(tiers)).toEqual(new Set(['T1']));
  });

  // The class of an input is recorded for everybody, an accommodation or not: it is context and never counts.
  it('what comes of the input class alone is in no rule', () => {
    for (const kind of ['assisted_input', 'input_nokey']) {
      expect(
        rules.filter((r) => r.kinds.includes(kind)),
        kind,
      ).toEqual([]);
    }
  });

  it('has the ten families of spec 4.6 and no photo factor; photo and screen have no rule', () => {
    const listed = /these ten and no others:\*\* `([a-z_, ]+)`/.exec(spec)?.[1]?.split(', ');
    expect(m4v1.families).toEqual(listed);
    expect([m4v1.coverageFloorPermille, m4v1.coveragePhotoMissingFactorPermille]).toEqual([
      ...[700, 1000],
    ]);
    const used = rules.map((r) => r.family);
    expect(m4v1.families.filter((f) => !used.includes(f))).toEqual(['photo', 'screen']);
  });

  it('cannot be read by engine 2: a pinned engine is never handed a table it does not know', () => {
    expect(() => parseRuleTable(m4v1)).toThrow(RuleTableError);
  });
});
