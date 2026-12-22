// The M3b mirror against the real schema, grants, RLS and guards (specs/m3b-candidate-experience.md §3.4, §3.6; AT-M3b-17,
// 23, 36, 41): a voice session with a retake, extra time, a suspended session with its tail, diary and nudges, and a
// withdrawal in each state its invitation may have when the message arrives. Each stage runs as the consumer runs it.
// Run from workers/jobs: `npx vitest run -c vitest.db.config.ts db-test/m3b-mirror.db.test.ts`.
import { MockLlmGrader } from '@trace/vendors';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runIntegrity } from '../src/integrity/handler.js';
import { runMirror } from '../src/mirror/handler.js';
import { runProgress } from '../src/mirror/progress.js';
import { runWithdrawn } from '../src/mirror/withdrawn.js';
import {
  START,
  SUSPENDED_AT,
  V3,
  WITHDRAWN_AT,
  atV3,
  voiceOf,
} from '../src/mirror/world-v3.test-helpers.js';
import { runQuality } from '../src/quality/handler.js';
import { sweepPending } from '../src/sweep/pending.js';
import { closeInvitation, withdrawAsCandidate } from './candidate.js';
import {
  SCHEMA_STATE_SQL,
  cleanupOrg,
  cleanupStaleOrgs,
  newId,
  openHarness,
  type Harness,
} from './harness.js';
import {
  seedVoiceTest,
  startVoiceSession,
  type VoiceSession,
  type VoiceTest,
} from './voice-fixtures.js';

let h: Harness;
let t: VoiceTest;
const ORG = newId();
let schemaBefore: string;

type Rows = Record<string, unknown>[];
const q = async (text: string, params: readonly (string | number)[]): Promise<Rows> =>
  (await h.admin.unsafe(text, params as string[])) as unknown as Rows;

const mirror = (s: VoiceSession, m = s.message) =>
  h.stage('trace_worker', ORG, (tx) => runMirror(m, { tx, evidence: s.evidence }));
const progress = (m: ReturnType<VoiceSession['progress']>) =>
  h.stage('trace_worker', ORG, (tx) => runProgress(m, { tx }));
const withdrawn = (m: ReturnType<VoiceSession['withdrawn']>) =>
  h.stage('trace_worker', ORG, (tx) => runWithdrawn(m, { tx }));
const quality = (s: VoiceSession) =>
  h.stage('trace_quality_worker', ORG, (tx) =>
    runQuality(s.message, { tx, grader: new MockLlmGrader() }),
  );
const integrity = (s: VoiceSession) =>
  h.stage('trace_integrity_worker', ORG, (tx) =>
    runIntegrity(s.message, { tx, evidence: s.evidence }),
  );

const items = (s: VoiceSession) =>
  q(
    'select si.item_version_id::text as item, si.position::int as position, si.attempt::int as attempt, ' +
      'o.item_version_id::text as retake_of, si.retake_reason as reason from public.session_items as si ' +
      'left join public.session_items as o on o.id = si.retake_of ' +
      'where si.session_id = $1 and si.section_id = $2 order by si.attempt, si.position',
    [s.session, t.ids.sV ?? ''],
  );
const recordings = (s: VoiceSession) =>
  q(
    'select si.item_version_id::text as item, m.r2_key, m.bytes::int as bytes, m.duration_ms, m.complete ' +
      'from public.media_objects as m join public.session_items as si on si.id = m.session_item_id ' +
      "where m.session_id = $1 and m.kind = 'voice_answer_audio' order by m.bytes desc",
    [s.session],
  );
