// D1 org-endpoint contracts (specs/d1-demo-slice.md §6.2). The two cards and their rows live in contracts-d1-quality.ts (M5) and
// contracts-d1-integrity.ts (M4) and are only handed on here, under the names they always had.
// Rule 1: the two sides are defined independently in files of their own. Nothing here carries a combined number, and no schema
// object is shared between QualityCard, IntegrityCard, the rows and the quality-only list rows.
// Every object schema is strict: an unknown key fails.
import { z } from 'zod';
import { resultQuality } from './contracts-d1-quality.js';
import { pageCursor, pgTimeInRange } from './contracts-m2.js';
import { OrgRole } from './contracts-tenancy.js';

export { QualityCard, QualityCardRow } from './contracts-d1-quality.js';
export {
  IntegrityCard,
  IntegrityCardRow,
  IntegrityTimelineEntryRow,
} from './contracts-d1-integrity.js';

// Small factories, so each schema gets its own node and the two result sides never share one.
const uuid = () => z.uuid();
// M2-REV-12 (CF-R-2): only datetimes Postgres stores as timestamptz.
const time = () =>
  z.iso.datetime({ offset: true }).refine(pgTimeInRange, { message: 'time_out_of_range' });
const sha256 = () => z.string().regex(/^[0-9a-f]{64}$/);
const posInt = () => z.int().min(1);
const percent = () => z.int().min(0).max(100);

const TestVersionStatus = z.enum(['draft', 'published', 'retired']);
const InvitationStatus = z.enum([
  'created',
  'sent',
  'otp_verified',
  'started',
  'submitted',
  'expired',
  'revoked',
  'blocked_age',
  'withdrawn',
]);
const AssignableRole = z.enum(['org_owner', 'admin', 'recruiter', 'reviewer']);

/** `{ error: { code } }`, a constant lower-snake code; the body never echoes input (§6.2). */
export const ApiError = z.strictObject({
  error: z.strictObject({ code: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/) }),
});

// ---- Authoring ---------------------------------------------------------------------------------------------------

export const TestListResponse = z.strictObject({
  tests: z.array(
    z.strictObject({
      id: uuid(),
      name: z.string().min(1).max(200),
      status: TestVersionStatus,
      versionNo: posInt(),
      invitationCount: z.int().min(0),
      createdAt: time(),
    }),
  ),
});

/** The new test starts as a draft with `quality_cutoff = 40`; the cutoff is set through the draft update. */
export const CreateTestRequest = z.strictObject({
  name: z.string().min(1).max(200),
  durationMinutes: z.int().min(5).max(120).optional(),
  // Absent: the org's default workspace. A workspace-scoped recruiter names its own; RLS decides.
  workspaceId: z.uuid().optional(),
});

const mcqOptionsInput = () =>
  z
    .array(z.strictObject({ id: z.string().min(1).max(64), text: z.string().min(1).max(500) }))
    .min(2)
    .max(6);
const rubricInput = () =>
  z.strictObject({
    criteria: z
      .array(
        z
          .strictObject({
            id: z.string().min(1).max(64),
            label: z.string().min(1).max(200),
            maxPoints: z.int().min(1).max(100),
            anchors: z.array(z.string().min(1).max(100)).min(1).max(20),
            minHits: posInt(),
          })
          .refine((criterion) => criterion.minHits <= criterion.anchors.length, {
            message: 'minHits cannot exceed the number of anchors',
          }),
      )
      .min(1)
      .max(8),
  });
const uniqueIds = (rows: readonly { id: string }[]) =>
  new Set(rows.map((row) => row.id)).size === rows.length;
const rubricOk = (rubric: { criteria: readonly { id: string }[] }) => uniqueIds(rubric.criteria);
const mcqOk = (item: { options: readonly { id: string }[]; correctOptionId: string }) =>
  uniqueIds(item.options) && item.options.some((option) => option.id === item.correctOptionId);

const DraftMcqItem = z
  .strictObject({
    format: z.literal('mcq'),
    prompt: z.string().min(1).max(4000),
    options: mcqOptionsInput(),
    correctOptionId: z.string().min(1).max(64),
  })
  .refine(mcqOk, { message: 'option ids must be unique and the key must be one of them' });
const DraftWrittenItem = z.strictObject({
  format: z.literal('written'),
  prompt: z.string().min(1).max(4000),
  rubric: rubricInput().refine(rubricOk, { message: 'criterion ids must be unique' }),
});
const DraftItem = z.discriminatedUnion('format', [DraftMcqItem, DraftWrittenItem]);

/**
 * Replaces the draft's children. `qualityCutoff` is required (L-15): null, missing or out of range fails.
 * A half-written draft (no sections, empty sections) is valid; publish validates the content.
 */
