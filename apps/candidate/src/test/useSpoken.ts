// The spoken answers of the test screen (specs/m3b-candidate-experience.md B-16 to B-21, §4.4): one recording at a time, what the
// edge says of every attempt, and what both mean for the question on the screen. The recorder, the store and the sending
// are voice/**; the events go through the stream of the test like every other.
import type { VoiceView } from '@trace/shared/contracts/candidate';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AnyItem } from '../api';
import type { ConsentProof } from '../media/consent';
import type { SessionVoices } from '../session-voices';
import type { RetakeOffer, VoiceStatus } from '../voice/VoiceItem';
import {
  startRecording,
  type EndedBy,
  type Recording,
  type RecordingPhase,
} from '../voice/recorder';
import type { VoiceEventBody, VoiceTakes, VoiceTakeState } from '../voice/types';

export type SpokenItem = Extract<AnyItem, { kind: 'voice' }>;
export const isSpoken = (item: AnyItem | undefined): item is SpokenItem => item?.kind === 'voice';

/**
 * How long a recording waits for the edge to say that the time is over (SPEC-B-1). The edge takes what was recorded up to 60 s
 * after the deadline (B-19); the rest is for this page's reading of its clock.
 */
const WAITS_FOR_THE_EDGE_MS = 30_000;
const NO_TAKE: VoiceTakeState = { state: 'none', sent: 0, total: 0 };
const NEVER = () => () => undefined;
const nameOf = (position: number, attempt: number) => `${position}/${attempt}`;

/** What the edge and this device know of an attempt, as one state for the candidate. `madeHere`: by this page. */
export const statusOf = (
  server: VoiceView['state'] | undefined,
  take: VoiceTakeState,
  madeHere: boolean,
  attempt: 1 | 2,
): VoiceStatus => {
  // The edge offers a new recording some 20 s after it began one whose first piece never comes (B-17 a). Until it closes the
  // attempt, moving on would end that chance.
  const mayBeOffered = attempt === 1 && (server === 'open' || server === 'recorded');
  const broken: VoiceStatus = { kind: mayBeOffered ? 'failed' : 'lost' };
  if (server === 'skipped') return { kind: 'skipped' };
  if (server === 'complete') return { kind: 'saved' };
  if (server === 'incomplete') return { kind: 'lost' };
  if (madeHere) {
    if (take.state === 'lost') return broken;
    if (take.state === 'sent') return { kind: 'saved' };
    return { kind: 'saving', sent: take.sent, total: take.total };
  }
  if (server === 'open') return { kind: 'cut', last: attempt === 2 };
  // An earlier page recorded it to its end. What this device still holds of it is on its way; else the edge puts it together.
  if (server === 'recorded') {
    if (take.state === 'lost') return broken;
    return take.state === 'sending'
      ? { kind: 'saving', sent: take.sent, total: take.total }
      : { kind: 'saving', sent: 0, total: 0 };
  }
  return { kind: 'fresh' };
};

const whyOf = ({ kind }: VoiceStatus): RetakeOffer['why'] => {
  if (kind === 'saved') return 'interrupted';
  if (kind === 'saving') return 'slow';
  return kind === 'cut' ? 'cut' : 'lost';
};

export interface SpokenDeps {
  /** The session can have voice questions. */
  active: boolean;
  voices: SessionVoices;
  sessionToken: string;
  sessionId: string;
  consent: ConsentProof | null;
  /** From the view the screen opened with. */
  attempts: readonly VoiceView[];
  /** The question on the screen, if it is a spoken one. */
  item: SpokenItem | null;
  serverNowMs(): number;
  /** When the recording has to end at the latest, on the edge's clock: the section's deadline or the test's. */
  deadlineMs(): number;
  /** Queues an event on the test's stream; nothing once the screen is over. */
  emit(event: VoiceEventBody): void;
}

export type RetakeState = Exclude<RetakeOffer['state'], 'offered'>;