const facts = async (s: VoiceSession) => {
  const [row] = await q(
    'select (select x.state from public.sessions as x where x.invitation_id = i.id) as session, ' +
      'i.status::text as invitation, w.stage, ' +
      "(select string_agg(c.event, ',' order by c.occurred_at, c.event) from public.consents as c " +
      'where c.invitation_id = i.id) as consents, ' +
      '(select count(*)::int from public.responses as r where r.session_id = i.session_id) as answers ' +
      'from public.invitations as i left join public.withdrawal_requests as w on w.invitation_id = i.id where i.id = $1',
    [s.invitation],
  );
  return row;
};
const results = async (s: VoiceSession): Promise<number> => {
  const [row] = await q(
    'select ((select count(*) from quality.scores where session_id = $1) + ' +
      '(select count(*) from quality.grader_runs where session_id = $1) + ' +
      '(select count(*) from public.quality_cards where session_id = $1) + ' +
      '(select count(*) from integrity.results where session_id = $1) + ' +
      '(select count(*) from integrity.signals where session_id = $1) + ' +
      '(select count(*) from public.integrity_cards where session_id = $1))::int as n',
    [s.session],
  );
  return Number(row?.['n']);
};
/** Whether the sweep would ask for any stage of this session, however long ago it ended. */
const swept = async (s: VoiceSession) =>
  (await h.stage('trace_worker', null, (tx) => sweepPending(tx, 500)))
    .filter((r) => r.sessionId === s.session)
    .map((r) => r.stage);

beforeAll(async () => {
  h = await openHarness();
  await cleanupStaleOrgs(h.admin);
  schemaBefore = String((await q(SCHEMA_STATE_SQL, []))[0]?.['fp']);
  t = await seedVoiceTest(h, ORG);
});
afterAll(async () => {
  await cleanupOrg(h.admin, ORG);
  expect(String((await q(SCHEMA_STATE_SQL, []))[0]?.['fp'])).toBe(schemaBefore);
  await h.close();
});

const VOICE_ROWS = [
  { item: V3.v2, position: 1, attempt: 1, retake_of: null, reason: null },
  { item: V3.v1, position: 2, attempt: 1, retake_of: null, reason: null },
  { item: V3.v3, position: 1, attempt: 2, retake_of: V3.v2, reason: 'no_audio' },
];
const recorded = (index: number) => {
  const v = voiceOf()[index]!;
  return {
    ...{ item: v.itemVersionId, r2_key: v.r2Key, bytes: v.bytes },
    ...{ duration_ms: v.durationMs, complete: v.complete },
  };
};

describe('a voice session with a retake', () => {
  it('start, then the final: attempts, recordings, device summary, diary and nudges, once', async () => {
    const s = await startVoiceSession(h, t, {
      patch: {
        accommodationApplied: true,
        diary: [{ seq: 3, kind: 'stepped_away', occurredAt: atV3(200_000) }],
        nudges: [
          {
            ...{ nudgeNo: 1, key: 'fullscreen_exit', shownAt: atV3(100_000) },
            ...{ endedAt: atV3(110_000) },
          },
          { nudgeNo: 2, key: 'fullscreen_exit', shownAt: atV3(400_000), endedAt: null },
        ],
      },
    });
    expect(await progress(s.progress('start'))).toBe('inserted');
    await mirror(s);
    expect(await items(s)).toEqual(s.real(VOICE_ROWS));
    expect(await recordings(s)).toEqual(s.real([recorded(1), recorded(2)]));
    const [row] = await q(
      'select extra_time_seconds, accommodation_applied, device_policy, device_tier::int as tier, input_method, ' +
        'monitoring_level, state from public.sessions where id = $1',
      [s.session],
    );
    expect(row).toEqual({
      ...{ extra_time_seconds: 0, accommodation_applied: true, device_policy: 'dev-v1', tier: 2 },
      ...{ input_method: 'keyboard', monitoring_level: 'standard', state: 'submitted' },
    });
    expect(
      await q('select seq, kind from public.diary_entries where session_id = $1', [s.session]),
    ).toEqual([{ seq: 3, kind: 'stepped_away' }]);
    expect(
      await q(
        'select nudge_no::int as no, (corrected_at is not null) as corrected from public.nudges ' +
          'where session_id = $1 order by nudge_no',
        [s.session],
      ),
    ).toEqual([
      { no: 1, corrected: true },
      { no: 2, corrected: false },
    ]);
    await mirror(s);
    expect(await items(s)).toHaveLength(3);
    expect(await recordings(s)).toHaveLength(2);
  });

  it('a suspended session keeps its rows; the tail adds the late recording; a redelivery adds nothing', async () => {
    const s = await startVoiceSession(h, t);
    const uploading = voiceOf().map((v) =>
      v.attempt === 2 ? { ...v, r2Key: null, sha256: null, bytes: 0, complete: false } : v,
    );
    await progress(s.progress('start'));
    expect(await progress(s.progress('suspend', { mirrorSeq: 2, voice: uploading }))).toBe(
      'updated',
    );
    expect(await items(s)).toEqual(s.real(VOICE_ROWS));
    expect(await recordings(s)).toEqual(s.real([recorded(2)]));
    const tail = s.progress('tail', { mirrorSeq: 3 });
    expect(await progress(tail)).toBe('updated');
    expect(await progress(tail)).toBe('noop');
    expect(await items(s)).toEqual(s.real(VOICE_ROWS));
    expect(await recordings(s)).toEqual(s.real([recorded(1), recorded(2)]));
  });
});

