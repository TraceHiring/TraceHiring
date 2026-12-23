// A small SessionDO for the screen tests: sections, items and starts too, which buffer/fake-edge.test-helpers.ts leaves
// out (specs/m3a-session-authority.md §3.2 to §3.4, W1-11, W2-6, W2-7): one session
// on the test's own clock (Date.now), with contacts, credit, suspension, stream retirement, origin carry, serve
// nonces, stamps, high-water dedupe and splices as workers/edge/src/session-core.ts applies them. Every request body
// is parsed with its zod contract. `net` cuts the line in either direction. Synthetic data only.
import {
  BufferKeyReq,
  EventBatchReqV3,
  SubmitReq,
  type ClientEventV3,
  type SessionAttachAnswer,
  type SessionStartAnswer,
  type SessionViewV2,
} from '@trace/shared/contracts/candidate';
import { CONNECTIVITY_POLICY_V1 as POLICY } from '@trace/shared/connectivity-policy';
import type { AnyItem, AnyView, ApiFailure, ApiResult, CandidateApi, FullAck } from './api';
import {
  connectivityOf,
  MCQ_ITEM,
  mcqItemV2,
  json,
  RECEIPT,
  SESSION_ID,
  SESSION_TOKEN,
  suspendedViewAt,
  suspendedViewV2At,
  viewAt,
  viewV2At,
  WRITTEN_ITEM,
  writtenItemV2,
  type SectionV2,
} from './fixtures.test-helpers';
import type { Route as FetchRoute } from './dom.test-helpers';
import { applySplice } from './test/splice';

/** The session token of a tail grant (§3.3): a login on a suspended session. */
export const TAIL_TOKEN = 'fakeTailHead.fakeTailBody.fakeTailSig';

const PAUSE_MS = POLICY.pauseAfterSeconds * 1000;
const EDGE_MS = PAUSE_MS + POLICY.pausedEditToleranceSeconds * 1000;
const GRACE_MS = 60_000;

interface Stream {
  hw: number;
  refused: Set<number>;
  tLast?: number;
  tMaxAcked?: number;
  retiredAt?: number;
  carryUntil?: number;
}

export interface FakeSessionOptions {
  durationMs?: number;
  /** Package v2: the sections (their `deadlineAt` is ignored) and each one's limit. */
  sections?: { section: SectionV2; limitMs?: number }[];
}

type Route = 'start' | 'attach' | 'item' | 'events' | 'carry' | 'submit' | 'bufferKey';

