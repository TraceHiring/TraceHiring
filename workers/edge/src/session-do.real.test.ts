/// <reference types="@cloudflare/vitest-pool-workers/types" />
// C1b need 2 (C1a SR-6 for the session object): the real SessionDO class in the `edge-do` pool, over its SQLite-backed
// `ctx.storage.kv` and `transactionSync`, its one alarm (`setAlarm`/`deleteAlarm`), the local PACKAGES and EVIDENCE
// buckets and the MIRROR_QUEUE producer. SessionCore's logic is covered on fakes (session-do.*.test.ts); this test
// proves the wrapper wires it: start reads the package from R2, an events batch with a resend is deduped in storage,
// attach supersedes the older stream, the deadline alarm is set, and running it after the deadline auto-submits,
// writes final.json, events.ndjson and mirror.json to EVIDENCE and sends exactly one queue message. Synthetic data only.
// M3a: the object's clock is pinned with fake timers so the contact times are known: right after start the alarm is
// the suspension S + 1 ms (A-31), and a heartbeat shortly before the deadline keeps the session in contact so the
// alarm at deadline + 60 s auto-submits. The start progress mirror goes out with the alarm the start arms, before the
// watched send.
import { SessionMirrorMessage } from '@trace/shared/contracts/candidate';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256HexBytes } from './encoding.js';
import { evidenceKeys, GRACE_MS } from './session-core.js';
import { bound, sessionStub } from './real.test-helpers.js';
import {
  AUTH,
  DURATION_SECONDS,
  heartbeat,
  makePackage,
  PACKAGE_KEY,
  paste,
  startInput,
  suspendAlarm,
  text,
  WRITTEN,
} from './session.test-helpers.js';
import { ORG } from './token.test-helpers.js';

/** Puts the synthetic test package into the local PACKAGES bucket; returns its sha256. */
const installRealPackage = async (): Promise<string> => {
  const packages = env.PACKAGES;
  if (packages === undefined) throw new Error('the edge-do pool has no PACKAGES binding');
  const bytes = new TextEncoder().encode(JSON.stringify(makePackage()));
  await packages.put(PACKAGE_KEY, bytes);
  return sha256HexBytes(bytes);
};

const evidenceText = async (key: string): Promise<string> => {
  const found = await bound('EVIDENCE').get(key);
  if (found === null) throw new Error('evidence object missing');
  return found.text();
};

afterEach(() => {
  vi.useRealTimers();
});