describe('a voice test has no Answer Quality result before M5 (W1-1)', () => {
  it('quality ends with a reason, integrity stores its band and waits, and the sweep asks for neither again', async () => {
    const s = await startVoiceSession(h, t);
    await mirror(s);
    expect(await swept(s)).toEqual(['integrity_band']);
    expect(await quality(s)).toBe('quality_voice_pending');
    await integrity(s);
    const [row] = await q(
      'select (select count(*)::int from quality.scores where session_id = $1) as scores, ' +
        '(select count(*)::int from public.quality_cards where session_id = $1) as cards, ' +
        '(select input_version from integrity.results where session_id = $1) as input_version, ' +
        '(select review_state from public.integrity_cards where session_id = $1) as review_state',
      [s.session],
    );
    expect(row).toEqual({
      ...{ scores: 0, cards: 0, input_version: 'd1-input-v2', review_state: 'awaiting_quality' },
    });
    expect(await swept(s)).toEqual([]);
  });
});

describe('extra time (AT-M3b-41)', () => {
  it('start and final carry the same extra time; the deadline may use it', async () => {
    const extra = { extraTimeSeconds: 900, deadlineAt: atV3(4_500_000) };
    const s = await startVoiceSession(h, t, { extraTimePct: 25, patch: extra });
    await progress(s.progress('start', extra));
    await mirror(s);
    const [row] = await q('select extra_time_seconds from public.sessions where id = $1', [
      s.session,
    ]);
    expect(row).toEqual({ extra_time_seconds: 900 });
  });

  it('the database refuses a second more than the grant', async () => {
    const s = await startVoiceSession(h, t, { extraTimePct: 25 });
    await expect(progress(s.progress('start', { extraTimeSeconds: 901 }))).rejects.toMatchObject({
      message: 'progress_failed',
      code: '42501',
    });
  });
});

describe('withdrawn during the test (AT-M3b-23)', () => {
  it('moves the running session and closes the invitation; a second delivery changes nothing', async () => {
    const s = await startVoiceSession(h, t);
    await progress(s.progress('start'));
    await withdrawn(s.withdrawn());
    const after = {
      ...{ session: 'withdrawn', invitation: 'withdrawn', stage: 'in_test', answers: 0 },
      consents: 'granted,withdrawn',
    };
    expect(await facts(s)).toEqual(after);
    await withdrawn(s.withdrawn());
    expect(await facts(s)).toEqual(after);
    const [row] = await q(
      'select (s.withdrawn_at = $2::text::timestamptz) as at, (w.requested_at = $2::text::timestamptz) as asked, ' +
        's.report_release_due_at as due from public.sessions as s ' +
        'join public.withdrawal_requests as w on w.invitation_id = s.invitation_id where s.id = $1',
      [s.session, WITHDRAWN_AT],
    );
    expect(row).toEqual({ at: true, asked: true, due: null });
    expect(await recordings(s)).toHaveLength(2);
    // A late progress of the same session is acknowledged, never retried into the dead-letter queue.
    expect(await progress(s.progress('section', { mirrorSeq: 9 }))).toBe('noop');
    expect(await swept(s)).toEqual([]);
  });

  it('lands alone when neither the start nor any message reached the database', async () => {
    const s = await startVoiceSession(h, t, { stopAt: 'otp_verified' });
    await withdrawn(s.withdrawn());
    expect(await facts(s)).toMatchObject({ session: 'withdrawn', invitation: 'withdrawn' });
  });

  it.each(['expired', 'revoked'] as const)(
    'is stored for an invitation that is %s meanwhile, whose status stays',
    async (status) => {
      const s = await startVoiceSession(h, t, { stopAt: 'otp_verified' });
      await closeInvitation(h, s.invitation, status);
      await withdrawn(s.withdrawn());
      expect(await facts(s)).toMatchObject({
        ...{ session: 'withdrawn', invitation: status, stage: 'in_test' },
        consents: 'granted,withdrawn',
      });
    },
  );

  it('is stored when the candidate had also withdrawn on the status page: the stage is corrected', async () => {
    const s = await startVoiceSession(h, t, { stopAt: 'otp_verified' });
    await withdrawAsCandidate(h, ORG, s.invitation, 'portal');
    expect(await facts(s)).toMatchObject({ invitation: 'withdrawn', stage: 'lobby' });
    await withdrawn(s.withdrawn());
    expect(await facts(s)).toMatchObject({ session: 'withdrawn', stage: 'in_test' });
  });
});

