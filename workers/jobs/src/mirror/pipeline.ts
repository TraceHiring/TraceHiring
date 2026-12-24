// The one pipeline both mirror transports feed (spec d1 §5.1, AT-D27, OPEN-9). Neutral code: it wires the three
// stage entry points to their own transactions and hands every message, whatever its transport, to the same
// queue/consumer.ts processBatch, so ordering (mirror -> quality -> integrity), retries and logging are shared.
//   - `queue` transport: the Worker's queue() handler calls processBatch with the delivered batch (lead-wired).
//   - `service` transport (only if DC-D2 picks it): deliverViaService wraps one body as a one-message batch and
//     answers 'ack' or 'retry' to the caller (the SessionDO alarm retries on 'retry').
// Each stage runs in its own transaction as its own worker role; StageDb is that seam (the lead's implementation
// opens jobs_<stage>_login, BEGIN, SET LOCAL ROLE, set_config('trace.job_org_id', org, true), COMMIT).
//
// Database outages (M3a A-24, DC-M3a-5, lead ruling W1-3): an error of the connection or of the transaction itself is
// renamed DB_UNAVAILABLE here, before a stage turns it into its own constant code (a mid-transaction "Network
// connection lost." would otherwise leave as `mirror_failed`). Classified are errors thrown by `tx.query` (the driver)
// and by `db.run` outside the stage's own function (connect, BEGIN, SET LOCAL ROLE, COMMIT); a stage's own error (an
// R2 failure, a TypeError, a constant code) passes through untouched. Under wrangler a cut or refused connection
// mostly surfaces as an Error with no code ("Network connection lost.", "proxy request failed, ..."), so such an
// error is an outage, as are postgres.js's connection codes (CONNECTION_*, CONNECT_TIMEOUT), the server's own
// going-away codes (57P01 to 57P03, class 08) and the capped socket's db_connect_refused. Never an outage: any other
// server error with a SQLSTATE, a postgres.js client programming error (UNDEFINED_VALUE, MAX_PARAMETERS_EXCEEDED,
// NOT_TAGGED_CALL, UNSAFE_TRANSACTION), a TypeError or RangeError (our bug), and our known constant codes (bad_org,
// stage_db_unavailable, binding_unavailable and the stage codes mirror_*, progress_*, withdrawn_*, quality_*, integrity_*,
// sweep_*). Anything else with no code is a cut: an unknown error retries with the outage delay rather than failing
// a stage that would have passed (A-24).
import type { EvidenceReader, SqlParam, SqlTx } from '@trace/shared/jobs';
import { resolveVersion } from '@trace/shared';
import { createLogger, type Logger } from '@trace/shared/log';
import type { SideRegistration } from '@trace/shared/stage-registry';
import type { LlmGrader } from '@trace/vendors';
import { DB_CONNECT_REFUSED } from '@trace/workers-http/pg-socket';
import { runIntegrity } from '../integrity/handler.js';
import { runQuality } from '../quality/handler.js';
import {
  DB_UNAVAILABLE,
  STAGE_CODE,
  processBatch,
  type ConsumerDeps,
  type StageName,
  type Stages,
} from '../queue/consumer.js';
import { BINDING_UNAVAILABLE } from '../queue/handlers.js';
import { STAGE_DB_UNAVAILABLE } from '../queue/stage-db.js';
import { runMirror } from './handler.js';
import { runProgress } from './progress.js';
import { runWithdrawn } from './withdrawn.js';
import { storedPictures } from './writes.js';

/** Opens one transaction for `stage` as its worker role with trace.job_org_id = orgId, commits if fn resolves. */
export interface StageDb {
  run<T>(stage: StageName, orgId: string, fn: (tx: SqlTx) => Promise<T>): Promise<T>;
}

// A SQLSTATE: a class of the PostgreSQL error code table (digit first, or F0, HV, P0, XX) and three more characters,
// so a Node-style code such as EPIPE is not mistaken for one.
const SQLSTATE = /^(?:[0-9][0-9A-Z]|F0|HV|P0|XX)[0-9A-Z]{3}$/;
// The server is going away or refuses connections: admin, crash or startup shutdown, and connection exceptions.
const OUTAGE_SQLSTATE = /^(?:57P0[1-3]|08[0-9A-Z]{3})$/;
// postgres.js errors raised by the client for a programming error before anything reaches the server.
const CLIENT_ERROR_CODES: ReadonlySet<string> = new Set([
  'UNDEFINED_VALUE',
  'MAX_PARAMETERS_EXCEEDED',
  'NOT_TAGGED_CALL',
  'UNSAFE_TRANSACTION',
]);
// Our known constant codes that may leave the stage database (stage-db.ts, wiring.ts) or a stage.
const KNOWN_CODES: ReadonlySet<string> = new Set([
  'bad_org',
  STAGE_DB_UNAVAILABLE,
  BINDING_UNAVAILABLE,
]);

