// AT-M3a-06 (specs/m3a-session-authority.md A-4, A-7, A-12, A-14, §3.3, §3.4, §3.5, R3 SR2-1, SR2-2, SEC2-1, SEC2-7;
// E3, E19, E20; W1-5): suspension keeps the work and is bounded. A suspended session serves no item and takes no
// submit; attach shows the suspended view (no stream, items, answers or receipt) and opens no stream; no stream is
// active. Its pre-suspension tail is taken only by origin carry naming that stream as its own, inside
// `(S, max(S, L + creditMax) + 15 min]`, from the pre-suspension token or a tail grant (the two most recent kept); after
// the window the buffer key is gone and nothing more is accepted. Evidence and the `suspend` / `tail` progress mirrors
// follow each step, and the chain head always equals the last chain line. Suspension is not an outcome (rule 2).
import { CONNECTIVITY_POLICY_V1 } from '@trace/shared/connectivity-policy';
import { verifyChain, verifyEventLines } from '@trace/shared/session-chain';
import { SessionProgressMessage } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { objectText } from './edge.test-helpers.js';
import { suspendAt, tailWindowEndOf, type Conn } from './session-connectivity.js';
import { evidenceKeys, MIRROR_GIVE_UP_MS } from './session-core.js';
import {
  AUTH,
  choice,
  coreHarness,
  fireDue,
  heartbeat,
  keepAlive,
  makePackageV2,
  progressOf,
  serveCore,
  sessionHarness,
  startCore,
  startInput,
  text,
  timedUntil,
  WRITTEN,
  type CoreHarness,
} from './session.test-helpers.js';
import { ORG, SESSION } from './token.test-helpers.js';

const S = 1000;
const MIN = 60 * S;
const P = CONNECTIVITY_POLICY_V1;
const KEYS = evidenceKeys(ORG, SESSION);
const KEY = 'K'.repeat(43);

const meta = (h: CoreHarness) => {
  const stored = h.kv.get<{
    state: string;
    activeStreamId: string | null;
    streamCount: number;
    submittedAt: number | null;
    chain: { head: string; length: number };
    conn: {
      L: number;
      suspendedAt: number | null;
      tailWindowEnd: number | null;
      tails: { streamId: string; events: number; delaySeconds: number }[];
      creditedResumes: number;
      reloginCount: number;
    };
  }>('meta');
  if (stored === undefined) throw new Error('no session');
  return stored;
};

const nonce = (n: number) => `session-nonce-${String(n).padStart(4, '0')}-abcdef`;
const auth = (n: number) => ({ nonce: nonce(n), orgId: ORG });

/**
 * Start, serve, "ab" acknowledged on stream A at client time 10 s, the buffer key posted, then silence until the
 * alarm suspends the session at S. With `exhausted`, three quick re-logins use every credited resume first, so S is
 * the pause itself (L + 120 s).
 */
const suspend = async (exhausted = false) => {
  const h = await coreHarness();
  let { view } = await startCore(h);
  let who = AUTH;
  if (exhausted) {
    for (let n = 2; n <= 4; n += 1) {
      h.clock.ms += 10 * S;
      ({ view } = await startCore(h, { nonce: nonce(n) }));
      who = auth(n);
    }
  }
  await serveCore(h, [WRITTEN], who);
  h.clock.ms += 1000;
  expect(
    await h.core.events(who, {
      streamId: view.streamId,
      events: [text(1, WRITTEN, 0, 0, 'a', 5_000), text(2, WRITTEN, 1, 0, 'b', 10_000)],
    }),
  ).toMatchObject({ ok: true, ackSeq: 2 });
  expect(await h.core.bufferKey(who, KEY)).toEqual({ ok: true, key: KEY });
  const l = meta(h).conn.L;
  const at = h.alarm.at;
  if (at === null) throw new Error('no alarm');
  h.clock.ms = at;
  await h.core.alarm();
  expect(meta(h).state).toBe('suspended_awaiting_reschedule');
  return { h, a: view.streamId, who, l, s: at - 1 };
};

