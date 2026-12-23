// What a candidate would miss is counted when it is lost (M3a W2-16), M3b's new events included: the end of a recording and the
// notes. A signal, the diary and help are not. Synthetic text only.
import type {
  ClientEventV3,
  EventBatchAck,
  EventBatchReqV3,
} from '@trace/shared/contracts/candidate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ackOf, nonceOf, RECEIPT, STREAM_ID, STREAM_ID_2, viewAt } from '../fixtures.test-helpers';
import { recover } from './recover';
import { isEdit } from './seal';
import type { ApiResult } from '../api';
import type { Attached, RecoverDeps, SessionBuffer, StreamTail } from './types';

const manifest = (seq: number): ClientEventV3 => ({
  ...{ seq, t: seq, kind: 'answer.voice', item: 3, attempt: 1, n: nonceOf(3) },
  ...{ mime: 'audio/mp4', bytes: 9, chunkSha256: ['c'.repeat(64)], durationMs: 4_000 },
  ...{ endedBy: 'pause', prepUsedMs: 0, ttfsMs: null, onsetMethod: 'energy-v1' },
});
const note = (seq: number, i = 'n'): ClientEventV3 => ({
  ...{ seq, t: seq, kind: 'scratch.text', p: 0, d: 0, i },
});
const typed = (seq: number): ClientEventV3 => ({
  ...{ seq, t: seq, kind: 'answer.text', item: 2, p: 0, d: 0, i: 'a', n: nonceOf(2) },
});
const diary = (seq: number): ClientEventV3 => ({
  ...{ seq, t: seq, kind: 'diary.entry', entry: 'stepped_away' },
});

const buffer: SessionBuffer = {
  sessionId: 's',
  status: () => 'saving',
  onStatus: () => () => undefined,
  useKey: () => undefined,
  sync: async () => undefined,
  stored: async () => [],
  lockedEdits: async () => 0,
  dropStream: async () => undefined,
  wipe: async () => undefined,
  close: () => undefined,
};
const attached = (over: Parameters<typeof viewAt>[1]): Attached => ({
  answer: { view: viewAt(Date.now(), over) },
  offsetMs: 0,
  sentAtMono: 0,
});
const run = (events: ClientEventV3[], over: Partial<RecoverDeps>) =>
  recover({
    api: {
      attach: async () => ({ ok: true, value: attached({ streamId: STREAM_ID_2 }).answer }),
      events: async () => ({ ok: false, code: 'network', status: 0 }),
    },
    ...{ sessionToken: 't', attached: null, buffer: () => buffer, mayRun: () => true },
    memory: [{ streamId: STREAM_ID, events }],
    ...over,
  });

it('the end of a recording and a note are edits; the rest is not', () => {
  const others = [diary(1), { seq: 1, t: 1, kind: 'help.open' } as ClientEventV3];
  expect([manifest(1), note(1), typed(1)].every(isEdit)).toBe(true);
  expect(others.some(isEdit)).toBe(false);
});

it('what a finished session takes no more is counted: without a key its window is over (B-20)', async () => {
  const out = await run([manifest(1), note(2), diary(3)], {
    attached: attached({ receipt: RECEIPT }),
  });
  expect(out).toMatchObject({ kind: 'receipt', refused: 2 });
});

it('a note that the edge refuses takes the later notes with it, and nothing else', async () => {
  const sent: EventBatchReqV3[] = [];
  const out = await run([typed(1), note(2, 'bad'), typed(3), note(4), manifest(5)], {
    api: {
      attach: async () => ({ ok: true, value: attached({ streamId: STREAM_ID_2 }).answer }),
      events: async (_token, batch) => {
        if (batch.events.some((e) => e.kind === 'scratch.text' && e.i === 'bad'))
          return { ok: false, code: 'bad_request', status: 400 };
        sent.push(batch);
        const last = batch.events.at(-1)?.seq ?? 0;
        return { ok: true, value: ackOf(last, Date.now(), Date.now(), { streamId: STREAM_ID }) };
      },
    },
  });
  expect(out).toMatchObject({ kind: 'live', refused: 2 });
  expect(sent.flatMap((b) => b.events).map((e) => e.kind)).toEqual([
    ...(['answer.text', 'heartbeat', 'answer.text', 'heartbeat', 'answer.voice'] as const),
  ]);
}, 15_000);

