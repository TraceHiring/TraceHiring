// M3b candidate wire contracts (specs/m3b-candidate-experience.md §6 and §1.10). Leaf schemas: contracts-candidate.ts builds
// its views, mirrors and package v3 from them. Every object is strict. Nothing here can carry a score, a band, a flag,
// an outcome, another person's data, or (outside the declare request) which accommodation was asked for (rules 1, 5, 7).
import { z } from 'zod';
import { DEVICE_TIER_POLICY_V1 } from './device-policy.js';
import { fitsNotice } from './notice-field.js';
import { VOICE_MIMES, VOICE_POLICY_V1, voiceChunksMax, type VoiceMime } from './voice-policy.js';

const Uuid = z.uuid();
const Time = z.iso.datetime();
const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
const Position = z.int().min(1);
const Tally = z.int().min(0);
const Jws = z
  .string()
  .max(2048)
  .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
const Seconds = z.int().min(0).max(7200);

export const Language = z.enum(['en', 'hi']);
export type Language = z.infer<typeof Language>;

// ---- Accommodations and extra time (B-7 to B-12, F-M3b-2) ----------------------------------------------------------

export const AccommodationKind = z.enum([
  'assistive_input',
  'screen_reader',
  'no_camera',
  'no_voice',
]);
export type AccommodationKind = z.infer<typeof AccommodationKind>;

/** What the edge, the DO and the candidate's own app know: never the kinds (B-10, SEC2-8). */
export const AccommodationFlags = z.strictObject({
  applied: z.boolean(),
  cameraOff: z.boolean(),
  micMonitoringOff: z.boolean(),
});
export type AccommodationFlags = z.infer<typeof AccommodationFlags>;
export const NO_ACCOMMODATION: AccommodationFlags = Object.freeze({
  applied: false,
  cameraOff: false,
  micMonitoringOff: false,
});
/**
 * What the edge alone keeps (M4-30, A4-13): also whether the candidate types with a help. It goes to no page and into no answer of
 * the api, whose schemas are strict and have three keys. Absent reads as false: a declaration of before M4.
 */
export const EdgeAccommodationFlags = AccommodationFlags.extend({
  inputAssist: z.boolean().optional(),
});
export type EdgeAccommodationFlags = z.infer<typeof EdgeAccommodationFlags>;
export const edgeAccommodationFlags = (
  kinds: readonly AccommodationKind[],
): EdgeAccommodationFlags => ({
  ...accommodationFlags(kinds),
  inputAssist: kinds.includes('assistive_input') || kinds.includes('screen_reader'),
});
/** What a page may be told of them: its own three. */
export const pageFlags = ({
  applied,
  cameraOff,
  micMonitoringOff,
}: EdgeAccommodationFlags): AccommodationFlags => ({ applied, cameraOff, micMonitoringOff });

/** Here, and one step further in `edgeAccommodationFlags`, kinds become flags; nowhere else. */
export const accommodationFlags = (kinds: readonly AccommodationKind[]): AccommodationFlags => ({
  applied: kinds.length > 0,
  cameraOff: kinds.includes('no_camera'),
  micMonitoringOff: kinds.includes('no_voice'),
});

const DeclaredPayload = /^1\|([01]{4})\|(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)$/;
/**
 * The text that is encrypted into `accommodations.payload_ct` (B-10): one 0 or 1 per kind and the time. Always 31 characters,
 * because a ciphertext shows the length of what it hides and a list of names would give the kinds away.
 */
export const encodeDeclaration = (kinds: readonly AccommodationKind[], declaredAt: Date): string =>
  `1|${AccommodationKind.options.map((k) => (kinds.includes(k) ? 1 : 0)).join('')}|${declaredAt.toISOString()}`;
export const decodeDeclaration = (
  payload: string,
): { kinds: AccommodationKind[]; declaredAt: string } | null => {
  const [, bits, declaredAt] = DeclaredPayload.exec(payload) ?? [];
  if (bits === undefined || declaredAt === undefined) return null;
  return { kinds: AccommodationKind.options.filter((_k, i) => bits[i] === '1'), declaredAt };
};

