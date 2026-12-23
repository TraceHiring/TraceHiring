// AT-M3a-07 (specs/m3a-session-authority.md A-13, §3.4; E9; plan §8.2 rule 2): origin carry dedupes on the origin
// stream's high-water mark. A tail resent after a lost ack applies nothing twice (answer edits are splices); a gap is
// 409 `out_of_order` with the origin's `ackSeq`; a carry naming the active stream, or a stream the session never
// issued, is 400; a carry after finalise is 410 `closed`. The kept D1 dedupe cases are in session-do.autosave.test.ts.
import { describe, expect, it } from 'vitest';
import type { StoredEvent } from './session-evidence.js';
import {
  AUTH,
  choice,
  coreHarness,
  heartbeat,
  MCQ,
  postEvents,
  serveCore,
  serveHttp,
  sessionHarness,
  startCore,
  text,
  WRITTEN,
  type CoreHarness,
} from './session.test-helpers.js';

const events = (h: CoreHarness): StoredEvent[] =>
  [...h.kv.list<StoredEvent>({ prefix: 'ev:' })].map(([, e]) => e);
const answer = (h: CoreHarness): string | undefined =>
  h.kv.get<{ text: string }>(`ans:${WRITTEN}`)?.text;

/** Stream A acked to seq 2 ("ab"), then a reload: stream B is active and A superseded. */
const reloaded = async () => {
  const h = await coreHarness();
  const { view } = await startCore(h);
  await serveCore(h, [WRITTEN]);
  h.clock.ms += 1000;
  await h.core.events(AUTH, {
    streamId: view.streamId,
    events: [text(1, WRITTEN, 0, 0, 'a'), text(2, WRITTEN, 1, 0, 'b')],
  });
  h.clock.ms += 11_000;
  const attached = await h.core.attach(AUTH);
  if (!attached.ok || attached.kind !== 'live') throw new Error('attach refused');
  return { h, a: view.streamId, b: attached.view.streamId };
};

/** A's tail as the buffer holds it: seqs 1-4 (1 and 2 already acknowledged; their ack may have been lost). */
const tail = [
  text(1, WRITTEN, 0, 0, 'a'),
  text(2, WRITTEN, 1, 0, 'b'),
  text(3, WRITTEN, 2, 0, 'c'),
  text(4, WRITTEN, 3, 0, 'd'),
];

