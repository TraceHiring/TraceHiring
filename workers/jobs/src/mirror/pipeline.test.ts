// AT-D27 (spec d1 §5.1, §9): both mirror transports (`queue` and `service`) feed the same pipeline function with the
// same fixture message and give the same rows. Also the whole chain mirror -> quality -> integrity over the fakes.
import type { SqlTx } from '@trace/shared/jobs';
import { createLogger } from '@trace/shared/log';
import { MockLlmGrader, type LlmGrader } from '@trace/vendors';
import { DB_CONNECT_REFUSED } from '@trace/workers-http/pg-socket';
import { describe, expect, it } from 'vitest';
import { DB_UNAVAILABLE, processBatch } from '../queue/consumer.js';
import { fakeBatch, fakeMessage } from '../queue/test-fixtures.js';
import { inTx, mirrorHandlers, table } from './fake-db.test-helpers.js';
import {
  createStages,
  deliverViaService,
  isDbUnavailable,
  runStage,
  type StageDb,
} from './pipeline.js';
import {
  authority,
  fakeStages,
  progressOf,
  sessionWorld,
  type SessionWorld,
} from './world.test-helpers.js';

const lines: string[] = [];
const log = createLogger({ service: 'jobs', version: 'dev', sink: (line) => lines.push(line) });

const viaQueue = async (w: SessionWorld, grader: LlmGrader = new MockLlmGrader()) => {
  const msg = fakeMessage(structuredClone(w.message));
  await processBatch(fakeBatch([msg]), { stages: fakeStages(w, grader), log });
  return msg.acked() === 1 ? 'ack' : msg.retried() === 1 ? 'retry' : 'none';
};
const viaService = (w: SessionWorld, grader: LlmGrader = new MockLlmGrader()) =>
  deliverViaService(structuredClone(w.message), { stages: fakeStages(w, grader), log });

describe('AT-D27: one pipeline for both transports', () => {
  it('queue and service give identical rows for the same message', async () => {
    const q = await sessionWorld();
    const s = await sessionWorld();
    expect(await viaQueue(q)).toBe('ack');
    expect(await viaService(s)).toBe('ack');
    expect(s.db.tables).toEqual(q.db.tables);

    // and the chain completed: two separate cards, each pointer set by its own stage
    const quality = table(q.db, 'quality_cards')[0];
    const integrity = table(q.db, 'integrity_cards')[0];
    expect(quality).toMatchObject({ score: 50, meets_cutoff: true });
    expect(integrity).toMatchObject({ band: 'review', review_state: 'reviewed' });
    expect(table(q.db, 'reports')).toEqual([
      expect.objectContaining({
        quality_card_id: quality?.['id'],
        integrity_card_id: integrity?.['id'],
      }),
    ]);
    expect(
      table(q.db, 'idempotency_keys')
        .map((k) => k['scope'])
        .sort(),
    ).toEqual(['integrity_band', 'quality_score', 'session_mirror']);
  });

  it('a redelivery through either transport changes nothing', async () => {
    const w = await sessionWorld();
    expect(await viaQueue(w)).toBe('ack');
    const before = structuredClone(w.db.tables);
    expect(await viaService(w)).toBe('ack');
    expect(await viaQueue(w)).toBe('ack');
    expect(w.db.tables).toEqual(before);
  });

  it('a quality failure is retried on both transports; integrity still ran and waits (awaiting_quality)', async () => {
    const failing: LlmGrader = { grade: () => Promise.reject(new Error('down')) };
    const q = await sessionWorld();
    const s = await sessionWorld();
    expect(await viaQueue(q, failing)).toBe('retry');
    expect(await viaService(s, failing)).toBe('retry');
    expect(s.db.tables).toEqual(q.db.tables);
    expect(table(q.db, 'quality_cards')).toHaveLength(0);
    expect(table(q.db, 'integrity_cards')[0]?.['review_state']).toBe('awaiting_quality');

    // the retry completes both cards and flips the integrity card once
    expect(await viaQueue(q)).toBe('ack');
    expect(table(q.db, 'integrity_cards')).toHaveLength(1);
    expect(table(q.db, 'integrity_cards')[0]?.['review_state']).toBe('reviewed');
  });

  it('a body that is not a mirror message is acked unprocessed on both transports', async () => {
    const w = await sessionWorld();
    expect(
      await deliverViaService({ v: 2 }, { stages: fakeStages(w, new MockLlmGrader()), log }),
    ).toBe('ack');
    expect(table(w.db, 'sessions')).toHaveLength(0);
  });

  // M3a §3.7 (replaces the Wave 0 case that refused every progress message): the progress stage is real.
  it('a progress message is acked on both transports and gives the same in_progress row', async () => {
    const q = await sessionWorld();
    const s = await sessionWorld();
    const msg = fakeMessage(progressOf(q));
    await processBatch(fakeBatch([msg]), { stages: fakeStages(q, new MockLlmGrader()), log });
    expect([msg.acked(), msg.retried()]).toEqual([1, 0]);
    expect(
      await deliverViaService(progressOf(s), { stages: fakeStages(s, new MockLlmGrader()), log }),
    ).toBe('ack');
    expect(s.db.tables).toEqual(q.db.tables);
    expect(table(q.db, 'sessions')).toEqual([expect.objectContaining({ state: 'in_progress' })]);
    expect(table(q.db, 'idempotency_keys')).toHaveLength(0);
  });

  it('progress, then the final, through the queue: one final row, scored and banded once', async () => {
    const w = await sessionWorld();
    const stages = fakeStages(w, new MockLlmGrader());
    const first = fakeMessage(progressOf(w), 'p');
    const second = fakeMessage(
      { ...structuredClone(w.message), mirrorSeq: 2, authority: authority({ chainLength: 3 }) },
      'f',
    );
    await processBatch(fakeBatch([first, second]), { stages, log });
    expect([first.acked(), second.acked()]).toEqual([1, 1]);
    expect(table(w.db, 'sessions')).toEqual([
      expect.objectContaining({ state: 'submitted', mirror_seq: 2 }),
    ]);
    expect(table(w.db, 'quality_cards')).toHaveLength(1);
    expect(table(w.db, 'integrity_cards')).toHaveLength(1);
  });

  it('no log line carries answer text, a score or a band', () => {
    const all = lines.join('\n');
    expect(all).not.toMatch(/queue will retry|"score"|strong_concern|"band"/);
  });
});

