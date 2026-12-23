// AT-M3a-10 (jobs half) and AT-M3a-18 (progress half): the progress stage over the fake SqlTx (spec m3a §3.7; DB-5,
// DB-6, DB2-4; E16, E17). It inserts the sessions row or moves it forward by a higher mirror_seq; a lower seq, a lost
// race and a final row are acknowledged no-ops, never guard errors; `otp_verified` and `started` invitations are
// accepted and revoked, expired and blocked_age ones refused; each outage becomes one session_disconnects row; no
// quality or integrity stage ever runs. The real SQL, grants and guards: db-test/progress.db.test.ts.
import { createLogger } from '@trace/shared/log';
import { MockLlmGrader } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { processBatch } from '../queue/consumer.js';
import { fakeBatch, fakeMessage } from '../queue/test-fixtures.js';
import { fakeTx, inTx, mirrorHandlers, shared, table, type Row } from './fake-db.test-helpers.js';
import { runMirror } from './handler.js';
import { runProgress } from './progress.js';
import { SQL } from './writes.js';
import {
  W,
  authority,
  fakeStages,
  outage,
  progressOf,
  sessionWorld,
  type SessionWorld,
} from './world.test-helpers.js';

type Progress = ReturnType<typeof progressOf>;

const progress = (w: SessionWorld, message: Progress) =>
  inTx(w.db, message.orgId, mirrorHandlers, (tx) => runProgress(message, { tx }));
const final = (w: SessionWorld, message = w.message) =>
  inTx(w.db, message.orgId, mirrorHandlers, (tx) =>
    runMirror(message, { tx, evidence: w.evidence }),
  );

const session = (w: SessionWorld): Row | undefined => table(w.db, 'sessions')[0];
const disconnects = (w: SessionWorld) =>
  table(w.db, 'session_disconnects').map((r) => ({
    seq: r['seq'],
    seconds: r['seconds'],
    credited: r['credited'],
    endedBy: r['ended_by'],
    label: r['label'],
  }));

const SUSPENDED_AT = '2026-10-15T09:32:00.000Z';

