// What the integrity side does in this Worker (specs/m4-capture-integrity.md §12.2). Owned by M4 (stream S4): queue/registry.ts plugs
// it in. Until M4 builds its jobs the band is worked out inside the mirror consumer, and the queue can finish a waiting card.
import { IntegrityQueueMessage } from '@trace/shared/contracts/m4';
import type { IntegrityContext, SideRegistration, SweepRow } from '@trace/shared/stage-registry';
import { runIntegrity } from './handler.js';

/** The jobs of M4 that no handler exists for yet. */
export const INTEGRITY_NOT_BUILT = 'integrity_job_not_built';
/** The session's last message is not in R2 (or names other ids): retried, then the dead-letter queue. */
export const MIRROR_MISSING = 'integrity_mirror_missing';

export const SWEEP_SQL =
  'select org_id::text as org_id, session_id::text as session_id, ruleset_version_id::text as ruleset_version_id, ' +
  'stage from private.sweep_pending_integrity($1::int)';

export const registerIntegrity = (
  ctx: IntegrityContext<IntegrityQueueMessage>,
): SideRegistration<IntegrityQueueMessage> => ({
  side: 'integrity',
  message: IntegrityQueueMessage,
  afterMirror: (m) =>
    ctx.db.run('integrity', m.orgId, (tx) => runIntegrity(m, { tx, evidence: ctx.evidence })),
  // Real from the bridge on, so M5 may finish a card at any time before M4's own jobs exist: today's stage, on the session's
  // stored last message. It does nothing for a session whose card is final (integrity/handler.ts).
  handle: async (message) => {
    if (message.jobKind !== 'integrity_band') throw new Error(INTEGRITY_NOT_BUILT);
    const stored = await ctx.storedMirror(message);
    if (stored === null) throw new Error(MIRROR_MISSING);
    await ctx.db.run('integrity', message.orgId, (tx) =>
      runIntegrity(stored, { tx, evidence: ctx.evidence }),
    );
    return { done: true };
  },
  sweep: [
    {
      replay: 'mirror',
      list: (limit) =>
        ctx.db.run('integrity_sweep', null, async (tx) =>
          (
            await tx.query<{
              org_id: string;
              session_id: string;
              ruleset_version_id: string;
              stage: string;
            }>(SWEEP_SQL, [limit])
          ).map((r): SweepRow => ({
            orgId: r.org_id,
            sessionId: r.session_id,
            rulesetVersionId: r.ruleset_version_id,
            stage: r.stage,
          })),
        ),
    },
  ],
  // The stage holds a whole events file in memory (queue/consumer.ts oneAtATime): one at a time.
  concurrency: 1,
});
