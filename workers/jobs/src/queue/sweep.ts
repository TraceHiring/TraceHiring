// Sweep (spec d1 §5.1 "Sweep (L-18)", §7.1). Neutral code (rule 1): it knows no score, band or SQL.
// Every minute the cron asks the database which sessions still miss a stage (pendingStages, backed by
// private.sweep_pending in stream R2), reads each session's mirror.json from R2 (written by the
// SessionDO at submit) and re-enqueues that message on the mirror queue. The consumer then runs the
// same pipeline, and every stage skips what its idempotency key already records. This recovers a lost
// enqueue, a failed queue send, a lost mirror and a quality card that arrived late.
// M3a (spec §3.7 A-24, §4.3): a session with no mirror.json may have been suspended; the DO then keeps its latest
// progress message in suspend.json, which is replayed instead (a MirrorQueueMessage: the consumer runs the progress
// stage alone for it). mirror.json, the final, wins when both exist.
// Sweep memory (M3a W1-14): once a row's message is sent, or it has nothing usable to send, every listed stage of that
// session is marked (private.sweep_mark) and private.sweep_pending leaves it out for 3 hours, so a row that can never
// land costs a few messages a day, not one a minute. A failed R2 read or send marks nothing: the next sweep retries.
// A listed session with nothing usable in R2 (M3a W1-19): private.sweep_pending lists a session only once it is long over
// (its deadline, all the time it could be given back, the grace and 15 minutes), so its object never got through. Only
// that object still holds it and a person has to act: the sweep reports one constant error (docs/infra/session-recovery.md).
// Logs carry constant event names and ids only: never the file content.
import { MirrorQueueMessage, SessionMirrorMessage } from '@trace/shared/contracts/candidate';
import type { Logger } from '@trace/shared/log';
import { z } from 'zod';

/** How many pending rows one sweep asks for. */
export const DEFAULT_SWEEP_LIMIT = 50;

/** Sessions settled between two calls of `mark`, so a sweep that is cut short keeps the marks of what it already sent. */
export const SWEEP_MARK_EVERY = 10;

/** What private.sweep_pending returns for a row (spec §3.4). */
export const PendingStage = z.strictObject({
  orgId: z.uuid(),
  sessionId: z.uuid(),
  rulesetVersionId: z.uuid(),
  stage: z.enum(['session_mirror', 'quality_score', 'integrity_band']),
});
export type PendingStage = z.infer<typeof PendingStage>;

export interface SweepDeps {
  /** The database part: private.sweep_pending(limit). */
  pendingStages(limit: number): Promise<readonly PendingStage[]>;
  /** The text of an R2 evidence object, or null when the key does not exist. */
  readMirror(key: string): Promise<string | null>;
  /** The queue producer: sends one mirror message (a final, or a suspended session's progress). */
  send(message: MirrorQueueMessage): Promise<void>;
  /** The database part: private.sweep_mark, for listed rows this sweep settled. Called every SWEEP_MARK_EVERY sessions. */
  mark(rows: readonly PendingStage[]): Promise<void>;
  log: Logger;
  /** Where a SessionStrandedError goes, at most once per sweep; the sweep goes on. Absent: only the log lines say it. */
  report?: ((error: Error) => void) | undefined;
  /** Rows per sweep. Defaults to DEFAULT_SWEEP_LIMIT. */
  limit?: number;
}

export interface SweepResult {
  /** Rows the database returned. */
  pending: number;
  /** Messages sent to the queue. */
  enqueued: number;
  /** Rows skipped: malformed row, missing, invalid or mismatching mirror.json (or suspend.json). */
  skipped: number;
}

/** The constant message of the placeholder database part. */
export const NOT_IMPLEMENTED_SWEEP = 'sweep_not_implemented';

/** Placeholder until stream R2 backs it with private.sweep_pending. */
export const notImplementedPendingStages: SweepDeps['pendingStages'] = () =>
  Promise.reject(new Error(NOT_IMPLEMENTED_SWEEP));

/** An R2 bucket as a text reader: the object's text, or null when the key is absent. */
export const r2TextReader =
  (bucket: R2Bucket) =>
  async (key: string): Promise<string | null> => {
    const object = await bucket.get(key);
    return object === null ? null : object.text();
  };

/** Wraps a Queue producer as the sweep's `send`. */
export const queueSender =
  (queue: Queue) =>
  async (message: MirrorQueueMessage): Promise<void> => {
    await queue.send(message, { contentType: 'json' });
  };

/** The R2 key of a session's mirror message (spec §4.4). Ids are UUIDs, validated before this. */
const mirrorKey = (row: PendingStage): string =>
  `sessions/${row.orgId}/${row.sessionId}/mirror.json`;