export const ExtraTimePct = z.union([z.literal(25), z.literal(50), z.literal(75), z.literal(100)]);
export type ExtraTimePct = z.infer<typeof ExtraTimePct>;
export const ExtraTimeStatus = z.enum([
  'auto_approved',
  'pending',
  'approved',
  'denied',
  'expired',
]);
export type ExtraTimeStatus = z.infer<typeof ExtraTimeStatus>;
const GrantedPct = z.int().min(0).max(100);

/** The candidate's own request. `grantedPct` is null exactly while it is pending. */
export const ExtraTimeState = z
  .strictObject({
    status: ExtraTimeStatus,
    requestedPct: ExtraTimePct,
    grantedPct: GrantedPct.nullable(),
    decisionDueAt: Time.nullable(),
  })
  .refine((x) => (x.status === 'pending') === (x.grantedPct === null), {
    message: 'a decided request names what was granted',
  });
export type ExtraTimeState = z.infer<typeof ExtraTimeState>;

/**
 * POST /v1/lobby/accommodations: once per invitation; the same `declarationId` again changes nothing. A pending request
 * becomes "start now" on its own route (ExtraTimeStartNowRes).
 */
export const AccommodationsReq = z.strictObject({
  declarationId: Uuid,
  kinds: z
    .array(AccommodationKind)
    .max(4)
    .refine((kinds) => new Set(kinds).size === kinds.length, { message: 'each kind once' }),
  extraTime: z.strictObject({ pct: ExtraTimePct, choice: z.enum(['ask', 'start_now']) }).nullable(),
});
export type AccommodationsReq = z.infer<typeof AccommodationsReq>;
export const AccommodationsRes = z.strictObject({
  extraTime: ExtraTimeState.nullable(),
  flags: AccommodationFlags,
  /**
   * The automatic maximum that was fixed with the request: it holds from here on, whatever the login said (RE6-2). Absent without a
   * request, and in an older answer.
   */
  extraTimeAutoMaxPct: z.int().min(0).max(25).optional(),
});
export type AccommodationsRes = z.infer<typeof AccommodationsRes>;
/** POST /v1/lobby/extra-time/start-now: the candidate takes the automatic amount instead of waiting (W0-12). */
export const ExtraTimeStartNowRes = z.strictObject({ extraTime: ExtraTimeState });
export type ExtraTimeStartNowRes = z.infer<typeof ExtraTimeStartNowRes>;

/**
 * The employer's own support address and number for the help panel (B-25, W0-21): on every screen after the one-time code.
 * Before it, a link holder is nobody we know, and the panel shows the questions and Trace's own line only.
 */
export const SupportContact = z.strictObject({
  email: z.string().max(254).nullable(),
  whatsapp: z
    .string()
    .regex(/^\+[1-9][0-9]{7,14}$/)
    .nullable(),
});
export type SupportContact = z.infer<typeof SupportContact>;

/** What the lobby screens need after an OTP, also after a reload (B-43): the candidate's own data only. */
export const LobbyContext = z.strictObject({
  /** Which probes the device check runs (B-6): a voice section exists; the test uses the microphone at all. */
  uses: z.strictObject({ voice: z.boolean(), microphone: z.boolean() }),
  /** When the link stops working (E15): a decision on extra time may come later. Absent in an older answer. */
  invitationEndsAt: Time.optional(),
  extraTimeAutoMaxPct: z.int().min(0).max(25),
  accommodationsDeclared: z.boolean(),
  extraTime: ExtraTimeState.nullable(),
  /** Null once a first start pinned them and the lobby record let them go: the session's view has them then. */
  flags: AccommodationFlags.nullable(),
  support: SupportContact,
  /**
   * M4 (A4-37): the test has a warm-up and it can still be done. Left out for a test of bundle b1. The app's own step, not a
   * `LobbyNext`; `warmup/begin` has the last word.
   */
  warmup: z.boolean().optional(),
  /** M4 (A4-38): under which name the browser tag of this drive is kept; null or absent: make no tag. Names no drive. */
  tagScope: Sha256Hex.nullable().optional(),
});
export type LobbyContext = z.infer<typeof LobbyContext>;

// ---- Device check (B-6, B-36) --------------------------------------------------------------------------------------