describe('progress stage: the sessions row (AT-M3a-10)', () => {
  it('a start mirror inserts the in_progress row with the authority columns and leaves the invitation as it is', async () => {
    const w = await sessionWorld();
    const m = progressOf(w, {
      authority: authority({ reloginCount: 2, nonceMismatches: 1, lastEventSeq: 7 }),
    });
    expect(await progress(w, m)).toBe('inserted');
    expect(table(w.db, 'sessions')).toEqual([
      expect.objectContaining({
        id: W.session,
        invitation_id: W.invitation,
        consent_id: W.consent,
        test_version_id: W.testVersion,
        ruleset_version_id: W.ruleset,
        state: 'in_progress',
        submit_kind: null,
        submitted_at: null,
        suspended_at: null,
        mirror_seq: 1,
        receipt_ref: w.message.receiptRef,
        server_deadline_at: m.deadlineAt,
        connectivity_policy: 'conn-v1',
        stream_count: 1,
        chain_head: 'e'.repeat(64),
        chain_length: 1,
        last_event_seq: 7,
        relogin_count: 2,
        nonce_mismatches: 1,
      }),
    ]);
    expect(table(w.db, 'invitations')[0]?.['status']).toBe('started');
    // the final's rows are not written: no item, answer, report, key or card
    for (const t of ['session_items', 'responses', 'reports', 'idempotency_keys']) {
      expect(table(w.db, t)).toHaveLength(0);
    }
  });

  it('accepts an otp_verified invitation: the start mirror may land before api records the start (E16)', async () => {
    const w = await sessionWorld({ invitationStatus: 'otp_verified' });
    expect(await progress(w, progressOf(w))).toBe('inserted');
    expect(session(w)?.['state']).toBe('in_progress');
    expect(table(w.db, 'invitations')[0]?.['status']).toBe('otp_verified');
  });

  it.each(['revoked', 'expired', 'blocked_age'])(
    'refuses a %s invitation (retried, then the DLQ) and writes nothing',
    async (status) => {
      const w = await sessionWorld({ invitationStatus: status });
      await expect(progress(w, progressOf(w))).rejects.toThrow(/^mirror_dead_invitation$/);
      expect(table(w.db, 'sessions')).toHaveLength(0);
    },
  );

  it.each(['created', 'sent'])(
    'refuses a %s invitation (no session can run yet)',
    async (status) => {
      const w = await sessionWorld({ invitationStatus: status });
      await expect(progress(w, progressOf(w))).rejects.toThrow(/^progress_invitation_not_running$/);
      expect(table(w.db, 'sessions')).toHaveLength(0);
    },
  );

  it('a higher seq moves the row forward: deadline and counters', async () => {
    const w = await sessionWorld();
    await progress(w, progressOf(w));
    const m = progressOf(w, {
      mirrorSeq: 2,
      kind: 'section',
      deadlineAt: '2026-10-15T10:20:00.000Z',
      authority: authority({
        creditedSeconds: 1200,
        creditedResumes: 1,
        streamCount: 2,
        outageCount: 1,
        outageSecondsSum: 1200,
        chainLength: 4,
        chainHead: 'd'.repeat(64),
        lastEventSeq: 30,
        outages: [outage(600_000, 1_800_000)],
      }),
    });
    expect(await progress(w, m)).toBe('updated');
    expect(session(w)).toMatchObject({
      state: 'in_progress',
      mirror_seq: 2,
      server_deadline_at: '2026-10-15T10:20:00.000Z',
      credited_seconds: 1200,
      credited_resumes: 1,
      stream_count: 2,
      outage_count: 1,
      outage_seconds_total: 1200,
      chain_length: 4,
      last_event_seq: 30,
    });
  });

  it('a lower or equal seq is a no-op, never a guard error, and writes no outage', async () => {
    const w = await sessionWorld();
    await progress(w, progressOf(w, { mirrorSeq: 3, authority: authority({ chainLength: 5 }) }));
    const before = structuredClone(w.db.tables);
    for (const seq of [1, 2, 3]) {
      const late = progressOf(w, {
        mirrorSeq: seq,
        authority: authority({ outages: [outage(0, 200_000)], outageCount: 1 }),
      });
      expect(await progress(w, late)).toBe('noop');
    }
    expect(w.db.tables).toEqual(before);
  });

  it('a lost race (two mirrors of one session at once) leaves the higher seq, whatever the order', async () => {
    // The two runs interleave statement by statement: seq 2 first moves the row and seq 3 then moves it again; seq 3
    // first leaves seq 2 to update zero rows (its lost race), acknowledged as a no-op.
    for (const [order, expected] of [
      [
        [2, 3],
        ['updated', 'updated'],
      ],
      [
        [3, 2],
        ['updated', 'noop'],
      ],
    ] as const) {
      const w = await sessionWorld();
      await progress(w, progressOf(w));
      const go = (seq: number) =>
        shared(w.db, W.org, mirrorHandlers, (tx) =>
          runProgress(
            progressOf(w, {
              mirrorSeq: seq,
              authority: authority({ chainLength: seq, chainHead: String(seq).repeat(64) }),
            }),
            { tx },
          ),
        );
      const outcomes = await Promise.all(order.map(go));
      expect(outcomes).toEqual(expected);
      expect(session(w)).toMatchObject({ mirror_seq: 3, chain_length: 3 });
    }
  });

  it('a suspend mirror suspends the row; a later tail mirror adds to it; a late in_progress mirror is a no-op', async () => {
    const w = await sessionWorld();
    await progress(w, progressOf(w));
    const suspended = authority({ suspendedAt: SUSPENDED_AT, chainLength: 3, streamCount: 1 });
    expect(
      await progress(
        w,
        progressOf(w, {
          mirrorSeq: 3,
          kind: 'suspend',
          state: 'suspended_awaiting_reschedule',
          authority: {
            ...suspended,
            outageCount: 1,
            outages: [outage(1_800_000, 1_920_000, false, 'suspend')],
          },
        }),
      ),
    ).toBe('updated');
    expect(session(w)).toMatchObject({
      state: 'suspended_awaiting_reschedule',
      suspended_at: SUSPENDED_AT,
      submitted_at: null,
      submit_kind: null,
    });
    expect(
      await progress(
        w,
        progressOf(w, {
          mirrorSeq: 4,
          kind: 'tail',
          state: 'suspended_awaiting_reschedule',
          authority: {
            ...suspended,
            chainLength: 4,
            pausedEditRefusals: 2,
            outageCount: 1,
            outages: [outage(1_800_000, 1_920_000, false, 'suspend')],
            tails: [{ streamId: W.streamA, events: 3, delaySeconds: 40 }],
          },
        }),
      ),
    ).toBe('updated');
    expect(session(w)).toMatchObject({ mirror_seq: 4, paused_edit_refusals: 2 });
    expect(await progress(w, progressOf(w, { mirrorSeq: 2, kind: 'section' }))).toBe('noop');
    expect(session(w)?.['state']).toBe('suspended_awaiting_reschedule');
    expect(disconnects(w)).toEqual([
      { seq: 1, seconds: 120, credited: false, endedBy: 'suspend', label: 'connectivity' },
    ]);
  });

  it('a higher-seq in_progress mirror over a suspended row is a no-op, never a guard error', async () => {
    const w = await sessionWorld();
    await progress(
      w,
      progressOf(w, {
        mirrorSeq: 3,
        kind: 'suspend',
        state: 'suspended_awaiting_reschedule',
        authority: authority({ suspendedAt: SUSPENDED_AT }),
      }),
    );
    const before = structuredClone(w.db.tables);
    const late = progressOf(w, {
      mirrorSeq: 5,
      kind: 'section',
      authority: authority({ chainLength: 6, outageCount: 1, outages: [outage(0, 200_000)] }),
    });
    expect(await progress(w, late)).toBe('noop');
    expect(w.db.tables).toEqual(before);
  });

  it('a state and a suspension time that disagree are malformed, nothing written', async () => {
    const w = await sessionWorld();
    await expect(
      progress(w, progressOf(w, { state: 'suspended_awaiting_reschedule' })),
    ).rejects.toThrow(/^progress_bad_message$/);
    await expect(
      progress(w, progressOf(w, { authority: authority({ suspendedAt: SUSPENDED_AT }) })),
    ).rejects.toThrow(/^progress_bad_message$/);
    expect(table(w.db, 'sessions')).toHaveLength(0);
  });
});

