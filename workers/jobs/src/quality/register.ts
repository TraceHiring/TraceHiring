// What the quality side does in this Worker (specs/m4-capture-integrity.md §12.2). Owned by M5: queue/registry.ts plugs it in, and
// nothing else of the queue code is M5's to change. Until M5 builds its jobs the score is worked out inside the mirror consumer.
import { ScoringQueueMessage } from '@trace/shared/contracts/m5';
import type { QualityContext, SideRegistration, SweepRow } from '@trace/shared/stage-registry';
import { MockLlmGrader, type LlmGrader } from '@trace/vendors';
import { runQuality } from './handler.js';

/** The constant error of the grader in production: the mock never grades there; real adapters are M5. */
export const GRADER_UNAVAILABLE = 'grader_unavailable';
/** The environments where the mock grader may run (security review INF-2: an allow-list, as the mock Messaging). */
const MOCK_GRADER_ENVS: readonly string[] = ['dev', 'staging'];
/**
 * The mock grader in dev and staging only (L-11). Any other TRACE_ENV, unset, empty or 'production' included, gets
 * a grader that always fails closed.
 */
/** All that this side is given of the Worker's env (rule 1): queue/registry.ts builds it name by name. One more: ask the M4 lead. */
export type QualityEnv = {
  readonly [
    Name in
      | 'TRACE_ENV'
      | 'GRADER_KIND'
      | 'GRADER_RPM'
      | 'GRADER_TPM'
      | 'SCORING_ORG_DAILY_CALLS'
      | 'BEDROCK_AWS_ACCESS_KEY_ID'
      | 'BEDROCK_AWS_SECRET_ACCESS_KEY'
  ]?: Env[Name] | undefined;
};

export const graderFor = (env: QualityEnv): LlmGrader =>
  typeof env.TRACE_ENV === 'string' && MOCK_GRADER_ENVS.includes(env.TRACE_ENV)
    ? new MockLlmGrader()
    : { grade: () => Promise.reject(new Error(GRADER_UNAVAILABLE)) };

/** Nothing sends to the queue before M5: a message here is a mistake, kept for the operator in the dead-letter queue. */
export const SCORING_NOT_BUILT = 'quality_queue_not_built';

export const SWEEP_SQL =
  'select org_id::text as org_id, session_id::text as session_id, ruleset_version_id::text as ruleset_version_id, ' +
  'stage from private.sweep_pending_scoring($1::int)';

export const registerQuality = (
  env: QualityEnv,
  ctx: QualityContext<ScoringQueueMessage>,
  grader: LlmGrader = graderFor(env),
): SideRegistration<ScoringQueueMessage> => ({
  side: 'quality',
  message: ScoringQueueMessage,
  // Today's stage: one transaction, the grader inside it. M5 keeps it for tests of an older scoring version.
  afterMirror: (m) => ctx.db.run('quality', m.orgId, (tx) => runQuality(m, { tx, grader })),
  handle: () => Promise.reject(new Error(SCORING_NOT_BUILT)),
  sweep: [
    {
      replay: 'mirror',
      list: (limit) =>
        ctx.db.run('scoring_sweep', null, async (tx) =>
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
  concurrency: 1,
});