describe('a suspended session (A-4, §3.4)', () => {
  it('serves no item, takes no submit or direct batch, shows the suspended view and opens no stream', async () => {
    const { h, a, who, s } = await suspend();
    expect(meta(h)).toMatchObject({ activeStreamId: null, submittedAt: null });
    expect(meta(h).conn.suspendedAt).toBe(s);
    const streams = meta(h).streamCount;
    h.clock.ms += 1000;
    expect(await h.core.item(who, WRITTEN)).toEqual({ ok: false, error: 'suspended' });
    expect(await h.core.submit(who, { streamId: a, finalSeq: 2 })).toEqual({
      ok: false,
      error: 'suspended',
    });
    expect(await h.core.events(who, { streamId: a, events: [heartbeat(3, 20_000)] })).toEqual({
      ok: false,
      error: 'suspended',
    });
    const attached = await h.core.attach(who);
    expect(attached).toMatchObject({ ok: true, kind: 'suspended', bufferKey: KEY });
    if (!attached.ok) throw new Error('attach refused');
    expect(attached.view).toMatchObject({ state: 'suspended_awaiting_reschedule' });
    for (const field of ['streamId', 'items', 'answers', 'receipt']) {
      expect(attached.view).not.toHaveProperty(field);
    }
    expect(meta(h).streamCount).toBe(streams);
    // No receipt anywhere: a start answers `suspended`, never `submitted` (finished() is not suspended()).
    const started = await h.core.start(startInput(h.sha256, { nonce: nonce(9) }));
    expect(started).toMatchObject({ ok: true, kind: 'suspended', tail: true, bufferKey: KEY });
    expect(h.queue.sent).toEqual([]);
  });

  it('keeps the work: the pre-suspension tail carried inside the window (streamId = origin.streamId) is applied', async () => {
    const { h, a, who } = await suspend();
    h.clock.ms += 5 * MIN;
    const out = await h.core.events(who, {
      streamId: a,
      origin: { streamId: a },
      events: [text(3, WRITTEN, 2, 0, 'c', 20_000), heartbeat(4, 21_000)],
    });
    expect(out).toMatchObject({
      ok: true,
      ackSeq: 4,
      ackStreamId: a,
      state: 'suspended_awaiting_reschedule',
    });
    expect(h.kv.get<{ text: string }>(`ans:${WRITTEN}`)?.text).toBe('abc');
    expect(meta(h).conn.tails).toEqual([{ streamId: a, events: 2, delaySeconds: 5 * 60 }]);
    // Naming another stream than the origin is a bad batch; no carry is no batch at all.
    expect(
      await h.core.events(who, {
        streamId: '00000000-0000-4000-8000-0000000000ff',
        origin: { streamId: a },
        events: [heartbeat(5, 22_000)],
      }),
    ).toEqual({ ok: false, error: 'bad_request' });
  });

  // W2-7: the app shaped this carry for a running session; `suspended` sends it to attach, a 400 would drop the edits.
  it('a carry naming another stream of this session answers suspended, so the app can carry it as a tail', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    h.clock.ms += S;
    const second = await h.core.attach(AUTH);
    if (!second.ok || second.kind !== 'live') throw new Error('attach refused');
    h.clock.ms += 40 * MIN; // past S: this contact suspends the session
    const carry = (streamId: string) =>
      h.core.events(AUTH, {
        streamId,
        origin: { streamId: view.streamId },
        events: [heartbeat(1, 1_000)],
      });
    expect(await carry(second.view.streamId)).toEqual({ ok: false, error: 'suspended' });
    expect(await carry(view.streamId)).toMatchObject({ ok: true, ackSeq: 1 });
  });

  it('E3, SR2-2: a 20-minute power cut with resumes exhausted still recovers the tail through a tail grant (E19)', async () => {
    const { h, a, l, s } = await suspend(true);
    expect(meta(h).conn.creditedResumes).toBe(3);
    expect(s).toBe(l + 120 * S);
    expect(meta(h).conn.tailWindowEnd).toBe(l + (P.creditMaxSeconds + P.tailWindowSeconds) * S);
    // Back 20 minutes after the last contact on a new device: the re-login gets a tail grant and the key.
    h.clock.ms = l + 20 * MIN;
    const started = await h.core.start(startInput(h.sha256, { nonce: nonce(10) }));
    expect(started).toMatchObject({ ok: true, kind: 'suspended', tail: true, bufferKey: KEY });
    // Counts nothing (§3.3): no contact, no re-login, no resume.
    expect(meta(h).conn).toMatchObject({ creditedResumes: 3, reloginCount: 3 });
    const grant = auth(10);
    expect(await h.core.bufferKey(grant, 'Z'.repeat(43))).toEqual({ ok: true, key: KEY });
    expect(
      await h.core.events(grant, {
        streamId: a,
        origin: { streamId: a },
        events: [text(3, WRITTEN, 2, 0, 'c', 20_000)],
      }),
    ).toMatchObject({ ok: true, ackSeq: 3 });
    // The grant reads nothing else.
    expect(await h.core.item(grant, WRITTEN)).toEqual({ ok: false, error: 'suspended' });
  });

  it('SEC2-7: the pre-suspension nonce stays; at most the two most recent tail nonces are kept', async () => {
    const { h, a, who } = await suspend();
    for (const n of [11, 12, 13]) {
      h.clock.ms += 10 * S;
      await h.core.start(startInput(h.sha256, { nonce: nonce(n) }));
    }
    const carry = (seq: number) => ({
      streamId: a,
      origin: { streamId: a },
      events: [heartbeat(seq, 20_000 + seq)],
    });
    h.clock.ms += 1000;
    expect(await h.core.events(auth(11), carry(3))).toEqual({ ok: false, error: 'superseded' });
    expect(await h.core.events(auth(12), carry(3))).toMatchObject({ ok: true, ackSeq: 3 });
    expect(await h.core.events(auth(13), carry(4))).toMatchObject({ ok: true, ackSeq: 4 });
    expect(await h.core.events(who, carry(5))).toMatchObject({ ok: true, ackSeq: 5 });
  });

  it('W1-12: a tail grant may attach: the suspended view and, inside the window only, the key; no stream, no contact, no count', async () => {
    const { h } = await suspend();
    h.clock.ms += MIN;
    await h.core.start(startInput(h.sha256, { nonce: nonce(10) }));
    const grant = auth(10);
    const kept = () =>
      JSON.stringify([...h.kv.map.entries()].filter(([key]) => key !== 'rate:attach'));
    const before = kept();
    const end = meta(h).conn.tailWindowEnd ?? 0;
    // As often as a running session may attach (6 a minute, FX-13), up to the last millisecond of the window.
    for (const at of [...Array.from({ length: 6 }, (_v, k) => h.clock.ms + k * S), end]) {
      h.clock.ms = at;
      const out = await h.core.attach(grant);
      expect(out).toMatchObject({ ok: true, kind: 'suspended', bufferKey: KEY });
      if (!out.ok) throw new Error('attach refused');
      expect(out.view).toMatchObject({ state: 'suspended_awaiting_reschedule' });
      for (const field of ['streamId', 'items', 'answers', 'receipt']) {
        expect(out.view).not.toHaveProperty(field);
      }
    }
    // Nothing the object stores changed but the rate window: no stream, no contact, no counter.
    expect(kept()).toBe(before);
    // One millisecond later the key is gone, whether or not the alarm came first; the view stays.
    h.clock.ms = end + 1;
    const late = await h.core.attach(grant);
    expect(late).toMatchObject({ ok: true, kind: 'suspended' });
    expect(late).not.toHaveProperty('bufferKey');
    expect(h.kv.get('bufkey')).toBeUndefined();
  });

  it('E20: after the window the key is deleted, nothing is accepted, a re-login gets no token; attach still shows the view', async () => {
    const { h, a, who, l, s } = await suspend();
    const end = meta(h).conn.tailWindowEnd;
    // Nothing was credited, so S is the later of the two (W1-11).
    expect(s).toBeGreaterThan(l + P.creditMaxSeconds * S);
    expect(end).toBe(s + P.tailWindowSeconds * S);
    if (end === null) throw new Error('no window');
    // The alarm closes the window one millisecond after its end.
    expect(h.alarm.at).toBe(end + 1);
    h.clock.ms = end;
    expect(
      await h.core.events(who, {
        streamId: a,
        origin: { streamId: a },
        events: [heartbeat(3, 20_000)],
      }),
    ).toMatchObject({ ok: true, ackSeq: 3 });
    h.clock.ms = end + 1;
    await h.core.alarm();
    expect(h.kv.get('bufkey')).toBeUndefined();
    expect(
      await h.core.events(who, {
        streamId: a,
        origin: { streamId: a },
        events: [heartbeat(4, 21_000)],
      }),
    ).toEqual({ ok: false, error: 'suspended' });
    expect(await h.core.bufferKey(who, KEY)).toEqual({ ok: false, error: 'suspended' });
    const started = await h.core.start(startInput(h.sha256, { nonce: nonce(20) }));
    expect(started).toEqual({
      ok: true,
      kind: 'suspended',
      sessionId: SESSION,
      startedAt: expect.any(String),
      photoSha256: null,
      tail: false,
    });
    const attached = await h.core.attach(who);
    expect(attached).toMatchObject({ ok: true, kind: 'suspended' });
    expect(attached).not.toHaveProperty('bufferKey');
    // Nothing is left for the alarm but nothing at all.
    expect(h.alarm.at).toBeNull();
  });
});