export const useSpoken = (deps: SpokenDeps) => {
  const { active, voices, sessionToken, sessionId, item } = deps;
  /** Undefined while it loads; null when its code could not be loaded. */
  const [takes, setTakes] = useState<VoiceTakes | null | undefined>(undefined);
  const [tries, setTries] = useState(0);
  const [attempts, setAttempts] = useState<readonly VoiceView[]>(deps.attempts);
  const latest = useRef(deps.attempts);
  const takesRef = useRef<VoiceTakes | null>(null);
  const current = useRef<Recording | null>(null);
  /** A recording runs or is being handed over. */
  const [running, setRunning] = useState(false);
  const [made, setMade] = useState<ReadonlySet<string>>(() => new Set());
  /** Questions the candidate left without an answer here, before the edge says so. */
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(() => new Set());
  const [retakes, setRetakes] = useState<Record<number, RetakeState | undefined>>({});

  useEffect(() => {
    if (!active) return;
    let here = true;
    void voices.open({ sessionToken, sessionId }).then((voice) => {
      if (!here) return;
      takesRef.current = voice?.takes ?? null;
      takesRef.current?.known(latest.current);
      setTakes(takesRef.current);
    });
    return () => {
      here = false;
    };
  }, [active, voices, sessionToken, sessionId, tries]);

  // Their code was missing and came later: the app has opened them then.
  useEffect(() => {
    if (takes !== null) return;
    return voices.subscribe(() => setTries((n) => n + 1));
  }, [takes, voices]);

  const take = useSyncExternalStore(
    takes?.onTake ?? NEVER,
    () => (item === null ? NO_TAKE : (takes?.take(item.position, item.attempt) ?? NO_TAKE)),
    () => NO_TAKE,
  );
  const kept = useSyncExternalStore(
    takes?.onTake ?? NEVER,
    () => takes?.kept() ?? true,
    () => true,
  );

  /** What an ack or a view says of the attempts. */
  const known = useCallback(
    (list: readonly VoiceView[]) => {
      if (takesRef.current === null)
        voices.known(sessionId, list); // told when they are open
      else takesRef.current.known(list);
      if (JSON.stringify(list) === JSON.stringify(latest.current)) return;
      latest.current = list;
      setAttempts(list);
    },
    [voices, sessionId],
  );

  /** Ends the recording that runs, if one does, and resolves when its end is queued. Null: there is none. */
  const end = useCallback((by: EndedBy): Promise<void> | null => {
    const recording = current.current;
    return recording === null ? null : recording.end(by);
  }, []);

  /** Starts a recording for the question on the screen. Null: no time is left for one. */
  const record = (
    spoken: SpokenItem,
    onPhase: (phase: RecordingPhase) => void,
  ): Recording | null => {
    const { position, attempt, maxAnswerSeconds, sectionId, nonce } = spoken;
    const most = maxAnswerSeconds * 1_000;
    const timeLeft = () => deps.deadlineMs() - deps.serverNowMs();
    if (timeLeft() <= 0) return null;
    const { emit } = deps;
    const sink = (takesRef.current as VoiceTakes).sink({
      ...{ sectionId, position, attempt, nonce, emit },
    });
    const recording: Recording = startRecording({
      consent: deps.consent,
      take: { item: position, attempt },
      sink,
      limit() {
        const left = timeLeft();
        if (left >= most) return { ms: most, by: 'max' };
        const atMostMs = Math.min(most, left + WAITS_FOR_THE_EDGE_MS);
        return { ms: left, by: atMostMs === most ? 'max' : 'deadline', atMostMs };
      },
      prepUsedMs: () => deps.serverNowMs() - Date.parse(spoken.servedAt),
      onPhase(phase) {
        if (phase.kind === 'recording') {
          setMade((m) => new Set(m).add(nameOf(position, attempt)));
          setRunning(true);
        } else if (phase.kind !== 'ending') {
          if (current.current === recording) current.current = null;
          setRunning(false);
        }
        onPhase(phase);
      },
    });
    current.current = recording;
    return recording;
  };

  const server = attempts.find((a) => a.position === item?.position && a.attempt === item.attempt);
  const status: VoiceStatus =
    item === null
      ? { kind: 'fresh' }
      : skipped.has(nameOf(item.position, item.attempt))
        ? { kind: 'skipped' }
        : statusOf(
            server?.state,
            take,
            made.has(nameOf(item.position, item.attempt)),
            item.attempt,
          );
  const asked = item === null ? undefined : retakes[item.position];
  // Once it was asked for, the offer stays until there is an answer, whatever an ack says: the edge may have served the new
  // question and ended the offer while its answer was lost on the way. It then answers with that question again.
  const offer: Omit<RetakeOffer, 'ask'> | null =
    item?.attempt !== 1 || running || (server?.retakeOffered !== true && asked === undefined)
      ? null
      : { why: whyOf(status), state: asked ?? 'offered' };

  return {
    ready: takes,
    /** The code of the recordings could not be loaded: once more. */
    tryAgain: () => {
      setTakes(undefined);
      setTries((n) => n + 1);
    },
    known,
    refused: (position: number, attempt: number) => takesRef.current?.refused(position, attempt),
    startRefused(position: number, attempt: number) {
      if (takesRef.current === null) voices.startRefused(sessionId, position, attempt);
      else takesRef.current.startRefused(position, attempt);
    },
    retaken: (position: number) => takesRef.current?.retaken(position),
    heardAt: () => takesRef.current?.heardAt() ?? null,
    skip: (position: number, attempt: number) =>
      setSkipped((s) => new Set(s).add(nameOf(position, attempt))),
    setRetake: (position: number, state: RetakeState | undefined) =>
      setRetakes((r) => ({ ...r, [position]: state })),
    end,
    record,
    running,
    /** Everything recorded here that the edge does not have is on this device, not only in the memory of this page. */
    kept,
    status,
    offer,
    /** The question has a spoken answer. */
    answered: (position: number) =>
      attempts.some(
        (a) => a.position === position && (a.state === 'recorded' || a.state === 'complete'),
      ),
  };
};