const LIMITED = { ok: false, code: 'rate_limited', status: 429 } as const;
describe('a finished session that still takes recordings (SPEC-11, B-20 b)', () => {
  afterEach(() => void vi.useRealTimers());
  const KEY = 'A'.repeat(43);
  const settling = (): Attached => {
    const { answer, ...times } = attached({ receipt: RECEIPT });
    return { ...times, answer: { ...answer, bufferKey: KEY } };
  };
  /** The edge after the end: it acknowledges everything and refuses every answer but the recording's end. */
  const late = (sent: EventBatchReqV3[]) => async (_token: string, batch: EventBatchReqV3) => {
    sent.push(batch);
    const refusedSeqs = batch.events.filter((e) => e.kind === 'answer.text').map((e) => e.seq);
    const last = batch.events.at(-1)?.seq ?? 0;
    const ack = ackOf(last, Date.now(), Date.now(), { streamId: STREAM_ID });
    return { ok: true, value: { ...ack, refusedSeqs } } satisfies ApiResult<EventBatchAck>;
  };
  const apiOf = (events: RecoverDeps['api']['events']): RecoverDeps['api'] => ({
    attach: async () => ({ ok: true, value: settling().answer }),
    events,
  });

  it('gets the end of the recording, on its own stream; the rest is lost, and each is counted once', async () => {
    const sent: EventBatchReqV3[] = [];
    const lost: number[] = [];
    const out = await run([typed(1), manifest(2), note(3), diary(4)], {
      ...{ attached: settling(), api: apiOf(late(sent)), onLost: (n) => lost.push(n) },
    });
    expect(out).toMatchObject({ kind: 'receipt', receipt: RECEIPT, refused: 2 });
    expect(lost.reduce((sum, n) => sum + n, 0)).toBe(2);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ streamId: STREAM_ID, origin: { streamId: STREAM_ID } });
    expect(sent[0]?.events.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
  });

  it('also after a reload: the stored copy opens with the key of the answer, before the store goes', async () => {
    const sent: EventBatchReqV3[] = [];
    const log: string[] = [];
    let opens = false;
    const stored: StreamTail[] = [{ streamId: STREAM_ID, events: [manifest(1)] }];
    const out = await run([], {
      ...{ attached: settling(), api: apiOf(late(sent)), memory: [] },
      buffer: () => ({
        ...buffer,
        useKey(key) {
          opens = key === KEY;
        },
        stored: async () => (opens ? stored : []),
        dropStream: async () => void log.push(`drop after ${sent.length}`),
        wipe: async () => void log.push(`wipe after ${sent.length}`),
      }),
    });
    expect(out).toMatchObject({ kind: 'receipt', refused: 0 });
    expect(sent.flatMap((b) => b.events).map((e) => e.kind)).toEqual(['answer.voice']);
    expect(log).toEqual(['drop after 1', 'wipe after 1']);
  });

  it('asks nothing where no recording waits: as before, it is only counted', async () => {
    const sent: EventBatchReqV3[] = [];
    const out = await run([typed(1), note(2)], {
      ...{ attached: settling(), api: apiOf(late(sent)) },
    });
    expect(out).toMatchObject({ kind: 'receipt', refused: 2 });
    expect(sent).toEqual([]);
  });

  it('a window that has closed meanwhile: counted, and the receipt comes', async () => {
    const events = vi.fn(async () => ({ ok: false, code: 'closed', status: 410 }) as const);
    const out = await run([manifest(1), note(2)], { attached: settling(), api: apiOf(events) });
    expect(out).toMatchObject({ kind: 'receipt', refused: 2 });
    expect(events).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a line that is gone', { ok: false, code: 'network', status: 0 }],
    ['an edge that is asked too often', { ...LIMITED, retryAfterSeconds: 60 }],
  ] as const)('%s holds the receipt back for some seconds only', async (_what, failure) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const offline = async () => failure;
    const began = performance.now();
    let tookMs = Infinity;
    const done = run([manifest(1)], { attached: settling(), api: apiOf(offline) });
    void done.then(() => (tookMs = performance.now() - began));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(tookMs).toBe(Infinity); // the line may come back
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await done).toMatchObject({ kind: 'receipt', refused: 1 });
    expect(tookMs).toBeLessThanOrEqual(10_000);
  });
});

