// What a candidate would miss is counted when it is lost (M3a W2-16), M3b's new events included: the end of a recording and the
// notes. A signal, the diary and help are not. Synthetic text only.
import type { ClientEventV3, EventBatchReqV3 } from '@trace/shared/contracts/candidate';
import { expect, it } from 'vitest';
import { ackOf, nonceOf, RECEIPT, STREAM_ID, STREAM_ID_2, viewAt } from '../fixtures.test-helpers';
import { recover } from './recover';
import { isEdit } from './seal';
import type { Attached, RecoverDeps, SessionBuffer } from './types';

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

it('what a finished session takes no more is counted', async () => {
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
