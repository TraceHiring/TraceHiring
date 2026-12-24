// Answer Quality as staff reads it: the card, its row and the quality of a row in the results list and the review queue
// (specs/d1-demo-slice.md §6.2). Owned by M5 since the M4 bridge (specs/m4-capture-integrity.md §12.3); contracts-d1.ts, the
// neutral file, re-exports the cards. Rule 1: nothing here may import, or be imported by, contracts-d1-integrity.ts.
// Every object schema is strict: an unknown key fails.
import { z } from 'zod';

const percent = () => z.int().min(0).max(100);

/** The quality of one row of the two lists. A new schema for each use, so that no two lists share a node. */
export const resultQuality = () =>
  z.discriminatedUnion('state', [
    z.strictObject({ state: z.literal('pending') }),
    // M3b W1-1: a test with spoken answers. M5 keeps the state for test versions published before it, which are never
    // scored (W2-14). A neutral state: no number, no cutoff mark.
    z.strictObject({ state: z.literal('not_scored'), reason: z.literal('voice_answers') }),
    // M3b W2-10: the candidate withdrew, so the api sends no score and no cutoff mark, whether there was one or not.
    z.strictObject({ state: z.literal('withheld'), reason: z.literal('withdrawn') }),
    z.strictObject({ state: z.literal('ready'), score: percent(), belowCutoff: z.boolean() }),
  ]);
export const QualityCard = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('pending') }),
  z.strictObject({ state: z.literal('not_scored'), reason: z.literal('voice_answers') }),
  z.strictObject({
    state: z.literal('ready'),
    score: z.int().min(0).max(100),
    sections: z.array(
      z.strictObject({
        sectionId: z.uuid(),
        name: z.string().min(1).max(120),
        weight: z.int().min(1).max(100),
        scoreHundredths: z.int().min(0).max(10000),
      }),
    ),
    graderModelId: z.string().min(1).max(64),
    rubricVersion: z.string().min(1).max(64),
    scoringVersion: z.string().min(1).max(64),
  }),
]);
export type QualityCard = z.infer<typeof QualityCard>;

// ---- The row as the api reads it (supabase/migrations/20261014151833_d1_results.sql) ----

/** public.quality_cards. `meets_cutoff = (score >= quality_cutoff)` is a table CHECK, repeated here. */
export const QualityCardRow = z
  .strictObject({
    id: z.uuid(),
    org_id: z.uuid(),
    workspace_id: z.uuid(),
    test_id: z.uuid(),
    session_id: z.uuid(),
    quality_score_id: z.uuid(),
    score: z.int().min(0).max(100),
    section_scores: z.array(
      z.strictObject({
        sectionId: z.uuid(),
        weight: z.int().min(1).max(100),
        scoreHundredths: z.int().min(0).max(10000),
      }),
    ),
    quality_cutoff: z.int().min(0).max(100),
    meets_cutoff: z.boolean(),
    scoring_version: z.string().min(1).max(64),
    rubric_set_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    rubric_version_ids: z.array(z.uuid()).max(20),
    grader_model_id: z.string().min(1).max(64),
    grader_adapter_version: z.string().min(1).max(64),
    test_version_id: z.uuid(),
    computed_at: z.iso.datetime({ offset: true }),
  })
  .refine((row) => row.meets_cutoff === row.score >= row.quality_cutoff, {
    message: 'meets_cutoff must equal score >= quality_cutoff',
  });
export type QualityCardRow = z.infer<typeof QualityCardRow>;
