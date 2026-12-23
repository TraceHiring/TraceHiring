// AT-M3a-05 (specs/m3a-session-authority.md A-6, A-7, A-13, R3 SEC2-5; E2, E9, E10, E11): stream retirement and the
// paused-edit rule on SessionCore over fakes. After an outage the older streams take no direct event (409
// `stream_closed` with their `ackSeq`); their tail arrives by origin carry inside a 15-minute window, where an answer
// stamped after `tMaxAcked + 120 s + 15 s` (frozen at retirement) is acknowledged as refused and counted, and
// heartbeats and signals are kept; edits on the fresh stream are kept; an ack delay of 20 s loses nothing; a stamp
// below the stream's last is refused and counted (a signal or heartbeat never stored); a forward clock jump never
// moves the deadline. Every counter here is context only (rule 3).
import { StreamClosedBody } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { objectText } from './edge.test-helpers.js';
import { evidenceKeys } from './session-core.js';
import type { StoredEvent } from './session-evidence.js';
import {
  AUTH,
  coreHarness,
  heartbeat,
  paste,
  serveCore,
  serveHttp,
  sessionHarness,
  SHORT,
  startCore,
  text,
  WRITTEN,
  type CoreHarness,
} from './session.test-helpers.js';
import { ORG, SESSION } from './token.test-helpers.js';

const S = 1000;
const MIN = 60 * S;
/** tMaxAcked + pauseAfter + tolerance (conn-v1). */
const EDGE_AFTER = (120 + 15) * S;

const conn = (h: CoreHarness) => {
  const stored = h.kv.get<{
    conn: {
      creditedSeconds: number;
      pausedEditRefusals: number;
      clockRegressions: number;
      tails: { streamId: string; events: number; delaySeconds: number }[];
    };
    deadlineAt: number;
  }>('meta');
  if (stored === undefined) throw new Error('no session');
  return { ...stored.conn, deadlineAt: stored.deadlineAt };
};
const events = (h: CoreHarness): StoredEvent[] =>
  [...h.kv.list<StoredEvent>({ prefix: 'ev:' })].map(([, e]) => e);
const viewText = async (h: CoreHarness, position: number) => {
  const out = await h.core.attach(AUTH);
  if (!out.ok || out.kind !== 'live') throw new Error('attach refused');
  const answer = out.view.answers.find((a) => a.position === position);
  return answer !== undefined && 'text' in answer ? answer.text : undefined;
};

/**
 * Start, serve, type "abc" acknowledged at client time 10 s (the last acked stamp), then a 20-minute outage. Returns
 * the retired stream and the fresh stream of the attach that follows the return.
 */
const outage = async () => {
  const h = await coreHarness();
  const { view } = await startCore(h);
  await serveCore(h, [WRITTEN]);
  h.clock.ms += 1000;
  expect(
    await h.core.events(AUTH, {
      streamId: view.streamId,
      events: [text(1, WRITTEN, 0, 0, 'abc', 1_000), heartbeat(2, 10_000)],
    }),
  ).toMatchObject({ ok: true, ackSeq: 2 });
  h.clock.ms += 20 * MIN;
  const back = h.clock.ms;
  return { h, old: view.streamId, back };
};

