// How the two result sides plug into workers/jobs without either knowing the other or the queue code. The types live in
// @trace/shared and not in workers/jobs/src/queue, because the rule 1 boundary lets quality/** and integrity/** import only
// files of their own side and shared packages (packages/config/eslint/boundaries.js rule1()).
// Bridge file: after the bridge it changes only by a small commit of the M4 lead, announced to M5.
import type { z } from 'zod';
import type { SessionMirrorMessage } from './contracts-candidate.js';
import type { EvidenceHead, EvidenceObject, EvidenceReader, SqlTx } from './jobs.js';
import type { Logger } from './log/index.js';

export type Side = 'quality' | 'integrity';

/** The database stages a side may open. Each has its own login and worker role (workers/jobs/src/queue/stage-db.ts). */
export type QualityStage = 'quality' | 'scoring_sweep';
export type IntegrityStage = 'integrity' | 'integrity_sweep';

/**
 * One transaction as the side's worker role with `trace.job_org_id` = `orgId`; it commits when `fn` resolves. Only the sweep
 * stage takes `null`. A lost connection is thrown as the constant `db_unavailable`. Never hold one open over a slow call (M5-3).
 */
export interface SideDb<S extends string> {
  run<T>(stage: S, orgId: string | null, fn: (tx: SqlTx) => Promise<T>): Promise<T>;
}

/** The ids every side message carries. */
export interface SessionIds {
  orgId: string;
  sessionId: string;
  rulesetVersionId: string;
}

export interface SendOptions {
  /** Whole seconds, 0 to 43,200 (the queue's own limit). */
  delaySeconds?: number;
}

/** Whose files a key may name: every store compares the key with these ids before it touches the bucket. */
export type SessionFiles = Pick<SessionIds, 'orgId' | 'sessionId'>;

/** Transcripts are the one thing the quality side writes to R2 (M5-16): only under `sessions/<org>/<session>/transcripts/`. */
export interface TranscriptStore {
  put(ids: SessionFiles, key: string, body: string, sha256: string): Promise<void>;
  get(ids: SessionFiles, key: string): Promise<string | null>;
}
/** A refused picture is the one thing the integrity side deletes from R2 (M4-18): only keys under `media/<org>/<session>/`. */
export interface PictureEraser {
  delete(ids: SessionFiles, key: string): Promise<void>;
}

/**
 * What the quality side reads from R2 (rule 1): the recordings of spoken answers and `probe.json`, of one session. Any other key,
 * the events above all, is refused before the bucket is touched. Another file is a decision of the supervisor, not a change here.
 */
export interface AnswerFiles {
  get(ids: SessionFiles, key: string): Promise<EvidenceObject | null>;
  head(ids: SessionFiles, key: string): Promise<EvidenceHead | null>;
}

/** What both sides get for one invocation. */
interface SideContext<M, S extends string> {
  readonly db: SideDb<S>;
  readonly log: Logger;
  /**
   * Tells the operator of an error that ends nothing: a limit reached, a message left alone. The error's name and a constant code,
   * never an answer, a transcript or a person, as in the log. A throw is reported by the consumer already.
   */
  report(error: Error): void;
  /** Sends to the side's own queue. Never inside an open transaction. */
  send(message: M, options?: SendOptions): Promise<void>;
  /** Epoch ms. Tests inject their own. */
  now(): number;
}
export interface QualityContext<M> extends SideContext<M, QualityStage> {
  readonly evidence: AnswerFiles;
  readonly transcripts: TranscriptStore;
  /**
   * After a quality card or a session fact has been committed. The quality side names no integrity message: this sends
   * `integrity_band` with cause `quality` or `fact`. Sent again on redelivery; the job is idempotent.
   */
  notifyIntegrity(ids: SessionIds, cause: 'quality' | 'fact'): Promise<void>;
}
export interface IntegrityContext<M> extends SideContext<M, IntegrityStage> {
  readonly evidence: EvidenceReader;
  readonly pictures: PictureEraser;
  /** Key of the similarity fingerprints (FINGERPRINT_KEY), or null when it is not set: similarity then fails closed, the band goes on. */
  readonly fingerprintKey: string | null;
  /** `mirror.json` of a session, parsed and checked against the ids: for bundle `b1` only (M4-35). Null: not there. */
  storedMirror(ids: SessionIds): Promise<SessionMirrorMessage | null>;
}

/** How a handler ended. A throw is a retry with the shared back-off (30 s doubling to 600 s, then the dead-letter queue). */
export type Handled =
  | { readonly done: true }
  /** The same message again after a delay: a new message, so it uses up no retry (M5 spec 4.3 "does not count as a try"). */
  | { readonly again: SendOptions & { delaySeconds: number } };

/** One listed row of a side's sweep (private.sweep_pending_scoring, private.sweep_pending_integrity). */
export interface SweepRow extends SessionIds {
  stage: string;
}
/**
 * What the cron does with a side's rows. `mirror`: replays the session's last message from R2 through the mirror queue, as
 * today. `own`: the side turns a row into messages of its own queue, and marks the row itself.
 */
export type SweepSource =
  | { readonly replay: 'mirror'; list(limit: number): Promise<SweepRow[]> }
  | { readonly replay: 'own'; run(limit: number): Promise<void> };

/** What a progress message left behind. */
export interface StoredProgress {
  /** `noop`: nothing new. It is also what a message is that comes again because a hook failed, so a hook bears being called twice. */
  readonly outcome: 'inserted' | 'updated' | 'noop';
  /** Keys of the pictures the message names and that have a row, from now or before; none for a candidate who withdrew. */
  readonly pictures: readonly string[];
}

export interface SideRegistration<M> {
  readonly side: Side;
  /** The strict schema of the side's queue messages. One that does not parse is retried, never acknowledged. */
  readonly message: z.ZodType<M>;
  /**
   * Runs after the mirror stage of a final session has committed, in the mirror consumer: quality first, then integrity, also
   * when quality failed. It may do the work itself (today, and for old sessions for ever) or send messages. A throw retries the
   * mirror message; the mirror stage is then a no-op. The answer is a constant code for the log, never a result.
   */
  afterMirror(message: SessionMirrorMessage): Promise<string | void>;
  /**
   * Runs after a progress or suspension message has been stored, which starts no result (I-M3a-4). Only for work on files that are
   * already there: M4 checks the pictures of a suspended session with it (A4-29). Absent: nothing runs, as today.
   */
  afterProgress?(ids: SessionIds, stored: StoredProgress): Promise<void>;
  handle(message: M): Promise<Handled>;
  /** Joined by the cron: all rows of `mirror` sources in turn, then each `own` source. A side may need both (old and new tests). */
  readonly sweep: readonly SweepSource[];
  /** Messages of one batch handled side by side (each may hold one database socket and one other connection; at most 3). */
  readonly concurrency: 1 | 2 | 3;
}
