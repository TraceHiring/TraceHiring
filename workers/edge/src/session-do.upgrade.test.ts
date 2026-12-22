// Ruling W1-13 (specs/m3a-session-authority.md §1.8, §3.8; C1 review M-1): a session stored before M3a is upgraded by
// the object's first request or alarm, once and the same way whichever comes first. L is that moment, so the silence
// before it is neither credited nor an outage; the chain starts at h0 and names no event stored before it (nothing is
// invented); mirrorSeq starts at 0 with an empty outbox. A finished session whose final mirror was still pending is
// sent, as D1 would have sent it. The stored shapes below are written by hand from D1's and M2's session-core.ts
// (55af7b3, 861bbf4), so a change of today's types cannot change them. Synthetic data only.
import { SessionMirrorMessage, SessionViewV2 } from '@trace/shared/contracts/candidate';
import {
  chainGenesis,
  eventLeaf,
  verifyChain,
  verifyEventLines,
} from '@trace/shared/session-chain';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from './encoding.js';
import { LEAF_KEY, objectText } from './edge.test-helpers.js';
import { evidenceKeys, GRACE_MS } from './session-core.js';
import { receiptRefOf, type StoredEvent } from './session-evidence.js';
import {
  AUTH,
  attachView,
  choice,
  CONSENT,
  DURATION_SECONDS,
  fireDue,
  heartbeat,
  keepAlive,
  makePackage,
  MCQ,
  paste,
  POOL,
  RULESET,
  SECTION_SECONDS,
  startInput,
  suspendAlarm,
  TEST_VERSION,
  text,
  WRITTEN,
  type CoreHarness,
} from './session.test-helpers.js';
import { d1Events, M3A_FIELDS, seed, STREAM, type Mirror } from './session-upgrade.test-helpers.js';
import { INVITATION, ORG, SESSION } from './token.test-helpers.js';

const S = 1000;
const MIN = 60 * S;
const KEYS = evidenceKeys(ORG, SESSION);
const iso = (at: number) => new Date(at).toISOString();
const lines = (body: string) => body.split('\n').filter((l) => l !== '');

interface Upgraded {
  state: string;
  deadlineAt: number;
  activeStreamId: string | null;
  conn: Record<string, unknown> & { L: number; outages: unknown[] };
  chain: { head: string; length: number };
  mirrorSeq: number;
  progress: { pending: number[] };
  mirror: { state: string; attempts: number };
}
const meta = (h: CoreHarness): Upgraded => {
  const stored = h.kv.get<Upgraded>('meta');
  if (stored === undefined) throw new Error('no session');
  return stored;
};

const FRESH_CONN = {
  policyId: 'conn-v1',
  creditedSeconds: 0,
  creditedResumes: 0,
  reloginCount: 0,
  amnestyRelogins: 0,
  outageCount: 0,
  outageSecondsSum: 0,
  suspendedAt: null,
  tailWindowEnd: null,
  outages: [],
  tails: [],
};