describe('stream retirement (A-7)', () => {
  it('after an outage a batch on the older stream is 409 stream_closed with its ackSeq and stores nothing', async () => {
    const { h, old } = await outage();
    const before = events(h).length;
    expect(
      await h.core.events(AUTH, {
        streamId: old,
        events: [text(3, WRITTEN, 3, 0, 'd', 20_000)],
      }),
    ).toEqual({ ok: false, error: 'stream_closed', ackSeq: 2, streamId: old });
    expect(events(h)).toHaveLength(before);
    // The request was the contact that ended the outage: credited whole.
    expect(conn(h).creditedSeconds).toBe(1200);
    // A submit on it is refused the same way: the client attaches and carries first.
    expect(await h.core.submit(AUTH, { streamId: old, finalSeq: 2 })).toEqual({
      ok: false,
      error: 'stream_closed',
      ackSeq: 2,
      streamId: old,
    });
  });

  // W2-6: a carry's 409 has two causes. The body names the closed stream, so the app knows which: its own stream
  // (attach, carry again) or the origin (its window is over: drop the buffer).
  it('a carry sent on a stream this very contact retired names that stream, not the origin, whose tail stays open', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    h.clock.ms += S;
    await h.core.events(AUTH, { streamId: view.streamId, events: [heartbeat(1, 1_000)] });
    const second = await h.core.attach(AUTH);
    if (!second.ok || second.kind !== 'live') throw new Error('attach refused');
    h.clock.ms += 10 * 60 * S;
    const carry = (streamId: string) =>
      h.core.events(AUTH, {
        streamId,
        origin: { streamId: view.streamId },
        events: [text(2, WRITTEN, 0, 0, 'a', 2_000)],
      });
    expect(await carry(second.view.streamId)).toEqual({
      ok: false,
      error: 'stream_closed',
      ackSeq: 0,
      streamId: second.view.streamId,
    });
    const third = await h.core.attach(AUTH);
    if (!third.ok || third.kind !== 'live') throw new Error('attach refused');
    expect(await carry(third.view.streamId)).toMatchObject({ ok: true, ackSeq: 2 });
  });

  it('carry inside the window: edits up to the edge kept, later ones refused and counted, heartbeats kept', async () => {
    const { h, old } = await outage();
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach refused');
    const fresh = attached.view.streamId;
    const out = await h.core.events(AUTH, {
      streamId: fresh,
      origin: { streamId: old },
      events: [
        text(3, WRITTEN, 3, 0, 'd', 10_000 + 60 * S),
        text(4, WRITTEN, 4, 0, 'e', 10_000 + EDGE_AFTER),
        heartbeat(5, 10_000 + EDGE_AFTER + 1),
        text(6, WRITTEN, 5, 0, 'X', 10_000 + EDGE_AFTER + 2),
        paste(7, WRITTEN, 4, 10_000 + EDGE_AFTER + 3),
      ],
    });
    expect(out).toMatchObject({
      ok: true,
      ackSeq: 7,
      ackStreamId: old,
      refusedSeqs: [6],
      connectivity: { creditedSeconds: 1200, creditedResumes: 1 },
    });
    expect(conn(h).pausedEditRefusals).toBe(1);
    expect(conn(h).tails).toEqual([{ streamId: old, events: 5, delaySeconds: 0 }]);
    // The carried events keep their stream and seq and take new gseqs; the refused edit is a record only.
    expect(events(h).map((e) => [e.streamId, e.seq, e.refused === true])).toEqual([
      [old, 1, false],
      [old, 2, false],
      [old, 3, false],
      [old, 4, false],
      [old, 5, false],
      [old, 6, true],
      [old, 7, false],
    ]);
    // Typing goes on on the fresh stream (E2).
    h.clock.ms += 1000;
    expect(
      await h.core.events(AUTH, { streamId: fresh, events: [text(1, WRITTEN, 5, 0, 'f', 50)] }),
    ).toMatchObject({ ok: true, ackSeq: 1, ackStreamId: fresh });
    expect(await viewText(h, WRITTEN)).toBe('abcdef');
  });

  it('the carry window is 15 min from the return: at its end the tail is taken, one ms later the stream is closed', async () => {
    for (const late of [0, 1]) {
      const { h, old, back } = await outage();
      const attached = await h.core.attach(AUTH);
      if (!attached.ok || attached.kind !== 'live') throw new Error('attach refused');
      // In contact on the fresh stream meanwhile, so the window end is not itself an outage.
      let seq = 1;
      while (h.clock.ms + 100 * S < back + 15 * MIN) {
        h.clock.ms += 100 * S;
        await h.core.events(AUTH, {
          streamId: attached.view.streamId,
          events: [heartbeat(seq, seq * 100)],
        });
        seq += 1;
      }
      h.clock.ms = back + 15 * MIN + late;
      const out = await h.core.events(AUTH, {
        streamId: attached.view.streamId,
        origin: { streamId: old },
        events: [text(3, WRITTEN, 3, 0, 'd', 20_000)],
      });
      if (late === 0) expect(out).toMatchObject({ ok: true, ackSeq: 3, ackStreamId: old });
      else expect(out).toEqual({ ok: false, error: 'stream_closed', ackSeq: 2, streamId: old });
    }
  });

  it('a 20 s ack delay loses nothing: what an honest client typed before its own lock is under the edge', async () => {
    const { h, old } = await outage();
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach refused');
    // The client's last ack arrived 20 s late, so its own lock (its tMaxAcked + 120 s) is at or before the server's
    // tMaxAcked + 120 s. Edits typed during the delay and right up to the server's edge are kept.
    const out = await h.core.events(AUTH, {
      streamId: attached.view.streamId,
      origin: { streamId: old },
      events: [
        text(3, WRITTEN, 3, 0, 'd', 30_000),
        text(4, WRITTEN, 4, 0, 'e', 10_000 + 120 * S),
        text(5, WRITTEN, 5, 0, 'f', 10_000 + EDGE_AFTER),
      ],
    });
    expect(out).toMatchObject({ ok: true, ackSeq: 5 });
    expect(out).not.toHaveProperty('refusedSeqs');
    expect(await viewText(h, WRITTEN)).toBe('abcdef');
  });
});