// The fake matches statements by their text and models these WHERE conditions itself, so the conditions are pinned
// here: dropping `mirror_seq <` or a state condition from the real SQL fails this test, not only db-test/.
describe('the conditional sessions UPDATE (spec m3a §3.7; DB-5)', () => {
  const where = (sql: string) => {
    const parts = sql.split(' where ');
    expect(parts).toHaveLength(2);
    return parts[1];
  };

  it('a progress mirror moves only a lower seq, never a final row, and a suspended row only to suspended', () => {
    expect(where(SQL.updateSessionProgress)).toBe(
      'org_id = $1::uuid and id = $2::uuid and mirror_seq < $6::int ' +
        "and state not in ('submitted', 'auto_submitted', 'withdrawn') " +
        "and (state <> 'suspended_awaiting_reschedule' or $3::text = 'suspended_awaiting_reschedule') " +
        'returning id::text as id',
    );
  });

  it('a final mirror moves only a lower-seq in_progress row', () => {
    expect(where(SQL.updateSessionFinal)).toBe(
      "org_id = $1::uuid and id = $2::uuid and mirror_seq < $6::int and state = 'in_progress' " +
        'returning id::text as id',
    );
  });
});

describe('progress stage: late mirrors (E17, DB2-4)', () => {
  it('a progress after the final mirror (invitation submitted) is acknowledged as a no-op', async () => {
    const w = await sessionWorld();
    await final(w);
    const before = structuredClone(w.db.tables);
    const late = progressOf(w, {
      mirrorSeq: 5,
      authority: authority({ outages: [outage(0, 300_000)], outageCount: 1 }),
    });
    expect(await progress(w, late)).toBe('noop');
    expect(w.db.tables).toEqual(before);
  });

  it('a progress that finds a final row (invitation not yet submitted) is a no-op too', async () => {
    const w = await sessionWorld();
    await final(w);
    table(w.db, 'invitations')[0]!['status'] = 'started';
    const before = structuredClone(w.db.tables);
    expect(await progress(w, progressOf(w, { mirrorSeq: 9 }))).toBe('noop');
    expect(w.db.tables).toEqual(before);
  });
});

