// AT-M3a-03 (specs/m3a-session-authority.md A-1 to A-5, A-31, §3.2, §1.8; E1-E8, E27): the credit rules. The pure
// functions first (contact, outage, pause, whole-outage credit in whole seconds, the caps, suspension at `now > S` and
// credit at `R <= S`, no partial credit, nothing on a suspended session), then the same rules through SessionCore:
// a re-login is one gap and one resume (E7), a quick device switch with no resume left is allowed (E8), and an
// abandoned session is suspended, not auto-submitted (E27). Timed package v2 credit is in session-do.pause.test.ts.
import { CONNECTIVITY_POLICY_V1 } from '@trace/shared/connectivity-policy';
import { describe, expect, it } from 'vitest';
import { GRACE_MS } from './session-core.js';
import {
  applyCredit,
  applySuspend,
  connectivityAt,
  contactAt,
  initialConn,
  policyOf,
  settleAt,
  suspendAt,
  tailWindowEndOf,
  type ClockState,
} from './session-connectivity.js';
import {
  AUTH,
  coreHarness,
  DURATION_SECONDS,
  heartbeat,
  keepAlive,
  startCore,
  type CoreHarness,
} from './session.test-helpers.js';

const P = CONNECTIVITY_POLICY_V1;
const T0 = Date.UTC(2026, 9, 18, 9, 0, 0);
const S = 1000;
const MIN = 60 * S;
const DURATION = 7200; // a long test, so the deadline is never the limit unless a case says so

const fresh = (durationSeconds = DURATION, at = T0): ClockState => ({
  state: 'in_progress',
  deadlineAt: at + durationSeconds * S,
  conn: initialConn(P, at),
});

/** A request at `now` on the pure model, as the object runs it: settle, then (still running) the contact. */
const request = (st: ClockState, now: number): ClockState => {
  const settled = settleAt(st, now, P, GRACE_MS, false);
  if (settled.kind === 'suspend') return applySuspend(st, settled.at, P, []);
  if (settled.kind === 'finalise') return { ...st, state: 'auto_submitted' };
  if (st.state !== 'in_progress') return st;
  const contacted = contactAt(st, now, P);
  const next = contacted.kind === 'credit' ? applyCredit(st, now, contacted, []) : st;
  return { ...next, conn: { ...next.conn, L: now } };
};

describe('the pinned policy (A-30)', () => {
  it('knows conn-v1 with the Q38 values and refuses an id it does not know', () => {
    expect(policyOf('conn-v1')).toEqual({
      id: 'conn-v1',
      pauseAfterSeconds: 120,
      creditMaxSeconds: 1800,
      resumesMax: 3,
      pausedEditToleranceSeconds: 15,
      nearThresholdSeconds: 180,
      tailWindowSeconds: 900,
    });
    expect(() => policyOf('conn-v2')).toThrow('connectivity_policy_unknown');
  });
});

describe('contact, outage and pause (A-1, A-2)', () => {
  it('E1: a gap of 90 s, or exactly 120 s, is no outage; one millisecond more is', () => {
    const st = fresh();
    for (const gap of [90 * S, 120 * S]) {
      expect(contactAt(st, T0 + gap, P)).toEqual({ kind: 'none' });
      expect(connectivityAt(st, T0 + gap, P).paused).toBe(false);
    }
    expect(contactAt(st, T0 + 120 * S + 1, P)).toMatchObject({ kind: 'credit', seconds: 120 });
    expect(connectivityAt(st, T0 + 120 * S + 1, P).paused).toBe(true);
  });

  it('a pause that would begin at or after the deadline is no outage (E5): the deadline and its grace apply', () => {
    const st = fresh(DURATION, T0);
    const late = { ...st, conn: { ...st.conn, L: st.deadlineAt - 60 * S } };
    expect(connectivityAt(late, st.deadlineAt + 30 * S, P).paused).toBe(false);
    expect(contactAt(late, st.deadlineAt + 30 * S, P)).toEqual({ kind: 'none' });
    expect(settleAt(late, st.deadlineAt + GRACE_MS, P, GRACE_MS, true)).toEqual({
      kind: 'finalise',
    });
    expect(settleAt(late, st.deadlineAt + GRACE_MS, P, GRACE_MS, false)).toEqual({ kind: 'none' });
    expect(settleAt(late, st.deadlineAt + GRACE_MS + 1, P, GRACE_MS, false)).toEqual({
      kind: 'finalise',
    });
  });

  it('E6: an outage that spans the deadline, begun 10 min before it, is paused past deadline + 60 s', () => {
    const st = fresh(DURATION, T0);
    const l = st.deadlineAt - 10 * MIN;
    const spanning = { ...st, conn: { ...st.conn, L: l } };
    expect(settleAt(spanning, st.deadlineAt + GRACE_MS, P, GRACE_MS, true)).toEqual({
      kind: 'none',
    });
    const back = request(spanning, l + 20 * MIN);
    expect(back.state).toBe('in_progress');
    expect(back.deadlineAt).toBe(st.deadlineAt + 20 * MIN);
    // The time left at the return is the time left at the last contact.
    expect(back.deadlineAt - (l + 20 * MIN)).toBe(10 * MIN);
  });

  it('counts an outage up to 180 s as near the threshold (context only, A-8)', () => {
    const near = request(fresh(), T0 + 150 * S);
    expect(near.conn).toMatchObject({ outageCount: 1, outagesNearThreshold: 1 });
    const far = request(near, T0 + 150 * S + 181 * S);
    expect(far.conn).toMatchObject({ outageCount: 2, outagesNearThreshold: 1 });
  });
});

