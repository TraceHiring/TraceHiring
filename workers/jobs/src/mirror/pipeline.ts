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
// mostly surfaces as an Error with no code, so anything that is not a server error with a SQLSTATE is an outage,
// as are the server's own going-away codes (57P01 to 57P03, class 08) and the capped socket's db_connect_refused.
import type { EvidenceReader, SqlParam, SqlTx } from '@trace/shared/jobs';
import type { LlmGrader } from '@trace/vendors';
import { DB_CONNECT_REFUSED } from '@trace/workers-http/pg-socket';
import { runIntegrity } from '../integrity/handler.js';
import { runQuality } from '../quality/handler.js';
import {
  DB_UNAVAILABLE,
  processBatch,
  type ConsumerDeps,
  type StageName,
  type Stages,
} from '../queue/consumer.js';
import { runMirror } from './handler.js';
import { runProgress } from './progress.js';

/** Opens one transaction for `stage` as its worker role with trace.job_org_id = orgId, commits if fn resolves. */
export interface StageDb {
  run<T>(stage: StageName, orgId: string, fn: (tx: SqlTx) => Promise<T>): Promise<T>;
}

// A SQLSTATE: a class of the PostgreSQL error code table (digit first, or F0, HV, P0, XX) and three more characters,
// so a Node-style code such as EPIPE is not mistaken for one.
const SQLSTATE = /^(?:[0-9][0-9A-Z]|F0|HV|P0|XX)[0-9A-Z]{3}$/;
// The server is going away or refuses connections: admin, crash or startup shutdown, and connection exceptions.
const OUTAGE_SQLSTATE = /^(?:57P0[1-3]|08[0-9A-Z]{3})$/;
// Our own constant codes (bad_org, stage_db_unavailable, ...): never an outage, except the capped socket's refusal.
const OWN_CODE = /^[a-z][a-z0-9_]{2,63}$/;

/** Whether an error of the connection or the transaction means the database is unavailable (A-24, DC-M3a-5). */
export const isDbUnavailable = (err: unknown): boolean => {
  if (!(err instanceof Error)) return true;
  if (err.message === DB_CONNECT_REFUSED) return true;
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string' && SQLSTATE.test(code)) return OUTAGE_SQLSTATE.test(code);
  return !OWN_CODE.test(err.message);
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
export const runStage = async <T>(
  db: StageDb,
  stage: StageName,
  orgId: string,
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
}

/** The real stages for queue/consumer.ts. Quality never receives the evidence bucket; integrity never the grader. */
export const createStages = (deps: StageDeps): Stages => ({
  mirror: (m) =>
    runStage(deps.db, 'mirror', m.orgId, (tx) => runMirror(m, { tx, evidence: deps.evidence })),
  quality: (m) =>
    runStage(deps.db, 'quality', m.orgId, (tx) => runQuality(m, { tx, grader: deps.grader })),
  integrity: (m) =>
    runStage(deps.db, 'integrity', m.orgId, (tx) =>
      runIntegrity(m, { tx, evidence: deps.evidence }),
    ),
  // M3a §3.7: the progress mirror on the mirror's login as trace_worker; it never reads R2 or grades.
  progress: async (m) => {
    await runStage(deps.db, 'progress', m.orgId, (tx) => runProgress(m, { tx }));
  },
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
