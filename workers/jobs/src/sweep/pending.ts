// The database part of the sweep (spec d1 §5.1 "Sweep (L-18)", §3.4; M3a W1-14 for the marks): private.sweep_pending_mirror(p_limit),
// called as trace_worker (the only role with EXECUTE). The sessions that miss a result are listed by the two sides themselves
// (M4 bridge B-5: quality/register.ts, integrity/register.ts), each on its own login; `takeInTurn` puts the three lists together in
// the order the one function had. The function is a STABLE DEFINER that reads public tables of every org
// and returns (org_id, session_id, ruleset_version_id, stage); no trace.job_org_id is needed for it. The rows go to
// queue/sweep.ts runSweep, which validates each one, reads the session's mirror.json and re-enqueues it.
// Neutral code (rule 1): stage names and ids only.
import type { SqlTx } from '@trace/shared/jobs';
import type { PendingStage } from '../queue/sweep.js';

export const SWEEP_SQL =
  'select org_id::text as org_id, session_id::text as session_id, ruleset_version_id::text as ruleset_version_id, ' +
  'stage from private.sweep_pending_mirror($1::int)';

/** M3a W1-14: marks listed rows, so SWEEP_SQL leaves them out for 3 hours. The time is the database's own. */
export const SWEEP_MARK_SQL = 'select private.sweep_mark($1::text::jsonb) as marked';

/** The most rows one call may ask for (private.sweep_mark takes as many). */
export const MAX_SWEEP_LIMIT = 500;

interface Row {
  org_id: string;
  session_id: string;
  ruleset_version_id: string;
  stage: string;
}

/**
 * Rows of private.sweep_pending_mirror, in its order, as runSweep's PendingStage shape. runSweep parses every row again
 * (a malformed row is skipped and logged there without its content), so the cast below never reaches a send.
 */
export const sweepPending = async (tx: SqlTx, limit: number): Promise<PendingStage[]> => {
  if (!Number.isInteger(limit) || limit < 0 || limit > MAX_SWEEP_LIMIT)
    throw new Error('sweep_bad_limit');
  const rows = await tx.query<Row>(SWEEP_SQL, [limit]);
  return rows.map(
    (r) =>
      ({
        orgId: r.org_id,
        sessionId: r.session_id,
        rulesetVersionId: r.ruleset_version_id,
        stage: r.stage,
      }) as PendingStage,
  );
};

/**
 * Lists taken in turn: the first row of each, then the second of each, and so on, within a turn by the name of the stage; then cut
 * to `limit`. The old function's `order by rn, stage`, so that no stage starves another.
 */
export const takeInTurn = <R extends { stage: string }>(
  lists: readonly (readonly R[])[],
  limit: number,
): R[] =>
  lists
    .flatMap((list) => list.map((row, rank) => ({ row, rank })))
    .sort(
      (a, b) =>
        a.rank - b.rank || (a.row.stage < b.row.stage ? -1 : a.row.stage > b.row.stage ? 1 : 0),
    )
    .slice(0, limit)
    .map(({ row }) => row);

/** Marks the rows one sweep settled (private.sweep_mark as trace_worker; no job org is needed). */
export const markSwept = async (tx: SqlTx, rows: readonly PendingStage[]): Promise<void> => {
  const marks = rows.map((r) => ({
    org_id: r.orgId,
    session_id: r.sessionId,
    stage: r.stage,
  }));
  await tx.query(SWEEP_MARK_SQL, [JSON.stringify(marks)]);
};
