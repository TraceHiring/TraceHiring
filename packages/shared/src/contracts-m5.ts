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

// ---- Text and small parts ---------------------------------------------------------------------------------------------

/** Text Postgres can store: no U+0000 and no lone UTF-16 surrogate (as contracts-m1.ts). */
const text = (min: number, max: number) =>
  z
    .string()
    .min(min)
    .max(max)
    .refine(
      (s) =>
        !s.includes('\u0000') &&
        !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s),
      { message: 'unstorable_text' },
    )
    .refine((s) => min === 0 || s.trim().length > 0, { message: 'blank_text' });
const time = () => z.iso.datetime({ offset: true });
const permille = () => z.int().min(0).max(1000);

// ---- Rubrics (M5-18; rubric_versions.criteria) --------------------------------------------------------------------------

export const RUBRIC_LIMITS = Object.freeze({
  criteria: 8,
  levels: Object.freeze({ min: 2, max: 5 }),
  examples: 3,
  keywords: 20,
  points: 100,
  /** rubric_criteria_valid: octets of the stored jsonb text. */
  storedBytes: 16_384,
} as const);

/** One criterion of a v2 rubric. Its most points are those of its last level. */
export const RubricCriterionV2 = z
  .strictObject({
    id: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
    label: text(1, 200),
    /** From the weakest (0 points) to the strongest. */
    levels: z
      .array(
        z.strictObject({ points: z.int().min(0).max(RUBRIC_LIMITS.points), text: text(1, 300) }),
      )
      .min(RUBRIC_LIMITS.levels.min)
      .max(RUBRIC_LIMITS.levels.max),
    /** Short answers, each with the points it deserves. Shown to the grader, never to a candidate. */
    examples: z
      .array(
        z.strictObject({ points: z.int().min(0).max(RUBRIC_LIMITS.points), text: text(1, 500) }),
      )
      .max(RUBRIC_LIMITS.examples),
    /** Read by the mock only (`mock-2`). Each needs a letter or a digit, or it could never be found. */
    keywords: z
      .array(text(1, 100).regex(/[\p{L}\p{N}]/u))
      .max(RUBRIC_LIMITS.keywords)
      .optional(),
  })
  .superRefine((c, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (c.levels[0]?.points !== 0) issue('levels', 'the first level has 0 points');
    if (c.levels.some((level, i) => i > 0 && level.points <= (c.levels[i - 1]?.points ?? 0))) {
      issue('levels', 'each level has more points than the one before');
    }
    const max = c.levels.at(-1)?.points ?? 0;
    if (c.examples.some((e) => e.points > max))
      issue('examples', 'more points than the last level');
  });
export type RubricCriterionV2 = z.infer<typeof RubricCriterionV2>;

/** The criteria of a v2 rubric, as `rubric_versions.criteria` stores them. A v1 rubric has `anchors` instead of `levels`. */
export const RubricV2 = z
  .array(RubricCriterionV2)
  .min(1)
  .max(RUBRIC_LIMITS.criteria)
  .refine((rows) => new Set(rows.map((c) => c.id)).size === rows.length, {
    message: 'one row per criterion id',
  })
  // Postgres counts the octets of its own text of the jsonb, which this indented text always exceeds a little.
  .refine(
    (rows) =>
      new TextEncoder().encode(JSON.stringify(rows, null, 1)).length <= RUBRIC_LIMITS.storedBytes,
    { message: 'rubric_too_long' },
  );
export type RubricV2 = z.infer<typeof RubricV2>;

export const RubricKey = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
export const RubricStatus = z.enum(['draft', 'approved']);
export type RubricStatus = z.infer<typeof RubricStatus>;

/** `POST …/bank/rubrics` (A5-9). A key that exists gets its next version. */
export const RubricCreateRequest = z.strictObject({ rubricKey: RubricKey, criteria: RubricV2 });
export type RubricCreateRequest = z.infer<typeof RubricCreateRequest>;
/** `PUT …/bank/rubrics/:id`: a draft only. */
export const RubricUpdateRequest = z.strictObject({ criteria: RubricV2 });
export type RubricUpdateRequest = z.infer<typeof RubricUpdateRequest>;
/** `POST …/bank/rubrics/:id/review`: by another person than the author. There is no refusal: a draft stays a draft. */
export const RubricReviewRequest = z.strictObject({ approve: z.literal(true) });
export type RubricReviewRequest = z.infer<typeof RubricReviewRequest>;

