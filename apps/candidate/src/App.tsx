// The candidate app (specs/d1-demo-slice.md §4.1, §4.7): a useReducer step machine from the link to the receipt.
// No router, no camera before consent (the photo step and its camera module are a chunk of their own, loaded only after the
// consent call succeeded; so are the test and its recorder), no third-party telemetry and no error reporting (rule 8, build-notes Q17). A stored
// session token is attached once on load (a reload restores answers and the timer, AT-D36); the guard keeps a React
// StrictMode double effect from attaching twice (two attaches would supersede each other).
// M2 (specs/m2-scheduling-invites.md §6.5, §6.6): a drive invitation's schedule screens, "Can’t make this time?"
// (every phase but `closed`, lead decision g) and the self-reschedule, whose portal token stays inside that screen.
// M3a (specs/m3a-session-authority.md §7): every way into the test goes through recovery, which first carries what an
// earlier page left on this device; a suspended session shows its own screen; the device's store goes at the receipt.
// W2-17 (rule 5): a link never opens another link's session. `App` watches the address bar and gives every link a
// flow of its own; the flow before it is unmounted, which stops its requests and timers and keeps its store. FX-4: before
// the test a damaged link ends the flow too; from the test on it only leaves the address bar.
// M3b (specs/m3b-candidate-experience.md §3.1): the device check, the rules with the declaration, a waiting extra-time request,
// the photo, then the test. The app sends the start and routes every answer; a step only says what the candidate chose. A
// withdrawal ends everything here at once (`toWithdrawn`).
// What a test can need between Start and the receipt is on the device before the start is sent (parts.ts): a line that goes away, or a
// release that takes the old files away, never takes a running test with it. A part that fails says so in its own place (PartOf.tsx).
import type {
  AccommodationsReq,
  DeviceCheckSummary,
  Receipt,
  SessionStartAnswer,
  VoiceView,
  WithdrawRes,
} from '@trace/shared/contracts/candidate';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { flushSync } from 'react-dom';
import { createApi, isOffline, isV3, sessionOver, type ApiFailure, type ApiResult } from './api';
import { attachTimed, RECOVER_AGAIN_MS } from './attach';
import { EMPTY_BOOT, linkHashOf, loadAnewWith, takeLink, type Boot } from './boot';
import { sendLastWords } from './buffer/last-words';
import { heldEdits } from './buffer/recover';
import { isEdit } from './buffer/seal';
import type { Attached } from './buffer/types';
import {
  initialState,
  NO_PHOTO,
  offersStatus,
  offsetOf,
  reducer,
  withdrawalPath,
  type PhotoChoice,
  type Step,
  type StepName,
  type UnavailableWhy,
} from './flow';
import { askFullscreen, leaveFullscreen } from './fullscreen';
import { cameraAllowed, deviceUses, startsTheTest } from './media/accommodations';
import { refusalOf, type Problem } from './refusal';
import { useLeaveWarning } from './leave-guard';
import { log } from './log';
import { RescheduledStep, RescheduleStep } from './reschedule/RescheduleStep';
import { ScheduleStep } from './schedule/ScheduleStep';
import { createSessionBuffers } from './session-buffers';
import { createSessionVoices } from './session-voices';
import { commonCopy } from './i18n/common';
import { useCopy } from './i18n/language';
import { LanguageProvider } from './i18n/LanguageProvider';
import { Shell } from './Shell';
import { pageNow } from './page-clock';
import { PartOf } from './PartOf';
import { keepLoading, loadAll, partsOfATest } from './parts';
import { SESSION_DEPS, type SessionDeps } from './session-deps';
import {
  addLost,
  barRecording,
  clearSession,
  loadSession,
  lostOf,
  recordingIsBarred,
  saveSession,
  updateSession,
  watchSeen,
} from './session-store';
import { AgeStep } from './steps/AgeStep';
import {
  dropConsent,
  proofFromConsent,
  proofFromLobby,
  proofFromSession,
  switchCameraOff,
  type ConsentProof,
} from './media/consent';
import { ConsentStep } from './steps/ConsentStep';
import { BlockedStep, ErrorStep, ResolvingStep, UnavailableStep } from './steps/Message';
import { OtpStep } from './steps/OtpStep';
import { ExtraTimeStep } from './steps/ExtraTimeStep';
import { HeldStep } from './steps/HeldStep';
import { RulesStep } from './steps/RulesStep';
import { SubmittedStep } from './steps/SubmittedStep';
import { SuspendedStep } from './steps/SuspendedStep';
import { allArrived, UploadLine } from './steps/UploadLine';
import { WithdrawnStep } from './steps/WithdrawnStep';
import type { WithdrawEntry } from './help/HelpPanel';
import type { KeptStream, TestEnd } from './test/Test';
import type { VoiceUpload } from './voice/types';
import type { Withdrawal } from './voice/VoiceItem';
import { withdrawOutcome, type WithdrawOutcome } from './withdraw';
import { ui } from './ui';

/** The wait after a link-route 429 without a usable Retry-After: the edge limiter's 10 s period. */
const RATE_LIMIT_WAIT_SECONDS = 10;
/** The longest wait honoured, so a proxy's large Retry-After cannot keep "Try again" disabled for long. */
const RATE_LIMIT_MAX_WAIT_SECONDS = 60;

/** Every step from the consent to the end of the test: what the test needs is loaded, and until it is, loaded again. */
const LOADS_THE_TEST: readonly StepName[] = ['deviceCheck', 'rules', 'extraTime', 'photo', 'test'];

/** When a start was sent and answered, for the server-clock offset and the stream's first contact (W2-11). */
interface StartTimes {
  sentAt: number;
  receivedAt: number;
  sentAtMono: number;
}

/**
 * What a damaged link that arrives does to the running flow (FX-4): it ends it, it waits until the session that is being
 * opened is on the screen or gone, or it does nothing.
 */
type OnDamaged = 'end' | 'wait' | 'nothing';

/** By the step on the screen; null: whoever is opening something has said it. */
const onDamagedIn = (step: Step): OnDamaged | null => {
  switch (step.name) {
    case 'test':
    case 'submitted':
    case 'suspended':
    case 'withdrawn':
    case 'blocked':
      // Nothing can be started or changed from the screens after the test, and a candidate may still need the receipt
      // (W2-17). A blocked candidate stays blocked (rule 9).
      return 'nothing';
    case 'resolving':
      return step.restoring === true ? 'wait' : null;
    case 'error':
      // Also when the page could try a stored session again: nobody knows whose link it was.
      return step.why === 'superseded' ? 'nothing' : 'end';
    default:
      return 'end';
  }
};

