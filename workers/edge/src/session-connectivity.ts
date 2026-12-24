// Contact, outage, pause, credit and suspension of one session (specs/m3a-session-authority.md A-1 to A-5, A-8, A-30,
// A-31, §3.2, §1.8 whole-second credit). Pure: no clock, storage or network. The SessionDO calls `settle` at the start
// of every transaction (the alarm and every request) and `contact` for each live request of a running session; the
// property test drives the same functions through random contact sequences (AT-M3a-03).
//
// Every time is the DO's clock (epoch ms). Client stamps never reach this file: they only ever refuse an event
// (session-core.ts), never credit or suspend. Every counter here is context only (rule 3): no state is an outcome and
// suspension waits for a human (rule 2).
import { CONNECTIVITY_POLICY_V1, type ConnectivityPolicy } from '@trace/shared/connectivity-policy';
import type { SessionStateV3 } from '@trace/shared/contracts/candidate';

/** At most this many outages and tails are recorded; the counters go on (§3.8). */
export const MAX_RECORDED = 50;

/** One outage the DO measured: `from` the last contact, `to` the contact that ended it or the suspension instant. */
export interface Outage {
  from: number;
  to: number;
  /** floor((to - from) / 1000): the database's rounding. */
  seconds: number;
  credited: boolean;
  endedBy: 'contact' | 'suspend';
  /** The positions served before the outage began (context only, A-28). */
  servedBefore: number[];
}

/** One accepted carry on a retired stream: how many events and how long after the retirement. */
export interface Tail {
  streamId: string;
  events: number;
  delaySeconds: number;
}

/** The connectivity part of the session's meta (§3.2). */
export interface Conn {
  /** The pinned policy (A-30): only its values are used for the rest of the session. */
  policyId: string;
  /** The DO time of the latest contact (A-1). */
  L: number;
  creditedSeconds: number;
  creditedResumes: number;
  reloginCount: number;
  amnestyRelogins: number;
  outageCount: number;
  outageSecondsSum: number;
  outagesNearThreshold: number;
  pausedEditRefusals: number;
  nonceMismatches: number;
  clockRegressions: number;
  suspendedAt: number | null;
  /** A suspended session's tail window end (A-4, R3 SR2-2); null while running. */
  tailWindowEnd: number | null;
  /** Section id -> the credit its deadline moved by, ms (timed package v2, §3.1). */
  sectionCredit: Record<string, number>;
  outages: Outage[];
  tails: Tail[];
}

/** The minimal clock state these functions read and change. */
export interface ClockState {
  state: SessionStateV3;
  /** `started_at + (duration + credited_seconds) * 1000` (§1.8). */
  deadlineAt: number;
  conn: Conn;
}

const POLICIES: Readonly<Record<string, ConnectivityPolicy>> = {
  [CONNECTIVITY_POLICY_V1.id]: CONNECTIVITY_POLICY_V1,
};

/** The policy pinned under `id`. Throws for an id this build does not know (a later version is a new constant). */
export const policyOf = (id: string): ConnectivityPolicy => {
  const policy = POLICIES[id];
  if (policy === undefined) throw new Error('connectivity_policy_unknown');
  return policy;
};

/** The policy every new session pins (A-30). */
export const CURRENT_POLICY: ConnectivityPolicy = CONNECTIVITY_POLICY_V1;

export const initialConn = (policy: ConnectivityPolicy, now: number): Conn => ({
  policyId: policy.id,
  L: now,
  creditedSeconds: 0,
  creditedResumes: 0,
  reloginCount: 0,
  amnestyRelogins: 0,
  outageCount: 0,
  outageSecondsSum: 0,
  outagesNearThreshold: 0,
  pausedEditRefusals: 0,
  nonceMismatches: 0,
  clockRegressions: 0,
  suspendedAt: null,
  tailWindowEnd: null,
  sectionCredit: {},
  outages: [],
  tails: [],
});

const ms = (seconds: number): number => seconds * 1000;

/** When the timer pauses if no contact comes: `L + pauseAfter`. */
export const pauseAt = (conn: Conn, policy: ConnectivityPolicy): number =>
  conn.L + ms(policy.pauseAfterSeconds);

/** `paused` (§3.2): running, silent for more than `pauseAfter`, and the pause began before the deadline. */
export const isPaused = (st: ClockState, now: number, policy: ConnectivityPolicy): boolean => {
  const p = pauseAt(st.conn, policy);
  return st.state === 'in_progress' && now > p && p < st.deadlineAt;
};

/**
 * The suspension instant S (A-4, ruling W1-11): `L + max(pauseAfter, (creditMax - credited + 1) s - 1 ms)` while a
 * resume is left. Credit is in whole seconds (§1.8): a gap is creditable while its floor still fits the credit left, so
 * S is the last millisecond whose floored gap fits, and never before the pause. With nothing credited that is
 * `L + creditMax + 999 ms`. With no resume left an outage cannot be credited: S is the pause itself.
 */
export const suspendAt = (conn: Conn, policy: ConnectivityPolicy): number => {
  const pause = ms(policy.pauseAfterSeconds);
  if (conn.creditedResumes >= policy.resumesMax) return conn.L + pause;
  return conn.L + Math.max(pause, ms(policy.creditMaxSeconds - conn.creditedSeconds + 1) - 1);
};

