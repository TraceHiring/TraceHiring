/// <reference types="@cloudflare/vitest-pool-workers/types" />
// Ruling W1-13 on the real SessionDO (AT-M3a-29; owed by BUILD 4): what a session stored before M3a holds is put into
// the object's own SQLite-backed storage, and its first request or alarm upgrades it there. The rules themselves are
// covered on the fake storage (session-do.upgrade.test.ts); this proves that the stored values survive the real
// round trip, that the upgrade is written with the request that caused it, and that the runtime's one alarm slot, the
// local EVIDENCE bucket and the MIRROR_QUEUE producer take it from there. Synthetic data only.
import { SessionMirrorMessage } from '@trace/shared/contracts/candidate';
import { chainGenesis, verifyChain } from '@trace/shared/session-chain';
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bound, sessionStub } from './real.test-helpers.js';
import { evidenceKeys, GRACE_MS } from './session-core.js';
import { AUTH, heartbeat, suspendAlarm, text, WRITTEN } from './session.test-helpers.js';
import { d1Events, M3A_FIELDS, seed, STREAM } from './session-upgrade.test-helpers.js';
import { ORG, SESSION } from './token.test-helpers.js';

const S = 1000;
const MIN = 60 * S;
const KEYS = evidenceKeys(ORG, SESSION);
type Stub = ReturnType<typeof sessionStub>;

/** The seed's stored values in a fresh object's own storage, on a pinned clock, with the alarm its old code had set. */
const realSession = async (
  options: Parameters<typeof seed>[0],
  alarmAt?: (s: Seeded) => number,
) => {
  // Now on the real clock (an alarm set in the past would run at once), pinned to a whole second.
  const now = Math.ceil(Date.now() / 1000) * 1000;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  const seeded = await seed({ ...options, now });
  const stub = sessionStub();
  await runInDurableObject(stub, async (_instance, state) => {
    for (const [key, value] of seeded.h.kv.map.entries()) state.storage.kv.put(key, value);
    if (alarmAt !== undefined) await state.storage.setAlarm(alarmAt(seeded));
  });
  return { ...seeded, stub, now };
};
type Seeded = Awaited<ReturnType<typeof seed>>;

const metaOf = (stub: Stub) =>
  runInDurableObject(stub, (_instance, state) => {
    const meta = state.storage.kv.get<Record<string, unknown>>('meta');
    if (meta === undefined) throw new Error('no session');
    return meta;
  });
const alarmOf = (stub: Stub) =>
  runInDurableObject(stub, (_instance, state) => state.storage.getAlarm());

/** Watches the object's own MIRROR_QUEUE binding (the real send still runs). */
const watchQueue = async (stub: Stub) => {
  const sent: unknown[] = [];
  await runInDurableObject(stub, (instance) => {
    const queue = (instance as unknown as { env: Env }).env.MIRROR_QUEUE;
    if (queue === undefined) throw new Error('the object has no MIRROR_QUEUE binding');
    const real = queue.send.bind(queue);
    vi.spyOn(queue, 'send').mockImplementation((...args) => {
      sent.push(args[0]);
      return real(...args);
    });
  });
  return sent;
};
const evidence = async (key: string): Promise<string | null> => {
  const found = await bound('EVIDENCE').get(key);
  return found === null ? null : found.text();
};

afterEach(async () => {
  vi.restoreAllMocks(); // both tests watch the one queue binding
  vi.useRealTimers();
  await bound('EVIDENCE').delete(Object.values(KEYS));
});

