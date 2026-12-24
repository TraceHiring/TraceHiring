// Recovery (A-7, A-13, W2-6 to W2-8; E2, E9, E19; the client half of AT-M3a-31) over a fake edge and the real buffer.
import 'fake-indexeddb/auto';
import type { ClientEventV3, EventBatchReqV3 } from '@trace/shared/contracts/candidate';
import fc from 'fast-check';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiFailure } from '../api';
import { RECEIPT, SESSION_ID } from '../fixtures.test-helpers';
import { log } from '../log';
import { spliceOf } from '../test/splice';
import { createFakeEdge, nonceOf, type FakeEdge } from './fake-edge.test-helpers';
import { recover } from './recover';
import { openBuffer } from './session-buffer';
import { afterMs, never, slowFactory } from './slow-store.test-helpers';
import type { Attached, Recovered, SessionBuffer, StreamTail } from './types';

const MIN = 60_000;
const START = Date.parse('2026-12-22T06:00:00.000Z');

/** Storage and WebCrypto calls under way. They run in real time, so the fake clock stands still for them. */
let device = { busy: 0 };
const watchDevice = (): void => {
  // A new count for each test: a call the test before left behind ends on its own count.
  const mine = { busy: 0 };
  device = mine;
  for (const name of ['encrypt', 'decrypt', 'importKey'] as const) {
    const real = crypto.subtle[name].bind(crypto.subtle) as (...args: unknown[]) => Promise<never>;
    vi.spyOn(crypto.subtle, name).mockImplementation((...args: unknown[]) => {
      mine.busy += 1;
      return real(...args).finally(() => (mine.busy -= 1));
    });
  }
  const openReal = Reflect.get(IDBFactory.prototype, 'open') as (
    ...args: unknown[]
  ) => IDBOpenDBRequest;
  vi.spyOn(IDBFactory.prototype, 'open').mockImplementation(function (
    this: IDBFactory,
    ...args: unknown[]
  ) {
    const request = openReal.apply(this, args);
    mine.busy += 1;
    for (const end of ['success', 'error']) request.addEventListener(end, () => (mine.busy -= 1));
    return request;
  });
  const transaction = Reflect.get(IDBDatabase.prototype, 'transaction') as (
    ...args: unknown[]
  ) => IDBTransaction;
  vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
    this: IDBDatabase,
    ...args: unknown[]
  ) {
    const tx = transaction.apply(this, args);
    mine.busy += 1;
    for (const end of ['complete', 'abort']) tx.addEventListener(end, () => (mine.busy -= 1));
    return tx;
  });
};
const idle = async (): Promise<void> => {
  do {
    for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r));
  } while (device.busy > 0);
};

/** Runs the fake clock until `work` settles. */
const settle = async <T>(work: Promise<T>): Promise<T> => {
  let over = false;
  const mark = () => {
    over = true;
  };
  work.then(mark, mark);
  for (let k = 0; k < 100_000; k += 1) {
    await idle();
    if (over) return work;
    await vi.advanceTimersByTimeAsync(50);
  }
  throw new Error('never settled');
};

/** What the device holds, once it could be read. */
const held = async (buffer: SessionBuffer): Promise<StreamTail[]> => {
  const tails = await buffer.stored();
  if (tails === null) throw new Error('could not be read');
  return tails;
};

/** One loaded page of the app: its stream, a list of unacknowledged events, and the device's buffer. */
class Page {
  streamId = '';
  events: ClientEventV3[] = [];
  acked = 0;
  seq = 0;
  /** The highest `seq` that ever left the device: what the outbox may no longer renumber. */
  sent = 0;
  text = '';
  choice: string | null = null;
  tMaxAcked = 0;
  readonly origin = performance.now();
  buffer: SessionBuffer;

  constructor(
    readonly edge: FakeEdge,
    readonly token = edge.token(),
  ) {
    this.buffer = openBuffer({ api: edge.api, sessionToken: token, sessionId: SESSION_ID });
  }

  now(): number {
    return performance.now() - this.origin;
  }

  recover(over: Partial<Parameters<typeof recover>[0]> = {}): Promise<Recovered> {
    return recover({
      api: this.edge.api,
      sessionToken: this.token,
      attached: null,
      buffer: () => this.buffer,
      memory: this.events.length === 0 ? [] : [{ streamId: this.streamId, events: this.events }],
      mayRun: () => true,
      ...over,
    });
  }

  /** Shows a live view and opens its stream, first event a heartbeat (W2-13). */
  open(got: Recovered): void {
    if (got.kind !== 'live') throw new Error(`not live: ${got.kind}`);
    this.streamId = got.view.streamId;
    this.events = [];
    this.acked = 0;
    this.seq = 0;
    this.sent = 0;
    this.tMaxAcked = got.sentAtMono - this.origin;
    this.text = '';
    this.choice = null;
    for (const a of got.view.answers) {
      if ('text' in a) this.text = a.text;
      else this.choice = a.choice;
    }
    // The page asks for its items, or no answer to them is taken.
    for (const position of [1, 2]) void this.edge.api.item(this.token, position);
    this.push({ kind: 'heartbeat' });
  }

  push(body: Record<string, unknown>): void {
    this.seq += 1;
    this.events = [
      ...this.events,
      { seq: this.seq, t: Math.round(this.now()), ...body } as ClientEventV3,
    ];
    void this.buffer.sync({ streamId: this.streamId, events: this.events });
  }

  type(next: string): void {
    this.push({ kind: 'answer.text', item: 2, ...spliceOf(this.text, next), n: nonceOf(2) });
    this.text = next;
  }

  choose(option: string | null): void {
    this.push({ kind: 'answer.choice', item: 1, option, n: nonceOf(1) });
    this.choice = option;
  }

  /** One batch as the outbox sends it. */
  async send(): Promise<'ok' | ApiFailure['code']> {
    const events = this.events.slice(0, 100);
    if (events.length === 0) return 'ok';
    this.sent = Math.max(this.sent, events.at(-1)?.seq ?? 0);
    const res = await this.edge.api.events(this.token, { streamId: this.streamId, events });
    if (!res.ok) return res.code;
    this.acked = res.value.ackSeq;
    this.tMaxAcked = Math.max(this.tMaxAcked, events.at(-1)?.t ?? 0);
    this.events = this.events.filter((e) => e.seq > this.acked);
    void this.buffer.sync({ streamId: this.streamId, events: this.events });
    return 'ok';
  }

  /** Waits out the edge's limit, which a recovery just before may have used up, as the outbox does. */
  async sendAsOutbox(): Promise<'ok' | ApiFailure['code']> {
    const code = await this.send();
    if (code !== 'rate_limited') return code;
    await pass(1_000);
    return this.send();
  }

  paused(): boolean {
    return this.now() > this.tMaxAcked + 2 * MIN;
  }

  /** The page dies: what was typed and stored stays on the device. */
  async kill(): Promise<void> {
    await settle(this.buffer.stored());
    this.buffer.close();
  }
}

const firstPage = async (edge: FakeEdge): Promise<Page> => {
  const page = new Page(edge);
  page.open(await settle(page.recover()));
  await settle(page.buffer.stored());
  return page;
};

const carries = (edge: FakeEdge) =>
  edge.calls.flatMap((c) =>
    c.route === 'events' && c.body.origin !== undefined ? [{ at: c.at, body: c.body }] : [],
  );
const routes = (edge: FakeEdge) => edge.calls.map((c) => c.route);
const streamsOf = (edge: FakeEdge) => carries(edge).map((c) => c.body.origin?.streamId);
const pass = async (ms: number): Promise<void> => {
  await idle();
  await vi.advanceTimersByTimeAsync(ms);
};

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'],
    now: START,
  });
  watchDevice();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('nothing to carry', () => {
  it('attaches once and gives that view with its clock and send time', async () => {
    const edge = createFakeEdge();
    const page = new Page(edge);
    await pass(500);
    const onCarrying = vi.fn();
    const got = await settle(page.recover({ onCarrying }));
    expect(got).toMatchObject({ kind: 'live', refused: 0, sentAtMono: 500, offsetMs: 0 });
    expect(routes(edge).filter((r) => r === 'attach')).toHaveLength(1);
    expect(onCarrying).not.toHaveBeenCalled();
  });

  it('uses the attach the caller made', async () => {
    const edge = createFakeEdge();
    const res = await edge.api.attach(edge.token());
    if (!res.ok) throw new Error('attach');
    const attached: Attached = { answer: res.value, offsetMs: 41, sentAtMono: 7 };
    const got = await settle(new Page(edge).recover({ attached }));
    expect(got).toMatchObject({ kind: 'live', offsetMs: 41, sentAtMono: 7 });
    expect(routes(edge).filter((r) => r === 'attach')).toHaveLength(1);
  });

  it('gives the buffer the key of the answer, or lets it post its own', async () => {
    const edge = createFakeEdge();
    const page = await firstPage(edge);
    expect(edge.key()).toBeDefined();
    expect(page.buffer.status()).toBe('saving');
    const second = new Page(edge);
    await settle(second.recover());
    expect(second.buffer.status()).toBe('saving');
    expect(routes(edge).filter((r) => r === 'bufferKey')).toHaveLength(1);
  });
});

