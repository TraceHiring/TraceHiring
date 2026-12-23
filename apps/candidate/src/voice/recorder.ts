// The only recorder of this app (specs/m3b-candidate-experience.md B-16, B-22; ADR-009, rule 8). The microphone opens when a
// recording begins and every track stops when it ends, however it ends: the candidate, the limit, the server's deadline, a
// pause, a submit, a lost microphone, the screen that goes away, or the consent that ends with the session. Where the sound
// goes is the sink's business (sink.ts); this file keeps no piece of it. Nothing here asks for a retake (B-17).
import { VOICE_MIMES, VOICE_POLICY_V1, voiceMime } from '@trace/shared/voice-policy';
import { isProof, type ConsentProof } from '../media/consent';
import { openMicrophone, stopStream } from '../media/permissions';
import { createOnset } from './onset';
import type { VoiceResult, VoiceSink, VoiceTake } from './sink';

export type EndedBy = VoiceResult['endedBy'];

/** Why nothing is being recorded: the candidate may try again. `broken`: the recorder did not start. */
export type RefusedWhy = 'denied' | 'missing' | 'unsupported' | 'broken';

export type RecordingPhase =
  /** The browser may be asking for the microphone. */
  | { kind: 'opening' }
  | { kind: 'recording'; startedAtMono: number; limitMs: number }
  /** The microphone is off; the last piece is on its way to the sink. */
  | { kind: 'ending' }
  | { kind: 'ended'; by: EndedBy }
  | { kind: 'refused'; why: RefusedWhy }
  /** Given up before anything was recorded, or the screen went away. */
  | { kind: 'dropped' };

export interface RecordingOptions {
  /** Null counts as a refusal: no microphone is asked for. */
  consent: ConsentProof | null;
  take: Omit<VoiceTake, 'mime'>;
  sink: VoiceSink;
  /**
   * The longest this recording may last from now on, and what ends it then. Asked when the recorder has started: the prompt for
   * the microphone may have taken some of the time that is left. `atMostMs`, if it is longer than what the candidate is told: only
   * the edge says that the time is over, and whoever asks it ends the recording with its answer; without one it ends then.
   */
  limit(): { ms: number; by: 'max' | 'deadline'; atMostMs?: number };
  /** From the serve to now. Asked when the recorder has started, so a permission prompt counts as preparation. */
  prepUsedMs(): number;
  onPhase(phase: RecordingPhase): void;
}

export interface Recording {
  phase(): RecordingPhase;
  /**
   * Ends it and hands over the rest. Resolves when the sink has the end of it, or at once when there is nothing to end.
   * While the browser still asks for the microphone nothing was recorded: it is given up.
   */
  end(by: EndedBy): Promise<void>;
  /** The screen is gone: the microphone goes off and nothing more is said about it. One that is ending ends as it was. */
  drop(): void;
}

/** A recorder that has not begun by then never will. */
export const STARTS_WITHIN_MS = 5_000;
/** The last piece comes right after `stop`; a recorder that says nothing more is not waited for. */
export const STOPS_WITHIN_MS = 3_000;
/** The longest preparation the edge takes (`answer.voice`): a longer one must not cost the candidate the recording. */
export const PREP_USED_MAX_MS = 7_200_000;

const typeToRecord = (): string | null => {
  if (typeof MediaRecorder === 'undefined') return null;
  return VOICE_MIMES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
};

