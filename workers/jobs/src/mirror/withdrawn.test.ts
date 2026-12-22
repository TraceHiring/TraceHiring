// AT-M3b-23, AT-M3b-36 jobs half (specs/m3b-candidate-experience.md §3.6, W0-10, W0-24; pre-flight §4): a withdrawal reaches
// the database whichever part was down when it came, and nothing is scored after it. The session row always goes in before
// the request (the database derives the stage from it) and the request before the consent. The real statements against the
// real guards: db-test/m3b-withdrawal.db.test.ts.
import { createLogger } from '@trace/shared/log';
import { MockLlmGrader, type LlmGrader } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { processBatch } from '../queue/consumer.js';
import { fakeBatch, fakeMessage } from '../queue/test-fixtures.js';
import { fakeTx, inTx, mirrorHandlers, table } from './fake-db.test-helpers.js';
import { runMirror } from './handler.js';
import { createStages } from './pipeline.js';
import { runProgress } from './progress.js';
import { runWithdrawn } from './withdrawn.js';
import { ALL_HANDLERS } from './world.test-helpers.js';
import {
  SUSPENDED_AT,
  V3,
  WITHDRAWN_AT,
  atV3,
  progressV3,
  sessionWorldV3,
  withdrawnV3,
  type SessionWorldV3,
} from './world-v3.test-helpers.js';
import { SQL } from './writes.js';

const progress = (w: SessionWorldV3, m: ReturnType<typeof progressV3>) =>
  inTx(w.db, m.orgId, mirrorHandlers, (tx) => runProgress(m, { tx }));
const final = (w: SessionWorldV3, m = w.message) =>
  inTx(w.db, m.orgId, mirrorHandlers, (tx) => runMirror(m, { tx, evidence: w.evidence }));
const withdrawn = (w: SessionWorldV3, m = withdrawnV3(w)) =>
  inTx(w.db, m.orgId, mirrorHandlers, (tx) => runWithdrawn(m, { tx }));

const stateOf = (w: SessionWorldV3) => ({
  session: table(w.db, 'sessions').map((s) => s['state']),
  invitation: table(w.db, 'invitations')[0]?.['status'],
  requests: table(w.db, 'withdrawal_requests').map((r) => [r['stage'], r['requested_at']]),
  consents: table(w.db, 'consents').map((c) => c['event']),
});
const RESULTS = ['scores', 'quality_cards', 'grader_runs', 'results', 'integrity_cards', 'flags'];
const expectNoResult = (w: SessionWorldV3) => {
  for (const t of [...RESULTS, 'signals', 'timeline']) {
    expect([t, table(w.db, t).length]).toEqual([t, 0]);
  }
};

/** The whole consumer over the fake, with a grader that counts its calls. */
const consume = async (w: SessionWorldV3, body: unknown) => {
  let graded = 0;
  const mock = new MockLlmGrader();
  const grader: LlmGrader = {
    grade: (r) => {
      graded += 1;
      return mock.grade(r);
    },
  };
  const stages: string[] = [];
  const msg = fakeMessage(body, 'm');
  await processBatch(fakeBatch([msg]), {
    stages: createStages({
      db: {
        run: (stage, org, fn) => {
          stages.push(stage);
          return inTx(w.db, org, ALL_HANDLERS, fn);
        },
      },
      evidence: w.evidence,
      grader,
    }),
    log: createLogger({ service: 'jobs', version: 'dev', sink: () => undefined }),
  });
  return { stages, graded, acked: msg.acked(), retried: msg.retried() };
};

