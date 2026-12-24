// A small stand-in for one session on the edge, for the recovery and screen tests. It follows workers/edge/src/
// session-core.ts (`#running`, `#tail`, `#accept`, `#retire`, `attach`, `start`, `submit`) and session-connectivity.ts for
// what the app can see: a contact ends an outage and credits it, streams are superseded and retired, a carry goes on from
// its stream's high-water mark, a gap keeps the part before it, an edit past the paused-edit edge, with a lower stamp,
// with a wrong nonce, of an item never served, or (carried) of an answer another stream changed since the origin opened
// (W2-15) is acknowledged and refused, an edit the item cannot take is a 400 for its whole batch, a body over 64 KiB a 413, a
// session past S is suspended and takes tails until its window ends, and the limits are the edge's.
//
// Not as the edge: package v1 only, with two items and one section, so no sections that open, close or finish and no v2
// view; items have no request limit; an answer without `n` is refused, which the edge does once `n` is required; `len`
// is not compared; no cap on what a session stores, no chain, no mirrors, no thinned heartbeats.
//
// Every body it receives must parse with the contract, else the test fails. It reads Date.now(), so a test with a fake
// clock moves it.
import {
  BufferKeyReq,
  EventBatchReqV3,
  SubmitReq,
  isStorableText,
  type ClientEventV3,
  type EventBatchAck,
  type Receipt,
  type ServedItem,
  type SessionAttachAnswer,
  type SessionStartAnswer,
  type SessionView,
  type SuspendedSessionView,
} from '@trace/shared/contracts/candidate';
import { CONNECTIVITY_POLICY_V1 as POLICY } from '@trace/shared/connectivity-policy';
import type { ApiFailure, ApiResult } from '../api';
import { MCQ_ITEM, RECEIPT, SESSION_ID, viewAt, WRITTEN_ITEM } from '../fixtures.test-helpers';
import { applySplice } from '../test/splice';

const GRACE_MS = 60_000;
/** As workers/edge/src/http.ts. */
const EVENTS_BODY_LIMIT = 64 * 1024;
const LIMITS = {
  events: { n: 5, windowMs: 1_000 },
  attach: { n: 6, windowMs: 60_000 },
  submit: { n: 6, windowMs: 60_000 },
  bufferKey: { n: 6, windowMs: 60_000 },
} as const;
type Limited = keyof typeof LIMITS;

const ERROR = {
  bad_request: 400,
  token_invalid: 401,
  superseded: 401,
  closed: 410,
  suspended: 409,
  stream_closed: 409,
  out_of_order: 409,
  too_large: 413,
  rate_limited: 429,
} as const;

/** One edit the edge applied, with the item's text (or its choice as text) around it. */
export interface Applied {
  streamId: string;
  seq: number;
  item: number;
  before: string | null;
  after: string | null;
}

interface Stream {
  hw: number;
  openedAt: number;
  tLast?: number;
  tMaxAcked?: number;
  retiredAt?: number;
  carryUntil?: number;
  refused: Set<number>;
}

/** What happens to the next request, instead of an ordinary answer. */
export type Fault =
  /** It never reached the edge. */
  | 'lost_request'
  /** The edge did it, but its answer never came. */
  | 'lost_answer'
  /** The edge answers this and does nothing. */
  | ApiFailure;

export type Call =
  | { route: 'attach' | 'start'; at: number }
  | { route: 'bufferKey'; at: number }
  | { route: 'events'; at: number; body: ReturnType<typeof EventBatchReqV3.parse> }
  | { route: 'submit'; at: number; body: ReturnType<typeof SubmitReq.parse> };

export const FIRST_TOKEN = 'fakeSessionHead.fakeSessionBody.fakeSessionSig0';
export const nonceOf = (position: number): string => `nonce${position}`.padEnd(22, 'x');

const fail = (
  code: keyof typeof ERROR,
  extra: Partial<
    Pick<ApiFailure, 'ackSeq' | 'streamId' | 'refusedSeqs' | 'retryAfterSeconds'>
  > = {},
): ApiFailure => ({ ok: false, code, status: ERROR[code], ...extra });
const NETWORK: ApiFailure = { ok: false, code: 'network', status: 0 };
const iso = (ms: number) => new Date(ms).toISOString();
type AnswerEvent = Extract<ClientEventV3, { kind: 'answer.text' | 'answer.choice' }>;
const isAnswer = (e: ClientEventV3): e is AnswerEvent =>
  e.kind === 'answer.text' || e.kind === 'answer.choice';
