// The contracts of M4 (specs/m4-capture-integrity.md §6), exported as "@trace/shared/contracts/m4". Owned by M4; the parts marked
// (shared) are read by M5 and change only with a word to it.
import { z } from 'zod';
import { checkPackageV4, PackageV3Fields } from './contracts-candidate.js';
import { Language } from './contracts-m3b.js';

const Uuid = z.uuid();
const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

// ---- Queue trace-integrity-<env> (shared: M5 causes `quality` and `fact`, through QualityContext.notifyIntegrity) ----------

export const IntegrityQueueMessage = z.strictObject({
  v: z.literal(1),
  jobKind: z.enum(['media_check', 'integrity_band', 'match_keys', 'match_compare']),
  orgId: Uuid,
  sessionId: Uuid,
  rulesetVersionId: Uuid,
  cause: z.enum(['final', 'quality', 'fact', 'pair', 'sweep']),
});
export type IntegrityQueueMessage = z.infer<typeof IntegrityQueueMessage>;

// ---- Test package v4 (shared: M4 writes `integrity`, M5 the typing and follow-up fields) -------------------------------------

/** The signals a bundle b2 test may record. The bridge has today's five; M4's Wave 0 widens the list (CAPTURED_SIGNALS_V2). */
export const PackageSignalV4 = z.enum([
  'paste',
  'drop',
  'untrusted_input',
  'tab_hidden',
  'fullscreen_exit',
]);

/**
 * Written by services/api tests/package/integrity-part.ts (M4). Lab mode is not here: it is a column of the drive
 * (`drives.lab_mode`, M1-15), so api's sessionGrant brings it to the start.
 */
export const PackageIntegrityV4 = z.strictObject({
  bundle: z.literal('b2'),
  warmup: z.boolean(),
  probe: z.boolean(),
  camera: z.boolean(),
  coverageMinimum: z.boolean(),
  monitoring: z.strictObject({
    grid: z.int().min(0).max(6),
    random: z.int().min(0).max(2),
    /** Rule ids of the pinned table that are validated and want a still or a clip (M4-16). Empty on m4-v1. */
    eventMedia: z.array(z.string().min(1).max(64)).max(20),
  }),
});
export type PackageIntegrityV4 = z.infer<typeof PackageIntegrityV4>;

/** Written by services/api tests/package/items-part.ts (M5). */
export const FollowUpV4 = z.strictObject({
  no: z.int().min(1).max(10),
  text: z.string().min(1).max(300),
});
export const PackageTypingV4 = z.strictObject({
  passage: z.string().min(200).max(1500),
  seconds: z.int().min(60).max(300),
});

/**
 * The package of bundle b2, whatever its sections are (ruling B-7): v3, the kind `typing`, follow-up questions and the
 * `integrity` block. The benchmark of a typing item is not in it: the candidate's side has no use for it.
 * `checkPackageV4` = v3's checkPackage plus: a typing item, and no other, has `typing`; only a voice item has `followUps`; a
 * typing section is forward-only and has no paste rule.
 */
export const TestPackageV4 = PackageV3Fields.extend({
  v: z.literal(4),
  captureSignals: z.array(PackageSignalV4).max(PackageSignalV4.options.length),
  integrity: PackageIntegrityV4,
  sections: z
    .array(
      PackageV3Fields.shape.sections.element.extend({
        format: z.enum(['mcq', 'written', 'voice', 'typing']),
      }),
    )
    .min(1)
    .max(10),
  items: z
    .array(
      PackageV3Fields.shape.items.element.extend({
        kind: z.enum(['mcq', 'written', 'voice', 'typing']),
        language: Language.optional(), // A4-35: absent = the language of the package
        followUps: z.array(FollowUpV4).min(3).max(10).optional(),
        typing: PackageTypingV4.optional(),
      }),
    )
    .min(1)
    .max(5000),
}).superRefine(checkPackageV4);
export type TestPackageV4 = z.infer<typeof TestPackageV4>;

// ---- probe.json (shared: the SessionDO writes it, M5's probe_check reads it) --------------------------------------------------

export const PROBE_KEY = (orgId: string, sessionId: string): string =>
  `sessions/${orgId}/${sessionId}/probe.json`;
export const ProbeFileV1 = z.strictObject({
  v: z.literal(1),
  sessionId: Uuid,
  /** The session-wide number of the written answer the sentence comes from. */
  item: z.int().min(1).max(100),
  quote: z.string().min(1).max(200),
  /** sha256 of that answer's text in `final.json`, so a reader knows it compares with the right one. */
  answerSha256: Sha256Hex,
  state: z.enum(['answered', 'skipped', 'expired']),
  /** The last text; empty unless `answered`. */
  text: z.string().max(4000),
  offeredAt: z.iso.datetime(),
  endedAt: z.iso.datetime(),
});
export type ProbeFileV1 = z.infer<typeof ProbeFileV1>;
