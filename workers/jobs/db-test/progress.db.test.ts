// M3a progress mirrors against the real local schema, grants, RLS and guards (spec m3a §3.7, §4.2, §4.3; AT-M3a-10
// jobs half, AT-M3a-11, AT-M3a-18 progress half; DB-1, DB-5, DB-6, DB2-4; E16, E17). Each stage runs as the consumer
// runs it: its own transaction on a login role that holds exactly one worker role, SET LOCAL ROLE and
// trace.job_org_id. Fixtures: one fresh random org for this file, removed again in afterAll.
// Run from workers/jobs: `npx vitest run -c vitest.db.config.ts db-test/progress.db.test.ts`.
import type {
  SessionAuthorityMirror,
  SessionMirrorMessage,
  SessionMirrorMessageV1,
  SessionProgressMessage,
} from '@trace/shared/contracts/candidate';
import { MockLlmGrader } from '@trace/vendors';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runIntegrity } from '../src/integrity/handler.js';
import { heartbeat } from '../src/integrity/world.test-helpers.js';
import { runMirror } from '../src/mirror/handler.js';
import { runProgress } from '../src/mirror/progress.js';
import { runQuality } from '../src/quality/handler.js';
import { sweepPending } from '../src/sweep/pending.js';
import { seedOrg, seedSession, type OrgFixture, type SessionFixture } from './fixtures.js';
import {
  SCHEMA_STATE_SQL,
  cleanupOrg,
  cleanupStaleOrgs,
  newId,
  openHarness,
  type Harness,
} from './harness.js';

let h: Harness;
let f: OrgFixture;
const ORG = newId();
let schemaBefore: string;

type Rows = Record<string, unknown>[];
const q = async (text: string, params: readonly (string | number)[]): Promise<Rows> =>
  (await h.admin.unsafe(text, params as string[])) as unknown as Rows;

const STARTED = '2026-10-15T09:00:00.000Z';
const at = (ms: number) => new Date(Date.parse(STARTED) + ms).toISOString();

const authority = (patch: Partial<SessionAuthorityMirror> = {}): SessionAuthorityMirror => ({
  policyId: 'conn-v1',
  creditedSeconds: 0,
  creditedResumes: 0,
  reloginCount: 0,
  amnestyRelogins: 0,
  streamCount: 1,
  outageCount: 0,
  outageSecondsSum: 0,
  outagesNearThreshold: 0,
  pausedEditRefusals: 0,
  nonceMismatches: 0,
  clockRegressions: 0,
  chainHead: 'e'.repeat(64),
  chainLength: 1,
  lastEventSeq: 0,
  suspendedAt: null,
  outages: [],
  tails: [],
  ...patch,
});

const outage = (
  fromMs: number,
  toMs: number,
  credited = true,
  endedBy: 'contact' | 'suspend' = 'contact',
): SessionAuthorityMirror['outages'][number] => ({
  from: at(fromMs),
  to: at(toMs),
  seconds: Math.floor((toMs - fromMs) / 1000),
  credited,
  endedBy,
  servedBefore: [1],
});

const progressOf = (
  s: SessionFixture,
  patch: Partial<SessionProgressMessage> = {},
): SessionProgressMessage => ({
  v: 1,
  jobKind: 'session_progress',
  mirrorSeq: 1,
  kind: 'start',
  sessionId: s.session,
  orgId: s.message.orgId,
  invitationId: s.invitation,
  testVersionId: s.message.testVersionId,
  rulesetVersionId: s.message.rulesetVersionId,
  consentId: s.consent,
  receiptRef: s.message.receiptRef,
  state: 'in_progress',
  startedAt: s.message.startedAt,
  deadlineAt: s.message.deadlineAt,
  authority: authority(),
  ...patch,
});

/** The fixture's final message (a v1 message) with a seq and an authority block. */
const finalOf = (
  s: SessionFixture,
  seq: number,
  a: SessionAuthorityMirror = authority({ chainLength: 9, lastEventSeq: 6 }),
): SessionMirrorMessageV1 => {
  if (s.message.v !== 1) throw new Error('db-test: the fixture message is v1');
  return { ...s.message, mirrorSeq: seq, authority: a };
};

