// Voice attempts in the SessionDO (specs/m3b-candidate-experience.md B-17 to B-20, §3.4, §7.3, W0-17, W0-20): what is kept of
// each attempt, what a `voice.start`, a manifest and a chunk may do, when a retake is offered, and what the view and the
// mirrors say. Pure functions on one attempt, and `VoiceBook`, their storage. SessionCore calls them inside its transactions;
// the bytes are session-voice-store.ts's, and never in this storage.
//
// An attempt: `served` -> `open` (its start was acknowledged) -> `recorded` (the manifest binds its chunks) -> `complete`
// (assembled), or `incomplete` (what came was put together, or nothing was kept), or `skipped`. `closing`: no upload is taken
// any more and the alarm puts together what came. Every failure and count is context only, never a flag (rule 3).
import type { CandidateErrorCode } from '@trace/shared/contracts/candidate';
import type {
  RetakeReason,
  VoiceFailure,
  VoiceMirror,
  VoiceView,
} from '@trace/shared/contracts/m3b';
import {
  VOICE_POLICY_V1,
  voiceChunksMax,
  voiceObjectKey,
  voicePartKey,
  type VoiceMime,
  type VoicePlace,
} from '@trace/shared/voice-policy';
import { constantTimeEqual } from './encoding.js';
import type { SessionKv } from './session-core.js';
import { iso, type EventBody } from './session-evidence.js';

type ManifestEvent = Extract<EventBody, { kind: 'answer.voice' }>;

export interface ChunkReceipt {
  bytes: number;
  sha256: string;
  /** R2 has it. Before that the index is only reserved for this hash. */
  stored: boolean;
}

/** An assembled recording. */
export interface Recording {
  sha256: string;
  bytes: number;
  durationMs: number;
  durationUnverified: boolean;
  overLength: boolean;
}

export interface VoiceAttempt {
  /** The candidate's position, over the whole test; `drawPosition` is the place in the section's own draw (W0-20). */
  position: number;
  attempt: 1 | 2;
  sectionId: string;
  drawPosition: number;
  itemVersionId: string;
  /** The item's index among its section's stored items, and the time it gives to answer: a retake's are its own. */
  itemIndex: number;
  maxAnswerSeconds: number;
  /** The serve nonce of this attempt (M3a A-11). Never leaves the object but in the item answer. */
  nonce: string;
  servedAt: number;
  state: 'served' | 'open' | 'recorded' | 'complete' | 'incomplete' | 'skipped';
  /** When the recording began, by the object's clock (`beganAt`), the stream its start came on and the declared type. */
  startedAt: number | null;
  streamId: string | null;
  mime: VoiceMime | null;
  /** How much audio the attempt may hold (B-19's A), fixed at the start; the end of the test may shorten it. */
  allowedMs: number;
  chunks: Record<string, ChunkReceipt>;
  manifest: Pick<ManifestEvent, 'chunkSha256' | 'durationMs' | 'prepUsedMs' | 'ttfsMs'> | null;
  closing: boolean;
  failure: VoiceFailure | null;
  retakeGranted: boolean;
  /** The pool had no other question left (E11). */
  retakeUnavailable: boolean;
  /** Attempt 2: the item it replaces and why. */
  retakeOf: { itemVersionId: string; reason: RetakeReason } | null;
  /** Time in contact since the start while no first chunk came (B-17 a). */
  contactMs: number;
  firstChunkAt: number | null;
  lastChunkAt: number | null;
  chunksAfterEnd: number;
  recording: Recording | null;
}

const PREFIX = 'voice:';
const TRASH = 'voicetrash:';
const nameOf = (position: number, attempt: number): string =>
  `${String(position).padStart(3, '0')}:${attempt}`;