export const createFakeSession = ({
  durationMs = 30 * 60_000,
  sections,
}: FakeSessionOptions = {}) => {
  /** How far the device's clock (Date.now) is ahead of this server's. */
  const device = { aheadMs: 0 };
  const now = () => Date.now() - device.aheadMs;
  const startedAt = now();
  const streams = new Map<string, Stream>();
  const texts = new Map<number, string>();
  const choices = new Map<number, string | null>();
  const served = new Map<number, string>();
  const net = {
    up: true,
    /** Requests reach the edge, answers are lost (E9, E28). */
    loseAnswers: false,
    /** Called before each request is handled, with its route. */
    before: undefined as ((route: Route) => void) | undefined,
  };
  const calls: { route: Route; at: number; streamId?: string; events?: ClientEventV3[] }[] = [];
  let state: AnyView['state'] = 'in_progress';
  let active: string | null = null;
  let contactAt = startedAt;
  let credited = 0;
  let resumes = 0;
  let tailWindowEnd = Infinity;
  let bufferKey: string | undefined;
  let nonceValid = true;
  // v2 section clock
  let open = 0;
  let openedAt = startedAt;
  let sectionCredit = 0;

  const deadline = () => startedAt + durationMs + credited * 1000;
  const paused = (at: number) => at - contactAt > PAUSE_MS && contactAt + PAUSE_MS < deadline();
  const suspendsAt = () =>
    contactAt +
    (resumes < POLICY.resumesMax
      ? Math.max(PAUSE_MS, (POLICY.creditMaxSeconds - credited + 1) * 1000 - 1)
      : PAUSE_MS);
  const sectionEnd = (): number => {
    const limit = sections?.[open]?.limitMs;
    return limit === undefined ? Infinity : openedAt + limit + sectionCredit;
  };
  const nextSection = (at: number) => {
    open += 1;
    openedAt = at;
    sectionCredit = 0;
  };
  /** Closes the sections whose deadline passed; the clock stands while the session is paused. */
  const syncSections = (at: number) => {
    const clock = paused(at) ? contactAt + PAUSE_MS : at;
    while (sections !== undefined && open < sections.length && clock >= sectionEnd()) {
      nextSection(sectionEnd());
    }
  };
  const retire = (at: number, carryUntil: number) => {
    for (const s of streams.values()) {
      if (s.retiredAt !== undefined) continue;
      s.retiredAt = at;
      s.carryUntil = carryUntil;
      if (s.tLast !== undefined) s.tMaxAcked = s.tLast;
    }
  };
  /** The first thing every request does: time alone, then the contact. */
  const enter = () => {
    const at = now();
    if (state !== 'in_progress') return;
    syncSections(at);
    if (paused(at) && at > suspendsAt()) {
      const s = suspendsAt();
      state = 'suspended_awaiting_reschedule';
      active = null;
      tailWindowEnd =
        Math.max(s, contactAt + POLICY.creditMaxSeconds * 1000) + POLICY.tailWindowSeconds * 1000;
      retire(s, tailWindowEnd);
      return;
    }
    if (paused(at)) {
      const seconds = Math.floor((at - contactAt) / 1000);
      credited += seconds;
      resumes += 1;
      sectionCredit += seconds * 1000;
      retire(at, at + POLICY.tailWindowSeconds * 1000);
    } else if (at > deadline() + GRACE_MS) {
      state = 'auto_submitted';
      return;
    }
    contactAt = at;
  };
  const isOver = () => state === 'submitted' || state === 'auto_submitted';
  const isSuspended = () => state === 'suspended_awaiting_reschedule';

  const sectionViews = (): SectionV2[] =>
    (sections ?? []).map(({ section }, k) => ({
      ...section,
      state: k < open ? 'closed' : k === open ? 'open' : 'not_entered',
      ...(k === open && sectionEnd() !== Infinity
        ? { deadlineAt: new Date(sectionEnd()).toISOString() }
        : {}),
    }));
  const answersOf = () => [
    ...[...texts].filter(([, t]) => t !== '').map(([position, text]) => ({ position, text })),
    ...[...choices].flatMap(([position, choice]) =>
      choice === null ? [] : [{ position, choice }],
    ),
  ];
  const view = (): AnyView => {
    const base = {
      durationMs,
      startedAgoMs: now() - startedAt,
      streamId: active ?? '00000000-0000-4000-8000-000000000000',
      answers: answersOf(),
      ...(isOver() ? { receipt: RECEIPT } : {}),
    };
    const out: AnyView =
      sections === undefined
        ? viewAt(now(), base)
        : (viewV2At(now(), {
            ...base,
            sections: sectionViews(),
            served: [...served.keys()],
          }) satisfies SessionViewV2);
    return {
      ...out,
      state,
      deadlineAt: new Date(deadline()).toISOString(),
      connectivity: connectivityOf(credited, resumes),
    };
  };

  const refuse = (code: ApiFailure['code'], status: number, extra: object = {}): ApiFailure => ({
    ok: false,
    code,
    status,
    ...extra,
  });
  /** One request: the line, the token, then the handler, whose answer may be lost on the way back. */
  const request = async <T>(
    route: Route,
    handler: () => ApiResult<T>,
    extra: { streamId?: string; events?: ClientEventV3[] } = {},
  ): Promise<ApiResult<T>> => {
    net.before?.(route);
    calls.push({ route, at: now(), ...extra });
    if (!net.up) return refuse('network', 0);
    if (!nonceValid) return refuse('superseded', 401);
    enter();
    const answer = handler();
    return net.loseAnswers ? refuse('network', 0) : structuredClone(answer);
  };

  const openStream = () => {
    active = `${String(streams.size + 1).padStart(8, '0')}-2222-4222-8222-222222222222`;
    streams.set(active, { hw: 0, refused: new Set() });
  };
  const sectionIndexOf = (position: number): number => Math.floor((position - 1) / 2);

  const accept = (streamId: string, events: ClientEventV3[]): ApiResult<FullAck> => {
    const s = streams.get(streamId) as Stream;
    const retired = s.retiredAt !== undefined;
    const refusedSeqs: number[] = [];
    const nextTexts = new Map(texts);
    const nextChoices = new Map(choices);
    let { hw, tLast, tMaxAcked } = s;
    let gap = false;
    let finished: string | undefined;
    for (const e of events) {
      if (e.seq <= hw) {
        if (s.refused.has(e.seq)) refusedSeqs.push(e.seq);
        continue;
      }
      if (e.seq !== hw + 1) {
        gap = true;
        break;
      }
      hw = e.seq;
      if (retired) tMaxAcked ??= e.t;
      const regressed = tLast !== undefined && e.t < tLast;
      if (!regressed) tLast = e.t;
      if (e.kind === 'section.finish') finished = e.sectionId;
      if (e.kind !== 'answer.text' && e.kind !== 'answer.choice') continue;
      if (e.n === undefined) return refuse('bad_request', 400);
      const closed = sections !== undefined && sectionIndexOf(e.item) !== open;
      const pastEdge = retired && tMaxAcked !== undefined && e.t > tMaxAcked + EDGE_MS;
      if (regressed || pastEdge || closed || served.get(e.item) !== e.n) {
        refusedSeqs.push(e.seq);
        s.refused.add(e.seq);
      } else if (e.kind === 'answer.text') {
        const next = applySplice(nextTexts.get(e.item) ?? '', e);
        if (next === null) return refuse('bad_request', 400);
        if (e.len !== undefined && e.len !== next.length) throw new Error('len mismatch');
        nextTexts.set(e.item, next);
      } else nextChoices.set(e.item, e.option);
    }
    Object.assign(s, { hw, tLast, tMaxAcked });
    for (const [k, v] of nextTexts) texts.set(k, v);
    for (const [k, v] of nextChoices) choices.set(k, v);
    if (finished !== undefined && sections?.[open]?.section.id === finished) nextSection(now());
    const listed = refusedSeqs.length === 0 ? {} : { refusedSeqs };
    if (gap) return refuse('out_of_order', 409, { ackSeq: hw, ...listed });
    return {
      ok: true,
      value: {
        ackSeq: hw,
        ackStreamId: streamId,
        serverNow: new Date(now()).toISOString(),
        deadlineAt: new Date(deadline()).toISOString(),
        state,
        connectivity: { creditedSeconds: credited, creditedResumes: resumes },
        ...listed,
      },
    };
  };
  const closedStream = (streamId: string) => {
    const { hw = 0, refused = new Set<number>() } = streams.get(streamId) ?? {};
    const listed = refused.size === 0 ? {} : { refusedSeqs: [...refused].slice(-100) };
    return refuse('stream_closed', 409, { ackSeq: hw, streamId, ...listed });
  };

  const events = (batch: EventBatchReqV3): ApiResult<FullAck> => {
    if (isOver()) return refuse('closed', 410);
    const originId = batch.origin?.streamId;
    if (isSuspended()) {
      if (originId === undefined || now() > tailWindowEnd) return refuse('suspended', 409);
      const s = streams.get(batch.streamId);
      if (s === undefined) return refuse('bad_request', 400);
      if (originId !== batch.streamId) return refuse('suspended', 409);
      if (now() > (s.carryUntil ?? 0)) return closedStream(originId);
      return accept(originId, batch.events);
    }
    const s = streams.get(batch.streamId);
    if (s === undefined) return refuse('bad_request', 400);
    if (s.retiredAt !== undefined) return closedStream(batch.streamId);
    if (batch.streamId !== active) return refuse('superseded', 401);
    if (originId === undefined) return accept(batch.streamId, batch.events);
    const origin = streams.get(originId);
    if (origin === undefined || originId === active) return refuse('bad_request', 400);
    if (origin.carryUntil !== undefined && now() > origin.carryUntil) return closedStream(originId);
    return accept(originId, batch.events);
  };

  const item = (position: number, afterSeq: number): ApiResult<AnyItem> => {
    if (isSuspended()) return refuse('suspended', 409);
    if (isOver() || now() > deadline()) return refuse('closed', 410);
    if (sections !== undefined) {
      const s = sectionIndexOf(position);
      const hw = streams.get(active ?? '')?.hw ?? 0;
      if (s > open)
        return afterSeq > hw
          ? refuse('out_of_order', 409, { ackSeq: hw })
          : refuse('bad_request', 400);
      if (s < open) return refuse('section_closed', 410);
    }
    const section = sections?.[sectionIndexOf(position)]?.section;
    const value: AnyItem =
      section === undefined
        ? position === 1
          ? MCQ_ITEM
          : WRITTEN_ITEM
        : section.format === 'mcq'
          ? mcqItemV2(position, section.id)
          : writtenItemV2(position, section.id);
    served.set(position, value.nonce);
    return { ok: true, value };
  };

  const never = async () => refuse('unexpected', 0);
  const api: CandidateApi = {
    resolve: never,
    otpRequest: never,
    otpVerify: never,
    age: never,
    notice: never,
    consent: never,
    photo: never,
    // A new login on this session (§3.3): a new stream while it runs, a tail grant or nothing once it is suspended.
    start: () =>
      request<SessionStartAnswer>('start', () => {
        const key: { bufferKey?: string } = bufferKey === undefined ? {} : { bufferKey };
        const expiresAt = new Date(now() + 3_600_000).toISOString();
        if (isOver())
          return {
            ok: true,
            value: { state: 'submitted', sessionId: SESSION_ID, receipt: RECEIPT },
          };
        if (isSuspended()) {
          const tail =
            now() > tailWindowEnd ? null : { sessionToken: TAIL_TOKEN, expiresAt, ...key };
          const suspended = {
            state: 'suspended_awaiting_reschedule',
            sessionId: SESSION_ID,
          } as const;
          return { ok: true, value: { ...suspended, tail } };
        }
        openStream();
        const live = { sessionToken: SESSION_TOKEN, expiresAt, view: view(), ...key };
        return { ok: true, value: live as SessionStartAnswer };
      }),
    media: never,
    attach: () =>
      request<SessionAttachAnswer>('attach', () => {
        if (isSuspended()) {
          const s = sections === undefined ? suspendedViewAt(now()) : suspendedViewV2At(now());
          return {
            ok: true,
            value: { view: s, ...(bufferKey === undefined ? {} : { bufferKey }) },
          };
        }
        if (!isOver()) openStream();
        return {
          ok: true,
          value: { view: view(), ...(bufferKey === undefined ? {} : { bufferKey }) },
        };
      }),
    item: (_token, position, afterSeq) => request('item', () => item(position, afterSeq ?? 0)),
    events: (_token, batch) => {
      const clean = EventBatchReqV3.parse(batch);
      return request(batch.origin === undefined ? 'events' : 'carry', () => events(clean), {
        streamId: batch.origin?.streamId ?? batch.streamId,
        events: clean.events,
      });
    },
    submit: (_token, body) => {
      SubmitReq.parse(body);
      return request('submit', () => {
        if (isOver()) return { ok: true, value: RECEIPT };
        if (isSuspended()) return refuse('suspended', 409);
        const s = streams.get(body.streamId);
        if (s === undefined) return refuse('bad_request', 400);
        if (s.retiredAt !== undefined) return closedStream(body.streamId);
        if (body.streamId !== active) return refuse('superseded', 401);
        if (s.hw < body.finalSeq) return refuse('out_of_order', 409, { ackSeq: s.hw });
        state = 'submitted';
        return { ok: true, value: RECEIPT };
      });
    },
    bufferKey: (_token, body) =>
      request('bufferKey', () => {
        bufferKey ??= BufferKeyReq.parse(body).key;
        return { ok: true, value: { key: bufferKey } };
      }),
  };

  openStream();
  return {
    api,
    net,
    device,
    calls,
    texts,
    choices,
    view,
    /** The routes called so far, in order (heartbeat batches are `events` too). */
    routes: () => calls.map((c) => c.route),
    creditedSeconds: () => credited,
    state: () => state,
    deadline,
    openSection: () => open,
    /** Another window or device logged in: this token no longer works. */
    supersede: () => {
      nonceValid = false;
    },
    streams,
  };
};
export type FakeSession = ReturnType<typeof createFakeSession>;

/** The edge's session routes for `mockFetch`, so the whole App talks to this fake through the real client. */
export const routesOf = (edge: FakeSession): Record<string, FetchRoute> => {
  const answer = <T>(res: ApiResult<T>): Response => {
    if (res.ok) return json(200, res.value);
    if (res.code === 'network') throw new TypeError('offline');
    const { code, status, ackSeq, streamId, refusedSeqs } = res;
    return json(status, { error: code, ackSeq, streamId, refusedSeqs });
  };
  const { api } = edge;
  return {
    'POST /v1/session/start': async (req) => answer(await api.start('', req.body as never)),
    'POST /v1/session/attach': async () => answer(await api.attach('')),
    'POST /v1/session/events': async (req) => answer(await api.events('', req.body as never)),
    'POST /v1/session/submit': async (req) => answer(await api.submit('', req.body as never)),
    'POST /v1/session/buffer-key': async (req) =>
      answer(await api.bufferKey('', req.body as never)),
    'GET /v1/session/items/:pos': async (req) =>
      answer(await api.item('', Number(req.path.split('/').at(-1)))),
  };
};