describe('withdrawn after the end (AT-M3b-36, W0-24)', () => {
  it('the final mirror records it in its own transaction, and no stage makes a result', async () => {
    const s = await startVoiceSession(h, t, {
      patch: { withdrawnAfterEndAt: atV3(1_850_000) },
    });
    await mirror(s);
    expect(await facts(s)).toEqual({
      ...{ session: 'submitted', invitation: 'submitted', stage: 'after_end', answers: 0 },
      consents: 'granted,withdrawn',
    });
    await quality(s);
    await integrity(s);
    expect(await results(s)).toBe(0);
    expect(await swept(s)).toEqual([]);
  });

  it.each(['expired', 'revoked', 'withdrawn'] as const)(
    'an ended session of an invitation that is %s, with a request: stored, status kept, no result',
    async (status) => {
      const s = await startVoiceSession(h, t, { stopAt: 'otp_verified' });
      if (status !== 'withdrawn') await closeInvitation(h, s.invitation, status);
      await withdrawAsCandidate(h, ORG, s.invitation, 'portal');
      expect(await facts(s)).toMatchObject({ session: null, invitation: status, stage: 'lobby' });
      await mirror(s);
      expect(await facts(s)).toEqual({
        ...{ session: 'submitted', invitation: status, stage: 'after_end', answers: 0 },
        consents: 'granted,withdrawn',
      });
      expect(await recordings(s)).toHaveLength(2);
      await mirror(s);
      await quality(s);
      await integrity(s);
      expect(await results(s)).toBe(0);
      expect(await swept(s)).toEqual([]);
    },
  );

  it.each(['expired', 'revoked', 'withdrawn'] as const)(
    'a suspended session of an invitation that is %s, with a request, is stored with its audio',
    async (status) => {
      const s = await startVoiceSession(h, t, { stopAt: 'otp_verified' });
      if (status !== 'withdrawn') await closeInvitation(h, s.invitation, status);
      await withdrawAsCandidate(h, ORG, s.invitation, 'portal');
      expect(await progress(s.progress('section'))).toBe('noop');
      expect(await progress(s.progress('suspend', { mirrorSeq: 2 }))).toBe('inserted');
      expect(await facts(s)).toMatchObject({
        ...{ session: 'suspended_awaiting_reschedule', invitation: status, stage: 'after_end' },
      });
      expect(await recordings(s)).toHaveLength(2);
      expect(await swept(s)).toEqual([]);
      const [row] = await q(
        'select (suspended_at = $2::text::timestamptz) as at, (started_at = $3::text::timestamptz) as from_start ' +
          'from public.sessions where id = $1',
        [s.session, SUSPENDED_AT, START],
      );
      expect(row).toEqual({ at: true, from_start: true });
    },
  );

  it.each(['expired', 'revoked'] as const)(
    'an ended session of a %s invitation without a request is refused, as before',
    async (status) => {
      const s = await startVoiceSession(h, t, { stopAt: 'otp_verified' });
      await closeInvitation(h, s.invitation, status);
      await expect(mirror(s)).rejects.toThrow(/^mirror_dead_invitation$/);
      expect(await facts(s)).toMatchObject({ session: null, stage: null });
    },
  );
});
