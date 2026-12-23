// The event outbox (specs/d1-demo-slice.md §4.4, §4.7, RT-1, RT-2, RT-3, RT-5, RT-13): batches every 2 s, a
// heartbeat every 10 s, resend from `ackSeq + 1`, backoff 1 → 10 s, batches under the 64 KB body cap, offline after a
// 503 or a network failure; nothing unsent is rewritten (M3a W2-9). A fake edge applies the SessionDO's
// rules (high-water dedupe, gap → 409, a bad edit refuses the whole batch with 400) so the tests check that what the
// server rebuilds equals what the candidate sees.
import { ClientEventV3, EventBatchReqV3 } from '@trace/shared/contracts/candidate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiFailure, ApiResult, FullAck } from '../api';
import { ackFields, nonceOf } from '../fixtures.test-helpers';
import type { EventBatchReqV3 as BatchReq } from '@trace/shared/contracts/candidate';
import type { StreamTail } from '../buffer/types';
import { isStorableText } from '../text';
import { createOutbox, OUTBOX, type Outbox, type OutboxDeps, type OutboxEvents } from './outbox';
import { applySplice } from './splice';

const STREAM = '22222222-2222-4222-8222-222222222222';
const T0 = Date.parse('2026-10-19T10:00:00.000Z');
const DEADLINE = T0 + 30 * 60_000;
const MAX = 2000;
/** The serve nonces of the MCQ item (1) and the written item (2). */
const N1 = nonceOf(1);
const N2 = nonceOf(2);

type Mode =
  | { kind: 'ok' }
  | { kind: 'network' }
  | {
      kind: 'status';
      code: string;
      status: number;
      retryAfterSeconds?: number;
      ackSeq?: number;
      streamId?: string;
      refusedSeqs?: number[];
    };

/** A fake edge with the SessionDO's stream rules for one written item (2) and one MCQ item (1). */
const fakeEdge = () => {
  const state = {
    hw: 0,
    texts: new Map<number, string>(),
    choices: new Map<number, string | null>(),
    stored: [] as ClientEventV3[],
    requests: [] as BatchReq[],
    bodies: [] as string[],
    mode: { kind: 'ok' } as Mode,
    /** When set, the next request is answered with this once. */
    once: undefined as Mode | undefined,
    /** Server clock offset from the fake wall clock. */
    skewMs: 0,
    /** Store events only up to this seq, then answer 409 (a gap). */
    acceptOnly: undefined as number | undefined,
    /** Store the batch, then fail as if the answer was lost (a network failure). */
    loseAnswer: false,
    /** Items whose answers are acknowledged as refused (their section closed, R5-20). */
    refuseItems: new Set<number>(),
    /** The refused seqs the stream keeps (R5-67: listed again when a batch resends them). */
    refused: new Set<number>(),
  };
  const events = vi.fn(async (_token: string, batch: BatchReq): Promise<ApiResult<FullAck>> => {
    state.requests.push(structuredClone(batch));
    state.bodies.push(JSON.stringify(batch));
    const mode = state.once ?? state.mode;
    state.once = undefined;
    if (mode.kind === 'network') return { ok: false, code: 'network', status: 0 };
    if (mode.kind === 'status') {
      return JSON.parse(JSON.stringify({ ok: false, ...mode, kind: undefined })) as ApiFailure;
    }
    // The contract the edge parses before the DO sees the batch.
    if (!EventBatchReqV3.safeParse(batch).success)
      return { ok: false, code: 'bad_request', status: 400 };
    if (new TextEncoder().encode(JSON.stringify(batch)).length > 64 * 1024)
      return { ok: false, code: 'too_large', status: 413 };
    let hw = state.hw;
    const texts = new Map(state.texts);
    const choices = new Map(state.choices);
    const accepted: ClientEventV3[] = [];
    const refusedSeqs: number[] = [];
    let gap = false;
    for (const ev of batch.events) {
      if (ev.seq <= hw) {
        // R5-67: a resend after a lost ack lists its refused seqs again (within one batch of the mark).
        if (state.refused.has(ev.seq) && ev.seq > hw - 100) refusedSeqs.push(ev.seq);
        continue;
      }
      if (ev.seq !== hw + 1 || (state.acceptOnly !== undefined && ev.seq > state.acceptOnly)) {
        gap = true;
        break;
      }
      // R5-20: an answer for a closed section is acknowledged and recorded as refused, never applied.
      if (
        (ev.kind === 'answer.text' || ev.kind === 'answer.choice') &&
        state.refuseItems.has(ev.item)
      ) {
        refusedSeqs.push(ev.seq);
        accepted.push(ev);
        hw = ev.seq;
        continue;
      }
      if (ev.kind === 'answer.text') {
        if (ev.item !== 2) return { ok: false, code: 'bad_request', status: 400 };
        const next = applySplice(texts.get(ev.item) ?? '', ev);
        if (next === null || next.length > MAX || !isStorableText(next))
          return { ok: false, code: 'bad_request', status: 400 };
        if (ev.len !== undefined && ev.len !== next.length) throw new Error('len mismatch');
        texts.set(ev.item, next);
      }
      if (ev.kind === 'answer.choice') {
        if (ev.item !== 1 || (ev.option !== null && !['a', 'b'].includes(ev.option)))
          return { ok: false, code: 'bad_request', status: 400 };
        choices.set(ev.item, ev.option);
      }
      accepted.push(ev);
      hw = ev.seq;
    }
    state.hw = hw;
    state.texts = texts;
    state.choices = choices;
    state.stored.push(...accepted);
    for (const seq of refusedSeqs) state.refused.add(seq);
    if (state.loseAnswer) return { ok: false, code: 'network', status: 0 };
    if (gap) {
      // R5-67: the 409 lists the refused seqs of the part it kept, as an ack does.
      return {
        ok: false,
        code: 'out_of_order',
        status: 409,
        ackSeq: hw,
        ...(refusedSeqs.length === 0 ? {} : { refusedSeqs }),
      };
    }
    return {
      ok: true,
      value: {
        ackSeq: hw,
        serverNow: new Date(Date.now() + state.skewMs).toISOString(),
        deadlineAt: new Date(DEADLINE).toISOString(),
        state: 'in_progress',
        ...ackFields(batch.streamId),
        ...(refusedSeqs.length === 0 ? {} : { refusedSeqs }),
      },
    };
  });
  return { state, events };
};

