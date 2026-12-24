// The one path from the quality side to the integrity side (M4-23, rule 1): a fixed kind and one bounded whole number. The table
// CHECKs of public.session_facts say the same; rls_m4_facts and session-facts.test.ts compare the two.
// Bridge file: a new kind or source is a migration and a commit of the M4 lead.
import { z } from 'zod';

export const SESSION_FACTS = Object.freeze({
  /** How many clauses of the answer addressed the grader. Written by M5's `scoring_fast` for typed answers only. */
  grader_instruction: Object.freeze({ min: 1, max: 50, perItem: true, sources: ['injection-v1'] }),
  /** Milliseconds of speech by anyone but the main speaker, in one recording. Written by M5's `transcribe`. */
  second_speaker: Object.freeze({ min: 0, max: 3_600_000, perItem: true, sources: ['stt-v1'] }),
  /** 0 inconsistent, 1 consistent, 2 not assessed. Written by M5's `probe_check`; the item is the one the probe quotes. */
  probe_consistency: Object.freeze({ min: 0, max: 2, perItem: true, sources: ['consistency-v1'] }),
} as const);
export type SessionFactKind = keyof typeof SESSION_FACTS;
export const SESSION_FACT_KINDS = Object.freeze(Object.keys(SESSION_FACTS) as SessionFactKind[]);

export const PROBE_CONSISTENCY = Object.freeze({
  inconsistent: 0,
  consistent: 1,
  not_assessed: 2,
} as const);

export const SessionFact = z
  .strictObject({
    kind: z.enum(SESSION_FACT_KINDS as [SessionFactKind, ...SessionFactKind[]]),
    /** The session-wide item number (session-position.ts), or null for the whole session. */
    sessionPosition: z.int().min(1).max(200).nullable(),
    value: z.int(),
    sourceVersion: z.string(),
  })
  .refine(
    (f) => {
      const rule = SESSION_FACTS[f.kind];
      return (
        f.value >= rule.min &&
        f.value <= rule.max &&
        (rule.sources as readonly string[]).includes(f.sourceVersion) &&
        (!rule.perItem || f.sessionPosition !== null)
      );
    },
    { message: 'outside the range or sources of its kind' },
  );
export type SessionFact = z.infer<typeof SessionFact>;
