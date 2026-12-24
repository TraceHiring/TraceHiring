// The contracts of M5 (specs/m5-scoring.md), exported as "@trace/shared/contracts/m5". Owned by M5; the M4 bridge put the queue
// message here, because the registry of the jobs Worker needs its type.
import { z } from 'zod';

const Uuid = z.uuid();

/** The jobs of queue trace-scoring-<env>. Nothing sends one before M5. */
export const SCORING_JOBS = [
  'scoring_fast',
  'transcribe',
  'grade',
  'probe_check',
  'speaking',
  'scoring_final',
] as const;
export const ScoringQueueMessage = z
  .strictObject({
    v: z.literal(1),
    jobKind: z.enum(SCORING_JOBS),
    orgId: Uuid,
    sessionId: Uuid,
    rulesetVersionId: Uuid,
    sessionItemId: Uuid.optional(),
    passNo: z.int().min(1).max(3).optional(),
    vendorJobId: Uuid.optional(),
  })
  .refine(
    (m) =>
      (m.jobKind === 'grade' || m.jobKind === 'transcribe') === (m.sessionItemId !== undefined),
    {
      message: 'an item job, and no other, names its item',
    },
  )
  .refine((m) => (m.jobKind === 'grade') === (m.passNo !== undefined), {
    message: 'a grade names its pass',
  });
export type ScoringQueueMessage = z.infer<typeof ScoringQueueMessage>;
