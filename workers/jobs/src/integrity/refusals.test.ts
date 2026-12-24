// What the integrity stage refuses to band (specs/d1-demo-slice.md §5.1, §5.2; L-4, L-28, F1; rule 3): a row, a rule table or an
// evidence file that is missing or of another shape ends the stage with its constant code and nothing of it is stored; a band
// made up from half of the evidence would look like any other. Found by the coverage list (M3A-REV-10). Synthetic data only.
import type { BandOutput } from '@trace/band-engine';
import { describe, expect, it } from 'vitest';
import { flagRows, ruleTableOf, timelineRows, type RuleTableRow } from './band-call.js';
import {
  inTx,
  integrityHandlers,
  table,
  type FakeDb,
  type Handler,
} from './fake-db.test-helpers.js';
import { runIntegrity } from './handler.js';
import { gapSignals, MAX_EVENTS_BYTES, parseEventLines } from './load.js';
import { SQL } from './store.js';
import {
  addQualityCard,
  D1_RULES,
  fullscreenExit,
  IDS,
  integrityWorld,
  ndjson,
  paste,
  STARTED_AT,
  tabHidden,
  type IntegrityWorld,
} from './world.test-helpers.js';

type Handlers = Record<string, Handler>;
const run = (w: IntegrityWorld, handlers: Handlers = {}, message = w.message) =>
  inTx(w.db, message.orgId, { ...integrityHandlers, ...handlers }, (tx) =>
    runIntegrity(message, { tx, evidence: w.evidence }),
  );
/** The code a run fails with, or 'ok'. */
const codeOf = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
    return 'ok';
  } catch (err) {
    return err instanceof Error ? err.message : 'non-error';
  }
};
const STORED = ['signals', 'results', 'flags', 'integrity_cards', 'timeline', 'idempotency_keys'];
const expectNothing = (db: FakeDb) => {
  for (const name of STORED) expect([name, table(db, name)]).toEqual([name, []]);
};
const none: Handler = () => [];

describe('a session or a rule table that is not the one of the message', () => {
  it('another ruleset than the session is pinned to: integrity_pin_mismatch', async () => {
    const w = await integrityWorld();
    Object.assign(table(w.db, 'sessions')[0] ?? {}, { ruleset_version_id: IDS.bandRules });
    expect(await codeOf(run(w))).toBe('integrity_pin_mismatch');
    expectNothing(w.db);
  });

  it.each<[string, string, (w: IntegrityWorld) => void]>([
    [
      'no rule table',
      'integrity_no_rule_table',
      ({ db }) => {
        db.tables['band_rule_versions'] = [];
      },
    ],
    [
      'a rule table that is none',
      'integrity_bad_rule_table',
      ({ db }) => Object.assign(table(db, 'band_rule_versions')[0] ?? {}, { rules: [{ id: 'x' }] }),
    ],
    [
      'a signal catalog this code does not know',
      'integrity_unknown_catalog',
      ({ message }) => {
        message.signalCatalogVersion = 'd1-signals-v9' as typeof message.signalCatalogVersion;
      },
    ],
    [
      'a cutoff that is neither met nor missed',
      'integrity_bad_gate',
      ({ db }) => Object.assign(table(db, 'quality_cards')[0] ?? {}, { meets_cutoff: null }),
    ],
  ])('%s: %s', async (_what, code, change) => {
    const w = await integrityWorld();
    change(w);
    expect(await codeOf(run(w))).toBe(code);
    expectNothing(w.db);
  });
});

describe('a card that is final', () => {
  it('is never touched again, also when the key of its run was lost (n-6)', async () => {
    const w = await integrityWorld();
    await run(w);
    w.db.tables['idempotency_keys'] = [];
    const before = structuredClone(w.db.tables);
    // Another file than the band was made from: it is not even read.
    w.evidence.objects.clear();
    const { gets } = w.evidence;
    expect(await codeOf(run(w))).toBe('ok');
    expect(w.db.tables).toEqual(before);
    expect(w.evidence.gets).toBe(gets);
  });

  it('written by another run in between: this one is tried again', async () => {
    const w = await integrityWorld();
    let read = 0;
    const card: Handler = (db, p) => {
      read += 1;
      const rows = integrityHandlers[SQL.card]?.(db, p) ?? [];
      return read === 1 ? rows : rows.map((r) => ({ ...r, review_state: 'awaiting_quality' }));
    };
    expect(await codeOf(run(w, { [SQL.card]: card }))).toBe('integrity_retry');
    expectNothing(w.db);
  });
});

