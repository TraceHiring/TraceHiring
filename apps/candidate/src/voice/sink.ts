// Where a voice recording goes (specs/m3b-candidate-experience.md B-16, B-19, B-21, SEC-13). The recorder and the voice screens
// know this interface only: in the test the sink encrypts, stores and uploads; in practice and in the device check it keeps
// the audio in memory for playback and nothing leaves the page. Fixed by the lead in Wave 0; stream D7 builds both sinks.
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';

type VoiceEvent<K extends ClientEventV3['kind']> = Extract<ClientEventV3, { kind: K }>;
type Manifest = VoiceEvent<'answer.voice'>;

export interface VoiceTake {
  /** The item's position in the test. */
  item: number;
  attempt: 1 | 2;
  /** One of the types the DO stores (voiceMime of `recorder.mimeType`). */
  mime: Manifest['mime'];
}

/** What the recorder knows when a take has ended. The sink adds the hashes and the byte count it computed itself. */
export type VoiceResult = Pick<Manifest, 'durationMs' | 'endedBy' | 'prepUsedMs' | 'ttfsMs'>;

export interface VoiceProgress {
  /** Chunks recorded, and chunks that are safe: acknowledged by the edge, or in memory for a practice sink. */
  recorded: number;
  safe: number;
}

export interface VoiceSink {
  /** The recorder fired `start` (never before it: a permission prompt must not count as a failed take, B-17). */
  begin(take: VoiceTake): void;
  /** Chunk `index` from 0, in order. The blob is handed over: the recorder keeps no reference to it. */
  chunk(index: number, blob: Blob): void;
  /** The take ended and its last chunk was handed over. Resolves when the manifest is queued, not when it is uploaded. */
  finish(result: VoiceResult): Promise<void>;
  /** The take broke on this device. Tells the edge; never asks for a retake by itself (B-17). */
  fail(reason: VoiceEvent<'voice.fail'>['reason']): void;
  /** Calls back on every change until the returned function is called. */
  onProgress(listener: (progress: VoiceProgress) => void): () => void;
  /** Drops what is held in memory and stops uploading (withdrawal, leaving practice). Idempotent. */
  dispose(): void;
}