export const InputMethod = z.enum(['keyboard', 'ime', 'touch', 'unknown']);
/**
 * Client-reported context (T3, B-40). No user-agent string, device id, label or address fits, and nothing worked out from a
 * camera frame: the low-light advice stays on the device (W0-26; the notice says the rest of the camera does).
 */
export const DeviceCheckSummary = z.strictObject({
  policyId: z.literal(DEVICE_TIER_POLICY_V1.id),
  tier: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal('unknown')]),
  inputMethod: InputMethod,
  browser: z.strictObject({
    family: z.enum(['chrome', 'edge', 'firefox', 'safari', 'samsung', 'opera', 'other']),
    major: z.int().min(0).max(9999).nullable(),
  }),
  cameraAvailable: z.boolean().nullable(),
  micAvailable: z.boolean().nullable(),
  network: z.enum(['slow', 'ok', 'fast', 'unknown']),
});
export type DeviceCheckSummary = z.infer<typeof DeviceCheckSummary>;
/** What a start without a device check sends (B-43): a reload, or a second tab. */
export const DEVICE_CHECK_UNKNOWN: DeviceCheckSummary = Object.freeze({
  policyId: DEVICE_TIER_POLICY_V1.id,
  tier: 'unknown',
  inputMethod: 'unknown',
  browser: Object.freeze({ family: 'other', major: null }),
  cameraAvailable: null,
  micAvailable: null,
  network: 'unknown',
});

// ---- Voice (B-15 to B-21) --------------------------------------------------------------------------------------------

const Attempt = z.int().min(1).max(VOICE_POLICY_V1.attemptsMax);
export const VoiceMimeType = z.enum(VOICE_MIMES as [VoiceMime, ...VoiceMime[]]);
export const VoiceFailure = z.enum(['no_audio', 'corrupt', 'incomplete', 'interrupted']);
export type VoiceFailure = z.infer<typeof VoiceFailure>;
/** The failures the DO can see itself, and so the only reasons for a retake (B-17). */
export const RetakeReason = VoiceFailure.exclude(['incomplete']);
export type RetakeReason = z.infer<typeof RetakeReason>;
/** `max_answer_seconds` never exceeds 300 (§5.2). */
const CHUNKS_MAX = voiceChunksMax(300);
const AnswerMs = z.int().min(0).max(301_000);

export const VoiceChunkRes = z.strictObject({
  chunk: Tally.max(CHUNKS_MAX - 1),
  received: z.literal(true),
});
export type VoiceChunkRes = z.infer<typeof VoiceChunkRes>;

/** One voice attempt as the candidate's own view shows it. */
export const VoiceView = z.strictObject({
  position: Position,
  attempt: Attempt,
  state: z.enum(['open', 'recorded', 'complete', 'incomplete', 'skipped']),
  retakeOffered: z.boolean(),
});
export type VoiceView = z.infer<typeof VoiceView>;

/**
 * One voice attempt in a mirror message (§3.4). Metadata only: the audio is in R2 under `r2Key` (voiceObjectKey). `position`
 * counts over the whole test, as in `served[]`; the jobs find the row through the same map as for `served[]` (W0-20).
 */
export const VoiceMirror = z
  .strictObject({
    sectionId: Uuid,
    position: Position,
    attempt: Attempt,
    /** M4 (A4-7): the recording answers the follow-up question of this attempt. Absent: the answer itself. */
    part: z.literal('follow_up').optional(),
    /** Which of the item's follow-up questions was asked (`follow_ups[].no`), so that a listener knows the question. */
    followUpNo: z.int().min(1).max(10).optional(),
    itemVersionId: Uuid,
    /** Null when nothing was stored: no first chunk ever came. */
    r2Key: z.string().max(400).nullable(),
    sha256: Sha256Hex.nullable(),
    bytes: Tally.max(VOICE_POLICY_V1.assembledMaxBytes),
    durationMs: Tally,
    mime: VoiceMimeType,
    complete: z.boolean(),
    failure: VoiceFailure.nullable(),
    prepUsedMs: Tally.nullable(),
    ttfsMs: Tally.nullable(),
    durationUnverified: z.boolean(),
    overLength: z.boolean(),
    firstChunkAt: Time.nullable(),
    lastChunkAt: Time.nullable(),
    chunksAfterEnd: Tally,
  })
  .refine(
    (v) =>
      (v.r2Key === null) === (v.sha256 === null) && (v.r2Key === null ? !v.complete : v.bytes >= 1),
    { message: 'a stored recording has a key, a hash and at least one byte' },
  );