// FX-12: the alarm normally suspends the session and closes its tail window. If it never fired, whatever comes first
// does both, so nothing depends on which of them came, or how late.
describe('the first request after a missed alarm (FX-12)', () => {
  /** Started, one edit acknowledged, the key posted, then silence with no alarm; `end` is the tail window's end. */
  const silent = async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await serveCore(h, [WRITTEN]);
    h.clock.ms += S;
    await h.core.events(AUTH, {
      streamId: view.streamId,
      events: [text(1, WRITTEN, 0, 0, 'a', 5_000)],
    });
    await h.core.bufferKey(AUTH, KEY);
    const s = suspendAt(meta(h).conn as Conn, P);
    return { h, a: view.streamId, end: tailWindowEndOf(meta(h).conn as Conn, P, s) };
  };
  const closed = (h: CoreHarness) => {
    expect(meta(h).state).toBe('suspended_awaiting_reschedule');
    expect(h.kv.get<{ tailClosed: boolean }>('meta')?.tailClosed).toBe(true);
    expect(h.kv.get('bufkey')).toBeUndefined();
    const kinds = [...h.kv.list<string>({ prefix: 'chain:' })].map(
      ([, line]) => (JSON.parse(line) as { kind: string }).kind,
    );
    expect(kinds.slice(-2)).toEqual(['suspend', 'tail_close']);
  };
  const login = (h: CoreHarness) => h.core.start(startInput(h.sha256, { nonce: nonce(2) }));

  it('a login at the last millisecond of the tail window gets its grant and the key', async () => {
    const { h, end } = await silent();
    h.clock.ms = end;
    expect(await login(h)).toMatchObject({ kind: 'suspended', tail: true, bufferKey: KEY });
    expect(meta(h).conn.tailWindowEnd).toBe(end);
  });

  it('a login after it gets no grant and no key, one ms or three hours late', async () => {
    for (const late of [1, 180 * MIN]) {
      const { h, a, end } = await silent();
      h.clock.ms = end + late;
      const out = await login(h);
      expect(out).toMatchObject({ ok: true, kind: 'suspended', sessionId: SESSION, tail: false });
      expect(out).not.toHaveProperty('bufferKey');
      closed(h);
      expect(h.kv.get('meta')).not.toHaveProperty('tailNonces');
      expect(
        await h.core.events(auth(2), {
          streamId: a,
          origin: { streamId: a },
          events: [heartbeat(2, 6_000)],
        }),
      ).toEqual({ ok: false, error: 'superseded' });
    }
  });

  it('every other first request, and the alarm itself, close the window in the same step', async () => {
    const firsts: ((h: CoreHarness, a: string) => Promise<unknown>)[] = [
      (h) => h.core.alarm(),
      (h) => h.core.item(AUTH, WRITTEN),
      (h) => h.core.bufferKey(AUTH, KEY),
      (h, a) => h.core.submit(AUTH, { streamId: a, finalSeq: 1 }),
      (h, a) =>
        h.core.events(AUTH, {
          streamId: a,
          origin: { streamId: a },
          events: [heartbeat(2, 6_000)],
        }),
    ];
    for (const first of firsts) {
      const { h, a, end } = await silent();
      h.clock.ms = end + 1;
      await first(h, a);
      closed(h);
      expect(h.kv.get(`stream:${a}`)).toMatchObject({ hw: 1 });
    }
    const { h, end } = await silent();
    h.clock.ms = end + 1;
    const attached = await h.core.attach(AUTH);
    expect(attached).toMatchObject({ ok: true, kind: 'suspended' });
    expect(attached).not.toHaveProperty('bufferKey');
    closed(h);
    // Both messages go out, and the evidence ends with the closed window.
    await fireDue(h);
    expect(h.progress.map((p) => p.kind)).toEqual(['start', 'suspend', 'tail']);
    expect(JSON.parse(objectText(h.evidence, KEYS.suspend))).toEqual(h.progress.at(-1));
    expect(h.alarm.at).toBeNull();
  });
});