describe('carrying (W2-8)', () => {
  it('after a reload: attach, carry, attach, and the view holds what was typed', async () => {
    const edge = createFakeEdge();
    const page = await firstPage(edge);
    page.type('first words');
    expect(await page.send()).toBe('ok');
    edge.offline = true;
    page.type('first words and more');
    page.choose('b');
    await page.kill();
    edge.offline = false;
    edge.calls.length = 0;

    const again = new Page(edge);
    const onCarrying = vi.fn();
    const got = await settle(again.recover({ onCarrying }));
    expect(routes(edge)).toEqual(['attach', 'events', 'attach']);
    expect(onCarrying).toHaveBeenCalledTimes(1);
    const carry = carries(edge)[0]?.body;
    expect(carry?.origin).toEqual({ streamId: page.streamId });
    expect(carry?.streamId).not.toBe(page.streamId);
    again.open(got);
    expect(again.text).toBe('first words and more');
    expect(again.choice).toBe('b');
    expect((await settle(held(again.buffer))).map((t) => t.streamId)).not.toContain(page.streamId);
  });

  it('after a new login on the same device', async () => {
    const edge = createFakeEdge();
    const page = await firstPage(edge);
    page.type('typed before the power cut');
    await page.kill();
    await pass(10 * MIN);
    const start = edge.start();
    if (!('view' in start)) throw new Error('start');
    const again = new Page(edge, start.sessionToken);
    const attached: Attached = {
      answer: {
        view: start.view,
        ...(start.bufferKey === undefined ? {} : { bufferKey: start.bufferKey }),
      },
      offsetMs: 0,
      sentAtMono: performance.now(),
    };
    again.open(await settle(again.recover({ attached })));
    expect(again.text).toBe('typed before the power cut');
  });

  it('on the open page: carries memory even if the device stored nothing', async () => {
    const edge = createFakeEdge();
    vi.stubGlobal('indexedDB', undefined);
    try {
      const page = new Page(edge);
      page.open(await settle(page.recover()));
      await page.send();
      edge.offline = true;
      page.type('only in memory');
      await pass(20 * MIN);
      edge.offline = false;
      expect(await page.send()).toBe('stream_closed');
      page.open(await settle(page.recover()));
      expect(page.text).toBe('only in memory');
      expect(edge.credited()).toMatchObject({ creditedResumes: 1 });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('lets memory win over an older stored copy of the same stream', async () => {
    const edge = createFakeEdge();
    const page = await firstPage(edge);
    page.type('abc');
    await settle(page.buffer.stored());
    const stale = await settle(held(page.buffer));
    page.type('abcdef');
    const memory: StreamTail[] = [{ streamId: page.streamId, events: page.events }];
    const buffer: SessionBuffer = { ...page.buffer, stored: () => Promise.resolve(stale) };
    page.open(await settle(page.recover({ memory, buffer: () => buffer })));
    expect(page.text).toBe('abcdef');
  });

  it('two older streams go oldest first', async () => {
    const edge = createFakeEdge();
    const one = await firstPage(edge);
    one.type('one');
    await one.kill();
    // A second page that attached but died before it could carry anything.
    const res = await edge.api.attach(edge.token());
    if (!res.ok || res.value.view.state === 'suspended_awaiting_reschedule') throw new Error('x');
    const two = new Page(edge);
    two.buffer.useKey(res.value.bufferKey);
    two.open({ kind: 'live', view: res.value.view, offsetMs: 0, sentAtMono: 0, refused: 0 });
    two.choose('a');
    await two.kill();
    edge.calls.length = 0;
    const three = new Page(edge);
    three.open(await settle(three.recover()));
    expect(streamsOf(edge)).toEqual([one.streamId, two.streamId]);
    expect([three.text, three.choice]).toEqual(['one', 'a']);
  });

  it('puts a stream that is only in memory in its place among the stored ones', async () => {
    const edge = createFakeEdge();
    const ids: string[] = [];
    for (let k = 0; k < 4; k += 1) {
      const res = await edge.api.attach(edge.token());
      if (!res.ok || res.value.view.state === 'suspended_awaiting_reschedule') throw new Error('x');
      ids.push(res.value.view.streamId);
    }
    const [a = '', b = '', c = '', d = ''] = ids;
    const beat = (streamId: string): StreamTail => ({
      streamId,
      events: [{ seq: 1, t: 1, kind: 'heartbeat' }],
    });
    const page = new Page(edge);
    const buffer: SessionBuffer = {
      ...page.buffer,
      stored: () => Promise.resolve([beat(a), beat(c)]),
    };
    let first = true;
    await settle(
      page.recover({
        memory: [beat(b), beat(c), beat(d)],
        buffer: () => ({
          ...buffer,
          stored: () => (first ? ((first = false), buffer.stored()) : Promise.resolve([])),
        }),
      }),
    );
    expect(streamsOf(edge)).toEqual([a, b, c, d]);
  });

  it('sends at most 100 events and 60 kB a batch, and at most 4 batches a second', async () => {
    const edge = createFakeEdge();
    const page = await firstPage(edge);
    for (let k = 0; k < 350; k += 1) page.type(`${page.text}w`);
    for (let k = 0; k < 6; k += 1) page.choose(k % 2 === 0 ? 'a' : 'b');
    page.type(page.text + 'é'.repeat(4_000));
    for (let k = 0; k < 12; k += 1) page.type(k % 2 === 0 ? 'x'.repeat(9_000) : 'y');
    const text = page.text;
    edge.calls.length = 0;
    page.open(await settle(page.recover()));
    expect(page.text).toBe(text);
    const sent = carries(edge);
    expect(sent.length).toBeGreaterThanOrEqual(5);
    for (const { body } of sent) {
      expect(body.events.length).toBeLessThanOrEqual(100);
      expect(new TextEncoder().encode(JSON.stringify(body)).length).toBeLessThanOrEqual(60_000);
    }
    for (const { at } of sent) {
      expect(sent.filter((o) => o.at >= at && o.at < at + 1_000).length).toBeLessThanOrEqual(4);
    }
  });

  it('counts the edits the edge acknowledged but did not apply, once each', async () => {
    const edge = createFakeEdge();
    const page = await firstPage(edge);
    page.type('kept');
    await page.send();
    edge.offline = true;
    await pass(60_000);
    page.type('kept, in time');
    await pass(3 * MIN);
    page.type('kept, in time, too late');
    edge.offline = false;
    expect(await page.send()).toBe('stream_closed');
    edge.faults.push('lost_request'); // the attach
    const work = page.recover();
    edge.onCall = (c) => {
      if (c.route === 'events' && edge.counts().pausedEdits === 0) edge.faults.push('lost_answer');
    };
    const got = await settle(work);
    expect(got).toMatchObject({ kind: 'live', refused: 1 });
    expect(edge.text()).toBe('kept, in time');
    expect(edge.counts().pausedEdits).toBe(1);
  });
});

describe('a tail that names the stream just attached', () => {
  it('is carried after one more attach, never onto itself', async () => {
    const edge = createFakeEdge();
    const res = await edge.api.attach(edge.token());
    if (!res.ok || res.value.view.state === 'suspended_awaiting_reschedule') throw new Error('x');
    await edge.api.item(edge.token(), 1);
    const page = new Page(edge);
    const memory: StreamTail[] = [
      {
        streamId: res.value.view.streamId,
        events: [{ seq: 1, t: 1, kind: 'answer.choice', item: 1, option: 'a', n: nonceOf(1) }],
      },
    ];
    const attached: Attached = { answer: res.value, offsetMs: 0, sentAtMono: 0 };
    page.open(await settle(page.recover({ memory, attached })));
    expect(page.choice).toBe('a');
    expect(routes(edge).filter((x) => x !== 'bufferKey')).toEqual([
      'attach',
      'attach',
      'events',
      'attach',
    ]);
  });
});

describe('the answers to a carry', () => {
  /** A page with three unacknowledged edits that died; the edge's calls start empty. */
  const dead = async (edge: FakeEdge): Promise<Page> => {
    const page = await firstPage(edge);
    await page.send();
    page.type('a');
    page.type('ab');
    page.type('abc');
    await page.kill();
    edge.calls.length = 0;
    return page;
  };

  it('a lost answer: the same events again, and no edit is applied twice (E9)', async () => {
    const edge = createFakeEdge();
    await dead(edge);
    let lost = 0;
    edge.onCall = (c) => {
      if (c.route === 'events' && lost++ < 2) edge.faults.push('lost_answer');
    };
    const page = new Page(edge);
    page.open(await settle(page.recover()));
    expect(page.text).toBe('abc');
    expect(edge.applied()).toHaveLength(3);
    const bodies = carries(edge).map((c) => c.body.events);
    expect(bodies).toHaveLength(3);
    expect(bodies[1]).toEqual(bodies[0]);
  });

  it('out_of_order: goes on from ackSeq + 1', async () => {
    const edge = createFakeEdge();
    const old = await dead(edge);
    // The edge already has 2; its answer was lost. The device still holds 2 to 4.
    const got = await edge.api.attach(edge.token());
    if (!got.ok || got.value.view.state === 'suspended_awaiting_reschedule') throw new Error('x');
    const page = new Page(edge);
    edge.faults.push('lost_answer');
    edge.onCall = (c) => {
      if (c.route === 'events' && carries(edge).length === 2) {
        edge.faults.push({ ok: false, code: 'out_of_order', status: 409, ackSeq: 2 });
        edge.onCall = undefined;
      }
    };
    const events = (await settle(held(old.buffer)))[0]?.events ?? [];
    await edge.api.events(edge.token(), {
      streamId: edge.activeStream() ?? '',
      origin: { streamId: old.streamId },
      events: events.slice(0, 1),
    } as EventBatchReqV3);
    page.open(await settle(page.recover()));
    expect(page.text).toBe('abc');
    expect(edge.applied()).toHaveLength(3);
    expect(
      carries(edge)
        .at(-1)
        ?.body.events.map((e) => e.seq),
    ).toEqual([3, 4]);
  });

  it('out_of_order with a hole the device cannot fill: drops that stream and goes on with the next', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined);
    const edge = createFakeEdge();
    const old = await dead(edge);
    const res = await edge.api.attach(edge.token());
    if (!res.ok || res.value.view.state === 'suspended_awaiting_reschedule') throw new Error('x');
    const other = res.value.view.streamId;
    const page = new Page(edge);
    const memory: StreamTail[] = [
      { streamId: old.streamId, events: [{ seq: 9, t: 9, kind: 'heartbeat' }] },
      { streamId: other, events: [{ seq: 1, t: 1, kind: 'heartbeat' }] },
    ];
    expect(await settle(page.recover({ memory }))).toMatchObject({ kind: 'live' });
    expect(streamsOf(edge)).toEqual([old.streamId, other]);
    expect(await settle(held(page.buffer))).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('stream_closed naming the origin: drops it for good, without a second try', async () => {
    const edge = createFakeEdge();
    const old = await dead(edge);
    await pass(10 * MIN);
    await edge.api.attach(edge.token()); // the outage ends here: `old` is retired, its window 15 min
    for (let k = 0; k < 16; k += 1) {
      await pass(MIN);
      await edge.api.attach(edge.token());
    }
    edge.calls.length = 0;
    const page = new Page(edge);
    expect(await settle(page.recover())).toMatchObject({ kind: 'live' });
    expect(streamsOf(edge)).toEqual([old.streamId]);
    expect(await settle(held(page.buffer))).toEqual([]);
    edge.calls.length = 0;
    await settle(new Page(edge).recover());
    expect(carries(edge)).toEqual([]);
  });

  it('stream_closed naming the origin: counts what it refused of the events held here, and nothing told before', async () => {
    vi.spyOn(log, 'warn').mockImplementation(() => undefined);
    const edge = createFakeEdge();
    const page = await firstPage(edge);
    const wrong = { kind: 'answer.choice', item: 1, option: 'a', n: nonceOf(2) };
    page.push(wrong);
    await page.send(); // its ack arrives: told on that page
    page.push(wrong);
    page.type('applied');
    edge.faults.push('lost_answer');
    expect(await page.send()).toBe('network');
    page.type('applied, and never sent');
    await page.kill();
    for (let k = 0; k < 17; k += 1) {
      await pass(k === 0 ? 10 * MIN : MIN); // the stream is retired, then its window ends
      await edge.api.attach(edge.token());
    }
    const told: number[] = [];
    const got = await settle(new Page(edge).recover({ onLost: (count) => told.push(count) }));
    expect(edge.text()).toBe('applied');
    // The one whose ack was lost, and the one that never left; the applied one is no loss.
    expect(got).toMatchObject({ kind: 'live', refused: 2 });
    expect(told).toEqual([1, 1]);
    expect(await settle(new Page(edge).recover())).toMatchObject({ kind: 'live', refused: 0 });
  });

  it('stream_closed naming the active stream (an outage during the carry): attaches again and carries the same', async () => {
    const edge = createFakeEdge();
    await dead(edge);
    let cut = false;
    edge.onCall = (c) => {
      if (c.route !== 'events' || cut) return;
      cut = true;
      edge.offline = true;
      setTimeout(() => (edge.offline = false), 5 * MIN);
    };
    const page = new Page(edge);
    page.open(await settle(page.recover()));
    expect(page.text).toBe('abc');
    expect(routes(edge).filter((r) => r === 'attach')).toHaveLength(3);
    expect(edge.credited().creditedResumes).toBe(1);
    const actives = new Set(carries(edge).map((c) => c.body.streamId));
    expect(actives.size).toBe(2);
  });

  it('suspended during the carry: attaches again and carries it as a tail (W2-7)', async () => {
    const edge = createFakeEdge();
    const old = await dead(edge);
    let cut = false;
    edge.onCall = (c) => {
      if (c.route !== 'events' || cut) return;
      cut = true;
      edge.offline = true;
      setTimeout(() => (edge.offline = false), 35 * MIN);
    };
    const got = await settle(new Page(edge).recover());
    expect(got).toMatchObject({
      kind: 'suspended',
      view: { state: 'suspended_awaiting_reschedule' },
    });
    expect(edge.text()).toBe('abc');
    expect(carries(edge).at(-1)?.body.streamId).toBe(old.streamId);
  });

  it('superseded: says so and deletes nothing', async () => {
    const edge = createFakeEdge();
    const old = await dead(edge);
    const page = new Page(edge);
    edge.onCall = (c) => {
      if (c.route === 'events') {
        edge.onCall = undefined;
        void edge.api.attach(edge.token()); // another tab
      }
    };
    expect(await settle(page.recover())).toEqual({ kind: 'end', why: 'superseded', refused: 0 });
    expect((await settle(held(page.buffer))).map((t) => t.streamId)).toEqual([old.streamId]);
  });

  it('closed: reads the receipt through attach and wipes the store', async () => {
    const edge = createFakeEdge({ durationMs: 10 * MIN });
    await dead(edge);
    const page = new Page(edge);
    edge.onCall = (c) => {
      if (c.route !== 'events') return;
      edge.onCall = undefined;
      vi.setSystemTime(START + 11 * MIN + 1);
    };
    // Contacts go on until the deadline, so this is no outage.
    for (let k = 0; k < 9; k += 1) {
      await pass(MIN);
      await edge.api.attach(edge.token());
    }
    // Its three edits can no longer be delivered.
    expect(await settle(page.recover())).toEqual({ kind: 'receipt', receipt: RECEIPT, refused: 3 });
    expect(await settle(held(page.buffer))).toEqual([]);
    const other = openBuffer({ api: edge.api, sessionToken: 'x', sessionId: SESSION_ID });
    other.useKey('A'.repeat(43));
    expect(await settle(other.stored())).toEqual([]);
  });

  it('429: waits Retry-After, on a carry and on an attach', async () => {
    const edge = createFakeEdge();
    await dead(edge);
    const wait: ApiFailure = {
      ok: false,
      code: 'rate_limited',
      status: 429,
      retryAfterSeconds: 20,
    };
    const page = new Page(edge);
    edge.faults.push(wait);
    let once = false;
    edge.onCall = (c) => {
      if (c.route === 'events' && !once) {
        once = true;
        edge.faults.push(wait);
      }
    };
    page.open(await settle(page.recover()));
    expect(page.text).toBe('abc');
    const at = edge.calls.filter((c) => c.route !== 'bufferKey').map((c) => c.at);
    expect((at[1] ?? 0) - (at[0] ?? 0)).toBeGreaterThanOrEqual(20_000);
    expect((at[3] ?? 0) - (at[2] ?? 0)).toBeGreaterThanOrEqual(20_000);
    expect(at).toHaveLength(5);
  });

  it.each([
    [0, 1_000, 1_100],
    [86_400, 60_000, 60_100],
  ])('429 with Retry-After %i: waits at least 1 s and at most 60 s', async (after, from, to) => {
    const edge = createFakeEdge();
    await dead(edge);
    edge.faults.push({
      ok: false,
      code: 'rate_limited',
      status: 429,
      retryAfterSeconds: after,
    });
    expect((await settle(new Page(edge).recover())).kind).toBe('live');
    const [first = 0, second = 0] = edge.calls.map((c) => c.at);
    expect(second - first).toBeGreaterThanOrEqual(from);
    expect(second - first).toBeLessThanOrEqual(to);
  });

  it('waits out the attach limit of the edge', async () => {
    const edge = createFakeEdge();
    await dead(edge);
    for (let k = 0; k < 6; k += 1) await edge.api.attach(edge.token());
    const page = new Page(edge);
    page.open(await settle(page.recover()));
    expect(page.text).toBe('abc');
  });

  it('503 and an unknown answer: backs off and goes on', async () => {
    const edge = createFakeEdge();
    await dead(edge);
    edge.faults.push(
      { ok: false, code: 'unavailable', status: 503 },
      { ok: false, code: 'unexpected', status: 502 },
    );
    const page = new Page(edge);
    page.open(await settle(page.recover()));
    expect(page.text).toBe('abc');
    const at = edge.calls.map((c) => c.at);
    expect((at[1] ?? 0) - (at[0] ?? 0)).toBeGreaterThanOrEqual(1_000);
    expect((at[2] ?? 0) - (at[1] ?? 0)).toBeGreaterThanOrEqual(2_000);
  });

  /** The edge answers `failure` to every batch that `when` holds for. */
  const refuse = (
    edge: FakeEdge,
    failure: ApiFailure,
    when: (events: readonly ClientEventV3[]) => boolean,
  ) => {
    edge.onCall = (c) => {
      if (c.route === 'events' && when(c.body.events)) edge.faults.push(failure);
    };
  };
  const BAD: ApiFailure = { ok: false, code: 'bad_request', status: 400 };
  const TOO_LARGE: ApiFailure = { ok: false, code: 'too_large', status: 413 };
  const only = (seq: number) => (events: readonly ClientEventV3[]) =>
    events.some((e) => e.seq === seq && e.kind !== 'heartbeat');

  it('answers that fit no contract, for as long as the page is open: tried again every 10 s', async () => {
    const edge = createFakeEdge();
    await dead(edge);
    const odd: ApiFailure = { ok: false, code: 'unexpected', status: 502 };
    edge.faults.push(...Array.from({ length: 15 }, () => odd));
    let carried = 0;
    edge.onCall = (c) => {
      if (c.route === 'events' && carried++ < 15) edge.faults.push(odd);
    };
    const page = new Page(edge);
    page.open(await settle(page.recover()));
    expect(page.text).toBe('abc');
    const at = edge.calls.map((c) => c.at);
    expect((at[14] ?? 0) - (at[13] ?? 0)).toBeGreaterThanOrEqual(10_000);
    expect((at[14] ?? 0) - (at[13] ?? 0)).toBeLessThanOrEqual(10_100);
  });

  it('400: a heartbeat takes the place of the bad edit and of later ones of its item; the rest arrives', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined);
    const edge = createFakeEdge();
    const page = await firstPage(edge);
    for (let k = 0; k < 40; k += 1) page.type(`${page.text}w`);
    const bad = page.seq + 1;
    page.push({ kind: 'answer.text', item: 2, p: 5_000, d: 0, i: 'SECRETWORDS', n: nonceOf(2) });
    page.choose('b');
    // It fits the edge's text, but it was typed on a text the edge never had.
    page.push({ kind: 'answer.text', item: 2, p: 0, d: 0, i: 'x', n: nonceOf(2) });
    for (let k = 0; k < 40; k += 1) page.push({ kind: 'heartbeat' });
    const { streamId, events, seq } = page;
    const got = await settle(page.recover());
    expect(got).toMatchObject({ kind: 'live', refused: 2 });
    page.open(got);
    expect([page.text, page.choice]).toEqual(['w'.repeat(40), 'b']);
    expect(edge.applied()).toHaveLength(41);
    expect(edge.hw(streamId)).toBe(seq);
    expect(carries(edge).length).toBeLessThan(15); // back to full batches after it
    const sent = carries(edge).flatMap((c) => c.body.events);
    for (const n of [bad, bad + 2]) {
      const { t } = events[n - 1] ?? {};
      expect(sent.filter((e) => e.seq === n).at(-1)).toEqual({ seq: n, t, kind: 'heartbeat' });
    }
    expect((await settle(held(page.buffer))).map((tail) => tail.streamId)).not.toContain(streamId);
    expect(warn.mock.calls).toEqual([['candidate.carry_dropped', { why: 'invalid', count: 2 }]]);
  });

  it('400 on an event that is no edit: only that one is replaced, and nothing is counted', async () => {
    const edge = createFakeEdge();
    const page = await firstPage(edge);
    page.type('a');
    page.push({ kind: 'signal', sig: 'fullscreen_exit', item: 2 });
    page.type('ab');
    refuse(edge, BAD, only(3));
    page.open(await settle(page.recover()));
    expect(page.text).toBe('ab');
    expect(edge.applied()).toHaveLength(2);
  });

  it('400: the device keeps the heartbeats too, so a page that dies there cannot misplace an edit', async () => {
    const edge = createFakeEdge();
    const page = await firstPage(edge);
    page.type('good');
    page.push({ kind: 'answer.text', item: 2, p: 5_000, d: 0, i: 'bad', n: nonceOf(2) });
    for (let k = 0; k < 120; k += 1) page.push({ kind: 'heartbeat' });
    page.push({
      kind: 'answer.text',
      item: 2,
      p: 0,
      d: 0,
      i: 'typed on the bad one',
      n: nonceOf(2),
    });
    // The power goes as the first carry that gets past the bad edit leaves the device.
    let gone = false;
    edge.onCall = (c) => {
      if (c.route !== 'events' || !c.body.events.some((e) => e.seq > 3)) return;
      if (!c.body.events.some((e) => e.seq === 3 && e.kind === 'heartbeat')) return;
      gone = true;
      page.buffer.close();
    };
    await settle(page.recover({ mayRun: () => !gone }));
    expect(edge.hw(page.streamId)).toBeGreaterThan(3);
    edge.onCall = undefined;
    const next = new Page(edge);
    next.open(await settle(next.recover()));
    expect(next.text).toBe('good');
  });

  it('400 on a heartbeat: the stream is dropped, its edits are counted, the next stream goes on', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined);
    const edge = createFakeEdge();
    const old = await dead(edge);
    refuse(edge, BAD, (events) => events[0]?.seq === 2);
    const page = new Page(edge);
    const got = await settle(page.recover());
    expect(got).toMatchObject({ kind: 'live', refused: 3 });
    expect(edge.hw(old.streamId)).toBe(1);
    expect(await settle(page.buffer.stored())).toEqual([]);
    expect(warn.mock.calls.map(([, extra]) => extra)).toEqual([
      { why: 'invalid', count: 3 },
      { why: 'refused', count: 3 },
    ]);
  });

  it('413: smaller batches, and everything arrives', async () => {
    const edge = createFakeEdge();
    const page = await firstPage(edge);
    for (let k = 0; k < 60; k += 1) page.type(`${page.text}w`);
    refuse(edge, TOO_LARGE, (events) => events.length > 20);
    const got = await settle(page.recover());
    expect(got).toMatchObject({ kind: 'live', refused: 0 });
    expect(edge.text()).toBe('w'.repeat(60));
  });

  it('413 on a single event: drops that stream, counts its edits and goes on with the next', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined);
    const edge = createFakeEdge();
    const page = await firstPage(edge);
    page.type('a');
    page.type('ab');
    page.push({ kind: 'heartbeat' });
    page.type('abc');
    const res = await edge.api.attach(edge.token());
    if (!res.ok || res.value.view.state === 'suspended_awaiting_reschedule') throw new Error('x');
    const next: StreamTail = {
      streamId: res.value.view.streamId,
      events: [{ seq: 1, t: 1, kind: 'answer.choice', item: 1, option: 'b', n: nonceOf(1) }],
    };
    refuse(edge, TOO_LARGE, only(3));
    const memory = [{ streamId: page.streamId, events: page.events }, next];
    const got = await settle(page.recover({ memory }));
    expect(got).toMatchObject({ kind: 'live', refused: 2 });
    expect([edge.text(), edge.choice()]).toEqual(['a', 'b']);
    expect(warn.mock.calls).toEqual([['candidate.carry_dropped', { why: 'refused', count: 3 }]]);
  });

  it('counts the edits dropped with a stream: those the edge does not have', async () => {
    const edge = createFakeEdge();
    // Closed: the edge has two of the three; their answer was lost.
    const page = await firstPage(edge);
    page.type('a');
    page.type('ab');
    edge.faults.push('lost_answer');
    expect(await page.send()).toBe('network');
    page.type('abc');
    await page.kill();
    await pass(10 * MIN);
    for (let k = 0; k < 17; k += 1) {
      await edge.api.attach(edge.token());
      await pass(MIN);
    }
    const next = new Page(edge);
    // A gap: nothing after it can be taken.
    const lost: StreamTail = {
      streamId: edge.activeStream() ?? '',
      events: [
        { seq: 5, t: 5, kind: 'heartbeat' },
        { seq: 6, t: 6, kind: 'answer.choice', item: 1, option: 'b', n: nonceOf(1) },
      ],
    };
    expect(await settle(next.recover())).toMatchObject({ kind: 'live', refused: 1 });
    expect(await settle(next.recover({ memory: [lost] }))).toMatchObject({ refused: 1 });
    expect(edge.text()).toBe('ab');
  });

  it('a token that no longer counts: ends as invalid and keeps the store', async () => {
    const edge = createFakeEdge();
    const old = await dead(edge);
    const page = new Page(edge);
    edge.onCall = (c) => {
      if (c.route === 'events') edge.faults.push({ ok: false, code: 'token_expired', status: 401 });
    };
    expect(await settle(page.recover())).toEqual({ kind: 'end', why: 'invalid', refused: 0 });
    expect((await settle(held(page.buffer))).map((t) => t.streamId)).toEqual([old.streamId]);
    expect(await settle(new Page(edge, 'a.b.c').recover())).toEqual({
      kind: 'end',
      why: 'invalid',
      refused: 0,
    });
  });

  it('what was refused before recovery gave up is in its result', async () => {
    const edge = createFakeEdge();
    const old = await dead(edge);
    const first = old.events.find((e) => e.kind === 'answer.text')?.seq ?? 0;
    const page = new Page(edge);
    let carried = 0;
    edge.onCall = (c) => {
      if (c.route !== 'events') return;
      carried += 1;
      if (carried === 1) {
        // The first event is taken and refused; after that the answers make no sense.
        edge.faults.push({
          ok: false,
          code: 'out_of_order',
          status: 409,
          ackSeq: first,
          refusedSeqs: [first],
        });
      } else edge.faults.push({ ok: false, code: 'out_of_order', status: 409, ackSeq: first });
    };
    expect(await settle(page.recover())).toEqual({ kind: 'end', why: 'network', refused: 1 });
  });

  it('an edge that makes no sense for long ends as network, with the store kept', async () => {
    const edge = createFakeEdge();
    const old = await dead(edge);
    const page = new Page(edge);
    edge.onCall = (c) => {
      if (c.route === 'events')
        edge.faults.push({ ok: false, code: 'out_of_order', status: 409, ackSeq: 1 });
    };
    expect(await settle(page.recover())).toEqual({ kind: 'end', why: 'network', refused: 0 });
    expect((await settle(held(page.buffer))).map((t) => t.streamId)).toEqual([old.streamId]);
  });
});

