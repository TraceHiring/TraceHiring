// The mirror stage over the fake SqlTx and evidence bucket (spec d1 §5.1 row `mirror`; AT-D16; C1b photo binding).
import type { EvidenceReader } from '@trace/shared/jobs';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from './evidence.js';
import { fakeTx, inTx, mirrorHandlers, shared, table } from './fake-db.test-helpers.js';
import { runMirror } from './handler.js';
import { runProgress } from './progress.js';
import {
  PHOTO_KEY,
  PHOTO_SHA,
  W,
  authority,
  outage,
  progressOf,
  sessionWorld,
  type SessionWorld,
} from './world.test-helpers.js';

const KEY = `${W.session}:session_mirror:${W.ruleset}`;

const run = (w: SessionWorld, message = w.message, org: string = message.orgId) =>
  inTx(w.db, org, mirrorHandlers, (tx) => runMirror(message, { tx, evidence: w.evidence }));

const written = [
  'sessions',
  'session_items',
  'responses',
  'media_objects',
  'reports',
  'idempotency_keys',
];

describe('mirror stage', () => {
  it('writes the public session rows, one report pointer with both card ids null, submitted, and the key', async () => {
    const w = await sessionWorld();
    await run(w);
    expect(table(w.db, 'sessions')).toEqual([
      expect.objectContaining({
        id: W.session,
        invitation_id: W.invitation,
        consent_id: W.consent,
        test_version_id: W.testVersion,
        ruleset_version_id: W.ruleset,
        state: 'submitted',
        submit_kind: 'candidate',
        mirror_seq: 1,
        receipt_ref: 'K7M2P9QX',
      }),
    ]);
    expect(
      table(w.db, 'session_items').map((r) => [
        r['position'],
        r['item_version_id'],
        r['section_id'],
      ]),
    ).toEqual([
      [1, W.i1, W.s1],
      [2, W.i2, W.s1],
      [3, W.i3, W.s2],
    ]);
    const responses = table(w.db, 'responses');
    expect(
      responses.map((r) => [r['answer_kind'], r['final_choice'], r['final_text'] !== null]),
    ).toEqual([
      ['choice', 'b', false],
      ['choice', 'a', false],
      ['text', null, true],
    ]);
    expect(responses[2]?.['answer_sha256']).toBe(
      await sha256Hex('The queue will retry the message.'),
    );
    expect(table(w.db, 'media_objects')).toEqual([
      expect.objectContaining({
        r2_key: PHOTO_KEY,
        sha256: PHOTO_SHA,
        kind: 'start_photo',
        blurred_on_device: true,
      }),
    ]);
    expect(table(w.db, 'reports')).toEqual([
      expect.objectContaining({
        session_id: W.session,
        quality_card_id: null,
        integrity_card_id: null,
      }),
    ]);
    expect(table(w.db, 'invitations')[0]?.['status']).toBe('submitted');
    expect(table(w.db, 'idempotency_keys')).toEqual([
      { org_id: W.org, scope: 'session_mirror', key: KEY, result_ref: W.session },
    ]);
    // the mirror writes no consent, signal or result
    for (const t of ['signals', 'results', 'scores', 'quality_cards', 'integrity_cards']) {
      expect(table(w.db, t)).toHaveLength(0);
    }
    expect(table(w.db, 'consents')).toHaveLength(1);
  });

  it('auto_submitted maps to submit_kind deadline', async () => {
    const w = await sessionWorld();
    await run(w, { ...w.message, state: 'auto_submitted' });
    expect(table(w.db, 'sessions')[0]).toMatchObject({
      state: 'auto_submitted',
      submit_kind: 'deadline',
    });
  });

  describe('start photo (C1b binding, fail closed)', () => {
    it('(a) canonical object missing: no media row, everything else stored', async () => {
      const w = await sessionWorld({ photo: 'missing_object' });
      await run(w);
      expect(table(w.db, 'media_objects')).toHaveLength(0);
      expect(table(w.db, 'sessions')).toHaveLength(1);
      expect(table(w.db, 'idempotency_keys')).toHaveLength(1);
    });

    it('(b) canonical object present with another sha256: no media row', async () => {
      const w = await sessionWorld({ photo: 'other_sha' });
      await run(w);
      expect(table(w.db, 'media_objects')).toHaveLength(0);
      expect(table(w.db, 'sessions')).toHaveLength(1);
    });

    it('a photo named under a non-canonical key or with another size is not recorded', async () => {
      const w = await sessionWorld();
      const photo = w.message.photo!;
      await run(w, {
        ...w.message,
        photo: { ...photo, key: `media/${W.org}/${W.session}/start_photo.upload.jpg` },
      });
      expect(table(w.db, 'media_objects')).toHaveLength(0);
      const v = await sessionWorld();
      await run(v, { ...v.message, photo: { ...photo, bytes: photo.bytes + 1 } });
      expect(table(v.db, 'media_objects')).toHaveLength(0);
    });

    it('no photo in the message: no media row', async () => {
      const w = await sessionWorld({ photo: 'none' });
      await run(w);
      expect(table(w.db, 'media_objects')).toHaveLength(0);
    });
  });

  describe('final.json', () => {
    it('a hash mismatch throws a constant code and writes nothing', async () => {
      const w = await sessionWorld();
      const message = {
        ...w.message,
        evidence: { ...w.message.evidence, finalSha256: '0'.repeat(64) },
      };
      await expect(run(w, message)).rejects.toThrow(/^mirror_final_hash_mismatch$/);
      for (const t of written) expect(table(w.db, t)).toHaveLength(0);
      expect(table(w.db, 'invitations')[0]?.['status']).toBe('started');
    });

    it('a missing file is retried (constant code), nothing written', async () => {
      const w = await sessionWorld();
      w.evidence.objects.delete(w.message.evidence.finalKey);
      await expect(run(w)).rejects.toThrow(/^mirror_final_missing$/);
      for (const t of written) expect(table(w.db, t)).toHaveLength(0);
    });

    it('a key outside the session is refused', async () => {
      const w = await sessionWorld();
      const message = {
        ...w.message,
        evidence: {
          ...w.message.evidence,
          finalKey: `sessions/${W.otherOrg}/${W.session}/final.json`,
        },
      };
      await expect(run(w, message)).rejects.toThrow(/^mirror_bad_message$/);
    });

    it('an answer at a position that was not served is a malformed file', async () => {
      const w = await sessionWorld();
      await expect(run(w, { ...w.message, served: w.message.served.slice(0, 2) })).rejects.toThrow(
        /^mirror_final_invalid$/,
      );
    });

    // Security review #2: text Postgres cannot store (NUL, a lone surrogate) is a constant mirror_final_invalid,
    // never a 22P05/22P02 from the database, and nothing is written.
    it.each([
      ['a NUL', 'before\u0000after'],
      ['a lone high surrogate', 'before\uD800after'],
      ['a lone low surrogate', 'before\uDC00after'],
    ])('a text answer with %s is mirror_final_invalid, nothing written', async (_name, text) => {
      const w = await sessionWorld();
      const body = JSON.stringify({
        v: 1,
        sessionId: W.session,
        answers: [{ position: 3, kind: 'text', text, sha256: await sha256Hex(text), finalSeq: 6 }],
      });
      w.evidence.put(w.message.evidence.finalKey, body);
      const err = (await run(w, {
        ...w.message,
        evidence: { ...w.message.evidence, finalSha256: await sha256Hex(body) },
      }).catch((e: unknown) => e)) as Error & { code?: string };
      expect(err.message).toBe('mirror_final_invalid');
      expect(err.code).toBeUndefined();
      for (const t of written) expect(table(w.db, t)).toHaveLength(0);
    });

    it('a cleared MCQ choice stores no response', async () => {
      const w = await sessionWorld();
      const body = JSON.stringify({
        v: 1,
        sessionId: W.session,
        answers: [
          { position: 1, kind: 'choice', choice: null, sha256: await sha256Hex(''), finalSeq: 2 },
        ],
      });
      w.evidence.put(w.message.evidence.finalKey, body);
      await run(w, {
        ...w.message,
        evidence: { ...w.message.evidence, finalSha256: await sha256Hex(body) },
      });
      expect(table(w.db, 'responses')).toHaveLength(0);
      expect(table(w.db, 'session_items')).toHaveLength(3);
    });
  });

  describe('refusals', () => {
    it('a revoked invitation is a dead letter: no session (R-14)', async () => {
      const w = await sessionWorld({ invitationStatus: 'revoked' });
      await expect(run(w)).rejects.toThrow(/^mirror_dead_invitation$/);
      expect(table(w.db, 'sessions')).toHaveLength(0);
    });

    it('a missing consent row is refused', async () => {
      const w = await sessionWorld({ consent: false });
      await expect(run(w)).rejects.toThrow(/^mirror_consent_missing$/);
      expect(table(w.db, 'sessions')).toHaveLength(0);
    });

    it('a session id that is not the invitation one is refused', async () => {
      const w = await sessionWorld();
      table(w.db, 'invitations')[0]!['session_id'] = W.otherOrg;
      await expect(run(w)).rejects.toThrow(/^mirror_session_mismatch$/);
    });

    it('a repeated position or item in served is malformed', async () => {
      const w = await sessionWorld();
      const served = [...w.message.served, { ...w.message.served[0]! }];
      await expect(run(w, { ...w.message, served })).rejects.toThrow(/^mirror_bad_message$/);
    });

    // Spec F4: exactly one of photo and photoSkippedReason (as private.mirror_session requires).
    it('neither a photo nor a skip reason is malformed, nothing written', async () => {
      const w = await sessionWorld();
      await expect(run(w, { ...w.message, photo: null, photoSkippedReason: null })).rejects.toThrow(
        /^mirror_bad_message$/,
      );
      for (const t of written) expect(table(w.db, t)).toHaveLength(0);
    });

    it('both a photo and a skip reason is malformed, nothing written', async () => {
      const w = await sessionWorld();
      await expect(run(w, { ...w.message, photoSkippedReason: 'declined' })).rejects.toThrow(
        /^mirror_bad_message$/,
      );
      for (const t of written) expect(table(w.db, t)).toHaveLength(0);
    });

    it('another org sees no invitation (trace.job_org_id)', async () => {
      const w = await sessionWorld();
      await expect(run(w, w.message, W.otherOrg)).rejects.toThrow(/^mirror_invitation_missing$/);
    });
  });

  it('a database error becomes mirror_failed, keeping only a well-formed SQLSTATE', async () => {
    const w = await sessionWorld();
    const tx = {
      query: () =>
        Promise.reject(Object.assign(new Error('Key (x)=(y) exists'), { code: 'not a state' })),
    };
    const err = (await runMirror(w.message, { tx, evidence: w.evidence }).catch(
      (e: unknown) => e,
    )) as Error;
    expect(err.message).toBe('mirror_failed');
    expect((err as Error & { code?: string }).code).toBeUndefined();
  });

  describe('exactly-once (AT-D16)', () => {
    it('the same message twice: one row of each, same ids', async () => {
      const w = await sessionWorld();
      await run(w);
      const before = structuredClone(w.db.tables);
      await run(w);
      expect(w.db.tables).toEqual(before);
    });

    // Spec F5: the key is checked before any R2 read, so a redelivery after the mirror committed is a no-op even
    // when an evidence object has since gone or changed.
    it.each([
      [
        'final.json is gone',
        (w: SessionWorld) => w.evidence.objects.delete(w.message.evidence.finalKey),
      ],
      [
        'final.json changed',
        (w: SessionWorld) => w.evidence.put(w.message.evidence.finalKey, '{}'),
      ],
      ['the start photo is gone', (w: SessionWorld) => w.evidence.objects.delete(PHOTO_KEY)],
    ])('a redelivery after success is a duplicate when %s', async (_name, change) => {
      const w = await sessionWorld();
      await run(w);
      const before = structuredClone(w.db.tables);
      change(w);
      const gets = w.evidence.gets;
      await run(w);
      expect(w.db.tables).toEqual(before);
      expect(w.evidence.gets).toBe(gets); // final.json was not even read
    });

    it('a replay with the key lost re-reads the same rows instead of adding new ones', async () => {
      const w = await sessionWorld();
      await run(w);
      const ids = table(w.db, 'session_items').map((r) => r['id']);
      w.db.tables['idempotency_keys'] = [];
      table(w.db, 'invitations')[0]!['status'] = 'started';
      await run(w);
      for (const t of written) expect(table(w.db, t).length).toBeLessThanOrEqual(3);
      expect(table(w.db, 'sessions')).toHaveLength(1);
      expect(table(w.db, 'responses')).toHaveLength(3);
      expect(table(w.db, 'session_items').map((r) => r['id'])).toEqual(ids);
    });

    it('two concurrent mirrors of one message give one row each', async () => {
      const w = await sessionWorld();
      const go = () =>
        shared(w.db, W.org, mirrorHandlers, (tx) =>
          runMirror(w.message, { tx, evidence: w.evidence }),
        );
      await Promise.all([go(), go()]);
      expect(table(w.db, 'sessions')).toHaveLength(1);
      expect(table(w.db, 'session_items')).toHaveLength(3);
      expect(table(w.db, 'responses')).toHaveLength(3);
      expect(table(w.db, 'media_objects')).toHaveLength(1);
      expect(table(w.db, 'reports')).toHaveLength(1);
      expect(table(w.db, 'idempotency_keys')).toHaveLength(1);
    });
  });
});

