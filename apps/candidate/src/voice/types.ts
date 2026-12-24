// The seam between the app and the recordings of one session (specs/m3b-candidate-experience.md B-19 to B-21, B-28). The app
// opens it once per session, keeps it while the receipt is on the screen, and wipes it at a withdrawal; the test screen and
// everything behind it are stream D7's, which adds here what its screens need. Types only.
import type { ClientEventV3, VoiceView } from '@trace/shared/contracts/candidate';
import type { TraceApi } from '../api';
import type { VoiceSink } from './sink';

/** What still has to leave this device, for the receipt. Counts of pieces, never of words or seconds. */
export type VoiceUpload =
  /** No recording waits here: there was none, or all of them arrived. */
  | { kind: 'none' }
  | { kind: 'sending'; sent: number; total: number }
  | { kind: 'done' }
  /** The edge takes no more of them: something did not arrive in time. */
  | { kind: 'incomplete' };

export interface OpenVoiceDeps {
  api: Pick<TraceApi, 'voiceChunk' | 'bufferKey'>;
  /** The session token, or after the end the settle or tail grant. */
  sessionToken: string;
  sessionId: string;
  /** From the answer that opened the session; absent: ask for it, as the buffer does (A-12). */
  bufferKey?: string | undefined;
}

type Unnumbered<E> = E extends unknown ? Omit<E, 'seq' | 't'> : never;
/** What a recording tells the edge, as the test screen queues it. */
export type VoiceEventBody = Unnumbered<
  Extract<ClientEventV3, { kind: 'voice.start' | 'answer.voice' | 'voice.fail' }>
>;

/** One attempt at one question of the test. */
export interface SinkOptions {
  sectionId: string;
  position: number;
  attempt: 1 | 2;
  /** The serve nonce of this attempt (M3a A-11). */
  nonce: string;
  /** Queues an event on the test's stream. */
  emit(event: VoiceEventBody): void;
}

/**
 * How far one recording is on its way from this device, in pieces. `none`: this device holds nothing of it and made none of
 * it. `sent`: every piece and its manifest arrived. `lost`: something of it can no longer arrive.
 */
export interface VoiceTakeState {
  state: 'none' | 'sending' | 'sent' | 'lost';
  sent: number;
  total: number;
}

/** The recordings of one session as the test screen makes and follows them. No method throws. */
export interface VoiceTakes {
  /** Where one recording of the test goes: encrypted into the store and, once the edge has its start, sent. */
  sink(options: SinkOptions): VoiceSink;
  /**
   * What the edge says of the attempts, from a view or an ack. Only this lets the pieces of a recording leave the device: the
   * edge lists an attempt once it took its `voice.start` (rule 8).
   */
  known(attempts: readonly VoiceView[]): void;
  /** The edge refused the manifest of this recording: it can never be complete. */
  refused(position: number, attempt: number): void;
  /**
   * The edge did not take the `voice.start` of this device's recording there: what it lists at that place is another one.
   * Nothing of this one leaves the device any more, whenever this is told (rule 8). One begun there later is a new one.
   */
  startRefused(position: number, attempt: number): void;
  /** The candidate took the retake of this question (W1-20): what an acknowledged manifest does not name goes. */
  retaken(position: number): void;
  /** `performance.now()` when the newest piece that the edge took was sent; null before one. The edge has heard of the page then. */
  heardAt(): number | null;
  /** Answers the same object until something changes. */
  take(position: number, attempt: number): VoiceTakeState;
  /** False while a piece that the edge does not have is only in this page's memory: the store is full, or takes nothing. */
  kept(): boolean;
  /** Calls back on every change of a recording until the returned function is called. */
  onTake(listener: () => void): () => void;
}

/** One session's recordings on this device: encrypted, sent again after an outage and after a reload. No method throws. */
export interface SessionVoice {
  readonly sessionId: string;
  upload(): VoiceUpload;
  /** Calls back on every change until the returned function is called. */
  onUpload(listener: (upload: VoiceUpload) => void): () => void;
  /** What the test screen records with, and what the app tells of the edge's lists. */
  readonly takes: VoiceTakes;
  /** Stops sending and deletes the session's store (a withdrawal, a settled session). */
  wipe(): Promise<void>;
  /** Stops sending and keeps the store: another page, or the next load, goes on. */
  close(): void;
}

/** `openVoice` in `voice/session-voice.ts`: loaded only for a test that can have voice questions. */
export type OpenVoice = (deps: OpenVoiceDeps) => Promise<SessionVoice>;
