// The real stages and the sweep's database part, built from the invocation env (spec d1 §5.1, §11). Neutral,
// lead-wired code: index.ts hands these to createQueueHandlers. Each stage opens its own connection as its own
// worker role (withStageConnection) with the message's org as the job org; the sweeps run with no org, each on the login of
// its side (they read every org and return ids only). What the two result sides do comes from queue/registry.ts. Every missing binding or secret fails closed with
// a constant error, so the message is retried and then dead-lettered, never acked without its results.
// M1 R5-13: dispatchQueue routes each batch to the consumer of its queue (mirror, AI drafting, member provisioning);
// M2 R5-9 adds the messaging queue.
import { resolveVersion } from '@trace/shared';
import {
  createLogger,
  noopErrorReporter,
  reportError,
  type ErrorReporter,
} from '@trace/shared/log';
import type { SessionIds, Side, StoredProgress, SweepRow } from '@trace/shared/stage-registry';
import { stagesOf } from '../mirror/pipeline.js';
import { markSwept, sweepPending, takeInTurn } from '../sweep/pending.js';
import { failureOf, type Stages } from './consumer.js';
import { r2EvidenceReader, unavailableEvidence } from './evidence.js';
import { registryFor, type RegisteredSide } from './registry.js';
import { processSideBatch, type SideMessage } from './side-consumer.js';
import { withStageConnection, type OpenStage } from './stage-db.js';
import { DEFAULT_SWEEP_LIMIT, type PendingStage } from './sweep.js';

export { unavailableEvidence } from './evidence.js';
export type { OpenStage } from './stage-db.js';

export const stagesFor = (
  env: Env,
  open: OpenStage = withStageConnection,
  reporter: ErrorReporter = noopErrorReporter,
): Stages => {
  const { quality, integrity } = registryFor(env, open, reporter);
  const sides = [quality.registration, integrity.registration].filter(
    (side) => side.afterProgress !== undefined,
  );
  return stagesOf({
    db: { run: (stage, orgId, fn) => open(env, stage, orgId, fn) },
    evidence: env.EVIDENCE === undefined ? unavailableEvidence : r2EvidenceReader(env.EVIDENCE),
    log: createLogger({ service: 'jobs', version: resolveVersion(env.VERSION) }),
    quality: quality.registration.afterMirror,
    integrity: integrity.registration.afterMirror,
    // Without a listener the stage does not even look which pictures are stored.
    ...(sides.length === 0
      ? {}
      : {
          afterProgress: async (ids: SessionIds, stored: StoredProgress) => {
            for (const side of sides) await side.afterProgress?.(ids, stored);
          },
        }),
  });
};

/** Reported when one of the three lists could not be read; the class name is all that reaches Sentry. */
export class SweepListError extends Error {
  override readonly name = 'SweepListError';
}

/**
 * The sessions that miss a stage: the mirror's list and those of the two result sides, each read on its own login, one after the
 * other (the other cron tasks hold connections beside this one), and taken in turn. A list that cannot be read does not hold back
 * the others: it is logged and reported, and the next minute's sweep tries again. Only when none can be read does this reject.
 */
export const pendingStagesFor = async (
  limit: number,
  env: Env,
  open: OpenStage = withStageConnection,
  reporter: ErrorReporter = noopErrorReporter,
): Promise<PendingStage[]> => {
  const { quality, integrity } = registryFor(env, open, reporter);
  const replayed = [quality.registration, integrity.registration].flatMap(({ side, sweep }) =>
    sweep.flatMap((s) => (s.replay === 'mirror' ? [{ list: side as string, read: s.list }] : [])),
  );
  const sources = [
    { list: 'mirror', read: (n: number) => open(env, 'sweep', null, (tx) => sweepPending(tx, n)) },
    ...replayed,
  ];
  const lists: (readonly SweepRow[])[] = [];
  const failed: { list: string; err: unknown }[] = [];
  for (const { list, read } of sources) {
    try {
      lists.push(await read(limit));
    } catch (err) {
      failed.push({ list, err });
    }
  }
  if (lists.length === 0) throw failed[0]?.err;
  if (failed.length > 0) {
    const release = resolveVersion(env.VERSION);
    const log = createLogger({ service: 'jobs', version: release });
    for (const { list, err } of failed) {
      log.error('sweep.list_failed', { list, failure: failureOf(err) }, { err });
      reportError(reporter, new SweepListError('sweep_list_failed'), { release });
    }
  }
  // runSweep parses every row again: one with another stage is skipped there and logged.
  return takeInTurn(lists, limit) as PendingStage[];
};