/** The attempts of a session in its storage, in position and attempt order, and the R2 keys still to delete. */
export class VoiceBook {
  readonly #kv: SessionKv;
  constructor(kv: SessionKv) {
    this.#kv = kv;
  }
  all(): VoiceAttempt[] {
    return [...this.#kv.list<VoiceAttempt>({ prefix: PREFIX })].map(([, a]) => a);
  }
  get(position: number, attempt: number): VoiceAttempt | undefined {
    return this.#kv.get<VoiceAttempt>(PREFIX + nameOf(position, attempt));
  }
  /** The attempt a position is at: the retake once it was served. */
  current(position: number): VoiceAttempt | undefined {
    return this.get(position, 2) ?? this.get(position, 1);
  }
  put(a: VoiceAttempt): void {
    this.#kv.put(PREFIX + nameOf(a.position, a.attempt), a);
  }
  /** Keys of objects nobody needs any more, until R2 took their deletion. */
  discard(name: string, keys: readonly string[]): void {
    if (keys.length === 0) return;
    const kept = this.#kv.get<string[]>(TRASH + name) ?? [];
    this.#kv.put(TRASH + name, [...new Set([...kept, ...keys])]);
  }
  trash(): { name: string; keys: string[] }[] {
    return [...this.#kv.list<string[]>({ prefix: TRASH })].map(([key, keys]) => ({
      name: key.slice(TRASH.length),
      keys,
    }));
  }
  deleted(name: string, keys: readonly string[]): void {
    const left = (this.#kv.get<string[]>(TRASH + name) ?? []).filter((k) => !keys.includes(k));
    if (left.length === 0) this.#kv.delete(TRASH + name);
    else this.#kv.put(TRASH + name, left);
  }
}

/** The name an attempt's parts are discarded under. */
export const trashName = (a: VoiceAttempt): string => nameOf(a.position, a.attempt);

// ---- keys (W0-20) ----------------------------------------------------------------------------------------------------

export interface SessionIds {
  orgId: string;
  sessionId: string;
}
const placeOf = (ids: SessionIds, a: VoiceAttempt): VoicePlace => ({
  orgId: ids.orgId,
  sessionId: ids.sessionId,
  sectionId: a.sectionId,
  drawPosition: a.drawPosition,
  attempt: a.attempt,
});
export const partKey = (ids: SessionIds, a: VoiceAttempt, chunk: number, sha256: string): string =>
  voicePartKey(placeOf(ids, a), chunk, sha256);
export const partKeys = (ids: SessionIds, a: VoiceAttempt): string[] =>
  Object.entries(a.chunks).map(([chunk, c]) => partKey(ids, a, Number(chunk), c.sha256));
/** The assembled object's key, or null before a start named the type. */
export const objectKey = (ids: SessionIds, a: VoiceAttempt): string | null =>
  a.mime === null ? null : voiceObjectKey(placeOf(ids, a), a.mime);

// ---- the life of an attempt ------------------------------------------------------------------------------------------

export const servedAttempt = (
  served: Pick<
    VoiceAttempt,
    | 'position'
    | 'attempt'
    | 'sectionId'
    | 'drawPosition'
    | 'itemVersionId'
    | 'itemIndex'
    | 'maxAnswerSeconds'
    | 'nonce'
    | 'servedAt'
    | 'retakeOf'
  >,
): VoiceAttempt => ({
  ...served,
  state: 'served',
  startedAt: null,
  streamId: null,
  mime: null,
  allowedMs: 0,
  chunks: {},
  manifest: null,
  closing: false,
  failure: null,
  retakeGranted: false,
  retakeUnavailable: false,
  contactMs: 0,
  firstChunkAt: null,
  lastChunkAt: null,
  chunksAfterEnd: 0,
  recording: null,
});

/** Started, and its audio neither settled nor given up. */
export const unsettled = (a: VoiceAttempt): boolean => a.state === 'open' || a.state === 'recorded';

/** Every chunk the manifest names is in R2. */
export const allStored = (a: VoiceAttempt): boolean =>
  a.manifest !== null && a.manifest.chunkSha256.every((_h, i) => a.chunks[i]?.stored === true);

/** The alarm has something to put together: the whole recording, or what came of a closed one. */
export const assemblyDue = (a: VoiceAttempt): boolean =>
  unsettled(a) && (a.closing || allStored(a));

/** The chunks that can be put together: from the first on, as far as they follow each other. */
export const storedPrefix = (a: VoiceAttempt): { chunk: number; sha256: string }[] => {
  const out: { chunk: number; sha256: string }[] = [];
  for (let chunk = 0; a.chunks[chunk]?.stored === true; chunk += 1) {
    out.push({ chunk, sha256: a.chunks[chunk]?.sha256 ?? '' });
  }
  return out;
};

/**
 * A failure the object saw itself (B-17). The first one is kept, but `interrupted` replaces `no_audio`: sound that comes late
 * undoes the second and not the first (W1-13). The first attempt of a running session gets its one retake.
 */
