// AT-M3a-03, property half (specs/m3a-session-authority.md §3.2 "Determinism", §3.3, R3 SR2-5): random sequences of
// contacts and re-logins (with or without an operator amnesty) driven through three paths agree on the outcome: the
// pure functions (`settleAt`, `contactAt`) with §3.3's re-login rule, the object's request path (every step a request,
// no alarm in between) and the object's alarm path (the same requests, with every alarm the object sets fired at its
// time in between). The deadline never moves backward, the caps hold, the deadline stays within the database cap, a
// re-login alone never credits or suspends, and the same inputs give the same state.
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
  startInput,
  type CoreHarness,
} from './session.test-helpers.js';

const P = CONNECTIVITY_POLICY_V1;

interface Outcome {
  state: string;
  deadlineAt: number;
  creditedSeconds: number;
  creditedResumes: number;
  outageCount: number;
  reloginCount: number;
  amnestyRelogins: number;
  suspendedAt: number | null;
}

/** One request after `gap` ms: a contact (an item read), or a new login with or without an amnesty in force. */
type Step = { gap: number; relogin: { amnesty: boolean } | null };
type TimedStep = { at: number; relogin: Step['relogin'] };

const outcomeOf = (st: { state: string; deadlineAt: number; conn: Conn }): Outcome => ({
  state: st.state,
  deadlineAt: st.deadlineAt,
  creditedSeconds: st.conn.creditedSeconds,
  creditedResumes: st.conn.creditedResumes,
  outageCount: st.conn.outageCount,
  reloginCount: st.conn.reloginCount,
  amnestyRelogins: st.conn.amnestyRelogins,
  suspendedAt: st.conn.suspendedAt,
});

/**
 * The pure model: each step as a request (settle, then the contact), then, for a re-login on a session still running,
 * §3.3: it is counted, and uses up a credited resume unless its own gap was credited, none is left or an amnesty is in
 * force. Then the alarm's settle at `end`.
 */
const pure = (start: number, steps: TimedStep[], end: number): Outcome => {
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
  for (const { at: now, relogin } of steps) {
    settle(now, false);
    if (st.state !== 'in_progress') continue;
    const contacted = contactAt(st, now, P);
    const credited = contacted.kind === 'credit';
    if (credited) st = applyCredit(st, now, contacted, []);
    st = { ...st, conn: { ...st.conn, L: now } };
    if (relogin === null) continue;
    const { amnesty } = relogin;
    const consume = !credited && st.conn.creditedResumes < P.resumesMax && !amnesty;
    st = {
      ...st,
      conn: {
        ...st.conn,
        reloginCount: st.conn.reloginCount + 1,
        amnestyRelogins: st.conn.amnestyRelogins + (amnesty ? 1 : 0),
        creditedResumes: st.conn.creditedResumes + (consume ? 1 : 0),
      },
    };
  }
  settle(end, true);
  return outcomeOf(st);
};

const metaOf = (h: CoreHarness) => {
  const stored = h.kv.get<{ state: string; deadlineAt: number; conn: Conn }>('meta');
  if (stored === undefined) throw new Error('no session');
  return stored;
};

const nonce = (n: number) => `session-nonce-${String(n).padStart(4, '0')}-abcdef`;

/**
 * The object: a contact is an item read (a contact whatever it answers), a re-login a start with a new nonce; `alarms`
 * fires every alarm due between two steps.
 */
const object = async (steps: TimedStep[], end: number, alarms: boolean) => {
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
  let auth = AUTH;
  for (const [i, { at: now, relogin }] of steps.entries()) {
    await fireUntil(now - 1);
    h.clock.ms = now;
    if (relogin === null) {
      await h.core.item(auth, MCQ);
    } else {
      auth = { ...AUTH, nonce: nonce(i + 2) };
      const { amnesty } = relogin;
      const out = await h.core.start(startInput(h.sha256, { nonce: auth.nonce, amnesty }));
      if (!out.ok) throw new Error(`re-login refused: ${out.error}`);
    }
    deadlines.push(metaOf(h).deadlineAt);
  }
  await fireUntil(end - 1);
  h.clock.ms = end;
  await h.core.alarm();
  deadlines.push(metaOf(h).deadlineAt);
  return { start, outcome: outcomeOf(metaOf(h)), deadlines, outages: metaOf(h).conn.outages };
};

