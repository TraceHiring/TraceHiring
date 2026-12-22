// The SessionDO logic (specs/d1-demo-slice.md §4.4, D1-4; L-12, L-14, L-17, L-18, L-21). One object per invitation
// (`idFromName(invitation_id)` from verified claims only). The DO is the clock authority: `started_at` is set once
// from its own clock, the deadline is `started_at + durationSeconds`, events are accepted while the DO's time is at most
// `deadline + 60 s`, and one alarm at that instant auto-submits. The client's clock (`t`) is stored as T3 context and
// never reaches the deadline, coverage or signal times (AT-D37).
//
// Events arrive on streams (one per start or attach; a newer stream supersedes the older). Each stream numbers its own
// events from 1 (`seq`, client dedupe and the ack, high-water `hw`); the DO numbers every accepted event once,
// session-wide (`gseq`, L-14). At submit the final answer is rebuilt by replaying every accepted answer edit in `gseq`
// order. The evidence files and the one mirror message go to R2 and then to the mirror queue, with `mirror_state` and
// an alarm retry schedule; `mirror_state` reads `acked` only after the queue accepted the message.
//
// Storage is the object's synchronous SQLite-backed KV. Every request does its async hashing first and then reads,
// decides and writes in one synchronous block (inside `transaction`), so requests cannot interleave a read and a
// write. Nothing here logs a token, nonce, answer text, event payload or bytes: the logger gets ids and counts only.
//
// M3a (specs/m3a-session-authority.md §3): the object is the session authority. Every request whose token is live is a
// contact (A-1); a silence over 120 s is an outage whose whole length is credited within the pinned policy's caps
// (A-2, A-3, whole seconds §1.8), or the session is suspended for a recruiter (A-4, A-31; never an outcome, rule 2).
// An outage retires every older stream (A-7): its unacknowledged tail arrives by origin carry (A-13) inside a window.
// Each served position gets a serve nonce (A-11); every stored batch and server transition is linked into a hash
// chain in the same transaction (A-10); the browser's buffer key is held set-once (A-12); progress mirrors go out at
// start, section close, suspension and after tails (A-14), sent by the alarm only: no route waits for one. Every
// connectivity counter is context only (rule 3, A-8).
import { drawSeed } from '@trace/item-delivery';
import { CONNECTIVITY_POLICY_V1 } from '@trace/shared/connectivity-policy';
import type { VoiceView } from '@trace/shared/contracts/m3b';
import type { ChainTransitionData } from '@trace/shared/session-chain';
import {
  TestPackage,
  TestPackageV2,
  TestPackageV3,
  type CandidateErrorCode,
  type ClientEventV3,
  type MirrorQueueMessage,
  type PhotoSkippedReason,
  type Receipt,
  type ServedItem,
  type ServedItemV3,
  type SessionMirrorMessage,
  type SessionPeekRes,
  type SessionProgressMessage,
  type SessionState,
  type SessionStateV3,
  type SessionView,
  type SessionViewV2,
  type SessionViewV3,
  type SessionWithdrawnMessage,
  type SuspendedSessionView,
  type SuspendedSessionViewV2,
  type SuspendedSessionViewV3,
} from '@trace/shared/contracts/candidate';
import type { Logger } from '@trace/shared/log';
import type { VoiceMime } from '@trace/shared/voice-policy';
import type { z } from 'zod';
import {
  constantTimeEqual,
  randomBase64Url,
  randomHex,
  sha256Hex,
  sha256HexBytes,
  utf8,
} from './encoding.js';
import type { WithdrawBeforeStart } from './lobby-record.js';
import { progressMessage, type ProgressKind } from './mirror-progress.js';
import {
  chainNdjson,
  chainStart,
  leavesOf,
  linkBatch,
  linkTransition,
  type ChainHead,
} from './session-chain-do.js';
import {
  applyCredit,
  applySuspend,
  contactAt,
  CURRENT_POLICY,
  initialConn,
  isPaused,
  pauseAt,
  policyOf,
  settleAt,
  suspendAt,
  withTail,
  type Conn,
} from './session-connectivity.js';
import type { SyncKvLike } from './otp-core.js';
import { isNoteEvent, Notes, notesMirror, nudgesShown, scratchText } from './session-notes.js';
import { extrasView, extraTimeOf, scaledHeader, type Extras } from './session-extras.js';
import { Intake, isVoiceEvent } from './session-intake.js';
import {
  endedSoFar,
  finalMessage,
  servedRows,
  withdrawnMessage,
  type ServedRows,
} from './session-last-message.js';
import { assemble, type Assembly, type VoiceBucket } from './session-voice-store.js';
import {
  admit,
  assembled,
  assemblyDue,
  atEnd,
  closed,
  failed,
  givenUp,
  inContact,
  objectKey,
  partKey,
  partKeys,
  reserve,
  retakeOffered,
  servedAttempt,
  stored as chunkStored,
  trashName,
  unsettled,
  uploadDeadline,
  viewOf,
  VoiceBook,
  type Taken,
  type VoiceAttempt,
} from './session-voice.js';
import { hasSignature } from './session-voice-duration.js';
import {
  applyAnswer,
  computeCoverage,
  eventsNdjson,
  finalAnswersBody,
  isAnswer,
  iso,
  receiptRefOf,
  replayAnswers,
  sameAnswers,
  type AnswerItem,
  type AnswerState,
  type EventBody,
  type PackageItem,
  type StoredEvent,
} from './session-evidence.js';
import {
  computeDraw,
  computeReplacement,
  headerOf,
  K2,
  PACKAGE_V2_MAX_BYTES,
  readDraw,
  readHeader,
  readItem,
  readItemMedia,
  sectionClocks,
  sectionOfPosition,
  slotAt,
  storePackageV2,
  type PackageV2,
  type PackageV2Item,
  type SectionClock,
  type Slot,
  type SlotContent,
  type StoredSeeds,
  type V2Header,
  type V2SectionMeta,
} from './session-core-v2.js';

/** Grace after the deadline for in-flight saves (§4.4, plan §12). */
export const GRACE_MS = 60_000;
/** A package v1 is at most 256 KB (§4.4); a package v2 at most PACKAGE_V2_MAX_BYTES (M1 §5). */
export const PACKAGE_MAX_BYTES = 256 * 1024;
/** Mirror retries after a failed send: 5 s, 15 s, 60 s, then every 5 min, for 24 h from submit (§4.4). */
export const MIRROR_BACKOFF_MS = [5_000, 15_000, 60_000] as const;
export const MIRROR_RETRY_EVERY_MS = 5 * 60_000;
export const MIRROR_GIVE_UP_MS = 24 * 60 * 60_000;
/** How long one delivery attempt holds the mirror before another path may try again (object reset mid-send). */
export const MIRROR_LEASE_MS = 30_000;

/**
 * Per-session storage caps (SEC-C1b-2), counted in the object's storage so they survive a restart: at most 50 000
 * stored events and 20 MB of stored event bytes (UTF-8 of each stored event's JSON). A batch that would pass either is
 * refused whole with 413 `too_large`. They keep the finalise pass and `events.ndjson` inside the object's memory.
 */
export const MAX_STORED_EVENTS = 50_000;
export const MAX_STORED_EVENT_BYTES = 20 * 1024 * 1024;
/**
 * Heartbeat thinning (SEC-C1b-2): a token bucket of `HEARTBEAT_BURST` stored heartbeats, refilled at one per 5 s of the
 * object's time. A heartbeat without a token is acknowledged (the stream's `seq` advances, dedupe holds) but not stored
 * and takes no `gseq`. The honest cadence (one per 10 s) never empties the bucket, so it is never thinned; a flood
 * stores at most one heartbeat per 5 s after the burst, which keeps every 10 s coverage window covered.
 */
export const HEARTBEAT_STORE_EVERY_MS = 5_000;
export const HEARTBEAT_BURST = 12;

/** Per-session request limits in fixed windows (§4.2): events 5 batches/s; attach and submit 6/min; items 60/min. */
export const SESSION_LIMITS = {
  events: { n: 5, windowMs: 1_000 },
  attach: { n: 6, windowMs: 60_000 },
  items: { n: 60, windowMs: 60_000 },
  submit: { n: 6, windowMs: 60_000 },
  // M1 R5-10: item images, at most 4 per served item (ServedItemV2.media).
  media: { n: 240, windowMs: 60_000 },
  // M3a A-12: the buffer key is set once; a few posts a minute cover a reload and a second device.
  bufferKey: { n: 6, windowMs: 60_000 },
  withdraw: { n: 6, windowMs: 60_000 },
  // M3b B-19: a chunk every 5 s; what was kept offline follows as fast as the line allows.
  voice: { n: 240, windowMs: 60_000 },
} as const;

/** M3a A-14: a suspended session's tail batches send at most one progress mirror a minute. */
export const TAIL_MIRROR_EVERY_MS = 60_000;
/** M3b B-20: how long after an upload window R2 is still asked for parts it does not give; then the recording is given up. */
export const VOICE_GIVE_UP_MS = 6 * 60 * 60_000;
type LimitBucket = keyof typeof SESSION_LIMITS;

/** The slice of `ctx.storage.kv` this logic uses: the OTP slice plus an ordered prefix listing. */
export interface SessionKv extends SyncKvLike {
  list<T = unknown>(options: { prefix: string }): Iterable<[string, T]>;
}

/** The read-only package source (edge code only ever calls get/head on it). Throws when unavailable. */
export interface PackageSource {
  get(key: string): Promise<{ size: number; bytes(): Promise<Uint8Array> } | null>;
}

/** Writes one evidence object. Throws when unavailable. */
export interface EvidenceSink {
  put(key: string, body: string, contentType: string): Promise<void>;
}

/** A session's last message: its final mirror, or `session_withdrawn` (M3b W0-10). */
export type LastMessage = SessionMirrorMessage | SessionWithdrawnMessage;

/** Hands the one last message to the transport (queue). Throws when it was not accepted. */
export interface MirrorTransport {
  send(message: LastMessage): Promise<void>;
}

/** The mirror queue for every message kind (M3a §5 `MirrorQueueMessage`): progress mirrors go out on it too. */
export interface MirrorQueueTransport {
  send(message: MirrorQueueMessage): Promise<void>;
}

/** The object's single alarm slot. */
export interface AlarmSlot {
  set(atMs: number): Promise<void> | void;
  clear(): Promise<void> | void;
}

export interface SessionCoreDeps {
  kv: SessionKv;
  /** Runs `fn` atomically (the object's `transactionSync`). */
  transaction: <T>(fn: () => T) => T;
  alarm: AlarmSlot;
  packages: PackageSource;
  evidence: EvidenceSink;
  /** M3b B-19: the voice answers' parts and objects, in the evidence bucket. */
  voice: VoiceBucket;
  mirror: MirrorTransport;
  log: Logger;
  /** Epoch milliseconds: the object's own clock, the only clock of the session. */
  now?: () => number;
  /** A new v4 uuid (stream ids). */
  newId?: () => string;
  /**
   * M3a A-14: where progress mirrors go. Default: `mirror`, the same queue (every production transport takes any
   * `MirrorQueueMessage`; SessionDO passes it explicitly).
   */
  progress?: MirrorQueueTransport;
  /** M3a A-11: a new serve nonce (128 random bits, 22 base64url characters); tests may derive it from the position. */
  newNonce?: (position: number) => string;
  /** M3a FX-5: a new session's leaf key (32 random bytes, lower-case hex). */
  newLeafKey?: () => string;
}

export type PhotoRef = { key: string; sha256: string; bytes: number };

/** What `session/start` hands the object: the api grant (claim-derived ids) and the head()-checked photo. */
export interface StartInput {
  sessionId: string;
  orgId: string;
  invitationId: string;
  testVersionId: string;
  rulesetVersionId: string;
  consentId: string;
  durationSeconds: number;
  /** The stored, set-once start of a session that already began (api), or null. The object's own value wins. */
  grantStartedAt: string | null;
  packageKey: string;
  packageSha256: string;
  /** The raw session-token nonce; only its hash is stored. */
  nonce: string;
  adultConfirmed: boolean;
  photo: PhotoRef | null;
  photoSkippedReason: PhotoSkippedReason | null;
  /**
   * M2 (R5-63): a drive row's start window from api's grant (first start only; never on a resume, absent for D1 rows).
   * The object re-checks it by its own clock only when it creates the session.
   */
  sw?: { nb: string; na: string } | null;
  /**
   * M3a A-5, A-20: an operator amnesty is in force (`RELOGIN_AMNESTY_UNTIL`, computed per request by the route): a
   * re-login then consumes no credited resume and is counted in `amnestyRelogins`.
   */
  amnesty: boolean;
  /**
   * M3a A-9, R3 SEC-12: the session token's `iat` (epoch seconds). When the object creates the session it refuses
   * (`unavailable`, retried with a fresh grant) if `started_at - grantIat > 60 s`, so the token outlives the deadline.
   */
  grantIat: number;
  /** M3b (§3.4): what the first start pins; a resume ignores it. */
  extras: Extras;
}

/** A-9's δ: the most a first start may lag the grant that minted its token. */
export const START_GRANT_SKEW_MS = 60_000;

/** What `canStart` reads from a grant: the same two fields `start` uses for its first-start window check. */
export type StartWindowCheck = Pick<StartInput, 'sw' | 'grantStartedAt'>;

/** Every session-token request presents the token's nonce and org (both from verified claims). */
export interface SessionAuth {
  nonce: string;
  orgId: string;
}

export type PackageCause = 'missing' | 'too_large' | 'hash' | 'schema' | 'mismatch';

export type Refusal = {
  ok: false;
  error: CandidateErrorCode;
  retryAfterSeconds?: number;
  ackSeq?: number;
  /** With `stream_closed`: the closed stream, which `ackSeq` counts (the batch's own, or a carry's origin; W2-6). */
  streamId?: string;
  /**
   * With `out_of_order` from an events batch: the refused seqs of the part kept before the gap (R5-67). With
   * `stream_closed`: the latest refused seqs of the closed stream (W2-16).
   */
  refusedSeqs?: number[];
  /** Set when the test package is missing or invalid (RT-12): the route logs `session.package_invalid`. */
  pkg?: PackageCause;
};

export type View = z.input<typeof SessionView>;
export type ViewV2 = z.input<typeof SessionViewV2>;
/** The view of a session on a package v3 (M3b B-15). */
export type ViewV3 = z.input<typeof SessionViewV3>;
export type AnyView = View | ViewV2 | ViewV3;
/** M3a §3.4: what attach shows of a suspended session: no stream, items, answers or receipt. */
export type SuspendedView = SuspendedSessionView | SuspendedSessionViewV2 | SuspendedSessionViewV3;

export type StartResult =
  | {
      ok: true;
      kind: 'live';
      startedAt: string;
      photoSha256: string | null;
      view: AnyView;
      /** M3a A-12: the escrowed buffer key, beside the view (never inside it). */
      bufferKey?: string;
    }
  | {
      ok: true;
      kind: 'submitted';
      sessionId: string;
      startedAt: string;
      photoSha256: string | null;
      receipt: Receipt;
      /** M3b B-20: recordings may still be delivered; the new token's nonce was accepted for that and the buffer key only. */
      settle: { bufferKey?: string } | null;
    }
  /**
   * M3a §3.3: the session is suspended. `tail`: inside its tail window, the new token's nonce was accepted for carry
   * and buffer-key only (the route returns the token as the tail grant); after it, no token.
   */
  | {
      ok: true;
      kind: 'suspended';
      sessionId: string;
      startedAt: string;
      photoSha256: string | null;
      tail: boolean;
      bufferKey?: string;
    }
  /** M3b W0-10: the candidate withdrew during the test. Nothing else is said of it. */
  | { ok: true; kind: 'withdrawn' }
  | Refusal;
export type AttachResult =
  | { ok: true; kind: 'live'; view: AnyView; bufferKey?: string }
  | { ok: true; kind: 'suspended'; view: SuspendedView; bufferKey?: string }
  | Refusal;
export type BufferKeyResult = { ok: true; key: string } | Refusal;
/** An events batch as the route passes it (`origin`: an origin carry, A-13). */
export interface EventBatch {
  streamId: string;
  events: ClientEventV3[];
  origin?: { streamId: string } | undefined;
}
/** A v1 session answers `item` (ServedItem); a session on a later package answers `v2` (ServedItemV3). */
export type ItemResult =
  | { ok: true; item: z.input<typeof ServedItem> }
  | { ok: true; v2: z.input<typeof ServedItemV3> }
  | Refusal;
export type EventsResult =
  | {
      ok: true;
      ackSeq: number;
      /** M3a A-13: the stream `ackSeq` counts (the origin of a carry). */
      ackStreamId: string;
      serverNow: string;
      deadlineAt: string;
      state: SessionState;
      /** M3a §5: the credit so far (the moved deadline is `deadlineAt`). */
      connectivity: { creditedSeconds: number; creditedResumes: number };
      /** Seqs of answers of this batch acknowledged but refused (R5-20, M3a A-7, A-11, A-13; W1-6). */
      refusedSeqs?: number[];
      /** M3b B-17: the attempts of a session with voice questions. */
      voice?: VoiceView[];
    }
  | Refusal;
/** An item image the session may read now: its stored object path (never sent to the candidate) and type. */
export type MediaResult = { ok: true; objectPath: string; contentType: string } | Refusal;
/** One chunk of a recording as the route passes it. */
export interface VoiceChunk {
  position: number;
  attempt: number;
  chunk: number;
  mime: VoiceMime;
  /** What the page says the body hashes to; the object hashes it itself. */
  sha256: string;
  body: Uint8Array;
}
export type VoiceChunkResult = { ok: true; chunk: number } | Refusal;
export type SubmitResult = { ok: true; receipt: Receipt } | Refusal;
export type WithdrawResult = { ok: true } | Refusal;
/** `mirrorFollows`: the session's last message is still to be built and will carry the withdrawal (§3.6, L8). */
export type WithdrawAfterEndResult = { ok: true; mirrorFollows: boolean } | Refusal;