export const failed = (a: VoiceAttempt, reason: RetakeReason, running: boolean): VoiceAttempt => ({
  ...a,
  failure: reason === 'interrupted' && a.failure === 'no_audio' ? reason : (a.failure ?? reason),
  retakeGranted: a.retakeGranted || (running && a.attempt === 1),
});

/** Ended with nothing (more) kept. */
export const givenUp = (a: VoiceAttempt): VoiceAttempt => ({
  ...a,
  state: 'incomplete',
  closing: false,
  failure: a.failure ?? 'incomplete',
});

/** No upload any more: what came is put together by the alarm, or nothing came. */
export const closed = (a: VoiceAttempt): VoiceAttempt =>
  storedPrefix(a).length === 0 ? givenUp(a) : { ...a, closing: true };

/**
 * W1-13: sound that came late after all is no loss, so `no_audio` goes. An outage took the time to speak: `interrupted` stays,
 * however much of the recording arrives.
 */
export const assembled = (a: VoiceAttempt, recording: Recording, whole: boolean): VoiceAttempt => {
  if (!whole) return { ...givenUp(a), recording };
  const failure = a.failure === 'interrupted' ? a.failure : null;
  return { ...a, state: 'complete', closing: false, failure, recording };
};

/**
 * B-20: at the end of the test the one recording that still ran keeps what it may have recorded by then; its upload goes on.
 * Every other one without a manifest is closed.
 */
export const atEnd = (a: VoiceAttempt, ran: boolean, endAt: number): VoiceAttempt => {
  if (a.state !== 'open') return a;
  if (!ran) return closed(a);
  const slack = VOICE_POLICY_V1.endSlackSeconds * 1000;
  const allowedMs = Math.min(a.allowedMs, endAt - (a.startedAt ?? endAt) + slack);
  return { ...a, allowedMs };
};

// ---- contact (B-17 a, d) ------------------------------------------------------------------------------------------------

/** The page sends something every 10 s: a longer silence is time without contact. */
const CONTACT_GAP_MS = 15_000;

/** A contact at `now` after one at `last`, no outage between them. The manifest may be here before the first chunk (W1-14). */
export const inContact = (a: VoiceAttempt, last: number, now: number): VoiceAttempt => {
  if (!unsettled(a) || a.closing || a.failure !== null || a.chunks[0]?.stored === true) return a;
  if (a.startedAt === null || now - last > CONTACT_GAP_MS) return a;
  const contactMs = a.contactMs + Math.max(0, now - Math.max(last, a.startedAt));
  const next = { ...a, contactMs };
  return contactMs >= VOICE_POLICY_V1.noAudioSeconds * 1000 ? failed(next, 'no_audio', true) : next;
};

// ---- events ---------------------------------------------------------------------------------------------------------------

/**
 * What an event did: it is stored (`ok`); acknowledged and not applied (`refused`; `nonce`: because it carries another serve's
 * nonce); or it can never be valid for the session (`bad`).
 */
export type Taken = 'ok' | 'refused' | 'nonce' | 'bad';
export type Moved = { taken: 'ok'; a: VoiceAttempt } | { taken: Exclude<Taken, 'ok'> };
const refused: Moved = { taken: 'refused' };

const wrongNonce = (a: VoiceAttempt, n: string): boolean => !constantTimeEqual(n, a.nonce);

export interface StartContext {
  /** When the start counts for the rules of the question: its arrival, or its stamp when an outage retired its stream. */
  at: number;
  /**
   * When the recording began, as far as the object can tell: no later than `at`. An outage too short to retire the stream holds the
   * start up, and that time is not taken from the answer (M3B-REV-1). Never before the question was served.
   */
  beganAt: number;
  streamId: string;
  /** The last instant a save is taken: the section's or the test's deadline, whichever is first, and its grace (W1-16). */
  lastSaveAt: number;
  /** The attempt started last in the session, which may still be recording. */
  latest: VoiceAttempt | undefined;
  /** The event comes from a stream an outage retired: that outage overlapped the recording. */
  outage: boolean;
  running: boolean;
}

/** At `at` the page may have been recording: the attempt has no manifest, and its time, with the slack, was not over. */
export const recordingAt = (a: VoiceAttempt, at: number): boolean =>
  a.state === 'open' &&
  !a.closing &&
  at <= (a.startedAt ?? 0) + a.allowedMs + VOICE_POLICY_V1.endSlackSeconds * 1000;