describe('whole-outage credit in whole seconds (A-3, §1.8)', () => {
  it('E2: a 20-minute outage is credited whole: deadline + 20 min, one resume used', () => {
    const st = request(fresh(), T0 + 20 * MIN + 400);
    expect(st.deadlineAt).toBe(T0 + DURATION * S + 20 * MIN);
    expect(st.conn).toMatchObject({
      creditedSeconds: 1200,
      creditedResumes: 1,
      outageCount: 1,
      outageSecondsSum: 1200,
      L: T0 + 20 * MIN + 400,
    });
    expect(st.conn.outages).toEqual([
      {
        from: T0,
        to: T0 + 20 * MIN + 400,
        seconds: 1200,
        credited: true,
        endedBy: 'contact',
        servedBefore: [],
      },
    ]);
  });

  it('three outages of 600.4 s each end exactly at the database cap started_at + duration + 1800 s', () => {
    const duration = 1200;
    let st = fresh(duration);
    let at = T0;
    for (let k = 0; k < 3; k += 1) {
      at += 600_400;
      st = request(st, at);
      expect(st.state).toBe('in_progress');
    }
    expect(st.conn).toMatchObject({ creditedSeconds: 1800, creditedResumes: 3 });
    expect(st.deadlineAt).toBe(T0 + (duration + P.creditMaxSeconds) * S);
  });

  it('E3: 25 min after 10 min credited is not creditable: suspended at S (the last ms whose floor fits 20 min)', () => {
    const credited = request(fresh(), T0 + 10 * MIN);
    const l = credited.conn.L;
    expect(suspendAt(credited.conn, P)).toBe(l + 20 * MIN + 999);
    // R <= S: credited (the floored gap fits the 20 min left).
    expect(request(credited, l + 20 * MIN + 999).conn.creditedSeconds).toBe(1800);
    // now > S: suspended at S, nothing credited (no partial credit).
    const suspended = request(credited, l + 25 * MIN);
    expect(suspended.state).toBe('suspended_awaiting_reschedule');
    expect(suspended.deadlineAt).toBe(credited.deadlineAt);
    expect(suspended.conn).toMatchObject({
      creditedSeconds: 600,
      creditedResumes: 1,
      suspendedAt: l + 20 * MIN + 999,
      outageCount: 2,
    });
    expect(suspended.conn.outages[1]).toMatchObject({
      from: l,
      to: l + 20 * MIN + 999,
      seconds: 1200,
      credited: false,
      endedBy: 'suspend',
    });
    // The tail window: max(S, L + creditMax) + 15 min (R3 SR2-2); credit was given, so S is the earlier of the two.
    expect(suspended.conn.tailWindowEnd).toBe(l + 45 * MIN);
    expect(tailWindowEndOf(credited.conn, P, l + 20 * MIN + 999)).toBe(l + 45 * MIN);
  });

  it('E4: with three resumes used a fourth outage over 2 min suspends at L + 120 s', () => {
    let st = fresh();
    let at = T0;
    for (let k = 0; k < 3; k += 1) {
      at += 3 * MIN;
      st = request(st, at);
    }
    expect(st.conn.creditedResumes).toBe(3);
    expect(suspendAt(st.conn, P)).toBe(at + 120 * S);
    expect(request(st, at + 120 * S)).toMatchObject({ state: 'in_progress' });
    const out = request(st, at + 3 * MIN);
    expect(out).toMatchObject({ state: 'suspended_awaiting_reschedule' });
    expect(out.conn.suspendedAt).toBe(at + 120 * S);
    expect(out.conn.tailWindowEnd).toBe(at + 30 * MIN + 15 * MIN);
  });

  it('W1-11: with nothing credited S is L + 30 min + 999 ms and the tail window ends at L + 45 min + 999 ms', () => {
    // The last millisecond whose floored gap (1,800 s) still fits the credit: credited at S, suspended after it.
    const s = T0 + 30 * MIN + 999;
    expect(suspendAt(fresh().conn, P)).toBe(s);
    expect(request(fresh(), s).conn).toMatchObject({ creditedSeconds: 1800, creditedResumes: 1 });
    const out = request(fresh(), s + 1);
    expect(out.conn).toMatchObject({ suspendedAt: s, tailWindowEnd: T0 + 45 * MIN + 999 });
    // One credited second is enough for L + creditMax to be the later: exactly L + 45 min again.
    const conn = { ...fresh().conn, creditedSeconds: 1, creditedResumes: 1 };
    expect(suspendAt(conn, P)).toBe(T0 + 30 * MIN - 1);
    expect(tailWindowEndOf(conn, P, suspendAt(conn, P))).toBe(T0 + 45 * MIN);
  });

  it('W1-11: with no resume left S is the pause, whatever credit is left, and the window ends at L + 45 min', () => {
    const conn = { ...fresh().conn, creditedResumes: P.resumesMax };
    expect(suspendAt(conn, P)).toBe(T0 + 120 * S);
    expect(tailWindowEndOf(conn, P, suspendAt(conn, P))).toBe(T0 + 45 * MIN);
    // With resumes left but the credit used up, S is not before the pause either.
    const spent = { ...fresh().conn, creditedSeconds: P.creditMaxSeconds, creditedResumes: 1 };
    expect(suspendAt(spent, P)).toBe(T0 + 120 * S);
  });

  it('a suspended session takes no contact, credit or resume, and time changes nothing', () => {
    const st = request(fresh(), T0 + 40 * MIN);
    expect(st.state).toBe('suspended_awaiting_reschedule');
    expect(contactAt(st, T0 + 41 * MIN, P)).toEqual({ kind: 'none' });
    expect(settleAt(st, T0 + 10 * 60 * MIN, P, GRACE_MS, true)).toEqual({ kind: 'none' });
    expect(request(st, T0 + 41 * MIN)).toEqual(st);
  });

  it('E27 (pure): silence from the start is suspended at S on the alarm path, never auto-submitted', () => {
    const st = fresh(1200);
    const s = suspendAt(st.conn, P);
    expect(s).toBeGreaterThan(st.deadlineAt + GRACE_MS);
    expect(settleAt(st, st.deadlineAt + GRACE_MS, P, GRACE_MS, true)).toEqual({ kind: 'none' });
    expect(settleAt(st, s, P, GRACE_MS, true)).toEqual({ kind: 'none' });
    expect(settleAt(st, s + 1, P, GRACE_MS, true)).toEqual({ kind: 'suspend', at: s });
  });
});