/** What the routes call on the object (the RPC stub and the test fake both have this shape). */
export interface SessionApi {
  /** M2 R5-66 c: read only, whether the object holds a session (live or finished). */
  peek(): Promise<SessionPeekRes>;
  /** Build-notes "B4 first reviews" b: read only, whether `start` would pass its first-start window check now. */
  canStart(input: StartWindowCheck): Promise<boolean>;
  start(input: StartInput): Promise<StartResult>;
  attach(auth: SessionAuth): Promise<AttachResult>;
  item(auth: SessionAuth, position: number, afterSeq?: number): Promise<ItemResult>;
  events(auth: SessionAuth, batch: EventBatch): Promise<EventsResult>;
  submit(auth: SessionAuth, request: { streamId: string; finalSeq: number }): Promise<SubmitResult>;
  media(auth: SessionAuth, hash: string): Promise<MediaResult>;
  /** M3a A-12: keeps the first key posted and answers the stored one. */
  bufferKey(auth: SessionAuth, key: string): Promise<BufferKeyResult>;
  /** M3b B-19: one chunk of a voice answer. */
  voiceChunk(auth: SessionAuth, chunk: VoiceChunk): Promise<VoiceChunkResult>;
  /** M3b B-27: the candidate withdraws during the test. Idempotent. */
  withdraw(auth: SessionAuth): Promise<WithdrawResult>;
  /**
   * M3b §3.6, SR3-7: what a withdrawal from the lobby or the status page finds. Without a session it leaves a mark that every
   * later start refuses. The route has authorised the invitation; no session token exists or is needed.
   */
  withdrawBeforeStart(): Promise<WithdrawBeforeStart>;
  /** M3b §3.6 `after_end`: the same, for a session that ended or is suspended. Idempotent. */
  withdrawAfterEnd(): Promise<WithdrawAfterEndResult>;
}

type MirrorState = 'none' | 'pending' | 'acked' | 'failed';

interface Meta {
  v: 1;
  sessionId: string;
  orgId: string;
  invitationId: string;
  testVersionId: string;
  rulesetVersionId: string;
  consentId: string;
  state: SessionStateV3;
  startedAt: number;
  deadlineAt: number;
  submittedAt: number | null;
  /** Hash of the live session-token nonce; moved to `finalNonceHash` at submit (the token then only reads). */
  nonceHash: string | null;
  finalNonceHash: string | null;
  /**
   * M3a SEC2-7: hashes of tail-grant nonces of a suspended session (re-logins inside its tail window), usable only for
   * carry, buffer-key and attach; the two most recent are kept. The pre-suspension `nonceHash` stays accepted too.
   */
  tailNonces?: string[];
  /** The stream new events go to; null once suspended (R3 SR2-1). */
  activeStreamId: string | null;
  streamCount: number;
  gseqHw: number;
  receiptRef: string;
  photo: PhotoRef | null;
  photoSkippedReason: PhotoSkippedReason | null;
  /** A client `len` check disagreed with the server's text (context only). */
  lenMismatch: boolean;
  replay: 'ok' | 'mismatch' | null;
  coverage: { activeMs: number; coveredMs: number } | null;
  gaps: { from: number; to: number }[];
  mirror: {
    state: MirrorState;
    attempts: number;
    nextAt: number | null;
    leaseUntil: number | null;
  };
  /** Stored events and their bytes (SEC-C1b-2); absent until the first stored event. */
  stored?: { events: number; bytes: number };
  /** The heartbeat bucket (SEC-C1b-2): tokens left at `at`; absent means a full bucket. */
  heartbeats?: { tokens: number; at: number };
  /** M1, M3b: a session whose package is stored as a header and items (session-core-v2.ts); absent for v1. */
  pkgV?: 2 | 3;
  /** M1 (package v2): section id -> the DO time of its `section.finish` (§4.6). */
  finishes?: Record<string, number>;
  /**
   * M3a FX-2 (package v2): when the candidate last worked: the last item served, or answer applied from a stream no
   * outage has retired (the active one, or a carry of one an attach superseded). An item request that itself ended an
   * outage is left out: the page may have sent it before the network went.
   */
  lastWorkAt?: number;
  /** M3b (§3.4): pinned at the first start; absent on a session stored before M3b. */
  extras?: Extras;
  /** M3b: the voice attempt started last, and when the alarm next has parts to join or delete (null: nothing to do). */
  voice?: {
    latest: { position: number; attempt: number } | null;
    work: { nextAt: number; failures: number } | null;
  };
  /**
   * M3b B-20: the session ended while a recording was not all here. Its chain and last message wait until every one is, or
   * until `until` (then `closed`: nothing more is taken, and what came is put together). Gone once settled.
   */
  settle?: { until: number; closed: boolean };
  /** The same at the end of a suspended session's tail window: its last message waits for what came to be put together. */
  tailClosing?: boolean;
  /** M3b B-27: when the candidate withdrew during the test, or after its end (the state then stays what it was). */
  withdrawnAt?: number;
  withdrawnAfterEndAt?: number;
  /** M3a §3.2: contact, credit, suspension and the context counters; the policy id pinned at first start (A-30). */
  conn: Conn;
  /** M3a A-10: the hash chain's head and length (`chain:<n>` holds each line). */
  chain: ChainHead;
  /** M3a A-14: the last mirrorSeq taken; progress mirrors take the next one each, and so does the final. */
  mirrorSeq: number;
  /** M3a A-14: progress mirrors built and not yet sent (`pmirror:<seq>`), with their retry state. */
  progress: Outbox;
  /** The mirrorSeq whose `suspend.json` (and the chain and events files with it) R2 last took (suspended). */
  evidenceSeq: number;
  /** Package v2: the sections already reported closed by a `section` progress mirror. */
  closedSections: string[];
  /** A suspended session: when the debounced `tail` progress mirror is due, or null. */
  tailDue: number | null;
  lastTailMirrorAt: number | null;
  /** A suspended session's tail window has ended: the buffer key is gone and nothing more is accepted. */
  tailClosed: boolean;
}

/** Unsent progress mirrors (in mirrorSeq order) and their delivery state. */
interface Outbox {
  pending: number[];
  attempts: number;
  nextAt: number | null;
  leaseUntil: number | null;
  /** When the oldest pending message was built (the 24 h give-up runs from it). */
  since: number | null;
}

const EMPTY_OUTBOX: Outbox = {
  pending: [],
  attempts: 0,
  nextAt: null,
  leaseUntil: null,
  since: null,
};

/** What D1, M1 and M2 stored: none of the fields M3a added. */
type MetaBeforeM3a = Omit<
  Meta,
  | 'conn'
  | 'chain'
  | 'mirrorSeq'
  | 'progress'
  | 'evidenceSeq'
  | 'closedSections'
  | 'tailDue'
  | 'lastTailMirrorAt'
  | 'tailClosed'
  | 'tailNonces'
>;

/**
 * A session stored before M3a, at its first M3a moment `now` (W1-13). `L` is that moment: the silence before it is
 * neither credited nor an outage. The chain starts at h0 and claims nothing for the events already stored. A finished
 * session's final mirror is its first and only message (mirrorSeq 1, as D1 built it); a running one has sent none.
 * Streams stay as they are: a stamp is known from the next event on (`tLast`).
 */
const upgraded = (meta: MetaBeforeM3a, now: number): Meta => ({
  ...meta,
  conn: initialConn(CONNECTIVITY_POLICY_V1, now),
  chain: chainStart(meta.sessionId),
  mirrorSeq: meta.state === 'in_progress' ? 0 : 1,
  progress: EMPTY_OUTBOX,
  evidenceSeq: 0,
  closedSections: [],
  tailDue: null,
  lastTailMirrorAt: null,
  tailClosed: false,
});

type Who = 'live' | 'tail' | 'final';

/** A checked package: v1 as D1 stores it, or v2 with its header and draw seeds. */
type ReadPackage =
  { v: 1; pkg: TestPackage } | { v: 2 | 3; pkg: PackageV2; header: V2Header; seeds: StoredSeeds };

/** What the answer paths read: every position of the session and the item an edit is checked against. */
interface Delivery {
  positions: readonly number[];
  item(position: number): AnswerItem | undefined;
}

const MEDIA_TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' } as const;
const SHA256_HEX = /^[0-9a-f]{64}$/;

