// A question that is answered by speaking (specs/m3b-candidate-experience.md §4.4, B-8, B-16, B-17, B-37): the time to prepare,
// the recording, and what became of it. The same component in the test, in practice and in the device check; each hands it
// its recorder as a prop, and practice hands it none (B-2, Q36). Every state is in words. A retake is asked for by the
// button and by nothing else (W1-19).
import {
  Component,
  createRef,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useCopy } from '../i18n/language';
import { GAP_MS, pageNow } from '../page-clock';
import { useNow } from '../test/clock';
import { ErrorSummary, Status, ui } from '../ui';
import { voiceCopy } from './copy';
import { countdown, elapsed, prepEndsAt } from './prep';
import type { Recording, RecordingPhase, RefusedWhy } from './recorder';

/** Where this question's answer stands, apart from a recording that runs right now. */
export type VoiceStatus =
  /** Nothing was recorded yet. */
  | { kind: 'fresh' }
  /** Pieces are on their way. Without a total: this device has none of them, and the edge is putting them together. */
  | { kind: 'saving'; sent: number; total: number }
  | { kind: 'saved' }
  | { kind: 'lost' }
  /** It broke on this device, and the edge may still offer a new one (B-17). */
  | { kind: 'failed' }
  /** A page before this one was recording it. `last`: the second recording, after which there is no other. */
  | { kind: 'cut'; last: boolean }
  | { kind: 'skipped' };

/** The retake the edge offers (B-17). */
export interface RetakeOffer {
  /**
   * The recording is lost, is still on its way, was cut into by an outage and saved, or was cut off with an earlier page and
   * nobody can say yet how much of it arrived.
   */
  why: 'lost' | 'slow' | 'interrupted' | 'cut';
  state: 'offered' | 'asking' | 'offline' | 'none';
  ask(): void;
}

export interface VoiceItemProps {
  prepSeconds: number;
  maxAnswerSeconds: number;
  /** When the question was served, on the edge's clock. */
  servedAtMs: number;
  offsetMs: number;
  /** How long the test was paused since then. */
  givenBackMs?: number;
  /**
   * Starts a recording inside this component's life; answers null when it may not start now. Null: none can be made here
   * (practice).
   */
  record: ((onPhase: (phase: RecordingPhase) => void) => Recording | null) | null;
  status: VoiceStatus;
  retake?: RetakeOffer | null;
  /** "I can't answer by voice" (B-8). Null: not offered. */
  onSkip: (() => void) | null;
  /** The test is being submitted or its section is over: nothing starts any more. */
  disabled: boolean;
  /** Absent: nobody is asking to withdraw. */
  withdrawal?: Withdrawal;
  /** The candidate takes an unconfirmed withdrawal back and goes on with the test. */
  onGoOn?: (() => void) | undefined;
}

/**
 * Whether the candidate is about to withdraw (M3B-REV-3). `open`: the dialog is in front of the question. `sending`: "Withdraw" was
 * pressed, and its answer is awaited. `sent`: nobody has confirmed it or said no. In all three no microphone opens by itself; from the
 * press on none opens at all, until the withdrawal is refused or taken back (SR-M-1).
 */
export type Withdrawal = 'none' | 'open' | 'sending' | 'sent';

type Phase = { kind: 'prep' } | { kind: 'practised' } | RecordingPhase;

/** Below this an announcement so soon after the start would only get in the way (E27). */
const SPEAKS_OF_THE_END_FROM_MS = 30_000;
/** A screen reader reads out what changes in a region it knows: one that is new on the page stays empty for so long. */
const REGION_IS_KNOWN_AFTER_MS = 200;