describe('what is lost when the session is over (W2-16.3)', () => {
  it('a receipt counts the edits in memory and on the disk, each once', async () => {
    const edge = createFakeEdge({ durationMs: 10 * MIN });
    const old = await firstPage(edge);
    old.choose('a');
    await old.kill();
    const res = await edge.api.attach(edge.token());
    if (!res.ok || res.value.view.state === 'suspended_awaiting_reschedule') throw new Error('x');
    const page = new Page(edge);
    page.buffer.useKey(res.value.bufferKey);
    page.open({ kind: 'live', view: res.value.view, offsetMs: 0, sentAtMono: 0, refused: 0 });
    page.type('typed');
    page.type('typed at the end');
    await settle(page.buffer.stored());
    await edge.api.submit(edge.token(), { streamId: page.streamId, finalSeq: 0 });
    expect(await settle(page.recover())).toMatchObject({ kind: 'receipt', refused: 3 });
    const quiet = await firstPageOf(createFakeEdge());
    expect(quiet).toMatchObject({ kind: 'receipt', refused: 0 });
  });

  /** A session with nothing unsent, submitted, and read again. */
  const firstPageOf = async (edge: FakeEdge): Promise<Recovered> => {
    const page = await firstPage(edge);
    page.type('all of it');
    await page.send();
    await edge.api.submit(edge.token(), { streamId: page.streamId, finalSeq: page.acked });
    return settle(page.recover());
  };

  it('a suspended session counts what its window or the edge refused, and nothing it took', async () => {
    const late = createFakeEdge();
    const page = await firstPage(late);
    page.type('too late');
    page.choose('a');
    await pass(50 * MIN);
    expect(await settle(page.recover())).toMatchObject({ kind: 'suspended', refused: 2 });

    globalThis.indexedDB = new IDBFactory();
    const inTime = createFakeEdge();
    const other = await firstPage(inTime);
    await other.send();
    other.type('in time');
    await pass(3 * MIN);
    other.type('in time, typed on while paused');
    await pass(37 * MIN);
    expect(await settle(other.recover())).toMatchObject({ kind: 'suspended', refused: 1 });
    expect(inTime.text()).toBe('in time');
  });

  // Re-review 1: the edge deletes the key when a session ends, so a page loaded later cannot open the records.
  it('a page loaded after the key is gone still counts the edits left on the disk, and only edits', async () => {
    for (const ends of ['receipt', 'suspended'] as const) {
      globalThis.indexedDB = new IDBFactory();
      const edge = createFakeEdge();
      const old = await firstPage(edge);
      await old.send(); // heartbeats and the first text are delivered
      old.type('typed offline');
      old.push({ kind: 'heartbeat' }); // stored too, and no loss
      old.choose('a');
      await old.kill();
      if (ends === 'receipt') {
        const { streamId, acked } = old;
        await edge.api.submit(edge.token(), { streamId, finalSeq: acked });
      } else await pass(50 * MIN);
      const page = new Page(edge);
      expect(await settle(page.recover())).toMatchObject({ kind: ends, refused: 2 });
      expect(await settle(page.buffer.lockedEdits())).toBe(ends === 'receipt' ? 0 : 2);
    }
  });

  // FX-7: whoever keeps the count has it before the records it speaks of are gone, however the page ends.
  it('tells every loss as it happens, in all as many as the result, before the device forgets it', async () => {
    vi.spyOn(log, 'warn').mockImplementation(() => undefined);
    const edge = createFakeEdge();
    const old = await firstPage(edge);
    old.push({ kind: 'answer.text', item: 2, p: 50, d: 0, i: 'x', n: nonceOf(2) }); // no such place
    old.push({ kind: 'answer.choice', item: 1, option: 'a', n: nonceOf(2) }); // not its nonce
    await old.kill();
    const page = new Page(edge);
    const told: number[] = [];
    const drops: number[] = [];
    const drop = page.buffer.dropStream;
    page.buffer.dropStream = (streamId) => {
      drops.push(told.length);
      return drop(streamId);
    };
    const got = await settle(page.recover({ onLost: (count) => told.push(count) }));
    expect(got).toMatchObject({ kind: 'live', refused: 2 });
    expect(told).toEqual([1, 1]);
    expect(drops[0]).toBe(2);
    await page.kill();
    // The next page finds nothing any more: without the kept count the loss would be forgotten.
    expect(await settle(new Page(edge).recover())).toMatchObject({ kind: 'live', refused: 0 });
  });

  it('edits nobody can open are told with the receipt, which wipes them; on hold they stay and are counted again', async () => {
    for (const ends of ['receipt', 'suspended'] as const) {
      globalThis.indexedDB = new IDBFactory();
      const edge = createFakeEdge();
      const old = await firstPage(edge);
      await old.send();
      old.type('typed offline');
      await old.kill();
      if (ends === 'receipt') {
        await edge.api.submit(edge.token(), { streamId: old.streamId, finalSeq: old.acked });
      } else await pass(50 * MIN);
      const told: number[] = [];
      const onLost = (count: number) => told.push(count);
      const got = await settle(new Page(edge).recover({ onLost }));
      expect(got).toMatchObject({ kind: ends, refused: 1 });
      expect(told).toEqual(ends === 'receipt' ? [1] : []);
    }
  });

  it('a suspended session with nothing to carry counts nothing', async () => {
    const edge = createFakeEdge();
    await firstPage(edge);
    await pass(40 * MIN);
    globalThis.indexedDB = new IDBFactory();
    expect(await settle(new Page(edge).recover())).toMatchObject({ kind: 'suspended', refused: 0 });
  });
});