describe('origin carry (A-13, AT-M3a-07)', () => {
  it('a superseded stream tail carried on the new stream: resent seqs are deduped, nothing applies twice', async () => {
    const { h, a, b } = await reloaded();
    h.clock.ms += 1000;
    expect(
      await h.core.events(AUTH, { streamId: b, origin: { streamId: a }, events: tail }),
    ).toMatchObject({
      ok: true,
      ackSeq: 4,
      ackStreamId: a,
    });
    expect(answer(h)).toBe('abcd');
    // The ack was lost: the same tail again changes nothing.
    h.clock.ms += 1000;
    expect(
      await h.core.events(AUTH, { streamId: b, origin: { streamId: a }, events: tail }),
    ).toMatchObject({
      ok: true,
      ackSeq: 4,
      ackStreamId: a,
    });
    expect(answer(h)).toBe('abcd');
    expect(events(h).map((e) => [e.streamId, e.seq, e.gseq])).toEqual([
      [a, 1, 1],
      [a, 2, 2],
      [a, 3, 3],
      [a, 4, 4],
    ]);
    // The new stream numbers its own events from 1, after the carry in gseq.
    h.clock.ms += 1000;
    expect(
      await h.core.events(AUTH, { streamId: b, events: [text(1, WRITTEN, 4, 0, 'e')] }),
    ).toMatchObject({ ok: true, ackSeq: 1, ackStreamId: b });
    expect(answer(h)).toBe('abcde');
  });

  it('a gap in the carry is 409 out_of_order with the origin stream ackSeq; the part before it is kept', async () => {
    const { h, a, b } = await reloaded();
    h.clock.ms += 1000;
    expect(
      await h.core.events(AUTH, {
        streamId: b,
        origin: { streamId: a },
        events: [text(3, WRITTEN, 2, 0, 'c'), text(5, WRITTEN, 3, 0, 'e')],
      }),
    ).toEqual({ ok: false, error: 'out_of_order', ackSeq: 3 });
    expect(answer(h)).toBe('abc');
  });

  it('a carry naming the active stream, or a stream the session never issued, is 400 and stores nothing', async () => {
    const { h, b } = await reloaded();
    const before = events(h).length;
    for (const origin of [b, '00000000-0000-4000-8000-0000000000ff']) {
      h.clock.ms += 1000;
      expect(
        await h.core.events(AUTH, {
          streamId: b,
          origin: { streamId: origin },
          events: [heartbeat(1)],
        }),
      ).toEqual({ ok: false, error: 'bad_request' });
    }
    expect(events(h)).toHaveLength(before);
  });

  it('a carry sent on a stream that is not the active one is superseded (another device took over)', async () => {
    const { h, a, b } = await reloaded();
    h.clock.ms += 1000;
    expect(
      await h.core.events(AUTH, { streamId: a, origin: { streamId: b }, events: [heartbeat(1)] }),
    ).toEqual({ ok: false, error: 'superseded' });
  });

  it('a carry after finalise is 410 closed', async () => {
    const { h, a, b } = await reloaded();
    h.clock.ms += 1000;
    expect((await h.core.submit(AUTH, { streamId: b, finalSeq: 0 })).ok).toBe(true);
    h.clock.ms += 1000;
    expect(
      await h.core.events(AUTH, { streamId: b, origin: { streamId: a }, events: tail }),
    ).toEqual({
      ok: false,
      error: 'closed',
    });
  });

  it('through the route: the carry is accepted and the ack names the origin stream and the credit', async () => {
    const h = await sessionHarness();
    const { token, view } = await h.startSession();
    await serveHttp(h, token, [WRITTEN]);
    expect((await postEvents(h, token, view.streamId, [text(1, WRITTEN, 0, 0, 'a')])).status).toBe(
      200,
    );
    h.clock.ms += 11_000;
    const attached = await h.request('POST', '/v1/session/attach', { token });
    const next = ((await attached.json()) as { view: { streamId: string } }).view.streamId;
    h.clock.ms += 1000;
    const res = await h.request('POST', '/v1/session/events', {
      token,
      json: {
        streamId: next,
        origin: { streamId: view.streamId },
        events: [text(1, WRITTEN, 0, 0, 'a'), text(2, WRITTEN, 1, 0, 'b')],
      },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ackSeq: 2,
      ackStreamId: view.streamId,
      serverNow: new Date(h.clock.ms).toISOString(),
      deadlineAt: view.deadlineAt,
      state: 'in_progress',
      connectivity: { creditedSeconds: 0, creditedResumes: 0 },
    });
  });
});

