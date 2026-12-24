// AT-D16 sweep case (spec d1 §5.1 "Sweep (L-18)"): a missing card or an `awaiting_quality` card is re-run from the
// R2 mirror.json once; a second sweep is a no-op. The fake below answers private.sweep_pending with the §3.4
// conditions over the shared fake tables (the age threshold is left out; the real function is proven in db-test/ and
// pgTAP rls_d1_sweep). M3a (§4.3, DB-1, DB-14): an in_progress row is listed for the mirror (replayed from
// mirror.json or suspend.json), and only submitted sessions for scoring and banding, so a suspended one never is. M3b
// (specs/m3b-candidate-experience.md §3.6, W1-1): nothing is listed for a candidate who withdrew, and no quality stage for a
// test with a voice section.
import type { MirrorQueueMessage } from '@trace/shared/contracts/candidate';
import { createLogger } from '@trace/shared/log';
import { MockLlmGrader, type LlmGrader } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { inTx, table, type FakeDb, type Handler } from '../mirror/fake-db.test-helpers.js';
import {
  ALL_HANDLERS,
  authority,
  fakeStages,
  progressOf,
  sessionWorld,
  type SessionWorld,
} from '../mirror/world.test-helpers.js';
import { createStages } from '../mirror/pipeline.js';
import {
  atV3,
  progressV3,
  sessionWorldV3,
  withdrawnV3,
  type SessionWorldV3,
} from '../mirror/world-v3.test-helpers.js';
import { processBatch } from '../queue/consumer.js';
import { runSweep } from '../queue/sweep.js';
import { fakeBatch, fakeMessage } from '../queue/test-fixtures.js';
import { MAX_SWEEP_LIMIT, SWEEP_MARK_SQL, SWEEP_SQL, markSwept, sweepPending } from './pending.js';

const log = createLogger({ service: 'jobs', version: 'dev', sink: () => undefined });

/** private.sweep_pending over the fake: DEFINER, so it sees every org whatever trace.job_org_id is. */
const sweepHandler: Handler = (db: FakeDb, [limit]) => {
  const out: Record<string, unknown>[] = [];
  const sessions = table(db, 'sessions');
  for (const i of table(db, 'invitations')) {
    if (
      i['status'] === 'started' &&
      i['session_id'] != null &&
      !sessions.some((s) => s['id'] === i['session_id'])
    ) {
      const rs = table(db, 'consents').find((c) => c['invitation_id'] === i['id'])?.[
        'ruleset_version_id'
      ];
      out.push({
        org_id: i['org_id'],
        session_id: i['session_id'],
        ruleset_version_id: rs,
        stage: 'session_mirror',
      });
    }
  }
  for (const s of sessions) {
    const row0 = {
      org_id: s['org_id'],
      session_id: s['id'],
      ruleset_version_id: s['ruleset_version_id'],
    };
    if (s['state'] === 'in_progress') out.push({ ...row0, stage: 'session_mirror' });
    if (s['state'] !== 'submitted' && s['state'] !== 'auto_submitted') continue;
    const withdrew = table(db, 'withdrawal_requests').some(
      (r) => r['invitation_id'] === s['invitation_id'],
    );
    if (withdrew) continue;
    const voice = table(db, 'sections').some(
      (x) => x['test_version_id'] === s['test_version_id'] && x['format'] === 'voice',
    );
    const q = table(db, 'quality_cards').some((c) => c['session_id'] === s['id']);
    const card = table(db, 'integrity_cards').find((c) => c['session_id'] === s['id']);
    const row = {
      org_id: s['org_id'],
      session_id: s['id'],
      ruleset_version_id: s['ruleset_version_id'],
    };
    if (!q && !voice) out.push({ ...row, stage: 'quality_score' });
    if (card === undefined || (card['review_state'] === 'awaiting_quality' && q)) {
      out.push({ ...row, stage: 'integrity_band' });
    }
  }
  // W1-14: a marked row is left out before the limit (the 3 hours are the database's; tests delete marks instead).
  const marked = table(db, 'sweep_marks');
  const listed = out.filter(
    (r) =>
      !marked.some(
        (m) =>
          m['org_id'] === r['org_id'] &&
          m['session_id'] === r['session_id'] &&
          m['stage'] === r['stage'],
      ),
  );
  return listed.slice(0, Number(limit));
};
/** private.sweep_mark over the fake: upserts one mark per (org, session, stage). */
const markHandler: Handler = (db: FakeDb, [json]) => {
  const marks = table(db, 'sweep_marks');
  const rows = JSON.parse(String(json)) as Record<string, unknown>[];
  marks.push(...rows);
  return [{ marked: rows.length }];
};
const HANDLERS: Record<string, Handler> = {
  ...ALL_HANDLERS,
  [SWEEP_SQL]: sweepHandler,
  [SWEEP_MARK_SQL]: markHandler,
};
/** Three hours later: every mark has expired. */
const expireMarks = (w: Pick<SessionWorld, 'db'>): void => {
  table(w.db, 'sweep_marks').length = 0;
};