// AT-M3a-11 (spec m3a §3.7; DB-5, DB-6; E17): the final mirror over a row a progress mirror stored first. It moves
// that row to its final state once (never leaves it in_progress, so the invitation can become submitted), a replay is
// a no-op, a late progress is a no-op, and the final writes the outages too.
describe('M3a: final mirror with an existing row (AT-M3a-11)', () => {
  const progress = (w: SessionWorld, m: ReturnType<typeof progressOf>) =>
    inTx(w.db, m.orgId, mirrorHandlers, (tx) => runProgress(m, { tx }));
  const o1 = outage(60_000, 360_000);
  const o2 = outage(900_000, 1_200_500);
  const finalOf = (w: SessionWorld, seq: number) => ({
    ...w.message,
    mirrorSeq: seq,
    deadlineAt: '2026-10-15T10:10:00.000Z',
    authority: authority({
      creditedSeconds: 600,
      creditedResumes: 2,
      streamCount: 3,
      outageCount: 2,
      outageSecondsSum: 600,
      chainLength: 9,
      chainHead: 'c'.repeat(64),
      lastEventSeq: 6,
      reloginCount: 1,
      outages: [o1, o2],
    }),
  });

  it('a final after progress mirrors moves the row to submitted once, with the final counters', async () => {
    const w = await sessionWorld();
    await progress(w, progressOf(w));
    await progress(
      w,
      progressOf(w, {
        mirrorSeq: 2,
        authority: authority({ outageCount: 1, outages: [o1], chainLength: 4 }),
      }),
    );
    await run(w, finalOf(w, 3));
    expect(table(w.db, 'sessions')).toEqual([
      expect.objectContaining({
        id: W.session,
        state: 'submitted',
        submit_kind: 'candidate',
        submitted_at: w.message.submittedAt,
        mirror_seq: 3,
        server_deadline_at: '2026-10-15T10:10:00.000Z',
        credited_seconds: 600,
        credited_resumes: 2,
        stream_count: 3,
        outage_count: 2,
        chain_length: 9,
        relogin_count: 1,
        connectivity_policy: 'conn-v1',
      }),
    ]);
    expect(table(w.db, 'invitations')[0]?.['status']).toBe('submitted');
    expect(table(w.db, 'idempotency_keys')).toHaveLength(1);
    expect(table(w.db, 'session_items')).toHaveLength(3);
    expect(table(w.db, 'responses')).toHaveLength(3);
    // DB-6: the final's outages, the first already there from the progress mirror
    expect(table(w.db, 'session_disconnects').map((r) => [r['seq'], r['seconds']])).toEqual([
      [1, 300],
      [2, 300],
    ]);
  });

  it('an auto_submitted final over a progress row maps to submit_kind deadline', async () => {
    const w = await sessionWorld();
    await progress(w, progressOf(w));
    await run(w, { ...finalOf(w, 2), state: 'auto_submitted' });
    expect(table(w.db, 'sessions')[0]).toMatchObject({
      state: 'auto_submitted',
      submit_kind: 'deadline',
      mirror_seq: 2,
    });
  });

  it('a replay of that final is a no-op', async () => {
    const w = await sessionWorld();
    await progress(w, progressOf(w));
    await run(w, finalOf(w, 2));
    const before = structuredClone(w.db.tables);
    await run(w, finalOf(w, 2));
    expect(w.db.tables).toEqual(before);
  });

  it('E17: a final before the start progress, then the late progress: one final row, the progress a no-op', async () => {
    const w = await sessionWorld({ invitationStatus: 'otp_verified' });
    await run(w, finalOf(w, 2));
    const before = structuredClone(w.db.tables);
    expect(await progress(w, progressOf(w))).toBe('noop');
    expect(w.db.tables).toEqual(before);
    expect(table(w.db, 'sessions')[0]).toMatchObject({ state: 'submitted', mirror_seq: 2 });
  });

  it('DB-6: a final with no progress before it writes every outage', async () => {
    const w = await sessionWorld();
    await run(w, finalOf(w, 1));
    expect(
      table(w.db, 'session_disconnects').map((r) => ({
        seq: r['seq'],
        credited: r['credited'],
        label: r['label'],
      })),
    ).toEqual([
      { seq: 1, credited: true, label: 'connectivity' },
      { seq: 2, credited: true, label: 'connectivity' },
    ]);
  });

  it('a final whose seq is not above the progress row is refused (the row stays in_progress), nothing written', async () => {
    const w = await sessionWorld();
    await progress(w, progressOf(w, { mirrorSeq: 5 }));
    const before = structuredClone(w.db.tables);
    await expect(run(w, finalOf(w, 5))).rejects.toThrow(/^mirror_session_not_final$/);
    expect(w.db.tables).toEqual(before);
  });

  it.each([
    ['test version', { testVersionId: W.otherOrg }],
    ['start time', { startedAt: '2026-10-15T09:00:00.001Z' }],
    ['receipt', { receiptRef: 'Z9Z9Z9Z9' }],
  ])(
    'a final over a progress row with another %s is refused (mirror_session_mismatch), nothing written',
    async (_label, patch) => {
      const w = await sessionWorld();
      await progress(w, progressOf(w));
      const before = structuredClone(w.db.tables);
      await expect(run(w, { ...finalOf(w, 2), ...patch })).rejects.toThrow(
        /^mirror_session_mismatch$/,
      );
      expect(w.db.tables).toEqual(before);
    },
  );

  it('a final over a progress row with another consent, ruleset or policy is refused, nothing written', async () => {
    const otherConsent = 'd2b8f4e1-6a3c-4d9b-a7e5-3c8f1b00fff1';
    const otherRuleset = 'd2b8f4e1-6a3c-4d9b-a7e5-3c8f1b00fff2';
    const w = await sessionWorld();
    table(w.db, 'consents').push(
      {
        org_id: W.org,
        id: otherConsent,
        invitation_id: W.invitation,
        ruleset_version_id: W.ruleset,
      },
      {
        org_id: W.org,
        id: otherConsent,
        invitation_id: W.invitation,
        ruleset_version_id: otherRuleset,
      },
    );
    await progress(w, progressOf(w));
    const before = structuredClone(w.db.tables);
    const base = finalOf(w, 2);
    for (const message of [
      { ...base, consentId: otherConsent },
      {
        ...base,
        rulesetVersionId: otherRuleset,
        consentId: otherConsent,
        jobKey: `${W.session}:session_mirror:${otherRuleset}`,
      },
      { ...base, authority: { ...base.authority, policyId: 'conn-v2' } },
    ]) {
      await expect(run(w, message)).rejects.toThrow(/^mirror_session_mismatch$/);
    }
    expect(w.db.tables).toEqual(before);
  });

  // Fail fast (security + spec review): a final that can never land over the stored row is refused under the
  // invitation lock, before final.json or the start photo is read from R2.
  const reading = (w: SessionWorld) => {
    const reads: string[] = [];
    const evidence: EvidenceReader = {
      get: (key) => {
        reads.push(key);
        return w.evidence.get(key);
      },
      head: (key) => {
        reads.push(key);
        return w.evidence.head(key);
      },
    };
    return { reads, evidence };
  };
  const runReading = (w: SessionWorld, message: SessionWorld['message']) => {
    const { reads, evidence } = reading(w);
    const done = inTx(w.db, message.orgId, mirrorHandlers, (tx) =>
      runMirror(message, { tx, evidence }),
    );
    return { reads, done };
  };

  it('a final over a suspended row is refused before any R2 read (mirror_session_not_final)', async () => {
    const w = await sessionWorld();
    await progress(
      w,
      progressOf(w, {
        kind: 'suspend',
        state: 'suspended_awaiting_reschedule',
        authority: authority({ suspendedAt: '2026-10-15T09:40:00.000Z' }),
      }),
    );
    const before = structuredClone(w.db.tables);
    const { reads, done } = runReading(w, finalOf(w, 2));
    await expect(done).rejects.toThrow(/^mirror_session_not_final$/);
    expect(reads).toEqual([]);
    expect(w.db.tables).toEqual(before);
  });

  it.each([5, 6])(
    'a final at seq 5 over an in_progress row at seq %i is refused before any R2 read',
    async (stored) => {
      const w = await sessionWorld();
      await progress(w, progressOf(w, { mirrorSeq: stored }));
      const before = structuredClone(w.db.tables);
      const { reads, done } = runReading(w, finalOf(w, 5));
      await expect(done).rejects.toThrow(/^mirror_session_not_final$/);
      expect(reads).toEqual([]);
      expect(w.db.tables).toEqual(before);
    },
  );

  it('a pre-M3a final (no authority block) over an in_progress row is refused before any R2 read', async () => {
    const w = await sessionWorld();
    await progress(w, progressOf(w));
    const before = structuredClone(w.db.tables);
    const { reads, done } = runReading(w, { ...w.message, mirrorSeq: 2 });
    await expect(done).rejects.toThrow(/^mirror_authority_missing$/);
    expect(reads).toEqual([]);
    expect(w.db.tables).toEqual(before);
  });

  it('a final over a progress row of another receipt is refused before any R2 read', async () => {
    const w = await sessionWorld();
    await progress(w, progressOf(w));
    const { reads, done } = runReading(w, { ...finalOf(w, 2), receiptRef: 'Z9Z9Z9Z9' });
    await expect(done).rejects.toThrow(/^mirror_session_mismatch$/);
    expect(reads).toEqual([]);
  });

  it('a final over a lower in_progress row with an authority block reads R2 and lands', async () => {
    const w = await sessionWorld();
    await progress(w, progressOf(w));
    const { reads, done } = runReading(w, finalOf(w, 2));
    await done;
    expect(reads).toContain(w.message.evidence.finalKey);
    expect(table(w.db, 'sessions')[0]).toMatchObject({ state: 'submitted', mirror_seq: 2 });
  });

  it('a final over a suspended row is refused (suspended is terminal in M3a), nothing written', async () => {
    const w = await sessionWorld();
    await progress(
      w,
      progressOf(w, {
        kind: 'suspend',
        state: 'suspended_awaiting_reschedule',
        authority: authority({ suspendedAt: '2026-10-15T09:40:00.000Z' }),
      }),
    );
    const before = structuredClone(w.db.tables);
    await expect(run(w, finalOf(w, 2))).rejects.toThrow(/^mirror_session_not_final$/);
    expect(w.db.tables).toEqual(before);
  });

  it('a final whose authority block carries a suspension time is malformed: refused before the lock, nothing written', async () => {
    const w = await sessionWorld();
    const base = finalOf(w, 1);
    const log: string[] = [];
    const message = {
      ...base,
      authority: { ...base.authority, suspendedAt: '2026-10-15T09:40:00.000Z' },
    };
    w.db.jobOrg = W.org;
    await expect(
      runMirror(message, { tx: fakeTx(w.db, mirrorHandlers, log), evidence: w.evidence }),
    ).rejects.toThrow(/^mirror_bad_message$/);
    expect(log).toEqual([]);
    for (const t of written) expect(table(w.db, t)).toHaveLength(0);
  });

  it.each([
    ['ends when it starts', { ...o1, to: o1.from, seconds: 0 }],
    ['ends before it starts', { ...o1, from: o1.to, to: o1.from, seconds: 0 }],
    ['is credited but ended in a suspension', { ...o1, endedBy: 'suspend' as const }],
    ['has seconds one over the floor', { ...o1, seconds: o1.seconds + 1 }],
  ])(
    'a final with an outage that %s is malformed: refused before any query or R2 read',
    async (_label, bad) => {
      const w = await sessionWorld();
      const base = finalOf(w, 1);
      const message = { ...base, authority: { ...base.authority, outages: [o2, bad] } };
      const log: string[] = [];
      const gets = w.evidence.gets;
      w.db.jobOrg = W.org;
      await expect(
        runMirror(message, { tx: fakeTx(w.db, mirrorHandlers, log), evidence: w.evidence }),
      ).rejects.toThrow(/^mirror_bad_message$/);
      expect(log).toEqual([]);
      expect(w.evidence.gets).toBe(gets);
      for (const t of written) expect(table(w.db, t)).toHaveLength(0);
    },
  );

  it('a pre-M3a final (no authority block) reads as zero counters with its own stream count and seq', async () => {
    const w = await sessionWorld();
    await run(w);
    expect(table(w.db, 'sessions')[0]).toMatchObject({
      connectivity_policy: 'conn-v1',
      credited_seconds: 0,
      credited_resumes: 0,
      stream_count: w.message.streamCount,
      last_event_seq: w.message.lastEventSeq,
      chain_head: null,
      chain_length: 0,
      relogin_count: 0,
      nonce_mismatches: 0,
    });
    expect(table(w.db, 'session_disconnects')).toHaveLength(0);
  });

  it('A-11: each served item carries its nonce hash; a pre-M3a served row has none', async () => {
    const w = await sessionWorld();
    const served = w.message.served.map((s, i) =>
      i === 1 ? s : { ...s, nonceSha256: String(i + 1).repeat(64) },
    );
    await run(w, { ...w.message, served });
    expect(table(w.db, 'session_items').map((r) => [r['position'], r['nonce_sha256']])).toEqual([
      [1, '1'.repeat(64)],
      [2, null],
      [3, '3'.repeat(64)],
    ]);
  });
});