/** Whether an error of the connection or the transaction means the database is unavailable (A-24, DC-M3a-5). */
export const isDbUnavailable = (err: unknown): boolean => {
  if (!(err instanceof Error)) return true;
  if (err.message === DB_CONNECT_REFUSED) return true;
  if (err instanceof TypeError || err instanceof RangeError) return false;
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string') {
    if (CLIENT_ERROR_CODES.has(code)) return false;
    if (SQLSTATE.test(code)) return OUTAGE_SQLSTATE.test(code);
    return true; // CONNECTION_*, CONNECT_TIMEOUT, a socket code such as EPIPE
  }
  return !(KNOWN_CODES.has(err.message) || STAGE_CODE.test(err.message));
};

const classified = (err: unknown): unknown =>
  isDbUnavailable(err) ? new Error(DB_UNAVAILABLE) : err;

/** The stage's view of the transaction: a driver error that means an outage becomes DB_UNAVAILABLE. */
const classifiedTx = (tx: SqlTx): SqlTx => ({
  query: async <R extends object = Record<string, unknown>>(
    text: string,
    params?: readonly SqlParam[],
  ): Promise<R[]> => {
    try {
      return await tx.query<R>(text, params);
    } catch (err) {
      throw classified(err);
    }
  },
});

/**
 * Runs one stage on its own transaction. An error the stage's function threw leaves as it is; any other (opening,
 * BEGIN, SET LOCAL ROLE, COMMIT, a failed rollback) is classified.
 */
export const runStage = async <S extends string, O extends string | null, T>(
  db: { run<R>(stage: S, orgId: O, fn: (tx: SqlTx) => Promise<R>): Promise<R> },
  stage: S,
  orgId: O,
  fn: (tx: SqlTx) => Promise<T>,
): Promise<T> => {
  const own: { err?: unknown } = {};
  try {
    return await db.run(stage, orgId, async (tx) => {
      try {
        return await fn(classifiedTx(tx));
      } catch (err) {
        own.err = err;
        throw err;
      }
    });
  } catch (err) {
    if ('err' in own && own.err === err) throw err;
    throw classified(err);
  }
};

export interface StageDeps {
  db: StageDb;
  evidence: EvidenceReader;
  grader: LlmGrader;
  /** Where the mirror stages note a photo or recording they could not store as reported. Default: the Worker's console. */
  log?: Logger | undefined;
}

const consoleLog = (): Logger =>
  createLogger({ service: 'jobs', version: resolveVersion(undefined) });

/** What the mirror's own stages need, and what each result side does after them (queue/registry.ts hands in the hooks). */
export interface MirrorStagesDeps {
  db: StageDb;
  evidence: EvidenceReader;
  log: Logger;
  quality: SideRegistration<unknown>['afterMirror'];
  integrity: SideRegistration<unknown>['afterMirror'];
  afterProgress?: SideRegistration<unknown>['afterProgress'];
}

/** The stages for queue/consumer.ts: the mirror's own, with the two sides plugged in. */
export const stagesOf = ({ db, evidence, log, ...sides }: MirrorStagesDeps): Stages => ({
  mirror: (m) => runStage(db, 'mirror', m.orgId, (tx) => runMirror(m, { tx, evidence, log })),
  quality: (m) => sides.quality(m),
  integrity: async (m) => {
    await sides.integrity(m);
  },
  // M3a §3.7: the progress mirror on the mirror's login as trace_worker; it never reads R2 or grades. What follows it runs once
  // the row is committed, also after a no-op: a message that is retried because the hook failed is one.
  progress: async (m) => {
    const { afterProgress } = sides;
    const named = m.photo == null || afterProgress === undefined ? [] : [m.photo.key];
    const stored = await runStage(db, 'progress', m.orgId, async (tx) => ({
      outcome: await runProgress(m, { tx, log }),
      pictures: await storedPictures(tx, m, named),
    }));
    const { orgId, sessionId, rulesetVersionId } = m;
    await afterProgress?.({ orgId, sessionId, rulesetVersionId }, stored);
  },
  // M3b W0-10: on the mirror's login as trace_worker; no result can start from it.
  withdrawn: async (m) => {
    await runStage(db, 'withdrawn', m.orgId, (tx) => runWithdrawn(m, { tx, log }));
  },
});

/** The real stages with today's two results. Quality never receives the evidence bucket; integrity never the grader. */
export const createStages = ({ log = consoleLog(), db, evidence, grader }: StageDeps): Stages =>
  stagesOf({
    ...{ db, evidence, log },
    quality: (m) => runStage(db, 'quality', m.orgId, (tx) => runQuality(m, { tx, grader })),
    integrity: (m) => runStage(db, 'integrity', m.orgId, (tx) => runIntegrity(m, { tx, evidence })),
  });

export type Delivery = 'ack' | 'retry';

/** The `service` transport: one body through the same processBatch the queue uses. */
export const deliverViaService = async (body: unknown, deps: ConsumerDeps): Promise<Delivery> => {
  let outcome: Delivery = 'retry';
  const message: Message<unknown> = {
    id: 'service',
    timestamp: new Date(0),
    body,
    attempts: 1,
    ack() {
      outcome = 'ack';
    },
    retry() {
      outcome = 'retry';
    },
  };
  const batch: MessageBatch<unknown> = {
    messages: [message],
    queue: 'service',
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
    retryAll() {},
    ackAll() {},
  };
  await processBatch(batch, deps);
  return outcome;
};