/** What a link that arrives during a test has to know of it. */
interface RunningTest {
  /**
   * Brings what is only in the memory of the page to the edge. What it could not bring is told by the next page (`goes`), or is still
   * here, because "Try again" may carry it (`stays`). What the edge refused is counted in both.
   */
  saveWords(): Promise<{ goes(): void; stays(): void }>;
}

type SendWithdrawal = () => Promise<ApiResult<WithdrawRes>>;

const NOTHING: VoiceUpload = { kind: 'none' };
const NOTHING_TO_SEND = () => NOTHING;
const NO_WORDS = { goes: () => undefined, stays: () => undefined };
const NEVER = () => () => undefined;
const NO_PRACTICE = async () => null;

interface AppProps {
  boot?: Boot;
  /** The encrypted buffer and recovery (M3a); tests pass fakes. */
  deps?: SessionDeps;
}

export function App({ boot = EMPTY_BOOT, deps = SESSION_DEPS }: AppProps) {
  /** What the running flow started from; `run` tells it from the one before. */
  const [flow, setFlow] = useState({ boot, run: 0 });
  /** The newest link taken from the address bar, by number: an older one still being compared gives way. */
  const taken = useRef(0);
  const stale = useRef(false);

  /** The page came back from the browser's memory: it shows nothing and is loading again. */
  const [gone, setGone] = useState(false);
  /** Whether the running flow has ended on a screen that sends the candidate back to their link. */
  const needsLink = useRef(false);
  const onDamaged = useRef<OnDamaged>('end');
  /** The flow's test, while it is the step on the screen. */
  const running = useRef<RunningTest | null>(null);
  /** A damaged link came while a session was being opened. */
  const damaged = useRef(false);

  const startFlow = useCallback((link: Pick<Boot, 'linkToken' | 'badLink'>) => {
    onDamaged.current = 'end';
    damaged.current = false;
    dropConsent(); // the next candidate's consent is their own (rule 5, M3b B-22)
    setFlow((f) => ({ boot: { ...f.boot, ...link, stored: null }, run: f.run + 1 }));
  }, []);
  const endFlow = useCallback(() => {
    taken.current += 1;
    startFlow({ linkToken: null, badLink: true });
  }, [startFlow]);
  const onDamagedNow = useCallback(
    (now: OnDamaged) => {
      onDamaged.current = now;
      if (now === 'wait') return;
      if (damaged.current && now === 'end') endFlow();
      damaged.current = false;
    },
    [endFlow],
  );

  const linkArrived = useEffectEvent(async () => {
    const { linkToken, badLink } = takeLink();
    if (badLink) {
      if (onDamaged.current === 'end') endFlow();
      else damaged.current = onDamaged.current === 'wait';
    }
    if (linkToken === null) return;
    damaged.current = false;
    // Our words sent the candidate here: the link has to do more than change the fragment (SPEC-A-2). A test that runs is not loaded
    // anew for its help or another part beside it (SPEC-N-3), nor one that is just being opened (LAST-2).
    const inTest = running.current;
    const isTest = inTest !== null || onDamaged.current === 'wait';
    const needed = isTest ? [deps.parts.Test] : Object.values(deps.parts);
    const isHurt = () => needed.some((part) => part.isHurt());
    if (isHurt()) {
      taken.current += 1;
      const mine = taken.current;
      const words = await inTest?.saveWords();
      // A newer link has taken over, or the candidate has brought the test back meanwhile.
      if (taken.current !== mine || !isHurt()) words?.stays();
      if (taken.current !== mine) return;
      if (isHurt()) {
        words?.goes();
        if (loadAnewWith(linkToken)) return;
      }
    }
    // The same link changes nothing, except where the screen asks for it.
    if (linkToken === flow.boot.linkToken && !needsLink.current) return;
    taken.current += 1;
    const mine = taken.current;
    if (flow.boot.linkToken === null && !needsLink.current) {
      // This page was reloaded without a link: its session knows which one it belongs to.
      const known = loadSession()?.linkHash;
      const same = known !== undefined && known === (await linkHashOf(linkToken));
      if (same || taken.current !== mine) return;
    }
    startFlow({ linkToken, badLink: false });
  });
  useEffect(() => {
    const listener = () => void linkArrived();
    globalThis.addEventListener('hashchange', listener);
    return () => globalThis.removeEventListener('hashchange', listener);
  }, []);

  // W2-17: "Back" may restore a whole page from memory, with its candidate's answers and token, after someone else used
  // the tab. The storage of the tab decides again whose session it is, as on any load.
  useEffect(() => {
    const listener = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setGone(true);
      globalThis.location.reload();
    };
    globalThis.addEventListener('pageshow', listener);
    return () => globalThis.removeEventListener('pageshow', listener);
  }, []);

  // M3b W1-8: before the listener above reloads a restored page, this one has already stopped counting it as open.
  useEffect(() => watchSeen(), []);

  useEffect(() => {
    if (stale.current) return;
    stale.current = true;
    // W2-12, M3b B-14: only stores with nothing from the last 6 h
    void deps.deleteStaleStores(loadSession()?.view.sessionId ?? null);
  }, [deps]);

  const onTest = useCallback((test: RunningTest | null) => {
    running.current = test;
  }, []);
  const onNeedsLink = useCallback((needs: boolean) => {
    needsLink.current = needs;
  }, []);

  if (gone) return null;
  return (
    <LanguageProvider>
      <Flow
        key={flow.run}
        boot={flow.boot}
        deps={deps}
        onNeedsLink={onNeedsLink}
        onDamagedNow={onDamagedNow}
        onTest={onTest}
      />
    </LanguageProvider>
  );
}

