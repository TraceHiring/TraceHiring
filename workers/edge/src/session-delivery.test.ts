// What becomes of a session's messages and answers when something happens in the middle of a delivery, or when the object's own
// storage is not what it should be (specs/m3a-session-authority.md A-14, W1-19; d1-demo-slice.md §4.4, SEC-C1b-3): no message
// is held back by another, none is given up unseen, and a replay that fails never costs the candidate an answer. Found by the
// coverage list (M3A-REV-10). Synthetic data only.
import type { SessionMirrorMessage } from '@trace/shared/contracts/candidate';
import { createLogger } from '@trace/shared/log';
import { describe, expect, it } from 'vitest';
import { mapTransaction, objectText, voiceBucket } from './edge.test-helpers.js';
import {
  evidenceKeys,
  MIRROR_GIVE_UP_MS,
  SessionCore,
  type SessionCoreDeps,
} from './session-core.js';
import type { StoredEvent } from './session-evidence.js';
import {
  AUTH,
  coreHarness,
  finish,
  FORWARD,
  INLINE,
  makePackageV2,
  POOL,
  SECTION_SECONDS,
  serveCore,
  startCore,
  startCoreV2,
  startInput,
  text,
  WRITTEN,
  type CoreHarness,
} from './session.test-helpers.js';
import { ORG, SESSION } from './token.test-helpers.js';

const S = 1000;
const KEYS = evidenceKeys(ORG, SESSION);

/** The same object after a restart, with another queue behind it. */
const restarted = (h: CoreHarness, over: Partial<SessionCoreDeps>): SessionCore =>
  new SessionCore({
    kv: h.kv,
    transaction: mapTransaction(h.kv),
    alarm: {
      set: (at) => {
        h.alarm.at = at;
      },
      clear: () => {
        h.alarm.at = null;
      },
    },
    packages: { get: () => Promise.resolve(null) },
    evidence: {
      put: async (key, body) => {
        await h.evidence.bucket.put(key, body);
      },
    },
    voice: voiceBucket(h.evidence),
    mirror: { send: (message) => h.queue.queue.send(message) },
    log: createLogger({ service: 'edge', version: 'dev', sink: (line) => h.lines.push(line) }),
    now: () => h.clock.ms,
    ...over,
  });

const outbox = (h: CoreHarness) =>
  h.kv.get<{ progress: { pending: number[]; attempts: number; nextAt: number | null } }>('meta')
    ?.progress;
const mirrorOf = (h: CoreHarness) => h.kv.get<{ mirror: { state: string } }>('meta')?.mirror;
const answersOf = (h: CoreHarness): unknown[] =>
  (JSON.parse(objectText(h.evidence, KEYS.final)) as { answers: unknown[] }).answers;

describe('a delivery during which something happens', () => {
  it('a last attempt that fails after the 24 hours are over is the end of it, logged once', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    const submittedAt = h.clock.ms;
    h.queue.state.fail = 1;
    await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 0 });
    expect(mirrorOf(h)).toMatchObject({ state: 'pending' });

    // Begun a second before the limit; the queue takes two to refuse it.
    const core = restarted(h, {
      mirror: {
        send: () => {
          h.clock.ms += 2 * S;
          return Promise.reject(new Error('queue unavailable'));
        },
      },
    });
    h.clock.ms = submittedAt + MIRROR_GIVE_UP_MS - S;
    await core.alarm();
    expect(mirrorOf(h)).toEqual({ state: 'failed', attempts: 2, nextAt: null, leaseUntil: null });
    expect(h.alarm.at).toBeNull();
    const failed = h.lines.filter((line) => line.includes('session.mirror_failed'));
    expect(failed).toHaveLength(1);
    await core.alarm();
    expect(h.lines.filter((line) => line.includes('session.mirror_failed'))).toHaveLength(1);
  });

  it('a progress message built while another is on its way goes out at once, with a fresh count', async () => {
    const h = await coreHarness(makePackageV2());
    const started = await h.core.start(startInput(h.sha256));
    if (!started.ok || started.kind !== 'live') throw new Error('start refused');
    const { streamId } = started.view;
    const kinds: string[] = [];
    const core: SessionCore = restarted(h, {
      progress: {
        send: async (message) => {
          kinds.push((message as { progressKind?: string }).progressKind ?? message.jobKind);
          if (kinds.length > 1) return;
          // The candidate finishes a section while the queue still thinks about the start message.
          h.clock.ms += S;
          await core.events(AUTH, { streamId, events: [finish(1, POOL)] });
        },
      },
    });
    await core.alarm();
    expect(outbox(h)).toMatchObject({ pending: [2], attempts: 0, nextAt: h.clock.ms });
    expect(h.alarm.at).toBe(h.clock.ms);
    await core.alarm();
    expect(kinds).toHaveLength(2);
    expect(outbox(h)).toMatchObject({ pending: [], attempts: 0, nextAt: null });
  });

  it('a pending message that storage no longer has does not hold the others back', async () => {
    const h = await coreHarness(makePackageV2());
    const started = await h.core.start(startInput(h.sha256));
    if (!started.ok || started.kind !== 'live') throw new Error('start refused');
    h.clock.ms += S;
    const { streamId } = started.view;
    await h.core.events(AUTH, { streamId, events: [finish(1, POOL)] });
    expect(outbox(h)?.pending).toEqual([1, 2]);
    h.kv.delete('pmirror:1');
    await h.core.alarm();
    expect(h.progress.map((m) => m.mirrorSeq)).toEqual([2]);
    expect(outbox(h)?.pending).toEqual([]);
  });
});

