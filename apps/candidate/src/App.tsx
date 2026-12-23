// The candidate app (specs/d1-demo-slice.md §4.1, §4.7): a useReducer step machine from the link to the receipt.
// No router, no camera before consent (the photo step and its camera module are a lazy chunk loaded only after the
// consent call succeeded), no third-party telemetry and no error reporting (rule 8, build-notes Q17). A stored
// session token is attached once on load (a reload restores answers and the timer, AT-D36); the guard keeps a React
// StrictMode double effect from attaching twice (two attaches would supersede each other).
// M2 (specs/m2-scheduling-invites.md §6.5, §6.6): a drive invitation's schedule screens, "Can’t make this time?"
// (every phase but `closed`, lead decision g) and the self-reschedule, whose portal token stays inside that screen.
// M3a (specs/m3a-session-authority.md §7): every way into the test goes through recovery, which first carries what an
// earlier page left on this device; a suspended session shows its own screen; the device's store goes at the receipt.
// W2-17 (rule 5): a link never opens another link's session. `App` watches the address bar and gives every link a
// flow of its own; the flow before it is unmounted, which stops its requests and timers and keeps its store. FX-4: before
// the test a damaged link ends the flow too; from the test on it only leaves the address bar.
import type { Receipt, SessionStartAnswer } from '@trace/shared/contracts/candidate';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { createApi, isOffline } from './api';
import styles from './App.module.css';
import { attachTimed, RECOVER_AGAIN_MS } from './attach';
import { EMPTY_BOOT, linkHashOf, takeLink, type Boot } from './boot';
import { heldEdits } from './buffer/recover';
import type { Attached } from './buffer/types';
import { COPY } from './copy';
import { initialState, offsetOf, reducer, type Step, type UnavailableWhy } from './flow';
import { log } from './log';
import { RescheduledStep, RescheduleStep } from './reschedule/RescheduleStep';
import { ScheduleStep } from './schedule/ScheduleStep';
import { createSessionBuffers } from './session-buffers';
import { SESSION_DEPS, type SessionDeps } from './session-deps';
import {
  addLost,
  clearSession,
  loadSession,
  lostOf,
  saveSession,
  updateSession,
  watchSeen,
} from './session-store';
import { AgeStep } from './steps/AgeStep';
import { dropConsent, proofFromConsent, proofFromLobby, type ConsentProof } from './media/consent';
import { ConsentStep } from './steps/ConsentStep';
import { BlockedStep, ErrorStep, ResolvingStep, UnavailableStep } from './steps/Message';
import { OtpStep } from './steps/OtpStep';
import { RulesStep, type StartTimes } from './steps/RulesStep';
import { SubmittedStep } from './steps/SubmittedStep';
import { SuspendedStep } from './steps/SuspendedStep';
import type { TestEnd } from './test/Test';
import { ui } from './ui';
import { APP_VERSION } from './version';

export const PRODUCT_NAME = COPY.product;

/** The wait after a link-route 429 without a usable Retry-After: the edge limiter's 10 s period. */
const RATE_LIMIT_WAIT_SECONDS = 10;
/** The longest wait honoured, so a proxy's large Retry-After cannot keep "Try again" disabled for long. */
const RATE_LIMIT_MAX_WAIT_SECONDS = 60;

const PhotoStep = lazy(() => import('./photo/PhotoStep'));
const Test = lazy(() => import('./test/Test'));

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
    void deps.deleteStaleStores(); // W2-12: only stores with nothing from the last 4 h
  }, [deps]);

  const onNeedsLink = useCallback((needs: boolean) => {
    needsLink.current = needs;
  }, []);

  if (gone) return null;
  return (
    <Flow
      key={flow.run}
      boot={flow.boot}
      deps={deps}
      onNeedsLink={onNeedsLink}
      onDamagedNow={onDamagedNow}
    />
  );
}