/** One cron tick: sweep_pending as trace_worker (no job org), mirror.json from R2, sends collected. */
const tick = async (w: Pick<SessionWorld, 'db' | 'evidence'>) => {
  const sent: MirrorQueueMessage[] = [];
  const result = await runSweep({
    pendingStages: (limit) => inTx(w.db, null, HANDLERS, (tx) => sweepPending(tx, limit)),
    readMirror: async (key) => {
      const o = await w.evidence.get(key);
      return o === null ? null : o.text();
    },
    send: (m) => {
      sent.push(m);
      return Promise.resolve();
    },
    mark: (rows) => inTx(w.db, null, HANDLERS, (tx) => markSwept(tx, rows)),
    log,
  });
  return { result, sent };
};

/** The consumer delivering what the sweep re-enqueued. */
const deliver = async (
  w: SessionWorld,
  messages: readonly MirrorQueueMessage[],
  grader: LlmGrader,
) => {
  const raws = messages.map((m, i) => fakeMessage(m, `m${i}`));
  await processBatch(fakeBatch(raws), { stages: fakeStages(w, grader), log });
  return raws.map((r) => (r.acked() === 1 ? 'ack' : 'retry'));
};

describe('sweep (AT-D16, L-18)', () => {
  it('a late quality card: awaiting_quality is re-run from mirror.json once, and the next sweep is a no-op', async () => {
    const w = await sessionWorld();
    const down: LlmGrader = { grade: () => Promise.reject(new Error('down')) };
    expect(await deliver(w, [w.message], down)).toEqual(['retry']); // the message then dead-letters
    expect(table(w.db, 'quality_cards')).toHaveLength(0);
    expect(table(w.db, 'integrity_cards')[0]?.['review_state']).toBe('awaiting_quality');

    const first = await tick(w);
    expect(first.result).toMatchObject({ pending: 1, enqueued: 1, skipped: 0 });
    expect(first.sent).toEqual([w.message]);
    expect(await deliver(w, first.sent, new MockLlmGrader())).toEqual(['ack']);
    expect(table(w.db, 'quality_cards')).toHaveLength(1);
    expect(table(w.db, 'integrity_cards')).toHaveLength(1);
    expect(table(w.db, 'integrity_cards')[0]?.['review_state']).toBe('reviewed');

    const second = await tick(w);
    expect(second.result).toEqual({ pending: 0, enqueued: 0, skipped: 0 });
    expect(second.sent).toHaveLength(0);
  });

  it('a lost enqueue: the session is mirrored from mirror.json once, all three stages run, then nothing is pending', async () => {
    const w = await sessionWorld();
    const first = await tick(w);
    expect(first.sent).toEqual([w.message]);
    expect(await deliver(w, first.sent, new MockLlmGrader())).toEqual(['ack']);
    expect(table(w.db, 'sessions')).toHaveLength(1);
    expect(table(w.db, 'quality_cards')).toHaveLength(1);
    expect(table(w.db, 'integrity_cards')).toHaveLength(1);
    expect((await tick(w)).sent).toHaveLength(0);
  });

  it('one message per session even when two stages are pending (missing quality and integrity cards)', async () => {
    const w = await sessionWorld();
    await fakeStages(w, new MockLlmGrader()).mirror(w.message);
    const { result, sent } = await tick(w);
    expect(result.pending).toBe(2);
    expect(sent).toHaveLength(1);
  });

  it('a missing mirror.json is skipped (the DO gave up; session.mirror_failed is the signal)', async () => {
    const w = await sessionWorld();
    w.evidence.objects.delete(`sessions/${w.message.orgId}/${w.message.sessionId}/mirror.json`);
    const { result, sent } = await tick(w);
    expect(result).toMatchObject({ pending: 1, enqueued: 0, skipped: 1 });
    expect(sent).toHaveLength(0);
  });

  // M3a §3.7, §4.3: the suspend progress was lost (the row stays in_progress past its cap); the DO's suspend.json
  // replays it, the row becomes suspended, and a suspended session is then listed for no stage at all (DB-1).
  it('a lost suspend mirror is replayed from suspend.json once; the suspended session is never scored or banded', async () => {
    const w = await sessionWorld();
    await fakeStages(w, new MockLlmGrader()).progress(progressOf(w));
    w.evidence.objects.delete(`sessions/${w.message.orgId}/${w.message.sessionId}/mirror.json`);
    const suspend = progressOf(w, {
      mirrorSeq: 3,
      kind: 'suspend',
      state: 'suspended_awaiting_reschedule',
      authority: authority({ suspendedAt: '2026-10-15T09:40:00.000Z', chainLength: 3 }),
    });
    w.evidence.put(
      `sessions/${w.message.orgId}/${w.message.sessionId}/suspend.json`,
      JSON.stringify(suspend),
    );

    const first = await tick(w);
    expect(first.sent).toEqual([suspend]);
    expect(await deliver(w, first.sent, new MockLlmGrader())).toEqual(['ack']);
    expect(table(w.db, 'sessions')[0]?.['state']).toBe('suspended_awaiting_reschedule');

    expect(await tick(w)).toEqual({ result: { pending: 0, enqueued: 0, skipped: 0 }, sent: [] });
    for (const t of ['quality_cards', 'integrity_cards', 'idempotency_keys']) {
      expect(table(w.db, t)).toHaveLength(0);
    }
  });

  // M3a W1-14: without a memory, a row that can never land was replayed every minute for good.
  it('a stuck row is replayed once, then left alone until its mark expires', async () => {
    const w = await sessionWorld();
    expect((await tick(w)).sent).toEqual([w.message]);
    // The message never lands (its stages keep failing): the next ticks list nothing.
    for (let i = 0; i < 3; i += 1) {
      expect(await tick(w)).toEqual({ result: { pending: 0, enqueued: 0, skipped: 0 }, sent: [] });
    }
    expireMarks(w);
    expect((await tick(w)).sent).toEqual([w.message]);
  });

  it('a row without mirror.json is skipped once, not every minute', async () => {
    const w = await sessionWorld();
    w.evidence.objects.delete(`sessions/${w.message.orgId}/${w.message.sessionId}/mirror.json`);
    expect((await tick(w)).result).toMatchObject({ pending: 1, skipped: 1 });
    expect((await tick(w)).result).toEqual({ pending: 0, enqueued: 0, skipped: 0 });
  });

  it('a mark names one stage: a session mirrored late is still swept for its cards', async () => {
    const w = await sessionWorld();
    await tick(w); // marks session_mirror
    await fakeStages(w, new MockLlmGrader()).mirror(w.message);
    const { result, sent } = await tick(w);
    expect(result).toMatchObject({ pending: 2, enqueued: 1 });
    expect(sent).toEqual([w.message]);
  });

  it('refuses a limit outside 0..MAX', async () => {
    const w = await sessionWorld();
    for (const bad of [-1, 1.5, MAX_SWEEP_LIMIT + 1]) {
      await expect(inTx(w.db, null, HANDLERS, (tx) => sweepPending(tx, bad))).rejects.toThrow(
        /^sweep_bad_limit$/,
      );
    }
  });
});