/** What the sides sweep by themselves, into their own queues: every one runs, then the first failure is thrown. */
export const ownSweepsFor = async (
  env: Env,
  open: OpenStage = withStageConnection,
  reporter: ErrorReporter = noopErrorReporter,
): Promise<void> => {
  const { quality, integrity } = registryFor(env, open, reporter);
  const failed: unknown[] = [];
  for (const source of [...quality.registration.sweep, ...integrity.registration.sweep]) {
    if (source.replay !== 'own') continue;
    try {
      await source.run(DEFAULT_SWEEP_LIMIT);
    } catch (err) {
      failed.push(err);
    }
  }
  if (failed.length > 0) throw failed[0];
};

/** The sweep's marks (M3a W1-14), in a transaction of their own after the messages are sent. */
export const markSweptFor = (
  rows: readonly PendingStage[],
  env: Env,
  open: OpenStage = withStageConnection,
): Promise<void> => open(env, 'sweep', null, (tx) => markSwept(tx, rows));

// ---- queue dispatch (specs/m1-test-authoring.md R5-13) ----

/**
 * The consumers of the jobs Worker: the D1 session mirror, the M1 AI drafting job and member provisioning, and the
 * M2 messaging consumer (R5-9); since the M4 bridge the queues of the two result sides.
 */
export type QueueKind = 'mirror' | 'drafting' | 'members' | 'messages' | 'scoring' | 'integrity';

/** One queue's consumer: the same signature as the Worker's queue() handler. */
export type QueueConsumer = (
  batch: MessageBatch<unknown>,
  env: Env,
  ctx: ExecutionContext,
) => void | Promise<void>;

/**
 * Queue base names (`<name>-<env>`, scripts/ensure-staging-resources.mjs) and their consumers. A dead-letter queue
 * (`<name>-dlq-<env>`) has no consumer here.
 */
export const QUEUE_KINDS: Readonly<Record<string, QueueKind>> = Object.freeze({
  'trace-session-mirror': 'mirror',
  'trace-authoring': 'drafting',
  'trace-admin': 'members',
  'trace-messages': 'messages',
  'trace-scoring': 'scoring',
  'trace-integrity': 'integrity',
});

/** The constant error for a batch from a queue this Worker does not consume. */
export const UNKNOWN_QUEUE = 'unknown_queue';

const QUEUE_NAME = /^([a-z]+(?:-[a-z]+)*)-([a-z]+)$/;

/** The consumer kind of a queue name `<name>-<env>` (env one lower-case word), or null for any other name. */
export const queueKindOf = (queue: string): QueueKind | null => {
  const m = QUEUE_NAME.exec(queue);
  if (m?.[1] === undefined || !Object.hasOwn(QUEUE_KINDS, m[1])) return null;
  return QUEUE_KINDS[m[1]] ?? null;
};

/**
 * The Worker's queue() handler: each batch goes to the one consumer of its queue (`batch.queue`). An unknown queue
 * throws a constant error and touches no message, so its messages are retried and then dead-lettered, never acked.
 */
export const dispatchQueue =
  (consumers: Readonly<Record<QueueKind, QueueConsumer>>): QueueConsumer =>
  async (batch, env, ctx) => {
    const kind = queueKindOf(batch.queue);
    if (kind === null) throw new Error(UNKNOWN_QUEUE);
    await consumers[kind](batch, env, ctx);
  };

/** The consumer of one result side's queue: its registration, built from the env of each batch. */
export const sideConsumerFor =
  (side: Side, reporter: ErrorReporter, open: OpenStage = withStageConnection): QueueConsumer =>
  async (batch, env) => {
    const release = resolveVersion(env.VERSION);
    const log = createLogger({ service: 'jobs', version: release });
    const registry = registryFor(env, open, reporter);
    const consume = <M extends SideMessage>({ registration, send }: RegisteredSide<M>) =>
      processSideBatch(batch, { registration, resend: send, log, reporter, release });
    await (side === 'quality' ? consume(registry.quality) : consume(registry.integrity));
  };