describe('which pre-suspension streams still carry (A-7, §3.4)', () => {
  const carryOf = (h: CoreHarness, streamId: string, seq: number, t = 20_000 + seq) =>
    h.core.events(AUTH, {
      streamId,
      origin: { streamId },
      events: [heartbeat(seq, t)],
    });
  const attachStream = async (h: CoreHarness) => {
    const out = await h.core.attach(AUTH);
    if (!out.ok || out.kind !== 'live') throw new Error('attach refused');
    return out.view.streamId;
  };
  /** Fires the alarm at S + 1 ms (the session has been silent since its last contact). */
  const suspendNow = async (h: CoreHarness) => {
    if (h.alarm.at === null) throw new Error('no alarm');
    h.clock.ms = h.alarm.at;
    await h.core.alarm();
    expect(meta(h).state).toBe('suspended_awaiting_reschedule');
  };

  it('a stream whose own carry window closed before the suspension stays closed; the last stream carries', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    h.clock.ms += S;
    await h.core.events(AUTH, { streamId: view.streamId, events: [heartbeat(1, 1_000)] });
    // A credited 5-minute outage retires the first stream: carry until 15 minutes after the return.
    h.clock.ms += 5 * MIN;
    const back = h.clock.ms;
    const fresh = await attachStream(h);
    const next = await keepAlive(h, fresh, 1, back + 15 * MIN + S);
    expect(await h.core.attach(AUTH)).toMatchObject({ ok: true, kind: 'live' });
    await suspendNow(h);
    h.clock.ms += S;
    expect(await carryOf(h, view.streamId, 2)).toEqual({
      ok: false,
      error: 'stream_closed',
      ackSeq: 1,
      streamId: view.streamId,
    });
    h.clock.ms += S;
    expect(await carryOf(h, fresh, next, next * 100)).toMatchObject({ ok: true, ackSeq: next });
  });

  it('the streams the suspension retires, superseded ones included, carry up to the end of the tail window', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    h.clock.ms += S;
    const second = await attachStream(h);
    h.clock.ms += S;
    const third = await attachStream(h);
    await suspendNow(h);
    h.clock.ms = meta(h).conn.tailWindowEnd ?? 0;
    for (const streamId of [view.streamId, second, third]) {
      expect(await carryOf(h, streamId, 1)).toMatchObject({ ok: true, ackStreamId: streamId });
    }
  });

  it('a stream whose carry window is still open at the suspension keeps the whole tail window', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    h.clock.ms += S;
    await h.core.events(AUTH, { streamId: view.streamId, events: [heartbeat(1, 1_000)] });
    // 20 minutes credited, one attach, then silence again: suspended 10 minutes later, before the tail was carried.
    h.clock.ms += 20 * MIN;
    const back = h.clock.ms;
    await attachStream(h);
    await suspendNow(h);
    expect(meta(h).conn.suspendedAt).toBeLessThan(back + 15 * MIN);
    h.clock.ms = meta(h).conn.tailWindowEnd ?? 0;
    expect(h.clock.ms).toBeGreaterThan(back + 15 * MIN);
    expect(await carryOf(h, view.streamId, 2)).toMatchObject({ ok: true, ackSeq: 2 });
  });
});

