// The seam between the app and the recordings of one session (specs/m3b-candidate-experience.md B-19 to B-21, B-28). The app
// opens it once per session, keeps it while the receipt is on the screen, and wipes it at a withdrawal; the test screen and
// everything behind it are stream D7's, which adds here what its screens need. Types only.
import type { TraceApi } from '../api';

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

/** One session's recordings on this device: encrypted, sent again after an outage and after a reload. No method throws. */
export interface SessionVoice {
  readonly sessionId: string;
  upload(): VoiceUpload;
  /** Calls back on every change until the returned function is called. */
  onUpload(listener: (upload: VoiceUpload) => void): () => void;
  /** Stops sending and deletes the session's store (a withdrawal, a settled session). */
  wipe(): Promise<void>;
  /** Stops sending and keeps the store: another page, or the next load, goes on. */
  close(): void;
}

/** `openVoice` in `voice/session-voice.ts`: loaded only for a test that can have voice questions. */
export type OpenVoice = (deps: OpenVoiceDeps) => Promise<SessionVoice>;
