// The test screen (specs/d1-demo-slice.md §4.4, §4.6, §4.7; RT-1 to RT-5, RT-13): the lazy entry of the test chunk.
// One stream at a time (the view's `streamId`): the outbox sends every edit, choice, signal and heartbeat; the
// signals module listens only while this screen is up. Items are fetched once each and cached. The timer is the
// server's deadline through the server-clock offset (refreshed at every ack); at zero the screen flushes, submits and
// shows the receipt (the DO alarm is the backstop). 410 `closed` reads the receipt through `attach`; 401 `superseded`
// stops with "This test is open in another window". The receipt shows no score or band (rule 5).
// M1 (package v2, R5-9, R5-20, R5-24, R5-45, R5-59, R5-66): sections with server states and deadlines, a section
// bar with its own timer and rules, forward-only navigation without "Previous", `afterSeq` on every item GET with the
// 409 flush-and-retry, closed sections read-only, and the section transition (useSectionTransition) that moves the
// screen to a new stream. A v1 view keeps the D1 screen: no section bar, no `afterSeq`, paste always prevented, plus
// one test-wide paste line from `pasteBlocked` (R5-68 a).
// M3a (specs/m3a-session-authority.md §7, A-6, W2-8, W2-11): the test is halted (item out of the DOM, inputs, navigation
// and clocks stopped) while it is paused, from two minutes after the newest acknowledged event, and while recovery
// runs, after a pause or once the edge retired the stream or suspended the session. Recovery carries this page's
// unacknowledged events and gives a new view; then the same page goes on, with a submit the candidate had confirmed.
import type { Receipt } from '@trace/shared/contracts/candidate';
import { CONNECTIVITY_POLICY_V1 as POLICY } from '@trace/shared/connectivity-policy';
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  creditedSecondsOf,
  isSuspendedView,
  isV2,
  type AnyItem,
  type AnyView,
  type ApiFailure,
  type CandidateApi,
  type SessionOver,
} from '../api';
import { attachTimed, RECOVER_AGAIN_MS } from '../attach';
import { retryAfterMs } from '../buffer/retry-after';
import type { Attached, Recover, StreamTail } from '../buffer/types';
import { COPY } from '../copy';
import { useLeaveWarning } from '../leave-guard';
import { log } from '../log';
import type { ConsentProof } from '../media/consent';
import type { SessionBuffers } from '../session-buffers';
import { addLost, clearLost, updateSession } from '../session-store';
import type { SessionVoices } from '../session-voices';
import { QUESTION_ID } from '../Shell';
import { ErrorSummary, Status, StepHeading, ui } from '../ui';
import { remainingMs } from './clock';
import { DEFAULT_MAX_CHARS, ItemPane, type Missing } from './ItemPane';
import { createOutbox, type AckInfo, type EndReason, type Outbox } from './outbox';
import { SectionBar } from './SectionBar';
import {
  canOpen,
  highestServed,
  isEditable,
  layoutOf,
  mayRequest,
  nextSectionDeadline,
  positionAfter,
  servedOf,
} from './sections';
import { installSignals, type Signals } from './signals';
import styles from './Test.module.css';
import { Timer } from './Timer';
import { useSectionTransition } from './useSectionTransition';

export { DEFAULT_MAX_CHARS };
const SUBMIT_RETRY_MS = 5_000;
/** A section deadline is acted on this long after it passes on the server clock (the DO's reads close at once). */
const SECTION_DEADLINE_SLACK_MS = 250;
/** Item GETs per position after a 409 `out_of_order` (each after a successful flush). */
const ITEM_TRIES = 3;
/** The pause starts this long after the newest acknowledged event (A-6). */
const PAUSE_MS = POLICY.pauseAfterSeconds * 1_000;

export type TestEnd = SessionOver | 'network';

/** What App.tsx gives the test; fixed by the lead (M3b L4, L5). */
export interface TestProps {
  api: CandidateApi;
  sessionToken: string;
  view: AnyView;
  offsetMs: number;
  /** The encrypted buffer of this session (M3a A-12): the outbox keeps its unacknowledged events there. */
  buffers: SessionBuffers;
  /** performance.now() when this view's start or attach was sent: the first contact of its stream (W2-11). */
  sentAtMono: number;
  recover: Recover;
  /** Opens the microphone for a spoken answer (M3b B-22): made from the answer that opened this session. */
  consent: ConsentProof | null;
  /** This session's recordings (M3b B-21); App.tsx has opened them if the session can have any. */
  voices: SessionVoices;
  /** The help panel is open (M3b B-25): the test tells the edge when it opens and closes, and closes it when it attaches. */
  helpOpen: boolean;
  /** Answer edits this device held on the way in that are not in `view` (W2-15). */
  refused?: number;
  /** `refused`, at both ends: answer edits of this device the edge did not take, as far as not told before (W2-16). */
  onReceipt(receipt: Receipt, refused: number): void;
  /** The session waits for the recruiter; everything that could be delivered is. */
  onSuspended(refused: number): void;
  onEnd(why: TestEnd): void;
}