describe('a running session stored before M3a (W1-13)', () => {
  it('goes on: the silence before the upgrade is no outage, the old stream and answers stay, the chain starts at h0', async () => {
    const { h, deadline } = await seed({ ago: 15 * MIN });
    // Nothing was heard for almost 15 minutes, all of it before M3a.
    const at = h.clock.ms;
    const out = await h.core.events(AUTH, {
      streamId: STREAM,
      events: [text(2, WRITTEN, 3, 0, '')],
    });
    expect(out).toMatchObject({
      ok: true,
      ackSeq: 2,
      deadlineAt: iso(deadline),
      connectivity: { creditedSeconds: 0, creditedResumes: 0 },
    });
    expect(meta(h)).toMatchObject({
      state: 'in_progress',
      deadlineAt: deadline,
      conn: { ...FRESH_CONN, L: at },
      chain: { head: chainGenesis(SESSION), length: 0 },
      mirrorSeq: 0,
      progress: { pending: [] },
    });
    // From now on it is watched like any session: silence would suspend it at S.
    expect(h.alarm.at).toBe(suspendAlarm(at));
    const view = attachView(await h.core.attach(AUTH));
    expect(view.answers).toEqual([{ position: WRITTEN, text: 'old' }]);
  });

  it('is written once: a later request keeps the chain, the counters and the mirror sequence', async () => {
    const { h } = await seed();
    const again = await h.core.start(startInput(h.sha256, { nonce: 'session-nonce-0002-abcdef' }));
    expect(again).toMatchObject({ ok: true, kind: 'live' });
    const first = meta(h);
    expect(first.conn).toMatchObject({ reloginCount: 1, creditedResumes: 1 });
    expect(first.chain.length).toBe(1);
    h.clock.ms += 5 * S;
    await h.core.alarm();
    await h.core.attach({ ...AUTH, nonce: 'session-nonce-0002-abcdef' });
    expect(meta(h).chain).toEqual(first.chain);
    expect(meta(h).conn).toEqual({ ...first.conn, L: h.clock.ms });
  });

  it('gives the same state whichever request or alarm comes first', async () => {
    const firsts: ((h: CoreHarness) => Promise<unknown>)[] = [
      (h) => h.core.alarm(),
      (h) => h.core.item(AUTH, WRITTEN),
      (h) => h.core.media(AUTH, 'a'.repeat(64)),
      (h) => h.core.events(AUTH, { streamId: STREAM, events: [heartbeat(2, 2_000)] }),
      (h) => h.core.submit(AUTH, { streamId: STREAM, finalSeq: 9 }),
      (h) => h.core.bufferKey(AUTH, 'K'.repeat(43)),
      // An older token is no contact, but the object is upgraded all the same.
      (h) => h.core.attach({ ...AUTH, nonce: 'an-older-nonce-abcdef' }),
    ];
    const seen: unknown[] = [];
    for (const first of firsts) {
      const { h } = await seed();
      await first(h);
      const stored = h.kv.get<Record<string, unknown>>('meta') ?? {};
      seen.push(Object.fromEntries(M3A_FIELDS.map((field) => [field, stored[field]])));
      expect(stored.state).toBe('in_progress');
      expect(h.alarm.at).toBe(suspendAlarm(h.clock.ms));
    }
    for (const fields of seen) expect(fields).toEqual(seen[0]);
  });

  it('the upgrade gives the session its leaf key, once, and the leaves after it use that key (FX-5)', async () => {
    const { h } = await seed();
    expect(h.kv.get('leafkey')).toBeUndefined();
    await h.core.attach({ ...AUTH, nonce: 'an-older-nonce-abcdef' });
    expect(h.kv.get('leafkey')).toBe(LEAF_KEY);
    // Never made again: the next requests keep the one in storage.
    const kept = 'ab'.repeat(32);
    h.kv.put('leafkey', kept);
    await h.core.item(AUTH, WRITTEN);
    expect(
      await h.core.events(AUTH, {
        streamId: STREAM,
        events: [text(3, WRITTEN, 3, 0, ' new', 2_100)],
      }),
    ).toMatchObject({ ok: true });
    expect(h.kv.get('leafkey')).toBe(kept);
    const stored = h.kv.get<StoredEvent>('ev:0000000005');
    const [batch] = [...h.kv.list<string>({ prefix: 'chain:' })].map(
      ([, line]) => JSON.parse(line) as { leaves?: string[] },
    );
    if (stored === undefined) throw new Error('no event');
    expect(batch?.leaves).toEqual([eventLeaf(stored, kept)]);
  });

  it('peek and canStart read a pre-M3a session and write nothing', async () => {
    const { h } = await seed();
    const before = JSON.stringify([...h.kv.map.entries()]);
    expect(await h.core.peek()).toEqual({ live: true });
    expect(await h.core.canStart({ sw: null, grantStartedAt: null })).toBe(true);
    expect(JSON.stringify([...h.kv.map.entries()])).toBe(before);
  });

  it('D1 alarm at the deadline grace: auto-submitted, one final mirror, a chain of the finalise alone', async () => {
    const { h, startedAt, deadline } = await seed();
    h.clock.ms = deadline + GRACE_MS;
    await fireDueOnce(h);
    expect(meta(h).state).toBe('auto_submitted');
    expect(h.queue.sent).toHaveLength(1);
    const message = SessionMirrorMessage.parse(h.queue.sent[0]);
    expect(message).toMatchObject({
      mirrorSeq: 1,
      state: 'auto_submitted',
      replay: 'ok',
      lastEventSeq: 4,
      authority: { chainLength: 1, outageCount: 0, creditedSeconds: 0 },
    });
    const chain = lines(objectText(h.evidence, KEYS.chain));
    expect(
      verifyChain(SESSION, chain, { head: message.authority?.chainHead ?? '', length: 1 }).ok,
    ).toBe(true);
    // The events stored before M3a are all in the file, as D1 wrote them; no link claims them.
    expect(objectText(h.evidence, KEYS.events)).toBe(d1Events(startedAt));
    expect(chain.map((l) => (JSON.parse(l) as { kind: string }).kind)).toEqual(['finalise']);
    expect(h.alarm.at).toBeNull();
  });

  it('the chain attests only what came after: its first batch starts past the old events', async () => {
    const { h } = await seed();
    await h.core.events(AUTH, {
      streamId: STREAM,
      events: [
        heartbeat(3, 3_000),
        text(4, WRITTEN, 3, 0, ' new', 3_100),
        paste(5, WRITTEN, 4, 3_200),
      ],
    });
    h.clock.ms += S;
    expect((await h.core.submit(AUTH, { streamId: STREAM, finalSeq: 5 })).ok).toBe(true);
    const final = JSON.parse(objectText(h.evidence, KEYS.final)) as { answers: unknown[] };
    expect(final.answers).toEqual([
      expect.objectContaining({ position: WRITTEN, text: 'old new', finalSeq: 6 }),
    ]);
    const chain = lines(objectText(h.evidence, KEYS.chain));
    expect(chain.map((l) => JSON.parse(l) as object)).toEqual([
      expect.objectContaining({ n: 1, kind: 'batch', fromGseq: 5, toGseq: 7 }),
      expect.objectContaining({ n: 2, kind: 'finalise' }),
    ]);
    expect(verifyChain(SESSION, chain).ok).toBe(true);
    const events = lines(objectText(h.evidence, KEYS.events));
    const gseq = (l: string) => (JSON.parse(l) as { gseq: number }).gseq;
    expect(events.map(gseq)).toEqual([2, 3, 4, 5, 7]);
    expect(
      verifyEventLines(
        chain,
        events.filter((l) => gseq(l) >= 5),
      ),
    ).toBe(true);
    // Known limit: the whole file cannot pass, the old lines have no leaf and none is invented for them.
    expect(verifyEventLines(chain, events)).toBe(false);
  });

  it('an outage after the upgrade follows the M3a rules: old streams retire and anchor at their first carried stamp', async () => {
    const { h, deadline } = await seed();
    expect((await h.core.item(AUTH, WRITTEN)).ok).toBe(true);
    h.clock.ms += 4 * MIN;
    const view = attachView(await h.core.attach(AUTH));
    expect(view.deadlineAt).toBe(iso(deadline + 4 * MIN));
    expect(h.kv.get<object>(`stream:${STREAM}`)).not.toHaveProperty('tMaxAcked');
    const carried = await h.core.events(AUTH, {
      streamId: view.streamId,
      origin: { streamId: STREAM },
      events: [
        text(3, WRITTEN, 3, 0, 'er', 5_000),
        text(4, WRITTEN, 5, 0, 'X', 5_000 + 135 * S + 1),
      ],
    });
    expect(carried).toMatchObject({ ok: true, ackSeq: 4, refusedSeqs: [4] });
    expect(h.kv.get<{ text: string }>(`ans:${WRITTEN}`)?.text).toBe('older');
    expect(meta(h).conn).toMatchObject({ creditedSeconds: 240, pausedEditRefusals: 1 });
  });

  it('silence after the upgrade suspends it at S, with verifiable evidence', async () => {
    const { h } = await seed();
    const at = h.clock.ms;
    await h.core.alarm();
    h.clock.ms = suspendAlarm(at);
    await fireDue(h);
    expect(meta(h).state).toBe('suspended_awaiting_reschedule');
    expect(h.progress.map((p) => [p.kind, p.mirrorSeq])).toEqual([['suspend', 1]]);
    const { authority } = h.progress[0] ?? {};
    expect(
      verifyChain(SESSION, lines(objectText(h.evidence, KEYS.chain)), {
        head: authority?.chainHead ?? '',
        length: authority?.chainLength ?? 0,
      }).ok,
    ).toBe(true);
  });

  it('package v2: the section clocks go on from the same start, closed sections are mirrored once, submit works', async () => {
    const { h, startedAt } = await seed({ v2: true, ago: (SECTION_SECONDS + 60) * S });
    const out = await h.core.attach(AUTH);
    if (!out.ok || out.kind !== 'live') throw new Error('attach refused');
    const view = SessionViewV2.parse(out.view);
    expect(view.sections.map((s) => [s.state, s.deadlineAt])).toEqual([
      ['closed', iso(startedAt + SECTION_SECONDS * S)],
      ['open', iso(startedAt + 2 * SECTION_SECONDS * S)],
      ['not_entered', undefined],
    ]);
    await fireDue(h);
    expect(h.progress.map((p) => [p.kind, p.mirrorSeq])).toEqual([['section', 1]]);
    expect(h.kv.get<{ closedSections: string[] }>('meta')?.closedSections).toEqual([POOL]);
    h.clock.ms += S;
    expect((await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 0 })).ok).toBe(true);
    const message = SessionMirrorMessage.parse(h.queue.sent[0]);
    expect(message).toMatchObject({ v: 2, mirrorSeq: 2, replay: 'ok', streamCount: 3 });
  });

  it('stays in contact as any session: heartbeats on the old stream keep it running to the deadline', async () => {
    const { h, deadline } = await seed();
    const next = await keepAlive(h, STREAM, 3, deadline);
    expect(next).toBeGreaterThan(3);
    expect(meta(h)).toMatchObject({ state: 'in_progress', deadlineAt: deadline });
    expect(meta(h).conn).toMatchObject(FRESH_CONN);
  });
});