describe('a write the database did not take', () => {
  it.each<[string, Handlers]>([
    ['integrity_result_not_stored', { [SQL.result]: none }],
    ['integrity_card_not_stored', { [SQL.card]: none }],
    ['integrity_report_missing', { [SQL.pointer]: none }],
    ['integrity_pointer_mismatch', { [SQL.pointer]: () => [{ integrity_card_id: 'another' }] }],
  ])('%s: nothing is kept', async (code, handlers) => {
    const w = await integrityWorld();
    expect(await codeOf(run(w, handlers))).toBe(code);
    expectNothing(w.db);
    expect(table(w.db, 'reports')[0]?.['integrity_card_id']).toBeNull();
  });

  it.each(['photo_missing', 'engine_version', 'band', 'input_hash'])(
    'a stored result without its %s is no result',
    async (column) => {
      const w = await integrityWorld();
      const result: Handler = (db, p) =>
        (integrityHandlers[SQL.result]?.(db, p) ?? []).map((r) => ({ ...r, [column]: null }));
      expect(await codeOf(run(w, { [SQL.result]: result }))).toBe('integrity_bad_result');
      expectNothing(w.db);
    },
  );

  it('an awaiting card that did not move: integrity_flip_failed, and it still waits', async () => {
    const w = await integrityWorld({ meetsCutoff: null });
    await run(w);
    addQualityCard(w.db, true);
    expect(await codeOf(run(w, { [SQL.flip]: none }))).toBe('integrity_flip_failed');
    expect(table(w.db, 'integrity_cards')[0]?.['review_state']).toBe('awaiting_quality');
    expect(table(w.db, 'flags')).toEqual([]);
    expect(await codeOf(run(w))).toBe('ok');
    expect(table(w.db, 'integrity_cards')[0]?.['review_state']).toBe('reviewed');
  });
});

describe('what leaves the stage when the driver fails', () => {
  it('a constant code, whatever was thrown', async () => {
    const w = await integrityWorld();
    for (const value of ['Row: secret', null]) {
      const query = () => Promise.reject(value as unknown as Error);
      const work = runIntegrity(w.message, { tx: { query }, evidence: w.evidence });
      expect(await codeOf(work)).toBe('integrity_failed');
    }
  });
});

describe('the evidence file', () => {
  const at = { startedAt: STARTED_AT, lastEventSeq: 9 };

  it('its last line needs no line end, and an empty line says nothing', () => {
    const lines = [paste(1, 1_000), paste(2, 2_000)];
    const whole = parseEventLines(ndjson(lines), at);
    expect(whole.map((s) => s.seq)).toEqual([1, 2]);
    expect(parseEventLines(ndjson(lines).trimEnd(), at)).toEqual(whole);
    expect(parseEventLines(`\n${ndjson(lines).replace('\n', '\n\n')}\n`, at)).toEqual(whole);
  });

  it('larger than its own size says: refused before it is hashed', async () => {
    const w = await integrityWorld();
    const key = w.message.evidence.eventsKey;
    w.evidence.put(key, new Uint8Array(MAX_EVENTS_BYTES + 1), {}, 10);
    expect(await codeOf(run(w))).toBe('integrity_events_too_large');
    expectNothing(w.db);
  });

  it('a gap whose times are none is refused, not counted as no time', () => {
    const gap = { from: STARTED_AT, to: STARTED_AT, label: 'connectivity' as const };
    expect(gapSignals({ ...at, gaps: [gap] })).toMatchObject([{ seq: 10, offsetMs: 0 }]);
    expect(() => gapSignals({ ...at, gaps: [{ ...gap, from: 'then' }] })).toThrow(
      /^integrity_bad_events$/,
    );
    expect(() => gapSignals({ ...at, gaps: [{ ...gap, to: 'later' }] })).toThrow(
      /^integrity_bad_gaps$/,
    );
  });
});

describe('the rows made from a band', () => {
  const row: RuleTableRow = {
    ...{ id: IDS.bandRules, version_no: 1, families: JSON.stringify(D1_RULES.families) },
    ...{ rules: JSON.stringify(D1_RULES.rules), signal_settings: '{}' },
    coverage_floor_permille: D1_RULES.coverageFloorPermille,
    coverage_photo_missing_factor_permille: D1_RULES.coveragePhotoMissingFactorPermille,
  };
  const flag: BandOutput['flags'][number] = {
    ...{ ruleId: 'D1-PASTE', family: 'paste', tier: 'T3', severity: 'medium' },
    ...{ count: 1, firstAtMs: 1_000, signalSeqs: [1], observed: {} },
  };
  const output = (flags: BandOutput['flags']) => ({ flags, context: [] }) as unknown as BandOutput;
  const signals = parseEventLines(ndjson([paste(1, 1_000)]), {
    startedAt: STARTED_AT,
    lastEventSeq: 1,
  });

  it('a flag of a rule that the table does not have, or of a signal that nobody stored: refused', () => {
    const rules = ruleTableOf(row);
    expect(flagRows(rules, output([flag]))).toHaveLength(1);
    expect(() => flagRows(rules, output([{ ...flag, ruleId: 'D1-UNKNOWN' }]))).toThrow(
      /^integrity_bad_rule_table$/,
    );
    expect(timelineRows(output([flag]), signals)).toHaveLength(1);
    for (const signalSeqs of [[], [7]]) {
      expect(() => timelineRows(output([{ ...flag, signalSeqs }]), signals)).toThrow(
        /^integrity_bad_band_output$/,
      );
    }
  });

  it('two entries of one moment stand in the order they were recorded', async () => {
    // The file has them the other way round.
    const w = await integrityWorld({ lines: [fullscreenExit(3, 5_000), tabHidden(2, 5_000)] });
    await run(w);
    expect(table(w.db, 'timeline').map((t) => [t['position'], t['signal_kind']])).toEqual([
      [1, 'tab_hidden'],
      [2, 'fullscreen_exit'],
    ]);
  });
});
