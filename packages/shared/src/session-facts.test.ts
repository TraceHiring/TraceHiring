// The one path from the quality side to the integrity side (M4-23, rule 1): the kinds, ranges and sources here are those of the
// table's CHECKs, read from the migration that makes it.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PROBE_CONSISTENCY,
  SESSION_FACTS,
  SESSION_FACT_KINDS,
  SessionFact,
} from './session-facts.js';

const DIR = path.join(fileURLToPath(import.meta.url), '../../../../supabase/migrations');
/** The newest migration that says it: a later one may widen the list. */
const sqlOf = (constraint: string): string => {
  const found = readdirSync(DIR)
    .sort()
    .map((f) => readFileSync(path.join(DIR, f), 'utf8'))
    .flatMap((text) => {
      const at = text.lastIndexOf(`constraint ${constraint} check (case kind`);
      return at < 0 ? [] : [text.slice(at, text.indexOf('end)', at))];
    });
  const last = found.at(-1);
  if (last === undefined) throw new Error(`${constraint}: no migration has it`);
  return last;
};

describe('session facts', () => {
  it('kinds, ranges and sources are those of the migration', () => {
    const ranges = [
      ...sqlOf('session_facts_value').matchAll(/when '(\w+)' then value between (\d+) and (\d+)/g),
    ].map(([, kind, min, max]) => [kind, Number(min), Number(max)]);
    expect(ranges).toEqual(
      SESSION_FACT_KINDS.map((k) => [k, SESSION_FACTS[k].min, SESSION_FACTS[k].max]),
    );
    const sources = [
      ...sqlOf('session_facts_source').matchAll(/when '(\w+)' then source_version in \(([^)]*)\)/g),
    ].map(([, kind, list]) => [kind, [...(list ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1])]);
    expect(sources).toEqual(SESSION_FACT_KINDS.map((k) => [k, SESSION_FACTS[k].sources]));
  });

  const fact = (patch: object = {}) => ({
    ...{ kind: 'grader_instruction', sessionPosition: 1, value: 1, sourceVersion: 'injection-v1' },
    ...patch,
  });
  const ok = (value: unknown): boolean => SessionFact.safeParse(value).success;

  it('takes each kind at both ends of its range, and nothing beside it', () => {
    for (const kind of SESSION_FACT_KINDS) {
      const { min, max, sources } = SESSION_FACTS[kind];
      const at = (value: number) => ok(fact({ kind, value, sourceVersion: sources[0] }));
      expect([at(min - 1), at(min), at(max), at(max + 1), at(min + 0.5)], kind).toEqual([
        ...[false, true, true, false, false],
      ]);
    }
  });

  it('refuses a source of another kind, a fact about no item, and any other word', () => {
    expect(ok(fact({ sourceVersion: 'stt-v1' }))).toBe(false);
    expect(ok(fact({ sessionPosition: null }))).toBe(false);
    expect(ok(fact({ kind: 'score', value: 80 }))).toBe(false);
    expect(ok(fact({ score: 80 }))).toBe(false);
  });

  it('names no score, and the three words of the last question are its whole range', () => {
    expect(SESSION_FACT_KINDS.filter((k) => /score|points|percent|grade$/.test(k))).toEqual([]);
    const { min, max } = SESSION_FACTS.probe_consistency;
    expect(Object.values(PROBE_CONSISTENCY).sort()).toEqual([min, 1, max]);
  });
});