// W2-16, R5-67: `ackSeq` alone would read as if everything up to it had been applied. The ack that listed a refusal may
// have been lost with the connection, so the next answer about that stream, a 409 too, lists it again.
describe('stream_closed lists the refused edits of the closed stream', () => {
  /** An edit applied (1), one at a position never served, so refused (2); its ack never reached the page. */
  const lostAck = async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await serveCore(h, [WRITTEN]);
    h.clock.ms += S;
    expect(
      await h.core.events(AUTH, {
        streamId: view.streamId,
        events: [text(1, WRITTEN, 0, 0, 'a', 1_000), text(2, SHORT, 0, 0, 'b', 2_000)],
      }),
    ).toMatchObject({ ok: true, refusedSeqs: [2] });
    const old = view.streamId;
    const closed = {
      ok: false,
      error: 'stream_closed',
      ackSeq: 2,
      streamId: old,
      refusedSeqs: [2],
    };
    return { h, old, closed };
  };
  const attach = async (h: CoreHarness) => {
    const out = await h.core.attach(AUTH);
    if (!out.ok || out.kind !== 'live') throw new Error('attach refused');
    return out.view.streamId;
  };
  const beat = { events: [heartbeat(3, 3_000)] };

  it('a batch or a submit that itself ends the outage, sent on the stream it retires', async () => {
    for (const send of [
      (h: CoreHarness, old: string) => h.core.events(AUTH, { streamId: old, ...beat }),
      (h: CoreHarness, old: string) => h.core.submit(AUTH, { streamId: old, finalSeq: 2 }),
    ]) {
      const { h, old, closed } = await lostAck();
      h.clock.ms += 20 * MIN;
      expect(await send(h, old)).toEqual(closed);
      // Asked again after the attach, when another stream is active.
      await attach(h);
      expect(await send(h, old)).toEqual(closed);
    }
  });

  it('a carry sent on a stream its own contact retires lists that stream, not the origin', async () => {
    const { h, old } = await lostAck();
    const second = await attach(h);
    h.clock.ms += S;
    await h.core.events(AUTH, { streamId: second, events: [text(1, SHORT, 0, 0, 'c', 1_000)] });
    h.clock.ms += 20 * MIN;
    expect(
      await h.core.events(AUTH, { streamId: second, origin: { streamId: old }, ...beat }),
    ).toEqual({ ok: false, error: 'stream_closed', ackSeq: 1, streamId: second, refusedSeqs: [1] });
  });

  it('a carry whose origin is past its window, refusals of an earlier carry included', async () => {
    const { h, old } = await lostAck();
    h.clock.ms += 20 * MIN;
    const fresh = await attach(h);
    const carry = (seq: number) =>
      h.core.events(AUTH, {
        streamId: fresh,
        origin: { streamId: old },
        events: [text(seq, SHORT, 0, 0, 'd', seq * 1_000)],
      });
    expect(await carry(3)).toMatchObject({ ok: true, refusedSeqs: [3] });
    for (let seq = 1; seq <= 10; seq += 1) {
      h.clock.ms += 100 * S;
      await h.core.events(AUTH, { streamId: fresh, events: [heartbeat(seq)] });
    }
    expect(await carry(4)).toEqual({
      ok: false,
      error: 'stream_closed',
      ackSeq: 3,
      streamId: old,
      refusedSeqs: [2, 3],
    });
  });

  it('the same on a suspended session, for a stream whose window closed before it', async () => {
    const { h, old, closed } = await lostAck();
    h.clock.ms += 5 * MIN;
    const fresh = await attach(h);
    for (let seq = 1; seq <= 10; seq += 1) {
      h.clock.ms += 100 * S;
      await h.core.events(AUTH, { streamId: fresh, events: [heartbeat(seq)] });
    }
    h.clock.ms += 31 * MIN;
    expect(
      await h.core.events(AUTH, { streamId: old, origin: { streamId: old }, ...beat }),
    ).toEqual(closed);
    expect(h.kv.get<{ state: string }>('meta')?.state).toBe('suspended_awaiting_reschedule');
  });

  it('through the routes: events and submit answer the contract body, without the list when nothing was refused', async () => {
    for (const refused of [true, false]) {
      const h = await sessionHarness();
      const { token, view } = await h.startSession();
      await serveHttp(h, token, [WRITTEN]);
      const post = (path: string, json: object) => h.request('POST', path, { token, json });
      const { streamId } = view;
      h.clock.ms += S;
      const edits = [
        text(1, WRITTEN, 0, 0, 'a'),
        refused ? text(2, SHORT, 0, 0, 'b') : text(2, WRITTEN, 1, 0, 'b'),
      ];
      expect((await post('/v1/session/events', { streamId, events: edits })).status).toBe(200);
      h.clock.ms += 20 * MIN;
      for (const res of [
        await post('/v1/session/events', { streamId, ...beat }),
        await post('/v1/session/submit', { streamId, finalSeq: 2 }),
      ]) {
        expect(res.status).toBe(409);
        const body: unknown = await res.json();
        expect(body).toEqual({
          error: 'stream_closed',
          ackSeq: 2,
          streamId,
          ...(refused ? { refusedSeqs: [2] } : {}),
        });
        expect(StreamClosedBody.safeParse(body).success).toBe(true);
      }
    }
  });
});

