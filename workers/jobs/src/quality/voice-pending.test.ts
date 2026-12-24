// W1-1 and W0-24 in the quality stage (docs/progress/m3b-wave1-preflight.md §7; specs/m3b-candidate-experience.md §3.6;
// rules 1, 2): a test with a voice section gets no Answer Quality result before M5 scores speech, and a candidate who
// withdrew gets none at all. Both end the stage with a reason code, before an answer is read, and write nothing: no run, no
// score that a cutoff could use, no card, no key. The real statements: db-test/m3b-mirror.db.test.ts.
import { MockLlmGrader, type LlmGrader } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { inTx, qualityHandlers, shared, table, type FakeDb } from './fake-db.test-helpers.js';
import { runQuality } from './handler.js';
import { QUALITY_LAYOUT_CODES, checkServedLayout } from '@trace/shared/session-layout';
import { SQL } from './store.js';
import { Q2, qualityWorldV2 } from './world-v2.test-helpers.js';
import { IDS, qualityWorld } from './world.test-helpers.js';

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

// The M4 bridge (docs/progress/m4-prep/bridge.md §3.2): package 4 is the package of bundle b2, whatever its sections are.
describe('package 4', () => {
  it('a b2 package without voice or typing is scored by today’s rule', async () => {
    const v4 = qualityWorldV2({ packageVersion: 4, written: true });
    const v2 = qualityWorldV2({ written: true });
    expect((await run(v4.db, v4.message)).outcome).toBe('scored');
    await run(v2.db, v2.message);
    const score = (db: FakeDb) => table(db, 'scores').map((s) => [s['score'], s['section_scores']]);
    expect(score(v4.db)).toEqual(score(v2.db));
  });

  it('a typing test waits, like a voice test: no answer is read and nothing written', async () => {
    const w = qualityWorldV2({ packageVersion: 4, written: true });
    const section = table(w.db, 'sections').find((s) => s['id'] === Q2.sW)!;
    section['format'] = 'typing';
    const { outcome, graded, log } = await run(w.db, w.message);
    expect(outcome).toBe('quality_typing_pending');
    expect(graded).toBe(0);
    expect(log.filter((sql) => ANSWERS.includes(sql))).toEqual([]);
    expectNothing(w.db);
    // With a voice section beside it the older name stays.
    table(w.db, 'sections').find((s) => s['id'] === Q2.sP)!['format'] = 'voice';
    expect((await run(w.db, w.message)).outcome).toBe('quality_voice_pending');
  });

  it('a version of a package nobody knows still fails closed', async () => {
    const w = qualityWorldV2({ packageVersion: 5 });
    await expect(run(w.db, w.message)).rejects.toThrow(/^quality_bad_package$/);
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

  it('a withdrawal while the first answer is graded: no other answer reaches the grader (D3-SEC-3)', async () => {
    const { db, message } = qualityWorld();
    table(db, 'sessions')[0]!['invitation_id'] = IDS.invitation;
    // A second written answer (item 4, never served in this world).
    table(db, 'session_items').push({
      ...{ org_id: IDS.org, id: IDS.r4, session_id: IDS.session },
      ...{ item_version_id: IDS.i4, position: 4 },
    });
    table(db, 'responses').push({
      ...{ org_id: IDS.org, session_id: IDS.session, session_item_id: IDS.r4 },
      ...{ answer_kind: 'text', final_text: 'An index answers it.' },
    });
    const graded: string[] = [];
    const mock = new MockLlmGrader();
    const run = (withdrawAfter: number) =>
      shared(db, IDS.org, qualityHandlers, (tx) =>
        runQuality(message, {
          tx,
          grader: {
            grade: (r) => {
              graded.push(r.item.id);
              if (graded.length === withdrawAfter) {
                table(db, 'withdrawal_requests').push({
                  ...{ org_id: IDS.org, invitation_id: IDS.invitation },
                });
              }
              return mock.grade(r);
            },
          },
        }),
      );
    expect(await run(1)).toBe('quality_withdrawn');
    expect(graded).toEqual([IDS.i3]);
    expectNothing(db);
    // Without the withdrawal both are graded.
    table(db, 'withdrawal_requests').length = 0;
    graded.length = 0;
    expect(await run(0)).toBe('scored');
    expect(graded).toEqual([IDS.i3, IDS.i4]);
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

describe('the place of a retake (B-18; D3-SEC-4)', () => {
  const [INLINE, POOL] = [Q2.sA, Q2.sP];
  const check = (served: Parameters<typeof checkServedLayout>[2]['served']) =>
    checkServedLayout(
      [
        { id: INLINE, drawCount: null },
        { id: POOL, drawCount: 1 },
      ],
      [
        { itemVersionId: Q2.iA1, sectionId: INLINE },
        { itemVersionId: Q2.iA2, sectionId: INLINE },
      ],
      { poolSectionIds: [POOL], draws: [{ sectionId: POOL, itemVersionIds: [Q2.b1] }], served },
      QUALITY_LAYOUT_CODES,
    );

  it('is that of the drawn item it replaces', () => {
    const first = { position: 3, itemVersionId: Q2.b1, sectionId: POOL };
    const retake = { ...first, itemVersionId: Q2.b2, attempt: 2 as const, retakeOf: Q2.b1 };
    expect(() => check([first, retake])).not.toThrow();
    expect(() => check([first, { ...retake, position: 2 }])).toThrow(
      /^quality_bad_served_position$/,
    );
    expect(() => check([first, { ...retake, retakeOf: Q2.b3 }])).toThrow(/^quality_bad_draws$/);
  });

  it('is never in an inline section, not even for an item of that section', () => {
    const first = { position: 1, itemVersionId: Q2.iA1, sectionId: INLINE };
    const retake = { ...first, itemVersionId: Q2.iA2, attempt: 2 as const, retakeOf: Q2.iA1 };
    expect(() => check([first, retake])).toThrow(/^quality_bad_served_position$/);
  });
});