export type VoiceMirror = z.infer<typeof VoiceMirror>;

// ---- Events (§6). The envelope `seq`, `t` is the caller's: the wire event and the evidence line share the shapes ------

const ServeNonce = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
export const DiaryKind = z.enum(['someone_entered', 'power_or_network', 'stepped_away']);
export type DiaryKind = z.infer<typeof DiaryKind>;
export const NudgeKey = z.enum(['fullscreen_exit']);
/** Bundle b2 (M4 §6.2). A nudge still needs its signal in the package (W0-25, A4-3). */
export const NudgeKeyV4 = z.enum([
  ...NudgeKey.options,
  'tab_hidden',
  'camera_blocked',
  'second_screen',
  'paste_blocked',
]);
export type NudgeKeyV4 = z.infer<typeof NudgeKeyV4>;
const NudgeNo = z.int().min(1).max(3);
export const SCRATCH_MAX_CHARS = 10_000;

/**
 * The kinds that have a line in `events.ndjson`. `serve` is what stands there for the item's serve nonce, `why` a skip's reason:
 * on the wire only. The line leaves it out, because "accommodation" would name the no-voice one to whoever reads the file
 * (W0-19, B-10); so the leaf does not attest it either.
 */
export const m3bLineVariants = <
  E extends z.ZodRawShape,
  S extends z.ZodRawShape,
  W extends z.ZodRawShape,
  N extends z.ZodType,
  P extends z.ZodRawShape = Record<never, never>,
  R extends z.ZodRawShape = Record<never, never>,
>(
  envelope: E,
  serve: S,
  why: W,
  nudgeKey: N,
  /** M4: what names the recording of a follow-up question, and (on the wire only) which recording of the page it is. */
  part: P = {} as P,
  recording: R = {} as R,
) =>
  [
    z.strictObject({
      ...envelope,
      ...serve,
      ...part,
      ...recording,
      kind: z.literal('voice.start'),
      item: Position,
      attempt: Attempt,
      mime: VoiceMimeType,
    }),
    z.strictObject({
      ...envelope,
      ...part,
      kind: z.literal('voice.fail'),
      item: Position,
      attempt: Attempt,
      reason: z.enum(['mic_denied', 'track_ended', 'recorder_error']),
    }),
    z.strictObject({
      ...envelope,
      ...serve,
      ...why,
      kind: z.literal('voice.skip'),
      item: Position,
    }),
    z.strictObject({ ...envelope, kind: z.literal('diary.entry'), entry: DiaryKind }),
    z.strictObject({ ...envelope, kind: z.literal('help.open') }),
    z.strictObject({ ...envelope, kind: z.literal('help.close') }),
    z.strictObject({
      ...envelope,
      kind: z.literal('nudge.shown'),
      nudgeNo: NudgeNo,
      key: nudgeKey,
    }),
    z.strictObject({ ...envelope, kind: z.literal('nudge.corrected'), nudgeNo: NudgeNo }),
  ] as const;

const storable = (s: string): boolean =>
  !s.includes('\u0000') &&
  !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
const Envelope = { seq: Position, t: z.int().min(0) };
/**
 * Every M3b event a client sends, for the nudges and the ways to find the first word that a session knows. The scratchpad and
 * the recording's manifest have no evidence line, like answers.
 */
export const m3bEventsWith = <
  N extends z.ZodType,
  O extends z.ZodType,
  P extends z.ZodRawShape = Record<never, never>,
  R extends z.ZodRawShape = Record<never, never>,
