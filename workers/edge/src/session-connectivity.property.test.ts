// AT-M3a-03, property half (specs/m3a-session-authority.md §3.2 "Determinism"): random contact sequences driven
// through three paths agree on the outcome: the pure functions (`settleAt`, `contactAt`), the object's request path
// (every contact a request, no alarm ever runs) and the object's alarm path (the same requests, with every alarm the
// object sets fired at its time in between). The deadline never moves backward, the caps hold, the deadline stays
// within the database cap, and the same inputs give the same state.
import { CONNECTIVITY_POLICY_V1 } from '@trace/shared/connectivity-policy';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { GRACE_MS } from './session-core.js';
import {
  applyCredit,
  applySuspend,
  contactAt,
  initialConn,
  settleAt,
  type ClockState,
  type Conn,
} from './session-connectivity.js';
import {
  AUTH,
  coreHarness,
  DURATION_SECONDS,
  MCQ,
  startCore,
  type CoreHarness,
} from './session.test-helpers.js';

const P = CONNECTIVITY_POLICY_V1;

interface Outcome {
  state: string;
  deadlineAt: number;
  creditedSeconds: number;
  creditedResumes: number;
  outageCount: number;
  suspendedAt: number | null;
}

const outcomeOf = (st: { state: string; deadlineAt: number; conn: Conn }): Outcome => ({
  state: st.state,
  deadlineAt: st.deadlineAt,
  creditedSeconds: st.conn.creditedSeconds,
  creditedResumes: st.conn.creditedResumes,
  outageCount: st.conn.outageCount,
  suspendedAt: st.conn.suspendedAt,
});

/** The pure model: each contact as a request (settle, then the contact), then the alarm's settle at `end`. */
const pure = (start: number, contacts: number[], end: number): Outcome => {
  let st: ClockState = {
    state: 'in_progress',
    deadlineAt: start + DURATION_SECONDS * 1000,
    conn: initialConn(P, start),
  };
  const settle = (now: number, alarm: boolean) => {
    const out = settleAt(st, now, P, GRACE_MS, alarm);
    if (out.kind === 'suspend') st = applySuspend(st, out.at, P, []);
    if (out.kind === 'finalise') st = { ...st, state: 'auto_submitted' };
  };
  for (const now of contacts) {
    settle(now, false);
    if (st.state !== 'in_progress') continue;
    const contacted = contactAt(st, now, P);
    if (contacted.kind === 'credit') st = applyCredit(st, now, contacted, []);
    st = { ...st, conn: { ...st.conn, L: now } };
  }
  settle(end, true);
  return outcomeOf(st);
};

const metaOf = (h: CoreHarness) => {
  const stored = h.kv.get<{ state: string; deadlineAt: number; conn: Conn }>('meta');
  if (stored === undefined) throw new Error('no session');
  return stored;
};

/** The object: each contact is an item read (a contact whatever it answers); `alarms` fires every alarm due between. */
const object = async (contacts: number[], end: number, alarms: boolean) => {
  const h = await coreHarness();
  await startCore(h);
  const start = h.clock.ms;
  const deadlines: number[] = [metaOf(h).deadlineAt];
  const fireUntil = async (until: number) => {
    let guard = 0;
    while (alarms && h.alarm.at !== null && h.alarm.at <= until && guard < 50) {
      h.clock.ms = h.alarm.at;
      await h.core.alarm();
      deadlines.push(metaOf(h).deadlineAt);
      guard += 1;
    }
  };
  for (const now of contacts) {
    await fireUntil(now - 1);
    h.clock.ms = now;
    await h.core.item(AUTH, MCQ);
    deadlines.push(metaOf(h).deadlineAt);
  }
  await fireUntil(end - 1);
  h.clock.ms = end;
  await h.core.alarm();
  deadlines.push(metaOf(h).deadlineAt);
  return { start, outcome: outcomeOf(metaOf(h)), deadlines, outages: metaOf(h).conn.outages };
};

/** Gaps between contacts: mostly short, some just over the pause, some long; never a whole second (no ties). */
const gaps = fc.array(
  fc.oneof(
    fc.integer({ min: 1_001, max: 119_999 }),
    fc.integer({ min: 120_001, max: 200_000 }),
    fc.integer({ min: 200_001, max: 1_900_000 }),
  ),
  { minLength: 1, maxLength: 8 },
);

describe('connectivity determinism (AT-M3a-03 property)', () => {
  it('the pure model, the request path and the alarm path agree; D never moves back; the caps hold', async () => {
    await fc.assert(
      fc.asyncProperty(gaps, fc.integer({ min: 1, max: 3_000_000 }), async (steps, tail) => {
        const probe = await coreHarness();
        const start = probe.clock.ms;
        const contacts: number[] = [];
        let at = start;
        for (const step of steps) {
          at += step;
          contacts.push(at);
        }
        const end = at + tail;
        const request = await object(contacts, end, false);
        const alarmed = await object(contacts, end, true);
        const model = pure(start, contacts, end);

        expect(request.outcome).toEqual(model);
        expect(alarmed.outcome).toEqual(model);
        for (const run of [request, alarmed]) {
          run.deadlines.forEach((d, i) => {
            expect(d).toBeGreaterThanOrEqual(run.deadlines[Math.max(0, i - 1)] ?? d);
          });
        }
        expect(model.creditedSeconds).toBeLessThanOrEqual(P.creditMaxSeconds);
        expect(model.creditedResumes).toBeLessThanOrEqual(P.resumesMax);
        // The database cap: started_at + (total_time + creditMax) s, exactly, with no tolerance (§1.8).
        expect(model.deadlineAt).toBeLessThanOrEqual(
          start + (DURATION_SECONDS + P.creditMaxSeconds) * 1000,
        );
        expect(model.deadlineAt).toBe(start + (DURATION_SECONDS + model.creditedSeconds) * 1000);
        // The jobs consumer's invariant (session_disconnects CHECKs): every recorded outage ends after it began,
        // its seconds are the floor of its length, and only a contact credits (a suspension never does).
        for (const outage of [...request.outages, ...alarmed.outages]) {
          expect(outage.to).toBeGreaterThan(outage.from);
          expect(outage.seconds).toBe(Math.floor((outage.to - outage.from) / 1000));
          expect(outage.seconds).toBeGreaterThanOrEqual(P.pauseAfterSeconds);
          expect(outage.credited).toBe(outage.endedBy === 'contact');
        }
        // Same inputs, same state.
        const again = await object(contacts, end, false);
        expect(again.outcome).toEqual(request.outcome);
      }),
      { numRuns: 40 },
    );
  });
});
