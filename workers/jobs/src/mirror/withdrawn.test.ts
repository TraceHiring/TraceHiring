// AT-M3b-23, AT-M3b-36 jobs half (specs/m3b-candidate-experience.md §3.6, W0-10, W0-24; pre-flight §4): a withdrawal reaches
// the database whichever part was down when it came, and nothing is scored after it. The session row always goes in before
// the request (the database derives the stage from it) and the request before the consent. The real statements against the
// real guards: db-test/m3b-mirror.db.test.ts.
import { createLogger, type Logger } from '@trace/shared/log';
import { MockLlmGrader, type LlmGrader } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { processBatch } from '../queue/consumer.js';
import { fakeBatch, fakeMessage } from '../queue/test-fixtures.js';
import { fakeTx, inTx, mirrorHandlers, table } from './fake-db.test-helpers.js';
import { runMirror } from './handler.js';
import { createStages } from './pipeline.js';
import { runProgress } from './progress.js';
import { V2, sessionWorldV2 } from './world-v2.test-helpers.js';
import { runWithdrawn } from './withdrawn.js';
import { ALL_HANDLERS, authority, outage } from './world.test-helpers.js';
import {
  PHOTO_KEY_V3,
  SUSPENDED_AT,
  V3,
  WITHDRAWN_AT,
  atV3,
  photoV3,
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
const withdrawn = (w: SessionWorldV3, m = withdrawnV3(w), log?: Logger) =>
  inTx(w.db, m.orgId, mirrorHandlers, (tx) => runWithdrawn(m, { tx, log }));

const stateOf = (w: SessionWorldV3) => ({
  session: table(w.db, 'sessions').map((s) => s['state']),
  invitation: table(w.db, 'invitations')[0]?.['status'],
  requests: table(w.db, 'withdrawal_requests').map((r) => [r['stage'], r['requested_at']]),
  consents: table(w.db, 'consents').map((c) => c['event']),
});
const RESULTS = ['scores', 'quality_cards', 'grader_runs', 'results', 'integrity_cards', 'flags'];
const expectNoResult = (w: Pick<SessionWorldV3, 'db'>) => {
  for (const t of [...RESULTS, 'signals', 'timeline']) {
    expect([t, table(w.db, t).length]).toEqual([t, 0]);
  }
};

/** The whole consumer over the fake, with a grader that counts its calls. */
const consume = async (w: Pick<SessionWorldV3, 'db' | 'evidence'>, body: unknown) => {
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

  it('keeps the start photo under its canonical key', async () => {
    const w = await sessionWorldV3();
    await withdrawn(w, withdrawnV3(w, { photo: photoV3(), photoSkippedReason: null, voice: [] }));
    expect(table(w.db, 'media_objects')).toEqual([
      expect.objectContaining({ kind: 'start_photo', r2_key: PHOTO_KEY_V3, bytes: 2048 }),
    ]);
  });

  it.each([
    ['another key', { key: `${PHOTO_KEY_V3}.other` }],
    ['a hash that is none', { sha256: 'not-a-hash' }],
    ['no byte', { bytes: 0 }],
    ['more bytes than a photo may have', { bytes: 1_500_001 }],
  ])('a photo with %s costs its own row, never the withdrawal (D3-DB-2)', async (_label, patch) => {
    const w = await sessionWorldV3();
    const lines: string[] = [];
    const log = createLogger({ service: 'jobs', version: 'dev', sink: (l) => lines.push(l) });
    const m = withdrawnV3(w, { photo: photoV3(patch), photoSkippedReason: null, voice: [] });
    await withdrawn(w, m, log);
    expect(stateOf(w)).toMatchObject({
      session: ['withdrawn'],
      consents: ['granted', 'withdrawn'],
    });
    expect(table(w.db, 'media_objects')).toHaveLength(0);
    expect(lines.map((l) => JSON.parse(l) as object)).toEqual([
      {
        ...{ ts: expect.any(String), level: 'warn', service: 'jobs', version: 'dev' },
        ...{ event: 'mirror.photo_not_stored', orgId: V3.org, data: { sessionId: V3.session } },
      },
    ]);
  });

  it('stores what the session leaves behind: outages, notes and the columns every message brings (D3-DB-3)', async () => {
    const w = await sessionWorldV3();
    await withdrawn(
      w,
      withdrawnV3(w, {
        accommodationApplied: true,
        authority: authority({ outageCount: 1, outages: [outage(60_000, 300_000)] }),
        diary: [{ seq: 3, kind: 'stepped_away', occurredAt: atV3(200_000) }],
        nudges: [
          { nudgeNo: 1, key: 'fullscreen_exit', shownAt: atV3(100_000), endedAt: atV3(110_000) },
        ],
      }),
    );
    expect(table(w.db, 'session_disconnects')).toEqual([
      expect.objectContaining({ seq: 1, seconds: 240, credited: true }),
    ]);
    expect(table(w.db, 'diary_entries')).toEqual([
      expect.objectContaining({ seq: 3, kind: 'stepped_away' }),
    ]);
    expect(table(w.db, 'nudges')).toEqual([
      expect.objectContaining({ nudge_no: 1, corrected_at: atV3(110_000) }),
    ]);
    expect(table(w.db, 'sessions')[0]).toMatchObject({
      ...{ accommodation_applied: true, device_policy: 'dev-v1', device_tier: 2 },
      ...{ input_method: 'keyboard', monitoring_level: 'standard', outage_count: 1 },
    });
  });

  const refused: [string, (w: SessionWorldV3) => void, string][] = [
    [
      "a session that is not the invitation's",
      (w) => void (table(w.db, 'invitations')[0]!['session_id'] = V3.stream),
      'mirror_session_mismatch',
    ],
    [
      'a consent that is not there',
      (w) => void (table(w.db, 'consents').length = 0),
      'mirror_consent_missing',
    ],
    [
      'a candidate who never said they are an adult (rule 9)',
      (w) => void (table(w.db, 'invitations')[0]!['adult_self_declared'] = null),
      'mirror_not_adult',
    ],
    [
      'a candidate whose inviter said they are not (rule 9)',
      (w) => void (table(w.db, 'invitations')[0]!['adult_confirmed_by_inviter'] = false),
      'mirror_not_adult',
    ],
    [
      'a pool section the version does not have (layout)',
      (w) => void (table(w.db, 'sections')[1]!['draw_count'] = null),
      'mirror_bad_draws',
    ],
  ];
  it.each(refused)('refuses %s and writes nothing (D3-SEC-4)', async (_label, breakIt, code) => {
    const w = await sessionWorldV3();
    breakIt(w);
    const before = structuredClone(w.db.tables);
    await expect(withdrawn(w)).rejects.toThrow(new RegExp(`^${code}$`));
    expect(w.db.tables['sessions'] ?? []).toEqual(before['sessions'] ?? []);
    expect(table(w.db, 'withdrawal_requests')).toHaveLength(0);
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

  it('copies no answer once a withdrawal stands and does not need final.json; the report row is there (W1-12)', async () => {
    const w = await sessionWorldV3({ patch: { withdrawnAfterEndAt: atV3(1_850_000) } });
    w.evidence.objects.delete(w.message.evidence.finalKey);
    await final(w);
    expect(stateOf(w)).toMatchObject({ session: ['submitted'] });
    expect(table(w.db, 'responses')).toHaveLength(0);
    expect(table(w.db, 'reports')).toEqual([
      expect.objectContaining({ quality_card_id: null, integrity_card_id: null }),
    ]);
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

  it('the rows do not depend on which came first, the final or the withdrawal (W1-12)', async () => {
    const rows = (w: SessionWorldV3) =>
      ['sessions', 'session_items', 'media_objects', 'reports'].map((t) => table(w.db, t).length);
    const first = await sessionWorldV3();
    await final(first);
    await final(first, { ...first.message, withdrawnAfterEndAt: atV3(1_850_000) });
    const second = await sessionWorldV3({ patch: { withdrawnAfterEndAt: atV3(1_850_000) } });
    await final(second);
    expect(rows(second)).toEqual(rows(first));
    expect(stateOf(second)).toEqual(stateOf(first));
  });

  it('a withdrawal that is earlier than the submit is a malformed message', async () => {
    const w = await sessionWorldV3({ patch: { withdrawnAfterEndAt: atV3(1_799_999) } });
    await expect(final(w)).rejects.toThrow(/^mirror_bad_message$/);
    expect(table(w.db, 'sessions')).toHaveLength(0);
    const same = await sessionWorldV3({ patch: { withdrawnAfterEndAt: atV3(1_800_000) } });
    await final(same);
    expect(stateOf(same)).toMatchObject({ requests: [['after_end', atV3(1_800_000)]] });
  });

  it('a written answer: graded without a withdrawal, never with one (D3-SPEC-1)', async () => {
    const open = await sessionWorldV2({ writtenEntered: true });
    expect(await consume(open, open.message)).toMatchObject({ graded: 1, acked: 1 });
    expect(table(open.db, 'quality_cards')).toHaveLength(1);
    const w = await sessionWorldV2({
      writtenEntered: true,
      patch: (m) => ({ ...m, withdrawnAfterEndAt: atV3(1_850_000) }),
    });
    const done = await consume(w, w.message);
    expect(done).toMatchObject({ stages: ['mirror', 'quality', 'integrity'], graded: 0, acked: 1 });
    expect(table(w.db, 'sessions')[0]).toMatchObject({ id: V2.session, state: 'submitted' });
    expectNoResult(w);
  });

  describe('a second final only ever records the withdrawal of its own candidate (rule 5, D3-SEC-1)', () => {
    const OTHER = { invitation: V3.v4, session: V3.stream, consent: V3.m1 };
    /** A mirrored session, and a second candidate of the same org whose own test is running. */
    const two = async () => {
      const w = await sessionWorldV3();
      await final(w);
      table(w.db, 'invitations').push({
        ...table(w.db, 'invitations')[0],
        ...{ id: OTHER.invitation, session_id: OTHER.session, status: 'started' },
      });
      table(w.db, 'consents').push({
        ...table(w.db, 'consents')[0],
        ...{ id: OTHER.consent, invitation_id: OTHER.invitation },
      });
      return w;
    };
    const again = (w: SessionWorldV3) => ({
      ...w.message,
      withdrawnAfterEndAt: atV3(1_850_000),
    });
    const refuse = async (w: SessionWorldV3, m: ReturnType<typeof again>) => {
      await expect(final(w, m)).rejects.toThrow(/^mirror_session_mismatch$/);
      expect(table(w.db, 'withdrawal_requests')).toHaveLength(0);
      expect(table(w.db, 'consents').some((c) => c['event'] === 'withdrawn')).toBe(false);
    };

    it('refuses one that names another candidate, whose request it would have been', async () => {
      const w = await two();
      await refuse(w, { ...again(w), invitationId: OTHER.invitation });
    });

    it('also when that invitation holds the same session id: the stored row says whose it is', async () => {
      const w = await two();
      table(w.db, 'invitations')[1]!['session_id'] = V3.session;
      await refuse(w, { ...again(w), invitationId: OTHER.invitation });
    });

    it('also when the invitation moved on to another session, or the pins differ', async () => {
      const w = await two();
      await refuse(w, { ...again(w), receiptRef: 'ABCD2345' });
      table(w.db, 'invitations')[0]!['session_id'] = OTHER.session;
      await refuse(w, again(w));
    });

    it('its own is recorded', async () => {
      const w = await two();
      await final(w, again(w));
      expect(table(w.db, 'withdrawal_requests')).toEqual([
        expect.objectContaining({ invitation_id: V3.invitation, stage: 'after_end' }),
      ]);
    });
  });

  it.each(['expired', 'revoked'])(
    'an invitation that is %s without a request: the final brings the withdrawal itself (W1-11)',
    async (invitationStatus) => {
      const w = await sessionWorldV3({
        invitationStatus,
        patch: { withdrawnAfterEndAt: atV3(1_850_000) },
      });
      expect(await consume(w, w.message)).toMatchObject({ graded: 0, acked: 1, retried: 0 });
      const stored = {
        session: ['submitted'],
        invitation: invitationStatus,
        requests: [['after_end', atV3(1_850_000)]],
        consents: ['granted', 'withdrawn'],
      };
      expect(stateOf(w)).toEqual(stored);
      expect(await consume(w, w.message)).toMatchObject({ graded: 0, acked: 1, retried: 0 });
      expect(stateOf(w)).toEqual(stored);
      expectNoResult(w);
    },
  );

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
