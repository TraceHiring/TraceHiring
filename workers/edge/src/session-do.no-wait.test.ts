// A-14 and ruling W1-10 (specs/m3a-session-authority.md §1.8, §3.7): no route waits for a progress mirror or for a
// suspended session's evidence. The route's transaction stores the message, the one alarm slot is armed for it at once,
// and only the alarm sends it: with a queue and an R2 bucket that never answer, every route still does. One alarm sends
// a message once; a delivery that dies is retried when its lease ends; nothing loops. The final mirror keeps the D1
// precedent: the request that finalises tries it once, then the alarm retries.
import { describe, expect, it } from 'vitest';
import { objectText } from './edge.test-helpers.js';
import { evidenceKeys, GRACE_MS, MIRROR_LEASE_MS } from './session-core.js';
import {
  AUTH,
  coreHarness,
  DURATION_SECONDS,
  fireDue,
  heartbeat,
  keepAlive,
  serveCore,
  startInput,
  suspendAlarm,
  text,
  WRITTEN,
  type CoreHarness,
} from './session.test-helpers.js';
import { ORG, SESSION } from './token.test-helpers.js';

const S = 1000;
const MIN = 60 * S;
const KEYS = evidenceKeys(ORG, SESSION);
const KEY = 'K'.repeat(43);
const nonce2 = 'session-nonce-0002-abcdef';

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

/** From now on neither the queue nor the evidence bucket ever answers; counts what was asked of them. */
const hang = (h: CoreHarness) => {
  const asked = { puts: 0, sends: 0 };
  h.progressState.hang = () => {
    asked.sends += 1;
  };
  h.evidence.bucket.put = () => {
    asked.puts += 1;
    return never();
  };
  h.queue.queue.send = () => {
    asked.sends += 1;
    return never();
  };
  return asked;
};

/** The route's answer, or a failure when it does not come within a second of real time. */
const answers = async <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('the route waited for a mirror'));
    }, 1000);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
};

const settles = (work: Promise<unknown>): Promise<unknown> =>
  Promise.race([work.then(() => true), new Promise((r) => setTimeout(() => r(false), 50))]);

const outbox = (h: CoreHarness) => {
  const stored = h.kv.get<{
    state: string;
    progress: {
      pending: number[];
      attempts: number;
      nextAt: number | null;
      leaseUntil: number | null;
    };
  }>('meta');
  if (stored === undefined) throw new Error('no session');
  return { state: stored.state, ...stored.progress };
};

const startBare = async (h: CoreHarness) => {
  const out = await answers(h.core.start(startInput(h.sha256)));
  if (!out.ok || out.kind !== 'live') throw new Error('start refused');
  return out.view.streamId;
};