describe('withdrawn during the test: the session_withdrawn message (AT-M3b-23)', () => {
  it('moves the running session, records request and consent, and closes the invitation', async () => {
    const w = await sessionWorldV3();
    await progress(w, progressV3(w, 'start'));
    await withdrawn(w);
    expect(stateOf(w)).toEqual({
      session: ['withdrawn'],
      invitation: 'withdrawn',
      requests: [['in_test', WITHDRAWN_AT]],
      consents: ['granted', 'withdrawn'],
    });
    expect(table(w.db, 'sessions')[0]).toMatchObject({
      withdrawn_at: WITHDRAWN_AT,
      submitted_at: null,
      submit_kind: null,
      mirror_seq: 5,
    });
    // Its audio has rows, so the deletion finds it and the candidate sees that it exists; no answer, no report.
    expect(table(w.db, 'media_objects')).toHaveLength(2);
    expect(table(w.db, 'responses')).toHaveLength(0);
    expect(table(w.db, 'reports')).toHaveLength(0);
  });

  it('lands without any earlier message, also when the start never reached Postgres', async () => {
    const w = await sessionWorldV3({ invitationStatus: 'otp_verified' });
    await withdrawn(w);
    expect(stateOf(w)).toMatchObject({ session: ['withdrawn'], invitation: 'withdrawn' });
  });

  it('writes the session before the request and the request before the consent', async () => {
    const w = await sessionWorldV3();
    const log: string[] = [];
    w.db.jobOrg = V3.org;
    await runWithdrawn(withdrawnV3(w), { tx: fakeTx(w.db, mirrorHandlers, log) });
    const order = [SQL.insertSession, SQL.insertWithdrawal, SQL.insertWithdrawnConsent];
    const at = order.map((sql) => log.indexOf(sql));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('a second delivery changes nothing', async () => {
    const w = await sessionWorldV3();
    await withdrawn(w);
    const before = structuredClone(w.db.tables);
    await withdrawn(w);
    expect(w.db.tables).toEqual(before);
  });

  it('runs no quality or integrity stage', async () => {
    const w = await sessionWorldV3();
    expect(await consume(w, withdrawnV3(w))).toEqual({
      stages: ['withdrawn'],
      graded: 0,
      acked: 1,
      retried: 0,
    });
    expectNoResult(w);
  });

  it.each(['expired', 'revoked', 'withdrawn'])(
    'an invitation that is %s keeps its status; the session, request and consent are stored',
    async (invitationStatus) => {
      const w = await sessionWorldV3({
        invitationStatus,
        requested: invitationStatus === 'withdrawn',
      });
      await withdrawn(w);
      expect(stateOf(w)).toMatchObject({
        session: ['withdrawn'],
        invitation: invitationStatus,
        requests: [['in_test', WITHDRAWN_AT]],
        consents: ['granted', 'withdrawn'],
      });
    },
  );

  it('a package 1 session stores its served rows without sections', async () => {
    const w = await sessionWorldV3();
    table(w.db, 'test_versions')[0]!['package_version'] = 1;
    const { draws, poolSectionIds, voice, ...m } = withdrawnV3(w);
    void [draws, poolSectionIds, voice];
    const served = [{ position: 1, itemVersionId: V3.m1, servedAt: atV3(10_000) }];
    await withdrawn(w, { ...m, served });
    expect(table(w.db, 'session_items')).toEqual([
      expect.objectContaining({ item_version_id: V3.m1, position: 1 }),
    ]);
  });

  it('keeps the start photo under its canonical key only', async () => {
    const photo = (key: string) => ({
      ...{ key, sha256: '9'.repeat(64), bytes: 2048 },
      ...{ mime: 'image/jpeg' as const, blurredOnDevice: true as const },
    });
    const key = `media/${V3.org}/${V3.session}/start_photo.jpg`;
    const w = await sessionWorldV3();
    await withdrawn(w, withdrawnV3(w, { photo: photo(key), photoSkippedReason: null, voice: [] }));
    expect(table(w.db, 'media_objects')).toEqual([expect.objectContaining({ r2_key: key })]);
    const other = await sessionWorldV3();
    const m = withdrawnV3(other, { photo: photo(`${key}.other`), photoSkippedReason: null });
    await withdrawn(other, { ...m, voice: [] });
    expect(table(other.db, 'media_objects')).toHaveLength(0);
  });

  it.each([
    ['a blocked invitation (rule 9)', 'blocked_age', 'mirror_dead_invitation'],
    ['an invitation that never verified', 'sent', 'withdrawn_invitation_not_running'],
  ])('refuses %s', async (_label, invitationStatus, code) => {
    const w = await sessionWorldV3({ invitationStatus });
    await expect(withdrawn(w)).rejects.toThrow(new RegExp(`^${code}$`));
    expect(table(w.db, 'sessions')).toHaveLength(0);
  });

  it('never overwrites a session that had already ended', async () => {
    const w = await sessionWorldV3();
    await final(w);
    const before = structuredClone(w.db.tables);
    await expect(withdrawn(w, withdrawnV3(w, { mirrorSeq: 20 }))).rejects.toThrow(
      /^withdrawn_session_closed$/,
    );
    expect(w.db.tables).toEqual(before);
  });

  it("refuses another session's pins, a time before the start and a suspension time", async () => {
    const w = await sessionWorldV3();
    await progress(w, progressV3(w, 'start'));
    const bad = withdrawnV3(w);
    await expect(withdrawn(w, { ...bad, receiptRef: 'ABCD2345' })).rejects.toThrow(
      /^withdrawn_session_mismatch$/,
    );
    await expect(withdrawn(w, { ...bad, withdrawnAt: atV3(-1) })).rejects.toThrow(
      /^withdrawn_bad_message$/,
    );
    await expect(
      withdrawn(w, { ...bad, authority: { ...bad.authority, suspendedAt: SUSPENDED_AT } }),
    ).rejects.toThrow(/^withdrawn_bad_message$/);
    expect(stateOf(w)).toMatchObject({ session: ['in_progress'], requests: [] });
  });
});

describe('withdrawn after the end: the final mirror carries it (AT-M3b-36)', () => {
  it('stores the request and the consent with the final row; no stage makes a result', async () => {
    const w = await sessionWorldV3({ patch: { withdrawnAfterEndAt: atV3(1_850_000) } });
    const done = await consume(w, w.message);
    expect(done).toMatchObject({ graded: 0, acked: 1, retried: 0 });
    expect(stateOf(w)).toEqual({
      session: ['submitted'],
      invitation: 'submitted',
      requests: [['after_end', atV3(1_850_000)]],
      consents: ['granted', 'withdrawn'],
    });
    expectNoResult(w);
  });

  it('copies no answer and makes no report once a withdrawal stands, and does not need final.json', async () => {
    const w = await sessionWorldV3({ patch: { withdrawnAfterEndAt: atV3(1_850_000) } });
    w.evidence.objects.delete(w.message.evidence.finalKey);
    await final(w);
    expect(stateOf(w)).toMatchObject({ session: ['submitted'] });
    expect(table(w.db, 'responses')).toHaveLength(0);
    expect(table(w.db, 'reports')).toHaveLength(0);
    // The recordings are still listed: they exist until the deletion runs.
    expect(table(w.db, 'media_objects')).toHaveLength(2);
  });

  it('the final landed without it and is sent again with it: the withdrawal is still recorded', async () => {
    const w = await sessionWorldV3();
    await final(w);
    await final(w, { ...w.message, withdrawnAfterEndAt: atV3(1_850_000) });
    expect(stateOf(w)).toMatchObject({
      session: ['submitted'],
      requests: [['after_end', atV3(1_850_000)]],
      consents: ['granted', 'withdrawn'],
    });
  });

  it.each(['expired', 'revoked', 'withdrawn'])(
    'an ended session of an invitation that is %s and has a request is stored, its status left alone',
    async (invitationStatus) => {
      const w = await sessionWorldV3({ invitationStatus, requested: true });
      const done = await consume(w, w.message);
      expect(done).toMatchObject({ graded: 0, acked: 1, retried: 0 });
      expect(stateOf(w)).toMatchObject({
        session: ['submitted'],
        invitation: invitationStatus,
        requests: [['after_end', WITHDRAWN_AT]],
        consents: ['granted', 'withdrawn'],
      });
      expectNoResult(w);
    },
  );

  it.each([
    ['expired', false],
    ['revoked', false],
    ['blocked_age', true],
  ])('an invitation that is %s (request: %s) is refused as before', async (status, requested) => {
    const w = await sessionWorldV3({ invitationStatus: status, requested });
    await expect(final(w)).rejects.toThrow(/^mirror_dead_invitation$/);
    expect(table(w.db, 'sessions')).toHaveLength(0);
  });

  it('a final never lands over a withdrawn session', async () => {
    const w = await sessionWorldV3();
    await withdrawn(w);
    const before = structuredClone(w.db.tables);
    await expect(final(w)).rejects.toThrow(/^mirror_session_not_final$/);
    expect(w.db.tables).toEqual(before);
  });
});

describe('late progress messages after a withdrawal (pre-flight §4)', () => {
  it('a progress message of a withdrawn invitation is acknowledged as a no-op, like a submitted one', async () => {
    const w = await sessionWorldV3();
    await withdrawn(w);
    const before = structuredClone(w.db.tables);
    for (const kind of ['start', 'section'] as const) {
      expect(await progress(w, progressV3(w, kind, { mirrorSeq: 9 }))).toBe('noop');
    }
    expect(w.db.tables).toEqual(before);
  });

  it.each(['expired', 'revoked', 'withdrawn'])(
    'a running session of a %s invitation with a request is a no-op, never retried',
    async (invitationStatus) => {
      const w = await sessionWorldV3({ invitationStatus, requested: true });
      expect(await progress(w, progressV3(w, 'section'))).toBe('noop');
      expect(table(w.db, 'sessions')).toHaveLength(0);
    },
  );

  it.each(['expired', 'revoked', 'withdrawn'])(
    'a suspended session of a %s invitation with a request has ended: it is stored, so its audio can be deleted',
    async (invitationStatus) => {
      const w = await sessionWorldV3({ invitationStatus, requested: true });
      expect(await progress(w, progressV3(w, 'suspend'))).toBe('inserted');
      expect(stateOf(w)).toMatchObject({
        session: ['suspended_awaiting_reschedule'],
        invitation: invitationStatus,
        requests: [['after_end', WITHDRAWN_AT]],
      });
      expect(table(w.db, 'media_objects')).toHaveLength(2);
    },
  );
});
