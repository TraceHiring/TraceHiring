// The sweep's three lists as the cron reads them since the M4 bridge (B-5): each as the role of its side, taken in turn.
import { SWEEP_SQL as INTEGRITY_SQL } from '../src/integrity/register.js';
import { SWEEP_SQL as SCORING_SQL } from '../src/quality/register.js';
import type { PendingStage } from '../src/queue/sweep.js';
import { SWEEP_SQL, takeInTurn } from '../src/sweep/pending.js';
import type { Harness, WorkerRole } from './harness.js';

interface Row {
  org_id: string;
  session_id: string;
  ruleset_version_id: string;
  stage: PendingStage['stage'];
}
const LISTS: readonly (readonly [WorkerRole, string])[] = [
  ['trace_worker', SWEEP_SQL],
  ['trace_quality_worker', SCORING_SQL],
  ['trace_integrity_worker', INTEGRITY_SQL],
];

/** What one sweep would ask for, of every org. */
export const pendingOf = async (h: Harness, limit: number): Promise<PendingStage[]> => {
  const lists: PendingStage[][] = [];
  for (const [role, sql] of LISTS) {
    const rows = await h.stage(role, null, (tx) => tx.query<Row>(sql, [limit]));
    lists.push(
      rows.map((r) => ({
        ...{ orgId: r.org_id, sessionId: r.session_id },
        ...{ rulesetVersionId: r.ruleset_version_id, stage: r.stage },
      })),
    );
  }
  return takeInTurn(lists, limit);
};