describe('sweep of M3b sessions: what needs no result never comes back (§3.6, W1-1)', () => {
  const NOTHING = { result: { pending: 0, enqueued: 0, skipped: 0 }, sent: [] };
  const put = (w: SessionWorldV3, message: MirrorQueueMessage) =>
    w.evidence.put(
      `sessions/${w.message.orgId}/${w.message.sessionId}/mirror.json`,
      JSON.stringify(message),
    );
  /** Delivers what a sweep sent; the grader may never be asked. */
  const run = async (w: SessionWorldV3, messages: readonly MirrorQueueMessage[]) => {
    const raws = messages.map((m, i) => fakeMessage(m, `m${i}`));
    const stages = createStages({
      db: { run: (_stage, org, fn) => inTx(w.db, org, ALL_HANDLERS, fn) },
      evidence: w.evidence,
      grader: { grade: () => Promise.reject(new Error('never graded')) },
    });
    await processBatch(fakeBatch(raws), { stages, log });
    return raws.map((r) => (r.acked() === 1 ? 'ack' : 'retry'));
  };
  const state = (w: SessionWorldV3) => table(w.db, 'sessions')[0]?.['state'];

  it.each(['never mirrored', 'mirrored as running'])(
    'a lost withdrawal of a session %s is replayed from mirror.json once, state and all',
    async (label) => {
      const w = await sessionWorldV3();
      if (label === 'mirrored as running') await run(w, [progressV3(w, 'start')]);
      const message = withdrawnV3(w);
      put(w, message);
      const first = await tick(w);
      expect(first.sent).toEqual([message]);
      expect(await run(w, first.sent)).toEqual(['ack']);
      expect(state(w)).toBe('withdrawn');
      expect(table(w.db, 'invitations')[0]?.['status']).toBe('withdrawn');
      expireMarks(w);
      expect(await tick(w)).toEqual(NOTHING);
    },
  );

  it('a final that carries a withdrawal after the end is mirrored, and no stage is ever asked for', async () => {
    const w = await sessionWorldV3({ patch: { withdrawnAfterEndAt: atV3(1_850_000) } });
    put(w, w.message);
    const first = await tick(w);
    expect(await run(w, first.sent)).toEqual(['ack']);
    expect(state(w)).toBe('submitted');
    expireMarks(w);
    expect(await tick(w)).toEqual(NOTHING);
  });

  it('a voice test ends with its band waiting: neither stage comes back before M5', async () => {
    const w = await sessionWorldV3();
    put(w, w.message);
    const first = await tick(w);
    expect(await run(w, first.sent)).toEqual(['ack']);
    expect(table(w.db, 'quality_cards')).toHaveLength(0);
    expect(table(w.db, 'integrity_cards')[0]?.['review_state']).toBe('awaiting_quality');
    expireMarks(w);
    expect(await tick(w)).toEqual(NOTHING);
  });
});
