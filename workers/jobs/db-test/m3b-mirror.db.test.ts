// The M3b mirror against the real schema, grants, RLS and guards (specs/m3b-candidate-experience.md §3.4, §3.6; AT-M3b-17,
// 23, 36, 41): a voice session with a retake, extra time, a suspended session with its tail, diary and nudges, and a
// withdrawal in each state its invitation may have when the message arrives. Each stage runs as the consumer runs it.
// Run from workers/jobs: `npx vitest run -c vitest.db.config.ts db-test/m3b-mirror.db.test.ts`.
import { createLogger, type Logger } from '@trace/shared/log';
import { MockLlmGrader, type LlmGrader } from '@trace/vendors';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runIntegrity } from '../src/integrity/handler.js';
import { heartbeat } from '../src/integrity/world.test-helpers.js';
import { sha256Hex } from '../src/mirror/evidence.js';
import { runMirror } from '../src/mirror/handler.js';
import { stagesOf } from '../src/mirror/pipeline.js';
import { runProgress } from '../src/mirror/progress.js';
import { runWithdrawn } from '../src/mirror/withdrawn.js';
import {
  START,
  SUSPENDED_AT,
  V3,
  WITHDRAWN_AT,
  atV3,
  photoV3,
  voiceOf,
} from '../src/mirror/world-v3.test-helpers.js';
import { runQuality } from '../src/quality/handler.js';
import { closeInvitation, withdrawAsCandidate } from './candidate.js';
import { seedOrg, seedSession, type OrgFixture, type SessionFixture } from './fixtures.js';
import {
  SCHEMA_STATE_SQL,
  cleanupOrg,
  cleanupStaleOrgs,
  newId,
  openHarness,
  type Harness,
} from './harness.js';
import { pendingOf } from './sweep.js';
import {
  seedVoiceTest,
  startVoiceSession,
  type VoiceSession,
  type VoiceTest,
} from './voice-fixtures.js';

let h: Harness;
let t: VoiceTest;
const ORG = newId();
/** An org with the D1 test: a written section, so there is something to grade. */
const WRITTEN = newId();
let written: OrgFixture;
/** The owner of ORG, who may decide about extra time. */
const MEMBER = newId();
let schemaBefore: string;

type Rows = Record<string, unknown>[];
const q = async (text: string, params: readonly (string | number)[]): Promise<Rows> =>
  (await h.admin.unsafe(text, params as string[])) as unknown as Rows;

const mirror = (s: VoiceSession, m = s.message) =>
  h.stage('trace_worker', ORG, (tx) => runMirror(m, { tx, evidence: s.evidence }));
const progress = (m: ReturnType<VoiceSession['progress']>, log?: Logger) =>
  h.stage('trace_worker', ORG, (tx) => runProgress(m, { tx, log }));
const withdrawn = (m: ReturnType<VoiceSession['withdrawn']>, log?: Logger) =>
  h.stage('trace_worker', ORG, (tx) => runWithdrawn(m, { tx, log }));