describe('a suspended session', () => {
  it('a new login inside the window: the tail goes first, naming its own stream (E19)', async () => {
    const edge = createFakeEdge();
    const page = await firstPage(edge);
    page.type('before the long cut');
    await page.kill();
    await pass(40 * MIN);
    const start = edge.start();
    if (!('tail' in start) || start.tail === null) throw new Error('no tail grant');
    const again = new Page(edge, start.tail.sessionToken);
    const got = await settle(again.recover());
    expect(got.kind).toBe('suspended');
    expect(edge.text()).toBe('before the long cut');
    const sent = carries(edge)[0]?.body;
    expect(sent?.streamId).toBe(page.streamId);
    expect(sent?.origin).toEqual({ streamId: page.streamId });
    expect(await settle(held(again.buffer))).toEqual([]);
  });

  it('after the window: drops what cannot be delivered and posts no key', async () => {
    const edge = createFakeEdge();
    const page = await firstPage(edge);
    page.type('too late');
    await pass(50 * MIN);
    edge.calls.length = 0;
    const got = await settle(page.recover());
    expect(got.kind).toBe('suspended');
    expect(carries(edge)).toHaveLength(1);
    expect(edge.text()).toBe('');
    expect(await settle(held(page.buffer))).toEqual([]);
    expect(routes(edge)).not.toContain('bufferKey');
    // Nor does a page loaded afterwards, whose answer carries no key any more.
    expect((await settle(new Page(edge).recover())).kind).toBe('suspended');
    expect(routes(edge)).not.toContain('bufferKey');
  });
});

