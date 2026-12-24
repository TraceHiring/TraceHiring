// The evidence bucket (trace-evidence-<env>) as the stages' read-only EvidenceReader (spec d1 §5.1). Neutral,
// lead-wired code: only get and head reach the bucket through it, so no stage can write or delete evidence.
// M4 bridge: two exceptions, each for one side and one kind of file. The quality side stores and reads transcripts, the
// integrity side deletes a picture that was refused. Both check the key before the bucket is touched.
import type { EvidenceReader } from '@trace/shared/jobs';
import type { PictureEraser, SessionFiles, TranscriptStore } from '@trace/shared/stage-registry';
import { BINDING_UNAVAILABLE } from './handlers.js';

const unavailable = (): Promise<never> => Promise.reject(new Error(BINDING_UNAVAILABLE));

/** The evidence reader when the EVIDENCE binding is not configured: every read fails closed. */
export const unavailableEvidence: EvidenceReader = { get: unavailable, head: unavailable };

export const r2EvidenceReader = (bucket: R2Bucket): EvidenceReader => ({
  get: async (key) => {
    const object = await bucket.get(key);
    if (object === null) return null;
    return {
      size: object.size,
      customMetadata: object.customMetadata ?? {},
      text: () => object.text(),
      arrayBuffer: () => object.arrayBuffer(),
    };
  },
  head: async (key) => {
    const object = await bucket.head(key);
    if (object === null) return null;
    return { size: object.size, customMetadata: object.customMetadata ?? {} };
  },
});

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** One plain file name: no slash, and no dot at its start. */
const FILE = '[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}';
const TRANSCRIPT_KEY = new RegExp(`^sessions/(${UUID})/(${UUID})/transcripts/${FILE}$`);
/** The pictures by name, the start photo and one folder for each kind (M4 spec §4.2). Spoken answers lie beside them. */
const PICTURE =
  'start_photo\\.jpg|(?:snapshot_still|server_still|flag_still)/[0-9]{1,4}\\.jpg|flag_clip/[0-9]{1,4}\\.frames';
const PICTURE_KEY = new RegExp(`^media/(${UUID})/(${UUID})/(?:${PICTURE})$`);

/** The constant errors for a key outside its own prefix: thrown before the bucket is touched. */
export const TRANSCRIPT_KEY_REFUSED = 'quality_transcript_key_refused';
export const PICTURE_KEY_REFUSED = 'integrity_picture_key_refused';

/** Whether the key has the pattern, and names exactly this org and session. */
const isOf = (pattern: RegExp, { orgId, sessionId }: SessionFiles, key: string): boolean => {
  const [, org, session] = pattern.exec(key) ?? [];
  return org !== undefined && org === orgId && session === sessionId;
};

/** Transcripts, the one thing the quality side writes to R2 (M5-16). R2 itself compares the bytes with the hash. */
export const r2TranscriptStore = (bucket: R2Bucket | undefined): TranscriptStore => {
  const at = (ids: SessionFiles, key: string): R2Bucket => {
    if (!isOf(TRANSCRIPT_KEY, ids, key)) throw new Error(TRANSCRIPT_KEY_REFUSED);
    if (bucket === undefined) throw new Error(BINDING_UNAVAILABLE);
    return bucket;
  };
  return {
    put: async (ids, key, body, sha256) => {
      const httpMetadata = { contentType: 'application/json' };
      await at(ids, key).put(key, body, { sha256, httpMetadata });
    },
    get: async (ids, key) => (await (await at(ids, key).get(key))?.text()) ?? null,
  };
};

/** A refused picture, the one thing the integrity side deletes from R2 (M4-18): only of the session it was asked for. */
export const r2PictureEraser = (bucket: R2Bucket | undefined): PictureEraser => ({
  delete: async (ids, key) => {
    if (!isOf(PICTURE_KEY, ids, key)) throw new Error(PICTURE_KEY_REFUSED);
    if (bucket === undefined) throw new Error(BINDING_UNAVAILABLE);
    await bucket.delete(key);
  },
});
