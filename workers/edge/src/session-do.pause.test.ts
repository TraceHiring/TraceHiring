// AT-M3a-04 (specs/m3a-session-authority.md §3.1, §3.2, A-3, R3 SR2-3; E5, E6, E31): pause against the auto-submit
// and the section deadlines, on SessionCore over fakes. The alarm at `deadline + 60 s` skips a paused session and the
// session is suspended after S; an outage that begins 60 s before the deadline is no pause (E5); one that spans the
// deadline is credited on return (E6). Timed package v2: no section opens or closes while paused, the section open at
// the pause gets the credit (capped at its own limit, SR2-3) and every later section opens that much later; a section
// whose deadline fell inside the first 120 s closes normally and gets nothing back (E31), but an answer typed before
// that deadline is kept: a retired stream's answer is checked at the time its stamp stands for (FX-2).
import { SessionViewV2 } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { DRAW_PREFIX, type StoredDraw } from './session-core-v2.js';
import { GRACE_MS } from './session-core.js';
import {
  AUTH,
  choice,
  coreHarness,
  finish,
  FORWARD,
  heartbeat,
  INLINE,
  keepAlive,
  makePackageV2,
  POOL,
  SECTION_SECONDS,
  serveCore,
  startCore,
  startCoreV2,
  suspendAlarm,
  text,
  timedUntil,
  type CoreHarness,
} from './session.test-helpers.js';

const S = 1000;
const MIN = 60 * S;

const meta = (h: CoreHarness) => {
  const stored = h.kv.get<{
    state: string;
    deadlineAt: number;
    finishes?: Record<string, number>;
    conn: {
      L: number;
      creditedSeconds: number;
      pausedEditRefusals: number;
      sectionCredit: Record<string, number>;
    };
  }>('meta');
  if (stored === undefined) throw new Error('no session');
  return stored;
};

const draws = (h: CoreHarness): string[] =>
  [...h.kv.list<StoredDraw>({ prefix: DRAW_PREFIX })].map(([, d]) => d.sectionId);

const attachV2 = async (h: CoreHarness) => {
  const out = await h.core.attach(AUTH);
  if (!out.ok || out.kind !== 'live') throw new Error('attach refused');
  return SessionViewV2.parse(out.view);
};

describe('pause against the auto-submit (A-2, A-31)', () => {
  it('the alarm at deadline + 60 s skips a paused session; past S the alarm suspends it', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    const deadline = Date.parse(view.deadlineAt);
    // Last contact 10 min before the deadline: the pause begins before it.
    await keepAlive(h, view.streamId, 1, deadline - 10 * MIN);
    const l = meta(h).conn.L;
    h.clock.ms = deadline + GRACE_MS;
    await h.core.alarm();
    expect(meta(h).state).toBe('in_progress');
    expect(h.alarm.at).toBe(suspendAlarm(l));
    h.clock.ms = suspendAlarm(l);
    await h.core.alarm();
    expect(meta(h).state).toBe('suspended_awaiting_reschedule');
  });

  it('E5: an outage beginning 60 s before the deadline is no pause: auto-submit at deadline + 60 s, later events closed', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    const deadline = Date.parse(view.deadlineAt);
    const seq = await keepAlive(h, view.streamId, 1, deadline - 60 * S);
    await h.core.events(AUTH, { streamId: view.streamId, events: [heartbeat(seq, seq * 100)] });
    expect(h.alarm.at).toBe(deadline + GRACE_MS);
    h.clock.ms = deadline + GRACE_MS;
    await h.core.alarm();
    expect(meta(h).state).toBe('auto_submitted');
    h.clock.ms += 10 * MIN;
    expect(
      await h.core.events(AUTH, { streamId: view.streamId, events: [heartbeat(seq + 1)] }),
    ).toEqual({ ok: false, error: 'closed' });
  });

  it('E6: an outage spanning the deadline, begun 10 min before, is credited on return: 10 min left', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    const deadline = Date.parse(view.deadlineAt);
    await keepAlive(h, view.streamId, 1, deadline - 10 * MIN);
    const l = meta(h).conn.L;
    h.clock.ms = deadline + GRACE_MS;
    await h.core.alarm();
    h.clock.ms = l + 20 * MIN;
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach refused');
    expect(Date.parse(attached.view.deadlineAt)).toBe(deadline + 20 * MIN);
    expect(Date.parse(attached.view.deadlineAt) - h.clock.ms).toBe(deadline - l);
    expect(attached.view.connectivity).toMatchObject({ creditedSeconds: 1200, creditedResumes: 1 });
    expect(meta(h).state).toBe('in_progress');
  });
});