describe('SessionDO (real class, SQLite-backed storage, local R2 and queue)', () => {
  it('start, deduped events, attach, then the deadline alarm auto-submits to EVIDENCE and the queue once', async () => {
    const sessionId = crypto.randomUUID();
    const stub = sessionStub();
    const sha256 = await installRealPackage();
    // Now on the real clock (an alarm set in the past would run at once), pinned to a whole second.
    const t0 = Math.ceil(Date.now() / 1000) * 1000;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(t0);

    const started = await stub.start(startInput(sha256, { sessionId }));
    if (!started.ok || started.kind !== 'live') throw new Error('start refused');
    const first = started.view.streamId;
    // The start armed the alarm for its progress mirror (A-14, W1-10); it runs at once and empties the outbox. (The
    // runtime may have fired it already, so whether this call ran it says nothing.)
    await runDurableObjectAlarm(stub);
    const unsent = () =>
      runInDurableObject(
        stub,
        (_instance, state) =>
          state.storage.kv.get<{ progress: { pending: number[] } }>('meta')?.progress.pending,
      );
    // Not vi.waitFor: it would move the pinned clock.
    for (let k = 0; k < 100 && (await unsent())?.length !== 0; k += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(await unsent()).toEqual([]);
    expect(started.startedAt).toBe(new Date(t0).toISOString());
    const alarmAt = t0 + DURATION_SECONDS * 1000 + GRACE_MS;
    // The DO accepts answers only at a position it has served (R5-59 b).
    // The real object draws a random serve nonce (A-11); an answer has to carry the one it was served with.
    const served = await stub.item(AUTH, WRITTEN);
    if (!served.ok || !('item' in served) || served.item.nonce === undefined)
      throw new Error('item refused');
    const n = served.item.nonce;
    expect(n).toMatch(/^[A-Za-z0-9_-]{22}$/);

    // One batch, then a resend of it with one new event: acked to the high-water mark, stored once each.
    const batch = [{ ...text(1, WRITTEN, 0, 0, 'hello'), n }, heartbeat(2)];
    expect(await stub.events(AUTH, { streamId: first, events: batch })).toMatchObject({
      ok: true,
      ackSeq: 2,
    });
    expect(
      await stub.events(AUTH, { streamId: first, events: [...batch, paste(3, WRITTEN, 5)] }),
    ).toMatchObject({ ok: true, ackSeq: 3 });

    // A reload: the new stream supersedes the first, and the session-wide gseq keeps counting.
    const attached = await stub.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach refused');
    const second = attached.view.streamId;
    expect(second).not.toBe(first);
    expect(await stub.events(AUTH, { streamId: first, events: [heartbeat(4)] })).toMatchObject({
      ok: false,
      error: 'superseded',
    });
    expect(
      await stub.events(AUTH, {
        streamId: second,
        events: [{ ...text(1, WRITTEN, 5, 0, ' world'), n }],
      }),
    ).toMatchObject({ ok: true, ackSeq: 1 });

    const stored = await runInDurableObject(stub, async (_instance, state) => ({
      gseqs: [...state.storage.kv.list<{ gseq: number }>({ prefix: 'ev:' })].map(([, e]) => e.gseq),
      alarm: await state.storage.getAlarm(),
    }));
    expect(stored).toEqual({ gseqs: [1, 2, 3, 4], alarm: suspendAlarm(t0) });

    // Watch the object's own MIRROR_QUEUE binding (the real send still runs).
    const sends: unknown[][] = [];
    await runInDurableObject(stub, (instance) => {
      const queue = (instance as unknown as { env: Env }).env.MIRROR_QUEUE;
      if (queue === undefined) throw new Error('the object has no MIRROR_QUEUE binding');
      const real = queue.send.bind(queue);
      vi.spyOn(queue, 'send').mockImplementation((...args) => {
        sends.push(args);
        return real(...args);
      });
    });

    // In contact (a heartbeat every 100 s) until 30 s before the deadline, so the session is not paused at
    // deadline + 60 s.
    let seq = 2;
    for (let at = t0 + 100_000; at <= alarmAt - GRACE_MS - 30_000; at += 100_000) {
      vi.setSystemTime(at);
      expect(
        await stub.events(AUTH, { streamId: second, events: [heartbeat(seq, seq * 100)] }),
      ).toMatchObject({ ok: true, ackSeq: seq });
      seq += 1;
    }
    const armed = await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm());
    expect(armed).toBe(alarmAt);

    // Past deadline + grace on the object's clock: the alarm auto-submits.
    vi.setSystemTime(alarmAt + 1_000);
    expect(await runDurableObjectAlarm(stub)).toBe(true);

    const keys = evidenceKeys(ORG, sessionId);
    const final = JSON.parse(await evidenceText(keys.final)) as {
      answers: { position: number; text?: string }[];
    };
    expect(final.answers).toEqual([
      expect.objectContaining({ position: WRITTEN, text: 'hello world' }),
    ]);
    const lines = (await evidenceText(keys.events))
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as { gseq: number; kind: string });
    expect(lines.map((l) => [l.gseq, l.kind])).toEqual([
      [2, 'heartbeat'],
      [3, 'signal'],
      ...Array.from({ length: seq - 2 }, (_, i) => [5 + i, 'heartbeat']),
    ]);
    const mirror = SessionMirrorMessage.parse(JSON.parse(await evidenceText(keys.mirror)));
    expect(mirror).toMatchObject({
      sessionId,
      state: 'auto_submitted',
      lastEventSeq: 4 + seq - 2,
      streamCount: 2,
      replay: 'ok',
    });
    expect(sends).toEqual([[mirror, { contentType: 'json' }]]);

    // Acked: the alarm slot is clear, so nothing runs or sends again.
    const meta = await runInDurableObject(stub, (_instance, state) =>
      state.storage.kv.get<{ mirror: { state: string } }>('meta'),
    );
    expect(meta?.mirror.state).toBe('acked');
    expect(await runDurableObjectAlarm(stub)).toBe(false);
    expect(sends).toHaveLength(1);
  });

  it('refuses a start whose package is not in PACKAGES, and stores nothing', async () => {
    const stub = sessionStub();
    const out = await stub.start(
      startInput('0'.repeat(64), {
        sessionId: crypto.randomUUID(),
        packageKey: `packages/${crypto.randomUUID()}.json`,
      }),
    );
    expect(out).toMatchObject({ ok: false, error: 'unavailable', pkg: 'missing' });
    const keys = await runInDurableObject(stub, (_instance, state) => [...state.storage.kv.list()]);
    expect(keys).toEqual([]);
  });

  it('M2 R5-66 c: peek answers live false and writes nothing, then live true once a session exists', async () => {
    const stub = sessionStub();
    expect(await stub.peek()).toEqual({ live: false });
    const empty = await runInDurableObject(stub, (_instance, state) => [
      ...state.storage.kv.list(),
    ]);
    expect(empty).toEqual([]);
    const sha256 = await installRealPackage();
    const started = await stub.start(startInput(sha256, { sessionId: crypto.randomUUID() }));
    expect(started.ok).toBe(true);
    expect(await stub.peek()).toEqual({ live: true });
  });

  it('M3b W2-6: withdrawal answers over the stub and writes nothing', async () => {
    const stub = sessionStub();
    expect(await stub.withdrawal()).toEqual({ at: null, receipt: null, test: 'none' });
    const keys = await runInDurableObject(stub, (_instance, state) => [...state.storage.kv.list()]);
    expect(keys).toEqual([]);
    const sha256 = await installRealPackage();
    await stub.start(startInput(sha256, { sessionId: crypto.randomUUID() }));
    expect(await stub.withdrawal()).toEqual({ at: null, receipt: null, test: 'running' });
  });

  it('each session draws its own leaf key of 32 random bytes and keeps it in its storage (FX-5)', async () => {
    const sha256 = await installRealPackage();
    const keyOf = async () => {
      const stub = sessionStub();
      const out = await stub.start(startInput(sha256, { sessionId: crypto.randomUUID() }));
      expect(out.ok).toBe(true);
      return runInDurableObject(stub, (_instance, state) => state.storage.kv.get('leafkey'));
    };
    const keys = [await keyOf(), await keyOf()];
    for (const key of keys) expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(keys[0]).not.toBe(keys[1]);
  });
});
