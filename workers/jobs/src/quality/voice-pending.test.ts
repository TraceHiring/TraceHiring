// W1-1 and W0-24 in the quality stage (docs/progress/m3b-wave1-preflight.md §7; specs/m3b-candidate-experience.md §3.6;
// rules 1, 2): a test with a voice section gets no Answer Quality result before M5 scores speech, and a candidate who
// withdrew gets none at all. Both end the stage with a reason code, before an answer is read, and write nothing: no run, no
// score that a cutoff could use, no card, no key. The real statements: db-test/m3b-mirror.db.test.ts.
import { MockLlmGrader, type LlmGrader } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { inTx, qualityHandlers, table, type FakeDb } from './fake-db.test-helpers.js';
import { runQuality } from './handler.js';
import { SQL } from './store.js';
import { Q2, qualityWorldV2 } from './world-v2.test-helpers.js';

const WRITES = ['grader_runs', 'scores', 'quality_cards', 'idempotency_keys'];
const ANSWERS: readonly string[] = [SQL.served, SQL.responses, SQL.drawn, SQL.items];

const run = async (db: FakeDb, message: ReturnType<typeof qualityWorldV2>['message']) => {
  let graded = 0;
  const mock = new MockLlmGrader();
  const grader: LlmGrader = {
    grade: (r) => {
      graded += 1;
      return mock.grade(r);
    },
  };
  const log: string[] = [];
  const outcome = await inTx(
    db,
    message.orgId,
    qualityHandlers,
    (tx) => runQuality(message, { tx, grader }),
    log,
  );
  return { outcome, graded, log };
};
const expectNothing = (db: FakeDb) => {
  for (const t of WRITES) expect([t, table(db, t).length]).toEqual([t, 0]);
  expect(table(db, 'reports')[0]?.['quality_card_id']).toBeNull();
};

/** The world's version with its written section turned into a voice section: package 3. */
const voiceWorld = () => {
  const w = qualityWorldV2({ packageVersion: 3, written: true });
  table(w.db, 'sections').find((s) => s['id'] === Q2.sW)!['format'] = 'voice';
  return w;
};

describe('a test with a voice section has no result yet (W1-1)', () => {
  it('ends with quality_voice_pending, reads no answer and writes nothing', async () => {
    const w = voiceWorld();
    const { outcome, graded, log } = await run(w.db, w.message);
    expect(outcome).toBe('quality_voice_pending');
    expect(graded).toBe(0);
    expect(log.filter((sql) => ANSWERS.includes(sql))).toEqual([]);
    expectNothing(w.db);
  });

  it('a redelivery ends the same way', async () => {
    const w = voiceWorld();
    await run(w.db, w.message);
    expect((await run(w.db, w.message)).outcome).toBe('quality_voice_pending');
    expectNothing(w.db);
  });

  it('a package 3 version without a voice section is scored as package 2', async () => {
    const v3 = qualityWorldV2({ packageVersion: 3 });
    const v2 = qualityWorldV2();
    expect((await run(v3.db, v3.message)).outcome).toBe('scored');
    await run(v2.db, v2.message);
    const score = (db: FakeDb) => table(db, 'scores').map((s) => [s['score'], s['section_scores']]);
    expect(score(v3.db)).toEqual(score(v2.db));
  });
});

describe('a candidate who withdrew is not scored (W0-24)', () => {
  it.each([
    ['a request after the end', false],
    ['a request on a voice test', true],
  ])('%s: ends with quality_withdrawn before an answer is read', async (_label, voice) => {
    const w = voice ? voiceWorld() : qualityWorldV2({ written: true });
    table(w.db, 'sessions')[0]!['invitation_id'] = Q2.invitation;
    table(w.db, 'withdrawal_requests').push({ org_id: Q2.org, invitation_id: Q2.invitation });
    const { outcome, graded, log } = await run(w.db, w.message);
    expect(outcome).toBe('quality_withdrawn');
    expect(graded).toBe(0);
    expect(log.filter((sql) => ANSWERS.includes(sql))).toEqual([]);
    expectNothing(w.db);
  });

  it('an answer other than yes or no stops the stage', async () => {
    const w = qualityWorldV2();
    const handlers = { ...qualityHandlers, [SQL.withdrawn]: () => [] };
    await expect(
      inTx(w.db, w.message.orgId, handlers, (tx) =>
        runQuality(w.message, { tx, grader: new MockLlmGrader() }),
      ),
    ).rejects.toThrow(/^quality_bad_withdrawal$/);
    expectNothing(w.db);
  });
});
