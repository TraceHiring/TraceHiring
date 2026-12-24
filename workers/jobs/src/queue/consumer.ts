// Queue consumer for trace-session-mirror-<env> (spec d1 §5.1). Neutral code (rule 1): it knows
// nothing of scores, bands or SQL. Per message it runs three injected stages in order,
// mirror -> quality -> integrity, and settles the message:
//   - invalid message: ack and log (constant event, no payload); retrying could never fix it;
//   - v1 or v2 (spec m1 R5-8): both parse; a v2 message that breaks a cross-field invariant (checkMirrorV2) runs no
//     stage and is retried, so it reaches the DLQ, logged and reported by its code only;
//   - `session_progress` (M3a §3.7): the progress stage alone, never mirror, quality or integrity; a failure is
//     retried. One whose shape is wrong is retried too, never acked as invalid: it may be all that says a session was
//     suspended, so it must reach the DLQ;
//   - `session_withdrawn` (M3b W0-10): the withdrawn stage alone, by the same rules;
//   - mirror fails: nothing else runs, retry();
//   - quality fails: integrity still runs (it finds no quality card), then retry();
//   - integrity fails: retry();
//   - all succeed: ack().
// Each stage is idempotent under its own key, so a retry re-runs only what is missing. Every retry waits
// min(30 * 2^a, 600) s, a = attempts - 1 (M3a A-24, lead ruling W1-3: an outage nobody recognised must not spend the
// retries in seconds); after the queue's max_retries (15, 6,930 s in all) the message goes to the DLQ. A stage
// failure is classed `db_unavailable` (the pipeline's wrapper names a lost connection that way) or `stage_failed`,
// and the class is logged. Stage errors are logged by stage name and ids
// only and reported through reportError (serialised and redacted); a message body never reaches a log.
import {
  MirrorInvariantError,
  MirrorQueueMessage,
  checkMirrorV2,
  type SessionMirrorMessage,
  type SessionMirrorMessageV2,
  type SessionProgressMessage,
  type SessionWithdrawnMessage,
} from '@trace/shared/contracts/candidate';
import { reportError, type ErrorReporter, type Logger } from '@trace/shared/log';

export type StageName = 'mirror' | 'quality' | 'integrity' | 'progress' | 'withdrawn';

/**
 * The stages, injected; each opens its own transaction. A message reaches either the first three, or `progress`, or
 * `withdrawn`.
 */
export interface Stages {
  mirror(message: SessionMirrorMessage): Promise<void>;
  /** Resolves with a constant code of how it ended (scored, or why there is no result), which is logged; never a score. */
  quality(message: SessionMirrorMessage): Promise<string | void>;
  integrity(message: SessionMirrorMessage): Promise<void>;
  progress(message: SessionProgressMessage): Promise<void>;
  withdrawn(message: SessionWithdrawnMessage): Promise<void>;
}

/**
 * The constant error of a stage whose database connection or transaction failed (M3a A-24, DC-M3a-5); the pipeline
 * (mirror/pipeline.ts) classifies driver errors into it before a stage turns them into its own constant code.
 */
export const DB_UNAVAILABLE = 'db_unavailable';

/** What `attempt` learned of a failed stage: an outage of the database, or any other failure. */
export type StageErrorClass = 'db_unavailable' | 'stage_failed';

export const errorClassOf = (err: unknown): StageErrorClass =>
  err instanceof Error && err.message === DB_UNAVAILABLE ? 'db_unavailable' : 'stage_failed';

/** The shape of a constant code a stage throws: its name, then lower-case words. No other text has it. */
export const STAGE_CODE = /^(?:mirror|progress|withdrawn|quality|integrity|sweep)_[a-z0-9_]{2,60}$/;
/** The constant codes the stage database throws (queue/stage-db.ts, queue/handlers.ts). */
const DB_CODES: ReadonlySet<string> = new Set([
  DB_UNAVAILABLE,
  'stage_db_unavailable',
  'binding_unavailable',
  'bad_org',
]);

/** What the log may say of a stage error: its constant code, or `unknown`, never any other text (M3a W1-14). */
export const failureOf = (err: unknown): string =>
  err instanceof Error && (DB_CODES.has(err.message) || STAGE_CODE.test(err.message))
    ? err.message
    : 'unknown';

/** Retry delay cap and first delay (A-24). */
const FIRST_DELAY_SECONDS = 30;
const MAX_DELAY_SECONDS = 600;

/**
 * The delay of a retry: min(30 * 2^(attempts - 1), 600) s. `Message.attempts` counts from 1; anything else (never
 * expected) is treated as the first attempt.
 */
