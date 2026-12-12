// AT-M3a-05 (specs/m3a-session-authority.md A-6, A-7, A-13, R3 SEC2-5; E2, E9, E10, E11): stream retirement and the
// paused-edit rule on SessionCore over fakes. After an outage the older streams take no direct event (409
// `stream_closed` with their `ackSeq`); their tail arrives by origin carry inside a 15-minute window, where an answer
// stamped after `tMaxAcked + 120 s + 15 s` (frozen at retirement) is acknowledged as refused and counted, and
// heartbeats and signals are kept; edits on the fresh stream are kept; an ack delay of 20 s loses nothing; a stamp
// below the stream's last is refused and counted (a signal or heartbeat never stored); a forward clock jump never
// moves the deadline. Every counter here is context only (rule 3).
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
    ).toEqual({ ok: false, error: 'stream_closed', ackSeq: 2 });
    expect(events(h)).toHaveLength(before);
    // The request was the contact that ended the outage: credited whole.
    expect(conn(h).creditedSeconds).toBe(1200);
    // A submit on it is refused the same way: the client attaches and carries first.
    expect(await h.core.submit(AUTH, { streamId: old, finalSeq: 2 })).toEqual({
      ok: false,
      error: 'stream_closed',
      ackSeq: 2,
    });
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
      else expect(out).toEqual({ ok: false, error: 'stream_closed', ackSeq: 2 });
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
