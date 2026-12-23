// A recording's bytes (specs/m3b-candidate-experience.md B-19, B-20): its parts and the assembled object, in R2 only. The
// object's own storage never holds them. Keys come from session-voice.ts; nothing here logs.
import { sha256HexBytes } from './encoding.js';
import {
  allStored,
  objectKey,
  partKey,
  storedPrefix,
  type Recording,
  type SessionIds,
  type VoiceAttempt,
} from './session-voice.js';
import { durationOf } from './session-voice-duration.js';

/** The evidence bucket as the voice answers use it. Every call throws when R2 is unavailable. */
export interface VoiceBucket {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  /** At most 1,000 keys; one that is not there is no error. */
  delete(keys: string[]): Promise<void>;
}

export type Assembly =
  | { kind: 'stored'; recording: Recording; whole: boolean }
  /** A part is gone or is not what was received, and the recording would be whole without that (B-17 b). */
  | { kind: 'corrupt' }
  /** Not even the first part can be read. */
  | { kind: 'nothing' };

/**
 * Reads an attempt's parts again, hashes them again, joins them in order and writes the object: the whole recording when the
 * manifest's chunks are all there, else the parts up to the first missing one. Repeating it writes the same bytes.
 */
export const assemble = async (
  bucket: VoiceBucket,
  ids: SessionIds,
  a: VoiceAttempt,
): Promise<Assembly> => {
  const key = objectKey(ids, a);
  if (key === null || a.mime === null) return { kind: 'nothing' };
  const whole = allStored(a);
  const wanted = storedPrefix(a);
  const read = await Promise.all(
    wanted.map(async ({ chunk, sha256 }) => {
      const body = await bucket.get(partKey(ids, a, chunk, sha256));
      return body !== null && (await sha256HexBytes(body)) === sha256 ? body : null;
    }),
  );
  const bad = read.indexOf(null);
  if (bad >= 0 && whole) return { kind: 'corrupt' };
  const parts = read.slice(0, bad < 0 ? read.length : bad).filter((p) => p !== null);
  if (parts.length === 0) return { kind: 'nothing' };
  const body = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    body.set(part, at);
    at += part.length;
  }
  const measured = durationOf(a.mime, body);
  await bucket.put(key, body, a.mime);
  return {
    kind: 'stored',
    whole,
    recording: {
      sha256: await sha256HexBytes(body),
      bytes: body.length,
      durationMs: measured ?? (whole ? (a.manifest?.durationMs ?? 0) : 0),
      durationUnverified: measured === null,
      overLength: measured !== null && measured > a.allowedMs + 1000,
    },
  };
};