/** Gaps between steps: mostly short, some just over the pause, some long; never a whole second (no ties). */
const gap = fc.oneof(
  fc.integer({ min: 1_001, max: 119_999 }),
  fc.integer({ min: 120_001, max: 200_000 }),
  fc.integer({ min: 200_001, max: 1_900_000 }),
);
const steps: fc.Arbitrary<Step[]> = fc.array(
  fc.record({
    gap,
    relogin: fc.oneof(fc.constant(null), fc.record({ amnesty: fc.boolean() })),
  }),
  { minLength: 1, maxLength: 8 },
);

const login = (ms: number, amnesty = false): Step => ({ gap: ms, relogin: { amnesty } });
const contact = (ms: number): Step => ({ gap: ms, relogin: null });
/** Always run, on top of the random sequences: the re-login cases the rules name. */
const NAMED: [Step[], number][] = [
  // Three quick logins use every resume, a fourth is allowed; the next outage then suspends at the pause.
  [[login(40_001), login(40_001), login(40_001), login(40_001), contact(130_001)], 1],
  // The same four under an amnesty cost nothing: the outage is credited.
  [[...Array.from({ length: 4 }, () => login(40_001, true)), contact(130_001)], 1],
  // A login that ends an outage is one gap and one resume, amnesty or not; a login on a suspended session counts nothing.
  [[login(300_001), login(300_001, true), login(1_900_000), login(5_001, true)], 60_001],
];
const RANDOM_RUNS = 300;

describe('connectivity determinism (AT-M3a-03 property)', () => {
  it('the pure model, the request path and the alarm path agree; D never moves back; the caps hold', async () => {
    await fc.assert(
      fc.asyncProperty(steps, fc.integer({ min: 1, max: 3_000_000 }), async (sequence, tail) => {
        const probe = await coreHarness();
        const start = probe.clock.ms;
        const contacts: TimedStep[] = [];
        let at = start;
        for (const step of sequence) {
          at += step.gap;
          contacts.push({ at, relogin: step.relogin });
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
        expect(model.amnestyRelogins).toBeLessThanOrEqual(model.reloginCount);
        expect(model.reloginCount).toBeLessThanOrEqual(
          sequence.filter((s) => s.relogin !== null).length,
        );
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
      { numRuns: RANDOM_RUNS + NAMED.length, examples: NAMED },
    );
  });

  it('the named re-login cases come out as §3.3 says (so the model above is checked by hand too)', () => {
    const run = ([sequence, tail]: [Step[], number]) => {
      let at = 0;
      const timed = sequence.map((step) => ({ at: (at += step.gap), relogin: step.relogin }));
      return pure(0, timed, at + tail);
    };
    const [spent, amnesty, outages] = NAMED.map(run);
    expect(spent).toMatchObject({
      state: 'suspended_awaiting_reschedule',
      creditedResumes: 3,
      creditedSeconds: 0,
      reloginCount: 4,
      amnestyRelogins: 0,
      suspendedAt: 4 * 40_001 + P.pauseAfterSeconds * 1000,
    });
    expect(amnesty).toMatchObject({
      state: 'in_progress',
      creditedResumes: 1,
      creditedSeconds: 130,
      reloginCount: 4,
      amnestyRelogins: 4,
    });
    expect(outages).toMatchObject({
      state: 'suspended_awaiting_reschedule',
      creditedResumes: 2,
      creditedSeconds: 600,
      reloginCount: 2,
      amnestyRelogins: 1,
      outageCount: 3,
    });
  });
});