/** Why nothing moves, and the server time the clocks stand at meanwhile. */
interface Halt {
  kind: 'paused' | 'recovering';
  standsAtMs: number;
  /** Paused: the edge can still give this outage back. Then only is it true that the time is paused (W2-19). */
  creditable?: boolean;
  /** An attach answered meanwhile: the test's clock shows the time from its deadline again, but nothing expires. */
  runs?: boolean;
}

/** What was given back so far, and the most that can be (M3a §5). */
interface Credit {
  seconds: number;
  resumes: number;
  maxSeconds: number;
  maxResumes: number;
}
const creditOf = ({ connectivity: c }: AnyView): Credit => ({
  seconds: c?.creditedSeconds ?? 0,
  resumes: c?.creditedResumes ?? 0,
  maxSeconds: c?.creditMaxSeconds ?? POLICY.creditMaxSeconds,
  maxResumes: c?.resumesMax ?? POLICY.resumesMax,
});

/** Where the keyboard focus was in the question when the pause took it away. */
interface FocusPlace {
  position: number | null;
  /** Among the question's fields and buttons, in document order. */
  index: number;
  tag: string;
  selection: [number, number] | null;
}
const fieldsOf = (item: HTMLElement | null) => [
  ...(item?.querySelectorAll<HTMLElement>('textarea, input, button') ?? []),
];
const focusPlaceIn = (item: HTMLElement | null, position: number | null): FocusPlace | null => {
  const el = document.activeElement;
  const index = fieldsOf(item).findIndex((field) => field === el);
  if (el === null || index < 0) return null;
  const selection: FocusPlace['selection'] =
    el instanceof HTMLTextAreaElement ? [el.selectionStart, el.selectionEnd] : null;
  return { position, index, tag: el.tagName, selection };
};

type Phase = 'working' | 'confirm' | 'submitting' | 'timeup';

const textsOf = (view: AnyView): Record<number, string> =>
  Object.fromEntries(view.answers.flatMap((a) => ('text' in a ? [[a.position, a.text]] : [])));
const choicesOf = (view: AnyView): Record<number, string | null> =>
  Object.fromEntries(view.answers.flatMap((a) => ('choice' in a ? [[a.position, a.choice]] : [])));
const toMap = <V,>(record: Record<number, V>): Map<number, V> =>
  new Map(Object.entries(record).map(([k, v]) => [Number(k), v]));

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A stream's unacknowledged events as they are when recovery reads them, not when it was asked for. */
const tailOf = (stream: Outbox): StreamTail => ({
  streamId: stream.streamId,
  get events() {
    return stream.tail().events;
  },
});

const leaveFullscreen = () => {
  try {
    if (document.fullscreenElement !== null && typeof document.exitFullscreen === 'function') {
      void document.exitFullscreen().catch(() => undefined);
    }
  } catch {
    // tolerated
  }
};

const startPosition = (view: AnyView): number => {
  const layout = layoutOf(view);
  if (!layout.v2) return layout.positions[0] ?? 1;
  return positionAfter(layout, null, servedOf(view, []));
};