/**
 * B-19: one recording at a time. It counts as running until its time is up, unless it failed, was closed, or the page that
 * made it is gone (a reload or a new login has its own stream).
 */
const stillRecording = (a: VoiceAttempt | undefined, ctx: StartContext): boolean =>
  a !== undefined && a.failure === null && a.streamId === ctx.streamId && recordingAt(a, ctx.at);

export const start = (
  a: VoiceAttempt | undefined,
  body: { attempt: number; n: string; mime: VoiceMime },
  ctx: StartContext,
): Moved => {
  if (a === undefined || a.attempt !== body.attempt) return refused;
  if (wrongNonce(a, body.n)) return { taken: 'nonce' };
  if (a.state !== 'served' || stillRecording(ctx.latest, ctx)) return refused;
  if (ctx.at >= ctx.lastSaveAt) return refused;
  const startedAt = Math.min(ctx.at, Math.max(ctx.beganAt, a.servedAt));
  const allowedMs = Math.min(a.maxAnswerSeconds * 1000, ctx.lastSaveAt - startedAt);
  const open: VoiceAttempt = {
    ...a,
    state: 'open',
    startedAt,
    streamId: ctx.streamId,
    mime: body.mime,
    allowedMs,
  };
  return { taken: 'ok', a: ctx.outage ? failed(open, 'interrupted', ctx.running) : open };
};

/** B-8: an answer that is not spoken. A recording that already has sound is not thrown away for it. */
export const skip = (a: VoiceAttempt | undefined, n: string): Moved => {
  if (a === undefined) return refused;
  if (wrongNonce(a, n)) return { taken: 'nonce' };
  if (a.state !== 'served' && !(a.state === 'open' && Object.keys(a.chunks).length === 0)) {
    return refused;
  }
  return { taken: 'ok', a: { ...a, state: 'skipped', closing: false } };
};

/**
 * The manifest (B-19, SEC2-1): from here on only its hashes are taken. Chunks that came before and are not in it make the
 * recording corrupt: it is never put together.
 */
export const finish = (
  a: VoiceAttempt | undefined,
  body: ManifestEvent,
  running: boolean,
): Moved => {
  if (a === undefined) return refused;
  if (wrongNonce(a, body.n)) return { taken: 'nonce' };
  if (a.state !== 'open' || a.closing || a.mime !== body.mime) return refused;
  if (
    body.durationMs > a.allowedMs + 1000 ||
    body.chunkSha256.length > voiceChunksMax(a.allowedMs / 1000)
  ) {
    return refused;
  }
  const { chunkSha256, durationMs, prepUsedMs, ttfsMs } = body;
  const recorded: VoiceAttempt = {
    ...a,
    state: 'recorded',
    manifest: { chunkSha256, durationMs, prepUsedMs, ttfsMs },
  };
  const other = Object.entries(a.chunks).some(([i, c]) => chunkSha256[Number(i)] !== c.sha256);
  return { taken: 'ok', a: other ? givenUp(failed(recorded, 'corrupt', running)) : recorded };
};

// ---- chunks (B-19, §7.3) --------------------------------------------------------------------------------------------------

export interface ChunkInput {
  index: number;
  /** Of the body, by the object itself. */
  sha256: string;
  bytes: number;
  mime: VoiceMime;
}

/** `put`: store it (one that R2 already has is answered before this). Else why not. */
export const admit = (a: VoiceAttempt, c: ChunkInput): 'put' | CandidateErrorCode => {
  if (a.startedAt === null) return 'conflict';
  if (c.mime !== a.mime) return 'bad_media';
  const kept = a.chunks[c.index];
  if (c.index >= voiceChunksMax(a.allowedMs / 1000) || c.bytes > VOICE_POLICY_V1.chunkMaxBytes) {
    return 'too_large';
  }
  if (!unsettled(a) || a.closing) return 'upload_closed';
  if (kept !== undefined) return kept.sha256 === c.sha256 ? 'put' : 'conflict';
  if (a.manifest !== null && a.manifest.chunkSha256[c.index] !== c.sha256) return 'conflict';
  return receivedBytes(a) + c.bytes > VOICE_POLICY_V1.assembledMaxBytes ? 'too_large' : 'put';
};
/** What was reserved so far: the cap holds against bodies that are still on their way (SEC-1). */
const receivedBytes = (a: VoiceAttempt): number =>
  Object.values(a.chunks).reduce((sum, c) => sum + c.bytes, 0);