const progress = (m: SessionProgressMessage, conn: 'a' | 'b' = 'a') =>
  h.stageOn(conn, 'trace_worker', m.orgId, (tx) => runProgress(m, { tx }));
const mirror = (s: SessionFixture, message: SessionMirrorMessage = s.message) =>
  h.stage('trace_worker', message.orgId, (tx) => runMirror(message, { tx, evidence: s.evidence }));

const sessionRow = async (session: string) =>
  (
    await q(
      'select state, mirror_seq, server_deadline_at, submitted_at, submit_kind, suspended_at, connectivity_policy, ' +
        'credited_seconds, credited_resumes, stream_count, outage_count, outage_seconds_total, chain_head, ' +
        'chain_length, last_event_seq::int as last_event_seq, relogin_count, outages_near_threshold, ' +
        'paused_edit_refusals, nonce_mismatches, clock_regressions, consent_id::text as consent_id, ' +
        'invitation_id::text as invitation_id, ruleset_version_id::text as ruleset_version_id ' +
        'from public.sessions where id = $1',
      [session],
    )
  )[0];
const disconnects = (session: string) =>
  q(
    'select seq, seconds, credited, ended_by, label, workspace_id::text as workspace_id, test_id::text as test_id ' +
      'from public.session_disconnects where session_id = $1 order by seq',
    [session],
  );
const invitationStatus = async (s: SessionFixture) =>
  (
    await q('select status::text as status from public.invitations where id = $1', [s.invitation])
  )[0]?.['status'];

beforeAll(async () => {
  h = await openHarness();
  await cleanupStaleOrgs(h.admin);
  schemaBefore = String((await q(SCHEMA_STATE_SQL, []))[0]?.['fp']);
  f = await seedOrg(h, ORG, [40]);
}, 60_000);

afterAll(async () => {
  if (h === undefined) return;
  try {
    await cleanupOrg(h.admin, ORG);
    const left = await q('select count(*)::int as n from public.orgs where id = $1', [ORG]);
    expect(Number(left[0]?.['n'])).toBe(0);
    expect(String((await q(SCHEMA_STATE_SQL, []))[0]?.['fp'])).toBe(schemaBefore);
  } finally {
    await h.close();
  }
}, 60_000);

const seed = (stopAt?: 'otp_verified') =>
  seedSession(h, f, { cutoff: 40, lines: [heartbeat(1, 10_000)], ...(stopAt ? { stopAt } : {}) });