let edge: ReturnType<typeof fakeEdge>;
let outbox: Outbox;
let seen: {
  status: string[];
  reverts: unknown[];
  lost: number[];
  acks: number[];
  offsets: number[];
  ends: string[];
  ackedMono: (number | null)[];
};

/** The device's copy: what each `sync` was given, and the stored events of each stream. */
const fakeDevice = () => {
  const streams = new Map<string, readonly ClientEventV3[]>();
  const syncs: StreamTail[] = [];
  return {
    streams,
    syncs,
    /** Holds every sync back until released. */
    hold: undefined as Promise<void> | undefined,
    async sync(tail: StreamTail): Promise<void> {
      syncs.push(tail);
      if (this.hold !== undefined) await this.hold;
      streams.set(tail.streamId, tail.events);
    },
  };
};
let device: ReturnType<typeof fakeDevice>;

const make = (initialTexts: [number, string][] = [], over: Partial<OutboxDeps> = {}) => {
  const on: OutboxEvents = {
    status: (s) => seen.status.push(s),
    revert: (item, value) => seen.reverts.push({ item, ...value }),
    lost: (count) => seen.lost.push(count),
    ack: (info) => {
      seen.acks.push(info.ackSeq);
      seen.offsets.push(info.offsetMs);
      seen.ackedMono.push(info.ackedMono);
    },
    end: (why) => seen.ends.push(why),
  };
  outbox = createOutbox({
    api: { events: edge.events },
    sessionToken: 'fakeSessionHead.fakeSessionBody.fakeSessionSig',
    streamId: STREAM,
    heartbeatSeconds: 10,
    texts: new Map(initialTexts),
    choices: new Map(),
    monoNow: () => Date.now() - T0,
    wallNow: () => Date.now(),
    buffer: device,
    ...over,
    on,
  });
  return outbox;
};

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  edge = fakeEdge();
  seen = { status: [], reverts: [], lost: [], acks: [], offsets: [], ends: [], ackedMono: [] };
  device = fakeDevice();
});
afterEach(() => {
  outbox.stop();
  vi.useRealTimers();
});

const typeInto = (o: Outbox, values: string[]) => {
  for (const v of values) expect(o.text(2, v, MAX, N2)).toBe(true);
};

