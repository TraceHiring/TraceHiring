// Sealing one piece of a recording (specs/m3b-candidate-experience.md B-21): AES-GCM with the session's buffer key (M3a A-12), a
// random IV, and the piece's place as additional data, so a piece moved to another session, question, attempt or number
// does not open. The type of the recording is sealed with it: nothing readable says that this is sound.
import { VOICE_MIMES, type VoiceMime } from '@trace/shared/voice-policy';
import type { SealedPiece, VoicePlace } from './store';

const encoder = new TextEncoder();

const placeOf = (
  sessionId: string,
  { sectionId, position, attempt }: VoicePlace,
  chunk: number,
): Uint8Array<ArrayBuffer> =>
  encoder.encode(`${sessionId}|voice|${sectionId}|${position}|${attempt}|${chunk}`);

export const sealPiece = async (
  key: CryptoKey,
  sessionId: string,
  place: VoicePlace,
  chunk: number,
  { mime, bytes }: { mime: VoiceMime; bytes: Uint8Array },
): Promise<SealedPiece> => {
  const type = encoder.encode(mime);
  const plain = new Uint8Array(1 + type.length + bytes.length);
  plain[0] = type.length;
  plain.set(type, 1);
  plain.set(bytes, 1 + type.length);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = placeOf(sessionId, place, chunk);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, plain);
  plain.fill(0);
  return { iv, data };
};

/** Null when it was not sealed with this key for this place, or was changed since. */
export const openPiece = async (
  key: CryptoKey,
  sessionId: string,
  place: VoicePlace,
  chunk: number,
  { iv, data }: SealedPiece,
): Promise<{ mime: VoiceMime; bytes: Uint8Array } | null> => {
  try {
    const additionalData = placeOf(sessionId, place, chunk);
    const opened = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, key, data);
    const plain = new Uint8Array(opened);
    const at = 1 + (plain[0] ?? 0);
    const type = new TextDecoder().decode(plain.subarray(1, at));
    const mime = VOICE_MIMES.find((m) => m === type);
    return mime === undefined ? null : { mime, bytes: plain.slice(at) };
  } catch {
    return null;
  }
};