export function VoiceItem(props: VoiceItemProps) {
  const { maxAnswerSeconds, offsetMs, record, status, disabled, withdrawal = 'none' } = props;
  const t = useCopy(voiceCopy);
  const now = useNow();
  /** On the edge's clock: when the preparation began, and when this page first showed it. */
  const [prep, setPrep] = useState(() => ({
    servedAtMs: props.servedAtMs,
    shownAtMs: pageNow() + offsetMs,
  }));
  // The device slept, or the first answer of the edge corrected its time (SPEC-N-2): whoever comes back is told that the recording is
  // about to start, as on a page that is shown late.
  const [shownBy, setShownBy] = useState(offsetMs);
  if (Math.abs(offsetMs - shownBy) > GAP_MS) {
    setShownBy(offsetMs);
    setPrep({ ...prep, shownAtMs: now + offsetMs });
  }
  // The dialog is closed and nothing was sent: the same for whoever comes back from it.
  const [wasHeld, setWasHeld] = useState(withdrawal !== 'none');
  if ((withdrawal !== 'none') !== wasHeld) {
    setWasHeld(!wasHeld);
    if (wasHeld) setPrep({ ...prep, shownAtMs: now + offsetMs });
  }
  const endsAtMs = prepEndsAt({
    ...prep,
    prepSeconds: props.prepSeconds,
    givenBackMs: props.givenBackMs ?? 0,
  });
  const [phase, setPhase] = useState<Phase>({ kind: 'prep' });
  const [startedAt, setStartedAt] = useState(0);
  const [asksToSkip, setAsksToSkip] = useState(false);
  const recording = useRef<Recording | null>(null);
  const [regionIsKnown, setRegionIsKnown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setRegionIsKnown(true), REGION_IS_KNOWN_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  const max = elapsed(maxAnswerSeconds * 1_000);

  // The screen goes away: the microphone goes off. A recording that is ending already hands over its end.
  useEffect(() => () => recording.current?.drop(), []);
  // Whoever withdraws is not recorded any longer, at every press: nobody may have confirmed an earlier one. What was said until then
  // stays, should the withdrawal not come about.
  useEffect(() => {
    if (withdrawal === 'sending') void recording.current?.end('stop');
  }, [withdrawal]);

  const isWithdrawing = withdrawal === 'sending' || withdrawal === 'sent';
  const start = () => {
    if (disabled || isWithdrawing) return;
    setAsksToSkip(false);
    if (record === null) return setPhase({ kind: 'practised' });
    recording.current = record((next) => {
      if (next.kind === 'recording') setStartedAt(pageNow());
      setPhase(next.kind === 'dropped' ? { kind: 'prep' } : next);
    });
    if (recording.current !== null) setPhase({ kind: 'opening' });
  };

  const fresh = status.kind === 'fresh';
  const left = endsAtMs - (now + offsetMs);
  // Nobody is recorded while deciding whether to answer at all: the time goes on, and the start waits for the "no".
  const preparing =
    phase.kind === 'prep' && fresh && !disabled && !asksToSkip && withdrawal === 'none';
  const startNow = useEffectEvent(start);
  useEffect(() => {
    if (!preparing) return;
    const wait = Math.max(0, endsAtMs - (pageNow() + offsetMs));
    const dueAt = pageNow() + wait;
    const timer = setTimeout(() => {
      // Far overdue: the device slept and this page's clock went on, or the page was out of sight. Whoever comes back hears first
      // that the recording is about to start (M3B-REV-4).
      if (pageNow() - dueAt > GAP_MS) setPrep((p) => ({ ...p, shownAtMs: pageNow() + offsetMs }));
      else startNow();
    }, wait);
    return () => clearTimeout(timer);
  }, [preparing, endsAtMs, offsetMs]);

  const stop = useRef<HTMLButtonElement>(null);
  const running = phase.kind === 'recording' ? phase : null;
  const offer =
    !fresh && props.retake != null && props.retake.state !== 'none' ? props.retake : null;
  const announcement = (() => {
    if (running !== null) {
      const rest = running.limitMs - (now - startedAt);
      return running.limitMs >= SPEAKS_OF_THE_END_FROM_MS && rest <= 15_000
        ? t('voice.announce.fifteen')
        : t('voice.announce.started');
    }
    if (offer !== null) return regionIsKnown ? t(`voice.announce.retake.${offer.why}`) : '';
    return phase.kind === 'ending' || phase.kind === 'ended' ? t('voice.announce.stopped') : '';
  })();

  const skipping =
    props.onSkip === null || disabled ? null : asksToSkip ? (
      <SkipQuestion
        // It stays open until the parent says that the question was left: nothing may start in between.
        onConfirm={props.onSkip}
        onCancel={() => setAsksToSkip(false)}
      />
    ) : (
      <div className={ui.actions}>
        <button type="button" className={ui.secondary} onClick={() => setAsksToSkip(true)}>
          {t('voice.skip')}
        </button>
      </div>
    );

  const body = ((): ReactNode => {
    switch (phase.kind) {
      case 'opening':
        return <p className={ui.text}>{t('voice.opening')}</p>;
      case 'recording':
        return (
          <>
            <p className={ui.text} data-testid="voice-clock">
              {t('voice.recording', {
                done: elapsed(Math.min(now - startedAt, phase.limitMs)),
                max: elapsed(phase.limitMs),
              })}
            </p>
            <div className={ui.actions}>
              <button
                ref={stop}
                type="button"
                className={ui.button}
                onClick={() => void recording.current?.end('stop')}
              >
                {t('voice.stop')}
              </button>
            </div>
          </>
        );
      case 'ending':
        return <p className={ui.text}>{t('voice.saving')}</p>;
      case 'practised':
        return (
          <>
            <p className={ui.text}>{t('voice.practice.now', { max })}</p>
            <div className={ui.actions}>
              <button
                type="button"
                className={ui.secondary}
                onClick={() => {
                  const at = pageNow() + offsetMs;
                  setPrep({ servedAtMs: at, shownAtMs: at });
                  setPhase({ kind: 'prep' });
                }}
              >
                {t('voice.practice.again')}
              </button>
            </div>
          </>
        );
      default:
        break;
    }
    if (!fresh) return <Outcome status={status} retake={props.retake ?? null} />;
    if (phase.kind === 'refused' && !isWithdrawing)
      return (
        <>
          <Refused why={phase.why} />
          <div className={ui.actions}>
            <button type="button" className={ui.button} disabled={disabled} onClick={start}>
              {t('voice.retry')}
            </button>
          </div>
          {skipping}
        </>
      );
    // `ended` with nothing told of it yet: the parent's word follows at once.
    if (phase.kind !== 'prep' && phase.kind !== 'refused')
      return <p className={ui.text}>{t('voice.saving')}</p>;
    return (
      <>
        <p className={ui.text} data-testid="voice-clock">
          {t('voice.prep.left', { left: countdown(left) })}
        </p>
        <p className={ui.muted}>
          {isWithdrawing ? t('voice.prep.held') : t('voice.prep.about', { max })}
        </p>
        {record === null ? <p className={ui.muted}>{t('voice.practice.note')}</p> : null}
        <div className={ui.actions}>
          {isWithdrawing ? null : (
            <button type="button" className={ui.button} disabled={disabled} onClick={start}>
              {t('voice.prep.ready')}
            </button>
          )}
          {withdrawal === 'sent' && props.onGoOn !== undefined ? (
            <button type="button" className={ui.secondary} onClick={props.onGoOn}>
              {t('voice.prep.goOn')}
            </button>
          ) : null}
        </div>
        {skipping}
      </>
    );
  })();

  return (
    <KeepsFocus label={t('voice.group')} phase={phase.kind} stop={stop}>
      {body}
      <span className={ui.srOnly} aria-live="polite">
        {announcement}
      </span>
    </KeepsFocus>
  );
}

interface KeepsFocusProps {
  label: string;
  phase: Phase['kind'];
  stop: { readonly current: HTMLButtonElement | null };
  children: ReactNode;
}
/**
 * The buttons of the question come and go with its states. Keyboard focus that was in the question stays in it: on "Stop and
 * save" when the recording starts, else on the question's box when its element is gone. It is never taken from elsewhere. A
 * class, because only a class is asked before the page changes where the focus is.
 */
class KeepsFocus extends Component<KeepsFocusProps> {
  readonly box = createRef<HTMLDivElement>();

  readonly holds = () => this.box.current?.contains(document.activeElement) === true;

  override getSnapshotBeforeUpdate(): boolean {
    return this.holds();
  }

  override componentDidUpdate(before: KeepsFocusProps, _state: unknown, held: boolean) {
    if (!held) return;
    const { phase, stop } = this.props;
    if (phase === 'recording' && before.phase !== 'recording') stop.current?.focus();
    else if (!this.holds()) this.box.current?.focus();
  }

  override render() {
    const { label, phase, children } = this.props;
    return (
      <div
        ref={this.box}
        role="group"
        aria-label={label}
        tabIndex={-1}
        data-testid="voice-item"
        data-phase={phase}
      >
        {children}
      </div>
    );
  }
}

function SkipQuestion({ onConfirm, onCancel }: { onConfirm(): void; onCancel(): void }) {
  const t = useCopy(voiceCopy);
  const title = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  // Only a press opens it.
  useEffect(() => heading.current?.focus(), []);
  return (
    <div role="group" aria-labelledby={title}>
      <h3 id={title} ref={heading} tabIndex={-1} className={ui.h2}>
        {t('voice.skip.title')}
      </h3>
      <p className={ui.text}>{t('voice.skip.body')}</p>
      <div className={ui.actions}>
        <button type="button" className={ui.button} onClick={onConfirm}>
          {t('voice.skip.confirm')}
        </button>
        <button type="button" className={ui.secondary} onClick={onCancel}>
          {t('voice.skip.cancel')}
        </button>
      </div>
    </div>
  );
}

function Refused({ why }: { why: RefusedWhy }) {
  const t = useCopy(voiceCopy);
  return (
    <div role="alert">
      <h3 className={ui.h2}>{t(`voice.${why}.title`)}</h3>
      <p className={ui.text}>{t(`voice.${why}.body`)}</p>
      {why === 'denied' ? (
        <ol className={ui.list}>
          <li>{t('voice.denied.step1')}</li>
          <li>{t('voice.denied.step2')}</li>
          <li>{t('voice.denied.step3')}</li>
        </ol>
      ) : null}
    </div>
  );
}

function Outcome({ status, retake }: { status: VoiceStatus; retake: RetakeOffer | null }) {
  const t = useCopy(voiceCopy);
  const line = (() => {
    switch (status.kind) {
      case 'saving':
        return status.total === 0
          ? t('voice.saving')
          : t('voice.saving.parts', { sent: status.sent, total: status.total });
      case 'saved':
        return t('voice.saved');
      case 'skipped':
        return t('voice.skipped');
      case 'failed':
        return t('voice.failed');
      case 'cut':
        return t(status.last ? 'voice.cut.last' : 'voice.cut');
      default:
        return t('voice.lost');
    }
  })();
  // An offer says itself what became of a recording that is lost or was cut off.
  const spoken =
    retake !== null && retake.state !== 'none' && (retake.why === 'lost' || retake.why === 'cut');
  return (
    <>
      <Status message={spoken ? '' : line} />
      {status.kind === 'saving' ? (
        <p className={ui.muted}>
          {t(status.total === 0 ? 'voice.saving.meanwhile' : 'voice.saving.goOn')}
        </p>
      ) : null}
      {retake === null ? null : <Retake {...retake} />}
    </>
  );
}

function Retake({ why, state, ask }: RetakeOffer) {
  const t = useCopy(voiceCopy);
  const result =
    state === 'asking' ? t('voice.retake.asking') : state === 'none' ? t('voice.retake.none') : '';
  return (
    <>
      <ErrorSummary message={state === 'offline' ? t('voice.retake.offline') : null} />
      <Status message={result} />
      {state === 'none' ? null : (
        <>
          <p className={ui.text}>{t(`voice.retake.${why}`)}</p>
          {why === 'lost' ? null : <p className={ui.text}>{t('voice.retake.replaces')}</p>}
          <p className={ui.muted}>{t('voice.retake.ends')}</p>
          <div className={ui.actions}>
            <button
              type="button"
              className={ui.button}
              disabled={state === 'asking'}
              onClick={() => ask()}
            >
              {t('voice.retake.button')}
            </button>
          </div>
        </>
      )}
    </>
  );
}