describe('batching and the wire shape', () => {
  it('sends nothing before 2 s, then one batch of flat, contract-valid events numbered from 1', async () => {
    const o = make();
    await vi.advanceTimersByTimeAsync(300);
    typeInto(o, ['H', 'He', 'Hey']);
    o.choice(1, 'b', N1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(edge.events).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(edge.events).toHaveBeenCalledTimes(1);
    const batch = edge.state.requests[0];
    expect(batch?.streamId).toBe(STREAM);
    expect(batch?.events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    // W2-13: the stream's first event is a heartbeat.
    expect(batch?.events[0]).toEqual({ seq: 1, t: 0, kind: 'heartbeat' });
    // A-11: every answer event carries its position's serve nonce.
    expect(batch?.events[1]).toEqual({
      seq: 2,
      t: 300,
      kind: 'answer.text',
      item: 2,
      p: 0,
      d: 0,
      i: 'H',
      n: N2,
    });
    expect(batch?.events[4]).toEqual({
      seq: 5,
      t: 300,
      kind: 'answer.choice',
      item: 1,
      option: 'b',
      n: N1,
    });
    for (const ev of batch?.events ?? []) expect(ClientEventV3.safeParse(ev).success).toBe(true);
    expect(edge.state.texts.get(2)).toBe('Hey');
    expect(seen.acks).toEqual([5]);
    // Nothing is resent once acknowledged.
    await vi.advanceTimersByTimeAsync(4_000);
    expect(edge.events).toHaveBeenCalledTimes(1);
  });

  it('queues a heartbeat at once and then every 10 s', async () => {
    make();
    await vi.advanceTimersByTimeAsync(32_500);
    const beats = edge.state.stored.filter((e) => e.kind === 'heartbeat');
    expect(beats.map((e) => e.t)).toEqual([0, 10_000, 20_000, 30_000]);
    expect(edge.state.stored.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
  });

  it('puts `len` on every 25th answer.text event', async () => {
    const o = make();
    const values = Array.from({ length: 60 }, (_, k) => 'x'.repeat(k + 1));
    typeInto(o, values);
    await vi.advanceTimersByTimeAsync(2_000);
    const texts = edge.state.stored.filter((e) => e.kind === 'answer.text');
    expect(texts).toHaveLength(60);
    const withLen = texts.flatMap((e, k) =>
      'len' in e && e.len !== undefined ? [[k + 1, e.len]] : [],
    );
    expect(withLen).toEqual([
      [25, 25],
      [50, 50],
    ]);
  });

  it('refuses an edit whose text is unstorable or over maxChars, and queues nothing for it', async () => {
    const o = make();
    expect(o.text(2, 'ok', MAX, N2)).toBe(true);
    expect(o.text(2, 'ok\u0000', MAX, N2)).toBe(false);
    expect(o.text(2, 'ok\uD83D', MAX, N2)).toBe(false);
    expect(o.text(2, 'x'.repeat(MAX + 1), MAX, N2)).toBe(false);
    expect(o.text(2, 'ok', MAX, N2)).toBe(true); // no change, no event
    await vi.advanceTimersByTimeAsync(2_000);
    expect(edge.state.stored.filter((e) => e.kind === 'answer.text')).toHaveLength(1);
    expect(edge.state.texts.get(2)).toBe('ok');
  });

  it('continues from restored text (a reload starts from the view’s answer)', async () => {
    const o = make([[2, 'restored']]);
    expect(o.text(2, 'restored!', MAX, N2)).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(edge.state.requests[0]?.events[1]).toMatchObject({ p: 8, d: 0, i: '!' });
  });

  it('splits batches under the 64 KB body cap and at most 100 events', async () => {
    const o = make();
    // 30 edits that each insert 2 000 three-byte characters (6 000 UTF-8 bytes each): 180 KB in all.
    let value = '';
    for (let k = 0; k < 30; k += 1) {
      value = k % 2 === 0 ? 'ह'.repeat(MAX) : '';
      expect(o.text(2, value, MAX, N2)).toBe(true);
    }
    for (let k = 0; k < 150; k += 1) o.choice(1, k % 2 === 0 ? 'a' : 'b', N1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(edge.state.requests.length).toBeGreaterThanOrEqual(3);
    for (const body of edge.state.bodies) {
      expect(new TextEncoder().encode(body).length).toBeLessThanOrEqual(OUTBOX.maxBodyBytes);
      expect(OUTBOX.maxBodyBytes).toBeLessThan(64 * 1024);
    }
    for (const req of edge.state.requests) expect(req.events.length).toBeLessThanOrEqual(100);
    expect(edge.state.stored).toHaveLength(180 + 2); // + the heartbeats at 0 and 10 s
    expect(edge.state.texts.get(2) ?? '').toBe(value);
  });

  it('keeps every gap between event POSTs at 250 ms or more (the edge allows 5 batches a second)', async () => {
    const o = make();
    const times: number[] = [];
    const real = edge.events.getMockImplementation();
    edge.events.mockImplementation(async (token, batch) => {
      times.push(Date.now());
      return real === undefined ? { ok: false, code: 'network', status: 0 } : real(token, batch);
    });
    for (let k = 0; k < 1_000; k += 1) o.choice(1, k % 2 === 0 ? 'a' : 'b', N1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(edge.state.stored.filter((e) => e.kind === 'answer.choice')).toHaveLength(1_000);
    expect(times.length).toBeGreaterThanOrEqual(10);
    const gaps = times.slice(1).map((t, k) => t - (times[k] ?? 0));
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(OUTBOX.minGapMs);
    expect(OUTBOX.minGapMs).toBeGreaterThanOrEqual(200);
  });
});

describe('acks and the server clock', () => {
  it('reports the offset serverNow − midpoint(send, receive) at every ack', async () => {
    edge.state.skewMs = 90_000;
    const o = make();
    o.choice(1, 'a', N1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(seen.offsets).toEqual([90_000]);
  });

  it('flush sends at once and resolves when everything is acknowledged', async () => {
    const o = make();
    typeInto(o, ['a', 'ab']);
    const done = o.flush();
    await vi.advanceTimersByTimeAsync(10);
    await expect(done).resolves.toBe(true);
    expect(o.ackedSeq()).toBe(3);
    expect(o.pending()).toBe(0);
  });

  it('flush tries at once when the line may be back, whatever the wait after an outage is', async () => {
    const o = make();
    edge.state.mode = { kind: 'network' };
    o.choice(1, 'a', N1);
    await vi.advanceTimersByTimeAsync(25_000); // by now the outbox waits up to 10 s between two tries
    const { length } = edge.state.requests;
    const refused = o.flush();
    await vi.advanceTimersByTimeAsync(OUTBOX.minGapMs);
    expect(await refused).toBe(false); // it asked, and the line is still away
    expect(edge.state.requests.length).toBeGreaterThan(length);
    edge.state.mode = { kind: 'ok' };
    const done = o.flush();
    await vi.advanceTimersByTimeAsync(OUTBOX.minGapMs);
    await expect(done).resolves.toBe(true);
    expect(o.pending()).toBe(0);
  });

  it('A-6: an ack names the moment its newest event was raised, not the moment it arrived', async () => {
    const o = make([], { originMono: -5_000 });
    await vi.advanceTimersByTimeAsync(700);
    o.choice(1, 'a', N1);
    await vi.advanceTimersByTimeAsync(1_300);
    expect(edge.state.requests[0]?.events.map((e) => e.t)).toEqual([5_000, 5_700]);
    expect(seen.ackedMono).toEqual([700]);
  });
});

describe('failures', () => {
  it('409 out_of_order: resends from ackSeq + 1 with the same events', async () => {
    const o = make();
    typeInto(o, ['a', 'ab', 'abc']);
    // The edge keeps seq 1 and 2 and answers 409 with ackSeq 2 (as after a gap in the stream).
    edge.state.acceptOnly = 2;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(edge.state.requests[0]?.events.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
    edge.state.acceptOnly = undefined;
    await vi.advanceTimersByTimeAsync(500);
    expect(edge.state.requests[1]?.events.map((e) => e.seq)).toEqual([3, 4]);
    expect(edge.state.requests[1]?.events).toEqual(edge.state.requests[0]?.events.slice(2));
    expect(edge.state.texts.get(2)).toBe('abc');
    expect(o.ackedSeq()).toBe(4);
  });

  it('resending a batch the edge already stored is idempotent (seq <= hw is skipped)', async () => {
    const o = make();
    typeInto(o, ['a', 'ab']);
    // The edge stores the batch but the answer is lost on the way back.
    edge.state.loseAnswer = true;
    await vi.advanceTimersByTimeAsync(2_000);
    edge.state.loseAnswer = false;
    expect(edge.state.hw).toBe(3);
    typeInto(o, ['abc']);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(edge.state.texts.get(2)).toBe('abc');
    expect(edge.state.stored.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
  });

  it('a network failure goes offline, keeps the events, backs off 1 → 10 s, and recovers', async () => {
    const o = make();
    edge.state.mode = { kind: 'network' };
    typeInto(o, ['a', 'ab']);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(seen.status).toEqual(['offline']);
    expect(OUTBOX.offlineMessage).toBe('Offline: your answers are kept on this device');
    const times: number[] = [];
    let n = edge.events.mock.calls.length;
    for (let ms = 0; ms < 60_000; ms += 100) {
      await vi.advanceTimersByTimeAsync(100);
      if (edge.events.mock.calls.length > n) {
        times.push(Date.now() - T0);
        n = edge.events.mock.calls.length;
      }
    }
    const gaps = times.map((t, k) => t - (k === 0 ? 2_000 : (times[k - 1] ?? 0)));
    // 1, 2, 4, 8, 10, 10 … seconds.
    expect(gaps.slice(0, 6)).toEqual([1_000, 2_000, 4_000, 8_000, 10_000, 10_000]);
    // Offline retries resend only the batch that may have arrived, never a growing one.
    for (const req of edge.state.requests) expect(req.events.map((e) => e.seq)).toEqual([1, 2, 3]);
    edge.state.mode = { kind: 'ok' };
    await vi.advanceTimersByTimeAsync(10_000);
    expect(seen.status.at(-1)).toBe('online');
    expect(edge.state.texts.get(2)).toBe('ab');
  });

  it('a 503 is offline too', async () => {
    const o = make();
    edge.state.mode = { kind: 'status', code: 'unavailable', status: 503 };
    o.choice(1, 'a', N1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(seen.status).toEqual(['offline']);
    expect(o.pending()).toBe(2);
  });

  it('a 429 waits for Retry-After', async () => {
    const o = make();
    edge.state.once = { kind: 'status', code: 'rate_limited', status: 429, retryAfterSeconds: 7 };
    o.choice(1, 'a', N1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(edge.events).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(edge.events).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(edge.events).toHaveBeenCalledTimes(2);
    expect(edge.state.choices.get(1)).toBe('a');
  });

  it('a Retry-After of 0 waits 1 s, and one of an hour 60 s', async () => {
    const o = make();
    const limited = { kind: 'status', code: 'rate_limited', status: 429 } as const;
    edge.state.once = { ...limited, retryAfterSeconds: 0 };
    o.choice(1, 'a', N1);
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.advanceTimersByTimeAsync(999);
    expect(edge.events).toHaveBeenCalledTimes(1);
    edge.state.once = { ...limited, retryAfterSeconds: 3_600 };
    await vi.advanceTimersByTimeAsync(1_001);
    expect(edge.events).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(55_000);
    expect(edge.events).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(edge.events.mock.calls.length).toBeGreaterThan(2);
    expect(edge.state.choices.get(1)).toBe('a');
  });

  it('a 400 drops the batch’s edits, reverts to the last good text, and does not loop (RT-13)', async () => {
    const o = make();
    typeInto(o, ['good']);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(edge.state.texts.get(2)).toBe('good');
    // The edge refuses the next batch (as if its maxChars were smaller than the client's).
    edge.state.once = { kind: 'status', code: 'bad_request', status: 400 };
    typeInto(o, ['good!', 'good!!']);
    o.signal({ sig: 'tab_hidden', item: 2, ms: 4_000 });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(seen.reverts).toEqual([{ item: 2, text: 'good' }]);
    await vi.advanceTimersByTimeAsync(20_000);
    // The signal of the refused batch is sent again; the edits are gone; nothing loops.
    const after = edge.state.requests.slice(2).flatMap((r) => r.events);
    expect(after.some((e) => e.kind === 'answer.text')).toBe(false);
    expect(after.filter((e) => e.kind === 'signal')).toHaveLength(1);
    expect(edge.state.texts.get(2)).toBe('good');
    expect(edge.events.mock.calls.length).toBeLessThanOrEqual(6);
    // Typing continues from the reverted text.
    expect(o.text(2, 'good?', MAX, N2)).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(edge.state.texts.get(2)).toBe('good?');
  });

  it('a 400 on a batch of signals only drops it (no loop)', async () => {
    const o = make();
    edge.state.mode = { kind: 'status', code: 'bad_request', status: 400 };
    o.signal({ sig: 'fullscreen_exit', item: 1 });
    await vi.advanceTimersByTimeAsync(25_000);
    // The first send and the heartbeat batches each fail once; nothing is retried forever.
    expect(o.pending()).toBe(0);
    expect(seen.ends).toEqual([]);
  });

  it('410 closed ends the stream as "closed"; 401 superseded ends it as "superseded"', async () => {
    let o = make();
    edge.state.mode = { kind: 'status', code: 'closed', status: 410 };
    o.choice(1, 'a', N1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(seen.ends).toEqual(['closed']);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(edge.events).toHaveBeenCalledTimes(1);
    o.stop();

    edge = fakeEdge();
    seen.ends = [];
    o = make();
    edge.state.mode = { kind: 'status', code: 'superseded', status: 401 };
    o.choice(1, 'a', N1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(seen.ends).toEqual(['superseded']);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(edge.events).toHaveBeenCalledTimes(1);
    await expect(o.flush()).resolves.toBe(false);
  });

  it('W2-9: edits and signals older than 10 minutes are sent as typed, each with its own t', async () => {
    const o = make();
    edge.state.mode = { kind: 'network' };
    let value = '';
    // Two minutes of typing (then the pause ends it), with a signal in between; the outage lasts 13 minutes.
    for (let k = 0; k < 120; k += 1) {
      value += String.fromCharCode(97 + (k % 26));
      expect(o.text(2, value, MAX, N2)).toBe(true);
      if (k === 60) o.signal({ sig: 'paste', item: 2, len: 12 });
      await vi.advanceTimersByTimeAsync(1_000);
    }
    const queued = o.tail().events;
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    // Nothing was rewritten or dropped while it waited.
    expect(o.tail().events.slice(0, queued.length)).toEqual(queued);
    edge.state.mode = { kind: 'ok' };
    await vi.advanceTimersByTimeAsync(30_000);
    expect(o.pending()).toBeLessThanOrEqual(1); // at most a heartbeat queued since the last tick
    expect(edge.state.texts.get(2)).toBe(value);
    const edits = edge.state.stored.filter((e) => e.kind === 'answer.text');
    expect(edits.map((e) => e.t)).toEqual(Array.from({ length: 120 }, (_, k) => k * 1_000));
    expect(edge.state.stored.filter((e) => e.kind === 'signal')).toEqual([
      expect.objectContaining({ sig: 'paste', item: 2, len: 12, t: 60_000 }),
    ]);
    expect(edge.state.stored.map((e) => e.seq)).toEqual(edge.state.stored.map((_, k) => k + 1));
  });
});

describe('M3a: the end of a stream (W2-6)', () => {
  it('409 stream_closed ends the stream once; the tail starts behind what the edge kept', async () => {
    const o = make();
    typeInto(o, ['a', 'ab', 'abc']);
    edge.state.once = {
      kind: 'status',
      code: 'stream_closed',
      status: 409,
      ackSeq: 2,
      streamId: STREAM,
    };
    const done = o.flush();
    await vi.advanceTimersByTimeAsync(10);
    await expect(done).resolves.toBe(false);
    expect(seen.ends).toEqual(['stream_closed']);
    const sent = edge.state.requests[0]?.events ?? [];
    expect(o.tail()).toEqual({ streamId: STREAM, events: sent.slice(2) });
    // Nothing more is sent, queued or stored.
    const syncs = device.syncs.length;
    expect(o.text(2, 'abcd', MAX, N2)).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(edge.events).toHaveBeenCalledTimes(1);
    expect(device.syncs).toHaveLength(syncs);
    expect(seen.ends).toHaveLength(1);
  });

  it('409 suspended ends the stream once, with everything unacknowledged in its tail', async () => {
    const o = make();
    typeInto(o, ['a']);
    edge.state.mode = { kind: 'status', code: 'suspended', status: 409 };
    await vi.advanceTimersByTimeAsync(30_000);
    expect(edge.events).toHaveBeenCalledTimes(1);
    expect(seen.ends).toEqual(['suspended']);
    expect(o.tail().events.map((e) => e.seq)).toEqual([1, 2]);
  });
});

describe('a stream that stopped sending (C4b security 3)', () => {
  const paste = (len: number) => ({ sig: 'paste', item: 2, len }) as const;

  it.each([
    ['halt', async (o: Outbox) => o.halt()],
    ['a hand-over', async (o: Outbox) => void (await o.handOver())],
    [
      'stream_closed',
      async (o: Outbox) => {
        const closed = { code: 'stream_closed', status: 409, ackSeq: 0, streamId: STREAM };
        edge.state.once = { kind: 'status', ...closed };
        void o.flush();
        await vi.advanceTimersByTimeAsync(10);
      },
    ],
  ])(
    'after %s it queues and stores signals behind its tail, takes no edit, sends nothing',
    async (_l, end) => {
      const o = make();
      typeInto(o, ['a']);
      await end(o);
      const sent = edge.events.mock.calls.length;
      o.signal(paste(7));
      expect(o.text(2, 'ab', MAX, N2)).toBe(false);
      o.choice(1, 'a', N1);
      o.finish(STREAM);
      await vi.advanceTimersByTimeAsync(30_000);
      const { events } = o.tail();
      expect(events.map((e) => [e.seq, e.kind])).toEqual([
        [1, 'heartbeat'],
        [2, 'answer.text'],
        [3, 'signal'],
      ]);
      expect(device.streams.get(STREAM)).toEqual(events);
      expect(o.held()).toMatchObject([{ kind: 'signal', signal: paste(7) }]);
      expect(edge.events).toHaveBeenCalledTimes(sent);
    },
  );

  it('what a carry delivered leaves its tail, and the numbers go on from there', () => {
    const o = make();
    typeInto(o, ['a', 'ab']);
    o.halt();
    o.signal(paste(7));
    o.delivered(3);
    expect(o.tail().events.map((e) => [e.seq, e.kind])).toEqual([[4, 'signal']]);
    // An answer that counts more than there is changes nothing.
    o.delivered(5);
    expect(o.tail().events).toHaveLength(1);
    o.delivered(4);
    o.signal(paste(8));
    expect(o.tail().events).toMatchObject([{ seq: 5, len: 8 }]);
    expect(o.held()).toHaveLength(1);
  });

  it('once stopped for good (superseded, the page is gone) it queues and stores nothing', async () => {
    const o = make();
    o.stop();
    const syncs = device.syncs.length;
    o.signal(paste(7));
    expect(device.syncs).toHaveLength(syncs);
    expect(o.held()).toEqual([]);
    const other = make();
    edge.state.once = { kind: 'status', code: 'superseded', status: 401 };
    void other.flush();
    await vi.advanceTimersByTimeAsync(10);
    other.signal(paste(7));
    expect(other.held()).toEqual([]);
  });
});

describe('an answer that does not fit this stream (C4b security 4)', () => {
  const OTHER = '99999999-2222-4222-8222-222222222222';
  const ack = (ackSeq: number, streamId = STREAM) => ({
    ok: true as const,
    value: {
      ackSeq,
      ...ackFields(streamId),
      serverNow: new Date(Date.now()).toISOString(),
      deadlineAt: new Date(DEADLINE).toISOString(),
      state: 'in_progress' as const,
    },
  });
  const conflict = (code: 'out_of_order' | 'stream_closed', ackSeq: number, streamId?: string) => ({
    ok: false as const,
    code,
    status: 409,
    ackSeq,
    ...(streamId === undefined ? {} : { streamId }),
  });
  it.each([
    ['an ack of another stream', () => ack(2, OTHER)],
    ['an ack above the highest seq sent', () => ack(3)],
    ['out_of_order above it', () => conflict('out_of_order', 3)],
    ['stream_closed above it', () => conflict('stream_closed', 3, STREAM)],
    ['stream_closed of another stream', () => conflict('stream_closed', 1, OTHER)],
  ])('%s is no answer: nothing leaves the queue, and the batch is sent again', async (_l, res) => {
    const o = make();
    typeInto(o, ['kept']);
    edge.events.mockImplementationOnce(async () => {
      typeInto(o, ['kept, and unsent']); // seq 3 is queued, not sent
      return res();
    });
    await vi.advanceTimersByTimeAsync(2_100);
    expect(edge.events).toHaveBeenCalledTimes(1);
    expect(o.tail().events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(o.ackedSeq()).toBe(0);
    expect(seen.acks).toEqual([]);
    expect(seen.ends).toEqual([]);
    expect(seen.status).toEqual(['offline']);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(edge.state.texts.get(2)).toBe('kept, and unsent');
    expect(o.pending()).toBe(0);
  });
});

describe('M3a: the copy on the device (A-12, W2-10)', () => {
  it('every queued event is stored with the seq the edge will see; an acknowledged one goes', async () => {
    const o = make();
    typeInto(o, ['a', 'ab']);
    o.signal({ sig: 'paste', item: 2, len: 3 });
    await o.stored();
    expect(device.streams.get(STREAM)?.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
    expect(device.streams.get(STREAM)).toEqual(o.tail().events);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(edge.state.stored).toEqual(device.syncs[3]?.events);
    expect(device.streams.get(STREAM)).toEqual([]);
  });

  it('a dropped or renumbered event changes in the stored copy in the same step, as a new object', async () => {
    const o = make();
    edge.state.refuseItems.add(2);
    typeInto(o, ['a']);
    void o.flush();
    // In flight: an edit built on the refused one, then a signal behind it.
    typeInto(o, ['ab']);
    o.signal({ sig: 'paste', item: 2, len: 3 });
    const before = o.tail().events.at(-1);
    await vi.advanceTimersByTimeAsync(10);
    expect(seen.reverts).toEqual([{ item: 2, text: '' }]);
    await o.stored();
    expect(o.tail().events).toEqual([expect.objectContaining({ seq: 3, kind: 'signal' })]);
    expect(device.streams.get(STREAM)).toEqual(o.tail().events);
    expect(before?.seq).toBe(4);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(edge.state.stored.map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it('a refused batch (400) leaves the stored copy contiguous from the first unacknowledged event', async () => {
    const o = make();
    typeInto(o, ['a']);
    o.signal({ sig: 'paste', item: 2, len: 3 });
    edge.state.once = { kind: 'status', code: 'bad_request', status: 400 };
    void o.flush();
    await vi.advanceTimersByTimeAsync(10);
    expect(o.tail().events).toEqual([expect.objectContaining({ seq: 1, kind: 'signal' })]);
    expect(device.streams.get(STREAM)).toEqual(o.tail().events);
  });

  it('a batch waits until its events are stored', async () => {
    const o = make();
    let release = () => {};
    device.hold = new Promise((resolve) => {
      release = resolve;
    });
    typeInto(o, ['a']);
    void o.flush();
    await vi.advanceTimersByTimeAsync(900);
    expect(edge.events).not.toHaveBeenCalled();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(edge.events).toHaveBeenCalledTimes(1);
  });

  it('it waits at most 1 s: a slow device never holds an answer back', async () => {
    const o = make();
    let release = () => {};
    device.hold = new Promise((resolve) => {
      release = resolve;
    });
    typeInto(o, ['a']);
    void o.flush();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(edge.events).toHaveBeenCalledTimes(1);
    expect(edge.state.texts.get(2)).toBe('a');
    release();
    typeInto(o, ['ab']);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(edge.state.texts.get(2)).toBe('ab');
  });

  it('an outbox stopped while it waits sends nothing, and never stores again (a superseded page)', async () => {
    const o = make();
    let release = () => {};
    device.hold = new Promise((resolve) => {
      release = resolve;
    });
    typeInto(o, ['a']);
    void o.flush();
    await vi.advanceTimersByTimeAsync(100);
    o.stop();
    release();
    const syncs = device.syncs.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(edge.events).not.toHaveBeenCalled();
    expect(device.syncs).toHaveLength(syncs);
    expect(o.tail().events.map((e) => e.seq)).toEqual([1, 2]);
  });
});

describe('FX-8: every edit the edge refuses on the live stream is counted once', () => {
  const run = async (o: Outbox) => {
    const done = o.flush();
    await vi.advanceTimersByTimeAsync(300);
    return done;
  };

  it('those an ack lists, before the flush that waited for it is over; an applied edit and a signal are none', async () => {
    const o = make();
    edge.state.refuseItems.add(2);
    o.choice(1, 'a', N1);
    o.signal({ sig: 'tab_hidden', item: 2, ms: 4_000 });
    typeInto(o, ['x', 'xy']);
    const done = o.flush().then(() => seen.lost.length);
    await vi.advanceTimersByTimeAsync(300);
    expect(await done).toBe(1);
    expect(seen.lost).toEqual([2]);
    edge.state.refuseItems.clear();
    typeInto(o, ['kept']);
    await run(o);
    expect(edge.state.texts.get(2)).toBe('kept');
    expect(seen.lost).toEqual([2]);
  });

  it('and those built on them that never left this page', async () => {
    const o = make();
    edge.state.refuseItems.add(2);
    typeInto(o, ['a']);
    const first = o.flush();
    typeInto(o, ['ab', 'abc']);
    o.choice(1, 'a', N1);
    await vi.advanceTimersByTimeAsync(300);
    await first;
    await run(o);
    expect(edge.state.choices.get(1)).toBe('a');
    expect(seen.lost).toEqual([3]);
  });

  it('a batch sent again after a lost answer, or after a gap, counts them no second time', async () => {
    const o = make();
    edge.state.refuseItems.add(2);
    typeInto(o, ['one']);
    edge.state.loseAnswer = true;
    await vi.advanceTimersByTimeAsync(4_000);
    expect(edge.state.requests.length).toBeGreaterThan(1);
    expect(seen.lost).toEqual([]);
    edge.state.loseAnswer = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(seen.lost).toEqual([1]);

    edge.state.acceptOnly = o.ackedSeq() + 1;
    typeInto(o, ['two']);
    o.choice(1, 'a', N1);
    void o.flush();
    await vi.advanceTimersByTimeAsync(300);
    edge.state.acceptOnly = undefined;
    await vi.advanceTimersByTimeAsync(3_000);
    expect(edge.state.choices.get(1)).toBe('a');
    expect(seen.lost).toEqual([1, 1]);
  });

  it('those of a batch refused whole (400), with the later ones of their items', async () => {
    const o = make();
    edge.state.once = { kind: 'status', code: 'bad_request', status: 400 };
    typeInto(o, ['a', 'ab']);
    o.signal({ sig: 'tab_hidden', item: 2, ms: 4_000 });
    const first = o.flush();
    typeInto(o, ['abc']);
    o.choice(1, 'a', N1);
    await vi.advanceTimersByTimeAsync(10);
    void first;
    await vi.advanceTimersByTimeAsync(4_000);
    expect(seen.lost).toEqual([3]);
    expect(edge.state.choices.get(1)).toBe('a');
  });

  // The ack that listed them was lost, and an outage ended the stream before they were sent again (W2-6).
  it('those a closed stream lists that this page still waits for, and none it was told before', async () => {
    const o = make();
    edge.state.refuseItems.add(1);
    o.choice(1, 'a', N1);
    await run(o);
    expect(seen.lost).toEqual([1]);
    edge.state.refuseItems.clear();
    typeInto(o, ['a', 'ab', 'abc']); // 3 to 5
    edge.state.once = {
      kind: 'status',
      code: 'stream_closed',
      status: 409,
      ackSeq: 4,
      streamId: STREAM,
      refusedSeqs: [2, 4],
    };
    await run(o);
    expect(seen.lost).toEqual([1, 1]);
    expect(seen.ends).toEqual(['stream_closed']);
    expect(o.tail().events.map((e) => e.seq)).toEqual([5]);
  });

  it('a refused batch without an edit loses nothing', async () => {
    const o = make();
    edge.state.once = { kind: 'status', code: 'bad_request', status: 400 };
    o.signal({ sig: 'tab_hidden', item: 2, ms: 4_000 });
    await vi.advanceTimersByTimeAsync(4_000);
    expect(seen.lost).toEqual([]);
  });
});

describe('package v2 (AT-M1-32; R5-20, R5-45, R5-59 d, R5-66 f)', () => {
  const SECTION = '44444444-4444-4444-8444-444444444444';

  it('refusedSeqs are acknowledged (they leave the queue and flush resolves)', async () => {
    const o = make();
    edge.state.refuseItems.add(1);
    o.choice(1, 'a', N1);
    typeInto(o, ['x']);
    const done = o.flush();
    await vi.advanceTimersByTimeAsync(10);
    await expect(done).resolves.toBe(true);
    expect(o.ackedSeq()).toBe(3);
    expect(o.pending()).toBe(0);
    expect(edge.state.choices.get(1)).toBeUndefined();
    expect(edge.state.texts.get(2)).toBe('x');
    // It never loops: nothing is sent again.
    await vi.advanceTimersByTimeAsync(5_000);
    const resent = edge.state.requests.flatMap((r) => r.events).filter((e) => e.seq === 2);
    expect(resent).toHaveLength(1);
  });

  it('a refused answer is reverted to what the edge kept, so the screen never shows a lost answer', async () => {
    const o = make([[2, 'kept']]);
    edge.state.texts.set(2, 'kept');
    o.choice(1, 'b', N1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(edge.state.choices.get(1)).toBe('b');
    edge.state.refuseItems.add(1).add(2);
    o.choice(1, 'a', N1);
    typeInto(o, ['kept!', 'kept!!']);
    const done = o.flush();
    // The last batch went out at the tick just now: the next one waits for the 250 ms gap.
    await vi.advanceTimersByTimeAsync(300);
    await expect(done).resolves.toBe(true);
    expect(seen.reverts).toEqual(
      expect.arrayContaining([
        { item: 1, choice: 'b' },
        { item: 2, text: 'kept' },
      ]),
    );
    expect(seen.reverts).toHaveLength(2);
    // Later edits start from the reverted values.
    edge.state.refuseItems.clear();
    typeInto(o, ['kept?']);
    const again = o.flush();
    await vi.advanceTimersByTimeAsync(300);
    await expect(again).resolves.toBe(true);
    expect(edge.state.texts.get(2)).toBe('kept?');
  });

  it('a refusal drops the unsent edits of that item queued behind it', async () => {
    const o = make();
    edge.state.refuseItems.add(2);
    typeInto(o, ['a']);
    // The batch with seq 1 is in flight when more is typed.
    const first = o.flush();
    typeInto(o, ['ab', 'abc']);
    await vi.advanceTimersByTimeAsync(10);
    await expect(first).resolves.toBe(true);
    expect(seen.reverts).toEqual([{ item: 2, text: '' }]);
    await vi.advanceTimersByTimeAsync(5_000);
    const texts = edge.state.requests
      .flatMap((r) => r.events)
      .filter((e) => e.kind === 'answer.text');
    expect(texts).toHaveLength(1);
  });

  it('R5-68 e: a 409 gap body listing a refused seq reverts that answer, as an ack would', async () => {
    const o = make();
    o.choice(1, 'b', N1);
    const first = o.flush();
    await vi.advanceTimersByTimeAsync(10);
    await expect(first).resolves.toBe(true);
    edge.state.refuseItems.add(1);
    o.choice(1, 'a', N1);
    typeInto(o, ['x']);
    // The edge keeps seq 3 (the choice, refused) and stops at a gap before seq 4.
    edge.state.acceptOnly = 3;
    const done = o.flush();
    await vi.advanceTimersByTimeAsync(300);
    expect(edge.state.requests[1]?.events.map((e) => e.seq)).toEqual([3, 4]);
    expect(seen.reverts).toEqual([{ item: 1, choice: 'b' }]);
    edge.state.acceptOnly = undefined;
    await vi.advanceTimersByTimeAsync(500);
    await expect(done).resolves.toBe(true);
    expect(edge.state.texts.get(2)).toBe('x');
    // Later choices start from what the edge kept.
    edge.state.refuseItems.clear();
    o.choice(1, 'a', N1);
    const again = o.flush();
    await vi.advanceTimersByTimeAsync(300);
    await expect(again).resolves.toBe(true);
    expect(edge.state.choices.get(1)).toBe('a');
  });

  it('R5-68 e: a resend after a lost ack whose ack lists the refused seq reverts it', async () => {
    const o = make([[2, 'kept']]);
    edge.state.texts.set(2, 'kept');
    edge.state.refuseItems.add(2);
    typeInto(o, ['kept!']);
    // The edge stores seq 2 as refused, but its ack is lost on the way back.
    edge.state.loseAnswer = true;
    await vi.advanceTimersByTimeAsync(2_000);
    edge.state.loseAnswer = false;
    expect(edge.state.refused.has(2)).toBe(true);
    expect(seen.reverts).toEqual([]);
    // The resend (seq <= hw) is acknowledged with seq 2 listed again: the screen goes back to what the edge kept.
    await vi.advanceTimersByTimeAsync(1_500);
    expect(o.ackedSeq()).toBe(2);
    expect(seen.reverts).toEqual([{ item: 2, text: 'kept' }]);
    expect(edge.state.texts.get(2)).toBe('kept');
  });

  it('enqueuedSeq is the highest seq an item GET has to wait for (a heartbeat behind it does not count)', async () => {
    const o = make();
    // Only the stream's first heartbeat is queued: a GET sent now waits for nothing.
    expect(o.pending()).toBe(1);
    expect(o.enqueuedSeq()).toBe(0);
    typeInto(o, ['a', 'ab']);
    o.signal({ sig: 'tab_hidden', item: 2, ms: 3_000 });
    expect(o.enqueuedSeq()).toBe(4);
    const done = o.flush();
    await vi.advanceTimersByTimeAsync(10);
    await expect(done).resolves.toBe(true);
    expect(o.enqueuedSeq()).toBe(4);
    expect(o.ackedSeq()).toBe(4);
    typeInto(o, ['abc']);
    expect(o.enqueuedSeq()).toBe(5);
  });

  it('section.finish is queued as an event with the section id', async () => {
    const o = make();
    o.finish(SECTION);
    const done = o.flush();
    await vi.advanceTimersByTimeAsync(10);
    await expect(done).resolves.toBe(true);
    expect(edge.state.stored).toEqual([
      expect.objectContaining({ seq: 1, kind: 'heartbeat' }),
      expect.objectContaining({ seq: 2, kind: 'section.finish', sectionId: SECTION }),
    ]);
  });

  it('R5-68 b: handOver stops the stream and gives its unsent signals and section.finish with their raise time', async () => {
    const o = make();
    typeInto(o, ['a']);
    await vi.advanceTimersByTimeAsync(2_500);
    expect(edge.state.hw).toBe(2);
    o.signal({ sig: 'tab_hidden', item: 2, ms: 3_000 });
    o.finish(SECTION);
    // An answer edit is not handed over: the new view carries what the edge kept.
    o.choice(1, 'a', N1);
    const held = await o.handOver();
    expect(held).toEqual([
      { kind: 'signal', signal: { sig: 'tab_hidden', item: 2, ms: 3_000 }, raisedAt: 2_500 },
      { kind: 'section.finish', sectionId: SECTION, raisedAt: 2_500 },
    ]);
    // The old stream sends nothing more.
    const sent = edge.state.requests.length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(edge.state.requests.length).toBe(sent);
    expect(await o.flush()).toBe(false);

    // The next stream (same origin) sends them first, each with the t of the moment it was raised.
    const next = fakeEdge();
    const STREAM_2 = '33333333-3333-4333-8333-333333333333';
    const o2 = createOutbox({
      api: { events: next.events },
      sessionToken: 'fakeSessionHead.fakeSessionBody.fakeSessionSig',
      streamId: STREAM_2,
      heartbeatSeconds: 10,
      texts: new Map(),
      choices: new Map(),
      originMono: 0,
      held,
      buffer: device,
      monoNow: () => Date.now() - T0,
      wallNow: () => Date.now(),
      on: {
        status: () => undefined,
        revert: () => undefined,
        lost: () => undefined,
        ack: () => undefined,
        end: () => undefined,
      },
    });
    try {
      o2.signal({ sig: 'fullscreen_exit', item: 2 });
      const done = o2.flush();
      await vi.advanceTimersByTimeAsync(10);
      await expect(done).resolves.toBe(true);
      expect(next.state.requests[0]?.streamId).toBe(STREAM_2);
      expect(next.state.stored).toEqual([
        { seq: 1, t: 2_500, kind: 'signal', sig: 'tab_hidden', item: 2, ms: 3_000 },
        { seq: 2, t: 2_500, kind: 'section.finish', sectionId: SECTION },
        // W2-13: the held events have earlier stamps, so the stream's first heartbeat comes after them.
        { seq: 3, t: 7_500, kind: 'heartbeat' },
        { seq: 4, t: 7_500, kind: 'signal', sig: 'fullscreen_exit', item: 2 },
      ]);
    } finally {
      o2.stop();
    }
  });

  it('R5-68 b: handOver waits for the batch in flight; a signal it delivered is not handed over again', async () => {
    const o = make();
    o.signal({ sig: 'tab_hidden', item: 2, ms: 3_000 });
    void o.flush();
    const held = o.handOver();
    await vi.advanceTimersByTimeAsync(10);
    await expect(held).resolves.toEqual([]);
    expect(edge.state.stored.filter((e) => e.kind === 'signal')).toHaveLength(1);
  });

  it('R5-68 b: a batch the edge never got is retried on the old stream, then handed over (never dropped)', async () => {
    const o = make();
    edge.state.mode = { kind: 'network' };
    o.signal({ sig: 'tab_hidden', item: 2, ms: 3_000 });
    void o.flush();
    const held = o.handOver();
    // The batch in flight fails, then three more tries with the same seq (1, 2, 4 s apart).
    await vi.advanceTimersByTimeAsync(7_100);
    await expect(held).resolves.toEqual([
      { kind: 'signal', signal: { sig: 'tab_hidden', item: 2, ms: 3_000 }, raisedAt: 0 },
    ]);
    expect(edge.state.requests.map((r) => r.events.map((e) => e.seq))).toEqual([
      [1, 2],
      [1, 2],
      [1, 2],
      [1, 2],
    ]);
    expect(edge.state.requests.every((r) => r.streamId === STREAM)).toBe(true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(edge.state.requests).toHaveLength(4);
  });

  it('R5-68 b: a batch the edge stored whose answer was lost is resent on the old stream, never handed over', async () => {
    const o = make();
    edge.state.loseAnswer = true;
    o.signal({ sig: 'tab_hidden', item: 2, ms: 3_000 });
    o.finish(SECTION);
    void o.flush();
    const held = o.handOver();
    await vi.advanceTimersByTimeAsync(10);
    expect(edge.state.hw).toBe(3);
    edge.state.loseAnswer = false;
    await vi.advanceTimersByTimeAsync(1_100);
    // The resend carries the same seqs and contents; the edge skips them (seq <= hw) and acknowledges.
    expect(edge.state.requests[1]?.events).toEqual(edge.state.requests[0]?.events);
    await expect(held).resolves.toEqual([]);
    expect(edge.state.stored).toHaveLength(3);
  });

  it('W2-9: a section.finish that waited more than 10 minutes is sent once, behind the edits before it', async () => {
    const o = make();
    edge.state.mode = { kind: 'network' };
    o.choice(1, 'a', N1);
    // The first batch (the choice) may have arrived and is retried alone; the finish stays unsent behind it.
    await vi.advanceTimersByTimeAsync(2_000);
    typeInto(o, ['a']);
    o.finish(SECTION);
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    edge.state.mode = { kind: 'ok' };
    await vi.advanceTimersByTimeAsync(30_000);
    const kinds = edge.state.stored.map((e) => e.kind).filter((k) => k !== 'heartbeat');
    expect(kinds).toEqual(['answer.choice', 'answer.text', 'section.finish']);
    expect(edge.state.texts.get(2)).toBe('a');
  });
});
