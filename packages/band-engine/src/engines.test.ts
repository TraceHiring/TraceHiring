// AT-M4-02: a stored result is only ever computed again by the engine it was computed with. `fixtures/engine-2.json` holds 240 answers
// of band-engine-2, recorded on 2026-12-24 before its files were moved: 180 random tables and 60 inputs for the shipped d1-v1. The
// file is never written again to make this test pass; a changed answer is a changed engine, and that is another version.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canonicalJson,
  computeBand,
  type BandInput,
  type BandOutput,
  type RuleTable,
} from './index.js';
import d1v1 from './rules/d1-v1.json' with { type: 'json' };

interface Recorded {
  table: RuleTable | 'd1-v1';
  input: BandInput;
  output: BandOutput;
}
const text = readFileSync(resolve(import.meta.dirname, '..', 'fixtures/engine-2.json'), 'utf8');
const cases = JSON.parse(text) as Recorded[];
const tableOf = (t: Recorded['table']) => (t === 'd1-v1' ? (d1v1 as RuleTable) : t);

describe('engine 2', () => {
  it('output files recorded at the base commit stay byte-identical', () => {
    expect(cases).toHaveLength(240);
    const again = cases.map(({ table, input }) =>
      canonicalJson({ table, input, output: computeBand(tableOf(table), input) }),
    );
    expect(`[\n${again.join(',\n')}\n]\n`).toBe(text.replaceAll('\r\n', '\n'));
  });
  it('the recording has every band, flags, context and settings that switch a signal off', () => {
    expect(new Set(cases.map((c) => c.output.band)).size).toBe(4);
    expect(new Set(cases.map((c) => c.output.engineVersion))).toEqual(new Set(['band-engine-2']));
    expect(cases.filter((c) => c.output.flags.length > 1).length).toBeGreaterThan(20);
    const off = cases.filter((c) => c.output.context.some((x) => x.disabledBySettings === true));
    expect(off.length).toBeGreaterThan(20);
  });
});