describe('no route waits for a progress mirror (A-14, W1-10)', () => {
  it('start, item, buffer key, events, attach, a re-login and a suspending contact answer while queue and R2 hang', async () => {
    const h = await coreHarness();
    const asked = hang(h);
    const stream = await startBare(h);
    expect(outbox(h)).toMatchObject({ pending: [1], attempts: 0, nextAt: h.clock.ms });
    expect(h.alarm.at).toBe(h.clock.ms);
    h.clock.ms += S;
    expect(await answers(h.core.item(AUTH, WRITTEN))).toMatchObject({ ok: true });
    expect(await answers(h.core.bufferKey(AUTH, KEY))).toEqual({ ok: true, key: KEY });
    expect(
      await answers(
        h.core.events(AUTH, { streamId: stream, events: [text(1, WRITTEN, 0, 0, 'a')] }),
      ),
    ).toMatchObject({ ok: true, ackSeq: 1 });
    expect(await answers(h.core.attach(AUTH))).toMatchObject({ ok: true, kind: 'live' });
    h.clock.ms += S;
    const again = await answers(h.core.start(startInput(h.sha256, { nonce: nonce2 })));
    expect(again).toMatchObject({ ok: true, kind: 'live' });
    const auth = { ...AUTH, nonce: nonce2 };
    // Silent past S; no alarm ran, so this contact itself suspends the session.
    h.clock.ms = suspendAlarm(h.clock.ms);
    expect(await answers(h.core.attach(auth))).toMatchObject({ ok: true, kind: 'suspended' });
    expect(outbox(h)).toMatchObject({ state: 'suspended_awaiting_reschedule', pending: [1, 2] });
    h.clock.ms += S;
    expect(
      await answers(
        h.core.events(auth, {
          streamId: stream,
          origin: { streamId: stream },
          events: [heartbeat(2)],
        }),
      ),
    ).toMatchObject({ ok: true, ackSeq: 2 });
    // Not one of them asked the queue or the bucket for anything; the alarm is armed for the messages.
    expect(asked).toEqual({ puts: 0, sends: 0 });
    expect(outbox(h).pending).toEqual([1, 2, 3]);
    expect(h.alarm.at).toBeLessThanOrEqual(h.clock.ms);
  });

  it('the alarm armed by the route delivers: the mirror once, then the slot goes back to the suspension instant', async () => {
    const h = await coreHarness();
    await startBare(h);
    expect(h.progress).toEqual([]);
    expect(h.alarm.at).toBe(h.clock.ms);
    // Another request before the alarm fires neither sends the message nor takes its alarm away.
    expect((await h.core.item(AUTH, WRITTEN)).ok).toBe(true);
    expect(h.progress).toEqual([]);
    expect(h.alarm.at).toBe(h.clock.ms);
    await h.core.alarm();
    expect(h.progress.map((p) => p.mirrorSeq)).toEqual([1]);
    expect(h.alarm.at).toBe(suspendAlarm(h.clock.ms));
    // A repeated alarm (delivered at least once) finds nothing to send.
    await h.core.alarm();
    expect(h.progress).toHaveLength(1);
    expect(h.alarm.at).toBe(suspendAlarm(h.clock.ms));
  });

  it('a suspending contact leaves the evidence and the mirror to the alarm, which writes both', async () => {
    const h = await coreHarness();
    await startBare(h);
    await fireDue(h);
    await serveCore(h, [WRITTEN]);
    h.clock.ms = suspendAlarm(h.clock.ms) + MIN;
    expect(await h.core.item(AUTH, WRITTEN)).toEqual({ ok: false, error: 'suspended' });
    expect(h.evidence.objects.size).toBe(0);
    expect(h.progress.map((p) => p.kind)).toEqual(['start']);
    expect(h.alarm.at).toBe(h.clock.ms);
    await fireDue(h);
    expect(h.progress.map((p) => p.kind)).toEqual(['start', 'suspend']);
    expect(JSON.parse(objectText(h.evidence, KEYS.suspend))).toEqual(h.progress[1]);
  });

  it('a delivery that never returns holds its lease: no second send meanwhile, one retry when it ends', async () => {
    const h = await coreHarness();
    await startBare(h);
    const asked = hang(h);
    const t0 = h.clock.ms;
    expect(await settles(h.core.alarm())).toBe(false);
    expect(asked.sends).toBe(1);
    // The object may die here: the alarm for the lease end is already set.
    expect(outbox(h)).toMatchObject({ attempts: 1, leaseUntil: t0 + MIRROR_LEASE_MS });
    expect(h.alarm.at).toBe(t0 + MIRROR_LEASE_MS);
    h.clock.ms = t0 + 10 * S;
    expect(await answers(h.core.item(AUTH, WRITTEN))).toMatchObject({ ok: true });
    expect(await settles(h.core.alarm())).toBe(true);
    expect(asked.sends).toBe(1);
    expect(h.alarm.at).toBe(t0 + MIRROR_LEASE_MS);
    h.clock.ms = t0 + MIRROR_LEASE_MS;
    expect(await settles(h.core.alarm())).toBe(false);
    expect(asked.sends).toBe(2);
    expect(h.alarm.at).toBe(t0 + 2 * MIRROR_LEASE_MS);
  });
});

describe('the final mirror keeps the D1 precedent (W1-10)', () => {
  it('the request that finalises tries it once; a later request leaves the retry to the alarm', async () => {
    const h = await coreHarness();
    const stream = await startBare(h);
    await fireDue(h);
    h.queue.state.fail = 1;
    h.clock.ms += S;
    expect((await h.core.submit(AUTH, { streamId: stream, finalSeq: 0 })).ok).toBe(true);
    const sends = () => h.ops.filter((op) => op.startsWith('send'));
    expect(sends()).toEqual(['send:fail']);
    // Past the retry time, before the alarm: a reload reads the receipt and sends nothing.
    h.clock.ms += 6 * S;
    expect((await h.core.attach(AUTH)).ok).toBe(true);
    expect(sends()).toEqual(['send:fail']);
    expect(h.alarm.at).toBeLessThanOrEqual(h.clock.ms);
    await fireDue(h);
    expect(sends()).toEqual(['send:fail', 'send']);
    expect(h.alarm.at).toBeNull();
  });

  it('whichever request finds the deadline grace over finalises and tries it (an image read included)', async () => {
    const h = await coreHarness();
    const stream = await startBare(h);
    await fireDue(h);
    const deadline = h.clock.ms + DURATION_SECONDS * S;
    await keepAlive(h, stream, 1, deadline - 90 * S);
    expect((await h.core.item(AUTH, WRITTEN)).ok).toBe(true);
    // 30 s of silence before the deadline is no pause; the alarm is late, the request comes first.
    h.clock.ms += 30 * S;
    expect((await h.core.item(AUTH, WRITTEN)).ok).toBe(true);
    h.clock.ms = deadline + GRACE_MS + 1;
    expect(await h.core.media(AUTH, 'a'.repeat(64))).toEqual({ ok: false, error: 'invalid_link' });
    expect(outbox(h).state).toBe('auto_submitted');
    expect(h.queue.sent).toHaveLength(1);
    expect(h.alarm.at).toBeNull();
  });
});