const hexOf = (bytes: Uint8Array): string =>
  [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/** An item's images as the page gets them: by hash, never by path. */
const mediaOf = (item: PackageV2Item) =>
  item.media === undefined ? {} : { media: item.media.map((m) => ({ hash: m.hash, alt: m.alt })) };

/** A v2 slot as an answer item: the served variant's options and the item's own limit. */
const answerItemOf = (content: SlotContent): AnswerItem => ({
  kind: content.item.kind,
  ...(content.options === undefined ? {} : { options: content.options }),
  ...(content.item.maxChars === undefined ? {} : { maxChars: content.item.maxChars }),
  ...(content.item.maxAnswerSeconds === undefined
    ? {}
    : { maxAnswerSeconds: content.item.maxAnswerSeconds }),
});

/** The section rows of a view: states and deadlines from the object's clocks. */
const viewSections = (
  header: V2Header,
  clocks: readonly SectionClock[],
): SuspendedSessionViewV3['sections'] =>
  header.sections.map(({ section }, s) => {
    const clock = clocks[s];
    return {
      id: section.id,
      title: section.title,
      position: section.position,
      format: section.format,
      navigation: section.navigation,
      ...(section.pasteRule === undefined ? {} : { pasteRule: section.pasteRule }),
      state: clock?.state ?? 'not_entered',
      ...(clock?.deadlineAt == null ? {} : { deadlineAt: iso(clock.deadlineAt) }),
    };
  });

interface StreamRow {
  hw: number;
  openedAt: number;
  /** Refused seqs within `REFUSED_WINDOW` of `hw`, listed again when a lost ack makes the client resend (R5-67). */
  refused?: number[];
  /** M3a A-13, SEC2-5: the largest client `t` acknowledged on the stream (stored or not); a smaller one is refused. */
  tLast?: number;
  /** M3a A-7: when an outage or the suspension retired the stream (it takes no direct event after that). */
  retiredAt?: number;
  /** M3a A-7: until when this retired stream's tail is accepted by origin carry (a suspension's: its tail window). */
  carryUntil?: number;
  /**
   * M3a A-7: `tLast` at retirement, frozen: a carried answer stamped after `tMaxAcked + pauseAfter + tolerance` is
   * refused. Frozen so that a carry cannot move its own edge forward. A stream retired with nothing acknowledged has
   * no `tLast`: the stamp of its first carried event is frozen here instead, with the first batch that is kept.
   */
  tMaxAcked?: number;
  /**
   * M3a FX-2: the last contact before the outage that retired the stream (the outage's own `L`), epoch ms. The section
   * clocks of its carried answers are read from here, not at their arrival.
   */
  retiredL?: number;
  /**
   * M3a FX-2 (N-2): the smallest `tServer - t` over the events acknowledged before the retirement, ms: the page clock's
   * offset from the object's, plus the shortest delivery. `minLag + t` is the latest a stamp `t` can have been made.
   */
  minLag?: number;
}

/** A-7: a retired stream whose carry window has ended takes nothing more. */
const carryClosed = (stream: StreamRow, now: number): boolean =>
  stream.retiredAt !== undefined && now > (stream.carryUntil ?? stream.retiredAt);

/** One batch (`EventBatchReq` holds ≤ 100 events): a resend's seqs lie within this many of the mark (R5-67). */
const REFUSED_WINDOW = 100;

interface RateWindow {
  start: number;
  n: number;
}

const K = {
  meta: 'meta',
  pkg: 'pkg',
  served: 'served',
  final: (position: number) => `fin:${position}`,
  mirror: 'mirror',
  stream: (id: string) => `stream:${id}`,
  event: (gseq: number) => `ev:${String(gseq).padStart(10, '0')}`,
  eventPrefix: 'ev:',
  answer: (position: number) => `ans:${position}`,
  rate: (bucket: LimitBucket) => `rate:${bucket}`,
  streamPrefix: 'stream:',
  /** M3a A-11: the serve nonce of a position (never leaves the object except in the item answer). */
  nonce: (position: number) => `nonce:${position}`,
  /** M3a A-12: the escrowed buffer key (never mirrored, logged or written to R2). */
  bufkey: 'bufkey',
  /**
   * M3a FX-5: the key that salts the chain leaves of events without an `events.ndjson` line. In this storage only:
   * never in an answer, a mirror, a log line or R2.
   */
  leafKey: 'leafkey',
  /** M3b §3.6: the candidate withdrew before any session existed; no start is taken after it. */
  tombstone: 'withdrawn:before_start',
  /** M3a A-14: a progress mirror, stored when built. */
  pmirror: (seq: number) => `pmirror:${seq}`,
} as const;

const refuse = (error: CandidateErrorCode, extra: Omit<Refusal, 'ok' | 'error'> = {}): Refusal => ({
  ok: false,
  error,
  ...extra,
});

/**
 * 409 `stream_closed` (W2-6): the closed stream, its high-water mark and its latest refusals, whose own ack the client may
 * never have seen (R5-67, W2-16).
 */
const streamClosed = (streamId: string, stream: StreamRow): Refusal =>
  refuse('stream_closed', {
    ackSeq: stream.hw,
    streamId,
    ...(stream.refused === undefined ? {} : { refusedSeqs: stream.refused }),
  });

/** A batch with an event that is not valid for the session (unknown item, bad splice, over `maxChars`). */
class BatchRejected extends Error {}

/**
 * A submitted or auto-submitted session (its receipt exists). M3a: a suspended session is NOT finished: it has no
 * receipt and is never answered one (§3.4); `suspended` is checked on its own wherever a state matters.
 */
const finished = (meta: Meta): boolean =>
  meta.state === 'submitted' || meta.state === 'auto_submitted';
const suspended = (meta: Meta): boolean => meta.state === 'suspended_awaiting_reschedule';
const withdrawn = (meta: Meta): boolean => meta.state === 'withdrawn';
/** M3b B-20: the test is over and recordings may still arrive. */
const settling = (meta: Meta): boolean => finished(meta) && meta.settle?.closed === false;
/** The state of a session that answers a view or an ack: a withdrawn one never does (W0-10). */
const shown = (state: SessionStateV3): SessionState => {
  if (state === 'withdrawn') throw new Error('session_withdrawn');
  return state;
};
/** When the session ended: its last message is tried for 24 h from then. */
const endedAt = (meta: Meta): number | null => meta.submittedAt ?? meta.withdrawnAt ?? null;

export const evidenceKeys = (orgId: string, sessionId: string) => ({
  final: `sessions/${orgId}/${sessionId}/final.json`,
  events: `sessions/${orgId}/${sessionId}/events.ndjson`,
  mirror: `sessions/${orgId}/${sessionId}/mirror.json`,
  // M3a A-10, §3.5
  chain: `sessions/${orgId}/${sessionId}/chain.ndjson`,
  suspend: `sessions/${orgId}/${sessionId}/suspend.json`,
  // M3b B-23: the candidate's own notes, never graded; written once at the end, when there are any.
  scratchpad: `sessions/${orgId}/${sessionId}/scratchpad.json`,
});

/** The stored size of one event: the UTF-8 bytes of its JSON (SEC-C1b-2). */
const storedBytes = (event: StoredEvent): number => utf8(JSON.stringify(event)).byteLength;

/**
 * M2 R5-63: is `now` (the object's clock) inside a drive row's start window `[nb, na]`? No window (a D1 row) is always
 * inside; a window whose times do not parse is never inside (fail closed).
 */
export const insideWindow = (sw: StartInput['sw'], now: number): boolean => {
  if (sw === undefined || sw === null) return true;
  const nb = Date.parse(sw.nb);
  const na = Date.parse(sw.na);
  if (!Number.isFinite(nb) || !Number.isFinite(na)) return false;
  return now >= nb && now <= na;
};

export const mirrorBackoffMs = (failures: number): number =>
  MIRROR_BACKOFF_MS[failures - 1] ?? MIRROR_RETRY_EVERY_MS;

export class SessionCore implements SessionApi {
  readonly #kv: SessionKv;
  readonly #tx: <T>(fn: () => T) => T;
  readonly #alarm: AlarmSlot;
  readonly #packages: PackageSource;
  readonly #evidence: EvidenceSink;
  readonly #mirror: MirrorTransport;
  readonly #log: Logger;
  readonly #now: () => number;
  readonly #newId: () => string;
  readonly #progressQueue: MirrorQueueTransport;
  readonly #newNonce: (position: number) => string;
  readonly #newLeafKey: () => string;
  readonly #voiceBucket: VoiceBucket;
  readonly #book: VoiceBook;

  constructor(deps: SessionCoreDeps) {
    this.#kv = deps.kv;
    this.#tx = deps.transaction;
    this.#alarm = deps.alarm;
    this.#packages = deps.packages;
    this.#evidence = deps.evidence;
    this.#mirror = deps.mirror;
    this.#log = deps.log;
    this.#voiceBucket = deps.voice;
    this.#book = new VoiceBook(deps.kv);
    this.#now = deps.now ?? (() => Date.now());
    this.#newId = deps.newId ?? (() => crypto.randomUUID());
    // The mirror queue takes every MirrorQueueMessage (a method's parameter is compared both ways).
    const queue: MirrorQueueTransport = deps.mirror;
    this.#progressQueue = deps.progress ?? queue;
    this.#newNonce = deps.newNonce ?? (() => randomBase64Url(16));
    this.#newLeafKey = deps.newLeafKey ?? (() => randomHex(32));
  }

  // ---- storage helpers -----------------------------------------------------------------------------------------

  /** The stored meta. Its M3a fields are there once a request or the alarm has loaded it (`#load`). */
  #meta(): Meta | undefined {
    return this.#kv.get<Meta>(K.meta);
  }

  /**
   * The stored meta at the start of a transaction (every request and the alarm). A session stored before M3a is
   * upgraded here, once (W1-13), and gets its leaf key (FX-5).
   */
  #load(now: number): Meta | undefined {
    const stored = this.#kv.get<Meta | MetaBeforeM3a>(K.meta);
    if (stored === undefined || 'conn' in stored) return stored;
    this.#leafKey();
    return this.#save(upgraded(stored, now));
  }

  #pkg(): TestPackage {
    const pkg = this.#kv.get<TestPackage>(K.pkg);
    if (pkg === undefined) throw new Error('session_package_missing');
    return pkg;
  }

  #items(pkg: TestPackage): Map<number, PackageItem> {
    return new Map(pkg.items.map((item) => [item.position, item]));
  }

  #served(): Record<string, number> {
    return this.#kv.get<Record<string, number>>(K.served) ?? {};
  }

  /** The stored events in `gseq` order, up to `last` (default: all). */
  *#events(last = Number.POSITIVE_INFINITY): Generator<StoredEvent> {
    for (const [, event] of this.#kv.list<StoredEvent>({ prefix: K.eventPrefix })) {
      if (event.gseq > last) return;
      yield event;
    }
  }

  #answers(delivery: Delivery): Map<number, AnswerState> {
    const out = new Map<number, AnswerState>();
    for (const position of delivery.positions) {
      const answer = this.#kv.get<AnswerState>(K.answer(position));
      if (answer !== undefined) out.set(position, answer);
    }
    return out;
  }

  #finalAnswers(delivery: Delivery): Map<number, AnswerState> {
    const out = new Map<number, AnswerState>();
    for (const position of delivery.positions) {
      const answer = this.#kv.get<AnswerState>(K.final(position));
      if (answer !== undefined) out.set(position, answer);
    }
    return out;
  }

  /** The session's positions and answer items: the v1 package items, or the drawn slots of a v2 session. */
  #delivery(meta: Meta): Delivery {
    if (meta.pkgV === undefined) {
      const items = this.#items(this.#pkg());
      return { positions: [...items.keys()], item: (position) => items.get(position) };
    }
    const header = readHeader(this.#kv);
    const cache = new Map<number, AnswerItem | undefined>();
    return {
      positions: Array.from({ length: header.total }, (_, i) => i + 1),
      item: (position) => {
        if (!cache.has(position)) {
          const slot = this.#slot(header, position);
          cache.set(position, slot === undefined ? undefined : answerItemOf(slot.content));
        }
        return cache.get(position);
      },
    };
  }

  // ---- package v2: draws, slots and the section clock (§4.6, §6.5) -------------------------------------------------

  /** The drawn slot at a position, or undefined (outside the session, or its section not drawn). */
  #slot(header: V2Header, position: number): Slot | undefined {
    return slotAt(this.#kv, header, position);
  }

  #times(meta: Meta) {
    return {
      startedAt: meta.startedAt,
      deadlineAt: meta.deadlineAt,
      endAt: finished(meta) ? (meta.submittedAt ?? meta.deadlineAt) : null,
      finishes: meta.finishes ?? {},
      credit: meta.conn.sectionCredit,
    };
  }

  /**
   * The time the section clocks read (§3.1): no section opens or closes while the session is paused, so a paused
   * session's clocks stand at the pause (`L + pauseAfter`), and a suspended session's stay there for good.
   */
  #clockNow(meta: Meta, now: number): number {
    const policy = this.#policy(meta);
    if (suspended(meta) || isPaused(meta, now, policy)) {
      return Math.min(now, pauseAt(meta.conn, policy));
    }
    return now;
  }

  #policy(meta: Meta) {
    return policyOf(meta.conn.policyId);
  }

  /**
   * The section clocks at `now`, after drawing every entered section that has no draw yet (inside the caller's
   * transaction), so a draw is always stored before the section's first serve (R5-19). A stored draw is never redone.
   */
  #sync(meta: Meta, now: number): { header: V2Header; clocks: SectionClock[] } {
    const header = readHeader(this.#kv);
    const clocks = sectionClocks(header, this.#times(meta), now);
    header.sections.forEach((section, s) => {
      if (clocks[s]?.openedAt === null || readDraw(this.#kv, s) !== undefined) return;
      this.#kv.put(K2.draw(s), computeDraw(this.#kv, section));
    });
    return { header, clocks };
  }

  /** The highest position the DO has served in a section, or null. */
  #highestServed(meta: V2SectionMeta, served: Record<string, number>): number | null {
    let highest: number | null = null;
    for (const key of Object.keys(served)) {
      const position = Number(key);
      if (position >= meta.first && position < meta.first + meta.slots) {
        highest = highest === null ? position : Math.max(highest, position);
      }
    }
    return highest;
  }

  /** The active stream's accepted high-water mark (refused-but-acknowledged events count, R5-45). */
  #hw(meta: Meta): number {
    if (meta.activeStreamId === null) return 0;
    return this.#kv.get<StreamRow>(K.stream(meta.activeStreamId))?.hw ?? 0;
  }

  /** Counts one request in a fixed window; a refusal carries the wait. */
  #limit(bucket: LimitBucket, now: number): Refusal | null {
    const { n, windowMs } = SESSION_LIMITS[bucket];
    const window = this.#kv.get<RateWindow>(K.rate(bucket));
    const current =
      window !== undefined && now >= window.start && now - window.start < windowMs
        ? window
        : { start: now, n: 0 };
    if (current.n >= n) {
      return refuse('rate_limited', {
        retryAfterSeconds: Math.max(1, Math.ceil((current.start + windowMs - now) / 1000)),
      });
    }
    this.#kv.put(K.rate(bucket), { start: current.start, n: current.n + 1 });
    return null;
  }

  /**
   * Checks a session token's nonce hash and org against the stored session. `live`: the current token of a running
   * session. `final`: the token that was current at submit (it may read the receipt, nothing else). A different
   * nonce is an older grant (`superseded`, before and after submit, SR-5/RT-3); no session, another org, or no
   * nonce at all is `token_invalid`.
   */
  #authorise(meta: Meta | undefined, presented: string, orgId: string): Refusal | Who {
    if (meta === undefined || meta.orgId !== orgId) return refuse('token_invalid');
    if (meta.nonceHash !== null && constantTimeEqual(presented, meta.nonceHash)) return 'live';
    // M3a SEC2-7: a tail grant of a suspended session (carry, buffer-key and attach only).
    if ((meta.tailNonces ?? []).some((hash) => constantTimeEqual(presented, hash))) return 'tail';
    if (meta.finalNonceHash !== null && constantTimeEqual(presented, meta.finalNonceHash)) {
      return 'final';
    }
    return refuse(
      meta.nonceHash === null && meta.finalNonceHash === null ? 'token_invalid' : 'superseded',
    );
  }

  #save(meta: Meta): Meta {
    this.#kv.put<Meta>(K.meta, meta);
    return meta;
  }

  // ---- connectivity (M3a §3.2, §3.3) ---------------------------------------------------------------------------

  /**
   * The first step of every request after the token check: what time alone did (`#settle`), then, for a live token
   * of a running session, the contact (A-1). Returns the stored meta and whether this request's gap was credited.
   */
  #enter(stored: Meta, now: number, who: Who): { meta: Meta; credited: boolean } {
    const meta = this.#settle(stored, now, false);
    if (who !== 'live' || meta.state !== 'in_progress') return { meta, credited: false };
    return this.#contact(meta, now);
  }

  /**
   * What the passage of time alone does by `now` (both the alarm and the start of every request, §3.2): a paused
   * session past S is suspended; a session that is not paused and past `deadline + 60 s` is auto-submitted (the alarm
   * at `>=`, a request at `>`, as D1); a suspended session's tail window closes after its end, and its debounced tail
   * mirror is built when due. Both in one step when the alarm never came and the window is over too: nothing is granted
   * after it, whatever comes first (FX-12).
   */
  #settle(meta: Meta, now: number, alarm: boolean): Meta {
    if (suspended(meta)) return this.#settleSuspended(meta, now);
    if (settling(meta) && now > (meta.settle?.until ?? now)) return this.#closeSettle(meta, now);
    const out = settleAt(meta, now, this.#policy(meta), GRACE_MS, alarm);
    if (out.kind === 'suspend') {
      return this.#settleSuspended(this.#suspend(meta, now, out.at), now);
    }
    if (out.kind === 'finalise') return this.#finalise(meta, 'auto_submitted', now);
    return meta;
  }

  #settleSuspended(meta: Meta, now: number): Meta {
    if (meta.tailClosed) return meta;
    if (now > (meta.conn.tailWindowEnd ?? now)) return this.#closeTail(meta, now);
    if (meta.tailDue !== null && now >= meta.tailDue) {
      return this.#save(
        this.#progress({ ...meta, tailDue: null, lastTailMirrorAt: now }, 'tail', now),
      );
    }
    return meta;
  }

  /** A contact at `now` on a running session (A-1): credits a creditable outage (A-3), then `L = now`. */
  #contact(meta: Meta, now: number): { meta: Meta; credited: boolean } {
    const out = contactAt(meta, now, this.#policy(meta));
    this.#voiceContact(meta, now, out.kind === 'credit');
    const next = out.kind === 'credit' ? this.#credit(meta, now, out) : meta;
    return {
      meta: this.#save({ ...next, conn: { ...next.conn, L: now } }),
      credited: out.kind === 'credit',
    };
  }

  /** M3b B-17: what this contact says about the recording that may be running: an outage hit it, or no sound came. */
  #voiceContact(meta: Meta, now: number, outage: boolean): void {
    const latest = meta.voice?.latest;
    const a = latest == null ? undefined : this.#book.get(latest.position, latest.attempt);
    if (a?.state !== 'open') return;
    const next = outage ? failed(a, 'interrupted', true) : inContact(a, meta.conn.L, now);
    if (next !== a) this.#book.put(next);
  }

  /** Every position served so far, in order (context only: what an outage could have been used for, A-28). */
  #servedPositions(): number[] {
    return Object.keys(this.#served())
      .map(Number)
      .sort((a, b) => a - b)
      .slice(0, 100);
  }

  /**
   * Marks every stream not yet retired as retired at `at` (A-7), with its carry window end, its frozen `tMaxAcked` and
   * the last contact `l` before the outage (FX-2). Returns their ids (the newest 50 for the chain). A suspension also
   * gives its longer window to a stream an earlier outage retired whose own window is still open at S; a stream whose
   * window had closed stays closed.
   */
  #retire(at: number, l: number, carryUntil: number, suspension = false): string[] {
    const ids: string[] = [];
    for (const [key, row] of [...this.#kv.list<StreamRow>({ prefix: K.streamPrefix })]) {
      if (row.retiredAt !== undefined) {
        if (suspension && at <= (row.carryUntil ?? row.retiredAt)) {
          this.#kv.put<StreamRow>(key, { ...row, carryUntil });
        }
        continue;
      }
      this.#kv.put<StreamRow>(key, {
        ...row,
        retiredAt: at,
        retiredL: l,
        carryUntil,
        ...(row.tLast === undefined ? {} : { tMaxAcked: row.tLast }),
      });
      ids.push(key.slice(K.streamPrefix.length));
    }
    return ids.slice(-50);
  }

  /**
   * A credited outage ended by the contact at `now` (A-3): the whole gap in whole seconds onto the deadline, the
   * section open at the pause gets it too (capped so its remaining time never exceeds its limit, R3 SR2-3), every
   * older stream is retired with a 15-minute carry window, and the outage is linked into the chain.
   */
  #credit(
    meta: Meta,
    now: number,
    credit: Extract<ReturnType<typeof contactAt>, { kind: 'credit' }>,
  ): Meta {
    const policy = this.#policy(meta);
    const servedBefore = this.#servedPositions();
    const section = this.#sectionCredit(meta, now, credit.seconds);
    const st = applyCredit(meta, now, credit, servedBefore);
    const retired = this.#retire(now, meta.conn.L, now + policy.tailWindowSeconds * 1000);
    const sectionCredit =
      section === null
        ? st.conn.sectionCredit
        : {
            ...st.conn.sectionCredit,
            [section.id]: (st.conn.sectionCredit[section.id] ?? 0) + section.seconds * 1000,
          };
    const next: Meta = { ...meta, deadlineAt: st.deadlineAt, conn: { ...st.conn, sectionCredit } };
    const data: ChainTransitionData = {
      from: iso(meta.conn.L),
      to: iso(now),
      seconds: credit.seconds,
      credited: true,
      endedBy: 'contact',
      servedBefore,
      creditedSeconds: next.conn.creditedSeconds,
      creditedResumes: next.conn.creditedResumes,
      deadlineAt: iso(next.deadlineAt),
      retiredStreamIds: retired,
      ...(section === null ? {} : { sectionId: section.id, sectionCreditSeconds: section.seconds }),
    };
    return { ...next, chain: linkTransition(this.#kv, next.chain, 'outage', now, data) };
  }

  /**
   * The section credit of a timed package v2 session (§3.1, R3 SR2-3): the section open at the pause start
   * `L + pauseAfter` gets the outage's seconds, but never so many that at the return its remaining time exceeds its
   * own limit. A section whose deadline fell before the pause closed normally and gets nothing (E31).
   */
  #sectionCredit(meta: Meta, now: number, seconds: number): { id: string; seconds: number } | null {
    if (meta.pkgV === undefined) return null;
    const header = readHeader(this.#kv);
    if (!header.timed) return null;
    const at = pauseAt(meta.conn, this.#policy(meta));
    const clocks = sectionClocks(header, this.#times(meta), at);
    const s = clocks.findIndex((clock) => clock.state === 'open');
    const clock = clocks[s];
    const section = header.sections[s]?.section;
    if (clock?.openedAt == null || section === undefined) return null;
    const limit = section.timeLimitSeconds ?? 0;
    const ownDeadline = clock.openedAt + limit * 1000 + (meta.conn.sectionCredit[section.id] ?? 0);
    const cap = Math.floor((now - ownDeadline) / 1000) + limit;
    const given = Math.max(0, Math.min(seconds, cap));
    return given === 0 ? null : { id: section.id, seconds: given };
  }

  /**
   * Suspension at S (A-4): the session waits for a recruiter (not an outcome, rule 2). The outage `[L, S]` is recorded
   * uncredited, every stream is retired, no stream is active, the tail window opens until
   * `max(S, L + creditMax) + tailWindow`, and the chain, the `suspend` progress mirror and (on delivery) the evidence
   * files follow.
   */
  #suspend(meta: Meta, now: number, s: number): Meta {
    const policy = this.#policy(meta);
    const servedBefore = this.#servedPositions();
    const st = applySuspend(meta, s, policy, servedBefore);
    const tailWindowEnd = st.conn.tailWindowEnd ?? s;
    const retired = this.#retire(s, meta.conn.L, tailWindowEnd, true);
    const latest = meta.voice?.latest;
    const a = latest == null ? undefined : this.#book.get(latest.position, latest.attempt);
    if (a?.state === 'open') this.#book.put(failed(a, 'interrupted', false));
    let next: Meta = { ...meta, state: st.state, conn: st.conn, activeStreamId: null };
    next = {
      ...next,
      chain: linkTransition(this.#kv, next.chain, 'suspend', now, {
        from: iso(meta.conn.L),
        to: iso(s),
        seconds: Math.floor((s - meta.conn.L) / 1000),
        credited: false,
        endedBy: 'suspend',
        servedBefore,
        suspendedAt: iso(s),
        tailWindowEnd: iso(tailWindowEnd),
        retiredStreamIds: retired,
        activeStreamId: null,
      }),
    };
    return this.#save(this.#progress(next, 'suspend', now));
  }

  /**
   * The end of a suspended session's tail window (A-4, A-12, R3 SEC2-1): the buffer key is deleted, the chain gets
   * `tail_close`, and a last `tail` progress mirror carries the final chain head (the evidence is rewritten with it).
   */
  #closeTail(meta: Meta, now: number): Meta {
    this.#kv.delete(K.bufkey);
    this.#closeAttempts(meta);
    const next: Meta = { ...meta, tailClosed: true, tailDue: null, lastTailMirrorAt: now };
    // M3b B-20: the last message tells of the recordings too, so it waits for the alarm to put them together.
    if (this.#book.all().some(unsettled)) {
      return this.#save(this.#voiceDue({ ...next, tailClosing: true }, now));
    }
    return this.#finishTail(this.#voiceDue(next, now), now);
  }

  #finishTail(meta: Meta, now: number): Meta {
    let next: Meta = { ...meta, tailClosing: false };
    next = {
      ...next,
      chain: linkTransition(this.#kv, next.chain, 'tail_close', now, {
        tailWindowEnd: iso(meta.conn.tailWindowEnd ?? now),
        pausedEditRefusals: meta.conn.pausedEditRefusals,
        clockRegressions: meta.conn.clockRegressions,
        lastEventSeq: meta.gseqHw,
      }),
    };
    return this.#save(this.#progress(next, 'tail', now));
  }

  /**
   * Builds and stores one progress mirror (A-14) in the caller's transaction, due now: `#schedule` arms the alarm for it
   * and only the alarm sends it (W1-10).
   */
  #progress(meta: Meta, kind: ProgressKind, now: number): Meta {
    const seq = meta.mirrorSeq + 1;
    // M3b SR2-3, W1-9: no final message may ever come, so a suspended session's messages carry its rows and recordings.
    const over = kind === 'suspend' || kind === 'tail' ? endedSoFar(meta, this.#rows(meta)) : {};
    const message: SessionProgressMessage = progressMessage(meta, kind, seq, over);
    this.#kv.put(K.pmirror(seq), message);
    const pending = [...meta.progress.pending, seq];
    return {
      ...meta,
      mirrorSeq: seq,
      progress: {
        ...meta.progress,
        pending,
        nextAt: meta.progress.nextAt ?? now,
        since: meta.progress.since ?? now,
      },
    };
  }

  /**
   * Package v2 (A-14): a `section` progress mirror when a section closed since the last one (one message for every
   * section that closed together). Reads and writes the stored meta; runs at the end of a running session's
   * transactions.
   */
  #noteSections(now: number): void {
    const meta = this.#meta();
    if (meta === undefined || meta.pkgV === undefined || meta.state !== 'in_progress') return;
    const header = readHeader(this.#kv);
    const clocks = sectionClocks(header, this.#times(meta), this.#clockNow(meta, now));
    const known = new Set(meta.closedSections);
    const closed = header.sections
      .filter((m, s) => clocks[s]?.state === 'closed' && !known.has(m.section.id))
      .map((m) => m.section.id);
    if (closed.length === 0) return;
    this.#save(
      this.#progress(
        { ...meta, closedSections: [...meta.closedSections, ...closed] },
        'section',
        now,
      ),
    );
  }

  /** The attempts as the page sees them, with the retake it is offered (M3b B-17). */
  #voiceView(meta: Meta, now: number): VoiceView[] {
    const attempts = this.#book.all();
    if (attempts.length === 0) return [];
    const { header, clocks } = this.#sync(meta, this.#clockNow(meta, now));
    const served = this.#served();
    const running = meta.state === 'in_progress' && now <= meta.deadlineAt;
    return viewOf(attempts, (position) => {
      const s = sectionOfPosition(header, position);
      const section = header.sections[s];
      return (
        running &&
        section !== undefined &&
        clocks[s]?.state === 'open' &&
        this.#highestServed(section, served) === position
      );
    });
  }

  #connectivityView(meta: Meta) {
    const policy = this.#policy(meta);
    return {
      policyId: policy.id,
      creditedSeconds: meta.conn.creditedSeconds,
      creditedResumes: meta.conn.creditedResumes,
      creditMaxSeconds: policy.creditMaxSeconds,
      resumesMax: policy.resumesMax,
    };
  }

  #bufferKeyOf(): { bufferKey?: string } {
    const key = this.#kv.get<string>(K.bufkey);
    return key === undefined ? {} : { bufferKey: key };
  }

  #openStream(meta: Meta, now: number): Meta {
    const streamId = this.#newId();
    this.#kv.put<StreamRow>(K.stream(streamId), { hw: 0, openedAt: now });
    return { ...meta, activeStreamId: streamId, streamCount: meta.streamCount + 1 };
  }

  #receipt(meta: Meta): Receipt {
    return { receiptRef: meta.receiptRef, submittedAt: iso(meta.submittedAt ?? meta.deadlineAt) };
  }

  /** The answers a view shows: none after submit (SEC-C1b-5), empty texts and cleared choices left out. */
  #viewAnswers(meta: Meta, delivery: Delivery): View['answers'] {
    // A finished session shows its receipt and no answer text (SEC-C1b-5): the final answers stay in the object and in
    // final.json, never in a response after submit.
    const answers = finished(meta) ? new Map<number, AnswerState>() : this.#answers(delivery);
    const viewAnswers: View['answers'] = [];
    for (const position of [...answers.keys()].sort((a, b) => a - b)) {
      const answer = answers.get(position);
      if (answer?.kind === 'text' && answer.text !== '') {
        viewAnswers.push({ position, text: answer.text });
      }
      if (answer?.kind === 'choice' && answer.choice !== null) {
        viewAnswers.push({ position, choice: answer.choice });
      }
    }
    return viewAnswers;
  }

  /** The view of a session that is not suspended (running or finished). */
  #view(meta: Meta, now: number): AnyView {
    if (meta.pkgV !== undefined) return this.#viewV2(meta, now);
    const pkg = this.#pkg();
    const served = this.#served();
    const viewAnswers = this.#viewAnswers(meta, this.#delivery(meta));
    return {
      sessionId: meta.sessionId,
      state: shown(meta.state),
      serverNow: iso(now),
      startedAt: iso(meta.startedAt),
      deadlineAt: iso(meta.deadlineAt),
      connectivity: this.#connectivityView(meta),
      streamId: meta.activeStreamId ?? '',
      heartbeatSeconds: 10,
      pasteBlocked: pkg.pasteBlocked,
      title: pkg.title,
      sections: pkg.sections,
      items: pkg.items.map((item) => {
        const at = served[String(item.position)];
        return {
          position: item.position,
          sectionId: item.sectionId,
          kind: item.kind,
          servedAt: at === undefined ? null : iso(at),
        };
      }),
      answers: viewAnswers,
      ...(finished(meta) ? { receipt: this.#receipt(meta) } : {}),
      ...extrasView(meta.extras, finished(meta)),
      nudgesShown: nudgesShown(this.#kv),
    };
  }

  /**
   * The v2 view (§4.6): section states and deadlines from the DO clock, every position with its section and served
   * time. Nothing in it names an item version, a variant, an answer key, an image path or a seed (AT-M1-20).
   */
  #viewV2(meta: Meta, now: number): ViewV2 | ViewV3 {
    const { header, clocks } = this.#sync(meta, this.#clockNow(meta, now));
    const served = this.#served();
    const items: ViewV3['items'] = [];
    for (const { section, first, slots } of header.sections) {
      for (let position = first; position < first + slots; position += 1) {
        const at = served[String(position)];
        items.push({
          position,
          sectionId: section.id,
          kind: section.format,
          servedAt: at === undefined ? null : iso(at),
        });
      }
    }
    const view = {
      sessionId: meta.sessionId,
      state: shown(meta.state),
      serverNow: iso(now),
      startedAt: iso(meta.startedAt),
      deadlineAt: iso(meta.deadlineAt),
      connectivity: this.#connectivityView(meta),
      streamId: meta.activeStreamId ?? '',
      heartbeatSeconds: 10 as const,
      title: header.title,
      sections: viewSections(header, clocks),
      items,
      answers: this.#viewAnswers(meta, this.#delivery(meta)),
      ...(finished(meta) ? { receipt: this.#receipt(meta) } : {}),
      ...extrasView(meta.extras, finished(meta)),
      nudgesShown: nudgesShown(this.#kv),
    };
    // A package v2 has no voice section (TestPackageV2), so its rows fit the v2 view.
    return meta.pkgV === 3
      ? { v: 3, ...view, voice: this.#voiceView(meta, now) }
      : ({ v: 2, ...view } as z.input<typeof SessionViewV2>);
  }

  /**
   * What attach shows of a suspended session (§3.4, R3 SR2-1): its times, the pinned policy's limits and the
   * sections, with no stream, items, answers or receipt. A v2 session's section states stand at the pause.
   */
  #suspendedView(meta: Meta, now: number): SuspendedView {
    const base = {
      sessionId: meta.sessionId,
      state: 'suspended_awaiting_reschedule' as const,
      serverNow: iso(now),
      startedAt: iso(meta.startedAt),
      deadlineAt: iso(meta.deadlineAt),
      connectivity: this.#connectivityView(meta),
      heartbeatSeconds: 10 as const,
      ...extrasView(meta.extras, finished(meta)),
      nudgesShown: nudgesShown(this.#kv),
    };
    if (meta.pkgV === undefined) {
      const pkg = this.#pkg();
      return { ...base, pasteBlocked: pkg.pasteBlocked, title: pkg.title, sections: pkg.sections };
    }
    const header = readHeader(this.#kv);
    const clocks = sectionClocks(header, this.#times(meta), this.#clockNow(meta, now));
    const view = { ...base, title: header.title, sections: viewSections(header, clocks) };
    return meta.pkgV === 3 ? { v: 3, ...view } : ({ v: 2, ...view } as SuspendedSessionViewV2);
  }

  // ---- package ---------------------------------------------------------------------------------------------------

  /**
   * Reads and checks the package (RT-12). A source failure is `unavailable` without a package cause (RT-11). A v1
   * package keeps its 256 KB cap; a v2 package (M1 §5) may be up to 5 MB and is parsed with the shared
   * TestPackageV2 schema; its draw seeds are computed here (async), so the object can draw inside a transaction.
   */
  async #readPackage(input: StartInput): Promise<ReadPackage | Refusal> {
    let found: Awaited<ReturnType<PackageSource['get']>>;
    let bytes: Uint8Array;
    try {
      found = await this.#packages.get(input.packageKey);
      if (found === null) return refuse('unavailable', { pkg: 'missing' });
      if (found.size > PACKAGE_V2_MAX_BYTES) return refuse('unavailable', { pkg: 'too_large' });
      bytes = await found.bytes();
    } catch {
      return refuse('unavailable');
    }
    if (bytes.length > PACKAGE_V2_MAX_BYTES) return refuse('unavailable', { pkg: 'too_large' });
    if ((await sha256HexBytes(bytes)) !== input.packageSha256) {
      return refuse('unavailable', { pkg: 'hash' });
    }
    let raw: unknown;
    try {
      raw = JSON.parse(
        new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes),
      ) as unknown;
    } catch {
      // Over the v1 cap and not even JSON: too large for a v1 package, and not a v2 one.
      return refuse('unavailable', {
        pkg: bytes.length > PACKAGE_MAX_BYTES ? 'too_large' : 'schema',
      });
    }
    const v = typeof raw === 'object' && raw !== null ? (raw as { v?: unknown }).v : undefined;
    if (v !== 2 && v !== 3 && bytes.length > PACKAGE_MAX_BYTES) {
      return refuse('unavailable', { pkg: 'too_large' });
    }
    const parsed = (v === 3 ? TestPackageV3 : v === 2 ? TestPackageV2 : TestPackage).safeParse(raw);
    if (!parsed.success) return refuse('unavailable', { pkg: 'schema' });
    const pkg = parsed.data;
    if (
      pkg.testVersionId !== input.testVersionId ||
      pkg.rulesetVersionId !== input.rulesetVersionId ||
      pkg.durationSeconds !== input.durationSeconds ||
      // The token's lifetime and the database's cap hold for api's number (B-13, B-14): never give more.
      extraTimeOf(pkg, input.extras.grantedPct) > input.extras.extraTimeSeconds
    ) {
      return refuse('unavailable', { pkg: 'mismatch' });
    }
    if (pkg.v === 1) return { v: 1, pkg };
    const seeds: StoredSeeds = {};
    try {
      for (const section of pkg.sections) {
        const seed = await drawSeed(input.sessionId, section.id);
        seeds[section.id] = { seed: hexOf(seed), sha256: await sha256HexBytes(seed) };
      }
    } catch {
      // drawSeed takes lower-case uuids only (R5-52 b).
      return refuse('unavailable', { pkg: 'schema' });
    }
    return { v: pkg.v, pkg, header: headerOf(pkg), seeds };
  }

  // ---- start / attach / item -------------------------------------------------------------------------------------

  /**
   * M2 R5-66 c: whether this object holds a session, live or finished (its meta is stored). Reads one key and writes
   * nothing, so the edge may call it before every grant, lobby mint and OTP send; api treats `live` as a resume.
   */
  peek(): Promise<SessionPeekRes> {
    return Promise.resolve({ live: this.#meta() !== undefined });
  }

  /**
   * Build-notes "B4 first reviews" b: whether `start` would pass its first-start window check at this instant, by
   * this object's own clock and the same rule: true when the object holds a session (a resume), when api holds a
   * stored start, or when there is no window (a D1 row); else whether now is inside `[nb, na]` (an unparsable window
   * is never inside). Reads one key and writes nothing. The route asks it before the photo step closes, so a start
   * refused for the window never closes it; `start` keeps the authoritative check.
   */
  canStart(input: StartWindowCheck): Promise<boolean> {
    if (this.#meta() !== undefined || input.grantStartedAt !== null) return Promise.resolve(true);
    return Promise.resolve(insideWindow(input.sw, this.#now()));
  }

  /**
   * Creates the session on the first call (`started_at` from the object's clock, the deadline alarm set) or resumes
   * it (same `started_at`, the nonce rotated, a new stream that supersedes the older). Refuses without
   * `adultConfirmed` (rule 9, L-13). A finished session answers its receipt. The photo is set once, at creation (a
   * resume ignores `input.photo`); every answer carries its stored hash, so the route pins the canonical photo only
   * when it holds exactly those bytes (SEC-1).
   *
   * M3a: creation pins the connectivity policy (A-30), starts the chain and sends the `start` progress mirror, and
   * refuses a start more than 60 s after its grant (A-9). A resume of a running session is a contact and a re-login
   * (§3.3): it may consume a credited resume (A-5) unless its own gap was credited or an amnesty is in force. A
   * suspended session answers `suspended`, with the tail grant inside its tail window (A-4, SEC2-7).
   */
  async start(input: StartInput): Promise<StartResult> {
    if (input.adultConfirmed !== true) return refuse('not_eligible');
    if (this.#kv.get(K.tombstone) !== undefined) return refuse('withdrawn');
    const nonceHash = await sha256Hex(input.nonce);
    const receiptRef = await receiptRefOf(input.sessionId);
    let pkg: ReadPackage | undefined;
    if (this.#meta() === undefined) {
      const read = await this.#readPackage(input);
      if ('ok' in read) return read;
      pkg = read;
    }
    const result = this.#tx((): StartResult => {
      const now = this.#now();
      const existing = this.#load(now);
      if (existing !== undefined) {
        if (
          existing.sessionId !== input.sessionId ||
          existing.orgId !== input.orgId ||
          existing.invitationId !== input.invitationId
        ) {
          return refuse('unavailable');
        }
        const settled = this.#settle(existing, now, false);
        if (withdrawn(settled)) return { ok: true, kind: 'withdrawn' };
        if (finished(settled)) {
          return {
            ok: true,
            kind: 'submitted',
            sessionId: settled.sessionId,
            startedAt: iso(settled.startedAt),
            photoSha256: settled.photo?.sha256 ?? null,
            receipt: this.#receipt(settled),
            settle: this.#settleGrant(settled, nonceHash),
          };
        }
        if (suspended(settled)) return this.#suspendedStart(settled, nonceHash);
        return this.#relogin(settled, now, nonceHash, input.amnesty === true);
      }
      // The withdrawal may have come while the package was read (AT-M3b-42).
      if (this.#kv.get(K.tombstone) !== undefined) return refuse('withdrawn');
      if (pkg === undefined) return refuse('unavailable');
      // M2 R5-63: a first start of a drive row is inside api's window by this object's own clock. Only here, when the
      // session is created; a resume (stored meta, or a lost object re-created from api's stored start) never checks.
      if (input.grantStartedAt === null && !insideWindow(input.sw, now)) {
        return refuse('outside_start_window');
      }
      // A session that api already recorded as started keeps that start (a lost object never extends the time).
      const stored = input.grantStartedAt === null ? Number.NaN : Date.parse(input.grantStartedAt);
      const startedAt = Number.isFinite(stored) ? Math.min(stored, now) : now;
      // M3a A-9 (R3 SEC-12): the token was minted at `grantIat`; a start later than δ after it could outlive the
      // token, so it is refused and retried with a fresh grant. Written so that a value that is no number is refused.
      if (!(startedAt - input.grantIat * 1000 <= START_GRANT_SKEW_MS)) {
        return refuse('unavailable');
      }
      const { flags, grantedPct } = input.extras;
      const extras: Extras = {
        ...input.extras,
        extraTimeSeconds: extraTimeOf(pkg.pkg, grantedPct),
      };
      const deadlineAt = startedAt + (input.durationSeconds + extras.extraTimeSeconds) * 1000;
      if (now > deadlineAt + GRACE_MS) return refuse('closed');
      if (pkg.v === 1) {
        this.#kv.put(K.pkg, pkg.pkg);
      } else {
        storePackageV2(this.#kv, pkg.pkg, scaledHeader(pkg.header, grantedPct));
        this.#kv.put(K2.seeds, pkg.seeds);
      }
      this.#leafKey();
      let created = this.#openStream(
        {
          v: 1,
          sessionId: input.sessionId,
          orgId: input.orgId,
          invitationId: input.invitationId,
          testVersionId: input.testVersionId,
          rulesetVersionId: input.rulesetVersionId,
          consentId: input.consentId,
          state: 'in_progress',
          startedAt,
          deadlineAt,
          submittedAt: null,
          nonceHash,
          finalNonceHash: null,
          activeStreamId: null,
          streamCount: 0,
          gseqHw: 0,
          receiptRef,
          // B-9, W0-19: with the camera off there is no photo, and the reason says no more than that.
          photo: flags.cameraOff ? null : input.photo,
          photoSkippedReason: flags.cameraOff
            ? 'declined'
            : input.photo === null
              ? input.photoSkippedReason
              : null,
          extras,
          lenMismatch: false,
          replay: null,
          coverage: null,
          gaps: [],
          mirror: { state: 'none', attempts: 0, nextAt: null, leaseUntil: null },
          ...(pkg.v === 1 ? {} : { pkgV: pkg.v, finishes: {} }),
          conn: initialConn(CURRENT_POLICY, now),
          chain: chainStart(input.sessionId),
          mirrorSeq: 0,
          progress: EMPTY_OUTBOX,
          evidenceSeq: 0,
          closedSections: [],
          tailDue: null,
          lastTailMirrorAt: null,
          tailClosed: false,
        },
        now,
      );
      created = {
        ...created,
        chain: linkTransition(this.#kv, created.chain, 'start', now, {
          policyId: created.conn.policyId,
          startedAt: iso(startedAt),
          deadlineAt: iso(deadlineAt),
          activeStreamId: created.activeStreamId,
        }),
      };
      created = this.#save(this.#progress(created, 'start', now));
      return {
        ok: true,
        kind: 'live',
        startedAt: iso(created.startedAt),
        photoSha256: created.photo?.sha256 ?? null,
        view: this.#view(created, now),
      };
    });
    await this.#tryFinal();
    await this.#schedule();
    return result;
  }

  /**
   * §3.3: a new login on a running session. A contact first (one gap, one resume: a credited gap consumes nothing
   * more), then `relogin_count += 1` and, unless the gap was credited, no resume is left or an amnesty is in force, a
   * credited resume (A-5). With none left the re-login is still allowed and nothing is suspended for it. The nonce
   * rotates and a new stream supersedes the older.
   */
  #relogin(settled: Meta, now: number, nonceHash: string, amnesty: boolean): StartResult {
    const policy = this.#policy(settled);
    const contacted = this.#contact(settled, now);
    const { conn } = contacted.meta;
    const consume = !contacted.credited && conn.creditedResumes < policy.resumesMax && !amnesty;
    let meta = this.#openStream(
      {
        ...contacted.meta,
        nonceHash,
        conn: {
          ...conn,
          reloginCount: conn.reloginCount + 1,
          creditedResumes: conn.creditedResumes + (consume ? 1 : 0),
          amnestyRelogins: conn.amnestyRelogins + (amnesty ? 1 : 0),
        },
      },
      now,
    );
    meta = this.#save({
      ...meta,
      chain: linkTransition(this.#kv, meta.chain, 'relogin', now, {
        amnesty,
        resumeConsumed: consume,
        reloginCount: meta.conn.reloginCount,
        creditedResumes: meta.conn.creditedResumes,
        activeStreamId: meta.activeStreamId,
      }),
    });
    return {
      ok: true,
      kind: 'live',
      startedAt: iso(meta.startedAt),
      photoSha256: meta.photo?.sha256 ?? null,
      view: this.#view(meta, now),
      ...this.#bufferKeyOf(),
    };
  }

  /**
   * M3b B-20: a login while recordings may still arrive. Its token is good for the voice route and the buffer key; the nonce
   * that was live at the end stays, and the two newest ones of later logins.
   */
  #settleGrant(meta: Meta, nonceHash: string): { bufferKey?: string } | null {
    if (!settling(meta)) return null;
    this.#save({ ...meta, tailNonces: [...(meta.tailNonces ?? []), nonceHash].slice(-2) });
    return this.#bufferKeyOf();
  }

  /**
   * §3.3, SEC2-7: a login on a suspended session counts nothing. Inside the tail window its nonce becomes a tail
   * grant (carry, buffer-key and attach only; the pre-suspension nonce stays, plus the two most recent tail nonces)
   * and the buffer key goes with it; after the window there is no token and no key.
   */
  #suspendedStart(meta: Meta, nonceHash: string): StartResult {
    const tail = !meta.tailClosed;
    if (tail)
      this.#save({ ...meta, tailNonces: [...(meta.tailNonces ?? []), nonceHash].slice(-2) });
    return {
      ok: true,
      kind: 'suspended',
      sessionId: meta.sessionId,
      startedAt: iso(meta.startedAt),
      photoSha256: meta.photo?.sha256 ?? null,
      tail,
      ...(tail ? this.#bufferKeyOf() : {}),
    };
  }

  /**
   * A reload: a new stream for the same token (the older stream is superseded). A finished session reads only. M3a:
   * a contact first (A-1); a suspended session shows its suspended view and opens no stream (§3.4). The limit comes
   * before the state, so a finished and a suspended session are limited too (FX-13).
   */
  async attach(auth: SessionAuth): Promise<AttachResult> {
    const presented = await sha256Hex(auth.nonce);
    const result = this.#tx((): AttachResult => {
      const now = this.#now();
      const stored = this.#load(now);
      const who = this.#authorise(stored, presented, auth.orgId);
      if (typeof who !== 'string' || stored === undefined) return who as Refusal;
      const { meta } = this.#enter(stored, now, who);
      if (withdrawn(meta)) return refuse('withdrawn');
      const limited = this.#limit('attach', now);
      if (limited !== null) return this.#done(limited, now);
      if (finished(meta)) {
        // A settle grant delivers recordings and nothing else (M3b B-20).
        if (who === 'tail') return refuse('closed');
        const key = settling(meta) ? this.#bufferKeyOf() : {};
        return { ok: true, kind: 'live', view: this.#view(meta, now), ...key };
      }
      if (suspended(meta)) {
        return {
          ok: true,
          kind: 'suspended',
          view: this.#suspendedView(meta, now),
          ...(meta.tailClosed ? {} : this.#bufferKeyOf()),
        };
      }
      const next = this.#save(this.#openStream(meta, now));
      return this.#done(
        { ok: true, kind: 'live', view: this.#view(next, now), ...this.#bufferKeyOf() },
        now,
      );
    });
    await this.#tryFinal();
    await this.#schedule();
    return result;
  }

  /** The end of a running session's transaction: a `section` progress mirror if a section closed (A-14). */
  #done<T>(result: T, now: number): T {
    this.#noteSections(now);
    return result;
  }

  /**
   * The session's leaf key (FX-5): made with the session or at its upgrade, then only ever read. It stays as long as
   * the events it salts do, after the session has ended too: without it no stored answer can be shown to be the one the
   * chain holds.
   */
  #leafKey(): string {
    const kept = this.#kv.get<string>(K.leafKey);
    if (kept !== undefined) return kept;
    const key = this.#newLeafKey();
    this.#kv.put(K.leafKey, key);
    return key;
  }

  /** The serve nonce of a position (A-11): made at the first serve, the same on every later one. */
  #nonceFor(position: number): string {
    const kept = this.#kv.get<string>(K.nonce(position));
    if (kept !== undefined) return kept;
    const nonce = this.#newNonce(position);
    this.#kv.put(K.nonce(position), nonce);
    return nonce;
  }

  /**
   * Serves one prompt; the first serve stamps `served_at` (server time). Only until the deadline: the 60 s grace is
   * for saves already in flight, not for new reads (SEC-C1b-4), so after the deadline it answers `closed`. M3a: every
   * serve carries the position's serve nonce (A-11); a suspended session serves nothing (409 `suspended`).
   */
  async item(auth: SessionAuth, position: number, afterSeq?: number): Promise<ItemResult> {
    const presented = await sha256Hex(auth.nonce);
    const result = this.#tx((): ItemResult => {
      const now = this.#now();
      const stored = this.#load(now);
      const who = this.#authorise(stored, presented, auth.orgId);
      if (typeof who !== 'string' || stored === undefined) return who as Refusal;
      const { meta, credited } = this.#enter(stored, now, who);
      if (withdrawn(meta)) return refuse('withdrawn');
      if (suspended(meta)) return refuse('suspended');
      if (finished(meta) || now > meta.deadlineAt) return refuse('closed');
      const limited = this.#limit('items', now);
      if (limited !== null) return this.#done(limited, now);
      if (meta.pkgV !== undefined) {
        const served = this.#itemV2(meta, position, afterSeq ?? 0, now);
        if (served.out.ok && !credited) this.#save({ ...served.meta, lastWorkAt: now });
        return this.#done(served.out, now);
      }
      const item = this.#items(this.#pkg()).get(position);
      if (item === undefined) return refuse('bad_request');
      const served = this.#served();
      const at = served[String(position)] ?? now;
      if (served[String(position)] === undefined) {
        this.#kv.put(K.served, { ...served, [String(position)]: at });
      }
      return {
        ok: true,
        item: {
          position: item.position,
          kind: item.kind,
          sectionId: item.sectionId,
          prompt: item.prompt,
          ...(item.options === undefined ? {} : { options: item.options }),
          ...(item.maxChars === undefined ? {} : { maxChars: item.maxChars }),
          servedAt: iso(at),
          nonce: this.#nonceFor(position),
        },
      };
    });
    await this.#tryFinal();
    await this.#schedule();
    return result;
  }

  /**
   * One v2 position (§4.6, R5-20, R5-45): only in an open section (a closed one is 410 `section_closed`; a position
   * outside the session is 400). A section not yet entered is 409 `out_of_order` with `ackSeq` while `afterSeq` is
   * ahead of the active stream's accepted high-water mark (the GET overtook a queued `section.finish`, R5-59 d), else
   * 400. A forward-only section serves its highest served position again, refuses any position below it (410) and
   * serves only the next one, and that only once the high-water mark reaches `afterSeq` (else 409 `out_of_order` with
   * `ackSeq`), so the edits of item N the client enqueued before asking for N+1 are never refused. The first serve
   * stamps `served_at`.
   */
  #itemV2(
    meta: Meta,
    position: number,
    afterSeq: number,
    now: number,
  ): { out: ItemResult; meta: Meta } {
    const no = (out: Refusal) => ({ out, meta });
    const { header, clocks } = this.#sync(meta, now);
    const s = sectionOfPosition(header, position);
    const section = header.sections[s];
    const clock = clocks[s];
    if (section === undefined || clock === undefined) return no(refuse('bad_request'));
    if (clock.state === 'not_entered') {
      const hw = this.#hw(meta);
      return no(afterSeq > hw ? refuse('out_of_order', { ackSeq: hw }) : refuse('bad_request'));
    }
    if (clock.state === 'closed') return no(refuse('section_closed'));
    const served = this.#served();
    if (section.section.navigation === 'forward_only') {
      const highest = this.#highestServed(section, served);
      if (highest !== null && position < highest) return no(refuse('section_closed'));
      const next = highest === null ? section.first : highest + 1;
      if (position > next) return no(refuse('bad_request'));
      if (position === next) {
        const hw = this.#hw(meta);
        if (afterSeq > hw) return no(refuse('out_of_order', { ackSeq: hw }));
      }
    }
    const slot = this.#slot(header, position);
    if (slot === undefined) throw new Error('session_draw_missing');
    const at = served[String(position)] ?? now;
    if (served[String(position)] === undefined) {
      this.#kv.put(K.served, { ...served, [String(position)]: at });
    }
    if (slot.content.item.kind === 'voice')
      return this.#serveVoice(meta, header, slot, position, at, now);
    const { item, options, prompt, drawn } = slot.content;
    const { kind } = item;
    if (kind === 'voice') throw new Error('session_package_missing');
    const v2 = {
      position,
      kind,
      sectionId: section.section.id,
      prompt,
      ...(options === undefined ? {} : { options }),
      ...(item.maxChars === undefined ? {} : { maxChars: item.maxChars }),
      ...mediaOf(item),
      ...(drawn.variantId === null ? {} : { variantId: drawn.variantId }),
      servedAt: iso(at),
      nonce: this.#nonceFor(position),
    };
    return { out: { ok: true, v2 }, meta };
  }

  /**
   * A voice question (M3b B-15 to B-18): the attempt the position is at, with its own nonce. The first call after a failure
   * the object saw serves the retake: another question of the pool, in the same place, once. The failed attempt is closed;
   * what came of it is kept.
   */
  #serveVoice(
    meta: Meta,
    header: V2Header,
    slot: Slot,
    position: number,
    at: number,
    now: number,
  ): { out: ItemResult; meta: Meta } {
    const { section, index } = slot.meta;
    let a = this.#book.current(position);
    if (a === undefined) {
      a = servedAttempt({
        position,
        attempt: 1,
        sectionId: section.id,
        drawPosition: slot.k + 1,
        itemVersionId: slot.content.drawn.itemVersionId,
        itemIndex: slot.draw.itemIndex[slot.k] ?? 0,
        nonce: this.#nonceFor(position),
        servedAt: at,
        retakeOf: null,
      });
      this.#book.put(a);
    } else if (retakeOffered(a, true) && a.failure !== null && a.failure !== 'incomplete') {
      const served = this.#book.all().map((b) => b.itemVersionId);
      const pick = computeReplacement(this.#kv, header, slot, a.itemVersionId, served);
      if (pick === null) {
        this.#book.put({ ...a, retakeUnavailable: true });
        return { out: refuse('retake_unavailable'), meta };
      }
      const failure = a.failure;
      this.#putVoice(meta, unsettled(a) ? closed(a) : a);
      a = servedAttempt({
        ...a,
        ...pick,
        attempt: 2,
        nonce: this.#newNonce(position),
        servedAt: now,
        retakeOf: { itemVersionId: a.itemVersionId, reason: failure },
      });
      this.#book.put(a);
      const chain = linkTransition(this.#kv, meta.chain, 'retake', now, {
        sectionId: section.id,
        position,
        failure,
      });
      meta = this.#save(this.#voiceDue({ ...meta, chain }, now));
    }
    const item = readItem(this.#kv, index, a.itemIndex);
    const { prepSeconds, maxAnswerSeconds } = item;
    // TestPackageV3 gives every voice item its two times (B-15).
    if (prepSeconds === undefined || maxAnswerSeconds === undefined) {
      throw new Error('session_package_missing');
    }
    const v2 = {
      position,
      kind: 'voice' as const,
      sectionId: section.id,
      prompt: item.prompt,
      ...mediaOf(item),
      prepSeconds,
      maxAnswerSeconds,
      attempt: a.attempt,
      servedAt: iso(a.servedAt),
      nonce: a.nonce,
    };
    return { out: { ok: true, v2 }, meta };
  }

  /**
   * An item image (R5-10, AT-M1-23): allowed only while the session runs, for a hash in the media list of an item
   * the DO has served and would serve again now (its section open; in a forward-only section, the current position).
   * Answers the package's own object path; every refusal is `invalid_link` (404), whatever the reason (E25).
   */
  async media(auth: SessionAuth, hash: string): Promise<MediaResult> {
    const presented = await sha256Hex(auth.nonce);
    const result = this.#tx((): MediaResult => {
      const now = this.#now();
      const stored = this.#load(now);
      const who = this.#authorise(stored, presented, auth.orgId);
      if (typeof who !== 'string' || stored === undefined) return who as Refusal;
      const { meta } = this.#enter(stored, now, who);
      if (withdrawn(meta)) return refuse('withdrawn');
      if (finished(meta) || suspended(meta) || now > meta.deadlineAt) return refuse('invalid_link');
      const limited = this.#limit('media', now);
      if (limited !== null) return limited;
      if (meta.pkgV === undefined || !SHA256_HEX.test(hash)) return refuse('invalid_link');
      const { header, clocks } = this.#sync(meta, now);
      const served = this.#served();
      for (const key of Object.keys(served)) {
        const position = Number(key);
        const s = sectionOfPosition(header, position);
        const section = header.sections[s];
        if (section === undefined || clocks[s]?.state !== 'open') continue;
        if (
          section.section.navigation === 'forward_only' &&
          this.#highestServed(section, served) !== position
        ) {
          continue;
        }
        // The item's base record holds its media; its variant parts are not read.
        const index =
          this.#book.current(position)?.itemIndex ??
          readDraw(this.#kv, s)?.itemIndex[position - section.first];
        const media =
          index === undefined
            ? undefined
            : readItemMedia(this.#kv, s, index)?.find((m) => m.hash === hash);
        if (media !== undefined) {
          return { ok: true, objectPath: media.objectPath, contentType: MEDIA_TYPES[media.ext] };
        }
      }
      return refuse('invalid_link');
    });
    await this.#tryFinal();
    await this.#schedule();
    return result;
  }

  /**
   * M3a A-12, §3.6: the browser's buffer key, set once: the first key posted is kept and every post (a second device
   * included, E25) is answered with the stored one. A live token of a running session, or on a suspended session the
   * pre-suspension token or a tail grant inside the tail window; never after it (the key is gone then).
   */
  async bufferKey(auth: SessionAuth, key: string): Promise<BufferKeyResult> {
    const presented = await sha256Hex(auth.nonce);
    const result = this.#tx((): BufferKeyResult => {
      const now = this.#now();
      const stored = this.#load(now);
      const who = this.#authorise(stored, presented, auth.orgId);
      if (typeof who !== 'string' || stored === undefined) return who as Refusal;
      const { meta } = this.#enter(stored, now, who);
      if (withdrawn(meta)) return refuse('withdrawn');
      if (finished(meta) && !settling(meta)) return refuse('closed');
      if (suspended(meta) && meta.tailClosed) return refuse('suspended');
      const limited = this.#limit('bufferKey', now);
      if (limited !== null) return this.#done(limited, now);
      const kept = this.#kv.get<string>(K.bufkey);
      if (kept === undefined) this.#kv.put(K.bufkey, key);
      return this.#done({ ok: true, key: kept ?? key }, now);
    });
    await this.#tryFinal();
    await this.#schedule();
    return result;
  }

  // ---- events ----------------------------------------------------------------------------------------------------

  /**
   * One batch on the active stream, in one transaction: `seq <= hw` is an idempotent resend (no new `gseq`); the next
   * must be `hw + 1`; the first gap stops the batch (409 `out_of_order`, `ackSeq = hw`, the events before it kept);
   * each accepted event takes the next `gseq`. An event that is not valid for the session (an unknown item, a splice
   * outside the text, a text over `maxChars`) rejects the whole batch (400) and nothing of it is kept (RT-13). An
   * answer at a position the DO has not served is acknowledged and recorded as refused, v1 and v2 alike (R5-59 b).
   * In a v2 session a signal kind outside the package's `captureSignals` is acknowledged and never stored (R5-59 c).
   *
   * M3a (§3.4): a batch naming a retired stream is 409 `stream_closed` with that stream's `ackSeq` (nothing stored);
   * an origin carry (A-13) continues an older stream's numbering: on a running session from a superseded stream, or a
   * retired one inside its carry window; on a suspended session only from a pre-suspension stream inside the tail
   * window, with `streamId = origin.streamId` (R3 SR2-1). Everything else on a suspended session is 409 `suspended`.
   */
  async events(auth: SessionAuth, batch: EventBatch): Promise<EventsResult> {
    const presented = await sha256Hex(auth.nonce);
    const result = this.#tx((): EventsResult => {
      const now = this.#now();
      const stored = this.#load(now);
      const who = this.#authorise(stored, presented, auth.orgId);
      if (typeof who !== 'string' || stored === undefined) return who as Refusal;
      const { meta } = this.#enter(stored, now, who);
      if (withdrawn(meta)) return refuse('withdrawn');
      if (finished(meta)) {
        return settling(meta) && who === 'final' ? this.#late(meta, batch, now) : refuse('closed');
      }
      if (suspended(meta)) return this.#tail(meta, batch, now);
      return this.#done(this.#running(meta, batch, now), now);
    });
    await this.#tryFinal();
    await this.#schedule();
    return result;
  }

  /** A batch on a running session (direct or an origin carry). */
  #running(meta: Meta, batch: EventBatch, now: number): EventsResult {
    const stream = this.#kv.get<StreamRow>(K.stream(batch.streamId));
    if (batch.streamId !== meta.activeStreamId) {
      if (stream === undefined) return refuse('bad_request');
      return stream.retiredAt === undefined
        ? refuse('superseded')
        : streamClosed(batch.streamId, stream);
    }
    if (stream === undefined) return refuse('unavailable');
    // The active stream itself was retired by the outage this very contact ended: the client attaches and carries.
    if (stream.retiredAt !== undefined) {
      return streamClosed(batch.streamId, stream);
    }
    if (batch.origin === undefined) {
      const limited = this.#limit('events', now);
      if (limited !== null) return limited;
      return this.#acceptBatch(meta, batch.streamId, stream, batch.events, false, now);
    }
    const originId = batch.origin.streamId;
    const origin = this.#kv.get<StreamRow>(K.stream(originId));
    // Only another stream of this session (A-13): never the active one, never an id it did not issue.
    if (origin === undefined || originId === meta.activeStreamId) return refuse('bad_request');
    // A retired stream's tail is taken only inside its carry window (A-7); afterwards the stream is closed for good.
    if (carryClosed(origin, now)) {
      return streamClosed(originId, origin);
    }
    const limited = this.#limit('events', now);
    if (limited !== null) return limited;
    return this.#acceptBatch(meta, originId, origin, batch.events, true, now);
  }

  /**
   * M3b B-20: after the end only the manifest of the recording that was running then is still taken, on the page's own
   * stream or carried from an older one, with the token that was live at the end. Whatever else the batch holds is
   * acknowledged and changes nothing.
   */
  #late(meta: Meta, batch: EventBatch, now: number): EventsResult {
    const streamId = batch.origin?.streamId ?? batch.streamId;
    const stream = this.#kv.get<StreamRow>(K.stream(streamId));
    if (stream === undefined) return refuse('bad_request');
    if (carryClosed(stream, now)) return streamClosed(streamId, stream);
    const limited = this.#limit('events', now);
    if (limited !== null) return limited;
    return this.#acceptBatch(meta, streamId, stream, batch.events, batch.origin !== undefined, now);
  }

  /**
   * A batch on a suspended session (A-4, A-7, R3 SR2-1): only an origin carry of a pre-suspension stream, naming that
   * stream as its own, inside the tail window; else 409 `suspended`. A stream an earlier outage retired whose own carry
   * window had closed before the suspension stays closed (409 `stream_closed`, as on a running session).
   */
  #tail(meta: Meta, batch: EventBatch, now: number): EventsResult {
    if (batch.origin === undefined || meta.tailClosed) return refuse('suspended');
    if (now > (meta.conn.tailWindowEnd ?? now)) return refuse('suspended');
    const origin = this.#kv.get<StreamRow>(K.stream(batch.streamId));
    if (origin === undefined) return refuse('bad_request');
    // The client shaped this carry for a running session (its active stream, W2-7): it has to learn of the suspension,
    // attach and carry again. A 400 would tell it the edits themselves are bad.
    if (batch.origin.streamId !== batch.streamId) return refuse('suspended');
    if (carryClosed(origin, now)) {
      return streamClosed(batch.streamId, origin);
    }
    const limited = this.#limit('events', now);
    if (limited !== null) return limited;
    return this.#acceptBatch(meta, batch.streamId, origin, batch.events, true, now);
  }

  #acceptBatch(
    meta: Meta,
    streamId: string,
    stream: StreamRow,
    events: ClientEventV3[],
    origin: boolean,
    now: number,
  ): EventsResult {
    try {
      return this.#accept(meta, streamId, stream, events, origin, now);
    } catch (err) {
      if (err instanceof BatchRejected) return refuse('bad_request');
      throw err;
    }
  }

  /**
   * Accepts one batch on `streamId`'s numbering. M3a additions: a client stamp below the stream's `tLast` is refused
   * and counted (`clock_regressions`, A-13): an answer is stored as refused, a signal or heartbeat is acknowledged and
   * never stored, and neither takes a gseq unless stored; on a retired stream an answer stamped after the frozen edge
   * `tMaxAcked + pauseAfter + tolerance` (`tMaxAcked` is the first carried stamp when the stream was retired with
   * nothing acknowledged) is refused and counted (`paused_edit_refusals`, A-7); an answer whose `n` is
   * not the position's serve nonce is refused and counted (`nonce_mismatches`, A-11). A retired stream's answer meets the
   * section clocks at the time its stamp stands for, `min(L + (t - tMaxAcked), minLag + t)` kept between `L` and
   * `L + pauseAfter`, with `L` the last contact before that outage (FX-2): what was typed before a section closed is kept, however late it arrives, until
   * the candidate works on (`lastWorkAt`); from then on it is checked when it arrives, as any other batch. Only
   * refused answers are listed in `refusedSeqs` (W1-6). `tLast` moves with every
   * acknowledged event, stored or not (SEC2-5). The stored events are linked into the chain as one batch entry in this
   * transaction (A-10); a retired stream's accepted carry is recorded as a tail and, on a suspended session, sends a
   * debounced `tail` progress mirror (A-14).
   */
  #accept(
    meta: Meta,
    streamId: string,
    stream: StreamRow,
    events: ClientEventV3[],
    origin: boolean,
    now: number,
  ): EventsResult {
    const policy = this.#policy(meta);
    // A suspended session's clocks stand at the pause (§3.1), so its tail is checked against them as they were.
    const clock = this.#clockNow(meta, now);
    const nav = meta.pkgV !== undefined ? this.#navigator(meta, clock) : null;
    const items = meta.pkgV !== undefined ? null : this.#items(this.#pkg());
    const header = meta.pkgV !== undefined ? readHeader(this.#kv) : null;
    const served = this.#served();
    const retired = stream.retiredAt !== undefined;
    let tMaxAcked = stream.tMaxAcked;
    const pastEdge = (t: number): boolean =>
      retired &&
      tMaxAcked !== undefined &&
      t > tMaxAcked + (policy.pauseAfterSeconds + policy.pausedEditToleranceSeconds) * 1000;
    const { retiredL } = stream;
    let { minLag } = stream;
    const workedOn = (meta.lastWorkAt ?? 0) >= (stream.retiredAt ?? Number.POSITIVE_INFINITY);
    /**
     * When an answer stamped `t` meets the section clocks (FX-2): only a retired stream's is dated by its stamp, and only
     * while nothing was worked on since its outage. Two estimates, and the earlier counts: on from the last contact, which
     * is late when that contact brought only the start of a backlog, and by the page clock's offset. Never before the
     * last contact (a section past its grace by then stays closed) nor after the pause.
     */
    const answeredAt = (t: number): number => {
      if (workedOn || retiredL === undefined || tMaxAcked === undefined) return clock;
      const at = Math.min(retiredL + (t - tMaxAcked), (minLag ?? Number.POSITIVE_INFINITY) + t);
      return Math.min(Math.max(at, retiredL), retiredL + policy.pauseAfterSeconds * 1000);
    };
    // Every refused seq of this batch once, newly stored or resent after a lost ack (R5-67).
    const refusedSet = new Set<number>();
    const earlier = new Set(stream.refused ?? []);
    const newlyRefused: number[] = [];
    const refuseSeq = (seq: number): void => {
      refusedSet.add(seq);
      newlyRefused.push(seq);
      earlier.add(seq);
    };
    const answers = new Map<number, AnswerState | undefined>();
    const answerOf = (position: number): AnswerState | undefined => {
      if (!answers.has(position)) answers.set(position, this.#kv.get(K.answer(position)));
      return answers.get(position);
    };
    const nonces = new Map<number, string | undefined>();
    const wrongNonce = (position: number, n: string): boolean => {
      if (!nonces.has(position)) nonces.set(position, this.#kv.get<string>(K.nonce(position)));
      const kept = nonces.get(position);
      return kept !== undefined && !constantTimeEqual(n, kept);
    };
    /**
     * W2-15: a carried edit was made on the text or choice its own page showed. If another stream's edit was applied to
     * the position after this stream opened, the page never showed that: a splice would land inside text it did not
     * know, a choice would put back an older one.
     */
    const outdated = new Map<number, boolean>();
    const changedSince = (position: number): boolean => {
      if (!origin) return false;
      const found = outdated.get(position);
      if (found !== undefined) return found;
      const state = this.#kv.get<AnswerState>(K.answer(position));
      const last = state === undefined ? undefined : this.#kv.get<StoredEvent>(K.event(state.gseq));
      const changed =
        last !== undefined && last.streamId !== streamId && last.tServer > stream.openedAt;
      outdated.set(position, changed);
      return changed;
    };
    const known = (position: number): boolean =>
      header === null ? (items?.has(position) ?? false) : position >= 1 && position <= header.total;
    const accepted: StoredEvent[] = [];
    let hw = stream.hw;
    let gseq = meta.gseqHw;
    let tLast = stream.tLast;
    let lenMismatch = meta.lenMismatch;
    let gap = false;
    let worked = false;
    const late = finished(meta);
    const intake = new Intake(this.#book, meta.voice?.latest ?? null);
    const notes = new Notes(this.#kv);
    /** The candidate's position holds a voice question. */
    const spoken = (position: number): boolean =>
      header?.sections[sectionOfPosition(header, position)]?.section.format === 'voice';
    /** The time a voice question of an open section gives, or null where no recording may start now. */
    const voiceSeconds = (position: number, at: number): number | null => {
      const item = nav?.answer(position, at);
      return item === undefined || item === 'refused' || served[String(position)] === undefined
        ? null
        : (item.maxAnswerSeconds ?? null);
    };
    const counts = { regressions: 0, paused: 0, nonce: 0 };
    const bucket = meta.heartbeats ?? { tokens: HEARTBEAT_BURST, at: now };
    let tokens = Math.min(
      HEARTBEAT_BURST,
      bucket.tokens + Math.max(0, now - bucket.at) / HEARTBEAT_STORE_EVERY_MS,
    );
    let addedBytes = 0;
    for (const event of events) {
      if (event.seq <= hw) {
        if (earlier.has(event.seq)) refusedSet.add(event.seq);
        continue;
      }
      if (event.seq !== hw + 1) {
        gap = true;
        break;
      }
      const { seq, t, ...body } = event;
      // Frozen at the retirement, as `tMaxAcked`: what a carry says late says nothing about the page's clock.
      if (!retired) minLag = Math.min(minLag ?? Number.POSITIVE_INFINITY, now - t);
      // Retired with nothing acknowledged: its first carried heartbeat or answer, whatever becomes of it, anchors the edge
      // for good. A held signal does not: it goes first with the time it was raised, before the stream opened (W2-13).
      const answer = isAnswer(body) || body.kind === 'answer.voice';
      if (retired && (answer || body.kind === 'heartbeat' || body.kind === 'voice.start')) {
        tMaxAcked ??= t;
      }
      const regressed = tLast !== undefined && t < tLast;
      if (!regressed) tLast = t;
      if (late && body.kind !== 'answer.voice') {
        if (answer) refuseSeq(seq);
        hw = seq;
        continue;
      }
      if (regressed && !answer) {
        // A-13: acknowledged and counted, never stored (eventLeaf refuses a refused signal), no gseq.
        counts.regressions += 1;
        hw = seq;
        continue;
      }
      if (body.kind === 'heartbeat') {
        if (tokens < 1) {
          // Acknowledged, not stored (SEC-C1b-2).
          hw = seq;
          continue;
        }
        tokens -= 1;
      }
      if (body.kind === 'signal' && header !== null && !header.captureSignals.includes(body.sig)) {
        // Data minimisation (§6.7, R2-12, R5-59 c): acknowledged like a thinned heartbeat, never stored.
        hw = seq;
        continue;
      }
      const next = gseq + 1;
      let refused = false;
      let kept: EventBody = body;
      if (isNoteEvent(body)) {
        const taken = notes.take(body, {
          now,
          streamId,
          carriedFrom: origin ? stream.openedAt : null,
          captures: (sig) => header === null || header.captureSignals.includes(sig),
        });
        if (!taken) {
          hw = seq;
          continue;
        }
      } else if (isVoiceEvent(body)) {
        if (!spoken(body.item)) throw new BatchRejected();
        const at = answeredAt(t);
        let taken: Taken = 'refused';
        if (regressed) counts.regressions += 1;
        else if (body.kind !== 'voice.fail' && pastEdge(t)) counts.paused += 1;
        else {
          const handled = intake.voice(body, {
            at,
            streamId,
            maxAnswerSeconds: voiceSeconds(body.item, at),
            lastSaveAt: meta.deadlineAt + GRACE_MS,
            outage: retired,
            running: meta.state === 'in_progress',
            micMonitoringOff: meta.extras?.flags.micMonitoringOff === true,
          });
          taken = handled.taken;
          kept = handled.body;
        }
        if (taken === 'nonce') counts.nonce += 1;
        if (taken === 'ok') worked ||= !retired && body.kind !== 'voice.fail';
        else if (answer) {
          refused = true;
          refuseSeq(seq);
        } else {
          // Acknowledged and never stored: only an answer is kept as refused. The ack's `voice` says where the attempt is.
          hw = seq;
          continue;
        }
      } else if (isAnswer(body)) {
        if (!known(body.item)) throw new BatchRejected();
        let item: AnswerItem | 'refused' | undefined = 'refused';
        if (regressed) counts.regressions += 1;
        else if (pastEdge(t)) counts.paused += 1;
        else if (wrongNonce(body.item, body.n)) counts.nonce += 1;
        else if (!changedSince(body.item) && served[String(body.item)] !== undefined) {
          // Only a position the DO has served takes an answer, v1 and v2 alike (R5-59 b): final.json then never
          // names a position the mirror's served[] lacks.
          item = nav === null ? items?.get(body.item) : nav.answer(body.item, answeredAt(t));
          if (item === undefined) throw new BatchRejected();
        }
        if (item === 'refused') {
          // Acknowledged and recorded, never applied (R5-20, R5-59 b, M3a A-7, A-11, A-13, W2-15).
          refused = true;
          refuseSeq(seq);
        } else {
          const state = applyAnswer(answerOf(body.item), body, item, next);
          if (state === null) throw new BatchRejected();
          if (body.kind === 'answer.text' && body.len !== undefined && state.kind === 'text') {
            if (body.len !== state.text.length) lenMismatch = true;
          }
          answers.set(body.item, state);
          worked ||= !retired;
        }
      } else if (body.kind === 'section.finish' && nav !== null) {
        if (!nav.finish(body.sectionId)) throw new BatchRejected();
      } else if (body.kind === 'signal' && body.item !== null && !known(body.item)) {
        throw new BatchRejected();
      }
      const storedEvent: StoredEvent = {
        gseq: next,
        streamId,
        seq,
        t,
        tServer: now,
        body: kept,
        ...(refused ? { refused: true as const } : {}),
      };
      addedBytes += storedBytes(storedEvent);
      accepted.push(storedEvent);
      gseq = next;
      hw = seq;
    }
    const counted = meta.stored ?? { events: 0, bytes: 0 };
    const total = { events: counted.events + accepted.length, bytes: counted.bytes + addedBytes };
    if (total.events > MAX_STORED_EVENTS || total.bytes > MAX_STORED_EVENT_BYTES) {
      // Refused whole: nothing of the batch is kept and the high-water mark does not move (SEC-C1b-2).
      return refuse('too_large');
    }
    // A-10: one leaf per stored event, before anything is written; an event the contract refuses fails the batch.
    let leaves: string[];
    try {
      leaves = leavesOf(accepted, this.#leafKey());
    } catch {
      throw new BatchRejected();
    }
    for (const event of accepted) this.#kv.put(K.event(event.gseq), event);
    for (const [position, state] of answers) {
      if (state !== undefined) this.#kv.put(K.answer(position), state);
    }
    for (const a of intake.attempts) this.#putVoice(meta, a);
    notes.store();
    let current = meta;
    if (hw !== stream.hw) {
      const refusedKept = [...(stream.refused ?? []), ...newlyRefused].filter(
        (seq) => seq > hw - REFUSED_WINDOW,
      );
      this.#kv.put<StreamRow>(K.stream(streamId), {
        hw,
        openedAt: stream.openedAt,
        ...(tLast === undefined ? {} : { tLast }),
        ...(stream.retiredAt === undefined ? {} : { retiredAt: stream.retiredAt }),
        ...(stream.carryUntil === undefined ? {} : { carryUntil: stream.carryUntil }),
        ...(tMaxAcked === undefined ? {} : { tMaxAcked }),
        ...(retiredL === undefined ? {} : { retiredL }),
        ...(minLag === undefined ? {} : { minLag }),
        ...(refusedKept.length === 0 ? {} : { refused: refusedKept }),
      });
      let conn: Conn = {
        ...meta.conn,
        clockRegressions: meta.conn.clockRegressions + counts.regressions,
        pausedEditRefusals: meta.conn.pausedEditRefusals + counts.paused,
        nonceMismatches: meta.conn.nonceMismatches + counts.nonce,
      };
      if (retired && origin) {
        conn = withTail(conn, {
          streamId,
          events: hw - stream.hw,
          delaySeconds: Math.max(0, Math.floor((now - (stream.retiredAt ?? now)) / 1000)),
        });
      }
      let next: Meta = {
        ...meta,
        gseqHw: gseq,
        lenMismatch,
        stored: total,
        heartbeats: { tokens, at: now },
        conn,
        ...(nav === null ? {} : { finishes: nav.finishes }),
        ...(nav === null || !worked ? {} : { lastWorkAt: now }),
      };
      if (intake.attempts.length > 0) {
        const voice = { latest: intake.latest, work: next.voice?.work ?? null };
        next = this.#voiceDue({ ...next, voice }, now);
      }
      if (accepted.length > 0) {
        next = {
          ...next,
          chain: linkBatch(this.#kv, next.chain, {
            at: now,
            streamId,
            origin,
            events: accepted,
            leaves,
          }),
        };
      }
      if (suspended(next)) next = this.#tailMirror(next, now);
      current = this.#save(next);
      // A finish in this batch may have opened the next section: drawn now, before its first serve. By the section
      // clock: the clocks of a suspended session stand at the pause, so its tail draws nothing that opens later.
      if (nav !== null) this.#sync(current, this.#clockNow(current, now));
    }
    const refusedSeqs = [...refusedSet];
    if (gap) {
      // The part before the gap is kept: its refusals are reported as an ack would (R5-67).
      return refuse('out_of_order', {
        ackSeq: hw,
        ...(refusedSeqs.length === 0 ? {} : { refusedSeqs }),
      });
    }
    return {
      ok: true,
      ackSeq: hw,
      ackStreamId: streamId,
      serverNow: iso(now),
      deadlineAt: iso(current.deadlineAt),
      state: shown(current.state),
      connectivity: {
        creditedSeconds: current.conn.creditedSeconds,
        creditedResumes: current.conn.creditedResumes,
      },
      ...(refusedSeqs.length === 0 ? {} : { refusedSeqs }),
      ...(meta.pkgV === 3 ? { voice: this.#voiceView(current, now) } : {}),
    };
  }

  /** A-14: after a suspended session's tail batch, a `tail` progress mirror now or, debounced, a minute after the last. */
  #tailMirror(meta: Meta, now: number): Meta {
    const last = meta.lastTailMirrorAt;
    if (last === null || now - last >= TAIL_MIRROR_EVERY_MS) {
      return this.#progress({ ...meta, lastTailMirrorAt: now, tailDue: null }, 'tail', now);
    }
    return { ...meta, tailDue: last + TAIL_MIRROR_EVERY_MS };
  }

  /**
   * The navigation rules of one v2 batch (§4.6, R5-20), at the DO time the batch arrived; an answer at its own time `at`
   * (FX-2; only the section clocks are read then, nothing is drawn for a past instant). `answer` gives the slot an
   * edit at a served position is checked against (the caller refuses an unserved one first, R5-59 b), `'refused'` for
   * a section not entered, finished, or past its deadline + GRACE_MS, or for a position below the highest served one
   * of a forward-only section, or undefined for a position outside the session. `finish` closes an open section (a
   * closed or unentered one is left as it is); false for an unknown section. `captures` says whether the package
   * captures a signal kind (R5-59 c).
   */
  #navigator(meta: Meta, now: number) {
    const header = readHeader(this.#kv);
    const finishes: Record<string, number> = { ...(meta.finishes ?? {}) };
    const served = this.#served();
    const clocksAt = (at: number) => sectionClocks(header, { ...this.#times(meta), finishes }, at);
    let clocks = clocksAt(now);
    const cache = new Map<number, AnswerItem | undefined>();
    const captured = new Set<string>(header.captureSignals);
    return {
      finishes,
      has: (position: number): boolean => position >= 1 && position <= header.total,
      captures: (sig: string): boolean => captured.has(sig),
      finish: (sectionId: string): boolean => {
        const s = header.sections.findIndex((m) => m.section.id === sectionId);
        if (s < 0) return false;
        if (clocks[s]?.state === 'open') {
          finishes[sectionId] = now;
          clocks = clocksAt(now);
        }
        return true;
      },
      answer: (position: number, at: number): AnswerItem | 'refused' | undefined => {
        const s = sectionOfPosition(header, position);
        const section = header.sections[s];
        const clock = (at === now ? clocks : clocksAt(at))[s];
        if (section === undefined || clock === undefined) return undefined;
        // A finish counts whenever it was made: a section already finished takes nothing, at an earlier `at` too.
        if (clock.openedAt === null || clock.finishedAt !== null) return 'refused';
        if (clock.deadlineAt !== null && at > clock.deadlineAt + GRACE_MS) return 'refused';
        if (section.section.navigation === 'forward_only') {
          const highest = this.#highestServed(section, served);
          if (highest !== null && position < highest) return 'refused';
        }
        if (!cache.has(position)) {
          // A served position's section was drawn before its first serve (R5-19).
          const slot = this.#slot(header, position);
          cache.set(position, slot === undefined ? undefined : answerItemOf(slot.content));
        }
        return cache.get(position);
      },
    };
  }

  // ---- withdrawal (M3b B-27, §3.6) -----------------------------------------------------------------------------------

  /**
   * The candidate's explicit withdrawal during the test: terminal, never an outcome (rule 2). It works with Postgres and the
   * queue down: the last message, `session_withdrawn`, carries it there.
   */
  async withdraw(auth: SessionAuth): Promise<WithdrawResult> {
    const presented = await sha256Hex(auth.nonce);
    const result = this.#tx((): WithdrawResult => {
      const now = this.#now();
      const stored = this.#load(now);
      const who = this.#authorise(stored, presented, auth.orgId);
      if (typeof who !== 'string' || stored === undefined) return who as Refusal;
      const { meta } = this.#enter(stored, now, who);
      if (withdrawn(meta)) return { ok: true };
      // A test that has ended is withdrawn from the status page.
      if (finished(meta)) return refuse('closed');
      if (suspended(meta)) return refuse('suspended');
      const limited = this.#limit('withdraw', now);
      if (limited !== null) return limited;
      this.#kv.delete(K.bufkey);
      this.#save({
        ...this.#dropAttempts(meta, now),
        state: 'withdrawn',
        withdrawnAt: now,
        finalNonceHash: meta.nonceHash,
        nonceHash: null,
        mirror: { state: 'pending', attempts: 0, nextAt: now, leaseUntil: null },
        mirrorSeq: meta.mirrorSeq + 1,
        progress: EMPTY_OUTBOX,
        chain: linkTransition(this.#kv, meta.chain, 'withdraw', now, {}),
      });
      return { ok: true };
    });
    await this.#tryFinal();
    await this.#schedule();
    return result;
  }

  async withdrawBeforeStart(): Promise<WithdrawBeforeStart> {
    const result = this.#tx((): WithdrawBeforeStart => {
      const now = this.#now();
      const stored = this.#load(now);
      if (stored === undefined) {
        this.#kv.put(K.tombstone, now);
        return { session: 'none' };
      }
      // Time alone may have ended it.
      const meta = this.#settle(stored, now, false);
      return { session: meta.state === 'in_progress' ? 'in_progress' : 'over' };
    });
    await this.#tryFinal();
    await this.#schedule();
    return result;
  }

  async withdrawAfterEnd(): Promise<WithdrawAfterEndResult> {
    const result = this.#tx((): WithdrawAfterEndResult => {
      const now = this.#now();
      const stored = this.#load(now);
      if (stored === undefined) return refuse('conflict');
      let meta = this.#settle(stored, now, false);
      if (meta.state === 'in_progress') return refuse('conflict');
      if (withdrawn(meta)) return { ok: true, mirrorFollows: meta.mirror.state !== 'failed' };
      if (meta.withdrawnAfterEndAt === undefined) {
        meta = { ...this.#dropAttempts(meta, now), withdrawnAfterEndAt: now };
        const tail = suspended(meta) && (!meta.tailClosed || meta.tailClosing === true);
        if (tail || meta.settle !== undefined) {
          // The chain is still open: whatever window there was ends here.
          const chain = linkTransition(this.#kv, meta.chain, 'withdraw_after_end', now, {});
          meta = { ...meta, chain };
          if (!tail) meta = this.#settled(meta, now);
          else if (meta.tailClosed) meta = this.#finishTail(meta, now);
          else meta = this.#closeTail(meta, now);
        } else {
          this.#save(meta);
        }
      }
      // A suspended session has no last message; a stored one is sent as it is.
      const built = this.#kv.get<LastMessage>(K.mirror);
      const carried =
        built === undefined ||
        ('withdrawnAfterEndAt' in built && built.withdrawnAfterEndAt !== undefined);
      return {
        ok: true,
        mirrorFollows: finished(meta) && carried && meta.mirror.state !== 'failed',
      };
    });
    await this.#tryFinal();
    await this.#schedule();
    return result;
  }

  // ---- submit, finalise, mirror ------------------------------------------------------------------------------------

  /**
   * The candidate's submit: the stream must hold every event up to `finalSeq` (else 409 with `ackSeq`). Idempotent: a
   * finished session (submitted, or auto-submitted by the alarm or past the grace) answers the same receipt. The
   * receipt does not wait for Postgres; the evidence and the mirror are tried once here and retried by the alarm.
   */
  async submit(
    auth: SessionAuth,
    request: { streamId: string; finalSeq: number },
  ): Promise<SubmitResult> {
    const presented = await sha256Hex(auth.nonce);
    const result = this.#tx((): SubmitResult => {
      const now = this.#now();
      const stored = this.#load(now);
      const who = this.#authorise(stored, presented, auth.orgId);
      if (typeof who !== 'string' || stored === undefined) return who as Refusal;
      const { meta } = this.#enter(stored, now, who);
      if (withdrawn(meta)) return refuse('withdrawn');
      if (finished(meta)) {
        return who === 'tail' ? refuse('closed') : { ok: true, receipt: this.#receipt(meta) };
      }
      // M3a §3.4: a suspended session takes no submit (it waits for the recruiter, A-23).
      if (suspended(meta)) return refuse('suspended');
      const stream = this.#kv.get<StreamRow>(K.stream(request.streamId));
      if (stream === undefined) return refuse('bad_request');
      // A retired stream (A-7) first: the client attaches, carries its tail, then submits on the new stream.
      if (stream.retiredAt !== undefined) {
        return streamClosed(request.streamId, stream);
      }
      if (request.streamId !== meta.activeStreamId) return refuse('superseded');
      const limited = this.#limit('submit', now);
      if (limited !== null) return limited;
      if (stream.hw < request.finalSeq) return refuse('out_of_order', { ackSeq: stream.hw });
      return { ok: true, receipt: this.#receipt(this.#finalise(meta, 'submitted', now)) };
    });
    if (result.ok) await this.#tryFinal();
    await this.#schedule();
    return result;
  }

  /**
   * The alarm: auto-submit at `deadline + 60 s` when not paused then (idempotent); in a timed v2 session, at a section
   * deadline, the draw of the section that opens then; M3a: suspension of a paused session past S (A-4, A-31), a
   * suspended session's tail window end and debounced tail mirror; then any due mirror or evidence delivery, then the
   * next alarm.
   */
  async alarm(): Promise<void> {
    this.#tx(() => {
      const now = this.#now();
      const stored = this.#load(now);
      if (stored === undefined) return;
      const meta = this.#settle(stored, now, true);
      if (
        meta.state === 'in_progress' &&
        meta.pkgV !== undefined &&
        !isPaused(meta, now, this.#policy(meta))
      ) {
        this.#sync(meta, now);
      }
      this.#noteSections(now);
    });
    await this.#assembleVoice();
    await this.#deliverFinal(false);
    await this.#deliverProgress();
    await this.#schedule();
  }

  /**
   * What a request does about mirrors after its transaction (W1-10, D1 §4.4): the one that finalised the session tries
   * the final mirror once; every retry, every progress mirror and a suspended session's evidence are the alarm's.
   */
  async #tryFinal(): Promise<void> {
    await this.#deliverFinal(true);
  }

  /**
   * Freezes the session (synchronous, inside the caller's transaction): replays every answer edit in `gseq` order and
   * compares it with the incremental state (`replay`), computes coverage and gaps from server times, keeps the final
   * answers, moves the nonce to the read-only slot and marks the mirror pending. From here on no event is accepted.
   */
  #finalise(meta: Meta, kind: 'submitted' | 'auto_submitted', now: number): Meta {
    // v2: every section entered by now is drawn first, so the mirror's draws are complete (R5-19).
    if (meta.pkgV !== undefined) this.#sync(meta, now);
    const delivery = this.#delivery(meta);
    const items = new Map<number, AnswerItem>();
    for (const position of delivery.positions) {
      const item = delivery.item(position);
      if (item !== undefined) items.set(position, item);
    }
    const incremental = this.#answers(delivery);
    const replayed = replayAnswers(this.#events(), items);
    const replayOk =
      replayed !== null && sameAnswers(replayed, incremental) && meta.lenMismatch === false;
    const finalAnswers = replayed ?? incremental;
    // Defence in depth (R5-59 b): an answer at a position the DO never served is dropped, so final.json only names
    // positions in the mirror's served[] (the jobs map every answer to an item through it).
    const served = this.#served();
    const endAt = Math.min(now, meta.deadlineAt);
    const coverage = computeCoverage(meta.startedAt, endAt, this.#events());
    const next: Meta = {
      ...meta,
      state: kind,
      submittedAt: now,
      finalNonceHash: meta.nonceHash,
      nonceHash: null,
      replay: replayOk ? 'ok' : 'mismatch',
      coverage: { activeMs: coverage.activeMs, coveredMs: coverage.coveredMs },
      gaps: coverage.gaps,
      // M3a A-14: the final supersedes every unsent progress mirror.
      progress: EMPTY_OUTBOX,
    };
    for (const [position, answer] of finalAnswers) {
      if (served[String(position)] !== undefined) this.#kv.put(K.final(position), answer);
    }
    // M3b B-20: the state and the receipt are final now. A recording that is not all here gets its 15 minutes first.
    const latest = meta.voice?.latest;
    for (const a of this.#book.all()) {
      const ran = latest != null && a.position === latest.position && a.attempt === latest.attempt;
      if (unsettled(a)) this.#putVoice(meta, atEnd(a, ran, now));
    }
    if (!this.#book.all().some(unsettled)) return this.#settled(this.#voiceDue(next, now), now);
    const until = uploadDeadline({ state: 'ended', endAt: now });
    return this.#save(this.#voiceDue({ ...next, settle: { until, closed: false } }, now));
  }

  /**
   * The end of a finished session's chain, and its final mirror due (M3b B-20): at once, or when the last recording is
   * settled, or after the settle window. The buffer key goes here: nothing is buffered any more (M3a A-12).
   */
  #settled(meta: Meta, now: number): Meta {
    const { settle, ...rest } = meta;
    let { chain } = meta;
    if (settle !== undefined) {
      const started = this.#book.all().filter((a) => a.startedAt !== null && a.state !== 'skipped');
      const complete = started.filter((a) => a.state === 'complete').length;
      chain = linkTransition(this.#kv, chain, 'settle', now, {
        complete,
        incomplete: started.length - complete,
      });
    }
    this.#kv.delete(K.bufkey);
    return this.#save({
      ...rest,
      mirror: { state: 'pending', attempts: 0, nextAt: now, leaseUntil: null },
      // M3a A-14: the final takes the next mirrorSeq.
      mirrorSeq: meta.mirrorSeq + 1,
      chain: linkTransition(this.#kv, chain, 'finalise', now, {
        state: shown(meta.state),
        deadlineAt: iso(meta.deadlineAt),
        lastEventSeq: meta.gseqHw,
        streamCount: meta.streamCount,
      }),
    });
  }

  /** The end of the settle window: nothing more is taken, and what came is put together by the alarm (M3b B-20). */
  #closeSettle(meta: Meta, now: number): Meta {
    this.#kv.delete(K.bufkey);
    this.#closeAttempts(meta);
    const next = this.#voiceDue({ ...meta, settle: { until: now, closed: true } }, now);
    return this.#book.all().some(unsettled) ? this.#save(next) : this.#settled(next, now);
  }

  // ---- voice answers (M3b B-17 to B-20) --------------------------------------------------------------------------------

  /** Stores an attempt; the parts of one that is settled are nobody's any more. */
  #putVoice(meta: Meta, a: VoiceAttempt): void {
    this.#book.put(a);
    if (!unsettled(a)) this.#book.discard(trashName(a), partKeys(meta, a));
  }

  #closeAttempts(meta: Meta): void {
    for (const a of this.#book.all()) if (unsettled(a)) this.#putVoice(meta, closed(a));
  }

  /** §3.6: after a withdrawal nothing is put together any more, not even a recording that is all here. */
  #dropAttempts(meta: Meta, now: number): Meta {
    for (const a of this.#book.all()) if (unsettled(a)) this.#putVoice(meta, givenUp(a));
    return this.#voiceDue(meta, now);
  }

  /** Wakes the alarm when there is something to put together or to delete, or a window that waits for nothing more. */
  #voiceDue(meta: Meta, now: number): Meta {
    const attempts = this.#book.all();
    const over = meta.settle !== undefined || meta.tailClosing === true;
    const due = attempts.some(assemblyDue) || (over && !attempts.some(unsettled));
    if (!due && this.#book.trash().length === 0) return meta;
    const work = { nextAt: now, failures: meta.voice?.work?.failures ?? 0 };
    return { ...meta, voice: { latest: meta.voice?.latest ?? null, work } };
  }

  /**
   * One chunk of a recording (B-19, §7.3). The object hashes the body itself and reserves the index for that hash before R2 is
   * asked, so of two bodies for one index one wins; the receipt is written once R2 has it. The bytes never touch this storage.
   */
  async voiceChunk(auth: SessionAuth, input: VoiceChunk): Promise<VoiceChunkResult> {
    const presented = await sha256Hex(auth.nonce);
    const sha256 = await sha256HexBytes(input.body);
    const { position, mime } = input;
    const chunk = { index: input.chunk, sha256, bytes: input.body.byteLength, mime };
    const done = { ok: true as const, chunk: input.chunk };
    const first = this.#tx((): VoiceChunkResult | { put: string } => {
      const now = this.#now();
      const stored = this.#load(now);
      const who = this.#authorise(stored, presented, auth.orgId);
      if (typeof who !== 'string' || stored === undefined) return who as Refusal;
      const { meta } = this.#enter(stored, now, who);
      const over = this.#uploadRefused(meta);
      if (over !== null) return this.#done(refuse(over), now);
      const limited = this.#limit('voice', now);
      if (limited !== null) return this.#done(limited, now);
      if (chunk.bytes === 0 || sha256 !== input.sha256)
        return this.#done(refuse('bad_request'), now);
      const a = this.#book.get(position, input.attempt);
      // Not a question served by voice, or not the attempt it is at (W0-17).
      if (a === undefined || this.#book.current(position)?.attempt !== a.attempt) {
        return this.#done(refuse('conflict'), now);
      }
      const answer = admit(a, chunk);
      if (answer === 'again') return this.#done(done, now);
      if (answer !== 'put') return this.#done(refuse(answer), now);
      if (chunk.index === 0 && !hasSignature(mime, input.body)) {
        // B-17 b: not a recording of the type it says. Nothing of it is kept.
        this.#putVoice(meta, givenUp(failed(a, 'corrupt', meta.state === 'in_progress')));
        this.#save(this.#voiceDue(this.#meta() ?? meta, now));
        return this.#done(refuse('bad_media'), now);
      }
      this.#book.put(reserve(a, chunk));
      return this.#done({ put: partKey(meta, a, chunk.index, sha256) }, now);
    });
    let result: VoiceChunkResult;
    if ('put' in first) {
      const key = first.put;
      try {
        await this.#voiceBucket.put(key, input.body, 'application/octet-stream');
        result = this.#tx((): VoiceChunkResult => {
          const meta = this.#meta();
          const now = this.#now();
          if (meta === undefined) return refuse('token_invalid');
          const kept = chunkStored(
            this.#book.get(position, input.attempt),
            chunk,
            now,
            finished(meta),
          );
          if (kept === null) {
            // The attempt was closed while R2 was asked: nobody reads this part.
            this.#book.discard(`${position}:late`, [key]);
            this.#save(this.#voiceDue(meta, now));
            return refuse(this.#uploadRefused(meta) ?? 'upload_closed');
          }
          this.#book.put(kept);
          if (assemblyDue(kept)) this.#save(this.#voiceDue(meta, now));
          return done;
        });
      } catch {
        // The reservation stays: the same bytes may come again, others may not.
        result = refuse('unavailable');
      }
    } else {
      result = first;
    }
    await this.#tryFinal();
    await this.#schedule();
    return result;
  }

  /** Why the session takes no recording at all now, or null. */
  #uploadRefused(meta: Meta): CandidateErrorCode | null {
    if (withdrawn(meta) || meta.withdrawnAfterEndAt !== undefined) return 'withdrawn';
    if (suspended(meta)) return meta.tailClosed ? 'suspended' : null;
    return finished(meta) && !settling(meta) ? 'upload_closed' : null;
  }

  /**
   * The alarm's part of a voice answer (B-19, B-20): puts together every recording that is all here, and what came of a closed
   * one; deletes parts nobody needs; then ends a window that waited for it. R2 may be down: it is asked again with the mirrors'
   * backoff, and given up 6 hours after the window (the parts themselves last 3 days there). An object that dies in here
   * comes back after the lease and does the same again.
   */
  async #assembleVoice(): Promise<void> {
    const taken = this.#tx(() => {
      const meta = this.#meta();
      const now = this.#now();
      const work = meta?.voice?.work;
      if (meta?.voice === undefined || work == null || work.nextAt > now) return null;
      const leased = { ...work, nextAt: now + MIRROR_LEASE_MS };
      this.#save({ ...meta, voice: { ...meta.voice, work: leased } });
      return { meta, due: this.#book.all().filter(assemblyDue), failures: work.failures };
    });
    if (taken === null) return;
    await this.#schedule();
    let clean = true;
    for (const a of taken.due) {
      try {
        const out = await assemble(this.#voiceBucket, taken.meta, a);
        this.#tx(() => this.#keepAssembly(a, out));
      } catch {
        clean = false;
      }
    }
    for (const { name, keys } of this.#book.trash()) {
      try {
        await this.#voiceBucket.delete(keys);
        this.#tx(() => this.#book.deleted(name, keys));
      } catch {
        clean = false;
      }
    }
    const gaveUp = this.#tx((): number => {
      const meta = this.#meta();
      if (meta?.voice === undefined) return 0;
      const now = this.#now();
      const windowEnd = meta.settle?.until ?? (meta.tailClosing ? meta.conn.tailWindowEnd : null);
      const lost =
        clean || windowEnd == null || now < windowEnd + VOICE_GIVE_UP_MS
          ? []
          : this.#book.all().filter((a) => unsettled(a) && a.closing);
      for (const a of lost) this.#putVoice(meta, givenUp(a));
      const failures = clean ? 0 : taken.failures + 1;
      const left = this.#book.all().some(assemblyDue) || this.#book.trash().length > 0;
      const nextAt = clean ? now : now + mirrorBackoffMs(failures);
      const next = this.#save({
        ...meta,
        voice: { ...meta.voice, work: left ? { nextAt, failures } : null },
      });
      if (!this.#book.all().some(unsettled)) {
        if (finished(next) && next.settle !== undefined) this.#settled(next, now);
        if (suspended(next) && next.tailClosing === true) this.#finishTail(next, now);
      }
      return lost.length;
    });
    if (gaveUp > 0) {
      this.#log.error('session.voice_lost', { sessionId: taken.meta.sessionId, failures: gaveUp });
    }
  }

  /** What became of one recording, unless it was settled another way while R2 worked (a withdrawal). */
  #keepAssembly(from: VoiceAttempt, out: Assembly): void {
    const meta = this.#meta();
    const a = this.#book.get(from.position, from.attempt);
    if (meta === undefined || a === undefined) return;
    const now = this.#now();
    if (!assemblyDue(a)) {
      const key = objectKey(meta, a);
      if (out.kind === 'stored' && a.recording === null && key !== null) {
        this.#book.discard(trashName(a), [key]);
      }
      return;
    }
    if (out.kind !== 'stored') {
      const running = meta.state === 'in_progress';
      this.#putVoice(meta, givenUp(out.kind === 'corrupt' ? failed(a, 'corrupt', running) : a));
      return;
    }
    this.#putVoice(meta, assembled(a, out.recording, out.whole));
    if (!out.whole) return;
    const chain = linkTransition(this.#kv, meta.chain, 'voice_complete', now, {
      sectionId: a.sectionId,
      position: a.position,
      attempt: a.attempt,
      chunks: a.manifest?.chunkSha256.length ?? 0,
      bytes: out.recording.bytes,
    });
    const next = { ...meta, chain };
    this.#save(suspended(next) && !next.tailClosed ? this.#tailMirror(next, now) : next);
  }

  /**
   * A session's last message (the final mirror, or `session_withdrawn` without an answer file) with its evidence bodies.
   * The message is built once and stored, and is the same JSON on every attempt. It is built in one step with the withdrawal
   * as it stands then: one that came while the hashes were made is either in it or told to follow another way.
   */
  async #lastMessage(meta: Meta) {
    const keys = evidenceKeys(meta.orgId, meta.sessionId);
    const file = async (key: string, body: string) => ({ key, sha256: await sha256Hex(body) });
    const bodies = {
      final: withdrawn(meta)
        ? null
        : await finalAnswersBody(meta.sessionId, this.#finalAnswers(this.#delivery(meta))),
      events: eventsNdjson(this.#events()),
      chain: chainNdjson(this.#kv),
    };
    const final = bodies.final === null ? null : await file(keys.final, bodies.final);
    const events = await file(keys.events, bodies.events);
    const chain = await file(keys.chain, bodies.chain);
    const kept = this.#kv.get<LastMessage>(K.mirror);
    if (kept !== undefined) return { message: kept, ...bodies };
    const source: Meta = this.#meta() ?? meta;
    const rows = this.#rows(meta);
    // A session finished before M3a has no chain and no measured authority: its message is D1's (W1-13).
    const attested = meta.chain.length > 0;
    const message: LastMessage =
      final === null
        ? withdrawnMessage(source, rows, { events, chain })
        : finalMessage(source, rows, { final, events, chain: attested ? chain : null });
    this.#kv.put(K.mirror, message);
    return { message, ...bodies };
  }

  /** The rows of what was served, as every message with rows names them. */
  #rows(meta: Meta): ServedRows {
    return servedRows({
      kv: this.#kv,
      pkg: meta.pkgV === undefined ? this.#pkg() : null,
      served: this.#served(),
      nonceOf: (position) => this.#kv.get<string>(K.nonce(position)),
      attempts: this.#book.all(),
      notes: notesMirror(this.#kv),
    });
  }

  /**
   * One delivery attempt when due: `final.json`, `events.ndjson`, then `mirror.json` to R2, and only then the queue
   * send (so any stage can rebuild its input, L-18). Success marks `acked`. A failure counts an attempt and schedules
   * the next (5 s, 15 s, 60 s, then every 5 min); 24 h after submit the state becomes `failed` and
   * `session.mirror_failed` is logged. A lease stops two paths (submit and alarm) from sending at once.
   *
   * The attempt is counted and the 24 h limit checked when the lease is taken (SEC-C1b-3): an object that dies inside
   * an attempt leaves its lease behind and never runs the bookkeeping after it, so the retry after the lease must
   * still count, and still give up.
   *
   * With `firstOnly` (a request) it does nothing once an attempt was made.
   */
  async #deliverFinal(firstOnly: boolean): Promise<void> {
    const taken = this.#tx((): Meta | { gaveUp: number; sessionId: string } | null => {
      const meta = this.#meta();
      const now = this.#now();
      if (meta === undefined || meta.mirror.state !== 'pending') return null;
      if (firstOnly && meta.mirror.attempts > 0) return null;
      if (meta.mirror.leaseUntil !== null && meta.mirror.leaseUntil > now) return null;
      if (meta.mirror.nextAt !== null && meta.mirror.nextAt > now) return null;
      if (now - (endedAt(meta) ?? now) >= MIRROR_GIVE_UP_MS) {
        const attempts = meta.mirror.attempts;
        this.#kv.put<Meta>(K.meta, {
          ...meta,
          mirror: { state: 'failed', attempts, nextAt: null, leaseUntil: null },
        });
        return { gaveUp: attempts, sessionId: meta.sessionId };
      }
      const leased: Meta = {
        ...meta,
        mirror: {
          ...meta.mirror,
          attempts: meta.mirror.attempts + 1,
          leaseUntil: now + MIRROR_LEASE_MS,
        },
      };
      this.#kv.put(K.meta, leased);
      return leased;
    });
    if (taken === null) return;
    const failedNow = 'gaveUp' in taken ? taken.gaveUp : await this.#attempt(taken);
    if (failedNow !== null) {
      this.#log.error('session.mirror_failed', { sessionId: taken.sessionId, failures: failedNow });
    }
  }

  /** One leased attempt and its bookkeeping; returns the attempt count when the mirror just became `failed`. */
  async #attempt(taken: Meta): Promise<number | null> {
    await this.#schedule();
    let delivered = false;
    try {
      const { message, final, events, chain } = await this.#lastMessage(taken);
      const keys = evidenceKeys(taken.orgId, taken.sessionId);
      if (final !== null) {
        await this.#evidence.put(keys.final, final, 'application/json');
        const text = scratchText(this.#kv);
        if (text !== null) {
          const pad = JSON.stringify({ v: 1, sessionId: taken.sessionId, text });
          await this.#evidence.put(keys.scratchpad, pad, 'application/json');
        }
      }
      await this.#evidence.put(keys.events, events, 'application/x-ndjson');
      if (message.evidence.chainKey !== undefined) {
        await this.#evidence.put(keys.chain, chain, 'application/x-ndjson');
      }
      await this.#evidence.put(keys.mirror, JSON.stringify(message), 'application/json');
      await this.#mirror.send(message);
      delivered = true;
    } catch {
      delivered = false;
    }
    return this.#tx((): number | null => {
      const meta = this.#meta();
      if (meta === undefined) return null;
      const now = this.#now();
      // Counted when the lease was taken.
      const attempts = meta.mirror.attempts;
      if (delivered) {
        this.#kv.put<Meta>(K.meta, {
          ...meta,
          mirror: { state: 'acked', attempts, nextAt: null, leaseUntil: null },
        });
        return null;
      }
      const failures = attempts;
      const giveUp = now - (endedAt(meta) ?? now) >= MIRROR_GIVE_UP_MS;
      this.#kv.put<Meta>(K.meta, {
        ...meta,
        mirror: giveUp
          ? { state: 'failed', attempts, nextAt: null, leaseUntil: null }
          : {
              state: 'pending',
              attempts,
              nextAt: now + mirrorBackoffMs(failures),
              leaseUntil: null,
            },
      });
      return giveUp ? attempts : null;
    });
  }

  /**
   * M3a A-14: one progress delivery attempt when due, run by the alarm only (W1-10: no route waits for one). A
   * suspended session's evidence (`chain.ndjson`, `events.ndjson` and `suspend.json`, the latest progress message) is
   * rewritten first when a newer progress message exists than the one last written, so the sweep can replay it; then
   * every pending message is sent in mirrorSeq order. A failure backs off as the final mirror does (5 s, 15 s, 60 s,
   * then every 5 min); 24 h after the oldest pending message was built they are dropped and `session.mirror_failed` is
   * logged. A running session's final mirror still carries the state; a suspended session's the sweep replays from
   * `suspend.json`, and if R2 was down for those 24 h too an operator has to (W1-19), as for a `failed` final
   * mirror. Nothing is sent once the final mirror is pending: it supersedes them.
   */
  async #deliverProgress(): Promise<void> {
    type Attempt = {
      sessionId: string;
      messages: { seq: number; message: SessionProgressMessage }[];
      /** Pending seqs with no stored message (never expected): dropped, so they cannot hold the outbox. */
      missing: number[];
      /** The latest message, when R2 does not hold it yet. */
      evidence: { seq: number; latest: SessionProgressMessage; orgId: string } | null;
    };
    const taken = this.#tx((): Attempt | { gaveUp: number; sessionId: string } | null => {
      const meta = this.#meta();
      const now = this.#now();
      if (meta === undefined || finished(meta) || withdrawn(meta)) return null;
      const outbox = meta.progress;
      if (outbox.pending.length === 0) return null;
      if (outbox.leaseUntil !== null && outbox.leaseUntil > now) return null;
      if (outbox.nextAt !== null && outbox.nextAt > now) return null;
      if (outbox.since !== null && now - outbox.since >= MIRROR_GIVE_UP_MS) {
        // `evidenceSeq` stays at what R2 really holds: a later message, if one still comes, rewrites the evidence.
        this.#save({ ...meta, progress: EMPTY_OUTBOX });
        return { gaveUp: outbox.attempts, sessionId: meta.sessionId };
      }
      this.#save({
        ...meta,
        progress: { ...outbox, attempts: outbox.attempts + 1, leaseUntil: now + MIRROR_LEASE_MS },
      });
      const messages: Attempt['messages'] = [];
      const missing: number[] = [];
      for (const seq of outbox.pending) {
        const message = this.#kv.get<SessionProgressMessage>(K.pmirror(seq));
        if (message === undefined) missing.push(seq);
        else messages.push({ seq, message });
      }
      const latest = this.#kv.get<SessionProgressMessage>(K.pmirror(meta.mirrorSeq));
      const evidence =
        suspended(meta) && meta.evidenceSeq < meta.mirrorSeq && latest !== undefined
          ? { seq: meta.mirrorSeq, latest, orgId: meta.orgId }
          : null;
      return { sessionId: meta.sessionId, messages, missing, evidence };
    });
    if (taken === null) return;
    if ('gaveUp' in taken) {
      this.#log.error('session.mirror_failed', {
        sessionId: taken.sessionId,
        failures: taken.gaveUp,
      });
      return;
    }
    // Armed for the lease end first: an object that dies inside the attempt still wakes up and retries.
    await this.#schedule();
    const sent: number[] = [];
    let written = false;
    try {
      if (taken.evidence !== null) {
        const { latest, orgId } = taken.evidence;
        const keys = evidenceKeys(orgId, taken.sessionId);
        // Only what this message says: a tail accepted since (its own mirror debounced) is not in it yet. Built here,
        // not in the transaction above: a line that cannot be written is a failed attempt, never a dead alarm.
        const chain = chainNdjson(this.#kv, latest.authority.chainLength);
        const events = eventsNdjson(this.#events(latest.authority.lastEventSeq));
        await this.#evidence.put(keys.chain, chain, 'application/x-ndjson');
        await this.#evidence.put(keys.events, events, 'application/x-ndjson');
        await this.#evidence.put(keys.suspend, JSON.stringify(latest), 'application/json');
        written = true;
      }
      for (const { seq, message } of taken.messages) {
        await this.#progressQueue.send(message);
        sent.push(seq);
      }
    } catch {
      // Counted when the lease was taken; retried below.
    }
    this.#tx(() => {
      const meta = this.#meta();
      if (meta === undefined) return;
      const now = this.#now();
      const outbox = meta.progress;
      const pending = outbox.pending.filter(
        (seq) => !sent.includes(seq) && !taken.missing.includes(seq),
      );
      const evidenceSeq =
        written && taken.evidence !== null ? taken.evidence.seq : meta.evidenceSeq;
      // Everything this attempt held went out: what is left was built meanwhile and goes at once, afresh.
      const clean = sent.length === taken.messages.length && written === (taken.evidence !== null);
      this.#save({
        ...meta,
        evidenceSeq: Math.max(meta.evidenceSeq, evidenceSeq),
        progress:
          pending.length === 0
            ? EMPTY_OUTBOX
            : {
                pending,
                attempts: clean ? 0 : outbox.attempts,
                nextAt: clean ? now : now + mirrorBackoffMs(outbox.attempts),
                leaseUntil: null,
                since: clean ? now : outbox.since,
              },
      });
    });
  }

  /**
   * The one alarm slot. While running: if the pause would begin before the deadline, the suspension instant S + 1 ms
   * (a contact moves it; the auto-submit cannot come first, the session would be paused then, A-31); else
   * `deadline + 60 s`; and a timed v2 section's deadline when the session is not paused then. A suspended session:
   * its tail window end and its debounced tail mirror. Then the next mirror or progress retry (or lease end).
   */
  async #schedule(): Promise<void> {
    const meta = this.#meta();
    let next: number | null = null;
    const earliest = (at: number) => {
      next = next === null ? at : Math.min(next, at);
    };
    if (meta?.state === 'in_progress') {
      const policy = this.#policy(meta);
      const pause = pauseAt(meta.conn, policy);
      const pausable = pause < meta.deadlineAt;
      earliest(pausable ? suspendAt(meta.conn, policy) + 1 : meta.deadlineAt + GRACE_MS);
      if (meta.pkgV !== undefined) {
        const now = this.#now();
        const clocks = sectionClocks(readHeader(this.#kv), this.#times(meta), now);
        for (const clock of clocks) {
          if (
            clock.state === 'open' &&
            clock.deadlineAt !== null &&
            clock.deadlineAt < meta.deadlineAt &&
            (!pausable || clock.deadlineAt <= pause)
          ) {
            earliest(clock.deadlineAt);
          }
        }
      }
    }
    if (meta?.voice?.work != null) earliest(meta.voice.work.nextAt);
    if (meta !== undefined && settling(meta)) earliest((meta.settle?.until ?? this.#now()) + 1);
    if (meta !== undefined && suspended(meta) && !meta.tailClosed) {
      earliest((meta.conn.tailWindowEnd ?? this.#now()) + 1);
      if (meta.tailDue !== null) earliest(meta.tailDue);
    }
    if (meta !== undefined && meta.mirror.state === 'pending') {
      earliest(Math.max(meta.mirror.nextAt ?? 0, meta.mirror.leaseUntil ?? 0));
    }
    if (meta !== undefined && !finished(meta) && !withdrawn(meta) && meta.progress.pending.length) {
      earliest(Math.max(meta.progress.nextAt ?? 0, meta.progress.leaseUntil ?? 0));
    }
    const at: number | null = next;
    if (at === null) await this.#alarm.clear();
    else await this.#alarm.set(at);
  }
}