describe('the replay at the end of a test (§4.4)', () => {
  const last = (h: CoreHarness): SessionMirrorMessage => {
    const [message, ...rest] = h.queue.sent;
    if (message === undefined || rest.length > 0) throw new Error('not one final mirror');
    return message;
  };
  const submitted = async (len: number, damage: (h: CoreHarness) => void = () => undefined) => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await serveCore(h, [WRITTEN]);
    const typed = [{ ...text(1, WRITTEN, 0, 0, 'hello'), len }, text(2, WRITTEN, 5, 0, ' world')];
    await h.core.events(AUTH, { streamId: view.streamId, events: typed });
    damage(h);
    const out = await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 2 });
    expect(out).toMatchObject({ ok: true });
    return h;
  };
  const kept = [expect.objectContaining({ position: WRITTEN, text: 'hello world' })];

  it('a length the page sends that is right is no mismatch, one that is wrong is', async () => {
    const right = await submitted(5);
    expect(last(right).replay).toBe('ok');
    const wrong = await submitted(4);
    expect(last(wrong).replay).toBe('mismatch');
    expect(answersOf(wrong)).toEqual(kept);
  });

  const event = (h: CoreHarness, gseq: number): StoredEvent => {
    const found = h.kv.get<StoredEvent>(`ev:${String(gseq).padStart(10, '0')}`);
    if (found === undefined) throw new Error('no event');
    return found;
  };
  const damages: [string, (h: CoreHarness) => void][] = [
    [
      'an edit that no longer fits',
      (h) => {
        h.kv.put('ev:0000000001', { ...event(h, 1), body: text(1, WRITTEN, 9, 0, 'hello') });
      },
    ],
    [
      'an edit of a question the test does not have',
      (h) => {
        h.kv.put('ev:0000000002', { ...event(h, 2), body: text(2, 99, 0, 0, 'x') });
      },
    ],
    [
      'two events with one number',
      (h) => {
        // The answer itself would come out the same: the order is what is wrong.
        h.kv.put('ev:0000000003', { ...event(h, 1), body: { kind: 'heartbeat' } });
      },
    ],
  ];
  it.each(damages)(
    '%s: a mismatch, and the answer as the candidate saw it is kept',
    async (_what, damage) => {
      const h = await submitted(5, damage);
      expect(last(h).replay).toBe('mismatch');
      expect(answersOf(h)).toEqual(kept);
    },
  );
  it('events that are gone: a mismatch is reported', async () => {
    const h = await submitted(5, ({ kv }) => {
      kv.delete('ev:0000000001');
      kv.delete('ev:0000000002');
    });
    expect(last(h).replay).toBe('mismatch');
  });
});

describe('an outage after the last section was finished (§3.1)', () => {
  it('is credited to the test, and to no section', async () => {
    const h = await coreHarness(makePackageV2({ timed: true }));
    const { view } = await startCoreV2(h);
    const { streamId } = view;
    let seq = 0;
    for (const section of [POOL, FORWARD, INLINE]) {
      h.clock.ms += S;
      seq += 1;
      await h.core.events(AUTH, { streamId, events: [finish(seq, section)] });
    }
    const deadline = Date.parse(view.deadlineAt);
    h.clock.ms += 300 * S;
    const back = await h.core.attach(AUTH);
    if (!back.ok || back.kind !== 'live') throw new Error('attach refused');
    expect(Date.parse(back.view.deadlineAt)).toBe(deadline + 300 * S);
    expect(back.view.sections).toEqual(
      [POOL, FORWARD, INLINE].map((id) => expect.objectContaining({ id, state: 'closed' })),
    );
    expect(h.kv.get('meta')).toMatchObject({ conn: { creditedSeconds: 300, sectionCredit: {} } });
    expect(SECTION_SECONDS).toBeGreaterThan(300);
  });
});