export const retryDelaySeconds = (attempts: number): number => {
  const a = Number.isInteger(attempts) && attempts >= 1 ? attempts - 1 : 0;
  // 2^5 * 30 = 960 > 600: no exponent past 5 is needed, so the arithmetic never overflows.
  return Math.min(FIRST_DELAY_SECONDS * 2 ** Math.min(a, 5), MAX_DELAY_SECONDS);
};

const retryWithDelay = (raw: Message<unknown>): void => {
  raw.retry({ delaySeconds: retryDelaySeconds(raw.attempts) });
};

/** The constant message of the placeholder stages. */
export const NOT_IMPLEMENTED = 'stage_not_implemented';

const notImplemented = (): Promise<void> => Promise.reject(new Error(NOT_IMPLEMENTED));

/**
 * Placeholder until stream R2 lands. Every stage throws, so a deploy before R2 sends each message to
 * retry and then the DLQ instead of silently acking it.
 */
export const notImplementedStages: Stages = {
  mirror: notImplemented,
  quality: notImplemented,
  integrity: notImplemented,
  progress: notImplemented,
  withdrawn: notImplemented,
};

export interface ConsumerDeps {
  stages: Stages;
  log: Logger;
  /** Where stage errors are reported. Absent: they are only logged. */
  reporter?: ErrorReporter | undefined;
  /** The release label for reports (the build version). */
  release?: string | undefined;
}

/** Runs one stage: null when it succeeded, else the class of its failure. Never throws. */
const attempt = async (
  stage: StageName,
  message: MirrorQueueMessage,
  deps: ConsumerDeps,
  run: () => Promise<void>,
): Promise<StageErrorClass | null> => {
  try {
    await run();
    return null;
  } catch (err) {
    const errorClass = errorClassOf(err);
    // Ids, the class and a known constant code only: never another message text, the message body or anything else of
    // the payload. The key is `failure`: the logger redacts keys that contain `reason` or `code`.
    deps.log.error(
      'queue.stage_failed',
      { stage, sessionId: message.sessionId, errorClass, failure: failureOf(err) },
      { err, orgId: message.orgId },
    );
    if (deps.reporter !== undefined) {
      reportError(
        deps.reporter,
        err,
        deps.release === undefined ? undefined : { release: deps.release },
      );
    }
    return errorClass;
  }
};

/**
 * The v2 cross-field invariants (checkMirrorV2). A violation is logged and reported by its constant code only: no
 * id, no payload (the DLQ keeps the message itself for the operator). Never throws.
 */
const invariantsHold = (message: SessionMirrorMessageV2, deps: ConsumerDeps): boolean => {
  try {
    checkMirrorV2(message);
    return true;
  } catch (err) {
    const code = err instanceof MirrorInvariantError ? err.code : 'unknown';
    deps.log.error('queue.mirror_invariant', { invariant: code });
    if (deps.reporter !== undefined) {
      reportError(
        deps.reporter,
        err instanceof MirrorInvariantError ? err : new Error('mirror v2 invariant: unknown'),
        deps.release === undefined ? undefined : { release: deps.release },
      );
    }
    return false;
  }
};

/** The kinds that run one stage of their own. */
const LONE_STAGE = { session_progress: 'progress', session_withdrawn: 'withdrawn' } as const;
type LoneStage = (typeof LONE_STAGE)[keyof typeof LONE_STAGE];

/** The lone stage this body names, whatever the rest of its shape. */
const claimedLoneStage = (body: unknown): LoneStage | null => {
  const kind = typeof body === 'object' && body !== null && 'jobKind' in body ? body.jobKind : null;
  return kind === 'session_progress' || kind === 'session_withdrawn' ? LONE_STAGE[kind] : null;
};

/** Logs and reports such a message that does not parse, by a constant only. Never throws. */
const loneMessageInvalid = (stage: LoneStage, deps: ConsumerDeps): void => {
  if (stage === 'progress') deps.log.error('queue.progress_invalid');
  else deps.log.error('queue.withdrawn_invalid');
  if (deps.reporter !== undefined) {
    reportError(
      deps.reporter,
      new Error(`${stage} message invalid`),
      deps.release === undefined ? undefined : { release: deps.release },
    );
  }
};

/** Sessions handled side by side in one batch. Each runs one stage at a time, which holds one DB socket and reads
 * R2 one object at a time, so three sessions hold at most six DB and R2 connections (an error report's fetch may
 * queue behind them; review of 48f6e8d, M1; D1R-SEC-1). */
export const SESSION_CONCURRENCY = 3;

/** Runs `fn` after every earlier call has settled: one integrity stage at a time per batch. That stage buffers the
 * whole events file (worst accepted input peaks at 32-54 MB, docs/reviews/D1-r2-writer-report.md), while mirror holds
 * at most 8 MB of final answers, so the batch plausibly stays within the 128 MB isolate (review D1R-DB-1; the
 * combined worst case is estimated, not measured). `attempt` never rejects; the catch keeps the chain alive anyway. */
