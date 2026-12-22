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

/** B-19: how many chunks an attempt with `allowedSeconds` of audio may have; two more than needed for timer jitter. */
export const voiceChunksMax = (allowedSeconds: number): number =>
  Math.ceil((allowedSeconds * 1000) / VOICE_POLICY_V1.timesliceMs) + 2;
