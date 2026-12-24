// The three lists of the sweep, put together (docs/progress/m4-prep/bridge.md §3.2, B-5): the order the one database function had,
// `order by rn, stage`. The same against the old function itself: supabase/tests/rls_m4_bridge_sweep.test.sql.
import { describe, expect, it } from 'vitest';
import { takeInTurn } from './pending.js';

const STAGES = ['session_mirror', 'quality_score', 'integrity_band'] as const;
const list = (stage: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ stage, id: `${stage}-${i + 1}` }));

/** A small generator with a seed, so that a failure can be run again. */
const numbers = (seed: number) => {
  let x = seed;
  return (below: number): number => {
    x = (x * 1_103_515_245 + 12_345) % 2_147_483_648;
    return x % below;
  };
};

describe('takeInTurn', () => {
  it('one row of each list, then the next of each, within a turn by the name of the stage', () => {
    const lists = [list('session_mirror', 2), list('quality_score', 1), list('integrity_band', 3)];
    expect(takeInTurn(lists, 10).map((r) => r.id)).toEqual([
      ...['integrity_band-1', 'quality_score-1', 'session_mirror-1'],
      ...['integrity_band-2', 'session_mirror-2', 'integrity_band-3'],
    ]);
    expect(takeInTurn(lists, 2).map((r) => r.id)).toEqual(['integrity_band-1', 'quality_score-1']);
    expect(takeInTurn(lists, 0)).toEqual([]);
    expect(takeInTurn([], 5)).toEqual([]);
  });

  it('property: equals sorting by (rank, stage) and cutting', () => {
    for (let seed = 1; seed <= 500; seed += 1) {
      const next = numbers(seed);
      const lists = STAGES.map((stage) => list(stage, next(8)));
      const limit = next(20);
      const sorted: string[] = [];
      for (let rank = 0; rank < 8; rank += 1) {
        for (const stage of [...STAGES].sort()) {
          const row = lists[STAGES.indexOf(stage)]?.[rank];
          if (row !== undefined) sorted.push(row.id);
        }
      }
      // The order in which the lists are handed in says nothing.
      const shuffled = next(2) === 0 ? lists : [...lists].reverse();
      expect(
        takeInTurn(shuffled, limit).map((r) => r.id),
        `seed ${seed}`,
      ).toEqual(sorted.slice(0, limit));
    }
  });
});