export const UpdateTestDraftRequest = z
  .strictObject({
    name: z.string().min(1).max(200),
    durationMinutes: z.int().min(5).max(120),
    qualityCutoff: percent(),
    sections: z
      .array(
        z.strictObject({
          format: z.enum(['mcq', 'written']),
          name: z.string().min(1).max(120),
          weight: z.int().min(1).max(100),
          items: z.array(DraftItem).max(10),
        }),
      )
      .max(2),
  })
  .superRefine((draft, ctx) => {
    const formats = draft.sections.map((section) => section.format);
    if (new Set(formats).size !== formats.length) {
      ctx.addIssue({ code: 'custom', path: ['sections'], message: 'one section per format' });
    }
    draft.sections.forEach((section, s) => {
      section.items.forEach((item, i) => {
        if (item.format !== section.format) {
          ctx.addIssue({
            code: 'custom',
            path: ['sections', s, 'items', i, 'format'],
            message: 'item format differs from its section',
          });
        }
      });
    });
    if (draft.sections.reduce((n, section) => n + section.items.length, 0) > 10) {
      ctx.addIssue({ code: 'custom', path: ['sections'], message: 'at most 10 items' });
    }
  });
export type UpdateTestDraftRequest = z.infer<typeof UpdateTestDraftRequest>;

const detailMcqItem = () =>
  z
    .strictObject({
      id: uuid(),
      position: posInt(),
      format: z.literal('mcq'),
      prompt: z.string().min(1).max(4000),
      options: mcqOptionsInput(),
      correctOptionId: z.string().min(1).max(64),
    })
    .refine(mcqOk, { message: 'option ids must be unique and the key must be one of them' });
const detailWrittenItem = () =>
  z.strictObject({
    id: uuid(),
    position: posInt(),
    format: z.literal('written'),
    prompt: z.string().min(1).max(4000),
    rubric: rubricInput(),
  });

/** Org-side only (recruiter editor): it carries the answer key, so it is never built from or sent to the candidate path. */
export const TestDetailResponse = z.strictObject({
  test: z.strictObject({ id: uuid(), name: z.string().min(1).max(200), createdAt: time() }),
  version: z
    .strictObject({
      id: uuid(),
      versionNo: posInt(),
      status: TestVersionStatus,
      durationMinutes: z.int().min(1).max(120),
      qualityCutoff: percent(),
      publishedAt: time().nullable(),
      sections: z.array(
        z.strictObject({
          id: uuid(),
          position: posInt(),
          name: z.string().min(1).max(120),
          format: z.enum(['mcq', 'written']),
          weight: z.int().min(1).max(100),
          items: z
            .array(z.discriminatedUnion('format', [detailMcqItem(), detailWrittenItem()]))
            .max(10),
        }),
      ),
    })
    .refine((version) => (version.status === 'draft') === (version.publishedAt === null), {
      message: 'publishedAt is set exactly when the version is not a draft',
    }),
});

export const PublishTestRequest = z.strictObject({ testVersionId: uuid() });
export const PublishTestResponse = z.strictObject({
  testVersionId: uuid(),
  versionNo: posInt(),
  status: z.literal('published'),
  publishedAt: time(),
  contentSha256: sha256(),
  qualityCutoff: percent(),
});

// ---- Assignments and invitations -------------------------------------------------------------------------------

export const CreateAssignmentRequest = z.strictObject({
  membershipId: uuid(),
  asRole: AssignableRole,
});
export const AssignmentListResponse = z.strictObject({
  assignments: z.array(
    z.strictObject({
      id: uuid(),
      membershipId: uuid(),
      asRole: AssignableRole,
      displayName: z.string().min(1).max(120),
      createdAt: time(),
    }),
  ),
});

/** Synthetic-only contact (D1-1). The inviter's age answer is required but may be null ("not sure"). */
export const CreateInvitationRequest = z.strictObject({
  contactEmail: z.string().regex(/^[a-z0-9._+-]{1,64}@example\.test$/),
  adultConfirmedByInviter: z.boolean().nullable(),
});
/** `inviteUrl` is returned once, here only; a `blocked_age` invitation has none (rule 9). */
export const CreateInvitationResponse = z
  .strictObject({
    invitationId: uuid(),
    label: z.string().regex(/^Candidate [1-9][0-9]{0,8}$/),
    status: InvitationStatus,
    inviteUrl: z.url().nullable(),
  })
  .refine((res) => (res.status === 'blocked_age') === (res.inviteUrl === null), {
    message: 'a blocked invitation has no link and every other one has',
  });
/** No contact field of any kind. */
export const InvitationListResponse = z.strictObject({
  invitations: z.array(
    z.strictObject({
      id: uuid(),
      label: z.string().regex(/^Candidate [1-9][0-9]{0,8}$/),
      status: InvitationStatus,
      createdAt: time(),
      expiresAt: time(),
      // M3b W2-5: when the candidate withdrew, for staff; null otherwise. The status is not changed by it.
      withdrawnAt: time().nullable(),
    }),
  ),
});

// ---- Results and review queue: Answer Quality only (rule 1) -----------------------------------------------------

const resultRowShape = () => ({
  reportId: uuid(),
  label: z.string().regex(/^Candidate [1-9][0-9]{0,8}$/),
  submittedAt: time(),
  // M3b W1-12: when the candidate withdrew, for staff; null otherwise (RLS shows a reviewer none). Never a rejection,
  // a reason or a filter (rules 1 and 2).
  withdrawnAt: time().nullable(),
  quality: resultQuality(),
});