describe('a session stored before M3a, on the real object (W1-13)', () => {
  it('running: its first request upgrades it in storage, it goes on, and its deadline alarm mirrors it once', async () => {
    const { stub, now, deadline, startedAt } = await realSession(
      { ago: 15 * MIN },
      (s) => s.deadline + GRACE_MS,
    );
    const before = await metaOf(stub);
    for (const field of M3A_FIELDS) expect(before).not.toHaveProperty(field);
    const sent = await watchQueue(stub);

    // The 15 silent minutes before the upgrade are no outage and give nothing back.
    expect(
      await stub.events(AUTH, { streamId: STREAM, events: [heartbeat(3, 3_000)] }),
    ).toMatchObject({
      ok: true,
      ackSeq: 3,
      deadlineAt: new Date(deadline).toISOString(),
      connectivity: { creditedSeconds: 0, creditedResumes: 0 },
    });
    const after = await metaOf(stub);
    expect(after).toMatchObject({
      conn: { policyId: 'conn-v1', L: now, outageCount: 0, creditedSeconds: 0 },
      chain: { length: 1 },
      mirrorSeq: 0,
      activeStreamId: STREAM,
    });
    // The old alarm gives way to the suspension the session now has.
    expect(await alarmOf(stub)).toBe(suspendAlarm(now));

    const served = await stub.item(AUTH, WRITTEN);
    if (!served.ok || !('item' in served) || served.item.nonce === undefined)
      throw new Error('item refused');
    const edit = { ...text(4, WRITTEN, 3, 0, ' new', 3_100), n: served.item.nonce };
    expect(await stub.events(AUTH, { streamId: STREAM, events: [edit] })).toMatchObject({
      ok: true,
      ackSeq: 4,
    });

    let seq = 5;
    for (let at = now + 100 * S; at < deadline - 30 * S; at += 100 * S) {
      vi.setSystemTime(at);
      expect(
        await stub.events(AUTH, { streamId: STREAM, events: [heartbeat(seq, seq * 1_000)] }),
      ).toMatchObject({ ok: true, ackSeq: seq });
      seq += 1;
    }
    vi.setSystemTime(deadline - 30 * S);
    await stub.events(AUTH, { streamId: STREAM, events: [heartbeat(seq, seq * 1_000)] });
    expect(await alarmOf(stub)).toBe(deadline + GRACE_MS);
    vi.setSystemTime(deadline + GRACE_MS + S);
    expect(await runDurableObjectAlarm(stub)).toBe(true);

    expect(sent).toHaveLength(1);
    const message = SessionMirrorMessage.parse(sent[0]);
    expect(message).toMatchObject({ mirrorSeq: 1, state: 'auto_submitted', replay: 'ok' });
    const final = JSON.parse((await evidence(KEYS.final)) ?? '{}') as { answers: unknown[] };
    expect(final.answers).toEqual([
      expect.objectContaining({ position: WRITTEN, text: 'old new' }),
    ]);
    // Every old line is in the file as it was stored; the chain claims only what came after it.
    expect((await evidence(KEYS.events))?.startsWith(d1Events(startedAt))).toBe(true);
    const chain = ((await evidence(KEYS.chain)) ?? '').split('\n').filter((l) => l !== '');
    expect(JSON.parse(chain[0] ?? '{}')).toMatchObject({
      n: 1,
      kind: 'batch',
      fromGseq: 5,
      prev: chainGenesis(SESSION),
    });
    const { chainHead: head, chainLength: length } = message.authority ?? {};
    if (head === undefined || length === undefined) throw new Error('no authority block');
    expect(verifyChain(SESSION, chain, { head, length }).ok).toBe(true);
    expect((await metaOf(stub))['mirror']).toMatchObject({ state: 'acked' });
    expect(await runDurableObjectAlarm(stub)).toBe(false);
  });

  it('finished, its final mirror still pending: the alarm its old code set sends it once, as D1 would have', async () => {
    const { stub, startedAt } = await realSession(
      { finished: { state: 'pending', attempts: 1, nextAt: 0, leaseUntil: 30 * S } },
      (s) => s.h.clock.ms + MIN,
    );
    const sent = await watchQueue(stub);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(sent).toHaveLength(1);
    const message = SessionMirrorMessage.parse(sent[0]);
    expect(message).toMatchObject({ mirrorSeq: 1, state: 'submitted', lastEventSeq: 4 });
    expect(message.authority).toBeUndefined();
    expect(await evidence(KEYS.events)).toBe(d1Events(startedAt));
    expect(await evidence(KEYS.chain)).toBeNull();
    expect(await metaOf(stub)).toMatchObject({ mirrorSeq: 1, mirror: { state: 'acked' } });
    expect(await runDurableObjectAlarm(stub)).toBe(false);
    expect(sent).toHaveLength(1);
  });
});
