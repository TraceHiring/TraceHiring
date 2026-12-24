// The voice answer policy (specs/m3b-candidate-experience.md B-16, B-19, B-20). Versioned config: the SessionDO pins the id at
// first start. A later version is a new constant, never an edit. No zod here: the candidate app bundles this file.

/** The exact types the DO stores, with the file extension of the assembled object. */
export const VOICE_MIME_EXT = Object.freeze({
  'audio/webm;codecs=opus': 'webm',
  'audio/ogg;codecs=opus': 'ogg',
  'audio/mp4;codecs=mp4a.40.2': 'm4a',
  'audio/mp4': 'm4a',
} as const);
export type VoiceMime = keyof typeof VOICE_MIME_EXT;
/** In the order the recorder asks for them. */
export const VOICE_MIMES = Object.freeze(Object.keys(VOICE_MIME_EXT) as VoiceMime[]);

export const VOICE_POLICY_V1 = Object.freeze({
  id: 'voice-v1',
  timesliceMs: 5000,
  audioBitsPerSecond: 32_000,
  chunkMaxBytes: 262_144,
  assembledMaxBytes: 5_242_880,
  noAudioSeconds: 20,
  voiceUploadGraceSeconds: 900,
  attemptsMax: 2,
  /** How much audio beyond the end the one open attempt may still hold (B-20). */
  endSlackSeconds: 5,
} as const);

/** What a browser calls its recording, as one of the stored types: `audio/webm; codecs="opus"` is ours too. */
export function voiceMime(raw: string): VoiceMime | null {
  const norm = raw.toLowerCase().replace(/[\s"]/g, '');
  return (VOICE_MIMES as readonly string[]).includes(norm) ? (norm as VoiceMime) : null;
}

/**
 * Where one attempt's audio is stored (B-19, W0-20). `drawPosition` is the place in the section's own draw, from 1, which is
 * what `session_items.position` holds; the position the candidate's app uses counts over the whole test and is never part
 * of a key. The database guard builds the same key and refuses any other.
 */
export interface VoicePlace {
  orgId: string;
  sessionId: string;
  sectionId: string;
  drawPosition: number;
  attempt: number;
}
const attemptOf = (p: VoicePlace): string => `${p.sectionId}-${p.drawPosition}-${p.attempt}`;
export const voiceObjectKey = (place: VoicePlace, mime: VoiceMime): string =>
  `media/${place.orgId}/${place.sessionId}/voice/${attemptOf(place)}.${VOICE_MIME_EXT[mime]}`;
/** A chunk on its way: deleted at assembly or at the end of the settle window, and by R2 itself after 3 days. */
export const voicePartKey = (place: VoicePlace, chunk: number, sha256: string): string =>
  `voice-parts/${place.orgId}/${place.sessionId}/${attemptOf(place)}/${chunk}-${sha256}.part`;

/** B-19: how many chunks an attempt with `allowedSeconds` of audio may have; two more than needed for timer jitter. */
export const voiceChunksMax = (allowedSeconds: number): number =>
  Math.ceil((allowedSeconds * 1000) / VOICE_POLICY_V1.timesliceMs) + 2;