/** One result: quality only. `belowCutoff` is a boolean, never null. There is no integrity field. */
export const ResultRow = z.strictObject(resultRowShape());
/**
 * M2 pages (R5-31, R5-44, R5-64 g): `nextCursor` is the opaque keyset cursor of the next page, null on the last. It is
 * required (DB-9, Wave 2 merge): a response without it is invalid, never a silent last page (rule 6). The results list is
 * ordered score first (score desc, pending last, then newest submit, then report id; rule 6), the queue by newest
 * submit then report id; neither order is chosen by the caller.
 */
export const ResultsListResponse = z.strictObject({
  cutoff: percent(),
  rows: z.array(ResultRow),
  nextCursor: pageCursor().nullable(),
});
/** Same row shape plus the test it belongs to. */
export const ReviewQueueResponse = z.strictObject({
  reports: z.array(
    z.strictObject({
      ...resultRowShape(),
      testId: uuid(),
      testName: z.string().min(1).max(200),
    }),
  ),
  nextCursor: pageCursor().nullable(),
});
/** The queries of the two lists: the M2 PageQuery shape (an optional cursor; no page size, sort or filter). */
export const ResultsListQuery = z.strictObject({ cursor: pageCursor().optional() });
export const ReviewQueueQuery = z.strictObject({ cursor: pageCursor().optional() });

// ---- Report metadata (no card, no band, no score) ---------------------------------------------------------------

export const ReportMetaResponse = z.strictObject({
  report: z.strictObject({
    id: uuid(),
    label: z.string().regex(/^Candidate [1-9][0-9]{0,8}$/),
    testName: z.string().min(1).max(200),
    testVersion: posInt(),
    submittedAt: time(),
    withdrawnAt: time().nullable(),
    receiptRefPrefix: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{1,8}$/),
    noticeHashPrefix: z.string().regex(/^[0-9a-f]{1,64}$/),
  }),
  versions: z.strictObject({
    quality: z
      .strictObject({
        rubricVersion: z.string().min(1).max(64),
        scoringVersion: z.string().min(1).max(64),
      })
      .nullable(),
    integrity: z.strictObject({ rulesetVersion: z.string().min(1).max(64) }),
  }),
});

// ---- Media link and demo outbox ---------------------------------------------------------------------------------

/** The R2 key is never returned; the link is single use and expires within 5 minutes (rule 8). */
export const MediaLinkResponse = z.strictObject({
  url: z.url(),
  expiresAt: time(),
  watermark: z.strictObject({
    viewerRole: OrgRole,
    org: z.string().min(1).max(200),
    issuedAt: time(),
  }),
});

/** Non-production builds only. Recipients are not listed (the label stands in). */
export const OutboxListResponse = z.strictObject({
  entries: z.array(
    z.strictObject({
      id: uuid(),
      createdAt: time(),
      // Messaging v2 purposes (M2 R5-22; build-notes 2026-10-31, B1 first reviews, decision a).
      // M3b: the candidate's extra-time news and the staff's reminder about a waiting request.
      kind: z.enum([
        'invite',
        'otp',
        'reminder',
        'reschedule',
        'extra_time',
        'extra_time_reminder',
      ]),
      candidateLabel: z.string().regex(/^Candidate [1-9][0-9]{0,8}$/),
      bodyText: z.string().max(5000),
    }),
  ),
});

// ---- Inferred types for the exported schemas that had none -----------------------------------------------------------

export type ApiError = z.infer<typeof ApiError>;
export type TestListResponse = z.infer<typeof TestListResponse>;
export type CreateTestRequest = z.infer<typeof CreateTestRequest>;
export type TestDetailResponse = z.infer<typeof TestDetailResponse>;
export type PublishTestRequest = z.infer<typeof PublishTestRequest>;
export type PublishTestResponse = z.infer<typeof PublishTestResponse>;
export type CreateAssignmentRequest = z.infer<typeof CreateAssignmentRequest>;
export type AssignmentListResponse = z.infer<typeof AssignmentListResponse>;
export type CreateInvitationRequest = z.infer<typeof CreateInvitationRequest>;
export type CreateInvitationResponse = z.infer<typeof CreateInvitationResponse>;
export type InvitationListResponse = z.infer<typeof InvitationListResponse>;
export type ResultRow = z.infer<typeof ResultRow>;
export type ResultsListResponse = z.infer<typeof ResultsListResponse>;
export type ReviewQueueResponse = z.infer<typeof ReviewQueueResponse>;
export type ResultsListQuery = z.infer<typeof ResultsListQuery>;
export type ReviewQueueQuery = z.infer<typeof ReviewQueueQuery>;
export type ReportMetaResponse = z.infer<typeof ReportMetaResponse>;
export type MediaLinkResponse = z.infer<typeof MediaLinkResponse>;
export type OutboxListResponse = z.infer<typeof OutboxListResponse>;