describe('progress stage: refusals', () => {
  it('a session id that is not the invitation one is refused', async () => {
    const w = await sessionWorld();
    table(w.db, 'invitations')[0]!['session_id'] = W.otherOrg;
    await expect(progress(w, progressOf(w))).rejects.toThrow(/^mirror_session_mismatch$/);
  });

  it('a stored row of another invitation under this id is refused, not acknowledged', async () => {
    const w = await sessionWorld();
    await progress(w, progressOf(w, { mirrorSeq: 4 }));
    table(w.db, 'sessions')[0]!['invitation_id'] = W.otherOrg;
    await expect(progress(w, progressOf(w, { mirrorSeq: 2 }))).rejects.toThrow(
      /^mirror_session_mismatch$/,
    );
  });

  // A row whose pins, start, receipt or policy differ from the message is another session's history: refused in both
  // the no-op branch (lower seq) and the update branch (higher seq), never moved forward.
  const OTHER_CONSENT = 'd2b8f4e1-6a3c-4d9b-a7e5-3c8f1b00fff1';
  const OTHER_RULESET = 'd2b8f4e1-6a3c-4d9b-a7e5-3c8f1b00fff2';
  const mismatches: [string, Partial<Progress>][] = [
    ['test version', { testVersionId: W.otherOrg }],
    ['consent', { consentId: OTHER_CONSENT }],
    ['ruleset (and its consent)', { rulesetVersionId: OTHER_RULESET, consentId: OTHER_CONSENT }],
    ['start time', { startedAt: '2026-10-15T09:00:00.001Z' }],
    ['receipt', { receiptRef: 'Z9Z9Z9Z9' }],
    ['connectivity policy', { authority: authority({ policyId: 'conn-v2' }) }],
  ];
  it.each(
    mismatches.flatMap(([label, patch]) => [2, 4].map((seq) => [label, seq, patch] as const)),
  )(
    'a stored row with another %s is refused at seq %i (progress_session_mismatch), nothing written',
    async (_label, seq, patch) => {
      const w = await sessionWorld();
      table(w.db, 'consents').push(
        {
          org_id: W.org,
          id: OTHER_CONSENT,
          invitation_id: W.invitation,
          ruleset_version_id: W.ruleset,
        },
        {
          org_id: W.org,
          id: OTHER_CONSENT,
          invitation_id: W.invitation,
          ruleset_version_id: OTHER_RULESET,
        },
      );
      await progress(w, progressOf(w, { mirrorSeq: 3 }));
      const before = structuredClone(w.db.tables);
      await expect(progress(w, progressOf(w, { mirrorSeq: seq, ...patch }))).rejects.toThrow(
        /^progress_session_mismatch$/,
      );
      expect(w.db.tables).toEqual(before);
    },
  );

  it('a missing consent row is refused (AT-M3a-18: the row names a consent of its invitation and ruleset)', async () => {
    const w = await sessionWorld({ consent: false });
    await expect(progress(w, progressOf(w))).rejects.toThrow(/^mirror_consent_missing$/);
    expect(table(w.db, 'sessions')).toHaveLength(0);
    const other = await sessionWorld();
    await expect(
      progress(other, progressOf(other, { rulesetVersionId: W.otherOrg })),
    ).rejects.toThrow(/^mirror_consent_missing$/);
  });

  it('an invitation without both adult answers is refused (rule 9)', async () => {
    const w = await sessionWorld();
    table(w.db, 'invitations')[0]!['adult_self_declared'] = null;
    await expect(progress(w, progressOf(w))).rejects.toThrow(/^mirror_not_adult$/);
  });

  it('another org sees no invitation (trace.job_org_id)', async () => {
    const w = await sessionWorld();
    const m = progressOf(w);
    await expect(
      inTx(w.db, W.otherOrg, mirrorHandlers, (tx) => runProgress(m, { tx })),
    ).rejects.toThrow(/^mirror_invitation_missing$/);
  });

  it('a database error becomes progress_failed, keeping only a well-formed SQLSTATE', async () => {
    const w = await sessionWorld();
    const tx = {
      query: () =>
        Promise.reject(Object.assign(new Error('Key (x)=(y) exists'), { code: '23505' })),
    };
    const err = (await runProgress(progressOf(w), { tx }).catch((e: unknown) => e)) as Error & {
      code?: string;
    };
    expect(err.message).toBe('progress_failed');
    expect(err.code).toBe('23505');
  });
});