// DC-M3a-5, A-24, lead ruling W1-3: errors of the connection or the transaction become db_unavailable before a stage
// turns them into its own constant code; a stage's own error never does.
describe('database outage classification (DC-M3a-5)', () => {
  const pgErr = (code: string) =>
    Object.assign(new Error('server said no'), { code, name: 'PostgresError' });

  it.each([
    ['a cut connection (no code)', new Error('Network connection lost.')],
    ['a refused port', new Error('proxy request failed, cannot connect to the specified address')],
    ['the capped socket', new Error(DB_CONNECT_REFUSED)],
    [
      'a driver code that is not a SQLSTATE',
      Object.assign(new Error('x'), { code: 'CONNECTION_CLOSED' }),
    ],
    ['a Node-style code', Object.assign(new Error('x'), { code: 'EPIPE' })],
    ['a closed connection', Object.assign(new Error('x'), { code: 'CONNECTION_ENDED' })],
    ['a destroyed connection', Object.assign(new Error('x'), { code: 'CONNECTION_DESTROYED' })],
    ['a connect timeout', Object.assign(new Error('x'), { code: 'CONNECT_TIMEOUT' })],
    ['a message that only looks like a code', new Error('network_lost')],
    ['admin shutdown 57P01', pgErr('57P01')],
    ['crash shutdown 57P02', pgErr('57P02')],
    ['cannot connect now 57P03', pgErr('57P03')],
    ['a connection exception 08006', pgErr('08006')],
    ['something thrown that is not an Error', 'down'],
  ])('%s is unavailable', (_label, err) => {
    expect(isDbUnavailable(err)).toBe(true);
  });

  it.each([
    ['a guard refusal 42501', pgErr('42501')],
    ['a unique violation 23505', pgErr('23505')],
    ['a serialization failure 40001', pgErr('40001')],
    ['a raise P0001', pgErr('P0001')],
    ['our own constant code', new Error('stage_db_unavailable')],
    ['a bad org', new Error('bad_org')],
    ['a missing binding', new Error('binding_unavailable')],
    ['a mirror stage code', new Error('mirror_session_not_final')],
    ['a progress stage code', new Error('progress_bad_message')],
    ['a quality stage code', new Error('quality_session_missing')],
    ['an integrity stage code', new Error('integrity_bad_events')],
    ['a sweep code', new Error('sweep_bad_limit')],
    // postgres.js client programming errors: our bug, never an outage
    ['an undefined parameter', Object.assign(new Error('x'), { code: 'UNDEFINED_VALUE' })],
    ['too many parameters', Object.assign(new Error('x'), { code: 'MAX_PARAMETERS_EXCEEDED' })],
    ['a call that is not tagged', Object.assign(new Error('x'), { code: 'NOT_TAGGED_CALL' })],
    ['an unsafe transaction', Object.assign(new Error('x'), { code: 'UNSAFE_TRANSACTION' })],
    ['a TypeError', new TypeError('Cannot read properties of undefined')],
    ['a RangeError', new RangeError('Invalid time value')],
    ['a TypeError with a connection code', Object.assign(new TypeError('x'), { code: 'EPIPE' })],
  ])('%s is not unavailable', (_label, err) => {
    expect(isDbUnavailable(err)).toBe(false);
  });

  it("runStage hands back the stage function's own error object, even one that reads like a cut", async () => {
    const own = new Error('Network connection lost.');
    const db: StageDb = { run: (_stage, _org, fn) => fn({ query: () => Promise.resolve([]) }) };
    const err = await runStage(db, 'mirror', 'org', () => Promise.reject(own)).catch(
      (e: unknown) => e,
    );
    expect(err).toBe(own);
  });

  it('a TypeError from the driver mid-transaction is the stage failure, not db_unavailable', async () => {
    const w = await sessionWorld();
    const db: StageDb = {
      run: (_stage, orgId, fn) =>
        inTx(w.db, orgId, mirrorHandlers, () =>
          fn({
            query: () => Promise.reject(new TypeError('Cannot convert undefined')),
          } as unknown as SqlTx),
        ),
    };
    await expect(stagesOn(w, db).progress(progressOf(w))).rejects.toThrow(/^progress_failed$/);
  });

  /** A StageDb over the fake world whose transaction or opening fails as told. */
  const failingDb = (
    w: SessionWorld,
    how: { open?: unknown; query?: unknown; commit?: unknown },
  ): StageDb => ({
    run: async (_stage, orgId, fn) => {
      if (how.open !== undefined) throw how.open;
      const out = await inTx(w.db, orgId, mirrorHandlers, (tx) =>
        fn(
          how.query === undefined
            ? tx
            : ({ query: () => Promise.reject(how.query) } as unknown as SqlTx),
        ),
      );
      if (how.commit !== undefined) throw how.commit;
      return out;
    },
  });
  const stagesOn = (w: SessionWorld, db: StageDb) =>
    createStages({ db, evidence: w.evidence, grader: new MockLlmGrader() });

  it('a lost connection mid-transaction is db_unavailable, not mirror_failed or progress_failed', async () => {
    const w = await sessionWorld();
    const stages = stagesOn(w, failingDb(w, { query: new Error('Network connection lost.') }));
    await expect(stages.mirror(w.message)).rejects.toThrow(new RegExp(`^${DB_UNAVAILABLE}$`));
    await expect(stages.progress(progressOf(w))).rejects.toThrow(new RegExp(`^${DB_UNAVAILABLE}$`));
  });

  it('a failure to open the connection or to commit is db_unavailable', async () => {
    const w = await sessionWorld();
    for (const how of [{ open: new Error(DB_CONNECT_REFUSED) }, { commit: pgErr('57P01') }]) {
      await expect(stagesOn(w, failingDb(w, how)).progress(progressOf(w))).rejects.toThrow(
        new RegExp(`^${DB_UNAVAILABLE}$`),
      );
    }
  });

  it("a database refusal keeps the stage's own constant code with its SQLSTATE", async () => {
    const w = await sessionWorld();
    const err = (await stagesOn(w, failingDb(w, { query: pgErr('42501') }))
      .progress(progressOf(w))
      .catch((e: unknown) => e)) as Error & { code?: string };
    expect(err.message).toBe('progress_failed');
    expect(err.code).toBe('42501');
  });

  it("a stage's own error (an R2 failure) is never an outage", async () => {
    const w = await sessionWorld();
    const evidence = {
      get: () => Promise.reject(new TypeError('r2 broke')),
      head: () => Promise.reject(new TypeError('r2 broke')),
    };
    const db: StageDb = { run: (_s, orgId, fn) => inTx(w.db, orgId, mirrorHandlers, fn) };
    const stages = createStages({ db, evidence, grader: new MockLlmGrader() });
    await expect(stages.mirror(w.message)).rejects.toThrow(/^mirror_failed$/);
  });

  it('a constant code of the stage database (missing binding) passes through as it is', async () => {
    const w = await sessionWorld();
    const stages = stagesOn(w, failingDb(w, { open: new Error('stage_db_unavailable') }));
    await expect(stages.progress(progressOf(w))).rejects.toThrow(/^stage_db_unavailable$/);
  });

  it('the consumer retries a db_unavailable stage with the A-24 delay and logs its class', async () => {
    const w = await sessionWorld();
    const lines: string[] = [];
    const quiet = createLogger({ service: 'jobs', version: 'dev', sink: (l) => lines.push(l) });
    const msg = fakeMessage(progressOf(w), 'p', 3);
    await processBatch(fakeBatch([msg]), {
      stages: stagesOn(w, failingDb(w, { query: new Error('Network connection lost.') })),
      log: quiet,
    });
    expect(msg.retryOptions()).toEqual([{ delaySeconds: 120 }]);
    expect(lines.join('\n')).toContain('"errorClass":"db_unavailable"');
    expect(table(w.db, 'sessions')).toHaveLength(0);
  });
});