>(
  nudgeKey: N,
  onsetMethod: O,
  part: P = {} as P,
  recording: R = {} as R,
) =>
  [
    ...m3bLineVariants(
      Envelope,
      { n: ServeNonce },
      { reason: z.enum(['accommodation', 'mic_unavailable']) },
      nudgeKey,
      part,
      recording,
    ),
    z.strictObject({
      ...Envelope,
      ...part,
      kind: z.literal('answer.voice'),
      item: Position,
      n: ServeNonce,
      attempt: Attempt,
      bytes: Tally.max(VOICE_POLICY_V1.assembledMaxBytes),
      durationMs: AnswerMs,
      mime: VoiceMimeType,
      /** One hash per chunk, in order: the manifest binds the audio (SEC2-1). */
      chunkSha256: z.array(Sha256Hex).min(1).max(CHUNKS_MAX),
      endedBy: z.enum(['stop', 'max', 'pause', 'failure', 'deadline']),
      prepUsedMs: z.int().min(0).max(7_200_000),
      ttfsMs: AnswerMs.nullable(),
      onsetMethod,
    }),
    z.strictObject({
      ...Envelope,
      kind: z.literal('scratch.text'),
      p: Tally.max(SCRATCH_MAX_CHARS),
      d: Tally.max(SCRATCH_MAX_CHARS),
      i: z.string().max(SCRATCH_MAX_CHARS).refine(storable, { message: 'unstorable_text' }),
    }),
  ] as const;
export const m3bEventVariants = m3bEventsWith(NudgeKey, z.literal('energy-v1'));

export const DiaryMirror = z.strictObject({
  seq: Position,
  kind: DiaryKind,
  occurredAt: Time,
});
export const NudgeMirror = z.strictObject({
  nudgeNo: NudgeNo,
  key: NudgeKeyV4, // the jobs read all five before an edge sends them
  shownAt: Time,
  /** When full screen came back (`nudge.corrected`). */
  endedAt: Time.nullable(),
});

// ---- Withdrawal (B-27) and the status page (B-29) ---------------------------------------------------------------------

export const WithdrawReq = z.strictObject({ confirm: z.literal('withdraw') });
export type WithdrawReq = z.infer<typeof WithdrawReq>;
/** `pending`: recorded at the edge, the database follows (SR3-6). */
export const WithdrawRes = z.strictObject({
  state: z.literal('withdrawn'),
  pending: z.boolean(),
});
export type WithdrawRes = z.infer<typeof WithdrawRes>;

/** GET /v1/portal/status: the candidate's own test in plain facts. No score, band, flag, reviewer or outcome (rules 1, 2, 5). */
export const PortalStatusRes = z.strictObject({
  title: z.string().min(1).max(200),
  progress: z.enum(['not_started', 'in_progress', 'submitted', 'on_hold', 'withdrawn', 'closed']),
  consentLanguage: Language,
  submittedAt: Time.nullable(),
  receiptRef: z
    .string()
    .regex(/^[0-9A-HJKMNP-TV-Z]{8}$/)
    .nullable(),
  reportDueAt: Time.nullable(),
  extraTime: ExtraTimeState.nullable(),
  support: SupportContact,
  withdrawal: z
    .strictObject({ status: z.enum(['recorded', 'processing', 'done']), requestedAt: Time })
    .nullable(),
  /** What is stored of this candidate; null while nobody can say it yet (the test runs, or api has not heard of its end). */
  media: z
    .strictObject({
      startPhoto: z.boolean(),
      voiceAnswers: z
        .array(
          z.strictObject({
            /** Which of the test's voice questions, from 1; both attempts of one question share it. */
            number: Position,
            attempt: Attempt,
            durationMs: Tally,
            complete: z.boolean(),
          }),
        )
        .max(200),
    })
    .nullable(),
});
export type PortalStatusRes = z.infer<typeof PortalStatusRes>;

// ---- CandidateRpc additions (edge -> services/api; merged into CandidateRpcSchemas) ----------------------

const Ciphertext = z
  .string()
  .max(2048)
  .regex(/^v1\.[0-9]+\.[A-Za-z0-9_-]+$/);