// ---- through SessionCore --------------------------------------------------------------------------------------------

const meta = (h: CoreHarness) => {
  const stored = h.kv.get<{
    state: string;
    deadlineAt: number;
    streamCount: number;
    conn: ClockState['conn'];
  }>('meta');
  if (stored === undefined) throw new Error('no session');
  return stored;
};

const nonce = (n: number) => `session-nonce-${String(n).padStart(4, '0')}-abcdef`;

describe('re-login accounting through the object (A-5, §3.3)', () => {
  it('E7: a re-login on a second device during a 5-minute outage is one gap and one resume', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    h.clock.ms += 5 * MIN;
    const again = await startCore(h, { nonce: nonce(2) });
    expect(Date.parse(again.view.deadlineAt)).toBe(Date.parse(view.deadlineAt) + 5 * MIN);
    expect(meta(h).conn).toMatchObject({
      creditedSeconds: 300,
      creditedResumes: 1,
      reloginCount: 1,
      outageCount: 1,
    });
  });

  it('a re-login without an outage consumes a resume while any is left; an amnesty consumes none (A-20)', async () => {
    const h = await coreHarness();
    await startCore(h);
    h.clock.ms += 40 * S;
    await startCore(h, { nonce: nonce(2) });
    expect(meta(h).conn).toMatchObject({ creditedResumes: 1, reloginCount: 1, amnestyRelogins: 0 });
    h.clock.ms += 40 * S;
    await startCore(h, { nonce: nonce(3), amnesty: true });
    expect(meta(h).conn).toMatchObject({ creditedResumes: 1, reloginCount: 2, amnestyRelogins: 1 });
    expect(meta(h).conn.creditedSeconds).toBe(0);
  });

  it('E8: a quick device switch (40 s) with three resumes used is allowed; nothing is credited or suspended', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    for (let n = 2; n <= 4; n += 1) {
      h.clock.ms += 40 * S;
      await startCore(h, { nonce: nonce(n) });
    }
    expect(meta(h).conn).toMatchObject({ creditedResumes: 3, reloginCount: 3 });
    h.clock.ms += 40 * S;
    const fifth = await startCore(h, { nonce: nonce(5) });
    expect(fifth.view.state).toBe('in_progress');
    expect(fifth.view.deadlineAt).toBe(view.deadlineAt);
    expect(meta(h).conn).toMatchObject({ creditedResumes: 3, reloginCount: 4, creditedSeconds: 0 });
    // The view shows the pinned policy's limits and the credit so far, never a context counter (A-8).
    expect(fifth.view.connectivity).toEqual({
      policyId: 'conn-v1',
      creditedSeconds: 0,
      creditedResumes: 3,
      creditMaxSeconds: 1800,
      resumesMax: 3,
    });
  });

  it('a reload with the same token (attach) is not a resume', async () => {
    const h = await coreHarness();
    await startCore(h);
    h.clock.ms += 30 * S;
    expect((await h.core.attach(AUTH)).ok).toBe(true);
    expect(meta(h).conn).toMatchObject({ creditedResumes: 0, reloginCount: 0 });
  });
});