export const startRecording = (options: RecordingOptions): Recording => {
  const { consent, take, sink } = options;
  let phase: RecordingPhase = { kind: 'opening' };
  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pieces = 0;
  let prepUsedMs = 0;
  let atMostMs = 0;
  let ending: Promise<void> | null = null;
  const onset = createOnset();
  let recorderStopped = () => undefined as void;
  const stopped = new Promise<void>((resolve) => {
    recorderStopped = resolve;
  });

  const enter = (next: RecordingPhase) => {
    phase = next;
    options.onPhase(next);
  };
  const release = () => {
    clearTimeout(timer);
    try {
      if (recorder !== null && recorder.state !== 'inactive') recorder.stop();
    } catch {
      // already over
    }
    stopStream(stream);
  };
  /** Nothing was recorded. */
  const refuse = (why: RefusedWhy) => {
    release();
    sink.fail(why === 'denied' ? 'mic_denied' : 'recorder_error');
    enter({ kind: 'refused', why });
  };

  const finish = async (by: EndedBy, startedAtMono: number): Promise<void> => {
    const measured = Math.round(performance.now() - startedAtMono);
    release();
    enter({ kind: 'ending' });
    let wait: ReturnType<typeof setTimeout> | undefined;
    const limitOfWait = new Promise<void>((resolve) => {
      wait = setTimeout(resolve, STOPS_WITHIN_MS);
    });
    await Promise.race([stopped, limitOfWait]);
    clearTimeout(wait);
    const ttfsMs = await onset.result();
    // A timer that fired late did not give more time to answer, and the edge takes no longer one (B-19).
    await sink.finish({
      durationMs: Math.min(measured, atMostMs),
      endedBy: by,
      prepUsedMs,
      ttfsMs,
    });
    enter({ kind: 'ended', by });
  };

  const drop = () => {
    if (phase.kind !== 'opening' && phase.kind !== 'recording') return;
    phase = { kind: 'dropped' };
    release();
  };
  const end = (by: EndedBy): Promise<void> => {
    if (ending !== null) return ending;
    if (phase.kind === 'opening') {
      release();
      enter({ kind: 'dropped' });
    }
    if (phase.kind !== 'recording') return Promise.resolve();
    ending = finish(by, phase.startedAtMono);
    return ending;
  };

  /**
   * The consent ends with the session, and the app has turned the microphone off: whatever the browser still says after that
   * is no part of the recording, and there is nobody to tell.
   */
  const consentEnded = (): boolean => {
    if (consent !== null && isProof(consent)) return false;
    drop();
    return true;
  };

  /** It ended by itself: every track is over, or the recorder broke. */
  const lost = (reason: 'track_ended' | 'recorder_error') => {
    if (phase.kind !== 'opening' && phase.kind !== 'recording') return;
    if (consentEnded()) return;
    if (phase.kind === 'opening') return refuse('broken');
    sink.fail(reason);
    void end('failure');
  };

  const begin = (mime: VoiceTake['mime']) => {
    clearTimeout(timer);
    const limit = options.limit();
    if (limit.ms <= 0) return void end(limit.by); // nothing was recorded, and there is no time to
    const limitMs = limit.ms;
    atMostMs = limit.atMostMs ?? limitMs;
    prepUsedMs = Math.min(PREP_USED_MAX_MS, Math.max(0, Math.round(options.prepUsedMs())));
    sink.begin({ ...take, mime });
    timer = setTimeout(() => void end(limit.by), atMostMs);
    enter({ kind: 'recording', startedAtMono: performance.now(), limitMs });
  };

  const run = async () => {
    await null; // the caller has this recording before it hears of it
    if (phase.kind !== 'opening') return;
    const type = typeToRecord();
    if (type === null) return refuse('unsupported');
    if (consent === null) return refuse('denied');
    const opened = await openMicrophone(consent);
    if (phase.kind !== 'opening') {
      if (opened.ok) stopStream(opened.stream); // given up while the browser was asking
      return;
    }
    if (!opened.ok) return isProof(consent) ? refuse(opened.reason) : drop();
    stream = opened.stream;
    try {
      recorder = new MediaRecorder(stream, {
        mimeType: type,
        audioBitsPerSecond: VOICE_POLICY_V1.audioBitsPerSecond, // a hint; the size is measured
      });
      const { mimeType } = recorder;
      recorder.onstart = () => {
        if (phase.kind !== 'opening' || consentEnded()) return;
        const mime = voiceMime(recorder?.mimeType || mimeType);
        if (mime === null) refuse('unsupported');
        else begin(mime);
      };
      recorder.ondataavailable = ({ data }) => {
        if ((phase.kind !== 'recording' && phase.kind !== 'ending') || data.size === 0) return;
        if (phase.kind === 'recording' && consentEnded()) return;
        onset.add(data);
        sink.chunk(pieces, data);
        pieces += 1;
      };
      recorder.onerror = () => lost('recorder_error');
      recorder.onstop = () => {
        recorderStopped();
        lost('track_ended');
      };
      for (const track of stream.getAudioTracks())
        track.addEventListener('ended', () => lost('track_ended'));
      timer = setTimeout(() => {
        if (phase.kind === 'opening') refuse('broken');
      }, STARTS_WITHIN_MS);
      recorder.start(VOICE_POLICY_V1.timesliceMs);
    } catch {
      if (phase.kind === 'opening') refuse('broken');
    }
  };
  void run();

  return { phase: () => phase, end, drop };
};
