// The integrity card and its rows as staff reads them (specs/d1-demo-slice.md §6.2). Owned by M4 since the M4 bridge
// (specs/m4-capture-integrity.md §12.3); contracts-d1.ts, the neutral file, re-exports them. Rule 1: nothing here may import, or
// be imported by, contracts-d1-quality.ts. Every object schema is strict: an unknown key fails.
import { z } from 'zod';
import {
  FAMILIES_V2,
  MATCH_KINDS,
  MATCHED_SUBMISSION,
  SIGNAL_KIND_NAMES_V2,
  type SignalKindV2,
} from './signal-catalog.js';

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

type Lists = Readonly<
  Record<'reasons' | 'flags' | 'timeline' | 'signalsByFamily', readonly unknown[]>
>;
/** M4 (F-M4-2): who may not read the details gets none, and no zero that would not be true. */
const tellsNoDetail = (card: Lists & { details?: 'assigned_only' | undefined }): boolean =>
  card.details === undefined ||
  [card.reasons, card.flags, card.timeline, card.signalsByFamily].every((l) => l.length === 0);

/**
 * R1 (spec 4.6): the strength is the share of what this test expected; from a family that was not collected nothing was expected. So
 * the number never says that everything was watched, and nobody may write that it does.
 */
export const EVIDENCE_STRENGTH_MEANS =
  'Evidence strength is how much of the data that this test expected has arrived.';
/** On every report that shows a result, on both sides, whatever was collected: the same sentence for all. */
export const NOT_EVERY_SIGNAL = Object.freeze({
  en: 'Not every signal is collected in every test. The report never says why.',
  hi: 'हर टेस्ट में हर संकेत दर्ज नहीं किया जाता। रिपोर्ट कभी नहीं बताती कि ऐसा क्यों है।',
});

export const IntegrityCard = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('pending') }),
  // M3b W2-11: a test with spoken answers has no Answer Quality result, and rule 6 shows integrity only after one. M5
  // keeps the state for test versions published before it (W2-14).
  z.strictObject({ state: z.literal('not_ready'), reason: z.literal('voice_answers') }),
  z.strictObject({ state: z.literal('not_used_below_cutoff') }),
  z
    .strictObject({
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
      /** M4: the reader is staff of the workspace without an assignment on the test. Set from the assignment, never from an empty list. */
      details: z.literal('assigned_only').optional(),
      /** M4: which revision of the result this is (M4-22); no time of it. Left out for bundle b1. */
      revision: z.int().min(1).max(32_767).optional(),
    })
    .refine(tellsNoDetail, { message: 'without an assignment the card has no detail' }),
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

// ---- The timeline of M4 (specs/m4-capture-integrity.md §5.2, §6.5): GET …/reports/:id/integrity/timeline, for assigned people ---------

/** The most entries a card has and the most a page of them holds: writer and reader share the two (A-003, A4-16). */
export const TIMELINE_ENTRIES_MAX = 1000;
export const TIMELINE_PAGE = 200;

type PublicKind = Exclude<SignalKindV2, (typeof MATCH_KINDS)[number]> | 'matched_submission';
/** Every stored kind, the four of a match under their one public name (rule 5). */
export const TIMELINE_KINDS: readonly PublicKind[] = Object.freeze([
  ...SIGNAL_KIND_NAMES_V2.filter(
    (k): k is Exclude<SignalKindV2, (typeof MATCH_KINDS)[number]> =>
      !(MATCH_KINDS as readonly string[]).includes(k),
  ),
  MATCHED_SUBMISSION.kind,
]);
export const TimelineKind = z.enum(TIMELINE_KINDS as [PublicKind, ...PublicKind[]]);
export const TimelineFamily = z.enum([...FAMILIES_V2, 'connectivity', MATCHED_SUBMISSION.family]);
export const ContextNote = z.enum([
  ...(['low_coverage', 'camera_not_scored', 'probe_not_possible', 'connectivity'] as const),
  ...(['help_open', 'assisted_input', 'provenance_unusable'] as const),
]);
const Amount = z.int().min(0);
/** Lengths, counts and times, never a content. `features`: how many of the five of a retyped answer. */
export const TimelineObserved = z.strictObject({
  len: Amount.optional(),
  durationMs: Amount.optional(),
  count: Amount.optional(),
  ms: Amount.optional(),
  chars: Amount.optional(),
  features: Amount.max(5).optional(),
});

export const TimelineEntry = z
  .strictObject({
    position: z.int().min(1),
    entryKind: z.enum(['flag', 'context']),
    signalKind: TimelineKind,
    family: TimelineFamily.nullable(),
    ruleId: z.string().min(1).max(64).nullable(),
    tier: z.enum(['T1', 'T2', 'T3']).nullable(),
    severity: z.enum(['soft', 'medium', 'hard']).nullable(),
    /** The session-wide number of the question; null: none, or it may not be said. */
    item: z.int().min(1).max(200).nullable(),
    atMs: Amount,
    count: z.int().min(1),
    observed: TimelineObserved,
    note: ContextNote.nullable(),
  })
  .refine(
    (e) => {
      const flag = e.entryKind === 'flag';
      if (e.signalKind !== MATCHED_SUBMISSION.kind) {
        return flag
          ? e.ruleId !== null && e.tier !== null && e.severity !== null && e.family !== null
          : e.ruleId === null && e.tier === null && e.severity === null;
      }
      // The same for all four kinds: no question, no number, no time, and constants where a rule would stand (A4-36).
      return (
        [e.item, e.severity, e.note].every((v) => v === null) &&
        e.family === MATCHED_SUBMISSION.family &&
        e.ruleId === (flag ? MATCHED_SUBMISSION.ruleId : null) &&
        e.tier === (flag ? MATCHED_SUBMISSION.tier : null) &&
        e.count === 1 &&
        e.atMs === 0 &&
        Object.keys(e.observed).length === 0
      );
    },
    { message: 'timeline entry breaks the table rules' },
  );
export type TimelineEntry = z.infer<typeof TimelineEntry>;

export const IntegrityTimelineRes = z.strictObject({
  revision: z.int().min(1).max(32_767),
  entries: z.array(TimelineEntry).max(TIMELINE_PAGE),
  /** The position after which the next page begins; null: this is the last. */
  nextAfter: z.int().min(1).nullable(),
});
export type IntegrityTimelineRes = z.infer<typeof IntegrityTimelineRes>;
