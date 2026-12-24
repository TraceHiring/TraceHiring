// Answer Quality as staff reads it: the card, its row and the quality of a row in the results list and the review queue
// (specs/d1-demo-slice.md §6.2). Owned by M5 since the M4 bridge (specs/m4-capture-integrity.md §12.3); contracts-d1.ts, the
// neutral file, re-exports the cards. Rule 1: nothing here may import, or be imported by, contracts-d1-integrity.ts.
// Every object schema is strict: an unknown key fails.
import { z } from 'zod';

const percent = () => z.int().min(0).max(100);

// M5 (specs/m5-scoring.md §4.1; rulings A5-22, A5-37). Two states without a score: a person has to grade a part, or no part could be
// assessed. Neither names a cause. They come only for test versions from m5-scoring-v1 on.
const needsAttention = () => z.strictObject({ state: z.literal('needs_attention') });
const notScorable = () => z.strictObject({ state: z.literal('not_scorable') });
/**
 * What a ready result says about itself from m5-scoring-v1 on. Optional, because older versions send neither and the reader is
 * deployed before the sender. Both or none: use `readyMarks`, which refuses a result that has only one.
 */
const marks = () => ({ partial: z.boolean().optional(), calibrated: z.boolean().optional() });

/** The words of these states and marks: the lists and the quality card share them, whatever the cause (rules 1, 2 and 5). */
export const RESULT_TEXT = {
  needs_attention: 'Score not available yet: a person needs to grade part of this test',
  not_scorable: 'No part of this test could be scored',
  partial: 'Partial: not every question could be assessed',
  notCalibrated: 'Not calibrated',
  couldNotLoad: 'This result could not be loaded',
} as const;

/**
 * The marks to show beside a ready score, wherever it or its cutoff is shown. Null when only one of the two fields came: then the
 * screen shows `RESULT_TEXT.couldNotLoad` instead of the score and the cutoff mark, so an absent field never hides the fact.
 */
export const readyMarks = (ready: {
  partial?: boolean | undefined;
  calibrated?: boolean | undefined;
}): string[] | null => {
  if ((ready.partial === undefined) !== (ready.calibrated === undefined)) return null;
  return [
    ...(ready.partial === true ? [RESULT_TEXT.partial] : []),
    ...(ready.calibrated === false ? [RESULT_TEXT.notCalibrated] : []),
  ];
};

/** The quality of one row of the two lists. A new schema for each use, so that no two lists share a node. */
export const resultQuality = () =>
  z.discriminatedUnion('state', [
    z.strictObject({ state: z.literal('pending') }),
    // M3b W1-1: a test with spoken answers. M5 keeps the state for test versions published before it, which are never
    // scored (W2-14). A neutral state: no number, no cutoff mark.
    z.strictObject({ state: z.literal('not_scored'), reason: z.literal('voice_answers') }),
    // M3b W2-10: the candidate withdrew, so the api sends no score and no cutoff mark, whether there was one or not.
    z.strictObject({ state: z.literal('withheld'), reason: z.literal('withdrawn') }),
    needsAttention(),
    notScorable(),
    z.strictObject({
      state: z.literal('ready'),
      score: percent(),
      belowCutoff: z.boolean(),
      ...marks(),
    }),
  ]);
/**
 * How far each section is, while there is no total (M5-2; public.quality_progress). Only a section without a machine-graded question
 * shows its score early: a sum that could still change is never shown, because the cutoff starts the integrity review (rule 6).
 */
export const QualityProgress = z
  .strictObject({
    sectionId: z.uuid(),
    name: z.string().min(1).max(120),
    state: z.enum(['grading', 'ready', 'needs_attention', 'not_scorable']),
    scoreHundredths: z.int().min(0).max(10000).nullable(),
  })
  .refine((s) => s.state === 'ready' || s.scoreHundredths === null, {
    message: 'only a ready section has a score',
  });
export type QualityProgress = z.infer<typeof QualityProgress>;
const progress = () => z.array(QualityProgress).max(10).optional();

export const QualityCard = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('pending'), progress: progress() }),
  z.strictObject({ state: z.literal('not_scored'), reason: z.literal('voice_answers') }),
  needsAttention().extend({ progress: progress() }),
  notScorable(),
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
    ...marks(),
    /** From m5-scoring-v1 on: how many questions count, and how many the plan of the test holds (§4.1). */
    itemsAssessed: z.int().min(0).optional(),
    itemsPlanned: z.int().min(1).optional(),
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
