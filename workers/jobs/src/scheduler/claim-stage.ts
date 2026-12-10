// The messaging claim stage of the every-minute cron (specs/m2-scheduling-invites.md §6.3, M2-13, R2-16, R4-7, R5-6,
// R5-9, R5-45, R5-51; AT-M2-05, AT-M2-35; Wave 2 lead decision c). The lead wires it as createQueueHandlers'
// `messagesClaim: (env) => messagesClaimFor(env)`. Each tick, on the `messaging_claim` stage (the messaging login as
// trace_messaging_worker, no job org: the cross-org DEFINER functions of R5-45 and M2-REV-20):
//   0. private.replan_stale_reminders(500), one transaction per batch until one is not full, at most 10 a tick
//      (M2-REV-20): the reminders of invitations whose open-window drive was extended are planned again from the new
//      deadline. Before the claim, which leaves those invitations' planned reminders alone until then.
//   1. private.claim_due_messages(now, 500): planned rows that are due plus queued rows older than 15 minutes, each with
//      a new claim id. After that transaction commits, the ids go to env.MESSAGES_QUEUE in batches of at most 50
//      (`{ orgId, id, claimId }`, ids only). A row whose enqueue failed stays queued and is reclaimed 15 minutes later.
//   2. private.close_due_drives(now): scheduled drives past their end become closed (no invitation, no message changes).
//      private.purge_unmatched_events(): unmatched provider events older than 24 hours are deleted.
// The parts run independently (the claim after the re-plan, whether or not that failed); the tick fails (and is
// reported) when any did, after all ended. `p_now` is null:
// the functions use now() for the worker (only the operator path time-travels). Logs carry counts only (R4-7's reclaim
// counter among them: DC-M2-3 inputs). A missing queue binding fails the claim closed before anything is claimed. A
// claimed row of an unexpected shape is skipped and counted; the valid rows are enqueued and the tick then fails.
import { resolveVersion } from '@trace/shared';
import { MessagesQueueMessage } from '@trace/shared/contracts/m2';
import type { SqlTx } from '@trace/shared/jobs';
import { createLogger, type Logger } from '@trace/shared/log';
import { BINDING_UNAVAILABLE } from '../queue/handlers.js';
import { withStageConnection, type StageDbName } from '../queue/stage-db.js';

/** Rows claimed per tick (spec §6.3: claim_due_messages(now, 500)). */
export const CLAIM_LIMIT = 500;
/** Invitations re-planned per transaction (M2-REV-20). */
export const REPLAN_BATCH = 500;
/**
 * Re-plan batches per tick: 5,000 invitations. Measured at 1 to 4 ms each, so 5 to 20 s of the one-minute tick before
 * the claim starts; a bigger drive's extension is finished by the next ticks.
 */
export const REPLAN_MAX_BATCHES = 10;
/** Queue messages per sendBatch (spec §6.3: batches of 50). */
export const ENQUEUE_BATCH = 50;

export const REPLAN_SQL = 'select private.replan_stale_reminders($1::int)::int as replanned';
export const CLAIM_SQL =
  'select c.org_id::text as org_id, c.id::text as id, c.claim_id::text as claim_id, c.reclaimed ' +
  'from private.claim_due_messages(null::timestamptz, $1::int) as c';
export const CLOSE_DRIVES_SQL = 'select private.close_due_drives(null::timestamptz)::int as closed';
export const PURGE_SQL = 'select private.purge_unmatched_events()::int as purged';

/** The constant error for a result of an unexpected shape. */
export const MESSAGES_CLAIM_BAD_RESULT = 'messages_claim_bad_result';

export interface MessagesClaimDeps {
  /** Runs `fn` in one transaction on the messaging_claim stage (no job org). */
  run<T>(fn: (tx: SqlTx) => Promise<T>): Promise<T>;
  /** Sends one batch (≤ ENQUEUE_BATCH) to the trace-messages queue; null: no binding, so nothing is claimed. */
  send: ((batch: readonly MessagesQueueMessage[]) => Promise<void>) | null;
  log: Logger;
  limit?: number;
}

export interface MessagesClaimResult {
  replanned: number;
  claimed: number;
  reclaimed: number;
  enqueued: number;
  batches: number;
  closedDrives: number;
  purged: number;
}

const count = (rows: readonly object[], key: string): number => {
  const v = rows.length === 1 ? (rows[0] as Record<string, unknown>)[key] : undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
    throw new Error(MESSAGES_CLAIM_BAD_RESULT);
  }
  return v;
};

const replanStaleReminders = async (
  deps: MessagesClaimDeps,
): Promise<Pick<MessagesClaimResult, 'replanned'>> => {
  let replanned = 0;
  let last = REPLAN_BATCH;
  for (let i = 0; i < REPLAN_MAX_BATCHES && last === REPLAN_BATCH; i += 1) {
    last = await deps.run(async (tx) =>
      count(await tx.query(REPLAN_SQL, [REPLAN_BATCH]), 'replanned'),
    );
    replanned += last;
  }
  if (replanned > 0) {
    deps.log.info('messaging.reminders_replanned', { replanned, capped: last === REPLAN_BATCH });
  }
  return { replanned };
};