export function Test({
  api,
  sessionToken,
  view: initialView,
  offsetMs,
  buffers,
  sentAtMono,
  recover,
  refused = 0,
  onReceipt,
  onSuspended,
  onEnd,
}: TestProps) {
  const [view, setView] = useState(initialView);
  const [current, setCurrent] = useState<number>(() => startPosition(initialView));
  const [texts, setTexts] = useState(() => textsOf(initialView));
  const [choices, setChoices] = useState(() => choicesOf(initialView));
  const [items, setItems] = useState<Record<number, AnyItem>>({});
  /**
   * v2 positions whose item GET was sent (R5-68 d). They count only towards "item N is passed" (read-only at once, not
   * when N+1 arrives), never towards where the screen may go: a pending or failed GET keeps every later position shut.
   */
  const [asked, setAsked] = useState<ReadonlySet<number>>(() => new Set());
  const [itemFailed, setItemFailed] = useState<number | null>(null);
  const [itemAttempt, setItemAttempt] = useState(0);
  const [clock, setClock] = useState({
    deadlineAtMs: Date.parse(initialView.deadlineAt),
    offsetMs,
  });
  const [phase, setPhase] = useState<Phase>('working');
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(() => document.fullscreenElement !== null);
  /** Set by the timer at zero; the auto-submit runs from this component, after the outbox exists (SR-2). */
  const [timeUp, setTimeUp] = useState(false);
  /** Sections this screen treats as closed until the next view arrives (deadline passed, finished, 410). */
  const [closedHere, setClosedHere] = useState<ReadonlySet<string>>(() => new Set());
  const [confirmFinish, setConfirmFinish] = useState(false);
  const clockRef = useRef(clock);
  const saving = useSyncExternalStore(buffers.subscribe, buffers.status, () => null);
  const [notRestored, setNotRestored] = useState(refused > 0);
  const [halt, setHalt] = useState<Halt | null>(null);
  /** The same, for handlers that run before the next render. */
  const haltRef = useRef<Halt | null>(null);
  /** The newest acknowledged moment on this device's clock, and when the pause it leads to begins, server time. */
  const contact = useRef<{ mono: number; pausesAtMs: number } | null>(null);
  const pauseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const credited = useRef(creditedSecondsOf(initialView));
  /** From the newest view or ack. */
  const credit = useRef(creditOf(initialView));
  const itemRef = useRef<HTMLDivElement>(null);
  const questionRef = useRef<HTMLHeadingElement>(null);
  const focusBack = useRef<FocusPlace | null>(null);

  /** The stream that takes new events, or null between two streams. */
  const outboxRef = useRef<Outbox | null>(null);
  /**
   * The latest stream, also once it stopped sending: signals are queued and stored there until the next one opens, so
   * none is lost in between (R5-68 b, SR-4). Its tail is what recovery carries.
   */
  const streamRef = useRef<Outbox | null>(null);
  const signalsRef = useRef<Signals | null>(null);
  /**
   * What the next stream sends first of the one before it, each with the `t` of the moment it was raised: after a
   * transition all it held, after recovery the signals raised since the tail was taken. Its stored records then go.
   */
  const handsOver = useRef<'held' | 'signals' | null>(null);
  /** The monotonic origin of every stream's `t` on this screen, so a held event keeps its `t` (R5-68 b). */
  const originMono = useRef<number | null>(null);
  const currentRef = useRef<number | null>(current);
  const pasteAllowedRef = useRef(false);
  const requested = useRef(new Set<number>());
  const alive = useRef(true);
  /** The submit under way. */
  const submitting = useRef<'manual' | 'auto' | null>(null);
  /** Each submit has its own number: recovery ends the running one by moving on from it. */
  const submitRun = useRef(0);
  /** The candidate confirmed a submit that recovery interrupted: it goes on with the next view. */
  const confirmed = useRef(false);
  /** Answer edits this device lost, until the candidate confirms a submit (the page told them by then). */
  const unsaved = useRef(refused);
  const done = useRef(false);
  const streamOver = useRef(false);

  const v2 = isV2(view);
  const layout = useMemo(() => layoutOf(view, closedHere), [view, closedHere]);
  /** What the DO has served: the view's `servedAt` and the items loaded here (requests and navigation use this). */
  const served = useMemo(() => servedOf(view, Object.keys(items).map(Number)), [view, items]);
  /** `served` plus the positions whose GET was sent: whether an item is passed (read-only), R5-68 d. */
  const passed = useMemo(() => new Set([...served, ...asked]), [served, asked]);
  const section = layout.sectionOf.get(current);

  const finish = (receipt: Receipt) => {
    if (done.current) return;
    done.current = true;
    streamRef.current?.stop();
    signalsRef.current?.dispose();
    leaveFullscreen();
    onReceipt(receipt, unsaved.current);
  };

  const haltNow = (next: Halt | null) => {
    if (haltRef.current === null && next !== null) {
      focusBack.current = focusPlaceIn(itemRef.current, currentRef.current);
    }
    haltRef.current = next;
    setHalt(next);
  };

  const serverNowMs = () => Date.now() + clockRef.current.offsetMs;

  /** The edge has everything up to the moment `mono`. */
  const noteContact = (mono: number) => {
    contact.current = {
      mono,
      pausesAtMs: serverNowMs() - (performance.now() - mono) + PAUSE_MS,
    };
  };

  /**
   * Whether the test is halted, pausing it first if that is due (W2-11: only when the pause begins before the
   * deadline; else the time simply runs out). Asked wherever something is about to happen, since a timer may be late.
   */
  const halted = (): boolean => {
    if (haltRef.current !== null) return true;
    const c = contact.current;
    if (done.current || c === null || performance.now() <= c.mono + PAUSE_MS) return false;
    if (c.pausesAtMs >= clockRef.current.deadlineAtMs) return false;
    log.info('candidate.paused');
    const { seconds, resumes, maxSeconds, maxResumes } = credit.current;
    const left =
      resumes < maxResumes ? c.mono + (maxSeconds - seconds) * 1_000 - performance.now() : 0;
    haltNow({ kind: 'paused', standsAtMs: c.pausesAtMs, creditable: left > 0 });
    clearTimeout(pauseTimer.current);
    if (left > 0) {
      pauseTimer.current = setTimeout(() => {
        const now = haltRef.current;
        if (now?.kind === 'paused') haltNow({ ...now, creditable: false });
      }, left);
    }
    return true;
  };

  const armPause = () => {
    clearTimeout(pauseTimer.current);
    if (contact.current === null) return;
    const left = contact.current.mono + PAUSE_MS - performance.now();
    if (left < 0) halted();
    else pauseTimer.current = setTimeout(armPause, left + 1);
  };

  /** Nothing more happens on this screen: the app shows the next one. */
  const leave = (next: () => void) => {
    if (done.current) return;
    done.current = true;
    streamRef.current?.stop();
    signalsRef.current?.dispose();
    leaveFullscreen();
    next();
  };

  /** The carry of recovery, watched: what it delivered of the stopped stream leaves that stream's tail. */
  const carryOf =
    (stream: Outbox | null): CandidateApi['events'] =>
    async (token, batch) => {
      const res = await api.events(token, batch);
      if (stream !== null && batch.origin?.streamId === stream.streamId) {
        const counted = res.ok ? res.value.ackStreamId : (res.streamId ?? stream.streamId);
        const upTo = res.ok ? res.value.ackSeq : res.ackSeq;
        if (upTo !== undefined && counted === stream.streamId) stream.delivered(upTo);
      }
      return res;
    };

  /** An attach of recovery: its deadline is the one the clock shows from now on, while the page is still halted. */
  const showTimeOf = ({ answer: { view: next }, offsetMs: nextOffsetMs }: Attached) => {
    const now = haltRef.current;
    if (now === null || isSuspendedView(next) || next.receipt !== undefined) return;
    const nextClock = { deadlineAtMs: Date.parse(next.deadlineAt), offsetMs: nextOffsetMs };
    clockRef.current = nextClock;
    setClock(nextClock);
    haltNow({ ...now, runs: true });
  };

  /**
   * The stream is over but the test may not be (W2-8): stop, carry what this page still holds and what older streams
   * left on the device, and go on with the view that comes back. `attached`: an attach already made, else null.
   */
  const startRecovery = async (attached: Attached | null) => {
    const before = haltRef.current;
    if (before?.kind === 'recovering' || done.current || !alive.current) return;
    haltNow({ kind: 'recovering', standsAtMs: before?.standsAtMs ?? serverNowMs() });
    clearTimeout(pauseTimer.current);
    cancel();
    confirmed.current ||= submitting.current === 'manual';
    submitting.current = null;
    submitRun.current += 1;
    signalsRef.current?.markSubmitting(false);
    const stream = streamRef.current;
    stream?.halt();
    outboxRef.current = null;
    const mayRun = () => alive.current && !done.current;
    const lastSeq = () => stream?.tail().events.at(-1)?.seq ?? 0;
    let taken = 0;
    const attach: CandidateApi['attach'] = async (token) => {
      const res = await attachTimed(api, token);
      if (!res.ok) return res;
      if (mayRun()) showTimeOf(res.value);
      return { ok: true, value: res.value.answer };
    };
    if (attached !== null) showTimeOf(attached);
    const again = (first: Attached | null) => {
      signalsRef.current?.flush();
      taken = lastSeq();
      return recover({
        api: { attach, events: carryOf(stream) },
        sessionToken,
        attached: first,
        buffer: (sessionId) => buffers.open(sessionToken, sessionId),
        memory: stream === null ? [] : [tailOf(stream)],
        mayRun,
        onLost: (count) => addLost(sessionToken, count),
      });
    };
    let out = await again(attached);
    let lost = out.refused;
    while (mayRun()) {
      if (out.kind === 'end' && out.why === 'network') {
        // The clock may be running: it starts again by itself, never by a click.
        await sleep(RECOVER_AGAIN_MS);
        if (!mayRun()) return;
      } else {
        // On hold no other stream follows: signals raised after the tail was taken are carried in a round of their own.
        signalsRef.current?.flush();
        if (out.kind !== 'suspended' || lastSeq() <= taken) break;
      }
      out = await again(null);
      lost += out.refused;
    }
    if (!mayRun()) return;
    unsaved.current += lost; // W2-16.4: every loss counts until the candidate confirms a submit
    switch (out.kind) {
      case 'live':
        log.info('candidate.recovered', { refused: lost });
        // W2-18: what the candidate confirmed is not what the edge has, by this recovery or on the live stream since
        // then. They look at it and confirm again.
        if (unsaved.current > 0) confirmed.current = false;
        updateSession(sessionToken, out.view);
        if (lost > 0) setNotRestored(true);
        handsOver.current = 'signals';
        return applyView(out.view, out.offsetMs, out.sentAtMono);
      case 'receipt':
        return finish(out.receipt);
      case 'suspended':
        return leave(() => onSuspended(unsaved.current));
      case 'end':
        return leave(() => onEnd(out.why));
    }
  };

  const streamEnded = useEffectEvent((reason: EndReason) => {
    streamOver.current = true;
    if (reason === 'superseded' || reason === 'withdrawn' || reason === 'invalid') {
      signalsRef.current?.dispose();
      return onEnd(reason);
    }
    // Finished, retired by an outage, or suspended: an attach tells, and what is left is carried if it still can be.
    void startRecovery(null);
  });

  const acked = useEffectEvent((info: AckInfo) => {
    const next = { deadlineAtMs: info.deadlineAtMs, offsetMs: info.offsetMs };
    clockRef.current = next;
    setClock(next);
    const { creditedSeconds, creditedResumes } = info.connectivity;
    credit.current = { ...credit.current, seconds: creditedSeconds, resumes: creditedResumes };
    // The first answer after a pause: the page goes on only through recovery (§7).
    if (haltRef.current?.kind === 'paused') return void startRecovery(null);
    const mono = contact.current?.mono ?? -Infinity;
    if (info.ackedMono !== null) noteContact(Math.max(mono, info.ackedMono));
    armPause();
  });

  /** The edge did not keep these edits (FX-8). The question may be off the screen by now, so the page says it. */
  const editsLost = useEffectEvent((count: number) => {
    unsaved.current += count;
    addLost(sessionToken, count);
    setNotRestored(true);
  });

  /** A new view on a new stream (R5-66 b): the server's answers, states and deadlines replace the screen's. */
  const applyView = (next: AnyView, nextOffsetMs: number, nextSentAtMono: number) => {
    const nextClock = { deadlineAtMs: Date.parse(next.deadlineAt), offsetMs: nextOffsetMs };
    clockRef.current = nextClock;
    setClock(nextClock);
    noteContact(nextSentAtMono);
    setTexts(textsOf(next));
    setChoices(choicesOf(next));
    setClosedHere(new Set());
    setConfirmFinish(false);
    setItemFailed(null);
    setError(null);
    setView(next);
    setCurrent((c) =>
      positionAfter(layoutOf(next), c, servedOf(next, Object.keys(items).map(Number))),
    );
    // "Time is up" is over if time was given back (W2-11); a submit the candidate confirmed goes on (below).
    setTimeUp(remainingMs(nextClock.deadlineAtMs, nextOffsetMs, Date.now()) <= 0);
    const goesOn = confirmed.current;
    setPhase((p) => (goesOn ? 'submitting' : p === 'confirm' ? p : 'working'));
    const wasHalted = haltRef.current !== null;
    haltNow(null);
    const given = creditedSecondsOf(next) - credited.current;
    credited.current = creditedSecondsOf(next);
    credit.current = creditOf(next);
    if (given > 0) setStatus(COPY.test.pausedFor(Math.max(1, Math.round(given / 60))));
    else
      setStatus((line) => (wasHalted || line === COPY.test.offline ? COPY.test.backOnline : line));
  };

  const { moving, transition, cancel } = useSectionTransition({
    api,
    sessionToken,
    outboxRef,
    mayRun: () =>
      alive.current && !done.current && submitting.current === null && !streamOver.current,
    attached: (attached) => {
      const { view: next, bufferKey } = attached.answer;
      // The held events are still in the stopped stream's tail: a suspended session takes them only from there.
      if (isSuspendedView(next)) return void startRecovery(attached);
      if (next.receipt !== undefined) return finish(next.receipt);
      buffers.open(sessionToken, next.sessionId).useKey(bufferKey);
      updateSession(sessionToken, next);
      applyView(next, attached.offsetMs, attached.sentAtMono);
    },
    // Its events are read when the next stream opens: signals still join them until then.
    hold: () => {
      handsOver.current = 'held';
    },
    lost: () => void startRecovery(null),
    end: (why) => onEnd(why),
  });

  /** Treats a section as closed now and moves the screen on (deadline, finish, 410 `section_closed`). */
  const closeHere = (sectionId: string) => {
    setClosedHere((s) => new Set(s).add(sectionId));
    void transition();
  };

  // The signal listeners live as long as the screen; between two streams their signals wait on the stopped one.
  useEffect(() => {
    const signals = installSignals({
      doc: document,
      currentItem: () => currentRef.current,
      pasteAllowed: () => pasteAllowedRef.current,
      emit: (signal) => streamRef.current?.signal(signal),
    });
    signalsRef.current = signals;
    const onFullscreen = () => setFullscreen(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreen);
      signals.dispose();
      signalsRef.current = null;
    };
  }, []);

  const watchPause = useEffectEvent(() => {
    if (contact.current === null) noteContact(sentAtMono);
    armPause();
  });

  // One outbox per stream; a new view (after attach) brings a new stream.
  useEffect(() => {
    alive.current = true;
    streamOver.current = false;
    originMono.current ??= performance.now();
    const buffer = buffers.open(sessionToken, view.sessionId);
    const which = handsOver.current;
    const old = which === null ? null : streamRef.current;
    handsOver.current = null;
    const held = old?.held() ?? [];
    const outbox = createOutbox({
      api,
      sessionToken,
      streamId: view.streamId,
      heartbeatSeconds: view.heartbeatSeconds,
      originMono: originMono.current,
      texts: toMap(textsOf(view)),
      choices: toMap(choicesOf(view)),
      held: which === 'signals' ? held.filter((e) => e.kind === 'signal') : held,
      buffer,
      on: {
        status: (s) => setStatus(s === 'offline' ? COPY.test.offline : COPY.test.backOnline),
        revert: (item, value) => {
          if ('text' in value) setTexts((t) => ({ ...t, [item]: value.text }));
          else setChoices((c) => ({ ...c, [item]: value.choice }));
        },
        lost: (count) => editsLost(count),
        ack: (info) => acked(info),
        end: (reason) => streamEnded(reason),
      },
    });
    outboxRef.current = outbox;
    streamRef.current = outbox;
    watchPause();
    if (old !== null) void outbox.stored().then(() => buffer.dropStream(old.streamId));
    return () => {
      alive.current = false;
      clearTimeout(pauseTimer.current);
      outbox.stop();
      if (outboxRef.current === outbox) outboxRef.current = null;
    };
  }, [api, sessionToken, view, buffers]);

  useEffect(() => {
    currentRef.current = current;
    pasteAllowedRef.current =
      v2 && section?.state === 'open' && section.pasteRule === 'allowed_logged';
  }, [current, v2, section]);

  // The pause takes the question out of the page. Keyboard focus that was in it waits on the question's heading, and goes
  // back to the same field afterwards, unless the candidate moved it meanwhile.
  const isHalted = halt !== null;
  useEffect(() => {
    const place = focusBack.current;
    if (place === null) return;
    const heading = questionRef.current;
    if (isHalted) return heading?.focus();
    focusBack.current = null;
    const active = document.activeElement;
    if (active !== null && active !== heading && active !== document.body) return;
    const field = fieldsOf(itemRef.current)[place.index];
    if (place.position !== currentRef.current || field?.tagName !== place.tag) return;
    field.focus();
    if (field instanceof HTMLTextAreaElement && place.selection !== null) {
      field.setSelectionRange(...place.selection);
    }
  }, [isHalted]);

  const sectionEnded = useEffectEvent((sectionId: string) => {
    if (!halted()) closeHere(sectionId); // W2-11: no section closes while the test is paused
  });

  // A section deadline passing on the server-offset clock closes it here and moves on (the client clock never
  // decides a state: the next view does).
  useEffect(() => {
    const deadline = nextSectionDeadline(layout);
    if (deadline === null || halt !== null) return;
    const wait = Math.max(0, deadline - (Date.now() + clock.offsetMs)) + SECTION_DEADLINE_SLACK_MS;
    const timer = setTimeout(() => {
      const ended = layout.sections.find((s) => s.state === 'open' && s.deadlineAtMs === deadline);
      if (ended !== undefined) sectionEnded(ended.id);
    }, wait);
    return () => clearTimeout(timer);
  }, [layout, clock.offsetMs, halt]);

  const itemRefused = useEffectEvent((res: ApiFailure, position: number) => {
    // Halted: the view that ends it asks again.
    if (haltRef.current !== null) return;
    if (res.code === 'suspended') return void startRecovery(null);
    // SR-3: an item is 410 once the deadline passed, while the session may still run (the grace is for saves). An
    // attach now would open a new stream and supersede this one; submitting ends the session and returns the receipt.
    if (res.code === 'closed') return void submit(true);
    if (res.code === 'superseded' || res.code === 'withdrawn') return onEnd(res.code);
    if (res.code === 'token_invalid' || res.code === 'token_expired') return onEnd('invalid');
    // R5-20: the section closed (or the position was passed): move on, never retry this GET.
    const owner = layout.sectionOf.get(position);
    if (res.code === 'section_closed' && owner !== undefined) return closeHere(owner.id);
    if (res.status === 429) {
      setTimeout(() => setItemAttempt((n) => n + 1), retryAfterMs(res.retryAfterSeconds ?? 2));
      return;
    }
    setItemFailed(position);
  });

  /** v2 (R5-45, R5-59 d): `afterSeq` is the highest enqueued seq; on 409 flush, then ask again. */
  const fetchItem = async (position: number) => {
    const outbox = outboxRef.current;
    if (!v2) return api.item(sessionToken, position);
    if (outbox === null) return null;
    setAsked((a) => (a.has(position) ? a : new Set(a).add(position)));
    let afterSeq = outbox.enqueuedSeq();
    for (let attempt = 1; ; attempt += 1) {
      const res = await api.item(sessionToken, position, afterSeq);
      if (res.ok || res.code !== 'out_of_order' || attempt >= ITEM_TRIES) return res;
      if (!(await outbox.flush())) return res;
      // Everything enqueued before the first GET is acknowledged now.
      afterSeq = outbox.ackedSeq();
    }
  };

  const loadItem = useEffectEvent((position: number) => {
    if (halted()) return; // the pause was due, though its timer is late: the view that ends it asks again
    requested.current.add(position);
    const stream = streamRef.current;
    void fetchItem(position).then((res) => {
      requested.current.delete(position);
      if (!alive.current || done.current || res === null) return;
      // Asked on a stream that is over: a refusal says nothing about the one the screen is on now.
      if (!res.ok && streamRef.current !== stream) return setItemAttempt((n) => n + 1);
      if (res.ok) {
        setItems((m) => ({ ...m, [position]: res.value }));
        setItemFailed((f) => (f === position ? null : f));
        return;
      }
      itemRefused(res, position);
    });
  });

  // Each item is fetched once and cached (the edge allows 60 item reads a minute). A v2 item is requested only in an
  // open section, at a position the DO would serve (never a not_entered or closed section, R5-66 b).
  useEffect(() => {
    if (moving || halt !== null || items[current] !== undefined || requested.current.has(current))
      return;
    if (v2 && !mayRequest(layout, current, served)) return;
    loadItem(current);
  }, [current, items, itemAttempt, moving, halt, layout, served, v2]);

  const submit = async (automatic: boolean) => {
    if (submitting.current !== null || done.current || halted()) return;
    if (outboxRef.current === null) return; // no stream yet: the caller runs again once it is (SR-2)
    let auto = automatic;
    submitting.current = auto ? 'auto' : 'manual';
    submitRun.current += 1;
    const run = submitRun.current;
    /** The screen is gone, or recovery took over (it decides what happens to this submit). */
    const isOver = () => !alive.current || done.current || submitRun.current !== run;
    const timeIsLeft = () => {
      const { deadlineAtMs, offsetMs: offset } = clockRef.current;
      return remainingMs(deadlineAtMs, offset, Date.now()) > 0;
    };
    const backToWork = () => {
      submitting.current = null;
      setPhase('working');
      // The clock may have reached zero meanwhile and got time back with the last answer: its next zero submits again.
      setTimeUp(false);
    };
    /** SR-8: time ran out while a manual submit was in flight: keep the answers locked and keep trying. */
    const goOnByItself = () => {
      auto = true;
      submitting.current = 'auto';
      setPhase('timeup');
    };
    confirmed.current = false;
    if (!automatic) {
      unsaved.current = 0;
      clearLost(sessionToken);
      setNotRestored(false);
    }
    setError(null);
    setPhase(auto ? 'timeup' : 'submitting');
    signalsRef.current?.flush();
    for (;;) {
      const outbox = outboxRef.current;
      if (outbox === null) {
        submitting.current = null;
        return;
      }
      const flushed = await outbox.flush();
      if (isOver()) return;
      if (flushed) {
        // W2-18: edits were lost since the candidate confirmed, perhaps in the batch this flush just sent (FX-8).
        if (!auto && unsaved.current > 0) {
          if (timeIsLeft()) return backToWork();
          goOnByItself();
        }
        signalsRef.current?.markSubmitting();
        const res = await api.submit(sessionToken, {
          streamId: outbox.streamId,
          finalSeq: outbox.ackedSeq(),
        });
        // A receipt counts whatever happened meanwhile.
        if (res.ok && alive.current) return finish(res.value);
        if (isOver() || res.ok) return;
        if (res.code === 'closed' || res.code === 'stream_closed' || res.code === 'suspended')
          return void startRecovery(null);
        if (res.code === 'superseded' || res.code === 'withdrawn') return onEnd(res.code);
        if (res.code === 'token_invalid' || res.code === 'token_expired') return onEnd('invalid');
        signalsRef.current?.markSubmitting(false);
        if (res.code === 'out_of_order') continue;
      }
      if (halted()) {
        // The pause began while this was under way. It is neither given up nor made automatic: recovery goes on with it.
        confirmed.current ||= !auto;
        submitting.current = null;
        return;
      }
      if (!auto) {
        if (timeIsLeft()) {
          backToWork();
          setError(COPY.test.submitOffline);
          return;
        }
        goOnByItself();
      }
      await sleep(SUBMIT_RETRY_MS);
      if (isOver()) return;
    }
  };

  // SR-2: the auto-submit runs here, after this component's own effects created the outbox (a child's effect runs
  // before its parent's, so the timer must not submit directly). A new stream (after a transition) runs it again; so
  // does a submit the candidate confirmed before recovery interrupted it.
  const goOnSubmitting = useEffectEvent(() => {
    if (timeUp) void submit(true);
    else if (confirmed.current) void submit(false);
  });
  useEffect(() => {
    goOnSubmitting();
  }, [timeUp, view]);

  const { positions } = layout;
  const index = positions.indexOf(current);
  const item = items[current];
  const locked = phase === 'submitting' || phase === 'timeup' || moving || halt !== null;
  const editable = !locked && (!v2 || isEditable(layout, current, passed));
  const answered = (p: number) => (texts[p] ?? '') !== '' || (choices[p] ?? null) !== null;
  /** A forward-only position after one whose GET is pending or failed: never opened (R5-68 d). */
  const pastPending = (p: number): boolean => {
    const s = layout.sectionOf.get(p);
    if (s?.state !== 'open' || s.navigation !== 'forward_only') return false;
    const h = highestServed(s, passed);
    return h !== null && !served.has(h) && p > h;
  };
  const reachable = (p: number | undefined): p is number =>
    p !== undefined && halt === null && (!v2 || (canOpen(layout, p, passed) && !pastPending(p)));
  const prev = positions[index - 1];
  const next = positions[index + 1];

  const missing: Missing = (() => {
    if (itemFailed === current) return 'failed';
    if (!v2 || section === undefined) return 'loading';
    if (section.state !== 'open') return 'unavailable';
    const h = highestServed(section, passed);
    if (section.navigation === 'forward_only' && h !== null && current < h) return 'passed';
    return 'loading';
  })();

  const onText = (value: string) => {
    if (item === undefined || item.kind !== 'written' || !editable || halted()) return;
    const max = item.maxChars ?? DEFAULT_MAX_CHARS;
    if (outboxRef.current?.text(current, value, max, item.nonce) === true) {
      setTexts((t) => ({ ...t, [current]: value }));
    }
  };

  const onChoose = (option: string | null) => {
    if (item === undefined || !editable || halted() || outboxRef.current === null) return;
    outboxRef.current.choice(current, option, item.nonce);
    setChoices((c) => ({ ...c, [current]: option }));
  };

  const go = (position: number | undefined) => {
    if (reachable(position) && !halted()) setCurrent(position);
  };

  /** R5-59 e: `section.finish` is queued on this stream, then the screen moves on. */
  const finishSection = () => {
    const outbox = outboxRef.current;
    if (section === undefined || outbox === null || locked || halted()) return;
    outbox.finish(section.id);
    setConfirmFinish(false);
    closeHere(section.id);
  };

  const backToFullscreen = () => {
    try {
      void document.documentElement.requestFullscreen().catch(() => undefined);
    } catch {
      // tolerated
    }
  };

  // W2-10, W2-19: each line promises only what is true now.
  const lostLine = halt?.creditable === true ? COPY.test.paused : COPY.test.connectionLost;
  const pausedLine = saving === 'saving' ? `${lostLine} ${COPY.test.savedHere}` : lostLine;
  const statusLine =
    halt?.kind === 'paused'
      ? pausedLine
      : halt?.kind === 'recovering'
        ? COPY.test.reconnecting
        : phase === 'timeup'
          ? COPY.test.timeUp
          : phase === 'submitting'
            ? COPY.test.submitting
            : moving
              ? COPY.test.moving
              : status === COPY.test.offline && saving !== 'saving'
                ? COPY.test.offlineNotSaving
                : status;
  const errorLine =
    error === COPY.test.submitOffline && saving !== 'saving'
      ? COPY.test.submitOfflineNotSaving
      : error;
  // A reload while offline would leave the browser's error page and, after a minute, cost a new code (M3A-REV-21).
  useLeaveWarning(halt?.kind === 'paused' || status === COPY.test.offline);
  /** W2-10: nothing newer than what the edge has is safe on this device. */
  const notSaving =
    saving === 'off' ||
    saving === 'full' ||
    (saving === 'waiting' && (halt !== null || status === COPY.test.offline));

  return (
    <section className={styles.test}>
      <div className={styles.bar}>
        <StepHeading>{view.title}</StepHeading>
        <Timer
          deadlineAtMs={clock.deadlineAtMs}
          offsetMs={clock.offsetMs}
          standsAtMs={halt === null || halt.runs === true ? null : halt.standsAtMs}
          onExpire={() => {
            if (!halted()) setTimeUp(true);
          }}
        />
      </div>
      <Status message={statusLine} />
      <Status message={notSaving ? COPY.test.keepOpen : ''} />
      <Status message={notRestored ? COPY.test.notRestored : ''} />
      <ErrorSummary message={errorLine} />
      {!fullscreen && typeof document.documentElement.requestFullscreen === 'function' ? (
        <div className={ui.actions}>
          <button type="button" className={ui.secondary} onClick={backToFullscreen}>
            {COPY.test.fullscreen}
          </button>
        </div>
      ) : null}

      {!isV2(view) && view.pasteBlocked ? (
        <ul className={ui.list}>
          <li>{COPY.test.pasteOffInTest}</li>
        </ul>
      ) : null}

      {v2 && section !== undefined ? (
        <SectionBar
          section={section}
          of={layout.sections.length}
          offsetMs={clock.offsetMs}
          standsAtMs={halt?.standsAtMs ?? null}
          canFinish={layout.sections.length > 1 && !locked}
          confirming={confirmFinish}
          onAsk={() => setConfirmFinish(true)}
          onConfirm={finishSection}
          onCancel={() => setConfirmFinish(false)}
        />
      ) : null}

      <nav aria-label={COPY.test.questions}>
        <ol className={styles.nav}>
          {positions.map((p, k) => (
            <li key={p}>
              <button
                type="button"
                className={styles.navButton}
                aria-current={p === current ? 'step' : undefined}
                data-answered={answered(p) ? 'yes' : 'no'}
                disabled={!reachable(p)}
                onClick={() => go(p)}
              >
                <span className={ui.srOnly}>{COPY.test.question(k + 1, positions.length)}</span>
                <span aria-hidden="true">{k + 1}</span>
                {answered(p) ? (
                  <span className={ui.srOnly}>{`, ${COPY.test.answered}`}</span>
                ) : null}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div className={styles.item} ref={itemRef}>
        <h2 id={QUESTION_ID} className={ui.h2} ref={questionRef} tabIndex={-1}>
          {COPY.test.question(index + 1, positions.length)}
        </h2>
        {halt === null ? (
          <ItemPane
            api={api}
            sessionToken={sessionToken}
            item={item}
            missing={missing}
            editable={editable}
            text={texts[current] ?? ''}
            choice={choices[current] ?? null}
            onText={onText}
            onChoose={onChoose}
            onRetry={() => {
              setItemFailed(null);
              setItemAttempt((n) => n + 1);
            }}
          />
        ) : null}
        <div className={ui.actions}>
          {section?.navigation === 'forward_only' ? null : (
            <button
              type="button"
              className={ui.secondary}
              onClick={() => go(prev)}
              disabled={!reachable(prev)}
            >
              {COPY.test.previous}
            </button>
          )}
          <button
            type="button"
            className={ui.secondary}
            onClick={() => go(next)}
            disabled={!reachable(next) || moving}
          >
            {COPY.test.next}
          </button>
        </div>
      </div>

      <div className={styles.submitArea}>
        {phase === 'confirm' ? (
          <div className={styles.confirm}>
            <h2 className={ui.h2}>{COPY.test.confirmTitle}</h2>
            <p className={ui.text}>{COPY.test.confirmBody}</p>
            <div className={ui.actions}>
              <button
                type="button"
                className={ui.button}
                onClick={() => void submit(false)}
                disabled={halt !== null}
              >
                {COPY.test.confirm}
              </button>
              <button type="button" className={ui.secondary} onClick={() => setPhase('working')}>
                {COPY.test.keepWorking}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className={ui.button}
            onClick={() => setPhase('confirm')}
            disabled={locked}
          >
            {COPY.test.submit}
          </button>
        )}
      </div>
    </section>
  );
}

export default Test;