const captured = () => {
  const lines: string[] = [];
  return {
    log: createLogger({ service: 'jobs', version: 'dev', sink: (l) => lines.push(l) }),
    events: () => lines.map((l) => (JSON.parse(l) as { event: string }).event),
  };
};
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
const facts = async (s: Pick<VoiceSession, 'invitation'>) => {
  const [row] = await q(
    'select (select x.state from public.sessions as x where x.invitation_id = i.id) as session, ' +
      'i.status::text as invitation, w.stage, ' +
      "(select string_agg(c.event, ',' order by c.occurred_at, c.event) from public.consents as c " +
      'where c.invitation_id = i.id) as consents, ' +
      '(select count(*)::int from public.responses as r where r.session_id = i.session_id) as answers, ' +
      '(select count(*)::int from public.reports as r where r.session_id = i.session_id) as reports ' +
      'from public.invitations as i left join public.withdrawal_requests as w on w.invitation_id = i.id where i.id = $1',
    [s.invitation],
  );
  return row;
};
const results = async (s: Pick<VoiceSession, 'session'>): Promise<number> => {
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
const swept = async (s: Pick<VoiceSession, 'session'>) =>
  (await pendingOf(h, 500)).filter((r) => r.sessionId === s.session).map((r) => r.stage);

beforeAll(async () => {
  h = await openHarness();
  await cleanupStaleOrgs(h.admin);
  schemaBefore = String((await q(SCHEMA_STATE_SQL, []))[0]?.['fp']);
  t = await seedVoiceTest(h, ORG);
  written = await seedOrg(h, WRITTEN, [40]);
  await q(
    "insert into auth.users (id, aud, role, email) values ($1, 'authenticated', 'authenticated', $2)",
    [MEMBER, `jobs-dbtest-${MEMBER}@example.test`],
  );
  await q(
    'insert into public.memberships (org_id, user_id, roles, workspace_id, display_name, status) ' +
      "values ($1, $2, '{org_owner}', null, 'Jobs Dbtest Owner', 'active')",
    [ORG, MEMBER],
  );
});
afterAll(async () => {
  await cleanupOrg(h.admin, ORG);
  await cleanupOrg(h.admin, WRITTEN);
  await q('delete from auth.users where id = $1', [MEMBER]);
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

  // M4 bridge (BR-SPEC-3): the inputs of M5's scoring through the real statements, grants and columns.
  it('assessable, active_ms and probe_answered are stored as sent, the retake included, and read by the scorer', async () => {
    const s = await startVoiceSession(h, t, { patch: { probeAnswered: true } });
    const rows = s.message.served;
    const spoken = rows.filter((r) => r.sectionId === t.ids.sV);
    const [first, second] = spoken.filter((r) => (r.attempt ?? 1) === 1);
    const retake = spoken.find((r) => r.attempt === 2);
    if (!first || !second || !retake) throw new Error('two spoken questions and a retake');
    first.assessable = false;
    retake.assessable = true; // the second question says nothing
    rows.filter((r) => r.sectionId !== t.ids.sV).forEach((r, n) => (r.activeMs = 1_000 * (n + 1)));
    // The row of a progress message is there already, so the final one updates it.
    expect(await progress(s.progress('start'))).toBe('inserted');
    await mirror(s);
    const read = await h.stage('trace_quality_worker', ORG, async (tx) => ({
      items: await tx.query<{ item: string; assessable: boolean | null }>(
        'select item_version_id::text as item, assessable from public.session_items where session_id = $1::uuid',
        [s.session],
      ),
      times: await tx.query<{ item: string; ms: number | null }>(
        'select i.item_version_id::text as item, r.active_ms as ms from public.responses as r ' +
          'join public.session_items as i on i.id = r.session_item_id where r.session_id = $1::uuid',
        [s.session],
      ),
      probe: await tx.query('select probe_answered from public.sessions where id = $1::uuid', [
        s.session,
      ]),
    }));
    const said = new Map(read.items.map((r) => [r.item, r.assessable]));
    expect([first, second, retake].map((r) => said.get(r.itemVersionId))).toEqual([
      ...[false, null, true],
    ]);
    expect(read.times.length).toBeGreaterThan(0);
    for (const { item, ms } of read.times) {
      expect(ms).toBe(rows.find((r) => r.itemVersionId === item)?.activeMs);
      expect(ms).toBeGreaterThan(0);
    }
    expect(read.probe).toEqual([{ probe_answered: true }]);
  });

  // BR-SEC-4: what the progress hook hears, through the real statement: stored, sent again, and after a withdrawal.
  it('the hook after a suspension names the stored picture, and none once the candidate withdrew', async () => {
    const s = await startVoiceSession(h, t);
    const heard: unknown[] = [];
    const nothing = () => Promise.reject(new Error('no result starts'));
    const stages = stagesOf({
      db: { run: (_stage, orgId, fn) => h.stage('trace_worker', orgId, fn) },
      ...{ evidence: s.evidence, log: captured().log, quality: nothing, integrity: nothing },
      afterProgress: (_ids, stored) => Promise.resolve(void heard.push(stored)),
    });
    const key = `media/${ORG}/${s.session}/start_photo.jpg`;
    const message = s.progress('suspend', { photo: photoV3({ key }) });
    await stages.progress(message);
    await stages.progress(message);
    await withdrawAsCandidate(h, ORG, s.invitation, 'portal');
    await stages.progress(message);
    expect(heard).toEqual([
      { outcome: 'inserted', pictures: [key] },
      { outcome: 'noop', pictures: [key] },
      { outcome: 'noop', pictures: [] },
    ]);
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

describe('the columns, photo and recordings of later messages', () => {
  it('a section message fills what the start did not bring, and one without them clears nothing (D3-DB-3)', async () => {
    const s = await startVoiceSession(h, t);
    const bare = (kind: 'start' | 'section', mirrorSeq: number) => {
      const { accommodationApplied, device, ...m } = s.progress(kind, { mirrorSeq });
      void [accommodationApplied, device];
      return m;
    };
    const columns = async () =>
      (
        await q(
          'select accommodation_applied as applied, device_policy as policy, device_tier::int as tier, ' +
            'input_method as input, monitoring_level as level from public.sessions where id = $1',
          [s.session],
        )
      )[0];
    await progress(bare('start', 1));
    expect(await columns()).toEqual({
      ...{ applied: false, policy: null, tier: null, input: null, level: null },
    });
    await progress(s.progress('section', { mirrorSeq: 2, accommodationApplied: true }));
    const full = { applied: true, policy: 'dev-v1', tier: 2, input: 'keyboard', level: 'standard' };
    expect(await columns()).toEqual(full);
    expect(await progress(bare('section', 3))).toBe('updated');
    expect(await columns()).toEqual(full);
  });

  it('the start photo of a suspended session has its row, once (W1-9, D3-DB-1)', async () => {
    const s = await startVoiceSession(h, t);
    const photos = async () =>
      (
        await q(
          "select r2_key, bytes::int as bytes from public.media_objects where session_id = $1 and kind = 'start_photo'",
          [s.session],
        )
      ).map((r) => [r['r2_key'], r['bytes']]);
    const c = captured();
    const bad = s.progress('suspend', { mirrorSeq: 2, photo: photoV3({ sha256: 'none' }) });
    expect(await progress(bad, c.log)).toBe('inserted');
    expect(await photos()).toEqual([]);
    expect(c.events()).toEqual(['mirror.photo_not_stored']);
    for (const mirrorSeq of [3, 4]) {
      await progress(s.progress('tail', { mirrorSeq, photo: photoV3() }), c.log);
      expect(await photos()).toEqual([[s.real(photoV3().key), 2048]]);
    }
    expect(c.events()).toHaveLength(1);
  });

  it('a recording described differently keeps its first row, and the difference is logged (D3-DB-4)', async () => {
    const s = await startVoiceSession(h, t);
    const c = captured();
    await progress(s.progress('suspend', { mirrorSeq: 2 }), c.log);
    expect(c.events()).toEqual([]);
    const before = await recordings(s);
    const voice = voiceOf().map((v) => (v.position === 4 ? { ...v, bytes: v.bytes + 1 } : v));
    await progress(s.progress('tail', { mirrorSeq: 3, voice }), c.log);
    expect(await recordings(s)).toEqual(before);
    expect(c.events()).toEqual(['mirror.recording_differs']);
  });
});

describe('extra time (AT-M3b-41)', () => {
  it('100 percent, approved by a member, on a 60-minute test (D3-SPEC-6)', async () => {
    const double = { extraTimeSeconds: 3600, deadlineAt: atV3(7_200_000) };
    const s = await startVoiceSession(h, t, {
      ...{ extraTimePct: 100, approver: MEMBER, patch: double },
    });
    expect(await progress(s.progress('start', double))).toBe('inserted');
    await mirror(s);
    const [row] = await q(
      'select state, extra_time_seconds as extra, (server_deadline_at = $2::text::timestamptz) as deadline ' +
        'from public.sessions where id = $1',
      [s.session, atV3(7_200_000)],
    );
    expect(row).toEqual({ state: 'submitted', extra: 3600, deadline: true });
  });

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
  it('stores its outages, notes and columns; a photo no row can hold costs only itself (D3-DB-2, D3-DB-3)', async () => {
    const s = await startVoiceSession(h, t);
    const c = captured();
    const { authority } = s.progress('start');
    const message = s.withdrawn({
      accommodationApplied: true,
      authority: {
        ...{ ...authority, chainLength: 4, outageCount: 1, outageSecondsSum: 240 },
        outages: [
          {
            ...{ from: atV3(60_000), to: atV3(300_000), seconds: 240, credited: true },
            ...{ endedBy: 'contact', servedBefore: [1] },
          },
        ],
      },
      diary: [{ seq: 3, kind: 'stepped_away', occurredAt: atV3(200_000) }],
      nudges: [
        { nudgeNo: 1, key: 'fullscreen_exit', shownAt: atV3(100_000), endedAt: atV3(110_000) },
      ],
      ...{ photo: photoV3({ bytes: 1_500_001 }), photoSkippedReason: null },
    });
    await withdrawn(message, c.log);
    expect(c.events()).toEqual(['mirror.photo_not_stored']);
    const [row] = await q(
      'select s.state, s.accommodation_applied as applied, s.device_tier::int as tier, s.input_method as input, ' +
        '(select count(*)::int from public.session_disconnects as x where x.session_id = s.id) as outages, ' +
        '(select count(*)::int from public.diary_entries as x where x.session_id = s.id) as diary, ' +
        '(select count(*)::int from public.nudges as x where x.session_id = s.id) as nudges, ' +
        "(select count(*)::int from public.media_objects as x where x.session_id = s.id and x.kind = 'start_photo') as photos " +
        'from public.sessions as s where s.id = $1',
      [s.session],
    );
    expect(row).toEqual({
      ...{ state: 'withdrawn', applied: true, tier: 2, input: 'keyboard' },
      ...{ outages: 1, diary: 1, nudges: 1, photos: 0 },
    });
  });

  it('moves the running session and closes the invitation; a second delivery changes nothing', async () => {
    const s = await startVoiceSession(h, t);
    await progress(s.progress('start'));
    await withdrawn(s.withdrawn());
    const after = {
      ...{
        session: 'withdrawn',
        invitation: 'withdrawn',
        stage: 'in_test',
        answers: 0,
        reports: 0,
      },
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
      reports: 1, // W1-12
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
        reports: 1,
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
    'an invitation that is %s and knows of no withdrawal: the final brings session and request together (W1-11)',
    async (status) => {
      const s = await startVoiceSession(h, t, {
        ...{ stopAt: 'otp_verified', patch: { withdrawnAfterEndAt: atV3(1_850_000) } },
      });
      await closeInvitation(h, s.invitation, status);
      for (let i = 0; i < 2; i += 1) {
        await mirror(s);
        expect(await facts(s)).toEqual({
          ...{ session: 'submitted', invitation: status, stage: 'after_end', answers: 0 },
          ...{ reports: 1, consents: 'granted,withdrawn' },
        });
      }
      expect(await quality(s)).toBe('quality_withdrawn');
      await integrity(s);
      expect(await results(s)).toBe(0);
      expect(await swept(s)).toEqual([]);
    },
  );

  it('a second final never withdraws another candidate of the org (rule 5, D3-SEC-1)', async () => {
    const [a, b] = [await startVoiceSession(h, t), await startVoiceSession(h, t)];
    await mirror(a);
    const again = { ...a.message, withdrawnAfterEndAt: atV3(1_850_000) };
    await expect(mirror(a, { ...again, invitationId: b.invitation })).rejects.toThrow(
      /^mirror_session_mismatch$/,
    );
    for (const s of [a, b])
      expect(await facts(s)).toMatchObject({ stage: null, consents: 'granted' });
    await mirror(a, again);
    expect(await facts(a)).toMatchObject({ stage: 'after_end', consents: 'granted,withdrawn' });
    expect(await facts(b)).toMatchObject({ stage: null, consents: 'granted' });
  });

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

describe('a test with written answers (D3-SPEC-1, D3-SEC-3)', () => {
  /** A finished session with two written answers. */
  const finished = async (): Promise<SessionFixture> => {
    const s = await seedSession(h, written, {
      ...{ cutoff: 40, lines: [heartbeat(1, 10_000), heartbeat(2, 20_000)] },
    });
    const { evidence, message } = s;
    const object = await evidence.get(message.evidence.finalKey);
    const file = JSON.parse((await object?.text()) ?? '') as { answers: object[] };
    const text = 'An index answers it.';
    file.answers.push({
      ...{ position: 4, kind: 'text', text, sha256: await sha256Hex(text), finalSeq: 7 },
    });
    evidence.put(message.evidence.finalKey, JSON.stringify(file));
    message.evidence.finalSha256 = await sha256Hex(JSON.stringify(file));
    message.lastEventSeq = 7;
    message.served = [
      ...message.served,
      {
        ...{ position: 4, itemVersionId: written.versions.get(40)!.items.w4 },
        servedAt: atV3(4_000),
      },
    ] as typeof message.served;
    return s;
  };
  const mirrorOf = (s: SessionFixture, m = s.message) =>
    h.stage('trace_worker', WRITTEN, (tx) => runMirror(m, { tx, evidence: s.evidence }));
  /** The quality stage with a grader that counts its calls and may do something after the n-th. */
  const grade = async (s: SessionFixture, after?: () => Promise<void>, nth = 1) => {
    let graded = 0;
    const mock = new MockLlmGrader();
    const grader: LlmGrader = {
      grade: async (r) => {
        graded += 1;
        const out = await mock.grade(r);
        if (graded === nth) await after?.();
        return out;
      },
    };
    const outcome = await h.stage('trace_quality_worker', WRITTEN, (tx) =>
      runQuality(s.message, { tx, grader }),
    );
    return { outcome, graded };
  };
  const band = (s: SessionFixture) =>
    h.stage('trace_integrity_worker', WRITTEN, (tx) =>
      runIntegrity(s.message, { tx, evidence: s.evidence }),
    );

  it('both answers are graded when nobody withdrew', async () => {
    const s = await finished();
    await mirrorOf(s);
    expect(await grade(s)).toEqual({ outcome: 'scored', graded: 2 });
  });

  it('none is graded, scored or banded when the final brings a withdrawal', async () => {
    const s = await finished();
    await mirrorOf(s, { ...s.message, withdrawnAfterEndAt: atV3(1_850_000) });
    expect(await grade(s)).toEqual({ outcome: 'quality_withdrawn', graded: 0 });
    await band(s);
    expect(await results(s)).toBe(0);
    expect(await swept(s)).toEqual([]);
  });

  it('a withdrawal that commits while the first answer is graded: the second never reaches the grader', async () => {
    const s = await finished();
    await mirrorOf(s);
    const withdraw = () => withdrawAsCandidate(h, WRITTEN, s.invitation, 'portal');
    expect(await grade(s, withdraw)).toEqual({ outcome: 'quality_withdrawn', graded: 1 });
    await band(s);
    expect(await results(s)).toBe(0);
    expect(await swept(s)).toEqual([]);
  });

  it('a withdrawal that commits while the last answer is graded ends as withdrawn, not as an error', async () => {
    const s = await finished();
    await mirrorOf(s);
    const withdraw = () => withdrawAsCandidate(h, WRITTEN, s.invitation, 'portal');
    expect(await grade(s, withdraw, 2)).toEqual({ outcome: 'quality_withdrawn', graded: 2 });
    expect(await results(s)).toBe(0);
  });

  it('diary entries and nudges stay once when the key of the first delivery was lost (D3-SPEC-2)', async () => {
    const s = await finished();
    const message = {
      ...s.message,
      diary: [{ seq: 3, kind: 'stepped_away' as const, occurredAt: atV3(200_000) }],
      nudges: [
        {
          ...{ nudgeNo: 1, key: 'fullscreen_exit' as const },
          ...{ shownAt: atV3(100_000), endedAt: null },
        },
      ],
    };
    await mirrorOf(s, message);
    await q('delete from public.idempotency_keys where org_id = $1 and key = $2', [
      WRITTEN,
      message.jobKey,
    ]);
    await mirrorOf(s, message);
    const [row] = await q(
      'select (select count(*)::int from public.diary_entries where session_id = $1) as diary, ' +
        '(select count(*)::int from public.nudges where session_id = $1) as nudges, ' +
        '(select count(*)::int from public.responses where session_id = $1) as answers, ' +
        '(select count(*)::int from public.idempotency_keys where key = $2) as keys',
      [s.session, message.jobKey],
    );
    expect(row).toEqual({ diary: 1, nudges: 1, answers: 4, keys: 1 });
  });
});