const claimAndEnqueue = async (
  deps: MessagesClaimDeps,
): Promise<Pick<MessagesClaimResult, 'claimed' | 'reclaimed' | 'enqueued' | 'batches'>> => {
  const { send } = deps;
  // Without the queue binding a claimed row could only wait 15 minutes for its reclaim: claim nothing.
  if (send === null) throw new Error(BINDING_UNAVAILABLE);
  const rows = await deps.run((tx) => tx.query(CLAIM_SQL, [deps.limit ?? CLAIM_LIMIT]));
  const messages: MessagesQueueMessage[] = [];
  let reclaimed = 0;
  // The claim has committed: a row of an unexpected shape is skipped and counted, never allowed to strand the valid
  // rows until the reclaim (DB-B3-7); the tick fails after the enqueue.
  let badRows = 0;
  for (const row of rows as readonly Record<string, unknown>[]) {
    const parsed = MessagesQueueMessage.safeParse({
      orgId: row.org_id,
      id: row.id,
      claimId: row.claim_id,
    });
    if (!parsed.success || typeof row.reclaimed !== 'boolean') {
      badRows += 1;
      continue;
    }
    if (row.reclaimed) reclaimed += 1;
    messages.push(parsed.data);
  }
  if (badRows > 0) deps.log.error('messaging.claim_bad_rows', { count: badRows });
  let enqueued = 0;
  let batches = 0;
  let firstError: unknown = null;
  for (let i = 0; i < messages.length; i += ENQUEUE_BATCH) {
    const batch = messages.slice(i, i + ENQUEUE_BATCH);
    try {
      await send(batch);
      enqueued += batch.length;
      batches += 1;
    } catch (err) {
      firstError ??= err;
    }
  }
  if (messages.length > 0) {
    deps.log.info('messaging.claimed', {
      claimed: messages.length,
      reclaimed,
      enqueued,
      batches,
    });
  }
  if (firstError !== null) {
    deps.log.error('messaging.enqueue_failed', { unsent: messages.length - enqueued });
    throw firstError instanceof Error ? firstError : new Error(BINDING_UNAVAILABLE);
  }
  if (badRows > 0) throw new Error(MESSAGES_CLAIM_BAD_RESULT);
  return { claimed: messages.length, reclaimed, enqueued, batches };
};

const closeAndPurge = async (
  deps: MessagesClaimDeps,
): Promise<Pick<MessagesClaimResult, 'closedDrives' | 'purged'>> => {
  const { closedDrives, purged } = await deps.run(async (tx) => ({
    closedDrives: count(await tx.query(CLOSE_DRIVES_SQL), 'closed'),
    purged: count(await tx.query(PURGE_SQL), 'purged'),
  }));
  if (closedDrives > 0) deps.log.info('messaging.drives_closed', { closed: closedDrives });
  if (purged > 0) deps.log.info('messaging.unmatched_purged', { purged });
  return { closedDrives, purged };
};

/** One tick: re-plan, then claim and enqueue; and close and purge. Throws the first failure after all ended. */
export const runMessagesClaim = async (deps: MessagesClaimDeps): Promise<MessagesClaimResult> => {
  const replan = replanStaleReminders(deps);
  const claim = () => claimAndEnqueue(deps);
  const [r, a, b] = await Promise.allSettled([
    replan,
    replan.then(claim, claim),
    closeAndPurge(deps),
  ]);
  if (r.status === 'rejected') throw r.reason;
  if (a.status === 'rejected') throw a.reason;
  if (b.status === 'rejected') throw b.reason;
  return { ...r.value, ...a.value, ...b.value };
};

/** How a stage gets its transaction (queue/wiring.ts OpenStage). */
export type OpenStage = <T>(
  env: Env,
  stage: StageDbName,
  orgId: string | null,
  fn: (tx: SqlTx) => Promise<T>,
) => Promise<T>;

/** The production claim stage for one cron tick (decision c: no ctx; env.MESSAGES_QUEUE, batches of ≤ 50). */
export const messagesClaimFor = (
  env: Env,
  open: OpenStage = withStageConnection,
  opts: { sink?: (line: string) => void } = {},
): Promise<MessagesClaimResult> => {
  const queue = env.MESSAGES_QUEUE;
  const log = createLogger({
    service: 'jobs',
    version: resolveVersion(env.VERSION),
    ...(opts.sink === undefined ? {} : { sink: opts.sink }),
  });
  return runMessagesClaim({
    run: (fn) => open(env, 'messaging_claim', null, fn),
    send:
      queue === undefined
        ? null
        : async (batch) => {
            await queue.sendBatch(batch.map((body) => ({ body })));
          },
    log,
  });
};
