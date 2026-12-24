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
// M3b (specs/m3b-candidate-experience.md §3.4, §4.4): spoken answers (useSpoken.ts), the notes, the diary, the full-screen
// reminder, and extra time in the timer. A pause, a submit, a closing section and leaving a question end a running
// recording first and wait until its end is queued, so it goes out with everything before it. State holds kinds; the
// words are found while rendering, so a change of language changes the whole screen.
import type { Receipt } from '@trace/shared/contracts/candidate';
import { CONNECTIVITY_POLICY_V1 as POLICY } from '@trace/shared/connectivity-policy';
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  creditedSecondsOf,
  isOffline,
  isSuspendedView,
  isV2,
  isV3,
  type AnyItem,
  type AnyView,
  type ApiFailure,
  type CandidateApi,
  type SessionOver,
} from '../api';
import { attachTimed, RECOVER_AGAIN_MS } from '../attach';
import { retryAfterMs } from '../buffer/retry-after';
import type { Attached, Recover, StreamTail } from '../buffer/types';
import { leaveFullscreen } from '../fullscreen';
import { useCopy } from '../i18n/language';
import { useLeaveWarning } from '../leave-guard';
import { log } from '../log';
import type { ConsentProof } from '../media/consent';
import { clockGap, GAP_MS, pageNow } from '../page-clock';
import type { SessionBuffers } from '../session-buffers';
import { addLost, clearLost, updateSession } from '../session-store';
import type { SessionVoices } from '../session-voices';
import { QUESTION_ID } from '../Shell';
import { ErrorSummary, Status, StepHeading, ui } from '../ui';
import { VoiceItem, type Withdrawal } from '../voice/VoiceItem';
import { voiceCopy } from '../voice/copy';
import { remainingMs } from './clock';
import { testCopy } from './copy';
import { Diary } from './Diary';
import { InPlaceQuestion } from './InPlaceQuestion';
import { DEFAULT_MAX_CHARS, ItemPane, type Missing } from './ItemPane';
import { Nudge } from './Nudge';
import {
  createOutbox,
  OUTBOX,
  type AckInfo,
  type EndReason,
  type MomentBody,
  type Outbox,
} from './outbox';
import { NOTES_MAX_CHARS, Scratchpad } from './Scratchpad';
import { SectionBar } from './SectionBar';
import { SectionTimer } from './SectionTimer';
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
import { ExtraTime, Timer } from './Timer';
import { useNudge } from './useNudge';
import { TRANSITION, useSectionTransition } from './useSectionTransition';
import { isSpoken, useSpoken, type SpokenItem } from './useSpoken';

export { DEFAULT_MAX_CHARS };
const SUBMIT_RETRY_MS = 5_000;
/** The edge is asked about a section this long after its deadline on the server clock (the DO's reads close at once). */
const SECTION_DEADLINE_SLACK_MS = 250;
/** How often the page looks whether its clock and the device's have parted. */
const WATCH_GAP_MS = 500;
/** Item GETs per position after a 409 `out_of_order` (each after a successful flush). */
const ITEM_TRIES = 3;
/** The pause starts this long after the newest acknowledged event (A-6). */
const PAUSE_MS = POLICY.pauseAfterSeconds * 1_000;
/**
 * How far a piece of a recording or an item read may move the pause beyond the last acknowledged event. The edge counts every
 * request as a contact (A-1), but refuses edits by the last event it has (A-7): the rest of its tolerance is for late timers.
 */
const BESIDE_EVENTS_MS = (POLICY.pausedEditToleranceSeconds - 5) * 1_000;

export type TestEnd = SessionOver | 'network';