describe('another device or tab (W2-15, W2-16)', () => {
  /** A new login on this device, or on another one when `factory` is given. */
  const login = async (edge: FakeEdge, factory = indexedDB): Promise<[Page, Recovered]> => {
    globalThis.indexedDB = factory;
    await pass(1_000);
    const start = edge.start();
    if (!('view' in start)) throw new Error('start');
    const { view, bufferKey } = start;
    const page = new Page(edge, start.sessionToken);
    const answer = { view, ...(bufferKey === undefined ? {} : { bufferKey }) };
    const attached: Attached = { answer, offsetMs: 0, sentAtMono: performance.now() };
    const got = await settle(page.recover({ attached }));
    page.open(got);
    return [page, got];
  };

  it('a second device rewrote the answer: the tail of the first does not change it', async () => {
    const edge = createFakeEdge();
    const first = await firstPage(edge);
    first.type('the first device');
    await first.send();
    first.type('the first device, unsent');
    first.choose('a');
    await first.kill();
    const mine = indexedDB;
    const [second] = await login(edge, new IDBFactory());
    second.type('rewritten on the second device');
    expect(await second.send()).toBe('ok');
    const [again, got] = await login(edge, mine);
    expect(got).toMatchObject({ kind: 'live', refused: 1 });
    expect([again.text, again.choice]).toEqual(['rewritten on the second device', 'a']);
  });

  it('a second tab typed on: what the first stores late is not carried', async () => {
    const edge = createFakeEdge();
    const first = await firstPage(edge);
    first.type('one');
    await settle(first.buffer.stored());
    await pass(1_000);
    const second = new Page(edge);
    second.open(await settle(second.recover()));
    expect(second.text).toBe('one');
    // The first tab has not heard yet that it is superseded.
    first.type('one, late in the first tab');
    first.choose('b');
    await settle(first.buffer.stored());
    second.type('one, and on in the second tab');
    expect(await second.send()).toBe('ok');
    await second.kill();
    edge.calls.length = 0;
    const third = new Page(edge);
    third.open(await settle(third.recover()));
    expect(streamsOf(edge)).not.toContain(first.streamId);
    expect([third.text, third.choice]).toEqual(['one, and on in the second tab', null]);
  });
});