/**
 * A stream that never had an event acknowledged: started, served, then a 20-minute outage ended by an attach.
 */
const emptyStream = async () => {
  const h = await coreHarness();
  const { view } = await startCore(h);
  await serveCore(h, [WRITTEN]);
  h.clock.ms += 20 * MIN;
  const attached = await h.core.attach(AUTH);
  if (!attached.ok || attached.kind !== 'live') throw new Error('attach refused');
  const fresh = attached.view.streamId;
  const carry = (batch: Parameters<CoreHarness['core']['events']>[1]['events']) =>
    h.core.events(AUTH, { streamId: fresh, origin: { streamId: view.streamId }, events: batch });
  return { h, empty: view.streamId, fresh, carry };
};
const frozenEdge = (h: CoreHarness, streamId: string) =>
  h.kv.get<{ tMaxAcked?: number }>(`stream:${streamId}`)?.tMaxAcked;

describe('a retired stream with nothing acknowledged (A-7: no tMaxAcked to anchor the edge on)', () => {
  it('takes the first carried stamp as its anchor: edits inside the edge kept, past it refused and counted', async () => {
    const { h, empty, carry } = await emptyStream();
    expect(frozenEdge(h, empty)).toBeUndefined();
    const out = await carry([
      text(1, WRITTEN, 0, 0, 'a', 4_000),
      text(2, WRITTEN, 1, 0, 'b', 4_000 + EDGE_AFTER),
      text(3, WRITTEN, 2, 0, 'X', 4_000 + EDGE_AFTER + 1),
      heartbeat(4, 4_000 + EDGE_AFTER + 2),
      text(5, WRITTEN, 2, 0, 'Y', 4_000 + 19 * MIN),
    ]);
    expect(out).toMatchObject({ ok: true, ackSeq: 5, ackStreamId: empty, refusedSeqs: [3, 5] });
    expect(conn(h).pausedEditRefusals).toBe(2);
    expect(h.kv.get<{ text: string }>(`ans:${WRITTEN}`)?.text).toBe('ab');
    expect(frozenEdge(h, empty)).toBe(4_000);
  });

  // Re-review 3: held signals go first on a new stream with the time they were raised (W2-13), which may be long before
  // the page could type. The stream's first heartbeat or answer says when it opened.
  it('a signal raised before the stream opened does not anchor it: honest edits after it are kept', async () => {
    const { h, empty, carry } = await emptyStream();
    const out = await carry([
      paste(1, WRITTEN, 3, 10_000),
      heartbeat(2, 301_000),
      text(3, WRITTEN, 0, 0, 'a', 303_000),
      text(4, WRITTEN, 1, 0, 'X', 301_000 + EDGE_AFTER + 1),
    ]);
    expect(out).toMatchObject({ ok: true, ackSeq: 4, refusedSeqs: [4] });
    expect(frozenEdge(h, empty)).toBe(301_000);
    expect(conn(h).pausedEditRefusals).toBe(1);
  });

  it('freezes the anchor at the first carry: a later batch or a resend cannot move the edge', async () => {
    const { h, empty, carry } = await emptyStream();
    expect(await carry([heartbeat(1, 1_000)])).toMatchObject({ ok: true, ackSeq: 1 });
    h.clock.ms += S;
    // Heartbeats walk the client stamp forward; the edge stays where the first carried event put it.
    expect(
      await carry([heartbeat(2, 100_000), text(3, WRITTEN, 0, 0, 'k', 1_000 + EDGE_AFTER)]),
    ).toMatchObject({ ok: true, ackSeq: 3 });
    h.clock.ms += S;
    const late = [text(4, WRITTEN, 1, 0, 'X', 1_000 + EDGE_AFTER + 1)];
    expect(await carry(late)).toMatchObject({ ok: true, ackSeq: 4, refusedSeqs: [4] });
    // The resend of the refused edit (its ack was lost) is reported again and counted once.
    h.clock.ms += S;
    expect(await carry([heartbeat(1, 1_000), ...late])).toMatchObject({
      ok: true,
      ackSeq: 4,
      refusedSeqs: [4],
    });
    expect(conn(h).pausedEditRefusals).toBe(1);
    expect(frozenEdge(h, empty)).toBe(1_000);
    expect(h.kv.get<{ text: string }>(`ans:${WRITTEN}`)?.text).toBe('k');
  });

  it('a refused first event still anchors; a batch that is not kept anchors nothing', async () => {
    const { h, empty, carry } = await emptyStream();
    // Refused whole (an unknown item), then a gap before anything: nothing is stored, so nothing is anchored.
    expect(await carry([text(1, 99, 0, 0, 'a', 1_000)])).toEqual({
      ok: false,
      error: 'bad_request',
    });
    h.clock.ms += S;
    expect(await carry([heartbeat(2, 2_000)])).toEqual({
      ok: false,
      error: 'out_of_order',
      ackSeq: 0,
    });
    expect(frozenEdge(h, empty)).toBeUndefined();
    // An answer at a position never served is acknowledged as refused: it is the stream's first carried event.
    h.clock.ms += S;
    expect(
      await carry([
        text(1, SHORT, 0, 0, 'a', 5_000),
        text(2, WRITTEN, 0, 0, 'k', 5_000 + EDGE_AFTER),
        text(3, WRITTEN, 1, 0, 'X', 5_000 + EDGE_AFTER + 1),
      ]),
    ).toMatchObject({ ok: true, ackSeq: 3, refusedSeqs: [1, 3] });
    expect(conn(h).pausedEditRefusals).toBe(1);
    expect(frozenEdge(h, empty)).toBe(5_000);
  });

  it('holds on a suspended session too: the empty stream of a power cut carries only inside the edge', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await serveCore(h, [WRITTEN]);
    h.clock.ms += 31 * MIN;
    await h.core.alarm();
    const carry = (batch: Parameters<CoreHarness['core']['events']>[1]['events']) =>
      h.core.events(AUTH, {
        streamId: view.streamId,
        origin: { streamId: view.streamId },
        events: batch,
      });
    expect(
      await carry([
        text(1, WRITTEN, 0, 0, 'a', 2_000),
        text(2, WRITTEN, 1, 0, 'X', 2_000 + EDGE_AFTER + 1),
      ]),
    ).toMatchObject({
      ok: true,
      ackSeq: 2,
      refusedSeqs: [2],
      state: 'suspended_awaiting_reschedule',
    });
    h.clock.ms += S;
    expect(await carry([text(3, WRITTEN, 1, 0, 'Y', 30 * MIN)])).toMatchObject({
      ok: true,
      ackSeq: 3,
      refusedSeqs: [3],
    });
    expect(conn(h).pausedEditRefusals).toBe(2);
    expect(h.kv.get<{ text: string }>(`ans:${WRITTEN}`)?.text).toBe('a');
  });
});

