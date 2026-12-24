// The parts of a band's input and of a rule table that must be an object, a list or a word (specs/d1-demo-slice.md §5.2; rule 3):
// anything else is refused with its own code and place, never read as "nothing there", which would be a clear band. Found by
// the coverage list (M3A-REV-10). Synthetic values only.
import { describe, expect, it } from 'vitest';
import {
  BandInputError,
  computeBand,
  parseRuleTable,
  RuleTableError,
  type BandInput,
} from './index.js';
import d1v1 from './rules/d1-v1.json' with { type: 'json' };

const table = parseRuleTable(d1v1);
const input: BandInput = {
  events: [{ seq: 1, atMs: 1_000, kind: 'paste', attrs: { len: 5 } }],
  coverage: { activeMs: 60_000, coveredMs: 60_000 },
  capturedFamilies: ['paste'],
  photoMissing: false,
  signalSettings: {},
};
const thrown = (work: () => unknown): unknown => {
  try {
    work();
  } catch (err) {
    return err;
  }
  return null;
};

describe('computeBand', () => {
  it.each([
    ['attrs', 'bad_event', { events: [{ ...input.events[0], attrs: null }] }],
    ['attrs as a list', 'bad_event', { events: [{ ...input.events[0], attrs: [] }] }],
    ['coverage', 'bad_coverage', { coverage: null }],
    ['coverage as a list', 'bad_coverage', { coverage: [60_000, 60_000] }],
    ['the captured families', 'bad_captured_families', { capturedFamilies: { 0: 'paste' } }],
    ['one captured family', 'bad_captured_families', { capturedFamilies: [1] }],
  ])('%s of another kind: %s', (_what, code, change) => {
    expect(computeBand(table, input).band).toBe('review');
    const err = thrown(() => computeBand(table, { ...input, ...change } as unknown as BandInput));
    expect(err).toBeInstanceOf(BandInputError);
    expect(err).toMatchObject({ code });
  });
});

describe('parseRuleTable', () => {
  it('a rule whose family is no word is a bad rule, not one of an unknown family', () => {
    const [first, ...rest] = d1v1.rules;
    for (const [family, code] of [
      [null, 'bad_rule'],
      [['paste'], 'bad_rule'],
      ['other', 'unknown_family'],
    ]) {
      const err = thrown(() => parseRuleTable({ ...d1v1, rules: [{ ...first, family }, ...rest] }));
      expect(err).toBeInstanceOf(RuleTableError);
      expect(err).toMatchObject({ code });
    }
  });
});