export const M3bRpcSchemas = {
  /** The api's candidate module encrypts the kinds; the gateway behind it gets `AccommodationDeclareGatewayIn` only. */
  accommodationDeclare: {
    in: AccommodationsReq.extend({ lobbyToken: Jws }),
    /** `flags` is null for a declaration that was stored before: nobody can read its kinds, so the edge answers its record's. */
    out: AccommodationsRes.extend({ flags: AccommodationFlags.nullable() }),
  },
  extraTimeStartNow: { in: z.strictObject({ lobbyToken: Jws }), out: ExtraTimeStartNowRes },
  consentWithdraw: {
    in: z.strictObject({ token: Jws, confirm: z.literal('withdraw') }),
    out: z.strictObject({ state: z.literal('withdrawn') }),
  },
  statusGet: { in: z.strictObject({ portalToken: Jws }), out: PortalStatusRes },
} as const;

export const AccommodationDeclareGatewayIn = z.strictObject({
  lobbyToken: Jws,
  declarationId: Uuid,
  payloadCt: Ciphertext,
  keyVersion: z.int().min(1),
  extraTime: AccommodationsReq.shape.extraTime,
});
export type AccommodationDeclareGatewayIn = z.infer<typeof AccommodationDeclareGatewayIn>;

/** What a session start gains (edge internal): api's numbers from the database, the edge's flags, the client's summary. */
export const SessionStartExtras = z.strictObject({
  grantedPct: GrantedPct,
  extraTimeSeconds: Seconds,
  flags: EdgeAccommodationFlags,
  device: DeviceCheckSummary,
  support: SupportContact,
});
export type SessionStartExtras = z.infer<typeof SessionStartExtras>;

// ---- Recruiter (org JWT; §3.5, B-31) -----------------------------------------------------------------------------------

/** No candidate name, contact or reason: a percentage and a due time are all a decision needs. */
export const ExtraTimeRequestRow = z.strictObject({
  id: Uuid,
  requestedPct: ExtraTimePct,
  automaticPct: z.int().min(0).max(25),
  status: ExtraTimeStatus,
  requestedAt: Time,
  decisionDueAt: Time.nullable(),
  decidedAt: Time.nullable(),
});
export type ExtraTimeRequestRow = z.infer<typeof ExtraTimeRequestRow>;
export const ExtraTimeRequestListRes = z.strictObject({
  requests: z.array(ExtraTimeRequestRow).max(100),
  nextCursor: z.string().max(200).nullable(),
});
export type ExtraTimeRequestListRes = z.infer<typeof ExtraTimeRequestListRes>;
export const ExtraTimeGrantReq = z.strictObject({ approve: z.boolean() });
export type ExtraTimeGrantReq = z.infer<typeof ExtraTimeGrantReq>;
/** The row as this member decided it, so the list updates without a second read. A lost race answers 409. */
export const ExtraTimeGrantRes = ExtraTimeRequestRow.refine(
  (r) => (r.status === 'approved' || r.status === 'denied') && r.decidedAt !== null,
  { message: 'a grant answers a decided request' },
);
export type ExtraTimeGrantRes = z.infer<typeof ExtraTimeGrantRes>;

/** One visible line that the notice renderer accepts (`fitsNotice` in notice-v2.ts). */
const NoticeField = (max: number) =>
  z.string().trim().min(1).max(max).refine(fitsNotice, { message: 'one line of plain text' });
/** The CHECKs of `org_policies`, character for character (contracts-m3b.test.ts compares them with the migration). */
export const ORG_EMAIL =
  /^[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
/** An org's business address, never a candidate's. */
const OrgEmail = NoticeField(254).regex(ORG_EMAIL);
const OrgPolicyFields = {
  extraTimeAutoMaxPct: z.int().min(0).max(25),
  fiduciaryName: NoticeField(200),
  grievanceContact: OrgEmail.nullable(),
  supportEmail: OrgEmail.nullable(),
  supportWhatsapp: z
    .string()
    .regex(/^\+[1-9][0-9]{7,14}$/)
    .nullable(),
};
export const OrgPoliciesRes = z.strictObject({ ...OrgPolicyFields, version: z.int().min(1) });
export type OrgPoliciesRes = z.infer<typeof OrgPoliciesRes>;
/** `version` is the one the form showed: a change made meanwhile answers 409. */
export const OrgPoliciesUpdateReq = OrgPoliciesRes;
export type OrgPoliciesUpdateReq = z.infer<typeof OrgPoliciesUpdateReq>;