describe('client stamps (A-13, SEC2-5, E10)', () => {
  it('a stamp below the stream last is refused and counted: a heartbeat never stored, an answer kept as refused', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await serveCore(h, [WRITTEN]);
    h.clock.ms += 1000;
    const out = await h.core.events(AUTH, {
      streamId: view.streamId,
      events: [heartbeat(1, 5_000), heartbeat(2, 4_000), text(3, WRITTEN, 0, 0, 'x', 3_000)],
    });
    // W1-6: only the refused answer is listed.
    expect(out).toMatchObject({ ok: true, ackSeq: 3, refusedSeqs: [3] });
    expect(events(h).map((e) => [e.seq, e.body.kind, e.refused === true])).toEqual([
      [1, 'heartbeat', false],
      [3, 'answer.text', true],
    ]);
    expect(events(h).map((e) => e.gseq)).toEqual([1, 2]);
    expect(conn(h).clockRegressions).toBe(2);
    expect(h.kv.get(`ans:${WRITTEN}`)).toBeUndefined();
    // Nothing refused reaches events.ndjson either.
    h.clock.ms += 1000;
    expect(await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 3 })).toMatchObject({
      ok: true,
    });
    const lines = objectText(h.evidence, evidenceKeys(ORG, SESSION).events)
      .split('\n')
      .filter((l) => l !== '');
    expect(lines).toHaveLength(1);
  });

  it('thinned heartbeats move tLast too (SEC2-5): a later stamp below them is a regression', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    h.clock.ms += 1000;
    // 20 heartbeats at once: the bucket stores 12, the rest are acknowledged and not stored.
    const burst = Array.from({ length: 20 }, (_v, i) => heartbeat(i + 1, (i + 1) * 1000));
    expect(await h.core.events(AUTH, { streamId: view.streamId, events: burst })).toMatchObject({
      ok: true,
      ackSeq: 20,
    });
    expect(events(h)).toHaveLength(12);
    h.clock.ms += 1000;
    await h.core.events(AUTH, { streamId: view.streamId, events: [heartbeat(21, 15_000)] });
    expect(conn(h).clockRegressions).toBe(1);
  });

  it('E10: a client clock 1 h ahead never moves the deadline; in a carry it refuses only that stream later edits', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await serveCore(h, [WRITTEN]);
    const deadline = conn(h).deadlineAt;
    h.clock.ms += 1000;
    expect(
      await h.core.events(AUTH, {
        streamId: view.streamId,
        events: [heartbeat(1, 1_000), heartbeat(2, 3_600_000)],
      }),
    ).toMatchObject({ ok: true, deadlineAt: new Date(deadline).toISOString() });
    // An outage, then the tail: stamps below the jump are regressions of that stream only.
    h.clock.ms += 5 * MIN;
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach refused');
    const carry = await h.core.events(AUTH, {
      streamId: attached.view.streamId,
      origin: { streamId: view.streamId },
      events: [text(3, WRITTEN, 0, 0, 'a', 5_000)],
    });
    expect(carry).toMatchObject({ ok: true, refusedSeqs: [3] });
    expect(conn(h).clockRegressions).toBe(1);
    h.clock.ms += 1000;
    expect(
      await h.core.events(AUTH, {
        streamId: attached.view.streamId,
        events: [text(1, WRITTEN, 0, 0, 'b', 5_000)],
      }),
    ).not.toHaveProperty('refusedSeqs');
    // Only the DO-measured outage moved the deadline.
    expect(conn(h).deadlineAt).toBe(deadline + 5 * MIN);
  });
});