/** The R2 key of a suspended session's latest progress message (spec m3a §3.5). */
const suspendKey = (row: PendingStage): string =>
  `sessions/${row.orgId}/${row.sessionId}/suspend.json`;

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** mirror.json as the final message, else suspend.json as any queue message; null when neither file exists. */
const readStored = async (
  deps: SweepDeps,
  row: PendingStage,
): Promise<{ ok: true; message: MirrorQueueMessage } | { ok: false } | null> => {
  const final = await deps.readMirror(mirrorKey(row));
  if (final !== null) {
    // A final message, or the last one of a withdrawn session (M3b W0-10); a progress message never belongs here.
    const parsed = MirrorQueueMessage.safeParse(parseJson(final));
    return parsed.success && parsed.data.jobKind !== 'session_progress'
      ? { ok: true, message: parsed.data }
      : { ok: false };
  }
  const suspended = await deps.readMirror(suspendKey(row));
  if (suspended === null) return null;
  const parsed = MirrorQueueMessage.safeParse(parseJson(suspended));
  return parsed.success ? { ok: true, message: parsed.data } : { ok: false };
};

/** The constant errors of a sweep that could not finish; each is reported and the next minute's sweep tries again. */
export const SWEEP_ENQUEUE_FAILED = 'sweep_enqueue_failed';
export const SWEEP_MARK_FAILED = 'sweep_mark_failed';
/** Each with a name of its own: the name is all of an error that reaches Sentry. */
class SweepEnqueueError extends Error {
  override readonly name = 'SweepEnqueueError';
}
class SweepMarkError extends Error {
  override readonly name = 'SweepMarkError';
}

/**
 * Reported, never thrown: at least one listed session has nothing to replay (M3a W1-19). A class of its own, because the
 * reporter sends an error's name and never its message: the Sentry alert filters on this name.
 */
export class SessionStrandedError extends Error {
  override readonly name = 'SessionStrandedError';
}

/**
 * Runs one sweep. A skipped row is logged and does not stop the others. A failed R2 read or queue
 * send is logged, the sweep carries on, and the call then throws the constant `sweep_enqueue_failed`
 * so the failure is reported; the next minute's sweep tries again. A failed mark throws
 * `sweep_mark_failed`: the messages are out, and sending them again is safe. A pendingStages failure
 * is thrown as it is.
 */
export const runSweep = async (deps: SweepDeps): Promise<SweepResult> => {
  const { log } = deps;
  const rows = await deps.pendingStages(deps.limit ?? DEFAULT_SWEEP_LIMIT);
  const result: SweepResult = { pending: rows.length, enqueued: 0, skipped: 0 };
  // The listed rows of each (session, ruleset), so that all of them are marked together.
  const groups = new Map<string, PendingStage[]>();
  let failed = 0;
  let stranded = false;

  for (const candidate of rows) {
    const parsedRow = PendingStage.safeParse(candidate);
    if (!parsedRow.success) {
      // Nothing of the row is logged: an id that is not a UUID is not an id.
      log.warn('sweep.row_invalid');
      result.skipped++;
      continue;
    }
    const row = parsedRow.data;

    const key = `${row.orgId}:${row.sessionId}:${row.rulesetVersionId}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [row]);
    else group.push(row);
  }

  // One message per (session, ruleset): its stages are all re-run from the same message.
  let settled: PendingStage[] = [];
  let settledSessions = 0;
  let markFailed = false;
  const markSettled = async (): Promise<void> => {
    if (settled.length === 0) return;
    const rowsToMark = settled;
    settled = [];
    settledSessions = 0;
    try {
      await deps.mark(rowsToMark);
    } catch (err) {
      markFailed = true;
      log.error('sweep.mark_failed', { rows: rowsToMark.length }, { err });
    }
  };
  for (const group of groups.values()) {
    const row = group[0];
    if (row === undefined) continue;
    if (settledSessions >= SWEEP_MARK_EVERY) await markSettled();
    const ids = { sessionId: row.sessionId, stage: row.stage };
    const skip = (): void => {
      // Before the marks: a run cut short in between would otherwise hide the session for 3 hours.
      if (!stranded) deps.report?.(new SessionStrandedError());
      stranded = true;
      result.skipped++;
      settled.push(...group);
      settledSessions++;
    };
    try {
      const stored = await readStored(deps, row);
      if (stored === null) {
        log.warn('sweep.mirror_missing', ids, { orgId: row.orgId });
        skip();
        continue;
      }
      if (!stored.ok) {
        log.warn('sweep.mirror_invalid', ids, { orgId: row.orgId });
        skip();
        continue;
      }
      const message = stored.message;
      if (
        message.sessionId !== row.sessionId ||
        message.orgId !== row.orgId ||
        message.rulesetVersionId !== row.rulesetVersionId
      ) {
        log.warn('sweep.mirror_mismatch', ids, { orgId: row.orgId });
        skip();
        continue;
      }
      await deps.send(message);
      result.enqueued++;
      settled.push(...group);
      settledSessions++;
    } catch (err) {
      log.error('sweep.enqueue_failed', ids, { err, orgId: row.orgId });
      failed++;
    }
  }

  await markSettled();

  if (rows.length > 0) log.info('sweep.completed', { ...result, failed });
  if (failed > 0) throw new SweepEnqueueError(SWEEP_ENQUEUE_FAILED);
  if (markFailed) throw new SweepMarkError(SWEEP_MARK_FAILED);
  return result;
};