describe('a store that is slow or failing (W2-16.1)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  /** A page that typed two edits and died; the edge has none of them. */
  const typedAndDied = async (edge: FakeEdge): Promise<Page> => {
    const page = await firstPage(edge);
    page.type('older');
    page.choose('a');
    await page.kill();
    await pass(1); // the next stream opens later than this one
    return page;
  };

  it('opens after 8 s: recovery waits, and nobody types before the tail is carried', async () => {
    const edge = createFakeEdge();
    await typedAndDied(edge);
    vi.stubGlobal('indexedDB', slowFactory(indexedDB, afterMs(8_000)));
    const page = new Page(edge);
    const began = performance.now();
    page.open(await settle(page.recover()));
    expect([page.text, page.choice]).toEqual(['older', 'a']);
    expect(performance.now() - began).toBeGreaterThanOrEqual(8_000);
  });

  it('never opens: typing starts after 10 s; the next recovery carries it, never into newer text', async () => {
    const edge = createFakeEdge();
    const old = await typedAndDied(edge);
    const real = indexedDB;
    vi.stubGlobal('indexedDB', slowFactory(real, never));
    const page = new Page(edge);
    const began = performance.now();
    page.open(await settle(page.recover()));
    const waited = performance.now() - began;
    expect(waited).toBeGreaterThanOrEqual(9_000);
    expect(waited).toBeLessThanOrEqual(10_100);
    expect(page.text).toBe('');
    page.type('NEW');
    page.type('NEWER');
    expect(await page.send()).toBe('ok');

    vi.stubGlobal('indexedDB', real);
    const next = new Page(edge);
    const got = await settle(next.recover());
    expect(streamsOf(edge)).toEqual([old.streamId]);
    // Its text was typed over; the choice nobody made again is still good.
    expect(got).toMatchObject({ kind: 'live', refused: 1 });
    next.open(got);
    expect([next.text, next.choice]).toEqual(['NEWER', 'a']);
  });

  it('found late beside a newer tail that never reached the edge: the newer one goes first', async () => {
    const edge = createFakeEdge();
    const old = await typedAndDied(edge);
    const real = indexedDB;
    vi.stubGlobal('indexedDB', slowFactory(real, never));
    const page = new Page(edge);
    page.open(await settle(page.recover()));
    page.type('NEWER');
    vi.stubGlobal('indexedDB', real);
    const next = new Page(edge);
    const memory = [{ streamId: page.streamId, events: page.events }];
    const got = await settle(next.recover({ memory }));
    expect(streamsOf(edge)).toEqual([page.streamId, old.streamId]);
    expect(got).toMatchObject({ kind: 'live', refused: 1 });
    expect([edge.text(), edge.choice()]).toEqual(['NEWER', 'a']);
  });

  it('reads that fail are tried again', async () => {
    const edge = createFakeEdge();
    await typedAndDied(edge);
    const page = new Page(edge);
    let fails = 3;
    const buffer: SessionBuffer = {
      ...page.buffer,
      stored: () => (fails-- > 0 ? Promise.resolve(null) : page.buffer.stored()),
    };
    page.open(await settle(page.recover({ buffer: () => buffer })));
    expect(page.text).toBe('older');
  });

  it('holds on a suspended session too', async () => {
    const edge = createFakeEdge();
    await typedAndDied(edge);
    await pass(40 * MIN);
    vi.stubGlobal('indexedDB', slowFactory(indexedDB, afterMs(8_000)));
    expect((await settle(new Page(edge).recover())).kind).toBe('suspended');
    expect(edge.text()).toBe('older');
  });

  it('a read that never answers at all is waited for 10 s, no longer', async () => {
    const edge = createFakeEdge();
    await typedAndDied(edge);
    const page = new Page(edge);
    const buffer: SessionBuffer = { ...page.buffer, stored: () => new Promise(() => undefined) };
    const began = performance.now();
    expect((await settle(page.recover({ buffer: () => buffer }))).kind).toBe('live');
    expect(performance.now() - began).toBeLessThanOrEqual(10_100);
  });

  it('does not wait once a suspended session takes no more tails', async () => {
    const edge = createFakeEdge();
    const page = await typedAndDied(edge);
    await pass(50 * MIN);
    const buffer: SessionBuffer = { ...page.buffer, stored: () => Promise.resolve(null) };
    const began = performance.now();
    expect((await settle(page.recover({ buffer: () => buffer, memory: [] }))).kind).toBe(
      'suspended',
    );
    expect(performance.now() - began).toBeLessThanOrEqual(50);
  });

  describe('what is left under a key the edge has deleted (W2-16.3)', () => {
    /** A finished session, or one past its window, with one edit left on the device. */
    const over = async (ends: 'receipt' | 'suspended') => {
      const edge = createFakeEdge();
      const old = await firstPage(edge);
      await old.send();
      old.type('typed offline');
      await old.kill();
      if (ends === 'receipt') {
        await edge.api.submit(edge.token(), { streamId: old.streamId, finalSeq: old.acked });
      } else await pass(50 * MIN);
      return new Page(edge);
    };

    it.each(['receipt', 'suspended'] as const)(
      'a count that fails quickly is tried again before the %s',
      async (ends) => {
        const page = await over(ends);
        const { lockedEdits } = page.buffer;
        let fails = 3;
        const buffer: SessionBuffer = {
          ...page.buffer,
          lockedEdits: () => (fails-- > 0 ? Promise.resolve(null) : lockedEdits()),
        };
        const got = await settle(page.recover({ buffer: () => buffer }));
        expect(got).toMatchObject({ kind: ends, refused: 1 });
      },
    );

    it('one that fails for 10 s holds nothing back any longer, and the log says so without content', async () => {
      const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined);
      const page = await over('receipt');
      const buffer: SessionBuffer = { ...page.buffer, lockedEdits: () => Promise.resolve(null) };
      const began = performance.now();
      const got = await settle(page.recover({ buffer: () => buffer }));
      expect(got).toMatchObject({ kind: 'receipt', refused: 0 });
      const waited = performance.now() - began;
      expect(waited).toBeGreaterThanOrEqual(9_000);
      expect(waited).toBeLessThanOrEqual(10_100);
      expect(warn.mock.calls).toEqual([['candidate.held_unread']]);
    });

    it('a page that goes away meanwhile deletes nothing: the next one counts', async () => {
      const page = await over('receipt');
      let here = true;
      const buffer: SessionBuffer = {
        ...page.buffer,
        lockedEdits: () => {
          here = false;
          return Promise.resolve(null);
        },
      };
      await settle(page.recover({ buffer: () => buffer, mayRun: () => here }));
      const next = await settle(new Page(page.edge).recover());
      expect(next).toMatchObject({ kind: 'receipt', refused: 1 });
    });
  });

  it('does not wait at all when the session never had a confirmed key', async () => {
    const edge = createFakeEdge();
    vi.stubGlobal('indexedDB', slowFactory(indexedDB, never));
    const page = new Page(edge);
    const began = performance.now();
    expect(await settle(page.recover())).toMatchObject({ kind: 'live' });
    expect(performance.now() - began).toBeLessThanOrEqual(50);
  });

  it('stops waiting when the screen is gone', async () => {
    const edge = createFakeEdge();
    await typedAndDied(edge);
    vi.stubGlobal('indexedDB', slowFactory(indexedDB, never));
    let here = true;
    const work = new Page(edge).recover({ mayRun: () => here });
    await pass(4_000);
    here = false;
    const began = performance.now();
    expect(await settle(work)).toEqual({ kind: 'end', why: 'network', refused: 0 });
    expect(performance.now() - began).toBeLessThanOrEqual(2_100);
  });
});