describe('progress stage: outages (DB-6, spec m3a §1.8)', () => {
  it('each outage becomes one connectivity row: seq = index + 1, seconds the floor, no workspace or label supplied', async () => {
    const w = await sessionWorld();
    const m = progressOf(w, {
      authority: authority({
        outageCount: 2,
        outages: [outage(60_000, 660_400), outage(900_000, 1_100_999, true)],
      }),
    });
    await progress(w, m);
    expect(disconnects(w)).toEqual([
      { seq: 1, seconds: 600, credited: true, endedBy: 'contact', label: 'connectivity' },
      { seq: 2, seconds: 200, credited: true, endedBy: 'contact', label: 'connectivity' },
    ]);
  });

  const o = outage(60_000, 300_000);
  it.each([
    ['ends when it starts', { ...o, to: o.from, seconds: 0 }],
    ['ends before it starts', { ...o, from: o.to, to: o.from, seconds: 0 }],
    ['is credited but ended in a suspension', { ...o, endedBy: 'suspend' as const }],
    ['has seconds one over the floor', { ...o, seconds: o.seconds + 1 }],
    ['has seconds one under the floor', { ...o, seconds: o.seconds - 1 }],
  ])(
    'an outage that %s is malformed: refused before any query, nothing written',
    async (_label, bad) => {
      const w = await sessionWorld();
      const m = progressOf(w, { authority: authority({ outageCount: 2, outages: [o, bad] }) });
      const log: string[] = [];
      w.db.jobOrg = W.org;
      await expect(runProgress(m, { tx: fakeTx(w.db, mirrorHandlers, log) })).rejects.toThrow(
        /^progress_bad_message$/,
      );
      expect(log).toEqual([]);
      expect(table(w.db, 'sessions')).toHaveLength(0);
      expect(table(w.db, 'session_disconnects')).toHaveLength(0);
    },
  );

  it('a later mirror adds only the new outages', async () => {
    const w = await sessionWorld();
    const o1 = outage(60_000, 300_000);
    const o2 = outage(900_000, 1_100_000);
    await progress(w, progressOf(w, { authority: authority({ outageCount: 1, outages: [o1] }) }));
    await progress(
      w,
      progressOf(w, { mirrorSeq: 2, authority: authority({ outageCount: 2, outages: [o1, o2] }) }),
    );
    expect(disconnects(w).map((d) => d.seq)).toEqual([1, 2]);
  });
});

describe('progress stage: never a score or a band (rules 1, 2)', () => {
  const log = createLogger({ service: 'jobs', version: 'dev', sink: () => {} });

  it.each(['start', 'section', 'suspend', 'tail'] as const)(
    'a %s mirror through the consumer is acked and writes no card, score, result or key',
    async (kind) => {
      const w = await sessionWorld();
      const suspended = kind === 'suspend' || kind === 'tail';
      const msg = fakeMessage(
        progressOf(w, {
          kind,
          state: suspended ? 'suspended_awaiting_reschedule' : 'in_progress',
          authority: authority({ suspendedAt: suspended ? SUSPENDED_AT : null }),
        }),
      );
      await processBatch(fakeBatch([msg]), { stages: fakeStages(w, new MockLlmGrader()), log });
      expect([msg.acked(), msg.retried()]).toEqual([1, 0]);
      expect(table(w.db, 'sessions')).toHaveLength(1);
      for (const t of [
        'quality_cards',
        'integrity_cards',
        'scores',
        'results',
        'signals',
        'flags',
        'idempotency_keys',
      ]) {
        expect(table(w.db, t)).toHaveLength(0);
      }
    },
  );
});