/**
 * A suspended session's tail window end: `max(S, L + creditMax) + tailWindow` (R3 SR2-2). S is the later only when
 * nothing was credited: policy v1 then ends it at `L + 45 min + 999 ms`, else at `L + 45 min` (W1-11). Never written as
 * a literal elsewhere: use this function or the stored `tailWindowEnd`.
 */
export const tailWindowEndOf = (conn: Conn, policy: ConnectivityPolicy, s: number): number =>
  Math.max(s, conn.L + ms(policy.creditMaxSeconds)) + ms(policy.tailWindowSeconds);

/** A view of the state at `now` (the pure part the property test compares across paths). */
export interface Connectivity {
  paused: boolean;
  pauseAt: number;
  suspendAt: number;
}

export const connectivityAt = (
  st: ClockState,
  now: number,
  policy: ConnectivityPolicy,
): Connectivity => ({
  paused: isPaused(st, now, policy),
  pauseAt: pauseAt(st.conn, policy),
  suspendAt: suspendAt(st.conn, policy),
});

/** What the passage of time alone did by `now`. */
export type Settled =
  | { kind: 'none' }
  /** Paused and past S: suspend with `suspendedAt = at` (A-4). */
  | { kind: 'suspend'; at: number }
  /** Not paused and past the deadline grace: auto-submit (D1 L-12, only when not paused). */
  | { kind: 'finalise' };

/**
 * The transition time alone causes at `now` on a running session. `alarm` decides the deadline boundary: the alarm
 * finalises at `now >= D + grace`, a request past it (`now > D + grace`), as in D1. Suspension is `now > S` on both.
 */
export const settleAt = (
  st: ClockState,
  now: number,
  policy: ConnectivityPolicy,
  graceMs: number,
  alarm: boolean,
): Settled => {
  if (st.state !== 'in_progress') return { kind: 'none' };
  if (isPaused(st, now, policy)) {
    const s = suspendAt(st.conn, policy);
    return now > s ? { kind: 'suspend', at: s } : { kind: 'none' };
  }
  const due = st.deadlineAt + graceMs;
  return (alarm ? now >= due : now > due) ? { kind: 'finalise' } : { kind: 'none' };
};

/** What a contact at `now` (after `settleAt`) decided. */
export type Contacted =
  | { kind: 'none' }
  /** A creditable outage (A-3): the whole gap, floored to seconds. */
  | { kind: 'credit'; gapMs: number; seconds: number; nearThreshold: boolean };

/**
 * A contact at `now` on a running session that `settleAt` left running (so `now <= S` whenever it is paused). A gap
 * longer than `pauseAfter` whose pause began before the deadline is an outage and is credited whole (A-2, A-3).
 */
export const contactAt = (st: ClockState, now: number, policy: ConnectivityPolicy): Contacted => {
  if (st.state !== 'in_progress') return { kind: 'none' };
  const gapMs = now - st.conn.L;
  if (!(gapMs > ms(policy.pauseAfterSeconds) && pauseAt(st.conn, policy) < st.deadlineAt)) {
    return { kind: 'none' };
  }
  return {
    kind: 'credit',
    gapMs,
    seconds: Math.floor(gapMs / 1000),
    nearThreshold: gapMs <= ms(policy.nearThresholdSeconds),
  };
};

const record = <T>(list: readonly T[], item: T): T[] =>
  list.length < MAX_RECORDED ? [...list, item] : [...list];

/** The clock state after a credited outage ended by a contact at `now`; `L` moves to `now`. */
export const applyCredit = (
  st: ClockState,
  now: number,
  credit: Extract<Contacted, { kind: 'credit' }>,
  servedBefore: number[],
): ClockState => ({
  ...st,
  deadlineAt: st.deadlineAt + ms(credit.seconds),
  conn: {
    ...st.conn,
    L: now,
    creditedSeconds: st.conn.creditedSeconds + credit.seconds,
    creditedResumes: st.conn.creditedResumes + 1,
    outageCount: st.conn.outageCount + 1,
    outageSecondsSum: st.conn.outageSecondsSum + credit.seconds,
    outagesNearThreshold: st.conn.outagesNearThreshold + (credit.nearThreshold ? 1 : 0),
    outages: record(st.conn.outages, {
      from: st.conn.L,
      to: now,
      seconds: credit.seconds,
      credited: true,
      endedBy: 'contact',
      servedBefore,
    }),
  },
});

/** The clock state after the suspension at `s` (A-4). `L` stays: the outage began there. */
export const applySuspend = (
  st: ClockState,
  s: number,
  policy: ConnectivityPolicy,
  servedBefore: number[],
): ClockState => {
  const seconds = Math.floor((s - st.conn.L) / 1000);
  return {
    ...st,
    state: 'suspended_awaiting_reschedule',
    conn: {
      ...st.conn,
      outageCount: st.conn.outageCount + 1,
      outageSecondsSum: st.conn.outageSecondsSum + seconds,
      outages: record(st.conn.outages, {
        from: st.conn.L,
        to: s,
        seconds,
        credited: false,
        endedBy: 'suspend',
        servedBefore,
      }),
      suspendedAt: s,
      tailWindowEnd: tailWindowEndOf(st.conn, policy, s),
    },
  };
};

/** Records a tail (capped at MAX_RECORDED). */
export const withTail = (conn: Conn, tail: Tail): Conn => ({
  ...conn,
  tails: record(conn.tails, tail),
});