describe('a start of this device that the edge did not take (SEC-3)', () => {
  const begun = (seq: number, attempt: 1 | 2 = 1): ClientEventV3 => ({
    ...{ seq, t: seq, kind: 'voice.start', item: 3, attempt, n: nonceOf(3), mime: 'audio/mp4' },
  });
  /** What is told of a tail whose first batch is answered so; everything after it is taken. */
  const told = async (
    events: ClientEventV3[],
    first: (batch: EventBatchReqV3) => ApiResult<EventBatchAck>,
  ) => {
    const places: string[] = [];
    let answered = false;
    const out = await run(events, {
      onRefusedStart: (position, attempt) => places.push(`${position}/${attempt}`),
      api: {
        attach: async () => ({ ok: true, value: attached({ streamId: STREAM_ID_2 }).answer }),
        async events(_token, batch) {
          if (!answered) {
            answered = true;
            return first(batch);
          }
          const last = batch.events.at(-1)?.seq ?? 0;
          return { ok: true, value: ackOf(last, 0, 0, { streamId: STREAM_ID }) };
        },
      },
    });
    return { places, out };
  };

  it('its stream is closed for good behind it', async () => {
    const { places, out } = await told([diary(1), begun(2), manifest(3)], () => ({
      ...({ ok: false, code: 'stream_closed', status: 409 } as const),
      ...{ streamId: STREAM_ID, ackSeq: 1 },
    }));
    expect(places).toEqual(['3/1']);
    expect(out).toMatchObject({ kind: 'live', refused: 1 });
  });

  it('listed as refused, and it is no lost change', async () => {
    const { places, out } = await told([begun(1), begun(2, 2)], () => ({
      ok: true,
      value: { ...ackOf(2, 0, 0, { streamId: STREAM_ID }), refusedSeqs: [2] },
    }));
    expect(places).toEqual(['3/2']);
    expect(out).toMatchObject({ kind: 'live', refused: 0 });
  });

  it('named only by the answer that its stream is closed: told, and only that one (RE7-2)', async () => {
    const { places, out } = await told([begun(1), begun(2, 2), diary(3)], () => ({
      ...({ ok: false, code: 'stream_closed', status: 409 } as const),
      ...{ streamId: STREAM_ID, ackSeq: 3, refusedSeqs: [2] },
    }));
    expect(places).toEqual(['3/2']);
    expect(out).toMatchObject({ kind: 'live', refused: 0 });
  });

  it('refused as invalid, alone', async () => {
    const { places } = await told([begun(1)], () => ({
      ...({ ok: false, code: 'bad_request', status: 400 } as const),
    }));
    expect(places).toEqual(['3/1']);
  });

  it('taken, or taken before its stream closed: nothing is told', async () => {
    const taken = await told([begun(1)], () => ({
      ok: true,
      value: ackOf(1, 0, 0, { streamId: STREAM_ID }),
    }));
    expect(taken.places).toEqual([]);
    const before = await told([begun(1), diary(2)], () => ({
      ...({ ok: false, code: 'stream_closed', status: 409 } as const),
      ...{ streamId: STREAM_ID, ackSeq: 1 },
    }));
    expect(before.places).toEqual([]);
  });
});

it('a refused edit takes the later edits of its own question with it, and no other question’s', async () => {
  const other = (seq: number): ClientEventV3 => ({
    ...{ seq, t: seq, kind: 'answer.text', item: 4, p: 0, d: 0, i: 'b', n: nonceOf(4) },
  });
  const choice = (seq: number): ClientEventV3 => ({
    ...{ seq, t: seq, kind: 'answer.choice', item: 5, option: 'a', n: nonceOf(5) },
  });
  const bad: ClientEventV3 = { ...typed(2), ...{ i: 'bad' } } as ClientEventV3;
  const sent: ClientEventV3[] = [];
  const out = await run([typed(1), bad, other(3), typed(4), choice(5), typed(6)], {
    api: {
      attach: async () => ({ ok: true, value: attached({ streamId: STREAM_ID_2 }).answer }),
      events: async (_token, batch) => {
        if (batch.events.some((e) => e.kind === 'answer.text' && e.i === 'bad'))
          return { ok: false, code: 'bad_request', status: 400 };
        sent.push(...batch.events);
        const last = batch.events.at(-1)?.seq ?? 0;
        return { ok: true, value: ackOf(last, 0, 0, { streamId: STREAM_ID }) };
      },
    },
  });
  expect(out).toMatchObject({ kind: 'live', refused: 3 });
  expect(sent.map((e) => ('item' in e ? e.item : e.kind))).toEqual([
    ...[2, 'heartbeat', 4, 'heartbeat', 5, 'heartbeat'],
  ]);
}, 15_000);