/** A stream that outlives its screen: its unacknowledged events, and what a carry has delivered of them. */
export type KeptStream = Pick<Outbox, 'streamId' | 'tail' | 'delivered'>;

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
  /**
   * Hears of every stream this screen opens. What the edge has not acknowledged of the last one can be read there when an error has
   * taken the screen away (SEC-A-1): a browser that refuses storage has it nowhere else.
   */
  onStream?(stream: KeptStream): void;
  /** The help panel is open (M3b B-25): the test tells the edge when it opens and closes, and closes it when it attaches. */
  helpOpen: boolean;
  /** Whether the candidate is about to withdraw: nothing is recorded by itself then (M3B-REV-3). */
  withdrawal?: Withdrawal;
  /** The candidate takes an unconfirmed withdrawal back (SR-M-1). */
  onGoOn?: (() => void) | undefined;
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
/** What the connection did last. */
type Line = { kind: 'none' | 'offline' | 'online' } | { kind: 'pausedFor'; minutes: number };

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
  consent,
  voices,
  helpOpen,
  withdrawal = 'none',
  onGoOn,
  refused = 0,
  onStream,
  onReceipt,
  onSuspended,
  onEnd,
}: TestProps) {
  const t = useCopy(testCopy);
  const say = useCopy(voiceCopy);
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
  /** How often a question did not come, in a row. */
  const itemTries = useRef(0);
  const itemTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** One timer at a time, whoever asked for it. */
  const askAgainIn = (ms: number) => {
    clearTimeout(itemTimer.current);
    itemTimer.current = setTimeout(() => setItemAttempt((n) => n + 1), ms);
  };
  /** The line is back, or the candidate pressed "Try again": the page no longer says that the question did not come. */
  const askAgainNow = () => {
    clearTimeout(itemTimer.current);
    setItemFailed(null);
    setItemAttempt((n) => n + 1);
  };
  useEffect(() => () => clearTimeout(itemTimer.current), []);
  const [clock, setClock] = useState({
    deadlineAtMs: Date.parse(initialView.deadlineAt),
    offsetMs,
  });
  const [phase, setPhase] = useState<Phase>('working');
  const [status, setStatus] = useState<Line>({ kind: 'none' });
  const [error, setError] = useState<'submitOffline' | null>(null);
  const [notes, setNotes] = useState(initialView.scratch ?? '');
  /** The question the candidate wants to go to while an answer is being recorded (§4.4). */
  const [leavingTo, setLeavingTo] = useState<number | null>(null);
  /** By position: how long the test was paused while that spoken question was on the screen. */
  const [givenBack, setGivenBack] = useState<Record<number, number>>({});
  const [fullscreen, setFullscreen] = useState(() => document.fullscreenElement !== null);
  /** Set by the timer at zero; the auto-submit runs from this component, after the outbox exists (SR-2). */
  const [timeUp, setTimeUp] = useState(false);
  /** Sections this screen treats as closed until the next view arrives (deadline passed, finished, 410). */
  const [closedHere, setClosedHere] = useState<ReadonlySet<string>>(() => new Set());
  /** The section whose time is over here, while the edge is asked whether it is. */
  const [askedAbout, setAskedAbout] = useState<string | null>(null);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const clockRef = useRef(clock);
  const saving = useSyncExternalStore(buffers.subscribe, buffers.status, () => null);
  const [notRestored, setNotRestored] = useState(refused > 0);
  const [halt, setHalt] = useState<Halt | null>(null);
  /** The same, for handlers that run before the next render. */
  const haltRef = useRef<Halt | null>(null);
  /** When the newest item that the edge answered was asked for. */
  const readAt = useRef(-Infinity);
  /** The newest acknowledged moment on this device's clock, and when the pause it leads to begins, server time. */
  const contact = useRef<{ mono: number; pausesAtMs: number } | null>(null);
  const pauseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const credited = useRef(creditedSecondsOf(initialView));
  /** From the newest view or ack. */
  const credit = useRef(creditOf(initialView));
  const itemRef = useRef<HTMLDivElement>(null);
  const questionRef = useRef<HTMLHeadingElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  /** The candidate has finished a section, and the next view shows where they go on. */
  const finished = useRef(false);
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

  /** An M3b event, on the latest stream: like a signal it waits there while none is open. */
  const emit = (event: MomentBody) => {
    if (!alive.current || done.current) return;
    streamRef.current?.moment(event);
    // The recording may leave the device only once the edge has its start (B-19).
    if (event.kind === 'voice.start') void streamRef.current?.flush();
  };
  const serverNowMs = () => pageNow() + clockRef.current.offsetMs;
  const shownItem = items[current];
  const spoken = useSpoken({
    active: isV3(initialView),
    voices,
    sessionToken,
    sessionId: initialView.sessionId,
    consent,
    attempts: isV3(initialView) ? initialView.voice : [],
    item: isSpoken(shownItem) ? shownItem : null,
    serverNowMs,
    deadlineMs: () => Math.min(section?.deadlineAtMs ?? Infinity, clockRef.current.deadlineAtMs),
    emit,
  });
  const nudge = useNudge({
    shown: view.nudgesShown,
    leaving: () => done.current || submitting.current !== null,
    emit,
  });

  const finish = (receipt: Receipt) => {
    if (done.current) return;
    done.current = true;
    streamRef.current?.stop();
    signalsRef.current?.dispose();
    leaveFullscreen();
    onReceipt(receipt, unsaved.current);
  };

  /** Before the question goes or is locked. What was kept a moment ago counts when a pause follows a lock. */
  const keepFocusPlace = () => {
    focusBack.current = focusPlaceIn(itemRef.current, currentRef.current) ?? focusBack.current;
  };
  const haltNow = (next: Halt | null) => {
    if (haltRef.current === null && next !== null) {
      void spoken.end('pause'); // M3a A-6: the question goes, and its recording ends with it
      keepFocusPlace();
    }
    haltRef.current = next;
    setHalt(next);
  };

  /** The edge has everything up to the moment `mono`. */
  const noteContact = (mono: number) => {
    contact.current = {
      mono,
      pausesAtMs: serverNowMs() - (performance.now() - mono) + PAUSE_MS,
    };
  };

  /** The last the edge heard of this page: its events, or a little later a piece of a recording or an item read. */
  const lastContact = () => {
    const c = contact.current;
    if (c === null) return null;
    const beside = Math.max(readAt.current, spoken.heardAt() ?? -Infinity) - c.mono;
    const later = Math.min(Math.max(0, beside), BESIDE_EVENTS_MS);
    return { mono: c.mono + later, pausesAtMs: c.pausesAtMs + later };
  };

  /**
   * Whether the test is halted, pausing it first if that is due (W2-11: only when the pause begins before the
   * deadline; else the time simply runs out). Asked wherever something is about to happen, since a timer may be late.
   */
  const halted = (): boolean => {
    if (haltRef.current !== null) return true;
    const c = lastContact();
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
    const c = lastContact();
    if (c === null) return;
    const left = c.mono + PAUSE_MS - performance.now();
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
        const listed = new Set(res.ok ? res.value.refusedSeqs : res.refusedSeqs);
        for (const e of batch.events) {
          if (!listed.has(e.seq)) continue;
          if (e.kind === 'answer.voice') spoken.refused(e.item, e.attempt);
          // Before the list below, which may name another page's recording at that place: none of this sound leaves (W3-1).
          if (e.kind === 'voice.start') spoken.startRefused(e.item, e.attempt);
        }
        // Also on a session that is on hold: its recordings may still be sent (B-20).
        if (res.ok && res.value.voice !== undefined) spoken.known(res.value.voice);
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
    // The end of a recording that the pause cut off belongs to the stream it was made on: it is carried with the rest.
    const ending = spoken.end('pause');
    if (ending !== null) await ending;
    if (!mayRun()) return;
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
        onRefusedStart: spoken.startRefused,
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

  /** `clockGap()` when the edge last told its time, and when it was last asked because of the gap. */
  const gap = useRef({ told: 0, asked: null as number | null });
  useEffect(() => {
    gap.current.told = clockGap();
  }, []);
  /**
   * The device slept, or its clock was set (SPEC-B-3). After a sleep this page's time is behind the edge's, so nothing ends by it;
   * the edge is asked at once, and once: without a connection the question waits like every event.
   */
  const watchGap = useEffectEvent(() => {
    const now = clockGap();
    const { told, asked } = gap.current;
    if (Math.abs(now - told) <= GAP_MS) return;
    if (asked !== null && Math.abs(now - asked) <= GAP_MS) return;
    if (halted() || outboxRef.current === null) return; // an attach tells the time
    gap.current.asked = now;
    void outboxRef.current.askTime();
  });
  useEffect(() => {
    const timer = setInterval(() => watchGap(), WATCH_GAP_MS);
    return () => clearInterval(timer);
  }, []);

  const acked = useEffectEvent((info: AckInfo) => {
    gap.current = { told: info.gapMs, asked: null };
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
  const heardOfVoice = useEffectEvent((info: AckInfo) => {
    if (info.voice !== undefined) spoken.known(info.voice);
  });
  const manifestRefused = useEffectEvent((item: number, attempt: number) =>
    spoken.refused(item, attempt),
  );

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
    gap.current = { told: clockGap(), asked: null };
    noteContact(nextSentAtMono);
    setTexts(textsOf(next));
    setChoices(choicesOf(next));
    setNotes(next.scratch ?? '');
    if (isV3(next)) spoken.known(next.voice);
    setClosedHere(new Set());
    setConfirmFinish(false);
    setItemFailed(null);
    setError(null);
    setView(next);
    setCurrent((c) =>
      positionAfter(layoutOf(next), c, servedOf(next, Object.keys(items).map(Number))),
    );
    // "Time is up" is over if time was given back (W2-11); a submit the candidate confirmed goes on (below).
    setTimeUp(remainingMs(nextClock.deadlineAtMs, nextOffsetMs, pageNow()) <= 0);
    const goesOn = confirmed.current;
    setPhase((p) => (goesOn ? 'submitting' : p === 'confirm' ? p : 'working'));
    const wasHalted = haltRef.current !== null;
    haltNow(null);
    const given = creditedSecondsOf(next) - credited.current;
    credited.current = creditedSecondsOf(next);
    credit.current = creditOf(next);
    if (given > 0) {
      setStatus({ kind: 'pausedFor', minutes: Math.max(1, Math.round(given / 60)) });
      // The time to prepare an answer stood still too.
      const at = currentRef.current;
      if (at !== null) setGivenBack((g) => ({ ...g, [at]: (g[at] ?? 0) + given * 1_000 }));
    } else setStatus((line) => (wasHalted || line.kind === 'offline' ? { kind: 'online' } : line));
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
    const ending = spoken.end('deadline');
    setClosedHere((s) => new Set(s).add(sectionId));
    if (ending === null) void transition();
    else void ending.then(transition);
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

  const streamOpened = useEffectEvent((stream: Outbox) => onStream?.(stream));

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
      notes: view.scratch ?? '',
      held: which === 'signals' ? held.filter((e) => e.kind !== 'section.finish') : held,
      buffer,
      on: {
        status(s) {
          setStatus({ kind: s });
          if (s === 'online') askAgainNow();
        },
        revert: (item, value) => {
          if ('text' in value) setTexts((t) => ({ ...t, [item]: value.text }));
          else setChoices((c) => ({ ...c, [item]: value.choice }));
        },
        revertNotes: setNotes,
        manifestRefused: (item, attempt) => manifestRefused(item, attempt),
        lost: (count) => editsLost(count),
        ack: (info) => {
          heardOfVoice(info);
          acked(info);
        },
        end: (reason) => streamEnded(reason),
      },
    });
    outboxRef.current = outbox;
    streamRef.current = outbox;
    streamOpened(outbox);
    watchPause();
    if (old !== null) void outbox.stored().then(() => buffer.dropStream(old.streamId));
    return () => {
      alive.current = false;
      clearTimeout(pauseTimer.current);
      outbox.stop();
      if (outboxRef.current === outbox) outboxRef.current = null;
    };
  }, [api, sessionToken, view, buffers]);

  // M3b B-25: the edge knows when help is open, so leaving the page for it can be told from other times. A page that attaches
  // says that it is closed: the one before it may have gone away with the panel open.
  const helpChanged = useEffectEvent((open: boolean) =>
    emit({ kind: open ? 'help.open' : 'help.close' }),
  );
  useEffect(() => helpChanged(helpOpen), [helpOpen]);

  useEffect(() => {
    currentRef.current = current;
    pasteAllowedRef.current =
      v2 && section?.state === 'open' && section.pasteRule === 'allowed_logged';
  }, [current, v2, section]);

  // The pause takes the question out of the page, and the end of a section locks it (LAST-3). Keyboard focus that was in it waits on
  // the question's heading, and goes back to the same field afterwards, unless the candidate moved it meanwhile.
  const isAway = halt !== null || askedAbout !== null;
  useEffect(() => {
    const place = focusBack.current;
    if (place === null) return;
    const heading = questionRef.current;
    if (isAway) return heading?.focus();
    focusBack.current = null;
    const active = document.activeElement;
    if (active !== null && active !== heading && active !== document.body) return;
    const field = fieldsOf(itemRef.current)[place.index];
    if (place.position !== currentRef.current || field?.tagName !== place.tag) return;
    field.focus();
    if (field instanceof HTMLTextAreaElement && place.selection !== null) {
      field.setSelectionRange(...place.selection);
    }
  }, [isAway]);

  // SPEC-B-4: "Yes" is gone with the finished section. The focus goes to the question that comes, unless the candidate moved it.
  useEffect(() => {
    if (!finished.current) return;
    finished.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body || barRef.current?.contains(active) === true)
      questionRef.current?.focus();
  }, [view]);

  /** The section whose end the edge is being asked about. */
  const endingSection = useRef<string | null>(null);
  /**
   * The section's time is over on this page. Only the edge knows whether it is (SPEC-B-1): it is asked first, and a recording goes
   * on until it has said so. The section is locked meanwhile (SPEC-N-1), and open again if time is left.
   */
  const sectionEnded = useEffectEvent(async (sectionId: string, deadlineAtMs: number) => {
    if (endingSection.current === sectionId) return;
    endingSection.current = sectionId;
    const stream = streamRef.current;
    /** W2-11: no section closes while the test is paused. After it, and after any other move, the next view tells. */
    const isOver = () =>
      !alive.current ||
      done.current ||
      streamOver.current ||
      streamRef.current !== stream ||
      outboxRef.current === null ||
      halted();
    keepFocusPlace();
    setAskedAbout(sectionId);
    setClosedHere((s) => new Set(s).add(sectionId));
    try {
      await sleep(SECTION_DEADLINE_SLACK_MS);
      while (!isOver()) {
        const submits = submitting.current !== null; // it may fail, and the candidate goes on
        const told = !submits && (await outboxRef.current?.askTime());
        if (isOver()) return;
        if (told === true) {
          if (serverNowMs() >= deadlineAtMs) return closeHere(sectionId);
          return setClosedHere((s) => new Set([...s].filter((id) => id !== sectionId)));
        }
        await sleep(TRANSITION.flushRetryMs);
      }
    } finally {
      if (endingSection.current === sectionId) endingSection.current = null;
      setAskedAbout((id) => (id === sectionId ? null : id));
    }
  });

  // A section deadline passing on the server-offset clock closes it here and moves on (the client clock never
  // decides a state: the edge's time and the next view do).
  useEffect(() => {
    const deadline = nextSectionDeadline(layout);
    if (deadline === null || halt !== null) return;
    const wait = Math.max(0, deadline - (pageNow() + clock.offsetMs));
    const timer = setTimeout(() => {
      const ended = layout.sections.find((s) => s.state === 'open' && s.deadlineAtMs === deadline);
      if (ended !== undefined) void sectionEnded(ended.id, deadline);
    }, wait);
    return () => clearTimeout(timer);
  }, [layout, clock.offsetMs, halt]);

  /** What a refused item says of the whole test: acts on it and answers true, or false when it is about this read only. */
  const testMovedOn = (res: ApiFailure, position: number): boolean => {
    const owner = layout.sectionOf.get(position);
    if (res.code === 'suspended') void startRecovery(null);
    // SR-3: an item is 410 once the deadline passed, while the session may still run (the grace is for saves). An
    // attach now would open a new stream and supersede this one; submitting ends the session and returns the receipt.
    else if (res.code === 'closed') void submit('closed');
    else if (res.code === 'superseded' || res.code === 'withdrawn') onEnd(res.code);
    else if (res.code === 'token_invalid' || res.code === 'token_expired') onEnd('invalid');
    // R5-20: the section closed (or the position was passed): move on, never retry this GET.
    else if (res.code === 'section_closed' && owner !== undefined) closeHere(owner.id);
    else return false;
    return true;
  };

  const itemRefused = useEffectEvent((res: ApiFailure, position: number) => {
    // Halted: the view that ends it asks again.
    if (haltRef.current !== null || testMovedOn(res, position)) return;
    if (res.status === 429) return askAgainIn(retryAfterMs(res.retryAfterSeconds ?? 2));
    setItemFailed(position);
    if (!isOffline(res) && res.status < 500) return;
    // M3B-REV-28: it comes by itself, like everything else that waits for the line.
    const waits = OUTBOX.backoffMs;
    askAgainIn(waits[Math.min(itemTries.current, waits.length - 1)] ?? 10_000);
    itemTries.current += 1;
  });

  const readItem: CandidateApi['item'] = async (...request) => {
    const sentAt = performance.now();
    const res = await api.item(...request);
    if (res.ok) readAt.current = Math.max(readAt.current, sentAt);
    return res;
  };
  /**
   * v2 (R5-45, R5-59 d): `afterSeq` is the highest enqueued seq; on 409 flush, then ask again. `retake`: only from the button
   * that asks for it (M3b W1-19).
   */
  const fetchItem = async (position: number, retake = false) => {
    const outbox = outboxRef.current;
    if (!v2) return readItem(sessionToken, position);
    if (outbox === null) return null;
    setAsked((a) => (a.has(position) ? a : new Set(a).add(position)));
    let afterSeq = outbox.enqueuedSeq();
    for (let attempt = 1; ; attempt += 1) {
      const res = await (retake
        ? readItem(sessionToken, position, afterSeq, true)
        : readItem(sessionToken, position, afterSeq));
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
        itemTries.current = 0;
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

  /**
   * The candidate asked for the one retake: another question takes the place of this one (B-17, B-18). Taking it closes a first
   * recording whose end the edge does not have (W1-20), so that goes before it.
   */
  const askRetake = async (position: number) => {
    if (halted()) return;
    spoken.setRetake(position, 'asking');
    const outbox = outboxRef.current;
    const waits = outbox
      ?.tail()
      .events.some((e) => e.kind === 'answer.voice' && e.item === position);
    if (waits === true && !(await outbox?.flush())) {
      if (alive.current && !done.current) spoken.setRetake(position, 'offline');
      return;
    }
    if (!alive.current || done.current) return;
    const res = await fetchItem(position, true);
    if (!alive.current || done.current) return;
    if (res?.ok === true) {
      spoken.setRetake(position, undefined);
      if (isSpoken(res.value) && res.value.attempt === 2) spoken.retaken(position);
      return setItems((m) => ({ ...m, [position]: res.value }));
    }
    if (res?.code === 'retake_unavailable') return spoken.setRetake(position, 'none');
    spoken.setRetake(position, 'offline');
    if (res !== null && haltRef.current === null) testMovedOn(res, position);
  };

  /** `clock`: this page's timer is at zero. `closed`: the edge said that the time is over. */
  const submit = async (why: 'confirmed' | 'clock' | 'closed') => {
    if (submitting.current !== null || done.current || halted()) return;
    if (outboxRef.current === null) return; // no stream yet: the caller runs again once it is (SR-2)
    let auto = why !== 'confirmed';
    submitting.current = auto ? 'auto' : 'manual';
    submitRun.current += 1;
    const run = submitRun.current;
    /** The screen is gone, or recovery took over (it decides what happens to this submit). */
    const isOver = () => !alive.current || done.current || submitRun.current !== run;
    const timeIsLeft = () => {
      const { deadlineAtMs, offsetMs: offset } = clockRef.current;
      return remainingMs(deadlineAtMs, offset, pageNow()) > 0;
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
    if (!auto) {
      unsaved.current = 0;
      clearLost(sessionToken);
      setNotRestored(false);
    }
    setError(null);
    setPhase(auto ? 'timeup' : 'submitting');
    signalsRef.current?.flush();
    // This page's clock ends no recording: the edge is asked first (SPEC-B-1).
    if (why !== 'clock') await spoken.end('deadline');
    if (isOver()) return;
    for (;;) {
      const outbox = outboxRef.current;
      if (outbox === null) {
        submitting.current = null;
        return;
      }
      let flushed = await (auto ? outbox.askTime() : outbox.flush());
      if (isOver()) return;
      if (flushed && !(timeIsLeft() && why === 'clock')) {
        const ending = spoken.end('deadline');
        if (ending !== null) {
          await ending;
          if (isOver()) return;
          flushed = await outbox.flush(); // its end goes out before the submit
          if (isOver()) return;
        }
      }
      if (flushed) {
        // Only the edge's clock ends a test: this device's may have been set right, or wrong, while the page was open. That
        // answer brought the time that is left. A submit the candidate confirmed goes on, unless edits were lost since.
        if (timeIsLeft() && (why === 'clock' || unsaved.current > 0)) return backToWork();
        // W2-18: edits were lost since the candidate confirmed, perhaps in the batch this flush just sent (FX-8).
        if (!auto && unsaved.current > 0) goOnByItself();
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
          setError('submitOffline');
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
    if (timeUp) void submit('clock');
    else if (confirmed.current) void submit('confirmed');
  });
  useEffect(() => {
    goOnSubmitting();
  }, [timeUp, view]);

  const { positions } = layout;
  const index = positions.indexOf(current);
  const item = shownItem;
  const locked = phase === 'submitting' || phase === 'timeup' || moving || halt !== null;
  const editable = !locked && (!v2 || isEditable(layout, current, passed));
  const answered = (p: number) =>
    (texts[p] ?? '') !== '' || (choices[p] ?? null) !== null || spoken.answered(p);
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

  const onNotes = (value: string) => {
    if (locked || halted()) return;
    if (outboxRef.current?.notes(value, NOTES_MAX_CHARS) === true) setNotes(value);
  };

  const go = (position: number | undefined) => {
    if (!reachable(position) || halted()) return;
    if (spoken.running) setLeavingTo(position);
    else setCurrent(position);
  };
  /** The candidate goes on although the recording runs: it ends here, and the next question comes after its end is queued. */
  const leaveRecording = async (position: number) => {
    setLeavingTo(null);
    await spoken.end('stop');
    if (alive.current && !done.current && !halted()) setCurrent(position);
  };

  /** R5-59 e: `section.finish` is queued on this stream, then the screen moves on. */
  const finishSection = async () => {
    if (section === undefined || locked || halted()) return;
    const ending = spoken.end('stop');
    if (ending !== null) await ending;
    const outbox = outboxRef.current;
    if (outbox === null || !alive.current || done.current || halted()) return;
    outbox.finish(section.id);
    finished.current = true;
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
  const isOfflineNow = status.kind === 'offline';
  /** The device has what was typed and what was said. */
  const isSaved = saving === 'saving' && spoken.kept;
  const lostLine = t(halt?.creditable === true ? 'test.paused' : 'test.connectionLost');
  const statusLine = ((): string => {
    if (halt?.kind === 'paused') return isSaved ? `${lostLine} ${t('test.savedHere')}` : lostLine;
    if (halt?.kind === 'recovering') return t('test.reconnecting');
    if (phase === 'timeup') return t('test.timeUp');
    if (phase === 'submitting') return t('test.submitting');
    if (moving) return t('test.moving');
    switch (status.kind) {
      case 'offline':
        return t(isSaved ? 'test.offline' : 'test.offlineNotSaving');
      case 'online':
        return t('test.backOnline');
      case 'pausedFor':
        return t('test.pausedFor', { n: status.minutes });
      default:
        return '';
    }
  })();
  const errorLine =
    error === null ? null : t(isSaved ? 'test.submitOffline' : 'test.submitOfflineNotSaving');
  // A reload while offline would leave the browser's error page and, after two minutes, cost a new code (M3A-REV-21); one while
  // an answer is being recorded would cut that answer off.
  useLeaveWarning(halt?.kind === 'paused' || isOfflineNow || spoken.running);
  /** W2-10: nothing newer than what the edge has is safe on this device. */
  const notSaving =
    saving === 'off' ||
    saving === 'full' ||
    ((saving === 'waiting' || !spoken.kept) && (halt !== null || isOfflineNow));

  // B-37: a spoken question's time runs from its serve, so its heading takes the focus then.
  const servedNow = isSpoken(item) ? `${item.position}/${item.attempt}` : null;
  useEffect(() => {
    if (servedNow !== null) questionRef.current?.focus();
  }, [servedNow]);

  const voiceOf = (question: SpokenItem) => {
    const { position, attempt } = question;
    if (spoken.ready === undefined) return <p className={ui.text}>{t('test.loadingItem')}</p>;
    if (spoken.ready === null)
      return (
        <>
          <ErrorSummary message={say('voice.notReady')} />
          <button type="button" className={ui.secondary} onClick={spoken.tryAgain}>
            {t('test.retry')}
          </button>
        </>
      );
    return (
      <VoiceItem
        key={`${position}/${attempt}`}
        prepSeconds={question.prepSeconds}
        maxAnswerSeconds={question.maxAnswerSeconds}
        servedAtMs={Date.parse(question.servedAt)}
        offsetMs={clock.offsetMs}
        givenBackMs={givenBack[position] ?? 0}
        record={(onPhase) => {
          if (halted()) return null; // the pause was due, though its timer is late
          setLeavingTo(null);
          return spoken.record(question, onPhase);
        }}
        status={spoken.status}
        retake={
          spoken.offer === null || !editable
            ? null
            : { ...spoken.offer, ask: () => void askRetake(position) }
        }
        onSkip={() => {
          if (!editable || halted()) return;
          const why = view.accommodationFlags?.micMonitoringOff === true;
          emit({
            kind: 'voice.skip',
            item: position,
            n: question.nonce,
            reason: why ? 'accommodation' : 'mic_unavailable',
          });
          spoken.skip(position, attempt);
        }}
        disabled={!editable}
        withdrawal={withdrawal}
        onGoOn={onGoOn}
      />
    );
  };

  return (
    <section className={styles.test}>
      <StepHeading>{view.title}</StepHeading>
      <div className={styles.times}>
        <Timer
          deadlineAtMs={clock.deadlineAtMs}
          offsetMs={clock.offsetMs}
          standsAtMs={halt === null || halt.runs === true ? null : halt.standsAtMs}
          onExpire={() => {
            if (!halted()) setTimeUp(true);
          }}
        />
        {v2 && section?.state === 'open' && section.deadlineAtMs !== undefined ? (
          <SectionTimer
            key={section.id}
            deadlineAtMs={section.deadlineAtMs}
            testDeadlineAtMs={clock.deadlineAtMs}
            offsetMs={clock.offsetMs}
            standsAtMs={halt?.standsAtMs ?? null}
          />
        ) : null}
      </div>
      <ExtraTime extraSeconds={view.extraTimeSeconds} />
      <Status message={statusLine} />
      <Status message={notSaving ? t('test.keepOpen') : ''} />
      <Status message={notRestored ? t('test.notRestored') : ''} />
      <ErrorSummary message={errorLine} />
      {/* Always there: a region that comes together with its words may not be read out (M3B-REV-23). */}
      <div role="status" data-says="nudge">
        {nudge.open ? <Nudge onReturn={backToFullscreen} onClose={nudge.close} /> : null}
      </div>
      {!fullscreen &&
      !nudge.open &&
      typeof document.documentElement.requestFullscreen === 'function' ? (
        <div className={ui.actions}>
          <button type="button" className={ui.secondary} onClick={backToFullscreen}>
            {t('test.fullscreen')}
          </button>
        </div>
      ) : null}

      {!isV2(view) && view.pasteBlocked ? (
        <ul className={ui.list}>
          <li>{t('test.pasteOffInTest')}</li>
        </ul>
      ) : null}

      {v2 && section !== undefined ? (
        <SectionBar
          ref={barRef}
          section={section}
          isAsked={section.id === askedAbout}
          of={layout.sections.length}
          canFinish={layout.sections.length > 1 && !locked}
          confirming={confirmFinish}
          onAsk={() => setConfirmFinish(true)}
          onConfirm={() => void finishSection()}
          onCancel={() => setConfirmFinish(false)}
        />
      ) : null}

      <nav aria-label={t('test.questions')}>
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
                <span className={ui.srOnly}>
                  {t('test.question', { n: k + 1, of: positions.length })}
                </span>
                <span aria-hidden="true">{k + 1}</span>
                {answered(p) ? (
                  <span className={ui.srOnly}>{`, ${t('test.answered')}`}</span>
                ) : null}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div className={styles.item} ref={itemRef}>
        <h2 id={QUESTION_ID} className={ui.h2} ref={questionRef} tabIndex={-1}>
          {t('test.question', { n: index + 1, of: positions.length })}
        </h2>
        {halt === null ? (
          <ItemPane
            api={api}
            sessionToken={sessionToken}
            item={item}
            missing={missing}
            editable={editable}
            lang={view.language}
            voice={isSpoken(item) ? voiceOf(item) : null}
            text={texts[current] ?? ''}
            choice={choices[current] ?? null}
            onText={onText}
            onChoose={onChoose}
            onRetry={askAgainNow}
          />
        ) : null}
        {leavingTo !== null && spoken.running ? (
          <div role="group" aria-labelledby="leaving" className={styles.confirm}>
            <h3 id="leaving" className={ui.h2}>
              {t('test.recording.title')}
            </h3>
            <p className={ui.text}>{t('test.recording.body')}</p>
            <div className={ui.actions}>
              <button
                type="button"
                className={ui.button}
                onClick={() => void leaveRecording(leavingTo)}
              >
                {t('test.recording.leave')}
              </button>
              <button type="button" className={ui.secondary} onClick={() => setLeavingTo(null)}>
                {t('test.recording.stay')}
              </button>
            </div>
          </div>
        ) : null}
        <div className={ui.actions}>
          {section?.navigation === 'forward_only' ? null : (
            <button
              type="button"
              className={ui.secondary}
              onClick={() => go(prev)}
              disabled={!reachable(prev)}
            >
              {t('test.previous')}
            </button>
          )}
          <button
            type="button"
            className={ui.secondary}
            onClick={() => go(next)}
            disabled={!reachable(next) || moving}
          >
            {t('test.next')}
          </button>
        </div>
      </div>

      <div className={styles.tools}>
        <Scratchpad value={notes} disabled={locked} onChange={onNotes} />
        <Diary onEntry={(entry) => emit({ kind: 'diary.entry', entry })} />
      </div>

      <div className={styles.submitArea}>
        <InPlaceQuestion
          words={{
            ask: t('test.submit'),
            title: t('test.confirmTitle'),
            body: t('test.confirmBody'),
            yes: t('test.confirm'),
            no: t('test.keepWorking'),
          }}
          asking={phase === 'confirm'}
          disabled={locked}
          waits={halt !== null}
          main
          onAsk={() => setPhase('confirm')}
          onYes={() => void submit('confirmed')}
          onNo={() => setPhase('working')}
        />
      </div>
    </section>
  );
}

export default Test;
