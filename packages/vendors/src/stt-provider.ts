// SttProvider (specs/m5-scoring.md §4.5, M5-15): speech to text as submit / fetch / delete, because telling speakers apart is a batch
// feature that can take minutes. This file holds ONLY the interface and its limits. The mock is stream T2's; no adapter names a vendor
// before the founder has chosen one (ABH-86, A5-42).
//
// The request carries no id of ours, and there is no option for emotion, stress, accent, gender or age (rule 7).
// What a vendor answers is untrusted: a reference must match STT_JOB_REF, a transcript is parsed strictly against TRANSCRIPT_LIMITS.

/** A reference of the vendor's, before it becomes part of a URL. */
export const STT_JOB_REF = /^[A-Za-z0-9_-]{8,128}$/;
export const TRANSCRIPT_LIMITS = Object.freeze({
  segments: 2000,
  /** All segments together, in UTF-16 units. */
  characters: 20_000,
  words: 20_000,
  /** A voice answer is at most 300 s (VOICE_ITEM_LIMITS), with room for the vendor's rounding. */
  endMs: 330_000,
} as const);

export interface SttRequest {
  audio: ArrayBuffer;
  /** One of VOICE_MIMES (@trace/shared/voice-policy). */
  mime: string;
  /** The languages that may be spoken, e.g. `en`, `hi`: a mix is normal. */
  languages: readonly string[];
  diarise: true;
}

export interface TranscriptSegment {
  startMs: number;
  endMs: number;
  /** Valid inside one file only. Dropped after the second speaker's time is counted; never stored. */
  speaker: number;
  text: string;
}
export interface TimedWord {
  startMs: number;
  endMs: number;
  confPermille: number;
}
export interface Transcript {
  language: string;
  segments: readonly TranscriptSegment[];
  /** Absent when the vendor gives no word times. */
  words?: readonly TimedWord[];
  modelId: string;
  adapterVersion: string;
}

/** Why a job failed for good, as far as a caller may know. */
export const STT_ERROR_CODES = ['bad_audio', 'too_long', 'vendor_failed'] as const;
export type SttErrorCode = (typeof STT_ERROR_CODES)[number];
export type SttFetchResult =
  | { state: 'pending' }
  | { state: 'done'; result: Transcript }
  | { state: 'failed'; code: SttErrorCode };

/** Each method rejects with a `VendorError`. `delete` succeeds for a reference the vendor no longer knows. */
export interface SttProvider {
  submit(req: SttRequest, opts?: { signal?: AbortSignal }): Promise<{ jobRef: string }>;
  fetch(jobRef: string, opts?: { signal?: AbortSignal }): Promise<SttFetchResult>;
  delete(jobRef: string, opts?: { signal?: AbortSignal }): Promise<void>;
}