describe('abandonment looks like an outage (A-31, E27)', () => {
  it('a session silent from some point is suspended at S by the alarm, not auto-submitted at deadline + 60 s', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await keepAlive(h, view.streamId, 1, h.clock.ms + 5 * MIN);
    const l = meta(h).conn.L;
    const deadline = Date.parse(view.deadlineAt);
    expect(h.alarm.at).toBe(l + (P.creditMaxSeconds + 1) * S);
    expect(h.alarm.at).toBeGreaterThan(deadline + GRACE_MS);

    h.clock.ms = deadline + GRACE_MS;
    await h.core.alarm();
    expect(meta(h).state).toBe('in_progress');

    const at = h.alarm.at;
    if (at === null) throw new Error('no alarm');
    h.clock.ms = at;
    await h.core.alarm();
    expect(meta(h).state).toBe('suspended_awaiting_reschedule');
    expect(meta(h).conn.suspendedAt).toBe(at - 1);
    expect(h.queue.sent).toEqual([]);
    expect(DURATION_SECONDS * S).toBeLessThan(P.creditMaxSeconds * S);
  });

  it('a contact at exactly S is credited; one millisecond later the request suspends (both paths agree on S)', async () => {
    for (const offset of [0, 1]) {
      const h = await coreHarness();
      const { view } = await startCore(h);
      const s = suspendAt(meta(h).conn, P);
      h.clock.ms = s + offset;
      const out = await h.core.events(AUTH, { streamId: view.streamId, events: [heartbeat(1)] });
      if (offset === 0) {
        // Credited, and the outage retired the stream (A-7): this batch is refused, nothing stored.
        expect(out).toEqual({
          ok: false,
          error: 'stream_closed',
          ackSeq: 0,
          streamId: view.streamId,
        });
        expect(meta(h).conn.creditedSeconds).toBe(P.creditMaxSeconds);
        expect(meta(h).state).toBe('in_progress');
      } else {
        expect(out).toEqual({ ok: false, error: 'suspended' });
        expect(meta(h).state).toBe('suspended_awaiting_reschedule');
        expect(meta(h).conn.suspendedAt).toBe(s);
      }
    }
  });
});