const WRITTEN: ServedItem = { ...WRITTEN_ITEM, maxChars: 10_000 };
const ITEMS = new Map([MCQ_ITEM, WRITTEN].map((item) => [item.position, item]));

/** The answer after one edit, or undefined when the item cannot take it (`applyAnswer`). */
const edited = (item: ServedItem, before: string | null, e: AnswerEvent) => {
  if (e.kind === 'answer.choice') {
    if (item.kind !== 'mcq') return undefined;
    const known = e.option === null || (item.options ?? []).some((o) => o.id === e.option);
    return known ? e.option : undefined;
  }
  if (item.kind !== 'written') return undefined;
  const text = applySplice(before ?? '', e);
  if (text === null || text.length > (item.maxChars ?? 0) || !isStorableText(text)) {
    return undefined;
  }
  return text;
};

export const createFakeEdge = ({ durationMs = 60 * 60_000 }: { durationMs?: number } = {}) => {
  const now = () => Date.now();
  const startedAt = now();
  let deadlineAt = startedAt + durationMs;
  let state: 'in_progress' | 'submitted' | 'auto_submitted' | 'suspended_awaiting_reschedule' =
    'in_progress';
  let contactAt = startedAt;
  let creditedSeconds = 0;
  let creditedResumes = 0;
  let tailWindowEnd = Infinity;
  let key: string | undefined;
  let token = FIRST_TOKEN;
  let tokens = 0;
  const oldTokens = new Set<string>();
  const tailTokens: string[] = [];
  const streams = new Map<string, Stream>();
  let streamCount = 0;
  let active: string | null = null;
  /** The answers by position: the text, or the chosen option. */
  let answers = new Map<number, string | null>();
  /** The stream whose edit was applied last, by position. */
  /** Per position: whose edit was applied last, and when. */
  const editors = new Map<number, { by: string; at: number }>();
  const served = new Set<number>();
  const counts = { pausedEdits: 0, regressions: 0, nonces: 0 };
  const windows = new Map<Limited, { start: number; n: number }>();
  const applied: Applied[] = [];

  const finished = () => state === 'submitted' || state === 'auto_submitted';
  const suspended = () => state === 'suspended_awaiting_reschedule';
  const tailClosed = () => suspended() && now() > tailWindowEnd;
  const pauseMs = POLICY.pauseAfterSeconds * 1_000;
  const suspendAt = () =>
    creditedResumes >= POLICY.resumesMax
      ? contactAt + pauseMs
      : contactAt + Math.max(pauseMs, (POLICY.creditMaxSeconds - creditedSeconds + 1) * 1_000 - 1);

  const openStream = (): string => {
    streamCount += 1;
    active = `aaaaaaaa-0000-4000-8000-${String(streamCount).padStart(12, '0')}`;
    streams.set(active, { hw: 0, openedAt: now(), refused: new Set() });
    return active;
  };

  const retire = (at: number, carryUntil: number, suspension: boolean) => {
    for (const s of streams.values()) {
      if (s.retiredAt !== undefined) {
        if (suspension && at <= (s.carryUntil ?? s.retiredAt)) s.carryUntil = carryUntil;
        continue;
      }
      s.retiredAt = at;
      s.carryUntil = carryUntil;
      if (s.tLast !== undefined) s.tMaxAcked = s.tLast;
    }
  };

  /** What time alone did, then the contact of a live token (`#enter`). */
  const enter = (live: boolean) => {
    if (state !== 'in_progress') return;
    const t = now();
    const outage = t - contactAt > pauseMs && contactAt + pauseMs < deadlineAt;
    if (outage && t > suspendAt()) {
      const s = suspendAt();
      tailWindowEnd =
        Math.max(s, contactAt + POLICY.creditMaxSeconds * 1_000) + POLICY.tailWindowSeconds * 1_000;
      retire(s, tailWindowEnd, true);
      state = 'suspended_awaiting_reschedule';
      active = null;
      return;
    }
    if (!outage && t > deadlineAt + GRACE_MS) {
      state = 'auto_submitted';
      key = undefined;
      return;
    }
    if (!live) return;
    if (outage) {
      const seconds = Math.floor((t - contactAt) / 1_000);
      creditedSeconds += seconds;
      creditedResumes += 1;
      deadlineAt += seconds * 1_000;
      retire(t, t + POLICY.tailWindowSeconds * 1_000, false);
    }
    contactAt = t;
  };

  const limit = (route: Limited): ApiFailure | null => {
    const { n, windowMs } = LIMITS[route];
    const w = windows.get(route);
    const current = w !== undefined && now() - w.start < windowMs ? w : { start: now(), n: 0 };
    if (current.n >= n) {
      const wait = Math.max(1, Math.ceil((current.start + windowMs - now()) / 1_000));
      return fail('rate_limited', { retryAfterSeconds: wait });
    }
    windows.set(route, { start: current.start, n: current.n + 1 });
    return null;
  };

  const authorise = (presented: string): 'live' | 'tail' | ApiFailure => {
    if (presented === token) return 'live';
    if (tailTokens.includes(presented)) return 'tail';
    return fail(oldTokens.has(presented) ? 'superseded' : 'token_invalid');
  };

  const connectivity = () => ({
    policyId: POLICY.id,
    creditedSeconds,
    creditedResumes,
    creditMaxSeconds: POLICY.creditMaxSeconds,
    resumesMax: POLICY.resumesMax,
  });

  const view = (): SessionView | SuspendedSessionView => {
    const given: SessionView['answers'] = [];
    for (const [position, answer] of answers) {
      if (answer === null) continue;
      const text = position === WRITTEN.position;
      given.push(text ? { position, text: answer } : { position, choice: answer });
    }
    const base = viewAt(now(), {
      ...(finished() ? { receipt: RECEIPT } : {}),
      answers: given.sort((a, b) => a.position - b.position),
    });
    const live: SessionView = {
      ...base,
      state,
      startedAt: iso(startedAt),
      deadlineAt: iso(deadlineAt),
      connectivity: connectivity(),
      ...(active === null ? {} : { streamId: active }),
    };
    if (!suspended()) return live;
    const kept = Object.entries(live).filter(
      ([field]) => !['streamId', 'items', 'answers'].includes(field),
    );
    return Object.fromEntries(kept) as unknown as SuspendedSessionView;
  };

  const withKey = () => (key === undefined || tailClosed() ? {} : { bufferKey: key });

  /** W2-15: another stream changed this position after the origin opened, so the origin's page never showed that. */
  const changedSince = (position: number, id: string, stream: Stream): boolean => {
    const last = editors.get(position);
    return last !== undefined && last.by !== id && last.at > stream.openedAt;
  };

  const accept = (
    id: string,
    stream: Stream,
    events: ClientEventV3[],
    origin: boolean,
  ): ApiResult<EventBatchAck> => {
    const retired = stream.retiredAt !== undefined;
    let { hw, tLast, tMaxAcked } = stream;
    const next = new Map(answers);
    const earlier = new Set(stream.refused);
    const refused = new Set<number>();
    const taken: Applied[] = [];
    const add = { pausedEdits: 0, regressions: 0, nonces: 0 };
    let gap = false;
    for (const e of events) {
      if (e.seq <= hw) {
        if (earlier.has(e.seq)) refused.add(e.seq);
        continue;
      }
      if (e.seq !== hw + 1) {
        gap = true;
        break;
      }
      if (retired && (isAnswer(e) || e.kind === 'heartbeat')) tMaxAcked ??= e.t;
      const regressed = tLast !== undefined && e.t < tLast;
      if (!regressed) tLast = e.t;
      hw = e.seq;
      if (!isAnswer(e)) {
        if (regressed) add.regressions += 1;
        continue;
      }
      const item = ITEMS.get(e.item);
      if (item === undefined) return fail('bad_request');
      const edge =
        (tMaxAcked ?? Infinity) +
        (POLICY.pauseAfterSeconds + POLICY.pausedEditToleranceSeconds) * 1_000;
      const why = regressed
        ? 'regressions'
        : retired && e.t > edge
          ? 'pausedEdits'
          : served.has(e.item) && e.n !== nonceOf(e.item)
            ? 'nonces'
            : null;
      if (why !== null) add[why] += 1;
      if (why !== null || (origin && changedSince(e.item, id, stream)) || !served.has(e.item)) {
        refused.add(e.seq);
        earlier.add(e.seq);
        continue;
      }
      const before = next.get(e.item) ?? null;
      const after = edited(item, before, e);
      if (after === undefined) return fail('bad_request');
      next.set(e.item, after);
      taken.push({ streamId: id, seq: e.seq, item: e.item, before, after });
    }
    answers = next;
    for (const { item } of taken) editors.set(item, { by: id, at: now() });
    applied.push(...taken);
    counts.pausedEdits += add.pausedEdits;
    counts.regressions += add.regressions;
    counts.nonces += add.nonces;
    stream.hw = hw;
    if (tLast !== undefined) stream.tLast = tLast;
    if (tMaxAcked !== undefined) stream.tMaxAcked = tMaxAcked;
    stream.refused = earlier;
    const list = refused.size === 0 ? {} : { refusedSeqs: [...refused] };
    if (gap) return fail('out_of_order', { ackSeq: hw, ...list });
    return {
      ok: true,
      value: {
        ackSeq: hw,
        ackStreamId: id,
        serverNow: iso(now()),
        deadlineAt: iso(deadlineAt),
        state,
        connectivity: { creditedSeconds, creditedResumes },
        ...list,
      },
    };
  };

  const closedStream = (s: Stream) =>
    s.retiredAt !== undefined && now() > (s.carryUntil ?? s.retiredAt);

  /** The 409 of a stream that takes no more: what it has, and which of it was refused, the newest 100 (W2-16). */
  const over = (id: string, s: Stream) => {
    const refusedSeqs = [...s.refused].slice(-100);
    const listed = refusedSeqs.length === 0 ? {} : { refusedSeqs };
    return fail('stream_closed', { ackSeq: s.hw, streamId: id, ...listed });
  };

  const running = (batch: ReturnType<typeof EventBatchReqV3.parse>): ApiResult<EventBatchAck> => {
    const stream = streams.get(batch.streamId);
    if (stream === undefined) return fail('bad_request');
    if (stream.retiredAt !== undefined) {
      return over(batch.streamId, stream);
    }
    if (batch.streamId !== active) return fail('superseded');
    if (batch.origin === undefined) {
      return limit('events') ?? accept(batch.streamId, stream, batch.events, false);
    }
    const id = batch.origin.streamId;
    const origin = streams.get(id);
    if (origin === undefined || id === active) return fail('bad_request');
    if (closedStream(origin)) return over(id, origin);
    return limit('events') ?? accept(id, origin, batch.events, true);
  };

  const tail = (batch: ReturnType<typeof EventBatchReqV3.parse>): ApiResult<EventBatchAck> => {
    if (batch.origin === undefined || tailClosed()) return fail('suspended');
    const id = batch.streamId;
    const origin = streams.get(id);
    if (origin === undefined) return fail('bad_request');
    if (batch.origin.streamId !== id) return fail('suspended');
    if (closedStream(origin)) return over(id, origin);
    return limit('events') ?? accept(id, origin, batch.events, true);
  };

  const calls: Call[] = [];
  const faults: Fault[] = [];

  /** One request: the fault planned for it, if any, around what the edge does. */
  const serve = <T>(call: Call, work: () => ApiResult<T>): Promise<ApiResult<T>> => {
    calls.push(call);
    edge.onCall?.(call);
    const fault = faults.shift();
    if (edge.offline || fault === 'lost_request') return Promise.resolve(NETWORK);
    if (typeof fault === 'object') return Promise.resolve(fault);
    const answer = work();
    return Promise.resolve(fault === 'lost_answer' ? NETWORK : answer);
  };

  const edge = {
    /** Nothing reaches the edge while true. */
    offline: false,
    /** One entry per coming request, in order. */
    faults,
    calls,
    /** Runs as a request leaves the device, before the edge sees it (to move the clock or go offline). */
    onCall: undefined as ((call: Call) => void) | undefined,

    api: {
      attach: (presented: string): Promise<ApiResult<SessionAttachAnswer>> =>
        serve({ route: 'attach', at: now() }, () => {
          const who = authorise(presented);
          if (typeof who !== 'string') return who;
          enter(who === 'live');
          if (state === 'in_progress') {
            const limited = limit('attach');
            if (limited !== null) return limited;
            openStream();
          }
          return { ok: true, value: { view: view(), ...withKey() } };
        }),
      events: (presented: string, body: unknown): Promise<ApiResult<EventBatchAck>> => {
        const batch = EventBatchReqV3.parse(body);
        const bytes = new TextEncoder().encode(JSON.stringify(body)).length;
        return serve({ route: 'events', at: now(), body: batch }, () => {
          if (bytes > EVENTS_BODY_LIMIT) return fail('too_large');
          const who = authorise(presented);
          if (typeof who !== 'string') return who;
          enter(who === 'live');
          if (finished()) return fail('closed');
          return suspended() ? tail(batch) : running(batch);
        });
      },
      bufferKey: (presented: string, body: unknown): Promise<ApiResult<{ key: string }>> => {
        const posted = BufferKeyReq.parse(body);
        return serve({ route: 'bufferKey', at: now() }, () => {
          const who = authorise(presented);
          if (typeof who !== 'string') return who;
          enter(who === 'live');
          if (finished()) return fail('closed');
          if (tailClosed()) return fail('suspended');
          const limited = limit('bufferKey');
          if (limited !== null) return limited;
          key ??= posted.key;
          return { ok: true, value: { key } };
        });
      },
      submit: (presented: string, body: unknown): Promise<ApiResult<Receipt>> => {
        const request = SubmitReq.parse(body);
        return serve({ route: 'submit', at: now(), body: request }, () => {
          const who = authorise(presented);
          if (typeof who !== 'string') return who;
          enter(who === 'live');
          if (finished()) return { ok: true, value: RECEIPT };
          if (suspended()) return fail('suspended');
          const stream = streams.get(request.streamId);
          if (stream === undefined) return fail('bad_request');
          if (stream.retiredAt !== undefined) {
            return over(request.streamId, stream);
          }
          if (request.streamId !== active) return fail('superseded');
          const limited = limit('submit');
          if (limited !== null) return limited;
          if (stream.hw < request.finalSeq) return fail('out_of_order', { ackSeq: stream.hw });
          state = 'submitted';
          key = undefined;
          return { ok: true, value: RECEIPT };
        });
      },
      /** Serves an item: only then does the edge take an answer for it. Not one of `calls`. */
      item: (presented: string, position: number): Promise<ApiResult<ServedItem>> => {
        const answer = (): ApiResult<ServedItem> => {
          if (edge.offline) return NETWORK;
          const who = authorise(presented);
          if (typeof who !== 'string') return who;
          enter(who === 'live');
          if (finished()) return fail('closed');
          if (suspended()) return fail('suspended');
          const item = ITEMS.get(position);
          if (item === undefined) return fail('bad_request');
          served.add(position);
          return { ok: true, value: { ...item, nonce: nonceOf(position) } };
        };
        return Promise.resolve(answer());
      },
    },

    /** A new OTP login (`#relogin`, `#suspendedStart`): a new token; the old one is superseded. */
    start(): SessionStartAnswer {
      calls.push({ route: 'start', at: now() });
      enter(false);
      if (finished()) return { state: 'submitted', sessionId: SESSION_ID, receipt: RECEIPT };
      tokens += 1;
      const fresh = `fakeSessionHead.fakeSessionBody.fakeSessionSig${tokens}`;
      if (suspended()) {
        const state = 'suspended_awaiting_reschedule';
        if (tailClosed()) return { state, sessionId: SESSION_ID, tail: null };
        tailTokens.push(fresh);
        if (tailTokens.length > 2) tailTokens.shift();
        return {
          state,
          sessionId: SESSION_ID,
          tail: { sessionToken: fresh, expiresAt: iso(tailWindowEnd), ...withKey() },
        };
      }
      const before = creditedResumes;
      enter(true);
      if (creditedResumes === before && creditedResumes < POLICY.resumesMax) creditedResumes += 1;
      oldTokens.add(token);
      token = fresh;
      openStream();
      return {
        sessionToken: fresh,
        expiresAt: iso(deadlineAt),
        view: view() as SessionView,
        ...withKey(),
      };
    },

    sessionId: SESSION_ID,
    token: () => token,
    state: () => state,
    key: () => key,
    activeStream: () => active,
    /** The stream's high-water mark, 0 for one it does not know. */
    hw: (streamId: string) => streams.get(streamId)?.hw ?? 0,
    text: (position = WRITTEN_ITEM.position) => answers.get(position) ?? '',
    choice: (position = MCQ_ITEM.position) => answers.get(position) ?? null,
    /** Every edit applied, in order: an edit applied twice shows here. */
    applied: () => applied,
    counts: () => ({ ...counts }),
    credited: () => ({ creditedSeconds, creditedResumes }),
    deadlineAt: () => deadlineAt,
  };
  return edge;
};
export type FakeEdge = ReturnType<typeof createFakeEdge>;