/** One link (or one stored session) from the first screen to the last. */
function Flow({
  boot,
  deps,
  onNeedsLink,
  onDamagedNow,
  onTest,
}: Required<AppProps> & {
  onNeedsLink: (needs: boolean) => void;
  onDamagedNow: (now: OnDamaged) => void;
  onTest: (test: RunningTest | null) => void;
}) {
  const [state, dispatch] = useReducer(reducer, boot, initialState);
  const api = useMemo(() => (boot.origin === null ? null : createApi(boot.origin)), [boot.origin]);
  const buffers = useMemo(
    () => (api === null ? null : createSessionBuffers(deps.openBuffer, api)),
    [api, deps],
  );
  /** Made from the server's answers only (M3b B-22): without it no screen can open the camera. */
  const [consent, setConsent] = useState<ConsentProof | null>(null);
  const started = useRef(false);
  const alive = useRef(false);
  /** After "Withdraw" nothing records (FIX-3): the same as `holds` below, for what is under way when the button is pressed. */
  const holdsNow = useRef(false);
  /** How often "Withdraw" was pressed: a start that began before a press is not sent after it. */
  const presses = useRef(0);
  /** The session that this flow has stored, also before its test is on the screen. */
  const stored = useRef<string | null>(null);
  /** A kickoff is under way: two at once would attach twice, and the streams would supersede each other. */
  const opening = useRef(false);
  /** The hash of this flow's link, computed once. */
  const linkHash = useRef<Promise<string | undefined> | null>(null);
  const voices = useMemo(
    () =>
      api === null
        ? null
        : createSessionVoices(deps.openVoice, api, (mayRun) =>
            keepLoading([deps.parts['session-voice']], mayRun),
          ),
    [api, deps],
  );
  const { step, lobbyToken, schedule, lobby, device } = state;
  const { parts } = deps;
  /** What this test can need. Whether it has spoken answers the login says, and after a reload the session; unknown: it may. */
  const voice = lobby?.uses.voice ?? (step.name === 'test' ? isV3(step.view) : true);
  const needed = useMemo(() => partsOfATest(parts, voice), [parts, voice]);
  // Never before the consent (B-22): the recorder comes with the test. Only the code: nothing opens a device by it.
  const loads = consent !== null && LOADS_THE_TEST.includes(step.name);
  useEffect(() => {
    if (!loads) return;
    let here = true;
    void keepLoading(needed, () => here);
    return () => {
      here = false;
    };
  }, [loads, needed]);

  /** The last session this flow knew: its stores go when the candidate withdraws, also when they are not open any more. */
  const sessionId = useRef<string | null>(null);

  /** The last stream of the test screen: its words that the edge does not have yet, also after an error took the screen away. */
  const lastStream = useRef<{
    sessionToken: string;
    stream: KeptStream;
    /** The device keeps them too. */
    onDevice: boolean;
  } | null>(null);
  /**
   * A broken test left words that only this page has. The browser asks before the page goes: a reload would drop them without a
   * word (M3B-REV-22). "Try again" and a link take them to the edge. Where this login is over, staying would save nothing.
   */
  const [holdsWords, setHoldsWords] = useState(false);
  const mayBring =
    step.name === 'test' ||
    step.name === 'resolving' ||
    (step.name === 'error' && step.why === 'network');
  useLeaveWarning(holdsWords && mayBring);
  const saveWords = useCallback(async () => {
    const last = lastStream.current;
    if (api === null || last === null || last.onDevice) return NO_WORDS;
    flushSync(() => setHoldsWords(false)); // the page is about to go by itself, and nobody is to be asked then
    const { refused, left } = await sendLastWords(api, last.sessionToken, last.stream);
    const count = (lost: number) => {
      if (lost > 0) addLost(last.sessionToken, lost);
    };
    return {
      goes() {
        lastStream.current = null; // told once
        count(refused + left());
      },
      stays() {
        count(refused);
        if (lastStream.current === last) setHoldsWords(left() > 0);
      },
    };
  }, [api]);
  const testIsHere = step.name === 'test';
  useEffect(() => {
    if (!testIsHere) return;
    onTest({ saveWords });
    return () => onTest(null);
  }, [onTest, saveWords, testIsHere]);

  /** The session takes nothing more: no camera and no microphone, open or still asked for (B-20, B-22). */
  const mediaEnds = useCallback(() => {
    dropConsent();
    setConsent(null);
  }, []);
  const toReceipt = useCallback(
    (receipt: Receipt, refused = 0) => {
      mediaEnds();
      void buffers?.wipe(); // W2-12
      dispatch({ type: 'receipt', receipt, refused });
    },
    [buffers, mediaEnds],
  );
  const toSuspended = useCallback(
    (refused = 0) => {
      mediaEnds();
      buffers?.close();
      dispatch({ type: 'suspended', refused });
    },
    [buffers, mediaEnds],
  );
  /** Nobody takes or can open what this device still holds of the recordings of a session. */
  const dropVoice = useCallback(
    async (id: string) => {
      const drop = async () => {
        await deps.deleteVoice(id);
        return true;
      };
      const dropped = await drop().catch(() => false);
      // Its code may come late. A page that is closed before that leaves them to the purge (buffer/stale.ts).
      if (dropped || !(await keepLoading([deps.parts.purge], () => alive.current))) return;
      await drop().catch(() => false);
    },
    [deps],
  );
  /** What this device holds of the withdrawn session goes, and nothing of anybody else's. An unknown one: the purge. */
  const wipeWithdrawn = useCallback(async () => {
    const id = sessionId.current;
    await Promise.all([voices?.wipe(id), id === null ? null : buffers?.wipeSession(id)]);
    if (id !== null) await dropVoice(id);
  }, [buffers, dropVoice, voices]);
  /**
   * The candidate withdrew, here or on another page (B-27): every camera and microphone track stops, the consent proof is
   * worthless, and what this device holds of the session goes.
   */
  const toWithdrawn = useCallback(
    (pending: boolean) => {
      if (!alive.current) return; // the next candidate has the page: their proof and their session are not touched (rule 5)
      mediaEnds();
      leaveFullscreen();
      lastStream.current = null;
      void wipeWithdrawn();
      clearSession();
      dispatch({ type: 'withdrawn', pending });
    },
    [mediaEnds, wipeWithdrawn],
  );
  /** This page can go on with its session no more. */
  const sessionEnds = useCallback(
    (why: TestEnd, sessionToken: string, retry = false) => {
      if (why === 'withdrawn') return toWithdrawn(false);
      mediaEnds();
      buffers?.close();
      voices?.close();
      if (why === 'invalid') clearSession(sessionToken);
      dispatch({ type: 'error', why, retry });
    },
    [buffers, mediaEnds, toWithdrawn, voices],
  );
  /** An error took the test screen away: nothing may go on behind it. "Try again" opens the session anew, as a reload does. */
  const testBroken = useCallback(() => {
    mediaEnds();
    const last = lastStream.current;
    if (last !== null) {
      last.onDevice = buffers?.status() === 'saving';
      setHoldsWords(!last.onDevice && last.stream.tail().events.some(isEdit));
    }
    buffers?.close();
    voices?.close();
  }, [buffers, mediaEnds, voices]);
  /** A refused lobby call: the app moves on and answers null, or the step shows the problem. */
  const refuse = useCallback(
    (failure: ApiFailure): Problem | null => {
      const out = refusalOf(failure);
      if ('problem' in out) return out.problem;
      if (out.go.type === 'withdrawn') toWithdrawn(out.go.pending);
      else dispatch(out.go);
      return null;
    },
    [toWithdrawn],
  );

  /**
   * From an answered start or attach to the next screen (M3a W2-8): what older streams still hold on this device is
   * carried before anyone types. `attached` null: a tail grant, which learns the session by attaching (W2-12).
   */
  const enter = useCallback(
    async (sessionToken: string, attached: Attached | null) => {
      if (api === null || buffers === null || voices === null) return;
      // Whatever screen comes next: after a reload only this answer knows whom to ask for help (W0-21).
      const contact = attached?.answer.view.support;
      if (contact !== undefined) dispatch({ type: 'support', support: contact });
      /** What recovery hears of the recordings. They are opened after it, and an older list never replaces a newer one. */
      let listed: readonly VoiceView[] | undefined;
      const notBegun: [position: number, attempt: number][] = [];
      /**
       * A v3 session's recordings that are still here go on being sent, in the test and after it (B-20, B-21): those the edge
       * lists, and none whose start it did not take (rule 8). `newest`: the last list there was; the test screen brings later ones.
       * If their code is missing they are opened when it comes, whatever is on the screen by then.
       */
      const sendVoice = (id: string, newest: readonly VoiceView[] | undefined) =>
        voices.openAtLast({
          sessionToken,
          sessionId: id,
          bufferKey: attached?.answer.bufferKey,
          notBegun,
          known: newest,
        });
      const kept =
        lastStream.current?.sessionToken === sessionToken ? lastStream.current.stream : null;
      const buffer = (id: string) => {
        sessionId.current = id;
        return buffers.open(sessionToken, id);
      };
      const recover = (first: Attached | null) =>
        deps.recover({
          api: {
            attach: api.attach,
            async events(token, batch) {
              const res = await api.events(token, batch);
              if (res.ok) listed = res.value.voice ?? listed;
              const counted = res.ok ? res.value.ackStreamId : res.streamId;
              const upTo = res.ok ? res.value.ackSeq : res.ackSeq;
              const { origin } = batch;
              if (kept !== null && origin?.streamId === kept.streamId && upTo !== undefined)
                if ((counted ?? kept.streamId) === kept.streamId) kept.delivered(upTo);
              return res;
            },
          },
          sessionToken,
          attached: first,
          buffer,
          memory: kept === null ? [] : [kept.tail()],
          mayRun: () => alive.current,
          onCarrying: () => dispatch({ type: 'restoring' }),
          onLost: (count) => addLost(sessionToken, count),
          onRefusedStart: (...place) => notBegun.push(place),
        });
      const before = lostOf(sessionToken); // told by an earlier page, until a submit is confirmed (FX-7)
      let out = await recover(attached);
      let lost = before + out.refused;
      // The session's clock may be running: it starts again by itself, never by a click.
      while (alive.current && out.kind === 'end' && out.why === 'network') {
        await new Promise((resolve) => setTimeout(resolve, RECOVER_AGAIN_MS));
        if (!alive.current) return;
        out = await recover(null);
        lost += out.refused;
      }
      if (!alive.current) return;
      if (lastStream.current?.stream === kept) lastStream.current = null; // carried, or refused and counted
      setHoldsWords(false);
      if (out.kind === 'live') {
        const { view, offsetMs, sentAtMono } = out; // this view came after the carry: its list is newer than any ack's
        if (isV3(view)) void sendVoice(view.sessionId, 'voice' in view ? view.voice : listed); // before the test screen opens them
        if (view.accommodationFlags?.cameraOff === true) switchCameraOff();
        setConsent(proofFromSession(view));
        updateSession(sessionToken, view);
        return dispatch({
          type: 'session',
          sessionToken,
          view,
          offsetMs,
          sentAtMono,
          refused: lost,
        });
      }
      if (out.kind === 'receipt') {
        // The store of a session that turns out finished goes too, whether or not recovery opened it.
        if (attached !== null) {
          const { view } = attached.answer;
          buffer(view.sessionId);
          // Settled, the answer comes without the key: nothing more is taken, and nobody can open the pieces (B-21).
          if ('v' in view && view.v === 3) {
            if (attached.answer.bufferKey === undefined) void dropVoice(view.sessionId);
            else
              void sendVoice(view.sessionId, listed ?? ('voice' in view ? view.voice : undefined)); // carried after it
          }
        }
        return toReceipt(out.receipt, lost);
      }
      if (out.kind === 'suspended') {
        if (out.view.support !== undefined)
          dispatch({ type: 'support', support: out.view.support });
        if ('v' in out.view && out.view.v === 3) void sendVoice(out.view.sessionId, listed); // its view has none
        return toSuspended(lost);
      }
      if (out.why === 'withdrawn') return toWithdrawn(false);
      // A tail grant is only given to a suspended session, so its carry can end no other way.
      if (attached === null) return toSuspended(lost);
      sessionEnds(out.why, sessionToken);
    },
    [api, buffers, deps, dropVoice, sessionEnds, toReceipt, toSuspended, toWithdrawn, voices],
  );

  const hashOfLink = useCallback(() => {
    linkHash.current ??=
      boot.linkToken === null ? Promise.resolve(undefined) : linkHashOf(boot.linkToken);
    return linkHash.current;
  }, [boot.linkToken]);

  const onStarted = useCallback(
    async (answer: SessionStartAnswer, { sentAt, receivedAt, sentAtMono }: StartTimes) => {
      const hash = await hashOfLink();
      if (!alive.current) return; // another link has taken over: this answer is not for its candidate
      onDamagedNow('wait'); // the session runs or is over: what follows is no step before the test
      if ('tail' in answer && answer.tail !== null) return enter(answer.tail.sessionToken, null);
      if ('state' in answer) {
        if (answer.state === 'withdrawn') return toWithdrawn(false);
        sessionId.current = answer.sessionId;
        // Over for this device, without a token: what it still holds was never delivered, and the page says so (FX-6).
        // The buffer gets no session token either, since it asks for no key.
        const lost =
          buffers === null
            ? 0
            : await heldEdits(buffers.open('', answer.sessionId), () => alive.current);
        if (!alive.current) return;
        if (!('receipt' in answer)) return toSuspended(lost);
        // B-20: the test is over and pieces of a spoken answer may still be here. This grant can deliver them.
        if (answer.settle === undefined) void dropVoice(answer.sessionId);
        else {
          // The page before may never have heard that its start arrived: this list says which recordings the edge has as begun.
          const { sessionToken, bufferKey, voice: begun } = answer.settle;
          const { sessionId: id } = answer;
          void voices?.openAtLast({ sessionToken, sessionId: id, bufferKey, known: begun });
        }
        return toReceipt(answer.receipt, lost);
      }
      const { sessionToken, view, bufferKey } = answer;
      // Before anything is carried, so a reload from here on finds the session.
      saveSession({ sessionToken, streamId: view.streamId, view, linkHash: hash });
      stored.current = sessionToken;
      if (holdsNow.current) barRecording(sessionToken, true); // a reload may come before the test is on the screen
      const offsetMs = offsetOf(view.serverNow, sentAt, receivedAt);
      await enter(sessionToken, { answer: { view, bufferKey }, offsetMs, sentAtMono });
    },
    [
      buffers,
      dropVoice,
      enter,
      hashOfLink,
      onDamagedNow,
      toReceipt,
      toSuspended,
      toWithdrawn,
      voices,
    ],
  );

  /** The step on the screen, for an answer that comes when the candidate may have left the one it was asked from. */
  const stepNow = useRef(step.name);
  useEffect(() => {
    stepNow.current = step.name;
  }, [step.name]);
  /** Whether an answer to this step still has a page to act on. */
  const leftFor = (from: StepName) => !alive.current || stepNow.current !== from;

  /** "Start test" was pressed, and code that the test needs is still on its way. */
  const [startWaits, setStartWaits] = useState(false);
  /** "Start test", from the photo or the rules: the DO stamps the time, and its answer chooses the screen. */
  const startTest = useCallback(
    async (photo: PhotoChoice, pressesBefore = presses.current): Promise<Problem | null> => {
      askFullscreen(); // first, while the click still counts for the browser
      if (api === null || lobbyToken === null) return { why: 'generic' };
      const from = stepNow.current;
      // No clock starts for a page that could not show the test or its help.
      setStartWaits(needed.some((part) => part.code() === null));
      const complete = await loadAll(needed);
      setStartWaits(false);
      if (leftFor(from)) return null;
      // "Withdraw" was pressed meanwhile: no test starts by the press before it.
      if (holdsNow.current && presses.current !== pressesBefore) {
        leaveFullscreen();
        return null;
      }
      if (!complete) {
        leaveFullscreen(); // nothing has started
        return { why: 'parts' };
      }
      const sentAtMono = performance.now();
      const sentAt = pageNow();
      const res = await api.start(lobbyToken, {
        rulesAcknowledged: true,
        photo,
        ...(device === null ? {} : { device }), // absent: the edge notes "unknown" (B-43)
      });
      const receivedAt = pageNow();
      if (res.ok) {
        // The step stays busy until the next screen shows: what an earlier page left here may have to go first (W2-8).
        await onStarted(res.value, { sentAt, receivedAt, sentAtMono });
        return null;
      }
      if (leftFor(from)) return null;
      if (res.code === 'closed') {
        dispatch({ type: 'unavailable', why: 'closed' });
        return null;
      }
      if (res.code === 'conflict') {
        // An extra-time request waits that this page knows nothing of (§7.2): a new login shows it.
        dispatch({ type: 'error', why: 'step' });
        return null;
      }
      return refuse(res);
    },
    [api, device, lobbyToken, needed, onStarted, refuse],
  );
  /** The declaration (§3.3). Without a photo step and without a request to wait for, the same press starts the test. */
  const declare = useCallback(
    async (body: AccommodationsReq): Promise<Problem | null> => {
      if (api === null || lobbyToken === null) return { why: 'generic' };
      // Without a photo step this press starts the test: full screen is asked for while it still counts as one.
      const automaticPct = lobby?.extraTimeAutoMaxPct ?? 0;
      const starts = startsTheTest(body, automaticPct);
      if (starts) askFullscreen();
      const pressesBefore = presses.current;
      const from = stepNow.current;
      const res = await api.accommodations(lobbyToken, body);
      if (leftFor(from)) return null;
      if (res.ok) {
        const { extraTime, flags } = res.value;
        if (flags.cameraOff) switchCameraOff(); // at once, before the next screen (B-7)
        dispatch({ type: 'declared', ...res.value });
        // The employer may have lowered the maximum meanwhile: then an answer is waited for, or less was granted than the button
        // said. Nothing starts by that press; the next screen says what holds (RE6-2, RE6-7).
        const promised = Math.min(
          body.extraTime?.pct ?? 0,
          body.extraTime?.choice === 'start_now' ? automaticPct : 100,
        );
        const asSaid =
          extraTime === null ? promised === 0 : (extraTime.grantedPct ?? -1) >= promised;
        if (starts && !asSaid) leaveFullscreen();
        // The timer starts by a press that said so. After "Ask the employer" a yes may be there at once: the rules tell it.
        return flags.cameraOff && starts && asSaid ? startTest(NO_PHOTO, pressesBefore) : null;
      }
      // Another page declared something else: only a new login knows what holds.
      if (res.code !== 'conflict') return refuse(res);
      dispatch({ type: 'error', why: 'step' });
      return null;
    },
    [api, lobby, lobbyToken, refuse, startTest],
  );
  /** The waiting candidate takes the automatic extra time instead (W0-12). */
  const takeAutomatic = useCallback(async (): Promise<Problem | null> => {
    if (api === null || lobbyToken === null) return { why: 'generic' };
    const from = stepNow.current;
    const res = await api.extraTimeStartNow(lobbyToken);
    if (leftFor(from)) return null;
    if (res.ok) {
      dispatch({ type: 'extraTime', extraTime: res.value.extraTime });
      return null;
    }
    // The employer answered at the same moment.
    if (res.code !== 'conflict') return refuse(res);
    dispatch({ type: 'error', why: 'step' });
    return null;
  }, [api, lobbyToken, refuse]);
  /** One timed round trip for the device check, which has no network code of its own (SEC-13). Null: no result. */
  const netcheck = useCallback(async (): Promise<number | null> => {
    if (api === null || lobbyToken === null) return null;
    const res = await api.netcheck(lobbyToken);
    return res.ok ? res.value.ms : null;
  }, [api, lobbyToken]);

  /**
   * From the link (or a stored session) to the first interactive step. `behindError`: the error screen stays up meanwhile,
   * and with it what a damaged link does there.
   */
  const open = useCallback(
    async (behindError: boolean) => {
      if (api === null) return;
      // W2-17: a damaged link opens nothing, and nor may the reload after it: whose link it was is unknown. The candidate
      // of the session comes back with their own link and code; what the device holds stays.
      if (boot.badLink) {
        clearSession();
        return dispatch({ type: 'unavailable', why: 'invalid' });
      }
      let stored = loadSession();
      onDamagedNow(stored === null || behindError ? 'end' : 'wait');
      if (stored !== null && boot.linkToken !== null) {
        const hash = await hashOfLink();
        if (hash === undefined || stored.linkHash !== hash) {
          clearSession(stored.sessionToken); // W2-17: another link's session, or one of unknown link
          stored = null;
        }
        if (!alive.current) return;
        if (stored === null) onDamagedNow('end');
      }
      if (stored !== null) {
        const { sessionToken } = stored;
        sessionId.current = stored.view.sessionId;
        const res = await attachTimed(api, sessionToken);
        if (!alive.current) return;
        if (res.ok) return enter(sessionToken, res.value);
        log.info('candidate.attach_refused', { status: res.status });
        const over = sessionOver(res.code);
        if (over === 'withdrawn') return toWithdrawn(false);
        if (over === 'superseded') return dispatch({ type: 'error', why: 'superseded' });
        if (isOffline(res) || res.status === 429)
          return dispatch({ type: 'error', why: 'network', retry: true });
        // The stored token no longer works (expired or invalid): forget it and use the link, if any.
        clearSession(sessionToken);
        onDamagedNow('end');
      }
      if (boot.linkToken === null) return dispatch({ type: 'unavailable', why: 'no_link' });
      const res = await api.resolve(boot.linkToken);
      if (res.ok) return dispatch({ type: 'resolved', res: res.value });
      if (res.code === 'invalid_link' || res.code === 'bad_request')
        return dispatch({ type: 'unavailable', why: 'invalid' });
      // The edge's coarse link limit (OPEN-13): wait for Retry-After (10 s when missing, at most 60 s) before "Try again".
      if (res.code === 'rate_limited') {
        const wait = res.retryAfterSeconds;
        return dispatch({
          type: 'error',
          why: 'rate_limited',
          retry: true,
          waitSeconds:
            wait !== undefined && wait >= 1
              ? Math.min(wait, RATE_LIMIT_MAX_WAIT_SECONDS)
              : RATE_LIMIT_WAIT_SECONDS,
        });
      }
      dispatch({ type: 'error', why: isOffline(res) ? 'network' : 'generic', retry: true });
    },
    [api, boot, enter, hashOfLink, onDamagedNow, toWithdrawn],
  );

  const kickoff = useCallback(
    async (behindError = false) => {
      if (opening.current) return;
      opening.current = true;
      try {
        await open(behindError);
      } finally {
        opening.current = false;
      }
    },
    [open],
  );

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      buffers?.close();
      voices?.close();
    };
  }, [buffers, voices]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void kickoff();
  }, [kickoff]);

  const retry = useCallback(() => {
    if (!alive.current) return; // asked for by an answer for the candidate before (rule 5)
    dispatch({ type: 'resolving' });
    void kickoff();
  }, [kickoff]);

  // A stored session's clock may be running, so after a failure to reach the edge the app also tries by itself.
  useEffect(() => {
    if (step.name !== 'error' || step.why !== 'network' || loadSession() === null) return;
    const timer = setTimeout(() => void kickoff(true), RECOVER_AGAIN_MS);
    return () => clearTimeout(timer);
  }, [step, kickoff]);

  const toUnavailable = useCallback(
    (why: UnavailableWhy) => dispatch({ type: 'unavailable', why }),
    [],
  );
  const toBlocked = useCallback(() => dispatch({ type: 'blocked' }), []);
  const toPractice = useCallback(() => dispatch({ type: 'practice', open: true }), []);
  const toManage = useCallback(() => dispatch({ type: 'manage' }), []);
  const deviceChecked = useCallback(
    (found: DeviceCheckSummary) => dispatch({ type: 'deviceChecked', device: found }),
    [],
  );
  const upload = useSyncExternalStore(
    voices?.subscribe ?? NEVER,
    voices?.upload ?? NOTHING_TO_SEND,
    NOTHING_TO_SEND,
  );
  /** The status page needs the link: after a reload it is gone, and the screens say where to find it. */
  const toStatus =
    offersStatus(state) && boot.linkToken !== null ? () => dispatch({ type: 'status' }) : null;

  useEffect(() => {
    log.info('candidate.step', { step: step.name });
  }, [step.name]);

  useEffect(() => {
    onNeedsLink(
      step.name === 'unavailable' ||
        (step.name === 'error' && (step.why === 'invalid' || step.why === 'step')) ||
        // M3b: these screens send the candidate to the link too: to see an answer, to go back to the test from a status page
        // that has no way back, and after a reload, which forgot the link, to the status page and a withdrawal.
        step.name === 'extraTime' ||
        (step.name === 'status' && step.back === null) ||
        ((step.name === 'submitted' || step.name === 'suspended') && boot.linkToken === null),
    );
    const onDamaged = onDamagedIn(step);
    if (onDamaged !== null) onDamagedNow(onDamaged);
  }, [boot.linkToken, onNeedsLink, onDamagedNow, step]);

  /** Help and the withdrawal belong to the step they were opened on: the next step starts without them. */
  const where: StepName | 'practice' = state.practice ? 'practice' : step.name;
  const place = state.practice ? 'practice' : step;
  /** `byLine`: the dialog was opened from the line about a withdrawal that nobody confirmed, which gets the focus back. */
  const closed = { place, help: false, dialog: false, byLine: false };
  const [shown, setShown] = useState(closed);
  if (shown.place !== place) setShown(closed);
  const helpOpen = shown.help && shown.place === place;
  const showHelp = (help: boolean) => setShown((s) => ({ ...s, help }));
  const closeDialog = useCallback(() => setShown((s) => ({ ...s, dialog: false })), []);
  const openDialog = useCallback(
    () => setShown((s) => ({ ...s, dialog: true, byLine: false })),
    [],
  );
  /** The status page's own way to withdraw, once its login allows it; the portal token is inside (M2 R5-19). */
  const [viaStatus, setViaStatus] = useState<{ step: Step; send: SendWithdrawal } | null>(null);
  /**
   * A withdrawal was asked for on this step and never confirmed, so many times. The page says so until the status page has read
   * whether one is recorded, also when the dialog is gone.
   */
  const [unsure, setUnsure] = useState<{ step: Step; times: number } | null>(null);
  /** The step on which "Withdraw" was pressed, while its answer is awaited. */
  const [withdrawing, setWithdrawing] = useState<Step | null>(null);
  const onWithdrawal = useCallback(
    (send: SendWithdrawal | null) => setViaStatus(send === null ? null : { step, send }),
    [step],
  );
  const path = state.practice ? null : withdrawalPath(state);
  const sendWithdrawal = ((): SendWithdrawal | null => {
    if (api === null) return null;
    if (path === 'session' && step.name === 'test')
      return () => api.sessionWithdraw(step.sessionToken);
    if (path === 'lobby' && lobbyToken !== null) return () => api.lobbyWithdraw(lobbyToken);
    return viaStatus?.step === step ? viaStatus.send : null;
  })();
  /** The status page with its code, there to withdraw. */
  const toWithdrawByCode =
    boot.linkToken === null ? null : () => dispatch({ type: 'status', withdraw: true });
  const entry = ((): WithdrawEntry => {
    if (sendWithdrawal !== null) return { from: 'here', open: openDialog };
    if (path !== 'status') return null;
    return toWithdrawByCode === null ? { from: 'link' } : { from: 'here', open: toWithdrawByCode };
  })();
  const dialogOpen = shown.dialog && shown.place === place && sendWithdrawal !== null;
  const dialogNow = useRef(dialogOpen);
  useEffect(() => {
    dialogNow.current = dialogOpen;
  }, [dialogOpen]);
  /** What the voice questions have to know of it: a request that nobody confirmed counts like one that is under way (M3B-REV-3). */
  /**
   * From the first press on "Withdraw" nothing records, on any step and after a reload, until the withdrawal is refused or the
   * candidate takes it back (SR-M-1). The line about it stays: the request may stand at the edge.
   */
  const [holds, setHolds] = useState(false);
  /** Requests since the last "go on" that nobody has answered, or not clearly: a refusal of another one lifts nothing (SEC-1). */
  const unclear = useRef<Set<object>>(new Set());
  const goOn = useCallback(() => {
    unclear.current = new Set();
    holdsNow.current = false;
    if (stored.current !== null) barRecording(stored.current, false);
    setHolds(false);
  }, []);
  const [stepBefore, setStepBefore] = useState(step);
  if (stepBefore !== step) {
    setStepBefore(step);
    if (step.name === 'test' && recordingIsBarred(step.sessionToken)) {
      setHolds(true);
      setUnsure({ step, times: 1 });
    }
  }
  useEffect(() => {
    // From an earlier page: what became of its request is not known here.
    if (step.name !== 'test' || !recordingIsBarred(step.sessionToken)) return;
    unclear.current.add(step);
    holdsNow.current = true;
  }, [step]);
  useEffect(() => {
    if (step.name === 'test') barRecording(step.sessionToken, holds);
  }, [step, holds]);
  const withdrawal = ((): Withdrawal => {
    if (withdrawing === step) return 'sending';
    if (holds) return 'sent';
    return dialogOpen ? 'open' : 'none';
  })();
  /** One request, from the dialog only (B-27). */
  const withdraw = async (send: SendWithdrawal): Promise<WithdrawOutcome> => {
    setWithdrawing(step);
    setHolds(true);
    holdsNow.current = true;
    presses.current += 1;
    if (stored.current !== null) barRecording(stored.current, true);
    const mine = {};
    const open = unclear.current;
    open.add(mine);
    const res = await send();
    const outcome: WithdrawOutcome = res.ok ? { kind: 'done' } : withdrawOutcome(res);
    if (!alive.current) {
      // Another link has taken this page over: its candidate sees nothing of this, but what was kept of the session goes.
      if (outcome.kind === 'done') await wipeWithdrawn();
      return outcome;
    }
    if (outcome.kind === 'done') toWithdrawn(res.ok && res.value.pending);
    // Nobody hears any other answer when the dialog has gone meanwhile.
    else if (outcome.kind === 'unconfirmed' || !dialogNow.current)
      setUnsure((u) => ({ step, times: (u?.times ?? 0) + 1 }));
    // By this one nothing was withdrawn, and the candidate reads it. That the test runs is no such answer: it is told to withdraw there.
    if (outcome.kind === 'wait' && dialogNow.current) {
      open.delete(mine);
      if (open === unclear.current && open.size === 0) {
        holdsNow.current = false;
        setHolds(false);
      }
    }
    setWithdrawing(null);
    return outcome;
  };

  /**
   * On the status page only about a request sent from there: whoever comes to it to check is told by its facts. The dialog has words
   * of its own.
   */
  const saysUnsure =
    unsure !== null &&
    !dialogOpen &&
    (where === 'status' ? unsure.step === step : where !== 'practice' && where !== 'withdrawn');
  const checkUnsure = (open: () => void) => () => {
    open();
    setShown((s) => ({ ...s, byLine: s.dialog }));
  };

  const saysClosed = step.name === 'test' ? 'inTest' : 'closed';
  /** Before the test nothing of a step with a camera or a microphone stays while a withdrawal is open (FIX-3, SEC-2, SEC-3). */
  const isHeld =
    (withdrawal === 'sending' || withdrawal === 'sent') &&
    (step.name === 'deviceCheck' || step.name === 'photo');
  const body = (() => {
    if (api === null || buffers === null || voices === null)
      return <UnavailableStep why="config" onStatus={null} />;
    if (isHeld) return <HeldStep onGoOn={withdrawal === 'sent' ? goOn : null} />;
    switch (step.name) {
      case 'resolving':
        return <ResolvingStep restoring={step.restoring === true} />;
      case 'unavailable':
        return <UnavailableStep why={step.why} onStatus={toStatus} />;
      case 'blocked':
        return <BlockedStep onPractice={toPractice} />;
      case 'error':
        return (
          <ErrorStep
            why={step.why}
            onRetry={step.retry ? retry : null}
            waitSeconds={step.waitSeconds}
          />
        );
      case 'submitted':
        return (
          <SubmittedStep
            receipt={step.receipt}
            unsaved={step.unsaved}
            upload={upload}
            onStatus={toStatus}
          />
        );
      case 'suspended':
        return <SuspendedStep unsaved={step.unsaved} upload={upload} onStatus={toStatus} />;
      case 'withdrawn':
        return <WithdrawnStep pending={step.pending} onStatus={toStatus} />;
      case 'status': {
        const { linkToken } = boot;
        return linkToken === null ? (
          <UnavailableStep why="no_link" onStatus={null} />
        ) : (
          <PartOf part={parts.StatusPage} says="closed" beside={<UploadLine upload={upload} />}>
            {({ default: StatusPage }) => (
              <StatusPage
                key={step.visit}
                api={api}
                linkToken={linkToken}
                withdraw={step.withdraw}
                onBack={step.back === null ? null : () => dispatch({ type: 'statusLeft' })}
                onBlocked={toBlocked}
                onWithdrawal={onWithdrawal}
                onFacts={() => setUnsure(null)}
                unconfirmed={unsure?.step === step && !dialogOpen ? unsure.times : 0}
                onWithdraw={openDialog}
                upload={<UploadLine upload={upload} />}
                allArrived={allArrived(upload)}
                onSupport={(support) => dispatch({ type: 'support', support })}
              />
            )}
          </PartOf>
        );
      }
      case 'rescheduled':
        return <RescheduledStep slotStartsAt={step.slotStartsAt} />;
      case 'schedule':
        return schedule === undefined ? (
          <ErrorStep why="step" onRetry={null} />
        ) : (
          <ScheduleStep
            schedule={schedule}
            title={step.title}
            durationMinutes={step.durationMinutes}
            onCheckAgain={retry}
            onManage={toManage}
            onStatus={toStatus}
            onPractice={toPractice}
          />
        );
      case 'manage':
        return boot.linkToken === null || schedule === undefined ? (
          <UnavailableStep why="no_link" onStatus={null} />
        ) : (
          <RescheduleStep
            api={api}
            linkToken={boot.linkToken}
            schedule={schedule}
            onBack={retry}
            onDone={(slotStartsAt) => dispatch({ type: 'rescheduled', slotStartsAt })}
            onBlocked={toBlocked}
            onUnavailable={toUnavailable}
            onWithdrawn={() => toWithdrawn(false)}
          />
        );
      case 'otp':
        return boot.linkToken === null ? (
          <UnavailableStep why="no_link" onStatus={null} />
        ) : (
          <OtpStep
            api={api}
            linkToken={boot.linkToken}
            title={step.title}
            durationMinutes={step.durationMinutes}
            onVerified={({ lobbyToken: token, next, lobby: context }) => {
              if (!alive.current) return; // an answer for the candidate before
              setConsent(proofFromLobby(next));
              if (!cameraAllowed(context ?? null)) switchCameraOff();
              dispatch({ type: 'lobby', lobbyToken: token, next, lobby: context });
            }}
            onBlocked={toBlocked}
            onUnavailable={toUnavailable}
            onWithdrawn={() => toWithdrawn(false)}
            schedule={schedule}
            onManage={schedule === undefined || schedule.phase === 'closed' ? undefined : toManage}
            onLobbyClosed={retry}
            onPractice={toPractice}
          />
        );
      case 'test':
        return (
          <PartOf part={parts.Test} says="test" onBroken={testBroken} onAgain={retry}>
            {({ default: Test }) => (
              <Test
                api={api}
                sessionToken={step.sessionToken}
                view={step.view}
                offsetMs={step.offsetMs}
                buffers={buffers}
                sentAtMono={step.sentAtMono}
                refused={step.refused}
                recover={deps.recover}
                consent={consent}
                voices={voices}
                helpOpen={helpOpen}
                withdrawal={withdrawal}
                onGoOn={goOn}
                onStream={(stream) => {
                  lastStream.current = { sessionToken: step.sessionToken, stream, onDevice: false };
                }}
                onSuspended={toSuspended}
                onReceipt={toReceipt}
                onEnd={(why) => sessionEnds(why, step.sessionToken, why === 'network')}
              />
            )}
          </PartOf>
        );
      default:
        break;
    }
    // The lobby steps need the lobby token (memory only); without it, the link starts over.
    if (lobbyToken === null) return <ErrorStep why="step" onRetry={null} />;
    switch (step.name) {
      case 'age':
        return (
          <AgeStep
            api={api}
            lobbyToken={lobbyToken}
            onAdult={() => dispatch({ type: 'adult' })}
            onBlocked={toBlocked}
            refuse={refuse}
          />
        );
      case 'consent':
        return (
          <ConsentStep
            api={api}
            lobbyToken={lobbyToken}
            onConsented={(recorded) => {
              setConsent(proofFromConsent(recorded));
              dispatch({ type: 'consented' });
            }}
            refuse={refuse}
          />
        );
      case 'deviceCheck':
        if (consent === null) return <ErrorStep why="step" onRetry={null} />;
        return (
          <PartOf part={parts.DeviceCheck} says="closed">
            {({ default: DeviceCheck }) => (
              <DeviceCheck
                uses={deviceUses(lobby)}
                consent={consent}
                netcheck={netcheck}
                onDone={deviceChecked}
                withdrawal={withdrawal}
                onGoOn={goOn}
              />
            )}
          </PartOf>
        );
      case 'rules':
        return (
          <RulesStep
            declare={step.declare}
            lobby={lobby}
            schedule={schedule}
            onDeclare={declare}
            onStart={() => startTest(NO_PHOTO)}
            waits={startWaits}
          />
        );
      case 'extraTime':
        return (
          <ExtraTimeStep
            extraTime={step.extraTime}
            automaticPct={lobby?.extraTimeAutoMaxPct ?? 0}
            endsAt={lobby?.invitationEndsAt}
            schedule={schedule}
            onStartNow={takeAutomatic}
            onManage={schedule === undefined || schedule.phase === 'closed' ? null : toManage}
          />
        );
      case 'photo':
        if (consent === null) return <ErrorStep why="step" onRetry={null} />;
        return (
          <PartOf part={parts.PhotoStep} says="closed">
            {({ default: PhotoStep }) => (
              <PhotoStep
                api={api}
                lobbyToken={lobbyToken}
                consent={consent}
                lobby={lobby}
                schedule={schedule}
                onStart={startTest}
                waits={startWaits}
                refuse={refuse}
              />
            )}
          </PartOf>
        );
    }
  })();

  return (
    <Shell
      skip={where === 'test'}
      onHelp={showHelp}
      help={
        helpOpen ? (
          <PartOf part={parts.HelpPanel} says={saysClosed} onClose={() => showHelp(false)}>
            {({ default: HelpPanel }) => (
              <HelpPanel
                where={where}
                support={state.support}
                withdraw={entry}
                onClose={() => showHelp(false)}
              />
            )}
          </PartOf>
        ) : null
      }
    >
      {saysUnsure ? (
        <UnconfirmedWithdrawal
          onCheck={entry?.from === 'here' ? checkUnsure(entry.open) : null}
          byLink={where !== 'status'}
          focused={shown.byLine}
        />
      ) : null}
      {state.practice ? (
        <PartOf part={parts.Practice} says="closed">
          {({ default: Practice }) => (
            <Practice
              load={api === null ? NO_PRACTICE : api.practiceTest}
              onLeave={() => dispatch({ type: 'practice', open: false })}
            />
          )}
        </PartOf>
      ) : (
        body
      )}
      {dialogOpen ? (
        <PartOf part={parts.WithdrawDialog} says={saysClosed} onClose={closeDialog}>
          {({ default: WithdrawDialog }) => (
            <WithdrawDialog
              send={() => withdraw(sendWithdrawal)}
              onClose={closeDialog}
              onCancel={goOn}
              onNewCode={toWithdrawByCode}
            />
          )}
        </PartOf>
      ) : null}
    </Shell>
  );
}

/** Said at once, and it stays (D6-SEC-1). Nothing is sent from here: the button leads to the dialog or the status page. */
function UnconfirmedWithdrawal({
  onCheck,
  byLink,
  focused,
}: {
  onCheck: (() => void) | null;
  /** Without a button: the link leads to the status page. Not said on that page itself. */
  byLink: boolean;
  /** The dialog that the button opened is closed, and it was not there meanwhile to take the focus back (RE6-5). */
  focused: boolean;
}) {
  const t = useCopy(commonCopy);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focused) button.current?.focus();
  }, [focused]);
  return (
    <div role="alert" className={ui.error}>
      <p className={ui.errorBody}>
        {t('common.unconfirmed')}
        {onCheck === null && byLink ? ` ${t('common.unconfirmed.byLink')}` : null}
      </p>
      {onCheck === null ? null : (
        <div className={ui.actions}>
          <button ref={button} type="button" className={ui.secondary} onClick={onCheck}>
            {t('common.unconfirmed.check')}
          </button>
        </div>
      )}
    </div>
  );
}