export const reserve = (a: VoiceAttempt, c: ChunkInput): VoiceAttempt => ({
  ...a,
  chunks: { ...a.chunks, [c.index]: { bytes: c.bytes, sha256: c.sha256, stored: false } },
});

/** R2 took the chunk at `now`. Null when the attempt was closed meanwhile: nobody will read it. */
export const stored = (
  a: VoiceAttempt | undefined,
  c: ChunkInput,
  now: number,
  afterEnd: boolean,
): VoiceAttempt | null => {
  const kept = a?.chunks[c.index];
  if (a === undefined || kept?.sha256 !== c.sha256 || !unsettled(a) || a.closing) return null;
  if (kept.stored) return a;
  return {
    ...a,
    chunks: { ...a.chunks, [c.index]: { ...kept, stored: true } },
    firstChunkAt: a.firstChunkAt ?? now,
    lastChunkAt: now,
    chunksAfterEnd: a.chunksAfterEnd + (afterEnd ? 1 : 0),
  };
};

/**
 * B-20, SEC-10: until when an attempt may still be uploaded. No limit while the test runs, 15 minutes after its end, a suspended
 * session's own tail window, nothing once the candidate withdrew.
 */
export const uploadDeadline = (session: {
  state: 'in_progress' | 'ended' | 'suspended' | 'withdrawn';
  endAt?: number;
  tailWindowEnd?: number;
}): number => {
  if (session.state === 'in_progress') return Number.POSITIVE_INFINITY;
  if (session.state === 'ended' && session.endAt !== undefined) {
    return session.endAt + VOICE_POLICY_V1.voiceUploadGraceSeconds * 1000;
  }
  if (session.state === 'suspended') return session.tailWindowEnd ?? Number.NEGATIVE_INFINITY;
  return Number.NEGATIVE_INFINITY;
};

// ---- what the page and the mirrors read ----------------------------------------------------------------------------------

/** B-17: `here`: the session runs, its section is open and this is its current question. */
export const retakeOffered = (a: VoiceAttempt, here: boolean): boolean =>
  here &&
  a.attempt === 1 &&
  a.retakeGranted &&
  !a.retakeUnavailable &&
  a.state !== 'skipped' &&
  // All here, or about to be put together: nothing is lost, unless an outage cut into it (W1-13).
  (a.failure === 'interrupted' || !(a.state === 'complete' || (unsettled(a) && allStored(a))));

/** The attempts a view or an ack shows: those that were started or skipped. */
export const viewOf = (
  attempts: readonly VoiceAttempt[],
  here: (position: number) => boolean,
): VoiceView[] =>
  attempts.flatMap((a) =>
    a.state === 'served'
      ? []
      : [
          {
            position: a.position,
            attempt: a.attempt,
            state: a.closing && !allStored(a) ? 'incomplete' : a.state,
            // The retake was served: the offer is taken.
            retakeOffered:
              !attempts.some((b) => b.position === a.position && b.attempt > a.attempt) &&
              retakeOffered(a, here(a.position)),
          },
        ],
  );

/** `voice[]` of a message (§3.4): every attempt that was started. Metadata only. */
export const mirrorOf = (ids: SessionIds, attempts: readonly VoiceAttempt[]): VoiceMirror[] =>
  attempts.flatMap((a) => {
    if (a.mime === null) return [];
    const { recording: r } = a;
    return [
      {
        sectionId: a.sectionId,
        position: a.position,
        attempt: a.attempt,
        itemVersionId: a.itemVersionId,
        r2Key: r === null ? null : objectKey(ids, a),
        sha256: r?.sha256 ?? null,
        bytes: r?.bytes ?? receivedBytes(a),
        durationMs: r?.durationMs ?? 0,
        mime: a.mime,
        complete: a.state === 'complete',
        failure: a.failure,
        prepUsedMs: a.manifest?.prepUsedMs ?? null,
        ttfsMs: a.manifest?.ttfsMs ?? null,
        durationUnverified: r?.durationUnverified ?? false,
        overLength: r?.overLength ?? false,
        firstChunkAt: a.firstChunkAt === null ? null : iso(a.firstChunkAt),
        lastChunkAt: a.lastChunkAt === null ? null : iso(a.lastChunkAt),
        chunksAfterEnd: a.chunksAfterEnd,
      },
    ];
  });