// W2-15 (C4 security review M1, M2): an edit is a splice on the text its page showed. Once another stream has changed the
// position after this one opened, a late edit would land inside text its page never showed, or put back an older choice.
describe('a carried edit never changes an answer another stream changed since its page opened (W2-15)', () => {
  const carry = async (
    h: CoreHarness,
    on: string,
    from: string,
    batch: Parameters<typeof text>[],
  ) => {
    h.clock.ms += 1000;
    return h.core.events(AUTH, {
      streamId: on,
      origin: { streamId: from },
      events: batch.map((args) => text(...args)),
    });
  };

  it('a late text edit is acknowledged as refused, the newer text stays, and other positions are still taken', async () => {
    const { h, a, b } = await reloaded();
    await serveCore(h, [MCQ]);
    h.clock.ms += 1000;
    // The page of stream b rewrote the answer.
    await h.core.events(AUTH, {
      streamId: b,
      events: [text(1, WRITTEN, 0, 2, 'rewritten')],
    });
    h.clock.ms += 1000;
    const out = await h.core.events(AUTH, {
      streamId: b,
      origin: { streamId: a },
      // The splice at 40 no longer fits: refused before it is applied, so the batch is not a 400.
      events: [text(3, WRITTEN, 2, 0, 'c'), text(4, WRITTEN, 40, 3, 'd'), choice(5, MCQ, 'a')],
    });
    expect(out).toMatchObject({ ok: true, ackSeq: 5, refusedSeqs: [3, 4] });
    expect(answer(h)).toBe('rewritten');
    expect(h.kv.get<{ choice: string }>(`ans:${MCQ}`)?.choice).toBe('a');
  });

  it('a late choice does not put back an older one, a cleared one included', async () => {
    const { h, a, b } = await reloaded();
    await serveCore(h, [MCQ]);
    for (const [seq, option] of [
      [1, 'b'],
      [2, null],
    ] as const) {
      h.clock.ms += 1000;
      await h.core.events(AUTH, { streamId: b, events: [choice(seq, MCQ, option)] });
      h.clock.ms += 1000;
      expect(
        await h.core.events(AUTH, {
          streamId: b,
          origin: { streamId: a },
          events: [choice(2 + seq, MCQ, 'a')],
        }),
      ).toMatchObject({ ok: true, refusedSeqs: [2 + seq] });
      expect(h.kv.get<{ choice: string | null }>(`ans:${MCQ}`)?.choice).toBe(option);
    }
  });

  // The case the first form of the rule missed: b opened before a's late edit was applied, so b's page never showed it.
  it('nor one that changed after the stream opened: two pages that both missed the other’s edit never mix', async () => {
    const { h, a, b } = await reloaded();
    h.clock.ms += 1000;
    const third = await h.core.attach(AUTH);
    if (!third.ok || third.kind !== 'live') throw new Error('attach refused');
    const c = third.view.streamId;
    expect(await carry(h, c, a, [[3, WRITTEN, 2, 0, 'x']])).not.toHaveProperty('refusedSeqs');
    expect(await carry(h, c, b, [[1, WRITTEN, 2, 0, 'x']])).toMatchObject({ refusedSeqs: [1] });
    expect(answer(h)).toBe('abx');
    // a itself goes on: the last change of the position is its own.
    expect(await carry(h, c, a, [[4, WRITTEN, 3, 0, 'y']])).not.toHaveProperty('refusedSeqs');
    expect(answer(h)).toBe('abxy');
  });

  it('an edit made on what an older stream had already delivered is taken: the page showed that text', async () => {
    const { h, a, b } = await reloaded(); // "ab" came from a before b opened
    h.clock.ms += 1000;
    const third = await h.core.attach(AUTH);
    if (!third.ok || third.kind !== 'live') throw new Error('attach refused');
    expect(await carry(h, third.view.streamId, b, [[1, WRITTEN, 2, 0, 'c']])).not.toHaveProperty(
      'refusedSeqs',
    );
    expect(answer(h)).toBe('abc');
    expect(a).not.toBe(b);
  });

  it('two older streams that edited different positions are both applied, in either order', async () => {
    for (const newerFirst of [false, true]) {
      const { h, a, b } = await reloaded();
      await serveCore(h, [MCQ]);
      h.clock.ms += 1000;
      const third = await h.core.attach(AUTH);
      if (!third.ok || third.kind !== 'live') throw new Error('attach refused');
      const c = third.view.streamId;
      const older = () => carry(h, c, a, [[3, WRITTEN, 2, 0, 'c']]);
      const newer = () => {
        h.clock.ms += 1000;
        const events = [choice(1, MCQ, 'b')];
        return h.core.events(AUTH, { streamId: c, origin: { streamId: b }, events });
      };
      for (const send of newerFirst ? [newer, older] : [older, newer])
        expect(await send()).not.toHaveProperty('refusedSeqs');
      expect(answer(h)).toBe('abc');
      expect(h.kv.get<{ choice: string }>(`ans:${MCQ}`)?.choice).toBe('b');
    }
  });

  it('a refused edit of the newer stream does not count as an edit; the context counters do not move (rule 3)', async () => {
    const { h, a, b } = await reloaded();
    h.clock.ms += 1000;
    const wrong = { ...text(1, WRITTEN, 0, 2, 'nope'), n: 'x'.repeat(22) };
    expect(await h.core.events(AUTH, { streamId: b, events: [wrong] })).toMatchObject({
      refusedSeqs: [1],
    });
    expect(await carry(h, b, a, [[3, WRITTEN, 2, 0, 'c']])).not.toHaveProperty('refusedSeqs');
    expect(answer(h)).toBe('abc');
    h.clock.ms += 1000;
    await h.core.events(AUTH, { streamId: b, events: [text(2, WRITTEN, 0, 3, 'new')] });
    const counters = () => {
      const { conn } = h.kv.get('meta') as { conn: Record<string, unknown> };
      return [conn['pausedEditRefusals'], conn['nonceMismatches'], conn['clockRegressions']];
    };
    const before = counters();
    expect(await carry(h, b, a, [[4, WRITTEN, 0, 0, 'X']])).toMatchObject({ refusedSeqs: [4] });
    expect(counters()).toEqual(before);
  });
});