describe('timed package v2: sections while paused (§3.1, SR2-3, E31)', () => {
  it('sections A and B offline across both deadlines: A closes normally (E31), B is frozen open and credited to its limit', async () => {
    const h = await coreHarness(makePackageV2({ timed: true }));
    const t0 = h.clock.ms;
    const { view } = await startCoreV2(h);
    // Last contact at t0 + 300 s: the pause begins at t0 + 420 s, after POOL's deadline (t0 + 400 s).
    await keepAlive(h, view.streamId, 1, t0 + 300 * S + 1);
    expect(meta(h).conn.L).toBe(t0 + 300 * S);
    // The alarm is the section deadline (before the pause), then nothing until S (a pause comes first).
    expect(h.alarm.at).toBe(t0 + SECTION_SECONDS * S);
    h.clock.ms = t0 + SECTION_SECONDS * S;
    await h.core.alarm();
    expect(draws(h)).toEqual([POOL, FORWARD]);
    expect(h.alarm.at).toBe(suspendAlarm(t0 + 300 * S));
    // Past FORWARD's own deadline (t0 + 800 s) while paused: no section closes, INLINE is never entered or drawn.
    h.clock.ms = t0 + 900 * S;
    await h.core.alarm();
    expect(draws(h)).toEqual([POOL, FORWARD]);
    expect(h.progress.filter((p) => p.kind === 'section')).toHaveLength(1);

    // Back at t0 + 1100 s: the outage is 800 s. FORWARD (open at the pause) gets at most what brings it back to its
    // 400 s limit (700 s), so INLINE opens 700 s later; the session deadline moves by the whole 800 s.
    h.clock.ms = t0 + 1100 * S;
    const back = await attachV2(h);
    expect(back.sections.map((s) => [s.id, s.state, s.deadlineAt])).toEqual([
      [POOL, 'closed', new Date(t0 + 400 * S).toISOString()],
      [FORWARD, 'open', new Date(t0 + 1500 * S).toISOString()],
      [INLINE, 'not_entered', undefined],
    ]);
    expect(Date.parse(back.deadlineAt)).toBe(t0 + (1200 + 800) * S);
    expect(meta(h).conn.sectionCredit).toEqual({ [FORWARD]: 700 * S });
    // FORWARD has exactly its limit left.
    expect(t0 + 1500 * S - h.clock.ms).toBe(SECTION_SECONDS * S);
  });

  it('a section open at the last contact gets the whole outage: it has the time it had then', async () => {
    const h = await coreHarness(makePackageV2({ timed: true }));
    const t0 = h.clock.ms;
    await startCoreV2(h);
    // Silent from start: POOL open at the pause (t0 + 120 s); back after 10 min.
    h.clock.ms = t0 + 10 * MIN;
    const back = await attachV2(h);
    expect(back.sections.map((s) => [s.state, s.deadlineAt])).toEqual([
      ['open', new Date(t0 + (400 + 600) * S).toISOString()],
      ['not_entered', undefined],
      ['not_entered', undefined],
    ]);
    expect(draws(h)).toEqual([POOL]);
    // POOL had 400 s at the last contact and has 400 s now.
    expect(t0 + 1000 * S - h.clock.ms).toBe(SECTION_SECONDS * S);
  });

  it('the tail of a suspended session draws no section that would have opened after the pause', async () => {
    const h = await coreHarness(makePackageV2({ timed: true }));
    const { view } = await startCoreV2(h);
    // Silent from start: the pause (120 s) falls inside POOL; FORWARD and INLINE would open at 400 s and 800 s.
    h.clock.ms = h.alarm.at ?? 0;
    await h.core.alarm();
    expect(meta(h).state).toBe('suspended_awaiting_reschedule');
    expect(draws(h)).toEqual([POOL]);
    h.clock.ms += S;
    expect(
      await h.core.events(AUTH, {
        streamId: view.streamId,
        origin: { streamId: view.streamId },
        events: [heartbeat(1)],
      }),
    ).toMatchObject({ ok: true, ackSeq: 1 });
    expect(draws(h)).toEqual([POOL]);
  });
});