describe('leaving', () => {
  it('stops when the screen is gone, without deleting anything', async () => {
    const edge = createFakeEdge();
    const page = await firstPage(edge);
    page.type('kept');
    edge.offline = true;
    let here = true;
    const work = page.recover({ mayRun: () => here });
    await pass(5_000);
    here = false;
    expect(await settle(work)).toEqual({ kind: 'end', why: 'network', refused: 0 });
    const sent = edge.calls.length;
    await pass(MIN);
    expect(edge.calls).toHaveLength(sent);
    expect((await settle(held(page.buffer))).map((t) => t.streamId)).toEqual([page.streamId]);
  });
});

// ---- Property: whatever is lost on the way, the edge ends with what was typed ---------------------------------------

type Step =
  | { do: 'type'; at: number; cut: number; add: string }
  | { do: 'choose'; option: 'a' | 'b' | null }
  | { do: 'wait'; ms: number }
  | { do: 'send'; fault: 'none' | 'lost_request' | 'lost_answer' }
  | { do: 'outage'; ms: number; reload: boolean; faults: ('lost_request' | 'lost_answer')[] }
  /** `dies`: the page dies again after that many requests of its recovery. */
  | { do: 'reload'; faults: ('lost_request' | 'lost_answer')[]; dies: number | null };