// FX-2 on a suspended session: POOL (positions 1 to 3) closes at 400 s and its grace ends at 460 s, before the pause at
// 470 s, where the section clocks of the session itself stand.
describe('timed package v2: the tail of a suspended session (FX-2)', () => {
  const drawn = (h: CoreHarness) => [...h.kv.list({ prefix: 'draw:' })].map(([key]) => key);
  it.each([
    ['with credit left', false],
    ['with no resume left', true],
  ])(
    'keeps what was typed before the section closed, up to its grace, %s',
    async (_how, exhausted) => {
      const h = await coreHarness(makePackageV2({ timed: true }));
      const { t0, stream, next } = await timedUntil(h, 350 * S, [1, 2, 3]);
      if (exhausted) {
        const stored = h.kv.get<{ conn: object }>('meta');
        if (stored === undefined) throw new Error('no session');
        h.kv.put('meta', {
          ...stored,
          conn: { ...stored.conn, creditedResumes: P.resumesMax },
        });
      }
      h.clock.ms = t0 + 40 * MIN;
      await h.core.alarm();
      expect(meta(h).conn.suspendedAt).toBe(
        t0 + 350 * S + (exhausted ? P.pauseAfterSeconds * S : (P.creditMaxSeconds + 1) * S - 1),
      );
      expect(
        await h.core.events(AUTH, {
          streamId: stream,
          origin: { streamId: stream },
          events: [
            choice(next, 1, 'a', 390 * S),
            choice(next + 1, 2, 'b', 460 * S),
            choice(next + 2, 3, 'c', 460 * S + 1),
          ],
        }),
      ).toMatchObject({ ok: true, ackSeq: next + 2, refusedSeqs: [next + 2] });
      expect(h.kv.get('ans:1')).toMatchObject({ choice: 'a' });
      expect(h.kv.get('ans:2')).toMatchObject({ choice: 'b' });
      expect(h.kv.get('ans:3')).toBeUndefined();
      // Drawn by the session's own clock, the pause: FORWARD opened at 400 s, INLINE never did.
      expect(drawn(h)).toEqual(['draw:00', 'draw:01']);
    },
  );

  it('a stream an earlier outage retired is measured from the last contact before that outage', async () => {
    const h = await coreHarness(makePackageV2({ timed: true }));
    const { t0, stream, next } = await timedUntil(h, 350 * S, [1, 2, 3]);
    // Back after 20 minutes, one attach, then silence until the session is suspended.
    h.clock.ms = t0 + 350 * S + 20 * MIN;
    expect(await h.core.attach(AUTH)).toMatchObject({ ok: true, kind: 'live' });
    const at = h.alarm.at;
    if (at === null) throw new Error('no alarm');
    h.clock.ms = at + 15 * MIN;
    await h.core.alarm();
    expect(meta(h).state).toBe('suspended_awaiting_reschedule');
    expect(
      await h.core.events(AUTH, {
        streamId: stream,
        origin: { streamId: stream },
        events: [choice(next, 1, 'a', 390 * S), choice(next + 1, 2, 'b', 461 * S)],
      }),
    ).toMatchObject({ ok: true, refusedSeqs: [next + 1] });
    expect(h.kv.get('ans:1')).toMatchObject({ choice: 'a' });
  });
});