const oneAtATime = (): (<T>(fn: () => Promise<T>) => Promise<T>) => {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn);
    tail = run.catch(() => undefined);
    return run;
  };
};

const retryQuietly = (raw: Message<unknown>): void => {
  try {
    retryWithDelay(raw);
  } catch {
    // Nothing more to do: the platform redelivers an unsettled message.
  }
};

/** The shape of a stage's outcome code: lower-case words, no digit, so it can hold no score, cutoff or id. */
const OUTCOME = /^[a-z]+(?:_[a-z]+){0,5}$/;

const settle = async (
  raw: Message<unknown>,
  message: MirrorQueueMessage,
  deps: ConsumerDeps,
  integritySlot: <T>(fn: () => Promise<T>) => Promise<T>,
): Promise<void> => {
  const { stages } = deps;
  if (message.jobKind !== 'session_mirror') {
    const failed = await attempt(LONE_STAGE[message.jobKind], message, deps, async () =>
      message.jobKind === 'session_progress' ? stages.progress(message) : stages.withdrawn(message),
    );
    if (failed === null) raw.ack();
    else retryWithDelay(raw);
    return;
  }
  if ((await attempt('mirror', message, deps, async () => stages.mirror(message))) !== null) {
    retryWithDelay(raw);
    return;
  }
  const ended: { outcome?: string | void } = {};
  const quality = await attempt('quality', message, deps, async () => {
    ended.outcome = await stages.quality(message);
  });
  // So that an operator can tell "not scored on purpose" from "scored" (M3b W1-1, W0-24). A constant code or nothing.
  if (typeof ended.outcome === 'string' && OUTCOME.test(ended.outcome)) {
    deps.log.info(
      'queue.quality_ended',
      { sessionId: message.sessionId, outcome: ended.outcome },
      { orgId: message.orgId },
    );
  }
  const integrity = await integritySlot(() =>
    attempt('integrity', message, deps, async () => stages.integrity(message)),
  );
  if (quality === null && integrity === null) raw.ack();
  else retryWithDelay(raw);
};

/**
 * Handles a batch: different sessions side by side (at most SESSION_CONCURRENCY at once, one of them in the
 * integrity stage), one session's messages in arrival order, so within a batch a redelivered message never races its
 * own session's stages. Across concurrent invocations it can (no max_concurrency); every stage is idempotent under
 * its own key (AT-D16), so that is safe (review D1R-SPEC-5). One message's failure never affects another's.
 * (On staging one message takes ~25 s; one at a time put the last of four sessions past the 90 s AT-D17 limit,
 * e2e-staging run 39791480658.)
 */
export const processBatch = async (
  batch: MessageBatch<unknown>,
  deps: ConsumerDeps,
): Promise<void> => {
  const lanes = new Map<string, { raw: Message<unknown>; message: MirrorQueueMessage }[]>();
  for (const raw of batch.messages) {
    const parsed = MirrorQueueMessage.safeParse(raw.body);
    const lone = claimedLoneStage(raw.body);
    if (!parsed.success && lone !== null) {
      loneMessageInvalid(lone, deps);
      retryQuietly(raw);
      continue;
    }
    if (!parsed.success) {
      // A malformed message can never become valid: ack so it is not retried forever, and log nothing of it.
      deps.log.warn('queue.message_invalid');
      raw.ack();
      continue;
    }
    if (
      parsed.data.jobKind === 'session_mirror' &&
      parsed.data.v === 2 &&
      !invariantsHold(parsed.data, deps)
    ) {
      // Spec m1 R5-8, R5-42: a v2 message that parses but breaks a cross-field invariant is retried, then reaches
      // the DLQ after max_retries, with an error report; the session stays in the DO and R2 for repair.
      retryQuietly(raw);
      continue;
    }
    const lane = lanes.get(parsed.data.sessionId) ?? [];
    lane.push({ raw, message: parsed.data });
    lanes.set(parsed.data.sessionId, lane);
  }
  const waiting = [...lanes.values()];
  const integritySlot = oneAtATime();
  const runLanes = async (): Promise<void> => {
    for (let lane = waiting.shift(); lane !== undefined; lane = waiting.shift()) {
      for (const { raw, message } of lane) {
        try {
          await settle(raw, message, deps, integritySlot);
        } catch (err) {
          // A throw from ack/retry or the reporter must not reject the batch while other sessions are mid-stage
          // (review of 48f6e8d, M3): retry this message; every stage is idempotent under its own key.
          deps.log.error('queue.settle_failed', { sessionId: message.sessionId }, { err });
          retryQuietly(raw);
        }
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(SESSION_CONCURRENCY, waiting.length) }, runLanes),
  );
};