describe('progress mirror: the sessions row (AT-M3a-10)', () => {
  it('E16: a start mirror on an otp_verified invitation inserts the in_progress row; the invitation is unchanged', async () => {
    const s = await seed('otp_verified');
    const m = progressOf(s, {
      authority: authority({ reloginCount: 2, nonceMismatches: 1, lastEventSeq: 5 }),
    });
    expect(await progress(m)).toBe('inserted');
    expect(await sessionRow(s.session)).toMatchObject({
      state: 'in_progress',
      mirror_seq: 1,
      submitted_at: null,
      submit_kind: null,
      suspended_at: null,
      connectivity_policy: 'conn-v1',
      chain_head: 'e'.repeat(64),
      chain_length: 1,
      last_event_seq: 5,
      relogin_count: 2,
      nonce_mismatches: 1,
    });
    expect(await invitationStatus(s)).toBe('otp_verified');
  });

  it('a higher seq moves the deadline and counters; a lower or equal seq is a no-op, never a guard error', async () => {
    const s = await seed();
    await progress(progressOf(s));
    const moved = progressOf(s, {
      mirrorSeq: 3,
      kind: 'section',
      // whole-second credit at the cap: 1,800 s on a 1,800 s version
      deadlineAt: at(3_600_000),
      authority: authority({
        creditedSeconds: 1800,
        creditedResumes: 3,
        streamCount: 4,
        outageCount: 3,
        outageSecondsSum: 1800,
        chainLength: 7,
        chainHead: 'd'.repeat(64),
        lastEventSeq: 40,
        outages: [
          outage(60_000, 660_400),
          outage(700_000, 1_300_400),
          outage(1_400_000, 2_000_400),
        ],
      }),
    });
    expect(await progress(moved)).toBe('updated');
    const row = await sessionRow(s.session);
    expect(row).toMatchObject({
      mirror_seq: 3,
      credited_seconds: 1800,
      credited_resumes: 3,
      stream_count: 4,
      outage_count: 3,
      chain_length: 7,
      last_event_seq: 40,
    });
    expect(new Date(String(row?.['server_deadline_at'])).toISOString()).toBe(at(3_600_000));
    for (const seq of [1, 2, 3]) {
      expect(await progress(progressOf(s, { mirrorSeq: seq }))).toBe('noop');
    }
    expect(await sessionRow(s.session)).toEqual(row);
  });

  it('a lost race: two connections mirroring seq 2 and 3 at once leave seq 3', async () => {
    const s = await seed();
    await progress(progressOf(s));
    const results = await Promise.allSettled([
      progress(
        progressOf(s, {
          mirrorSeq: 3,
          authority: authority({ chainLength: 3, chainHead: 'c'.repeat(64) }),
        }),
        'a',
      ),
      progress(
        progressOf(s, {
          mirrorSeq: 2,
          authority: authority({ chainLength: 2, chainHead: 'b'.repeat(64) }),
        }),
        'b',
      ),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(await sessionRow(s.session)).toMatchObject({ mirror_seq: 3, chain_length: 3 });
  });

  it('a suspend mirror suspends the row; a tail mirror adds to it; a late in_progress mirror is a no-op', async () => {
    const s = await seed();
    await progress(progressOf(s));
    const suspendedAt = at(1_000_000);
    const susp = authority({
      suspendedAt,
      chainLength: 3,
      outageCount: 1,
      outages: [outage(880_000, 1_000_000, false, 'suspend')],
    });
    expect(
      await progress(
        progressOf(s, {
          mirrorSeq: 2,
          kind: 'suspend',
          state: 'suspended_awaiting_reschedule',
          authority: susp,
        }),
      ),
    ).toBe('updated');
    expect(
      await progress(
        progressOf(s, {
          mirrorSeq: 3,
          kind: 'tail',
          state: 'suspended_awaiting_reschedule',
          authority: { ...susp, chainLength: 4, pausedEditRefusals: 2 },
        }),
      ),
    ).toBe('updated');
    expect(await progress(progressOf(s, { mirrorSeq: 1 }))).toBe('noop');
    const row = await sessionRow(s.session);
    expect(row).toMatchObject({
      state: 'suspended_awaiting_reschedule',
      mirror_seq: 3,
      paused_edit_refusals: 2,
      submitted_at: null,
    });
    expect(new Date(String(row?.['suspended_at'])).toISOString()).toBe(suspendedAt);
    expect(await invitationStatus(s)).toBe('started');
  });

  it('a higher-seq in_progress mirror over a suspended row is a no-op, never a guard 42501', async () => {
    const s = await seed();
    await progress(
      progressOf(s, {
        mirrorSeq: 2,
        kind: 'suspend',
        state: 'suspended_awaiting_reschedule',
        authority: authority({ suspendedAt: at(900_000), chainLength: 3 }),
      }),
    );
    const row = await sessionRow(s.session);
    expect(
      await progress(
        progressOf(s, {
          mirrorSeq: 5,
          kind: 'section',
          authority: authority({ chainLength: 6, outageCount: 1, outages: [outage(0, 200_000)] }),
        }),
      ),
    ).toBe('noop');
    expect(await sessionRow(s.session)).toEqual(row);
    expect(await disconnects(s.session)).toEqual([]);
  });

  it("AT-M3a-18: the row's consent resolves to a consent with its rendered hash for the same invitation and ruleset", async () => {
    const s = await seed();
    await progress(progressOf(s));
    const row = await sessionRow(s.session);
    const consent = await q(
      'select invitation_id::text as invitation_id, ruleset_version_id::text as ruleset_version_id, rendered_sha256 ' +
        'from public.consents where id = $1',
      [String(row?.['consent_id'])],
    );
    expect(consent).toEqual([
      {
        invitation_id: row?.['invitation_id'],
        ruleset_version_id: row?.['ruleset_version_id'],
        rendered_sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    ]);
  });

  it('a progress or final mirror whose start or receipt differs from the stored row is refused, nothing written', async () => {
    const s = await seed();
    await progress(progressOf(s));
    const row = await sessionRow(s.session);
    const otherStart = '2026-10-15T09:00:00.001Z';
    for (const seq of [1, 2]) {
      await expect(
        progress(progressOf(s, { mirrorSeq: seq, receiptRef: 'Z9Z9Z9Z9' })),
      ).rejects.toThrow(/^progress_session_mismatch$/);
      await expect(
        progress(progressOf(s, { mirrorSeq: seq, startedAt: otherStart })),
      ).rejects.toThrow(/^progress_session_mismatch$/);
    }
    await expect(mirror(s, { ...finalOf(s, 2), startedAt: otherStart })).rejects.toThrow(
      /^mirror_session_mismatch$/,
    );
    await expect(mirror(s, { ...finalOf(s, 2), receiptRef: 'Z9Z9Z9Z9' })).rejects.toThrow(
      /^mirror_session_mismatch$/,
    );
    expect(await sessionRow(s.session)).toEqual(row);
    expect(await invitationStatus(s)).toBe('started');
  });

  // sessions_guard (spec m3a §4.3, §1.8 DB-R-1): the deadline cap is started_at + the version's 1,800 s + conn-v1's
  // 1,800 s credit, with no tolerance; any policy but conn-v1 raises in private.conn_policy.
  it('a deadline 1 ms past the cap is refused by the guard (progress_failed, 42501), nothing written', async () => {
    const s = await seed();
    await expect(progress(progressOf(s, { deadlineAt: at(3_600_001) }))).rejects.toMatchObject({
      message: 'progress_failed',
      code: '42501',
    });
    expect(await sessionRow(s.session)).toBeUndefined();
    expect(await disconnects(s.session)).toEqual([]);
  });

  it('a policy other than conn-v1 is refused by the guard (progress_failed, 42501), nothing written', async () => {
    const s = await seed();
    await expect(
      progress(progressOf(s, { authority: authority({ policyId: 'conn-v2' }) })),
    ).rejects.toMatchObject({ message: 'progress_failed', code: '42501' });
    expect(await sessionRow(s.session)).toBeUndefined();
  });

  it('a missing consent is refused and nothing is written', async () => {
    const s = await seed();
    await expect(progress(progressOf(s, { consentId: newId() }))).rejects.toThrow(
      /^mirror_consent_missing$/,
    );
    expect(await sessionRow(s.session)).toBeUndefined();
  });
});

describe('progress mirror: outages (DB-6, spec m3a §1.8)', () => {
  it('one connectivity row per outage: seq = index + 1, seconds the floor, workspace and test copied', async () => {
    const s = await seed();
    const o1 = outage(60_000, 660_400);
    const o2 = outage(900_000, 1_100_999);
    await progress(progressOf(s, { authority: authority({ outageCount: 1, outages: [o1] }) }));
    await progress(
      progressOf(s, { mirrorSeq: 2, authority: authority({ outageCount: 2, outages: [o1, o2] }) }),
    );
    // a replay of the second adds nothing
    expect(
      await progress(
        progressOf(s, {
          mirrorSeq: 2,
          authority: authority({ outageCount: 2, outages: [o1, o2] }),
        }),
      ),
    ).toBe('noop');
    expect(await disconnects(s.session)).toEqual([
      {
        seq: 1,
        seconds: 600,
        credited: true,
        ended_by: 'contact',
        label: 'connectivity',
        workspace_id: f.workspace,
        test_id: f.test,
      },
      {
        seq: 2,
        seconds: 200,
        credited: true,
        ended_by: 'contact',
        label: 'connectivity',
        workspace_id: f.workspace,
        test_id: f.test,
      },
    ]);
  });
});

describe('final mirror over a progress row (AT-M3a-11)', () => {
  it('moves the row to submitted once with the final counters, writes its outages and nonce hashes', async () => {
    const s = await seed();
    const o1 = outage(60_000, 360_000);
    await progress(progressOf(s, { authority: authority({ outageCount: 1, outages: [o1] }) }));
    const nonceSha = 'a1'.repeat(32);
    const base = finalOf(
      s,
      2,
      authority({
        chainLength: 9,
        lastEventSeq: 6,
        creditedSeconds: 300,
        creditedResumes: 1,
        outageCount: 2,
        outageSecondsSum: 600,
        outages: [o1, outage(900_000, 1_200_000)],
      }),
    );
    const final: SessionMirrorMessageV1 = {
      ...base,
      served: base.served.map((x, i) => (i === 1 ? x : { ...x, nonceSha256: nonceSha })),
    };
    await mirror(s, final);
    expect(await sessionRow(s.session)).toMatchObject({
      state: 'submitted',
      submit_kind: 'candidate',
      mirror_seq: 2,
      credited_seconds: 300,
      chain_length: 9,
    });
    expect(await invitationStatus(s)).toBe('submitted');
    expect((await disconnects(s.session)).map((d) => d['seq'])).toEqual([1, 2]);
    expect(
      await q(
        'select position, nonce_sha256 from public.session_items where session_id = $1 order by position',
        [s.session],
      ),
    ).toEqual([
      { position: 1, nonce_sha256: nonceSha },
      { position: 2, nonce_sha256: null },
      { position: 3, nonce_sha256: nonceSha },
    ]);

    // a replay is a no-op; E17: a late progress is a no-op, never a guard error
    const before = await sessionRow(s.session);
    await mirror(s, final);
    expect(await progress(progressOf(s, { mirrorSeq: 7 }))).toBe('noop');
    expect(await sessionRow(s.session)).toEqual(before);
  });

  it('E17: the final before the start progress; the late progress is a no-op', async () => {
    const s = await seed('otp_verified');
    await mirror(s, finalOf(s, 2));
    expect(await progress(progressOf(s))).toBe('noop');
    expect(await sessionRow(s.session)).toMatchObject({ state: 'submitted', mirror_seq: 2 });
  });

  it('a pre-M3a final (no authority block) over an in_progress row is refused, nothing written', async () => {
    const s = await seed();
    await progress(progressOf(s));
    const row = await sessionRow(s.session);
    await expect(mirror(s, { ...s.message, mirrorSeq: 2 })).rejects.toThrow(
      /^mirror_authority_missing$/,
    );
    expect(await sessionRow(s.session)).toEqual(row);
    expect(await invitationStatus(s)).toBe('started');
  });

  it('a final over a suspended row is refused, nothing written (suspended is terminal in M3a)', async () => {
    const s = await seed();
    await progress(
      progressOf(s, {
        kind: 'suspend',
        state: 'suspended_awaiting_reschedule',
        authority: authority({ suspendedAt: at(900_000) }),
      }),
    );
    await expect(mirror(s, finalOf(s, 2))).rejects.toThrow(/^mirror_session_not_final$/);
    expect(await sessionRow(s.session)).toMatchObject({ state: 'suspended_awaiting_reschedule' });
    expect(await invitationStatus(s)).toBe('started');
  });
});

describe('a suspended session is never scored or banded (DB-1, I-M3a-4; rules 1, 2)', () => {
  it('the quality and integrity stages refuse it, and the sweep lists it for neither', async () => {
    const s = await seed();
    await progress(
      progressOf(s, {
        kind: 'suspend',
        state: 'suspended_awaiting_reschedule',
        authority: authority({ suspendedAt: at(900_000) }),
      }),
    );
    await expect(
      h.stage('trace_quality_worker', s.message.orgId, (tx) =>
        runQuality(s.message, { tx, grader: new MockLlmGrader() }),
      ),
    ).rejects.toThrow(/^quality_session_not_submitted$/);
    await expect(
      h.stage('trace_integrity_worker', s.message.orgId, (tx) =>
        runIntegrity(s.message, { tx, evidence: s.evidence }),
      ),
    ).rejects.toThrow(/^integrity_session_not_submitted$/);
    // Positive control: a submitted session of this org is listed for scoring by the same call.
    const submitted = await seed();
    await mirror(submitted);
    const pending = await h.stage('trace_worker', null, (tx) => sweepPending(tx, 500));
    expect(pending.filter((r) => r.sessionId === s.session)).toEqual([]);
    expect(pending.filter((r) => r.sessionId === submitted.session).map((r) => r.stage)).toContain(
      'quality_score',
    );
    expect(
      await q('select count(*)::int as n from public.quality_cards where session_id = $1', [
        s.session,
      ]),
    ).toEqual([{ n: 0 }]);
  });
});