describe('evidence and mirrors of a suspended session (§3.5, A-14)', () => {
  it('suspension writes chain.ndjson, events.ndjson and suspend.json; the chain head is the last line', async () => {
    const { h } = await suspend();
    const suspendMirror = h.progress.find((p) => p.kind === 'suspend');
    expect(suspendMirror).toMatchObject({
      state: 'suspended_awaiting_reschedule',
      authority: { outageCount: 1, suspendedAt: expect.any(String) },
    });
    expect(SessionProgressMessage.parse(JSON.parse(objectText(h.evidence, KEYS.suspend)))).toEqual(
      suspendMirror,
    );
    const lines = objectText(h.evidence, KEYS.chain)
      .split('\n')
      .filter((x) => x !== '');
    const check = verifyChain(SESSION, lines, meta(h).chain);
    expect(check).toMatchObject({ ok: true, length: meta(h).chain.length });
    expect(suspendMirror?.authority.chainHead).toBe(meta(h).chain.head);
    expect(JSON.parse(lines[lines.length - 1] ?? '{}')).toMatchObject({ kind: 'suspend' });
  });

  it('each tail batch rewrites the evidence and sends a tail mirror, at most one a minute; the window end closes it', async () => {
    const { h, a, who } = await suspend();
    const carry = (seq: number) =>
      h.core.events(who, {
        streamId: a,
        origin: { streamId: a },
        events: [heartbeat(seq, 20_000 + seq)],
      });
    h.clock.ms += 1000;
    await carry(3);
    // The route stored it; the alarm it armed sends it (W1-10).
    expect(h.progress.filter((p) => p.kind === 'tail')).toHaveLength(0);
    await fireDue(h);
    expect(h.progress.filter((p) => p.kind === 'tail')).toHaveLength(1);
    h.clock.ms += 10 * S;
    await carry(4);
    await fireDue(h);
    // Debounced: due a minute after the last tail mirror.
    expect(h.progress.filter((p) => p.kind === 'tail')).toHaveLength(1);
    const due = h.alarm.at;
    expect(due).toBe(h.clock.ms - 10 * S + 60 * S);
    if (due === null) throw new Error('no alarm');
    h.clock.ms = due;
    await h.core.alarm();
    const tails = h.progress.filter((p) => p.kind === 'tail');
    expect(tails).toHaveLength(2);
    expect(tails[1]?.authority.tails).toEqual([
      { streamId: a, events: 1, delaySeconds: 1 },
      { streamId: a, events: 1, delaySeconds: 11 },
    ]);
    // suspend.json is the latest progress message, and the chain file ends at its head.
    expect(JSON.parse(objectText(h.evidence, KEYS.suspend))).toEqual(tails[1]);
    const lines = objectText(h.evidence, KEYS.chain)
      .split('\n')
      .filter((x) => x !== '');
    expect(verifyChain(SESSION, lines)).toMatchObject({
      ok: true,
      head: tails[1]?.authority.chainHead,
    });
    // The window end: tail_close, a last tail mirror with the final head, the evidence rewritten.
    const end = meta(h).conn.tailWindowEnd ?? 0;
    h.clock.ms = end + 1;
    await h.core.alarm();
    const last = h.progress[h.progress.length - 1];
    const closed = objectText(h.evidence, KEYS.chain)
      .split('\n')
      .filter((x) => x !== '');
    expect(JSON.parse(closed[closed.length - 1] ?? '{}')).toMatchObject({ kind: 'tail_close' });
    expect(verifyChain(SESSION, closed)).toMatchObject({
      ok: true,
      head: last?.authority.chainHead,
    });
    expect(JSON.parse(objectText(h.evidence, KEYS.suspend))).toEqual(last);
    // mirrorSeq is one counter across every progress mirror.
    expect(h.progress.map((p) => p.mirrorSeq)).toEqual(h.progress.map((_p, i) => i + 1));
  });

  it('a retried write holds exactly what suspend.json says, whatever was accepted since: chain and events alike', async () => {
    const { h, a, who } = await suspend();
    const carry = (seq: number) =>
      h.core.events(who, {
        streamId: a,
        origin: { streamId: a },
        events: [heartbeat(seq, 20_000 + seq)],
      });
    const evidence = () => {
      const lines = (key: string) =>
        objectText(h.evidence, key)
          .split('\n')
          .filter((x) => x !== '');
      const { authority } = SessionProgressMessage.parse(
        JSON.parse(objectText(h.evidence, KEYS.suspend)),
      );
      return { chain: lines(KEYS.chain), events: lines(KEYS.events), authority };
    };
    /** The three files agree: the chain ends at the message's head and length, and holds each event's leaf. */
    const agree = () => {
      const { chain, events, authority } = evidence();
      expect(
        verifyChain(SESSION, chain, { head: authority.chainHead, length: authority.chainLength }),
      ).toMatchObject({ ok: true });
      expect(verifyEventLines(chain, events)).toBe(true);
      const last = JSON.parse(events[events.length - 1] ?? '{}') as { gseq: number };
      expect(last.gseq).toBe(authority.lastEventSeq);
    };
    // The first tail's evidence fails in R2; a second tail is accepted before the retry, its mirror debounced.
    h.evidence.state.failPuts = 1;
    h.clock.ms += S;
    await carry(3);
    await fireDue(h);
    h.clock.ms += S;
    await carry(4);
    await fireDue(h);
    const { length } = meta(h).chain;
    h.clock.ms += 4 * S;
    await fireDue(h);
    expect(evidence().authority).toMatchObject({ chainLength: length - 1, lastEventSeq: 3 });
    agree();
    // The debounced mirror then brings the second tail.
    h.clock.ms += 60 * S;
    await fireDue(h);
    expect(evidence().authority).toMatchObject({ chainLength: length, lastEventSeq: 4 });
    agree();
  });

  it('an evidence line the contract no longer takes is a failed attempt, never a dead alarm', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await fireDue(h);
    h.clock.ms += S;
    await h.core.events(AUTH, { streamId: view.streamId, events: [heartbeat(1, 100)] });
    const [key, event] = [...h.kv.list<Record<string, unknown>>({ prefix: 'ev:' })][0] ?? [];
    if (key === undefined) throw new Error('no event');
    h.kv.put(key, { ...event, body: { kind: 'signal', sig: 'retired_kind', item: null } });
    const outbox = () =>
      h.kv.get<{ progress: { pending: number[]; attempts: number } }>('meta')?.progress;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      h.clock.ms = h.alarm.at ?? 0;
      await h.core.alarm();
      expect(outbox()).toMatchObject({ pending: [2], attempts: attempt });
      expect(h.alarm.at).toBeGreaterThan(h.clock.ms);
    }
    // Later alarms still close the tail window.
    h.clock.ms = (meta(h).conn.tailWindowEnd ?? 0) + 1;
    await h.core.alarm();
    expect(h.kv.get<{ tailClosed: boolean }>('meta')?.tailClosed).toBe(true);
    expect(h.alarm.at).toBeGreaterThan(h.clock.ms);
    // The shape is known again: the evidence and every message go out.
    h.kv.put(key, event);
    h.clock.ms = h.alarm.at ?? 0;
    await fireDue(h);
    expect(outbox()?.pending).toEqual([]);
    expect(h.progress.map((p) => p.kind)).toEqual(['start', 'suspend', 'tail']);
    expect(JSON.parse(objectText(h.evidence, KEYS.suspend))).toEqual(h.progress.at(-1));
  });

  it('giving up after 24 h never marks evidence as written: the next message rewrites it, and nothing loops', async () => {
    const { h, a, who } = await suspend();
    const stored = () => {
      const value = h.kv.get<{
        evidenceSeq: number;
        mirrorSeq: number;
        progress: { pending: number[]; since: number | null };
      }>('meta');
      if (value === undefined) throw new Error('no session');
      return value;
    };
    const written = stored().evidenceSeq;
    expect(written).toBe(stored().mirrorSeq);
    const before = objectText(h.evidence, KEYS.suspend);
    const carry = (seq: number) =>
      h.core.events(who, {
        streamId: a,
        origin: { streamId: a },
        events: [heartbeat(seq, 20_000 + seq)],
      });
    // A tail whose evidence R2 refuses. The tail window is far shorter, so the 24 hours are put in by hand.
    h.evidence.state.failPuts = Number.MAX_SAFE_INTEGER;
    h.clock.ms += S;
    await carry(3);
    await fireDue(h);
    expect(stored()).toMatchObject({ evidenceSeq: written, mirrorSeq: written + 1 });
    const meta24 = stored();
    h.kv.put('meta', {
      ...meta24,
      progress: { ...meta24.progress, since: h.clock.ms - MIRROR_GIVE_UP_MS },
    });
    h.clock.ms += 5 * S;
    await fireDue(h);
    // Dropped and logged with ids and counts only; what R2 holds is still what was last written.
    expect(h.lines.map((l) => JSON.parse(l) as unknown)).toEqual([
      expect.objectContaining({
        level: 'error',
        event: 'session.mirror_failed',
        data: { sessionId: expect.any(String), failures: 1 },
      }),
    ]);
    expect(stored()).toMatchObject({ evidenceSeq: written, progress: { pending: [] } });
    expect(objectText(h.evidence, KEYS.suspend)).toBe(before);
    // No alarm for the dropped message: the next is the end of the tail window.
    expect(h.alarm.at).toBe((meta(h).conn.tailWindowEnd ?? 0) + 1);
    // R2 is back: the next message, here the end of the window, rewrites the evidence.
    h.evidence.state.failPuts = 0;
    h.clock.ms = h.alarm.at ?? 0;
    await fireDue(h);
    const last = h.progress[h.progress.length - 1];
    expect(last?.mirrorSeq).toBe(written + 2);
    expect(JSON.parse(objectText(h.evidence, KEYS.suspend))).toEqual(last);
    expect(stored().evidenceSeq).toBe(written + 2);
    expect(h.alarm.at).toBeNull();
    expect(h.lines).toHaveLength(1);
  });

  it('through the route: a start on a suspended session answers the tail grant and still calls sessionStarted (W1-5)', async () => {
    const h = await sessionHarness();
    await h.startSession();
    const fake = h.session.sessions.values().next().value;
    if (fake === undefined || fake.alarm.at === null) throw new Error('no session');
    h.clock.ms = fake.alarm.at;
    await fake.core.alarm();
    expect(progressOf(h.queue.sent).map((p) => p.kind)).toEqual(['start', 'suspend']);
    h.clock.ms += 1000;
    const lobby = await h.login();
    const res = await h.request('POST', '/v1/session/start', {
      token: lobby,
      json: { rulesAcknowledged: true, photo: { skippedReason: 'declined' } },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { state: string; tail: { sessionToken: string } | null };
    expect(body).toEqual({
      state: 'suspended_awaiting_reschedule',
      sessionId: SESSION,
      tail: { sessionToken: expect.any(String), expiresAt: expect.any(String) },
    });
    expect(h.calls.filter((c) => c.method === 'sessionStarted')).toHaveLength(2);
    // The grant attaches to the suspended view only.
    const attached = await h.request('POST', '/v1/session/attach', {
      token: body.tail?.sessionToken ?? '',
    });
    expect(attached.status).toBe(200);
    expect(((await attached.json()) as { view: Record<string, unknown> }).view).toMatchObject({
      state: 'suspended_awaiting_reschedule',
    });
    const item = await h.request('GET', `/v1/session/items/${WRITTEN}`, {
      token: body.tail?.sessionToken ?? '',
    });
    expect(item.status).toBe(409);
    expect(await item.json()).toEqual({ error: 'suspended' });
  });

  it('through the route: after the tail window a start names its session and grants nothing (FX-6)', async () => {
    const h = await sessionHarness();
    await h.startSession();
    const fake = h.session.sessions.values().next().value;
    if (fake === undefined || fake.alarm.at === null) throw new Error('no session');
    h.clock.ms = fake.alarm.at;
    await fake.core.alarm();
    if (fake.alarm.at === null) throw new Error('no tail window');
    h.clock.ms = fake.alarm.at;
    await fake.core.alarm();
    const lobby = await h.login();
    const logged = h.lines.length;
    const res = await h.request('POST', '/v1/session/start', {
      token: lobby,
      json: { rulesAcknowledged: true, photo: { skippedReason: 'declined' } },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      state: 'suspended_awaiting_reschedule',
      sessionId: SESSION,
      tail: null,
    });
    // The answer names the session; nothing new is logged for it.
    expect(h.lines.slice(logged).join('\n')).not.toContain(SESSION);
  });
});