const lost = fc.constantFrom<'lost_request' | 'lost_answer'>('lost_request', 'lost_answer');
const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.record({
      do: fc.constant('type' as const),
      at: fc.nat(1_000),
      cut: fc.nat(6),
      add: fc.string({ unit: fc.constantFrom('a', 'b', ' ', 'é', 'क', '\u{1F600}'), maxLength: 6 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      do: fc.constant('choose' as const),
      option: fc.constantFrom('a' as const, 'b' as const, null),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant('wait' as const),
      ms: fc.integer({ min: 1, max: 9_000 }),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant('send' as const),
      fault: fc.constantFrom('none' as const, 'lost_request' as const, 'lost_answer' as const),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant('outage' as const),
      ms: fc.oneof(
        fc.integer({ min: 1_000, max: 119_000 }),
        fc.integer({ min: 121_000, max: 40 * MIN }),
      ),
      reload: fc.boolean(),
      faults: fc.array(lost, { maxLength: 4 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      do: fc.constant('reload' as const),
      faults: fc.array(lost, { maxLength: 4 }),
      dies: fc.option(fc.integer({ min: 1, max: 5 })),
    }),
  },
);

describe('property', () => {
  it('the final text equals the typed text over random edits, lost answers, outages and reloads', async () => {
    const seen = { live: 0, suspended: 0, carried: 0, died: 0 };
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 30 }), async (steps) => {
        globalThis.indexedDB = new IDBFactory();
        const edge = createFakeEdge({ durationMs: 10 * 60 * MIN });
        let page = await firstPage(edge);
        let typed = '';
        let chosen: string | null = null;

        /** Recovers as the app does; false once the session is suspended. */
        const back = async (
          reload: boolean,
          faults: ('lost_request' | 'lost_answer')[],
          dies: number | null = null,
        ) => {
          if (reload) {
            await page.kill();
            page = new Page(edge);
          }
          edge.faults.push(...faults);
          const before = carries(edge).length;
          if (dies !== null) {
            const until = edge.calls.length + dies;
            await settle(page.recover({ mayRun: () => edge.calls.length < until }));
            await page.kill();
            page = new Page(edge);
            seen.died += 1;
          }
          const got = await settle(page.recover());
          edge.faults.length = 0;
          if (carries(edge).length > before) seen.carried += 1;
          expect(got.kind === 'live' || got.kind === 'suspended').toBe(true);
          if (got.kind !== 'live') return false;
          expect(got.refused).toBe(0);
          page.open(got);
          expect([page.text, page.choice]).toEqual([typed, chosen]);
          return true;
        };
        const edit = (s: Extract<Step, { do: 'type' }>) => {
          const units = Array.from(typed);
          const at = s.at % (units.length + 1);
          units.splice(at, s.cut, ...Array.from(s.add));
          const next = units.join('');
          if (next === typed) return;
          page.type(next);
          typed = next;
        };

        let running = true;
        for (const s of steps) {
          if (!running) break;
          if (s.do === 'type') {
            if (!page.paused()) edit(s);
          } else if (s.do === 'choose') {
            if (!page.paused()) {
              page.choose(s.option);
              chosen = s.option;
            }
          } else if (s.do === 'wait') await pass(s.ms);
          else if (s.do === 'send') {
            await pass(250); // the outbox keeps to 4 batches a second
            if (s.fault !== 'none') edge.faults.push(s.fault);
            const code = await page.sendAsOutbox();
            edge.faults.length = 0;
            if (code === 'stream_closed' || code === 'suspended') running = await back(false, []);
            else expect(['ok', 'network']).toContain(code);
          } else if (s.do === 'outage') {
            // Typing goes on for the first seconds of it, as on the open page.
            await pass(Math.min(s.ms, 5_000));
            if (!page.paused()) edit({ do: 'type', at: 3, cut: 1, add: 'क!' });
            await pass(Math.max(0, s.ms - 5_000));
            running = await back(s.reload, s.faults);
          } else running = await back(true, s.faults, s.dies);
        }
        if (running) running = await back(true, []);
        seen[running ? 'live' : 'suspended'] += 1;
        expect(edge.text()).toBe(typed);
        expect(edge.choice()).toBe(chosen);
        expect(edge.counts()).toEqual({ pausedEdits: 0, regressions: 0, nonces: 0 });
      }),
      { numRuns: 150 },
    );
    // The run really carried tails, on running and on suspended sessions.
    expect(seen.carried).toBeGreaterThan(20);
    expect(seen.died).toBeGreaterThan(5);
    expect(seen.live).toBeGreaterThan(5);
    expect(seen.suspended).toBeGreaterThan(5);
  }, 120_000);

  // Two pages at once, a store that fails or answers late, and events the edge or the outbox drops: not everything typed
  // can arrive. What holds is that nothing is garbled and nothing goes in silence: an edit is applied to exactly the text
  // it was typed on or not at all, an older page never changes an item after a newer one has, and `refused` is the number
  // of edits the device held for this recovery that the edge does not have.
  it('no garbled text and no silent loss with other tabs and devices, a bad store and refused events', async () => {
    type Disk = 'fine' | 'late' | 'hung';
    type Hard =
      | Extract<Step, { do: 'type' | 'choose' | 'wait' | 'send' }>
      | { do: 'outage'; ms: number }
      | { do: 'reload'; disk: Disk; dies: number | null }
      /** A second tab takes over; the first types on until it hears of it. */
      | { do: 'tab'; disk: Disk; late: string[] }
      /** A login on another device, some typing there, and a login back here. */
      | { do: 'device'; typed: string[]; sent: boolean; disk: Disk }
      /** Writes of this browser fail, or work again. */
      | { do: 'quota'; full: boolean }
      /** The outbox drops the text edits it has not sent yet and numbers the rest again. */
      | { do: 'renumber' }
      /** An edit the edge refuses, with one more built on it, met by a carry. */
      | { do: 'bad'; reload: boolean };
    const disk = fc.constantFrom<Disk>('fine', 'fine', 'late', 'hung');
    const words = fc.array(fc.constantFrom('x', 'yy ', '\u{1F600}'), {
      minLength: 1,
      maxLength: 3,
    });
    const easy = step.filter((s) => s.do !== 'outage' && s.do !== 'reload') as fc.Arbitrary<Hard>;
    const hard: fc.Arbitrary<Hard> = fc.oneof(
      { weight: 12, arbitrary: easy },
      {
        weight: 2,
        arbitrary: fc.record({
          do: fc.constant('outage' as const),
          ms: fc.integer({ min: 1_000, max: 12 * MIN }),
        }),
      },
      {
        weight: 2,
        arbitrary: fc.record({
          do: fc.constant('reload' as const),
          disk,
          dies: fc.option(fc.integer({ min: 1, max: 4 })),
        }),
      },
      { weight: 2, arbitrary: fc.record({ do: fc.constant('tab' as const), disk, late: words }) },
      {
        weight: 1,
        arbitrary: fc.record({
          do: fc.constant('device' as const),
          typed: words,
          sent: fc.boolean(),
          disk,
        }),
      },
      {
        weight: 1,
        arbitrary: fc.record({ do: fc.constant('quota' as const), full: fc.boolean() }),
      },
      { weight: 1, arbitrary: fc.record({ do: fc.constant('renumber' as const) }) },
      {
        weight: 1,
        arbitrary: fc.record({ do: fc.constant('bad' as const), reload: fc.boolean() }),
      },
    );

    let full = false;
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
    ) {
      if (full && this.name === 'records') throw new DOMException('full', 'QuotaExceededError');
      return put.call(this, value);
    });
    vi.spyOn(log, 'warn').mockImplementation(() => undefined);
    const seen = { live: 0, refused: 0, unread: 0, late: 0, replaced: 0, renumbered: 0 };

    await fc.assert(
      fc.asyncProperty(fc.array(hard, { minLength: 4, maxLength: 30 }), async (steps) => {
        full = false;
        const here = new IDBFactory();
        globalThis.indexedDB = here;
        const edge = createFakeEdge({ durationMs: 10 * 60 * MIN });
        /** Every edit as its page saw it, by stream and `seq`. */
        const typed = new Map<string, { item: number; before: string; after: string }>();
        const idOf = (streamId: string, seq: number) => `${streamId}|${seq}`;
        /** Pages whose store never opens: what the disk holds stays there while they last. */
        const hung = new Set<Page>();
        let page = await firstPage(edge);

        const type = (on: Page, next: string) => {
          if (next === on.text || on.paused()) return;
          const before = on.text;
          on.type(next);
          typed.set(idOf(on.streamId, on.seq), { item: 2, before, after: next });
        };
        const choose = (on: Page, option: string | null) => {
          if (on.paused()) return;
          on.choose(option);
          typed.set(idOf(on.streamId, on.seq), { item: 1, before: '', after: option ?? '' });
        };

        const check = () => {
          const last = new Map<number, string>();
          for (const { streamId, seq, item, before, after } of edge.applied()) {
            const was = typed.get(idOf(streamId, seq));
            expect(was?.item).toBe(item);
            expect(was?.after).toBe(after ?? '');
            if (item === 2) expect(was?.before).toBe(before ?? '');
            // Stream ids count up, so their order is the order the streams opened in.
            expect(streamId >= (last.get(item) ?? '')).toBe(true);
            last.set(item, streamId);
          }
        };
        /** What this device's disk holds, read by a page of its own. */
        const onDisk = async (): Promise<StreamTail[]> => {
          const key = edge.key();
          if (key === undefined) return [];
          const now = globalThis.indexedDB;
          globalThis.indexedDB = here;
          const probe = openBuffer({ api: edge.api, sessionToken: 'x', sessionId: SESSION_ID });
          probe.useKey(key);
          const tails = await settle(held(probe));
          probe.close();
          globalThis.indexedDB = now;
          return tails;
        };
        const edits = (tails: readonly StreamTail[]) =>
          tails.flatMap(({ streamId, events }) =>
            events
              .filter((e) => e.kind.startsWith('answer.'))
              .map((e) => ({ streamId, seq: e.seq })),
          );

        /** `next` recovers and takes over; false once the session is suspended. */
        const take = async (next: Page, how: Disk, attached: Attached | null, factory = here) => {
          const memory = next.events.length === 0 ? [] : [next.streamId];
          const stored = factory === here ? await onDisk() : [];
          const holds = [
            ...edits(stored.filter((tail) => !memory.includes(tail.streamId))),
            ...edits([{ streamId: next.streamId, events: next.events }]),
          ];
          await pass(1); // no two streams open in the same millisecond
          const calls = edge.calls.length;
          if (how === 'hung') hung.add(next);
          if (how !== 'fine') {
            globalThis.indexedDB = slowFactory(
              factory,
              how === 'late' ? afterMs(8_000) : never,
            ) as unknown as IDBFactory;
          } else globalThis.indexedDB = factory;
          const got = await settle(next.recover({ attached }));
          globalThis.indexedDB = here;
          check();
          page = next;
          if (got.kind !== 'live') {
            expect(got.kind).toBe('suspended');
            return false;
          }
          const carried = new Set(
            edge.calls
              .slice(calls)
              .flatMap((c) => (c.route === 'events' ? [c.body.origin?.streamId] : [])),
          );
          const left = holds.filter((e) => !carried.has(e.streamId));
          if (left.length > 0) {
            expect(hung.has(next)).toBe(true);
            seen.unread += 1;
          }
          const applied = new Set(edge.applied().map((a) => idOf(a.streamId, a.seq)));
          const missing = holds.filter(
            (e) => carried.has(e.streamId) && !applied.has(idOf(e.streamId, e.seq)),
          );
          expect(got.refused).toBe(missing.length);
          if (got.refused > 0) seen.refused += 1;
          seen.live += 1;
          next.open(got);
          return true;
        };
        const reload = async (how: Disk) => {
          await page.kill();
          return take(new Page(edge, page.token), how, null);
        };
        const login = async (how: Disk, factory: IDBFactory) => {
          await pass(1_000);
          const start = edge.start();
          if ('view' in start) {
            const { view, bufferKey } = start;
            const answer = { view, ...(bufferKey === undefined ? {} : { bufferKey }) };
            const attached = { answer, offsetMs: 0, sentAtMono: performance.now() };
            return take(new Page(edge, start.sessionToken), how, attached, factory);
          }
          if ('tail' in start && start.tail !== null) {
            return take(new Page(edge, start.tail.sessionToken), how, null, factory);
          }
          return false;
        };

        const run = async (s: Hard): Promise<boolean> => {
          switch (s.do) {
            case 'type': {
              const units = Array.from(page.text);
              units.splice(s.at % (units.length + 1), s.cut, ...Array.from(s.add));
              type(page, units.join(''));
              return true;
            }
            case 'choose':
              choose(page, s.option);
              return true;
            case 'wait':
              await pass(s.ms);
              return true;
            case 'send': {
              await pass(250);
              if (s.fault !== 'none') edge.faults.push(s.fault);
              const code = await page.sendAsOutbox();
              edge.faults.length = 0;
              check();
              if (code === 'stream_closed' || code === 'suspended') return take(page, 'fine', null);
              expect(['ok', 'network']).toContain(code);
              return true;
            }
            case 'outage':
              await pass(s.ms);
              return take(page, 'fine', null);
            case 'reload':
              if (s.dies !== null) {
                await page.kill();
                const until = edge.calls.length + s.dies;
                page = new Page(edge, page.token);
                await settle(page.recover({ mayRun: () => edge.calls.length < until }));
                check();
              }
              return reload(s.disk);
            case 'tab': {
              await settle(page.buffer.stored());
              const first = page;
              if (!(await take(new Page(edge, first.token), s.disk, null))) return false;
              for (const word of s.late) type(first, first.text + word);
              await first.kill();
              seen.late += 1;
              return true;
            }
            case 'device': {
              await page.kill();
              if (!(await login('fine', new IDBFactory()))) return false;
              for (const word of s.typed) type(page, word + page.text);
              if (s.sent) await page.send();
              page.buffer.close();
              return login(s.disk, here);
            }
            case 'quota':
              full = s.full;
              await pass(5_000);
              return true;
            case 'renumber': {
              const from = page.events.find((e) => e.seq > page.sent && e.kind === 'answer.text');
              if (from === undefined) return true;
              page.text = typed.get(idOf(page.streamId, from.seq))?.before ?? '';
              const kept = page.events.filter((e) => e.seq < from.seq);
              for (const e of page.events.slice(kept.length)) {
                const was = typed.get(idOf(page.streamId, e.seq));
                typed.delete(idOf(page.streamId, e.seq));
                if (e.kind === 'answer.text') continue;
                const seq = from.seq + kept.filter((k) => k.seq >= from.seq).length;
                kept.push({ ...e, seq });
                if (was !== undefined) typed.set(idOf(page.streamId, seq), was);
              }
              page.events = kept;
              page.seq = kept.at(-1)?.seq ?? from.seq - 1;
              void page.buffer.sync({ streamId: page.streamId, events: kept });
              seen.renumbered += 1;
              return true;
            }
            case 'bad': {
              if (page.paused()) return true;
              page.push({ kind: 'answer.text', item: 2, p: 9_999, d: 0, i: 'BAD', n: nonceOf(2) });
              page.text += 'BAD';
              type(page, `${page.text} and on`);
              choose(page, 'b');
              seen.replaced += 1;
              return s.reload ? reload('fine') : take(page, 'fine', null);
            }
          }
        };
        let running = true;
        for (const s of steps) {
          running = await run(s);
          if (!running) break;
        }
        if (running) await reload('fine');
        expect(edge.counts().nonces).toBe(0);
      }),
      { numRuns: 150 },
    );
    expect(seen.live).toBeGreaterThan(200);
    for (const kind of ['refused', 'unread', 'late', 'replaced', 'renumbered'] as const) {
      expect([kind, seen[kind] > 5]).toEqual([kind, true]);
    }
  }, 120_000);
});