/** One due alarm, as the runtime delivers it (the pre-M3a object set it; this harness's slot is empty). */
const fireDueOnce = async (h: CoreHarness): Promise<void> => {
  h.alarm.at = h.clock.ms;
  await fireDue(h);
};

describe('a finished session stored before M3a (W1-13)', () => {
  const dead = (at: number): Mirror => ({
    state: 'pending',
    attempts: 1,
    nextAt: at,
    leaseUntil: at + 30 * S,
  });
  const legacy = async (startedAt: number, submittedAt: number, final: string) => ({
    v: 1,
    jobKind: 'session_mirror',
    mirrorSeq: 1,
    jobKey: `${SESSION}:session_mirror:${RULESET}`,
    sessionId: SESSION,
    orgId: ORG,
    invitationId: INVITATION,
    testVersionId: TEST_VERSION,
    rulesetVersionId: RULESET,
    consentId: CONSENT,
    state: 'submitted',
    receiptRef: await receiptRefOf(SESSION),
    startedAt: iso(startedAt),
    deadlineAt: iso(startedAt + DURATION_SECONDS * S),
    submittedAt: iso(submittedAt),
    lastEventSeq: 4,
    streamCount: 2,
    resumeCount: 1,
    served: [
      {
        position: WRITTEN,
        itemVersionId: makePackage().items[1]?.itemVersionId,
        servedAt: iso(startedAt + S),
      },
    ],
    evidence: {
      finalKey: KEYS.final,
      finalSha256: await sha256Hex(final),
      eventsKey: KEYS.events,
      eventsSha256: await sha256Hex(d1Events(startedAt)),
    },
    replay: 'ok',
    signalCatalogVersion: 'd1-signals-v1',
    coverage: { activeMs: 60_000, coveredMs: 20_000 },
    gaps: [{ from: iso(startedAt + 20_000), to: iso(startedAt + 60_000), label: 'connectivity' }],
    photo: null,
    photoSkippedReason: 'declined',
  });
  const finalBody = async () =>
    JSON.stringify({
      v: 1,
      sessionId: SESSION,
      answers: [
        {
          position: WRITTEN,
          kind: 'text',
          text: 'old',
          sha256: await sha256Hex('old'),
          finalSeq: 1,
        },
      ],
    });

  it('pending, its message already built: exactly that message is sent, with the evidence it names', async () => {
    const { h, startedAt, submittedAt } = await seed({ finished: dead(0) });
    const message = await legacy(startedAt, submittedAt ?? 0, await finalBody());
    h.kv.put('mirror', message);
    await fireDueOnce(h);
    expect(h.queue.sent).toEqual([message]);
    expect(SessionMirrorMessage.parse(h.queue.sent[0]).mirrorSeq).toBe(1);
    expect(objectText(h.evidence, KEYS.final)).toBe(await finalBody());
    expect(objectText(h.evidence, KEYS.events)).toBe(d1Events(startedAt));
    expect(JSON.parse(objectText(h.evidence, KEYS.mirror))).toEqual(message);
    // It names no chain, so none is written.
    expect(h.evidence.objects.has(KEYS.chain)).toBe(false);
    expect(meta(h).mirror).toMatchObject({ state: 'acked', attempts: 2 });
    expect(h.alarm.at).toBeNull();
  });

  it('pending, its message never built: built as D1 would have (a valid mirrorSeq, no authority, no chain) and sent once', async () => {
    const { h, startedAt, submittedAt } = await seed({ finished: dead(0) });
    await fireDueOnce(h);
    expect(h.queue.sent).toEqual([await legacy(startedAt, submittedAt ?? 0, await finalBody())]);
    expect(h.evidence.objects.has(KEYS.chain)).toBe(false);
    expect(meta(h)).toMatchObject({ mirrorSeq: 1, mirror: { state: 'acked' } });
    await h.core.alarm();
    expect(h.queue.sent).toHaveLength(1);
    expect(h.progress).toEqual([]);
  });

  it('pending, package v2: sent as a v2 message with its draws', async () => {
    const { h } = await seed({ v2: true, finished: dead(0) });
    await fireDueOnce(h);
    const message = SessionMirrorMessage.parse(h.queue.sent[0]);
    if (message.v !== 2) throw new Error('not a v2 message');
    expect(message.mirrorSeq).toBe(1);
    expect(message.draws.map((d) => d.sectionId)).toContain(POOL);
    expect(message.authority).toBeUndefined();
  });

  it('delivered: the receipt is read as before, nothing is sent again and no alarm is set', async () => {
    for (const v2 of [false, true]) {
      const acked: Mirror = { state: 'acked', attempts: 1, nextAt: null, leaseUntil: null };
      const { h, submittedAt } = await seed({ v2, finished: acked });
      const out = await h.core.attach(AUTH);
      expect(out).toMatchObject({
        ok: true,
        kind: 'live',
        view: { state: 'submitted', answers: [], receipt: { submittedAt: iso(submittedAt ?? 0) } },
      });
      expect(await h.core.start(startInput(h.sha256))).toMatchObject({ kind: 'submitted' });
      expect(await h.core.item(AUTH, MCQ)).toEqual({ ok: false, error: 'closed' });
      expect(
        await h.core.events(AUTH, { streamId: STREAM, events: [choice(3, MCQ, 'a')] }),
      ).toEqual({ ok: false, error: 'closed' });
      await h.core.alarm();
      expect(h.queue.sent).toEqual([]);
      expect(h.progress).toEqual([]);
      expect(h.evidence.objects.size).toBe(0);
      expect(h.alarm.at).toBeNull();
    }
  });
});
