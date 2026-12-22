// AT-M3a-04 (specs/m3a-session-authority.md §3.1, §3.2, A-3, R3 SR2-3; E5, E6, E31): pause against the auto-submit
// and the section deadlines, on SessionCore over fakes. The alarm at `deadline + 60 s` skips a paused session and the
// session is suspended after S; an outage that begins 60 s before the deadline is no pause (E5); one that spans the
// deadline is credited on return (E6). Timed package v2: no section opens or closes while paused, the section open at
// the pause gets the credit (capped at its own limit, SR2-3) and every later section opens that much later; a section
// whose deadline fell inside the first 120 s closes normally and gets nothing back (E31).
import { SessionViewV2 } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { DRAW_PREFIX, type StoredDraw } from './session-core-v2.js';
import { GRACE_MS } from './session-core.js';
import {
  AUTH,
  coreHarness,
  FORWARD,
  heartbeat,
  INLINE,
  keepAlive,
  makePackageV2,
  POOL,
  SECTION_SECONDS,
  startCore,
  startCoreV2,
  suspendAlarm,
  type CoreHarness,
} from './session.test-helpers.js';

const S = 1000;
const MIN = 60 * S;

const meta = (h: CoreHarness) => {
  const stored = h.kv.get<{
    state: string;
    deadlineAt: number;
    conn: { L: number; creditedSeconds: number; sectionCredit: Record<string, number> };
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