const rubricSummary = () => ({
  rubricVersionId: Uuid,
  rubricKey: RubricKey,
  versionNo: z.int().min(1),
  status: RubricStatus,
  /** Whether a question may use it once it is approved (private.rubric_gradable). */
  gradable: z.boolean(),
  createdAt: time(),
});
export const RubricSummary = z.strictObject(rubricSummary());
export type RubricSummary = z.infer<typeof RubricSummary>;
export const RubricListResponse = z.strictObject({
  rubrics: z.array(RubricSummary),
  nextCursor: z.string().min(1).max(256).nullable(),
});
export type RubricListResponse = z.infer<typeof RubricListResponse>;
export const RubricDetail = z
  .strictObject({
    ...rubricSummary(),
    /** null for a rubric from before M5, which has no levels. */
    criteria: RubricV2.nullable(),
    createdBy: Uuid.nullable(),
    approvedBy: Uuid.nullable(),
    approvedAt: time().nullable(),
  })
  .refine((r) => (r.approvedBy === null) === (r.approvedAt === null), {
    message: 'approvedBy and approvedAt come together',
  })
  // A row from before M5 is approved without a name.
  .refine((r) => r.status === 'approved' || r.approvedBy === null, {
    message: 'nobody has approved a draft',
  });
export type RubricDetail = z.infer<typeof RubricDetail>;

// ---- Typing and follow-up questions (M5-17, B-7; item_versions) -----------------------------------------------------------

/** private.typing_benchmark_valid. At `floorWpm` a person gets 0 points, at `targetWpm` 100. */
export const TypingBenchmark = z
  .strictObject({
    floorWpm: z.int().min(0).max(200),
    targetWpm: z.int().min(1).max(300),
    minAccuracyPermille: z.int().min(1).max(1000),
  })
  .refine((b) => b.floorWpm < b.targetWpm, { message: 'the floor lies below the target' });
export type TypingBenchmark = z.infer<typeof TypingBenchmark>;

/** The item_versions CHECKs, and a starting value for both beta roles (F-M5-6: no researched norm). */
export const TYPING_ITEM_LIMITS = Object.freeze({
  stemMax: 2000,
  passage: Object.freeze({ min: 200, max: 1500 }),
  seconds: Object.freeze({ min: 60, max: 300, default: 120 }),
  benchmark: Object.freeze({ floorWpm: 15, targetWpm: 35, minAccuracyPermille: 900 }),
} as const);
export const typingContent = () => ({
  passage: text(TYPING_ITEM_LIMITS.passage.min, TYPING_ITEM_LIMITS.passage.max),
  seconds: z.int().min(TYPING_ITEM_LIMITS.seconds.min).max(TYPING_ITEM_LIMITS.seconds.max),
  benchmark: TypingBenchmark,
});

/** private.follow_ups_valid: recorded for people, neither transcribed nor scored (M4-28). */
export const FollowUps = z.array(text(1, 300)).min(3).max(10);
export type FollowUps = z.infer<typeof FollowUps>;

/** The numbers of one typing item, in graphemes and whole numbers (§4.6); `item_scores.detail` keeps them. */
export const TypingResult = z.strictObject({
  score: z.int().min(0).max(100),
  typed: z.int().min(0),
  correct: z.int().min(0),
  wrong: z.int().min(0),
  missing: z.int().min(0),
  extra: z.int().min(0),
  /** The time that counts: at least 30 s. */
  countedMs: z.int().min(30_000),
  grossWpmHundredths: z.int().min(0),
  netWpmHundredths: z.int().min(0),
  accuracyPermille: permille(),
});
export type TypingResult = z.infer<typeof TypingResult>;

// ---- Grader configuration (M5-7; quality.grader_configs) --------------------------------------------------------------------

const Effort = z.enum(['low', 'medium', 'high']);
const pricePerMillion = () =>
  z.strictObject({ inputPaise: z.int().min(0), outputPaise: z.int().min(0) });
/** What grades: pass 1 with `first`; passes 2 and 3 and every escalation with `escalation`. A row never changes. */
export const GraderConfig = z
  .strictObject({
    id: Uuid,
    kind: z.enum(['mock', 'bedrock']),
    first: z.strictObject({ modelId: z.string().min(1).max(64), effort: Effort }),
    escalation: z.strictObject({ modelId: z.string().min(1).max(64), effort: Effort }),
    promptVersion: z.string().min(1).max(64),
    adapterVersion: z.string().min(1).max(64),
    /** For the spend alarm only (A5-15). */
    prices: z.strictObject({ first: pricePerMillion(), escalation: pricePerMillion() }),
  })
  // The founder allows the India profile and nothing else (F-M5-1).
  .refine(
    (c) =>
      [c.first, c.escalation].every(
        (m) => m.modelId.startsWith('in.anthropic.') === (c.kind === 'bedrock'),
      ),
    { message: 'a real config names models of the India profile, a mock none' },
  );
export type GraderConfig = z.infer<typeof GraderConfig>;

// ---- What staff sees besides the card (public.speaking_cards) -----------------------------------------------------------------

/** Hidden until it is validated against human raters (F-M5-3); it is no input of any score. */
export const SpeakingCard = z.strictObject({
  level: z.enum(['below_a2', 'a2', 'b1', 'b2', 'c1_plus']),
  subScores: z.strictObject({
    fluency: z.int().min(0).max(100),
    grammar: z.int().min(0).max(100),
    range: z.int().min(0).max(100),
    coherence: z.int().min(0).max(100),
  }),
  speechMs: z.int().min(30_000),
  version: z.string().min(1).max(64),
});
export type SpeakingCard = z.infer<typeof SpeakingCard>;