/** One link (or one stored session) from the first screen to the last. */
function Flow({
  boot,
  deps,
  onNeedsLink,
  onDamagedNow,
}: Required<AppProps> & {
  onNeedsLink: (needs: boolean) => void;
  onDamagedNow: (now: OnDamaged) => void;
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
  /** A kickoff is under way: two at once would attach twice, and the streams would supersede each other. */
  const opening = useRef(false);
  /** The hash of this flow's link, computed once. */
  const linkHash = useRef<Promise<string | undefined> | null>(null);
  const { step, lobbyToken, schedule } = state;

  const toReceipt = useCallback(
    (receipt: Receipt, refused = 0) => {
      void buffers?.wipe(); // W2-12
      dispatch({ type: 'receipt', receipt, refused });
    },
    [buffers],
  );
  const toSuspended = useCallback(
    (refused = 0) => {
      buffers?.close();
      dispatch({ type: 'suspended', refused });
    },
    [buffers],
  );

  /**
   * From an answered start or attach to the next screen (M3a W2-8): what older streams still hold on this device is
   * carried before anyone types. `attached` null: a tail grant, which learns the session by attaching (W2-12).
   */
  const enter = useCallback(
    async (sessionToken: string, attached: Attached | null) => {
      if (api === null || buffers === null) return;
      const buffer = (sessionId: string) => buffers.open(sessionToken, sessionId);
      const recover = (first: Attached | null) =>
        deps.recover({
          api,
          sessionToken,
          attached: first,
          buffer,
          memory: [],
          mayRun: () => alive.current,
          onCarrying: () => dispatch({ type: 'restoring' }),
          onLost: (count) => addLost(sessionToken, count),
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
      if (out.kind === 'live') {
        const { view, offsetMs, sentAtMono } = out;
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
        if (attached !== null) buffer(attached.answer.view.sessionId);
        return toReceipt(out.receipt, lost);
      }
      // A tail grant is only given to a suspended session, so its carry can end no other way.
      if (out.kind === 'suspended' || attached === null) return toSuspended(lost);
      buffers.close();
      if (out.why === 'invalid') clearSession(sessionToken);
      dispatch({ type: 'error', why: out.why });
    },
    [api, buffers, deps, toReceipt, toSuspended],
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
        // Over for this device, without a token: what it still holds was never delivered, and the page says so (FX-6).
        // The buffer gets no session token either, since it asks for no key.
        const lost =
          buffers === null
            ? 0
            : await heldEdits(buffers.open('', answer.sessionId), () => alive.current);
        if (!alive.current) return;
        return 'receipt' in answer ? toReceipt(answer.receipt, lost) : toSuspended(lost);
      }
      const { sessionToken, view, bufferKey } = answer;
      // Before anything is carried, so a reload from here on finds the session.
      saveSession({ sessionToken, streamId: view.streamId, view, linkHash: hash });
      const offsetMs = offsetOf(view.serverNow, sentAt, receivedAt);
      await enter(sessionToken, { answer: { view, bufferKey }, offsetMs, sentAtMono });
    },
    [buffers, enter, hashOfLink, onDamagedNow, toReceipt, toSuspended],
  );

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
        const res = await attachTimed(api, sessionToken);
        if (!alive.current) return;
        if (res.ok) return enter(sessionToken, res.value);
        log.info('candidate.attach_refused', { status: res.status });
        if (res.code === 'superseded') return dispatch({ type: 'error', why: 'superseded' });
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
    [api, boot, enter, hashOfLink, onDamagedNow],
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
    };
  }, [buffers]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void kickoff();
  }, [kickoff]);

  const retry = useCallback(() => {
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
  const toStepError = useCallback(() => dispatch({ type: 'error', why: 'step' }), []);
  const toManage = useCallback(() => dispatch({ type: 'manage' }), []);
  const testEnded = useCallback(
    (why: TestEnd, sessionToken: string) => {
      buffers?.close();
      if (why === 'invalid') clearSession(sessionToken);
      dispatch({ type: 'error', why, retry: why === 'network' });
    },
    [buffers],
  );

  useEffect(() => {
    log.info('candidate.step', { step: step.name });
  }, [step.name]);

  useEffect(() => {
    onNeedsLink(
      step.name === 'unavailable' ||
        (step.name === 'error' && (step.why === 'invalid' || step.why === 'step')),
    );
    const onDamaged = onDamagedIn(step);
    if (onDamaged !== null) onDamagedNow(onDamaged);
  }, [onNeedsLink, onDamagedNow, step]);

  const body = (() => {
    if (api === null || buffers === null) return <UnavailableStep why="config" />;
    switch (step.name) {
      case 'resolving':
        return <ResolvingStep restoring={step.restoring === true} />;
      case 'unavailable':
        return <UnavailableStep why={step.why} />;
      case 'blocked':
        return <BlockedStep />;
      case 'error':
        return (
          <ErrorStep
            why={step.why}
            onRetry={step.retry ? retry : null}
            waitSeconds={step.waitSeconds}
          />
        );
      case 'submitted':
        return <SubmittedStep receipt={step.receipt} unsaved={step.unsaved} />;
      case 'suspended':
        return <SuspendedStep unsaved={step.unsaved} />;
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
          />
        );
      case 'manage':
        return boot.linkToken === null || schedule === undefined ? (
          <UnavailableStep why="no_link" />
        ) : (
          <RescheduleStep
            api={api}
            linkToken={boot.linkToken}
            schedule={schedule}
            onBack={retry}
            onDone={(slotStartsAt) => dispatch({ type: 'rescheduled', slotStartsAt })}
            onBlocked={toBlocked}
            onUnavailable={toUnavailable}
          />
        );
      case 'otp':
        return boot.linkToken === null ? (
          <UnavailableStep why="no_link" />
        ) : (
          <OtpStep
            api={api}
            linkToken={boot.linkToken}
            title={step.title}
            durationMinutes={step.durationMinutes}
            onVerified={(token, next) => {
              setConsent(proofFromLobby(next));
              dispatch({ type: 'lobby', lobbyToken: token, next });
            }}
            onBlocked={toBlocked}
            onUnavailable={toUnavailable}
            schedule={schedule}
            onManage={schedule === undefined || schedule.phase === 'closed' ? undefined : toManage}
            onLobbyClosed={retry}
          />
        );
      case 'test':
        return (
          <Suspense fallback={<p className={ui.text}>{COPY.loading}</p>}>
            <Test
              api={api}
              sessionToken={step.sessionToken}
              view={step.view}
              offsetMs={step.offsetMs}
              buffers={buffers}
              sentAtMono={step.sentAtMono}
              refused={step.refused}
              recover={deps.recover}
              onSuspended={toSuspended}
              onReceipt={toReceipt}
              onEnd={(why) => testEnded(why, step.sessionToken)}
            />
          </Suspense>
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
            onStepError={toStepError}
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
            onStepError={toStepError}
          />
        );
      case 'photo':
        if (consent === null) return <ErrorStep why="step" onRetry={null} />;
        return (
          <Suspense fallback={<p className={ui.text}>{COPY.loading}</p>}>
            <PhotoStep
              api={api}
              lobbyToken={lobbyToken}
              consent={consent}
              onDone={(photo) => dispatch({ type: 'photo', photo })}
              onStepError={toStepError}
            />
          </Suspense>
        );
      case 'rules':
        return (
          <RulesStep
            api={api}
            lobbyToken={lobbyToken}
            photo={step.photo}
            onStarted={onStarted}
            onBlocked={toBlocked}
            onUnavailable={toUnavailable}
            onStepError={toStepError}
            schedule={schedule}
          />
        );
    }
  })();

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <p className={styles.brand}>{PRODUCT_NAME}</p>
      </header>
      <main className={styles.page}>{body}</main>
      <footer className={styles.footer}>
        <p className={styles.version}>{COPY.version(APP_VERSION)}</p>
      </footer>
    </div>
  );
}
