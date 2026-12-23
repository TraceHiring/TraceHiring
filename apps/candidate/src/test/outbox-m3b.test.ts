// What M3b adds to the event stream (specs/m3b-candidate-experience.md §6, B-23 to B-26; M3a W2-16): notes are undone like an
// answer, and every other new event is kept like a signal. Synthetic text only.
import type { ClientEventV3, EventBatchReqV3 } from '@trace/shared/contracts/candidate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult, FullAck } from '../api';
import { ackOf, nonceOf } from '../fixtures.test-helpers';
import { createOutbox, type Held, type MomentBody, type OutboxDeps } from './outbox';

const STREAM = '22222222-2222-4222-8222-222222222222';
const MANIFEST: MomentBody = {
  ...{ kind: 'answer.voice', item: 3, attempt: 1, n: nonceOf(3), mime: 'audio/webm;codecs=opus' },
  ...{ bytes: 9, chunkSha256: ['c'.repeat(64)], durationMs: 4_000, endedBy: 'stop' },
  ...{ prepUsedMs: 0, ttfsMs: null, onsetMethod: 'energy-v1' },
};
const DIARY: MomentBody = { kind: 'diary.entry', entry: 'stepped_away' };

let batches: EventBatchReqV3[];
let answer: (batch: EventBatchReqV3) => ApiResult<FullAck>;
let told: string[];
const BAD: ApiResult<never> = { ok: false, code: 'bad_request', status: 400 };
const ok = (batch: EventBatchReqV3, over: Partial<FullAck> = {}): ApiResult<FullAck> => ({
  ok: true,
  value: {
    ...ackOf(batch.events.at(-1)?.seq ?? 0, Date.now(), Date.now() + 60_000, { streamId: STREAM }),
    ...over,
  },
});
const make = (over: Partial<OutboxDeps> = {}) =>
  createOutbox({
    api: {
      events: async (_token, batch) => {
        batches.push(batch);
        return answer(batch);
      },
    },
    ...{ sessionToken: 't', streamId: STREAM, heartbeatSeconds: 10, texts: new Map([[2, 'old']]) },
    choices: new Map(),
    buffer: { sync: async () => undefined },
    on: {
      status: () => undefined,
      revert: (item, value) => told.push(`revert ${item} ${JSON.stringify(value)}`),
      revertNotes: (text) => told.push(`notes ${text}`),
      manifestRefused: (item, attempt) => told.push(`manifest ${item}/${attempt}`),
      lost: (count) => told.push(`lost ${count}`),
      ack: (info) => void (info.voice === undefined || told.push(`voice ${info.voice.length}`)),
      end: (reason) => told.push(`end ${reason}`),
    },
    ...over,
  });
const kinds = (events: readonly ClientEventV3[]) => events.map((e) => e.kind);
const tick = (ms = 2_000) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  batches = [];
  told = [];
  answer = (batch) => ok(batch);
});
afterEach(() => void vi.useRealTimers());

describe('the notes', () => {
  it('are splices on the text of the view, and what is too long or cannot be stored is not queued', async () => {
    const o = make({ notes: 'ab' });
    expect(o.notes('abc', 5)).toBe(true);
    expect(o.notes('abcdef', 5)).toBe(false);
    expect(o.notes('ab\u0000', 5)).toBe(false);
    expect(o.notes('xbc', 5)).toBe(true);
    await tick();
    expect(batches[0]?.events.slice(1)).toMatchObject([
      { kind: 'scratch.text', p: 2, d: 0, i: 'c' },
      { kind: 'scratch.text', p: 0, d: 1, i: 'x' },
    ]);
  });

  it('a refused batch takes them back to what the edge has, and counts them as lost (W2-16)', async () => {
    const o = make({ notes: 'kept' });
    o.notes('kept 1', 99);
    await tick();
    answer = () => BAD;
    o.notes('kept 1, 2', 99);
    o.notes('kept 1, 2, 3', 99);
    await tick();
    expect(told).toEqual(['notes kept 1', 'lost 2']);
    // The next edit is made on that text.
    answer = (batch) => ok(batch);
    o.notes('kept 1!', 99);
    await tick();
    expect(batches.at(-1)?.events).toMatchObject([{ kind: 'scratch.text', p: 6, d: 0, i: '!' }]);
  });
});

describe('the end of a recording', () => {
  it('survives a batch that was refused for something else', async () => {
    const o = make();
    await tick();
    answer = () => BAD;
    o.text(2, 'new', 99, nonceOf(2));
    o.moment(MANIFEST);
    o.moment(DIARY);
    await tick();
    expect(told).toEqual(['revert 2 {"text":"old"}', 'lost 1']);
    answer = (batch) => ok(batch);
    await tick();
    expect(kinds(batches.at(-1)?.events ?? [])).toEqual(['answer.voice', 'diary.entry']);
  });

  it('refused itself: told, counted as lost, and never sent for ever', async () => {
    const o = make();
    await tick();
    answer = (batch) => ok(batch, { refusedSeqs: [batch.events[0]?.seq ?? 0] });
    o.moment(MANIFEST);
    await tick();
    expect(told).toEqual(['manifest 3/1', 'lost 1']);
    told = [];
    answer = () => BAD;
    o.moment(MANIFEST);
    await tick();
    expect(told).toEqual(['manifest 3/1', 'lost 1']);
    expect(o.pending()).toBe(0);
  });
});

describe('the moments', () => {
  it('raised after the stream stopped, or never delivered, go to the next stream with the time they were raised', async () => {
    const o = make();
    await tick();
    o.moment(DIARY);
    o.halt();
    o.moment({ kind: 'help.open' });
    o.notes('nobody sends this', 99);
    const held = o.held();
    expect(held.map((h) => (h.kind === 'moment' ? h.moment.kind : h.kind))).toEqual([
      'diary.entry',
      'help.open',
    ]);
    const next = make({ held, originMono: 0 });
    await tick();
    expect(kinds(batches.at(-1)?.events ?? [])).toEqual(['diary.entry', 'help.open', 'heartbeat']);
    const raised = (held as Extract<Held, { kind: 'moment' }>[]).map((h) => Math.round(h.raisedAt));
    expect(
      batches
        .at(-1)
        ?.events.slice(0, 2)
        .map((e) => e.t),
    ).toEqual(raised);
    next.stop();
  });

  it('a question waits for a recording’s end, and not for notes, the diary, help or a reminder', () => {
    const o = make();
    o.notes('n', 99);
    o.moment(DIARY);
    o.moment({ kind: 'help.close' });
    o.moment({ kind: 'nudge.shown', nudgeNo: 1, key: 'fullscreen_exit' });
    expect(o.enqueuedSeq()).toBe(0);
    o.moment(MANIFEST);
    expect(o.enqueuedSeq()).toBe(6);
    o.stop();
  });

  it('an ack says what the edge knows of the attempts', async () => {
    const voice = [{ position: 3, attempt: 1, state: 'open', retakeOffered: false }] as const;
    answer = (batch) => ok(batch, { voice: [...voice] });
    make();
    await tick();
    expect(told).toEqual(['voice 1']);
  });
});
