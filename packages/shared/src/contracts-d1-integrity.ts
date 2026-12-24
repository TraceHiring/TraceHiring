// The integrity card and its rows as staff reads them (specs/d1-demo-slice.md §6.2). Owned by M4 since the M4 bridge
// (specs/m4-capture-integrity.md §12.3); contracts-d1.ts, the neutral file, re-exports them. Rule 1: nothing here may import, or
// be imported by, contracts-d1-quality.ts. Every object schema is strict: an unknown key fails.
import { z } from 'zod';

// The table rules of public.integrity_timeline_entries (entry_kind / signal_kind / family / flag_state CHECKs).
const entryShapeOk = (e: {
  entryKind: string;
  signalKind: string;
  family: string | null;
  hasRule: boolean;
  hasTier: boolean;
  hasFlagState: boolean;
}) =>
  // Stricter than the table CHECK (F7): a flag entry also names its family, and never `connectivity`. The integrity
  // job must therefore always write a family on flag entries.
  (e.entryKind === 'flag'
    ? e.hasRule && e.hasTier && e.hasFlagState && e.family !== null && e.family !== 'connectivity'
    : !e.hasRule && !e.hasTier && !e.hasFlagState) &&
  (e.signalKind === 'connectivity_gap') === (e.family === 'connectivity') &&
  (e.signalKind !== 'connectivity_gap' || e.entryKind === 'context');

export const IntegrityCard = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('pending') }),
  // M3b W2-11: a test with spoken answers has no Answer Quality result, and rule 6 shows integrity only after one. M5
  // keeps the state for test versions published before it (W2-14).
  z.strictObject({ state: z.literal('not_ready'), reason: z.literal('voice_answers') }),
  z.strictObject({ state: z.literal('not_used_below_cutoff') }),
  z.strictObject({
    state: z.literal('ready'),
    band: z.enum(['clear', 'review', 'strong_concern', 'insufficient_evidence']),
    evidenceStrength: z.number().min(0).max(1),
    coveragePct: z.number().min(0).max(100),
    photoMissing: z.boolean(),
    reasons: z.array(z.string().min(1).max(300)).max(10),
    flags: z.array(
      z.strictObject({
        ruleId: z.string().min(1).max(64),
        family: z.enum(['paste', 'input_origin', 'focus']),
        tier: z.enum(['T1', 'T2', 'T3']),
        atMs: z.int().min(0),
        count: z.int().min(1),
        observed: z.strictObject({
          len: z.int().min(0).optional(),
          durationMs: z.int().min(0).optional(),
          count: z.int().min(0).optional(),
        }),
        signalSeqs: z.array(z.int().min(0)).max(50),
        state: z.literal('pending'),
      }),
    ),
    timeline: z.array(
      z
        .strictObject({
          position: z.int().min(1),
          entryKind: z.enum(['flag', 'context']),
          signalKind: z.enum([
            'paste',
            'drop',
            'untrusted_input',
            'tab_hidden',
            'fullscreen_exit',
            'connectivity_gap',
          ]),
          family: z.enum(['paste', 'input_origin', 'focus', 'connectivity']).nullable(),
          ruleId: z.string().min(1).max(64).nullable(),
          tier: z.enum(['T1', 'T2', 'T3']).nullable(),
          atMs: z.int().min(0),
          count: z.int().min(1),
          observed: z.strictObject({
            len: z.int().min(0).optional(),
            durationMs: z.int().min(0).optional(),
            count: z.int().min(0).optional(),
          }),
          flagState: z.literal('pending').nullable(),
          signalSeqs: z.array(z.int().min(0)).max(50),
        })
        .refine(
          (e) =>
            entryShapeOk({
              entryKind: e.entryKind,
              signalKind: e.signalKind,
              family: e.family,
              hasRule: e.ruleId !== null,
              hasTier: e.tier !== null,
              hasFlagState: e.flagState !== null,
            }),
          { message: 'timeline entry breaks the table rules' },
        ),
    ),
    signalsByFamily: z.array(
      z.strictObject({
        family: z.enum(['paste', 'input_origin', 'focus', 'connectivity']),
        flagCount: z.int().min(0),
        contextCount: z.int().min(0),
      }),
    ),
    ruleTableVersion: z.string().min(1).max(32),
    engineVersion: z.string().min(1).max(64),
  }),
]);
export type IntegrityCard = z.infer<typeof IntegrityCard>;

// ---- The rows as the api reads them (supabase/migrations/20261014151833_d1_results.sql) ----

/** public.integrity_cards. The api reads only `reviewed` cards through RLS (rule 6). */
export const IntegrityCardRow = z.strictObject({
  id: z.uuid(),
  org_id: z.uuid(),
  workspace_id: z.uuid(),
  test_id: z.uuid(),
  session_id: z.uuid(),
  integrity_result_id: z.uuid(),
  ruleset_version_id: z.uuid(),
  band_rule_version_id: z.uuid(),
  rule_table_version: z.string().min(1).max(32),
  engine_version: z.string().min(1).max(64),
  review_state: z.enum(['reviewed', 'not_reviewed_below_cutoff', 'awaiting_quality']),
  band: z.enum(['clear', 'review', 'strong_concern', 'insufficient_evidence']),
  evidence_strength: z.number().min(0).max(1),
  coverage_permille: z.int().min(0).max(1000),
  coverage_floor_permille: z.int().min(0).max(1000),
  photo_missing: z.boolean(),
  computed_at: z.iso.datetime({ offset: true }),
});
export type IntegrityCardRow = z.infer<typeof IntegrityCardRow>;

/** public.integrity_timeline_entries. `observed` holds metadata keys only, never pasted content. */
export const IntegrityTimelineEntryRow = z
  .strictObject({
    id: z.uuid(),
    org_id: z.uuid(),
    workspace_id: z.uuid(),
    test_id: z.uuid(),
    session_id: z.uuid(),
    integrity_card_id: z.uuid(),
    position: z.int().min(1),
    entry_kind: z.enum(['flag', 'context']),
    signal_kind: z.enum([
      'paste',
      'drop',
      'untrusted_input',
      'tab_hidden',
      'fullscreen_exit',
      'connectivity_gap',
    ]),
    family: z.enum(['paste', 'input_origin', 'focus', 'connectivity']).nullable(),
    rule_id: z.string().min(1).max(64).nullable(),
    tier: z.enum(['T1', 'T2', 'T3']).nullable(),
    offset_ms: z.int().min(0),
    count: z.int().min(1),
    observed: z.strictObject({
      len: z.int().min(0).optional(),
      duration_ms: z.int().min(0).optional(),
      count: z.int().min(0).optional(),
    }),
    flag_state: z.literal('pending').nullable(),
    signal_seqs: z.array(z.int().min(0)).max(50),
  })
  .refine(
    (row) =>
      entryShapeOk({
        entryKind: row.entry_kind,
        signalKind: row.signal_kind,
        family: row.family,
        hasRule: row.rule_id !== null,
        hasTier: row.tier !== null,
        hasFlagState: row.flag_state !== null,
      }),
    { message: 'timeline entry breaks the table rules' },
  );
export type IntegrityTimelineEntryRow = z.infer<typeof IntegrityTimelineEntryRow>;