// FX-2: `at = min(L + (t - tMaxAcked), L + pauseAfter)`. POOL (positions 1 to 3) closes at 400 s, so its grace ends at
// 460 s. With the last contact at 350 s the pause begins at 470 s: a check at the pause would refuse every edit too.
describe('timed package v2: the answers of a stream an outage retired (FX-2, A-7)', () => {
  const POOL_ENDS = SECTION_SECONDS * S;
  const answer = (h: CoreHarness, position: number) => h.kv.get(`ans:${position}`);
  const timed = () => coreHarness(makePackageV2({ timed: true }));
  type Batch = Parameters<CoreHarness['core']['events']>[1]['events'];
  const carry = (h: CoreHarness, streamId: string, origin: string, events: Batch) =>
    h.core.events(AUTH, { streamId, origin: { streamId: origin }, events });
  /** In contact until `last` (s), then back after `gap` (s) with a new stream. */
  const outage = async (last: number, gap: number) => {
    const h = await timed();
    const { t0, stream, next } = await timedUntil(h, last * S, [1, 2, 3]);
    h.clock.ms = t0 + (last + gap) * S;
    const fresh = (await attachV2(h)).streamId;
    return { h, t0, stream, next, fresh };
  };

  it('keeps what was typed before the section closed, up to its grace; one ms later is refused, each edit by its own stamp', async () => {
    const { h, stream, next, fresh } = await outage(350, 20 * 60);
    const drawn = draws(h);
    const out = await carry(h, fresh, stream, [
      choice(next, 1, 'a', 390 * S),
      choice(next + 1, 2, 'b', POOL_ENDS + GRACE_MS),
      choice(next + 2, 3, 'c', POOL_ENDS + GRACE_MS + 1),
      choice(next + 3, 1, 'd', 480 * S),
    ]);
    expect(out).toMatchObject({ ok: true, ackSeq: next + 3, refusedSeqs: [next + 2, next + 3] });
    expect(answer(h, 1)).toMatchObject({ choice: 'a' });
    expect(answer(h, 2)).toMatchObject({ choice: 'b' });
    expect(answer(h, 3)).toBeUndefined();
    // Refused by the section clock, not as edits of the pause; and an earlier instant draws nothing.
    expect(meta(h).conn.pausedEditRefusals).toBe(0);
    expect(draws(h)).toEqual(drawn);
  });

  it('a section that closes at most 60 s before the pause keeps every edit up to the paused-edit edge, none past it', async () => {
    // The pause begins at 440 s, inside POOL's grace; the edge is 320 + 120 + 15 s.
    const { h, stream, next, fresh } = await outage(320, 10 * 60);
    const out = await carry(h, fresh, stream, [
      choice(next, 1, 'a', 330 * S),
      choice(next + 1, 2, 'b', 455 * S),
      choice(next + 2, 3, 'c', 455 * S + 1),
    ]);
    expect(out).toMatchObject({ ok: true, refusedSeqs: [next + 2] });
    expect(answer(h, 1)).toMatchObject({ choice: 'a' });
    expect(answer(h, 2)).toMatchObject({ choice: 'b' });
    expect(answer(h, 3)).toBeUndefined();
    expect(meta(h).conn.pausedEditRefusals).toBe(1);
  });

  it('a stream with nothing acknowledged is measured from its first carried heartbeat or answer', async () => {
    const h = await timed();
    const { t0, stream } = await timedUntil(h, 350 * S, [1, 2, 3]);
    // A reload whose new stream never got an event through: its page clock is its own.
    const empty = (await attachV2(h)).streamId;
    expect(empty).not.toBe(stream);
    h.clock.ms = t0 + 950 * S;
    const fresh = (await attachV2(h)).streamId;
    const out = await carry(h, fresh, empty, [
      heartbeat(1, 7 * S),
      choice(2, 1, 'a', 7 * S + 110 * S),
      choice(3, 2, 'b', 7 * S + 110 * S + 1),
    ]);
    expect(out).toMatchObject({ ok: true, ackSeq: 3, refusedSeqs: [3] });
    expect(answer(h, 1)).toMatchObject({ choice: 'a' });
    expect(answer(h, 2)).toBeUndefined();
  });

  it('several outages: each stream is measured from the last contact before its own', async () => {
    const { h, t0, stream, next, fresh } = await outage(350, 600);
    // FORWARD was open at the first pause (470 s): 550 s of credit bring it back to its limit, so it ends at 1,350 s.
    expect(meta(h).conn.sectionCredit).toEqual({ [FORWARD]: 550 * S });
    await serveCore(h, [4]);
    const seq = await keepAlive(h, fresh, 1, t0 + 1300 * S);
    expect(
      await h.core.events(AUTH, { streamId: fresh, events: [heartbeat(seq, 1300 * S)] }),
    ).toMatchObject({ ok: true });
    // The second outage, over FORWARD's end.
    h.clock.ms = t0 + 1600 * S;
    const third = (await attachV2(h)).streamId;
    expect(
      await carry(h, third, fresh, [
        text(seq + 1, 4, 0, 0, 'in time', 1340 * S),
        text(seq + 2, 4, 7, 0, '!', 1410 * S),
        text(seq + 3, 4, 8, 0, 'late', 1410 * S + 1),
      ]),
    ).toMatchObject({ ok: true, refusedSeqs: [seq + 3] });
    expect(answer(h, 4)).toMatchObject({ text: 'in time!' });
    // The first stream's window is still open, and its edits are still measured from 350 s.
    expect(
      await carry(h, third, stream, [
        choice(next, 1, 'a', 390 * S),
        choice(next + 1, 2, 'b', 461 * S),
      ]),
    ).toMatchObject({ ok: true, refusedSeqs: [next + 1] });
    expect(answer(h, 1)).toMatchObject({ choice: 'a' });
    expect(answer(h, 2)).toBeUndefined();
  });

  it.each(['one batch', 'two batches'])(
    'an edit, then the section.finish typed after it, in %s: the edit is kept',
    async (how) => {
      // Back when POOL is over (nothing left to finish), and when it is still open (credited).
      for (const [last, gap] of [
        [350, 1200],
        [100, 600],
      ] as const) {
        const { h, t0, stream, next, fresh } = await outage(last, gap);
        const typed = (last + 10) * S;
        const events: Batch = [choice(next, 1, 'a', typed), finish(next + 1, POOL, typed + S)];
        for (const batch of how === 'one batch' ? [events] : events.map((event) => [event])) {
          const out = await carry(h, fresh, stream, batch);
          expect(out).toMatchObject({ ok: true });
          expect(out).not.toHaveProperty('refusedSeqs');
        }
        expect(answer(h, 1)).toMatchObject({ choice: 'a' });
        // The carried finish is as before: it closes a section that is open now, at the time it arrives.
        const open = last === 100;
        expect(meta(h).finishes).toEqual(open ? { [POOL]: t0 + (last + gap) * S } : {});
        if (!open) continue;
        // Finished: an edit after it is refused, whatever its stamp.
        expect(
          await carry(h, fresh, stream, [choice(next + 2, 2, 'b', typed + 2 * S)]),
        ).toMatchObject({ ok: true, refusedSeqs: [next + 2] });
      }
    },
  );

  it('a section finished meanwhile on the new stream takes no carried edit', async () => {
    const { h, stream, next, fresh } = await outage(100, 600);
    await h.core.events(AUTH, { streamId: fresh, events: [finish(1, POOL)] });
    expect(await carry(h, fresh, stream, [choice(next, 1, 'a', 110 * S)])).toMatchObject({
      ok: true,
      refusedSeqs: [next],
    });
    expect(answer(h, 1)).toBeUndefined();
  });

  it('a superseded stream no outage retired is checked at the time its carry arrives, as before', async () => {
    for (const late of [0, 1]) {
      const h = await timed();
      const { t0, stream, next } = await timedUntil(h, 350 * S, [1, 2, 3]);
      const second = (await attachV2(h)).streamId;
      await keepAlive(h, second, 1, t0 + POOL_ENDS + GRACE_MS + late);
      const out = await carry(h, second, stream, [choice(next, 1, 'a', 390 * S)]);
      expect(out).toMatchObject({ ok: true, ackSeq: next });
      if (late === 0) expect(out).not.toHaveProperty('refusedSeqs');
      else expect(out).toMatchObject({ refusedSeqs: [next] });
    }
  });
});
