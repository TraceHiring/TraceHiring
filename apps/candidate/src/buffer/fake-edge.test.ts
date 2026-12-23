// The rules of the fake edge that the recovery tests rest on, as workers/edge/src/session-core.ts has them.
import type { ClientEventV3, EventBatchReqV3 } from '@trace/shared/contracts/candidate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeEdge, nonceOf, type FakeEdge } from './fake-edge.test-helpers';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-22T06:00:00.000Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

const attach = async (edge: FakeEdge, position = 2): Promise<string> => {
  vi.setSystemTime(Date.now() + 1_000);
  await edge.api.attach(edge.token());
  if (position > 0) await edge.api.item(edge.token(), position);
  return edge.activeStream() ?? '';
};
const text = (seq: number, p: number, d: number, i: string, item = 2): ClientEventV3 => ({
  seq,
  t: seq,
  kind: 'answer.text',
  item,
  p,
  d,
  i,
  n: nonceOf(item),
});
const choice = (seq: number, option: string | null, item = 1): ClientEventV3 => ({
  seq,
  t: seq,
  kind: 'answer.choice',
  item,
  option,
  n: nonceOf(item),
});
const send = (edge: FakeEdge, streamId: string, events: ClientEventV3[], origin?: string) =>
  edge.api.events(edge.token(), {
    streamId,
    ...(origin === undefined ? {} : { origin: { streamId: origin } }),
    events,
  } as EventBatchReqV3);

describe('the fake edge', () => {
  it('W2-15: refuses a carried edit of an answer another stream changed since its page opened, and only that', async () => {
    const edge = createFakeEdge();
    const one = await attach(edge, 1);
    const two = await attach(edge);
    expect(await send(edge, two, [text(1, 0, 0, 'newer')])).toMatchObject({ ok: true });
    const three = await attach(edge);
    const carried = [text(1, 0, 0, 'older'), choice(2, 'a'), text(3, 5_000, 0, 'nowhere')];
    // Refused before its splice is checked; it counts nothing.
    expect(await send(edge, three, carried, one)).toMatchObject({
      ok: true,
      value: { ackSeq: 3, refusedSeqs: [1, 3] },
    });
    expect([edge.text(), edge.choice()]).toEqual(['newer', 'a']);
    expect(edge.counts()).toEqual({ pausedEdits: 0, regressions: 0, nonces: 0 });
    // Its own edits and those of an older stream do not make a stream out of date.
    expect(await send(edge, three, [text(2, 5, 0, '!')], two)).toMatchObject({ ok: true });
    expect(edge.text()).toBe('newer!');
  });

  it('takes no answer for an item it has not served, and says so', async () => {
    const edge = createFakeEdge();
    const one = await attach(edge, 0);
    expect(await send(edge, one, [text(1, 0, 0, 'a')])).toMatchObject({
      ok: true,
      value: { ackSeq: 1, refusedSeqs: [1] },
    });
    expect(edge.text()).toBe('');
  });

  it.each<[string, ClientEventV3[]]>([
    ['an item the test does not have', [text(1, 0, 0, 'a', 3)]],
    ['text for a choice', [text(1, 0, 0, 'a', 1)]],
    ['a choice for a text', [choice(1, 'a', 2)]],
    ['an option the item does not have', [choice(1, 'z')]],
    ['a splice outside the text', [text(1, 0, 0, 'a'), text(2, 2, 0, 'b')]],
    ['a splice that leaves half a character', [text(1, 0, 0, '\u{1F600}'), text(2, 1, 1, '')]],
    [
      'a text that is too long',
      [text(1, 0, 0, 'x'.repeat(9_000)), text(2, 0, 0, 'x'.repeat(1_001))],
    ],
  ])('400 for %s, and nothing of the batch is kept', async (_name, events) => {
    const edge = createFakeEdge();
    const one = await attach(edge, 1);
    await edge.api.item(edge.token(), 2);
    expect(await send(edge, one, events)).toMatchObject({ ok: false, status: 400 });
    expect([edge.hw(one), edge.applied().length]).toEqual([0, 0]);
  });

  it('413 for a body over 64 KiB', async () => {
    const edge = createFakeEdge();
    const one = await attach(edge);
    const big = Array.from({ length: 7 }, (_, k) =>
      text(k + 1, 0, k === 0 ? 0 : 9_500, 'x'.repeat(9_500)),
    );
    expect(await send(edge, one, big)).toMatchObject({ code: 'too_large', status: 413 });
    expect(await send(edge, one, big.slice(0, 6))).toMatchObject({ ok: true });
  });

  it('submit: refuses only a finalSeq above what it has', async () => {
    const edge = createFakeEdge();
    const streamId = await attach(edge);
    await send(edge, streamId, [text(1, 0, 0, 'a'), text(2, 1, 0, 'b')]);
    expect(await edge.api.submit(edge.token(), { streamId, finalSeq: 3 })).toMatchObject({
      code: 'out_of_order',
      ackSeq: 2,
    });
    expect(await edge.api.submit(edge.token(), { streamId, finalSeq: 1 })).toMatchObject({
      ok: true,
    });
  });
});
