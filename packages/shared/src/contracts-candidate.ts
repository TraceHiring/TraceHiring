// D1 candidate wire contracts (specs/d1-demo-slice.md §4.2-§4.6). Every object schema is strict: an unknown key fails.
// Nothing here can carry a score, band, outcome, answer key or another person's data (CLAUDE.md rules 1, 5, 7).
import { z } from 'zod';
import {
  AccommodationFlags,
  DeviceCheckSummary,
  DiaryMirror,
  Language,
  LobbyContext,
  m3bEventVariants,
  m3bLineVariants,
  M3bRpcSchemas,
  NudgeKey,
  NudgeMirror,
  RetakeReason,
  SCRATCH_MAX_CHARS,
  SupportContact,
  VoiceMirror,
  VoiceView,
} from './contracts-m3b.js';

/** The M3b types the candidate app reads: it imports contracts from this module only, and types only (spec D3). */
export type {
  AccommodationFlags,
  AccommodationKind,
  AccommodationsReq,
  AccommodationsRes,
  DeviceCheckSummary,
  DiaryKind,
  ExtraTimePct,
  ExtraTimeStartNowRes,
  ExtraTimeState,
  Language,
  LobbyContext,
  PortalStatusRes,
  SupportContact,
  VoiceChunkRes,
  VoiceFailure,
  VoiceView,
  WithdrawReq,
  WithdrawRes,
} from './contracts-m3b.js';
import { MediaMirror, WarmupState } from './contracts-m4-media.js';
/** The M4 types the candidate app reads (RC-26): types only, so nothing of contracts-m4.ts reaches its bundle or this file. */
export type {
  CameraCalibration,
  CandidateErrorCodeV4,
  ClientEventV4,
  ClientSignalV4,
  EventBatchAckV4,
  EventBatchReqV4,
  EvidencePutRes,
  FollowUpView,
  InputClass,
  MediaTicket,
  MonitoringView,
  PauseEnd,
  PauseReason,
  ProbeFinishReq,
  ProbeView,
  ServedItemV4,
  SessionAttachResV4,
  SessionStartReqV4,
  SessionStartResV4,
  SessionViewV4,
  VoiceViewV4,
  StrictPauseView,
  SubmitReqV4,
  SubmitResV4,
  TicketKind,
  WarmupBeginRes,
  WarmupEdit,
  WarmupReq,
} from './contracts-m4.js';
import { SIGNAL_CATALOG } from './signal-catalog.js';

const Uuid = z.uuid();
/** skill_taxonomy.skill_key, as contracts-m1's SkillKey (kept local: the candidate path imports no org contract). */
const SkillKey = z.string().regex(/^[a-z][a-z0-9_]{1,40}$/);
const Time = z.iso.datetime();
const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
const Position = z.int().min(1);
/** Option ids are short author-chosen strings (item_versions.options, 1..64 chars). */
const OptionId = z.string().min(1).max(64);
/** A compact JWS (three base64url parts). Format only: signature and claims are verified elsewhere. */
const Jws = z
  .string()
  .max(2048)
  .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
/** 32 random bytes, base64url (§4.3). The raw link token travels only in a request body. */
export const LinkToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const OtpCode = z.string().regex(/^[0-9]{6}$/);
const Nonce = z.string().min(16).max(128);
/** M3a A-11: one random 128-bit value per served position, base64url; an answer edit carries it back as `n`. */
const ServeNonce = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
/** M3a A-12: the 256-bit key of the browser's offline buffer, base64url. Never in a view, log, mirror or R2 object. */
const BufferKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
/** M3a A-30: the pinned connectivity policy (connectivity-policy.ts), as `sessions.connectivity_policy` checks it. */
const ConnectivityPolicyId = z
  .string()
  .max(16)
  .regex(/^conn-v[0-9]+$/);
/** A count or a number of seconds: never negative, never fractional. */
const Tally = z.int().min(0);

/** Ids the candidate routes discard before validation: ids come from verified claims only (§4.2, AT-D11(b)). */
export const IDENTITY_KEYS = ['invitationId', 'sessionId', 'orgId', 'candidateId'] as const;

/** Drops the identity keys from a request body's top level. Schemas then stay strict and have no identity key. */
export function discardIdentityKeys(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return input;
  const copy: Record<string, unknown> = { ...(input as Record<string, unknown>) };
  for (const key of IDENTITY_KEYS) delete copy[key];
  return copy;
}

// public.invitation_status (migration 2), as the link-holder may see it.
export const InvitationState = z.enum([
  'created',
  'sent',
  'otp_verified',
  'started',
  'submitted',
  'expired',
  'revoked',
  'blocked_age',
  'withdrawn', // M3b: the candidate withdrew; not an outcome (rule 2)
]);
export const SessionState = z.enum([
  'in_progress',
  'submitted',
  'auto_submitted',
  'suspended_awaiting_reschedule', // M3a (§3.2): waits for the recruiter; not an outcome (rule 2)
]);
/**
 * M3b (B-27): plus `withdrawn`, which the candidate chose: terminal, not an outcome (rule 2). A withdrawn session answers no
 * view and no ack (every route says 409 `withdrawn`, W0-10), so `SessionState` stays the type of both.
 */
export const SessionStateV3 = z.enum([...SessionState.options, 'withdrawn']);
export type SessionStateV3 = z.infer<typeof SessionStateV3>;
export const PhotoSkippedReason = z.enum([
  'camera_denied',
  'no_camera',
  'declined', // M3b W0-19: also what a no-camera accommodation says, so nothing names the accommodation
]);
export const LobbyNext = z.enum([
  'age',
  'consent',
  'deviceCheck', // M3b B-43: also covers the rules step, which has no server state
  'photo',
  'start',
]);
const ItemKind = z.enum(['mcq', 'written']);
const ItemKindV3 = z.enum(['mcq', 'written', 'voice']);

/** Always exactly this; the receipt never carries a score or band (D1-11, rule 5). */
export const Receipt = z.strictObject({
  receiptRef: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{8}$/),
  submittedAt: Time,
});
export type Receipt = z.infer<typeof Receipt>;

export const OkRes = z.strictObject({ ok: z.literal(true) });

// ---- Link, OTP, lobby ------------------------------------------------------------------------------------------

/**
 * M2 (specs/m2-scheduling-invites.md R5-23, §6.5): where a drive invitation stands against its slot or window. Times
 * only, never a seat count or anything about another candidate (rule 5). There is no `next` here: that is `LobbyNext`.
 */
export const CandidateSchedule = z.strictObject({
  mode: z.enum(['open_window', 'scheduled']),
  phase: z.enum(['wait_lobby', 'lobby_open', 'window_missed', 'reschedule_offer', 'closed']),
  slotStartsAt: Time.optional(),
  lobbyOpensAt: Time.optional(),
  startWindowEndsAt: Time.optional(),
  deadlineAt: Time.optional(),
});
export type CandidateSchedule = z.infer<typeof CandidateSchedule>;
/** R5-64 b: a schedule only before the start, so a started or submitted candidate is never told the window passed. */
const SCHEDULED_STATES: readonly string[] = ['created', 'sent', 'otp_verified'];
const scheduleFitsState = (res: {
  state: string;
  schedule?: CandidateSchedule | null | undefined;
}) => res.schedule === undefined || res.schedule === null || SCHEDULED_STATES.includes(res.state);

export const InviteResolveReq = z.strictObject({ token: LinkToken });
export const InviteResolveRes = z
  .strictObject({
    state: InvitationState,
    title: z.string().min(1).max(200).optional(),
    durationMinutes: z.int().min(1).max(120).optional(),
    // M2: null for D1 rows (no drive); optional so a D1 api answer still parses.
    schedule: CandidateSchedule.nullable().optional(),
    // M4 (K-11): the test uses the camera, so its model files can be fetched early. Left out for a test of bundle b1.
    usesCamera: z.boolean().optional(),
  })
  .refine(scheduleFitsState, { message: 'schedule_after_start' });
export type InviteResolveRes = z.infer<typeof InviteResolveRes>;

/** M2 R5-19: the purpose is bound at issue; absent means `lobby` (the D1 app sends none). */
export const OtpPurpose = z.enum(['lobby', 'manage', 'status']);
export type OtpPurpose = z.infer<typeof OtpPurpose>;
/** `status` (M3b B-29) logs in to the status page: its code gives a portal token, never a lobby token. */
export const OtpRequestReq = z.strictObject({
  token: LinkToken,
  purpose: OtpPurpose.optional(),
});
/** What a portal token was asked for; absent means `manage`. */
export const PortalPurpose = OtpPurpose.exclude(['lobby']);
export type PortalPurpose = z.infer<typeof PortalPurpose>;
export const OtpRequestRes = z.strictObject({
  resendAfterSeconds: z.int().min(0).max(3600),
  expiresInSeconds: z.int().min(1).max(3600),
  channel: z.literal('email'),
});

export const OtpVerifyReq = z.strictObject({ token: LinkToken, code: OtpCode });
export const OtpVerifyRes = z.strictObject({
  lobbyToken: Jws,
  expiresAt: Time,
  next: LobbyNext,
  // M3b B-43. Optional: api leaves it out when a started test is resumed without its second login (W2-3).
  lobby: LobbyContext.optional(),
});

export const AgeDeclareReq = z.strictObject({ adult: z.boolean() });

export const NoticeRes = z.strictObject({
  noticeVersionId: Uuid,
  language: Language,
  bodyText: z.string().min(1).max(20000),
  renderedSha256: Sha256Hex,
});
export const ConsentReq = z.strictObject({
  language: Language.optional(), // M3b B-3: the language shown; absent means `en`, so a Hindi consent must name it
  noticeVersionId: Uuid,
  renderedSha256: Sha256Hex,
  accepted: z.literal(true),
});

/** The edge also enforces the 512 000-byte cap before parsing (§4.5). */
export const PhotoRes = z.strictObject({ sha256: Sha256Hex, bytes: z.int().min(1).max(512000) });

// ---- Session start, view, items ---------------------------------------------------------------------------------

const PhotoChoice = z.union([
  z.strictObject({ sha256: Sha256Hex }),
  z.strictObject({ skippedReason: PhotoSkippedReason }),
]);
export const SessionStartReq = z.strictObject({
  rulesAcknowledged: z.literal(true),
  photo: PhotoChoice,
  device: DeviceCheckSummary.optional(), // M3b B-36: client-reported context
});

const McqOptions = z
  .array(z.strictObject({ id: OptionId, label: z.string().min(1).max(500) }))
  .min(2)
  .max(6);

/**
 * Text Postgres can store in jsonb: no U+0000 and no lone UTF-16 surrogate (R2 security review #2). Such text
 * would make the mirror fail on every attempt, so a candidate could keep their own session out of every result.
 */
export const isStorableText = (s: string): boolean =>
  !s.includes('\u0000') &&
  !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

/** A bounded candidate text that is storable; the refusal message never echoes the text. */
const StorableText = (max: number) =>
  z.string().max(max).refine(isStorableText, { message: 'unstorable_text' });

/** One served item. `options` iff mcq; `maxChars` only on written items. No answer key exists in this schema. */
export const ServedItem = z
  .strictObject({
    position: Position,
    kind: ItemKind,
    sectionId: Uuid,
    prompt: z.string().min(1).max(4000),
    options: McqOptions.optional(),
    maxChars: z.int().min(1).max(10000).optional(),
    servedAt: Time,
    nonce: ServeNonce, // M3a A-11: every answer event of this position carries it back as `n`
  })
  .refine(
    (item) =>
      item.kind === 'mcq'
        ? item.options !== undefined && item.maxChars === undefined
        : item.options === undefined,
    {
      message: 'options belong to mcq items only',
    },
  );
export type ServedItem = z.infer<typeof ServedItem>;

/** M3a (§5): the pinned policy's limits and the credit so far. No context counter: those stay server-side (A-8). */
const ViewConnectivity = z.strictObject({
  policyId: ConnectivityPolicyId,
  creditedSeconds: Tally,
  creditedResumes: Tally,
  creditMaxSeconds: Tally,
  resumesMax: Tally,
});

/**
 * A view field every state has except `suspended_awaiting_reschedule`, whose view omits it (`viewFitsState`) along
 * with the receipt: a suspended session was not submitted.
 * W2-5: typed as required, because `SessionView` is the type of a live or finished view; a suspended one has its own
 * type (`SuspendedSessionView`), told apart by `state`.
 */
const unlessSuspended = <S extends z.ZodType>(schema: S): S => schema.optional() as unknown as S;
const viewFitsState = (view: {
  state: SessionState;
  streamId?: unknown;
  items?: unknown;
  answers?: unknown;
  receipt?: unknown;
}): boolean => {
  const suspended = view.state === 'suspended_awaiting_reschedule';
  return (
    [view.streamId, view.items, view.answers].every(
      (field) => (field === undefined) === suspended,
    ) && !(suspended && view.receipt !== undefined)
  );
};
const VIEW_STATE_MESSAGE =
  'a suspended view has no stream, items, answers or receipt; every other view has the first three';

/** M3b (§6), on every view. Optional until stream D1 sends them. */
export const M3bView = {
  extraTimeSeconds: Tally.optional(),
  /** M3b W0-25: absent when this test does not store full-screen exits; then the page shows no reminder about them. */
  nudgesShown: z.int().min(0).max(3).optional(),
  /** The language the questions are written in, for their `lang` (B-41, WCAG 3.1.2). Absent for a session from before M3b. */
  language: Language.optional(),
  accommodationFlags: AccommodationFlags.optional(), // the candidate's own, so a reload keeps them (B-10)
  support: SupportContact.optional(), // W0-21: pinned at the start, for the help panel
  // Q49: the candidate's own notes. A reloaded page edits from this text; a suspended session's view leaves them out.
  scratch: z.string().max(SCRATCH_MAX_CHARS).optional(),
};

export const SessionView = z
  .strictObject({
    ...M3bView,
    sessionId: Uuid,
    state: SessionState,
    serverNow: Time,
    startedAt: Time,
    deadlineAt: Time,
    connectivity: ViewConnectivity,
    streamId: unlessSuspended(Uuid),
    heartbeatSeconds: z.literal(10),
    pasteBlocked: z.boolean(),
    title: z.string().min(1).max(200),
    sections: z
      .array(z.strictObject({ id: Uuid, title: z.string().min(1).max(120), position: Position }))
      .min(1)
      .max(10),
    items: unlessSuspended(
      z
        .array(
          z.strictObject({
            position: Position,
            sectionId: Uuid,
            kind: ItemKind,
            servedAt: Time.nullable(),
          }),
        )
        .min(1)
        .max(100),
    ),
    // An unanswered item has no entry; clearing an MCQ choice removes it.
    answers: unlessSuspended(
      z
        .array(
          z.union([
            z.strictObject({ position: Position, text: StorableText(100000) }),
            z.strictObject({ position: Position, choice: OptionId }),
          ]),
        )
        .max(100),
    ),
    receipt: Receipt.optional(),
  })
  .refine(viewFitsState, { message: VIEW_STATE_MESSAGE });
export type SessionView = z.infer<typeof SessionView>;

type Suspended<View> = Omit<View, 'state' | 'streamId' | 'items' | 'answers'> & {
  state: 'suspended_awaiting_reschedule';
};
/** What attach answers on a suspended session (M3a §3.4): the view without a stream, items or answers. */
export type SuspendedSessionView = Suspended<SessionView>;

/** A start's view is of a session that is not suspended: that one's start is `SuspendedStart`, with no view (§3.3). */
const isLive = (view: { state: SessionState }): boolean =>
  view.state !== 'suspended_awaiting_reschedule';
const LIVE_VIEW_MESSAGE = 'the start of a suspended session has no view';

/** The start of a finished session: its receipt, no token. `sessionId` as in `SuspendedStart`. */
const SubmittedStart = z.strictObject({
  state: z.literal('submitted'),
  sessionId: Uuid,
  receipt: Receipt,
});
/**
 * The start of a suspended session (M3a §3.3): the tail grant inside the tail window, nothing after it; no view.
 * `sessionId` (FX-6): neither answer has a live view to name the session, and the app counts the edits this device
 * still holds for it.
 */
const SuspendedStart = z.strictObject({
  state: z.literal('suspended_awaiting_reschedule'),
  sessionId: Uuid,
  tail: z
    .strictObject({ sessionToken: Jws, expiresAt: Time, bufferKey: BufferKey.optional() })
    .nullable(),
});
// M3a A-12: `bufferKey` travels beside the view, so an app that stores the view never stores the key. It is optional
// for good: absent until the first POST /v1/session/buffer-key.
export const SessionStartRes = z.union([
  z.strictObject({
    sessionToken: Jws,
    expiresAt: Time,
    view: SessionView.refine(isLive, { message: LIVE_VIEW_MESSAGE }),
    bufferKey: BufferKey.optional(),
  }),
  SubmittedStart,
  SuspendedStart,
]);
export const SessionAttachRes = z.strictObject({
  view: SessionView as unknown as z.ZodType<
    SessionView | SuspendedSessionView,
    SessionView | SuspendedSessionView
  >,
  bufferKey: BufferKey.optional(),
});

/** POST /v1/session/buffer-key (M3a §3.6): the DO keeps the first key and always answers the one it holds. */
export const BufferKeyReq = z.strictObject({ key: BufferKey });
export type BufferKeyReq = z.infer<typeof BufferKeyReq>;
export const BufferKeyRes = z.strictObject({ key: BufferKey });
export type BufferKeyRes = z.infer<typeof BufferKeyRes>;

// ---- Events ----------------------------------------------------------------------------------------------------

// Client-reported browser facts (§4.6): metadata only. No pasted, dropped or typed text, no clipboard content, no
// file names. `item` is the item position shown, or null. The client sends neither tier nor validated.
const SignalItem = Position.nullable();
const Count = z.int().min(0).max(10_000_000);

/** The five §4.6 signal shapes around an envelope. One definition feeds both the wire event and the R2 file line. */
export const signalVariants = <Envelope extends z.ZodRawShape>(envelope: Envelope) =>
  [
    z.strictObject({
      ...envelope,
      kind: z.literal('signal'),
      sig: z.literal('paste'),
      item: SignalItem,
      len: Count,
    }),
    z.strictObject({
      ...envelope,
      kind: z.literal('signal'),
      sig: z.literal('drop'),
      item: SignalItem,
      len: Count,
      dt: z.enum(['text', 'files', 'other']),
    }),
    z.strictObject({
      ...envelope,
      kind: z.literal('signal'),
      sig: z.literal('untrusted_input'),
      item: SignalItem,
      via: z.enum(['keydown', 'beforeinput', 'input']),
      count: Position,
    }),
    z.strictObject({
      ...envelope,
      kind: z.literal('signal'),
      sig: z.literal('tab_hidden'),
      item: SignalItem,
      ms: Count,
    }),
    z.strictObject({
      ...envelope,
      kind: z.literal('signal'),
      sig: z.literal('fullscreen_exit'),
      item: SignalItem,
    }),
  ] as const;

export const ClientSignal = z.discriminatedUnion(
  'sig',
  signalVariants({ seq: Position, t: z.int().min(0) }),
);
export type ClientSignal = z.infer<typeof ClientSignal>;

/** Envelope: `seq` is the stream's own counter (from 1), `t` the client's monotonic offset in ms (T3 context). */
export const AnswerTextEvent = z.strictObject({
  seq: Position,
  t: z.int().min(0),
  kind: z.literal('answer.text'),
  item: Position,
  p: z.int().min(0),
  d: z.int().min(0),
  i: StorableText(10000),
  len: z.int().min(0).optional(),
  n: ServeNonce, // M3a A-11: the item's serve nonce
});
/** The events of an answer or a heartbeat that no bundle changes. */
export const plainEventVariants = [
  z.strictObject({
    seq: Position,
    t: z.int().min(0),
    kind: z.literal('answer.choice'),
    item: Position,
    option: OptionId.nullable(),
    n: ServeNonce, // M3a A-11: the item's serve nonce
  }),
  z.strictObject({ seq: Position, t: z.int().min(0), kind: z.literal('heartbeat') }),
  // M1 (R5-9, R5-20): the candidate leaves a section for good. v2 sessions only; there is no `item.view` event.
  z.strictObject({
    seq: Position,
    t: z.int().min(0),
    kind: z.literal('section.finish'),
    sectionId: Uuid,
  }),
] as const;
export const ClientEvent = z.discriminatedUnion('kind', [
  AnswerTextEvent,
  ClientSignal,
  ...plainEventVariants,
]);
export type ClientEvent = z.infer<typeof ClientEvent>;

/** M3b: every event of a session that runs M3b. The edge takes it over from `ClientEvent` with stream D1 (W0-9). */
export const ClientEventV3 = z.discriminatedUnion('kind', [ClientEvent, ...m3bEventVariants]);
export type ClientEventV3 = z.infer<typeof ClientEventV3>;

// ---- R2 evidence files (written by the SessionDO at submit; read by the jobs; §4.4, L-14, L-21) -------------------

/**
 * One line of `events.ndjson`: signal and heartbeat events only, never an `answer.*` kind and no text field (L-21).
 * `gseq` is the session-global number (from 1; the values taken by answer events are skipped), `t` the client offset
 * in ms and `tServer` the time the DO accepted the event. A signal carries its §4.6 payload exactly.
 */
export const EvidenceEventLine = z.discriminatedUnion('kind', [
  z.discriminatedUnion(
    'sig',
    signalVariants({ gseq: Position, streamId: Uuid, t: z.int().min(0), tServer: Time }),
  ),
  z.strictObject({
    gseq: Position,
    streamId: Uuid,
    t: z.int().min(0),
    tServer: Time,
    kind: z.literal('heartbeat'),
  }),
]);
export type EvidenceEventLine = z.infer<typeof EvidenceEventLine>;

/**
 * M3b: a line of any kind. Voice starts and skips name their serve nonce by its hash (SEC-11). A recording's manifest and the
 * scratchpad have no line, like answers.
 */
export const EvidenceEventLineV3 = z.discriminatedUnion('kind', [
  EvidenceEventLine,
  ...m3bLineVariants(
    { gseq: Position, streamId: Uuid, t: z.int().min(0), tServer: Time },
    { nSha256: Sha256Hex },
    {},
    NudgeKey,
  ),
]);
export type EvidenceEventLineV3 = z.infer<typeof EvidenceEventLineV3>;

/** `final.json`: the final answers rebuilt from the edit events; `sha256` is of the answer text or option id. */
export const FinalAnswers = z
  .strictObject({
    v: z.literal(1),
    sessionId: Uuid,
    answers: z
      .array(
        z.discriminatedUnion('kind', [
          z.strictObject({
            position: Position,
            kind: z.literal('text'),
            text: StorableText(10000),
            sha256: Sha256Hex,
            finalSeq: z.int().min(0),
          }),
          z.strictObject({
            position: Position,
            kind: z.literal('choice'),
            choice: OptionId.nullable(),
            sha256: Sha256Hex,
            finalSeq: z.int().min(0),
          }),
        ]),
      )
      .max(100),
  })
  .refine((file) => new Set(file.answers.map((a) => a.position)).size === file.answers.length, {
    message: 'one answer per position',
  });
export type FinalAnswers = z.infer<typeof FinalAnswers>;

export const EventBatchReq = z.strictObject({
  streamId: Uuid,
  events: z.array(ClientEvent).min(1).max(100),
  // M3a A-13: these events continue the numbering of this older (superseded or retired) stream of the session.
  origin: z.strictObject({ streamId: Uuid }).optional(),
});
/** M3b: the batch with M3b's events (W0-9). */
export const EventBatchReqV3 = EventBatchReq.extend({
  events: z.array(ClientEventV3).min(1).max(100),
});
export type EventBatchReqV3 = z.infer<typeof EventBatchReqV3>;
/**
 * `refusedSeqs` (M1, R5-20): events of this stream acknowledged but recorded as refused (an answer for a closed
 * section or a passed forward-only position), and starts of a recording that was not taken (M3b W3-1). They advance `ackSeq` like accepted ones and never change an answer.
 */
export const EventBatchAck = z
  .strictObject({
    ackSeq: z.int().min(0),
    serverNow: Time,
    deadlineAt: Time,
    state: SessionState,
    voice: z.array(VoiceView).max(200).optional(), // M3b B-17: how the page learns that a retake is offered
    refusedSeqs: z.array(Position).max(100).optional(),
    ackStreamId: Uuid, // M3a A-13: the stream `ackSeq` counts (the origin of a carry)
    // M3a: the credit so far. The moved deadline is `deadlineAt`.
    connectivity: z.strictObject({ creditedSeconds: Tally, creditedResumes: Tally }),
  })
  .refine(
    (ack) =>
      ack.refusedSeqs === undefined ||
      (new Set(ack.refusedSeqs).size === ack.refusedSeqs.length &&
        ack.refusedSeqs.every((seq) => seq <= ack.ackSeq)),
    { message: 'refusedSeqs are distinct and acknowledged' },
  );
export const SubmitReq = z.strictObject({ streamId: Uuid, finalSeq: z.int().min(0) });

// ---- Errors ----------------------------------------------------------------------------------------------------

/** The edge answers `{ "error": "<code>" }` with a constant code and these statuses (§4.2). */
export const CANDIDATE_ERROR_STATUS = {
  bad_request: 400,
  token_invalid: 401,
  token_expired: 401,
  superseded: 401,
  otp_wrong: 401,
  not_eligible: 403,
  step_required: 403,
  invalid_link: 404,
  link_expired: 410,
  link_revoked: 410,
  closed: 410,
  // M1 (R5-20): an item GET for a position of a closed section, or below the highest served one in a forward-only
  // section. An item GET is not an outbox event, so it never blocks the queue.
  section_closed: 410,
  out_of_order: 409,
  // M2 (R5-23): outside the slot's start window, OTP outside the lobby window, the one self-reschedule used, a
  // reschedule within 2 h of the slot, and a target slot with no seat left.
  outside_start_window: 409,
  lobby_closed: 409,
  reschedule_used: 409,
  too_late_to_reschedule: 409,
  slot_full: 409,
  // M3a (§3.4): the session waits for a reschedule; the batch names a stream retired after an outage.
  suspended: 409,
  stream_closed: 409,
  // M3b (§7.3): the candidate withdrew; the notice cannot be shown yet (E25); no unserved item is left for a retake
  // (E11); a recording may no longer be uploaded; another declaration, chunk or decision already stands.
  withdrawn: 409,
  notice_unavailable: 409,
  retake_unavailable: 409,
  upload_closed: 409,
  conflict: 409,
  too_large: 413,
  bad_media: 415,
  otp_locked: 429,
  resend_too_soon: 429,
  rate_limited: 429,
  unavailable: 503,
} as const;
export type CandidateErrorCode = keyof typeof CANDIDATE_ERROR_STATUS;
export const CANDIDATE_ERROR_CODES = Object.keys(CANDIDATE_ERROR_STATUS) as CandidateErrorCode[];
export const CandidateErrorCode = z.enum(
  CANDIDATE_ERROR_CODES as [CandidateErrorCode, ...CandidateErrorCode[]],
);
/** Every code except `out_of_order` and `stream_closed` answers exactly `{ error }`. */
export const CandidateErrorBody = z.strictObject({ error: CandidateErrorCode });
/**
 * 409 `out_of_order` also carries the stream's high-water mark so the client resends from `ackSeq + 1` (§4.4), and,
 * for an events batch that stopped at a gap, the `refusedSeqs` of the part it kept, as an ack lists them (R5-67).
 */
export const OutOfOrderBody = z
  .strictObject({
    error: z.literal('out_of_order'),
    ackSeq: z.int().min(0),
    refusedSeqs: z.array(Position).max(100).optional(),
  })
  .refine(
    (body) =>
      body.refusedSeqs === undefined ||
      (new Set(body.refusedSeqs).size === body.refusedSeqs.length &&
        body.refusedSeqs.every((seq) => seq <= body.ackSeq)),
    { message: 'refusedSeqs are distinct and acknowledged' },
  );

/**
 * 409 `stream_closed` (M3a §3.4, W2-6): nothing was stored. `streamId` is the closed stream and `ackSeq` its high-water
 * mark. If it is the stream the request was sent on, an outage retired it: attach, then carry its tail from
 * `ackSeq + 1`. If it is a carry's origin, its carry window is over: what is left of it can no longer be delivered.
 * `refusedSeqs`: the latest events of that stream acknowledged but refused, as an ack lists them (R5-67). The ack that
 * said so may be lost, and `ackSeq` alone would read as if they had been applied (W2-16).
 */
export const StreamClosedBody = z
  .strictObject({
    error: z.literal('stream_closed'),
    ackSeq: z.int().min(0),
    streamId: Uuid,
    refusedSeqs: z.array(Position).max(100).optional(),
  })
  .refine(
    (body) =>
      body.refusedSeqs === undefined ||
      (new Set(body.refusedSeqs).size === body.refusedSeqs.length &&
        body.refusedSeqs.every((seq) => seq <= body.ackSeq)),
    { message: 'refusedSeqs are distinct and acknowledged' },
  );
export type StreamClosedBody = z.infer<typeof StreamClosedBody>;

// ---- Tokens (ADR-030 §7, spec §4.3) ----------------------------------------------------------------------------

export const CandidateTokenClaims = z
  .strictObject({
    sub: Uuid,
    candidate_id: Uuid,
    invitation_id: Uuid,
    org_id: Uuid,
    typ: z.enum(['lobby', 'session', 'portal']),
    nonce: Nonce,
    iat: z.int().min(0),
    exp: z.int().min(0),
  })
  .refine((claims) => claims.sub === claims.candidate_id, {
    message: 'sub must equal candidate_id',
  })
  .refine((claims) => claims.exp > claims.iat, { message: 'exp must be after iat' });
export type CandidateTokenClaims = z.infer<typeof CandidateTokenClaims>;

// ---- Test package (R2, read by the SessionDO; §4.4). No answer key, rubric, weight, cutoff or score field. -------

export const TestPackage = z
  .strictObject({
    v: z.literal(1),
    testVersionId: Uuid,
    rulesetVersionId: Uuid,
    title: z.string().min(1).max(200),
    language: z.literal('en'),
    durationSeconds: z.int().min(60).max(7200),
    pasteBlocked: z.literal(true),
    heartbeatSeconds: z.literal(10),
    signalCatalogVersion: z.string().min(1).max(64),
    sections: z
      .array(z.strictObject({ id: Uuid, title: z.string().min(1).max(120), position: Position }))
      .min(1)
      .max(10),
    items: z
      .array(
        z.strictObject({
          position: Position,
          sectionId: Uuid,
          itemVersionId: Uuid,
          kind: ItemKind,
          prompt: z.string().min(1).max(4000),
          options: McqOptions.optional(),
          maxChars: z.int().min(1).max(10000).optional(),
        }),
      )
      .min(1)
      .max(100),
  })
  .superRefine((pkg, ctx) => {
    const sectionIds = new Set(pkg.sections.map((section) => section.id));
    pkg.items.forEach((item, index) => {
      if (!sectionIds.has(item.sectionId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', index, 'sectionId'],
          message: 'unknown section',
        });
      }
      const optionsOk =
        item.kind === 'mcq'
          ? item.options !== undefined && item.maxChars === undefined
          : item.options === undefined;
      if (!optionsOk) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', index],
          message: 'options belong to mcq items only',
        });
      }
    });
  });
export type TestPackage = z.infer<typeof TestPackage>;

// ---- M1 package v2 and session v2 (specs/m1-test-authoring.md §4.6, §5; R5-9, R5-20) ------------------------------
// The v1 shapes above are unchanged and still accepted. No answer key, rubric, weight, cutoff or score field here.

const Navigation = z.enum(['free', 'forward_only']);
const PasteRule = z.enum(['blocked', 'allowed_logged']);
const DifficultyBand = z.int().min(0).max(4);
type CatalogSignalName = keyof typeof SIGNAL_CATALOG.signals;
const CatalogSignalName = z.enum(
  Object.keys(SIGNAL_CATALOG.signals) as [CatalogSignalName, ...CatalogSignalName[]],
);
/** R5-24 (sections CHECKs, §3.3): a written section is forward-only and has a paste rule; no other section has one. */
const sectionRulesOk = (section: {
  format: 'mcq' | 'written' | 'voice' | 'typing';
  navigation: 'free' | 'forward_only';
  pasteRule?: 'blocked' | 'allowed_logged' | undefined;
}) =>
  section.format === 'written'
    ? section.navigation === 'forward_only' && section.pasteRule !== undefined
    : section.pasteRule === undefined &&
      // M3b B-17: a retake is offered in place, before the candidate moves on. A typing item (M4) is served once, too.
      ((section.format !== 'voice' && section.format !== 'typing') ||
        section.navigation === 'forward_only');
const SECTION_RULES_MESSAGE =
  'a written, voice or typing section is forward-only; only a written one has a paste rule';
const STRATIFIED_ITEM_MESSAGE = 'an item of a stratified draw names its skill and difficulty band';
const uniqueStrata = (strata: readonly { skillKey: string; difficultyBand: number }[]) =>
  new Set(strata.map((st) => `${st.skillKey}:${st.difficultyBand}`)).size === strata.length;
const PackageStratum = z.strictObject({
  skillKey: SkillKey,
  difficultyBand: DifficultyBand,
  count: Position,
});

/**
 * The package v2 the SessionDO draws from (R2 object ≤ 5 MB). A section with `draw` serves `draw.count` of its
 * eligible items (strata, if any, add up to the count; none = one stratum of all items); a section without serves all
 * its items. A candidate is served at most 100 items in total (R5-9); the package holds at most 5,000. An image is
 * named by its content hash and extension, never by a storage key.
 */
const PackageV2Fields = z.strictObject({
  v: z.literal(2),
  testVersionId: Uuid,
  rulesetVersionId: Uuid,
  title: z.string().min(1).max(200),
  language: Language, // M3b B-41; `en` only before
  durationSeconds: z.int().min(60).max(7200),
  heartbeatSeconds: z.literal(10),
  signalCatalogVersion: z.string().min(1).max(64),
  captureSignals: z.array(CatalogSignalName).max(5),
  sections: z
    .array(
      z.strictObject({
        id: Uuid,
        title: z.string().min(1).max(120),
        position: Position,
        format: ItemKind,
        timeLimitSeconds: z.int().min(60).max(7200).optional(),
        navigation: Navigation,
        shuffleItems: z.boolean(),
        shuffleOptions: z.boolean(),
        pasteRule: PasteRule.optional(),
        draw: z
          .strictObject({ count: Position.max(100), strata: z.array(PackageStratum).max(20) })
          .nullable(),
      }),
    )
    .min(1)
    .max(10),
  items: z
    .array(
      z.strictObject({
        sectionId: Uuid,
        itemVersionId: Uuid,
        itemId: Uuid,
        kind: ItemKind,
        prompt: z.string().min(1).max(4000),
        options: McqOptions.optional(),
        maxChars: z.int().min(1).max(10000).optional(),
        media: z
          .array(
            z
              .strictObject({
                hash: Sha256Hex,
                ext: z.enum(['png', 'jpg', 'webp']),
                alt: z.string().min(1).max(300),
                // Wave 2 lead decision (R5-10, SEC-M1-5): the stored R2 object path, item-media/<org uuid>/<hash>.<ext>. A
                // library copy keeps the library org's prefix, so the edge reads exactly this path (never rebuilds it
                // from the session's org). Never passed to the candidate.
                objectPath: z
                  .string()
                  .regex(
                    /^item-media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{64}\.(png|jpg|webp)$/,
                  ),
              })
              .refine((m) => m.objectPath.endsWith(`/${m.hash}.${m.ext}`), {
                message: 'the object path names this image',
              }),
          )
          .min(1)
          .max(4)
          .optional(),
        // R5-57 e (lead decision): optional, both or neither. An item served by an inline section or a draw
        // without strata may omit both (D1 editor items); every item of a stratified draw names both.
        skillKey: SkillKey.optional(),
        difficultyBand: DifficultyBand.optional(),
        // Served count frozen at publish (section_pool_snapshot.exposure_at_publish, R3-2): the draw weight is
        // 1 / (1 + exposureAtPublish) (§6.5). The DO never passes it to the candidate.
        exposureAtPublish: z.int().min(0),
        variants: z
          .array(
            z.strictObject({
              variantId: Uuid,
              prompt: z.string().min(1).max(4000),
              options: McqOptions,
            }),
          )
          .min(1)
          .max(200)
          .optional(),
      }),
    )
    .min(1)
    .max(5000),
});

/** Exported for package v4 (contracts-m4.ts). */
export const PackageV3Fields = PackageV2Fields.extend({
  v: z.literal(3),
  sections: z
    .array(PackageV2Fields.shape.sections.element.extend({ format: ItemKindV3 }))
    .min(1)
    .max(10),
  items: z
    .array(
      PackageV2Fields.shape.items.element.extend({
        kind: ItemKindV3,
        prepSeconds: z.int().min(0).max(120).optional(),
        maxAnswerSeconds: z.int().min(15).max(300).optional(),
      }),
    )
    .min(1)
    .max(5000),
});

type PackageFieldsV3 = z.infer<typeof PackageV3Fields>;
/** What the rules of every package from v2 on read: v3's fields, and the kind that v4 adds. */
export interface PackageFields {
  captureSignals: readonly string[];
  sections: readonly (Omit<PackageFieldsV3['sections'][number], 'format'> & {
    format: PackageFieldsV3['sections'][number]['format'] | 'typing';
  })[];
  items: readonly (Omit<PackageFieldsV3['items'][number], 'kind'> & {
    kind: PackageFieldsV3['items'][number]['kind'] | 'typing';
    typing?: object | undefined;
    followUps?: readonly { no: number }[] | undefined;
  })[];
}

/** The cross-field rules of a package v2 or v3, which v4 keeps. */
export const checkPackage = (pkg: PackageFields, ctx: z.RefinementCtx): void => {
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: 'custom', path, message });
  if (new Set(pkg.captureSignals).size !== pkg.captureSignals.length) {
    issue(['captureSignals'], 'duplicate signal');
  }
  if (new Set(pkg.sections.map((s) => s.id)).size !== pkg.sections.length) {
    issue(['sections'], 'duplicate section id');
  }
  if (new Set(pkg.sections.map((s) => s.position)).size !== pkg.sections.length) {
    issue(['sections'], 'duplicate section position');
  }
  const timed = pkg.sections.filter((s) => s.timeLimitSeconds !== undefined).length;
  if (timed !== 0 && timed !== pkg.sections.length) {
    issue(['sections'], 'section timers are all or none');
  }
  if (new Set(pkg.items.map((i) => i.itemVersionId)).size !== pkg.items.length) {
    issue(['items'], 'an item version appears once');
  }
  const bySection = new Map(
    pkg.sections.map((s) => [s.id, [] as PackageFields['items'][number][]]),
  );
  const formatOf = new Map(pkg.sections.map((s) => [s.id, s.format]));
  pkg.items.forEach((item, index) => {
    const list = bySection.get(item.sectionId);
    if (list === undefined) issue(['items', index, 'sectionId'], 'unknown section');
    else list.push(item);
    const format = formatOf.get(item.sectionId);
    if (format !== undefined && format !== item.kind) {
      issue(['items', index, 'kind'], 'item kind differs from its section format');
    }
    const shapeOk =
      item.kind === 'mcq'
        ? item.options !== undefined && item.maxChars === undefined
        : item.options === undefined && item.variants === undefined;
    if (!shapeOk) issue(['items', index], 'options and variants belong to mcq items only');
    const timed = 'prepSeconds' in item && item.prepSeconds !== undefined;
    const bounded = 'maxAnswerSeconds' in item && item.maxAnswerSeconds !== undefined;
    const voice = item.kind === 'voice';
    if (timed !== voice || bounded !== voice || (voice && item.maxChars !== undefined)) {
      issue(['items', index], 'a voice item, and no other, has its two times');
    }
    if ((item.skillKey === undefined) !== (item.difficultyBand === undefined)) {
      issue(['items', index], 'an item names its skill and difficulty band together');
    }
  });
  let served = 0;
  pkg.sections.forEach((section, s) => {
    if (!sectionRulesOk(section)) issue(['sections', s], SECTION_RULES_MESSAGE);
    const eligible = bySection.get(section.id) ?? [];
    if (eligible.length === 0) issue(['sections', s], 'a section has items');
    // M3b B-15: a voice section draws from a pool with an item to spare, so a retake has another question.
    if (section.format === 'voice' && (section.draw?.count ?? eligible.length) >= eligible.length) {
      issue(['sections', s, 'draw'], 'a voice section draws fewer items than its pool has');
    }
    if (section.draw === null) {
      served += eligible.length;
      return;
    }
    // Each voice question may be served twice (B-17), and a mirror message holds 100 rows.
    served += section.draw.count * (section.format === 'voice' ? 2 : 1);
    if (section.draw.count > eligible.length) {
      issue(['sections', s, 'draw', 'count'], 'the draw exceeds the eligible items');
    }
    const strata = section.draw.strata;
    if (strata.length > 0 && eligible.some((i) => i.skillKey === undefined)) {
      issue(['sections', s, 'draw', 'strata'], STRATIFIED_ITEM_MESSAGE);
    }
    if (!uniqueStrata(strata)) {
      issue(['sections', s, 'draw', 'strata'], 'one stratum per skill and difficulty band');
    }
    if (strata.length > 0 && strata.reduce((n, st) => n + st.count, 0) !== section.draw.count) {
      issue(['sections', s, 'draw', 'strata'], 'the strata must add up to the draw count');
    }
    strata.forEach((st, k) => {
      const matching = eligible.filter(
        (i) => i.skillKey === st.skillKey && i.difficultyBand === st.difficultyBand,
      ).length;
      if (st.count > matching) {
        issue(['sections', s, 'draw', 'strata', k], 'the stratum exceeds its eligible items');
      }
    });
  });
  if (served > 100) issue(['sections'], 'a candidate is served at most 100 items');
};

/**
 * The rules of a package v4 (contracts-m4.ts): v3's, and that a typing item, and no other, has its passage; that only a voice
 * item has follow-up questions, each with a number of its own.
 */
export const checkPackageV4 = (pkg: PackageFields, ctx: z.RefinementCtx): void => {
  checkPackage(pkg, ctx);
  pkg.items.forEach((item, index) => {
    const issue = (message: string) =>
      ctx.addIssue({ code: 'custom', path: ['items', index], message });
    if ((item.kind === 'typing') !== (item.typing !== undefined)) {
      issue('a typing item, and no other, has its passage and time');
    }
    if (item.kind === 'typing' && item.maxChars !== undefined) {
      issue('a typing item has no length limit of its own');
    }
    const followUps = item.followUps ?? [];
    if (item.kind !== 'voice' && item.followUps !== undefined) {
      issue('only a voice item has follow-up questions');
    }
    if (new Set(followUps.map((f) => f.no)).size !== followUps.length) {
      issue('each follow-up question has a number of its own');
    }
  });
};

export const TestPackageV2 = PackageV2Fields.superRefine(checkPackage);
/**
 * The package of a test with a voice section (M3b B-15): v2 plus the `voice` kind and its two times. A v2 package is still
 * published and served as before; the DO dispatches on `v`.
 */
export const TestPackageV3 = PackageV3Fields.superRefine(checkPackage);
export type TestPackageV3 = z.infer<typeof TestPackageV3>;
export type TestPackageV2 = z.infer<typeof TestPackageV2>;

/** One served item of a v2 session: options already in served order, images by hash (fetched as bytes, R5-10). */
const ServedItemV2Fields = z.strictObject({
  position: Position,
  kind: ItemKind,
  sectionId: Uuid,
  prompt: z.string().min(1).max(4000),
  options: McqOptions.optional(),
  maxChars: z.int().min(1).max(10000).optional(),
  media: z
    .array(z.strictObject({ hash: Sha256Hex, alt: z.string().min(1).max(300) }))
    .min(1)
    .max(4)
    .optional(),
  variantId: Uuid.optional(),
  servedAt: Time,
  nonce: ServeNonce, // M3a A-11: every answer event of this position carries it back as `n`
});
export const ServedItemV2 = ServedItemV2Fields.refine(
  (item) =>
    item.kind === 'mcq'
      ? item.options !== undefined && item.maxChars === undefined
      : item.options === undefined && item.variantId === undefined,
  { message: 'options and variants belong to mcq items only' },
);
export type ServedItemV2 = z.infer<typeof ServedItemV2>;

/** One served item of a v3 session: v2's, or a voice question with its times and the attempt it is served for (B-15). */
export const ServedItemV3 = z.union([
  ServedItemV2,
  ServedItemV2Fields.omit({ options: true, maxChars: true, variantId: true }).extend({
    kind: z.literal('voice'),
    prepSeconds: z.int().min(0).max(120),
    maxAnswerSeconds: z.int().min(15).max(300),
    attempt: z.union([z.literal(1), z.literal(2)]),
  }),
]);
export type ServedItemV3 = z.infer<typeof ServedItemV3>;

/**
 * The v2 session view. Section state and deadline are read from the DO, never the client clock (§4.6); `pasteRule`
 * drives the rules text (R5-24). `v: 2` tells it apart from the v1 view, which keeps its single `pasteBlocked` flag.
 */
const ViewSectionV2 = z.strictObject({
  id: Uuid,
  title: z.string().min(1).max(120),
  position: Position,
  format: ItemKind,
  navigation: Navigation,
  pasteRule: PasteRule.optional(),
  state: z.enum(['not_entered', 'open', 'closed']),
  deadlineAt: Time.optional(),
});
const ViewItem = z.strictObject({
  position: Position,
  sectionId: Uuid,
  kind: ItemKind,
  servedAt: Time.nullable(),
});
const ViewV2Fields = z.strictObject({
  ...M3bView,
  v: z.literal(2),
  sessionId: Uuid,
  state: SessionState,
  serverNow: Time,
  startedAt: Time,
  deadlineAt: Time,
  connectivity: ViewConnectivity,
  streamId: unlessSuspended(Uuid),
  heartbeatSeconds: z.literal(10),
  title: z.string().min(1).max(200),
  sections: z.array(ViewSectionV2).min(1).max(10),
  items: unlessSuspended(z.array(ViewItem).min(1).max(100)),
  answers: unlessSuspended(
    z
      .array(
        z.union([
          z.strictObject({ position: Position, text: StorableText(100000) }),
          z.strictObject({ position: Position, choice: OptionId }),
        ]),
      )
      .max(100),
  ),
  receipt: Receipt.optional(),
});
/** Exported for the view of a package v4 (contracts-m4.ts). */
export const SessionViewV3Fields = ViewV2Fields.extend({
  v: z.literal(3),
  sections: z
    .array(ViewSectionV2.extend({ format: ItemKindV3 }))
    .min(1)
    .max(10),
  items: unlessSuspended(
    z
      .array(ViewItem.extend({ kind: ItemKindV3 }))
      .min(1)
      .max(100),
  ),
  /** Every attempt at a voice question so far (B-17). A suspended view has none, like items. */
  voice: unlessSuspended(z.array(VoiceView).max(200)),
});
/** The rules of every view from v2 on, v4's (contracts-m4.ts) included. */
export const checkSessionView = (
  view: {
    state: SessionState;
    streamId?: unknown;
    answers?: unknown;
    receipt?: unknown;
    sections: readonly (Parameters<typeof sectionRulesOk>[0] & { id: string })[];
    items?: readonly { sectionId: string }[] | undefined;
  },
  ctx: z.RefinementCtx,
): void => {
  if (!viewFitsState(view)) {
    ctx.addIssue({ code: 'custom', path: ['state'], message: VIEW_STATE_MESSAGE });
  }
  view.sections.forEach((section, s) => {
    if (!sectionRulesOk(section)) {
      ctx.addIssue({ code: 'custom', path: ['sections', s], message: SECTION_RULES_MESSAGE });
    }
  });
  // Absent on a suspended view.
  (view.items ?? []).forEach((item, i) => {
    if (!view.sections.some((s) => s.id === item.sectionId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['items', i, 'sectionId'],
        message: 'unknown section',
      });
    }
  });
};
export const SessionViewV2 = ViewV2Fields.superRefine(checkSessionView);
export type SessionViewV2 = z.infer<typeof SessionViewV2>;

export type SuspendedSessionViewV2 = Suspended<SessionViewV2>;

/** The view of a session on a package v3 (M3b B-15). */
export const SessionViewV3 = SessionViewV3Fields.superRefine((view, ctx) => {
  checkSessionView(view, ctx);
  const voice = view.voice as typeof view.voice | undefined;
  if ((voice === undefined) !== (view.state === 'suspended_awaiting_reschedule')) {
    ctx.addIssue({ code: 'custom', path: ['voice'], message: VIEW_STATE_MESSAGE });
  }
});
export type SessionViewV3 = z.infer<typeof SessionViewV3>;
export type SuspendedSessionViewV3 = Omit<Suspended<SessionViewV3>, 'voice'>;

export const SessionStartResV2 = z.union([
  z.strictObject({
    sessionToken: Jws,
    expiresAt: Time,
    view: SessionViewV2.refine(isLive, { message: LIVE_VIEW_MESSAGE }),
    bufferKey: BufferKey.optional(),
  }),
  SubmittedStart,
  SuspendedStart,
]);
export type SessionStartResV2 = z.infer<typeof SessionStartResV2>;
export const SessionAttachResV2 = z.strictObject({
  view: SessionViewV2 as unknown as z.ZodType<
    SessionViewV2 | SuspendedSessionViewV2,
    SessionViewV2 | SuspendedSessionViewV2
  >,
  bufferKey: BufferKey.optional(),
});
export type SessionAttachResV2 = z.infer<typeof SessionAttachResV2>;
/** The attach answer of a session on a package v3. */
export const SessionAttachResV3 = z.strictObject({
  view: SessionViewV3 as unknown as z.ZodType<
    SessionViewV3 | SuspendedSessionViewV3,
    SessionViewV3 | SuspendedSessionViewV3
  >,
  bufferKey: BufferKey.optional(),
});
export type SessionAttachResV3 = z.infer<typeof SessionAttachResV3>;

const AnyView = z.union([SessionView, SessionViewV2, SessionViewV3]);
/**
 * Every answer of POST /v1/session/start from M3b on, for any package version (W0-9: the edge and the app take it over in
 * their streams). `settle` (B-20) lets the page that holds unsent voice chunks deliver them after the end: its token works
 * for the voice route and `buffer-key` only, and `voice` lists what the edge has as begun, as every ack and v3 view does: the
 * page before may never have heard that its start arrived. A withdrawn session answers its state and nothing else.
 */
export const SessionStartResM3b = z.union([
  z.strictObject({
    sessionToken: Jws,
    expiresAt: Time,
    view: AnyView.refine(isLive, { message: LIVE_VIEW_MESSAGE }),
    bufferKey: BufferKey.optional(),
  }),
  SubmittedStart.extend({
    settle: z
      .strictObject({
        sessionToken: Jws,
        expiresAt: Time,
        bufferKey: BufferKey.optional(),
        voice: z.array(VoiceView).max(200).optional(),
      })
      .optional(),
  }),
  z.strictObject({ state: z.literal('withdrawn') }),
  SuspendedStart,
]);
export type SessionStartResM3b = z.infer<typeof SessionStartResM3b>;

// M3a W2-5: what the app reads. `SessionView` and `SessionViewV2` stay the types of a live or finished view (`streamId`,
// `items` and `answers` present); a suspended session's view is a type of its own, told apart by `state`.
export type SuspendedStart = z.infer<typeof SuspendedStart>;
/** Every answer of POST /v1/session/start (M3b's, which hold D1's to M3a's). */
export type SessionStartAnswer = SessionStartResM3b;
/** Every answer of POST /v1/session/attach. */
export interface SessionAttachAnswer {
  view:
    | SessionView
    | SessionViewV2
    | SessionViewV3
    | SuspendedSessionView
    | SuspendedSessionViewV2
    | SuspendedSessionViewV3;
  bufferKey?: string | undefined;
}

/**
 * `GET /v1/session/items/:pos?afterSeq=n` (R5-45): in a forward-only section the DO serves the next position only
 * once its accepted high-water mark reaches `afterSeq`, else 409 `out_of_order` with `ackSeq`. Query text, digits only.
 */
export const ItemGetQuery = z.strictObject({
  afterSeq: z
    .string()
    .regex(/^[0-9]{1,15}$/)
    .transform(Number)
    .optional(),
  retake: z.literal('1').optional(), // M3b W1-19: the candidate asks for the voice question's one retake
});
export type ItemGetQuery = z.infer<typeof ItemGetQuery>;

// ---- The one mirror message (SessionDO -> trace-session-mirror queue and R2 mirror.json; §4.4) ----------------------

/**
 * What the DO decided about time and connectivity (M3a §3.7). The counters are context only, never a flag (rule 3,
 * A-8): the jobs store them where no app role and no integrity role can read them. Structural checks only, as the
 * mirrors: the consumer drops a message that does not parse, so a broken invariant must reach the database's checks.
 * `outageSecondsSum` is `sessions.outage_seconds_total`.
 */
export const SessionAuthorityMirror = z.strictObject({
  policyId: ConnectivityPolicyId,
  creditedSeconds: Tally,
  creditedResumes: Tally,
  reloginCount: Tally,
  amnestyRelogins: Tally, // SR2-5: re-logins inside RELOGIN_AMNESTY_UNTIL, which cost no credited resume
  streamCount: z.int().min(1),
  outageCount: Tally,
  outageSecondsSum: Tally,
  outagesNearThreshold: Tally,
  pausedEditRefusals: Tally,
  nonceMismatches: Tally,
  clockRegressions: Tally,
  chainHead: Sha256Hex,
  chainLength: Tally,
  lastEventSeq: Tally,
  suspendedAt: Time.nullable(),
  // The first 50 of each; the counts above go on.
  outages: z
    .array(
      z.strictObject({
        from: Time,
        to: Time,
        seconds: Tally,
        credited: z.boolean(),
        endedBy: z.enum(['contact', 'suspend']),
        servedBefore: z.array(Position).max(100),
      }),
    )
    .max(50),
  tails: z.array(z.strictObject({ streamId: Uuid, events: Tally, delaySeconds: Tally })).max(50),
});
export type SessionAuthorityMirror = z.infer<typeof SessionAuthorityMirror>;

/** M3b (§3.4): on every mirror and progress message, so `extra_time_seconds` is right from the first insert (SR2-2). */
const M3bMirrorAlways = {
  extraTimeSeconds: Tally.optional(),
  accommodationApplied: z.boolean().optional(),
  device: DeviceCheckSummary.optional(),
};
/** M3b: what a session leaves behind, on its last message. */
const M3bMirrorFinal = {
  ...M3bMirrorAlways,
  voice: z.array(VoiceMirror).max(200).optional(),
  diary: z.array(DiaryMirror).max(50).optional(),
  nudges: z.array(NudgeMirror).max(3).optional(),
};
/** M3b B-17: a retake's row names the item it replaces; both are served at the same section and position. */
const M3bServed = {
  attempt: z.union([z.literal(1), z.literal(2)]).optional(),
  retakeOf: Uuid.optional(),
  retakeReason: RetakeReason.optional(),
  /**
   * M4 (specs/m4-capture-integrity.md §12.2): inputs of M5's scoring. `assessable` false: the item could not be answered for a
   * reason that is not the candidate's choice; never which. `activeMs`: from the first edit to the end of the item, without
   * pauses and credited outages. Both absent from an edge of before M4.
   */
  assessable: z.boolean().optional(),
  activeMs: z.int().min(0).optional(),
};

/** The D1 mirror message (v1 sessions and the sweep's re-enqueued v1 mirror.json files). */
export const SessionMirrorMessageV1 = z.strictObject({
  v: z.literal(1),
  jobKind: z.literal('session_mirror'),
  mirrorSeq: z.int().min(1), // M3a: one counter per session across progress and final mirrors
  jobKey: z.string(), // `${sessionId}:session_mirror:${rulesetVersionId}`; later stages derive their own keys (L-6, L-20)
  sessionId: z.uuid(),
  orgId: z.uuid(),
  invitationId: z.uuid(),
  testVersionId: z.uuid(),
  rulesetVersionId: z.uuid(),
  consentId: z.uuid(),
  state: z.enum(['submitted', 'auto_submitted']),
  receiptRef: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{8}$/),
  startedAt: z.iso.datetime(),
  deadlineAt: z.iso.datetime(),
  submittedAt: z.iso.datetime(),
  lastEventSeq: z.number().int().min(0), // the last session-global gseq (L-14)
  streamCount: z.number().int().min(1),
  resumeCount: z.number().int().min(0),
  served: z.array(
    z.strictObject({
      position: z.number().int(),
      itemVersionId: z.uuid(),
      servedAt: z.iso.datetime(),
      nonceSha256: Sha256Hex.optional(), // M3a A-11; an item served before M3a has none
    }),
  ),
  evidence: z.strictObject({
    finalKey: z.string(),
    finalSha256: z.string(),
    eventsKey: z.string(),
    eventsSha256: z.string(),
    chainKey: z.string(), // M3a A-10: chain.ndjson
    chainSha256: Sha256Hex,
  }),
  authority: SessionAuthorityMirror, // M3a §3.7
  replay: z.enum(['ok', 'mismatch']),
  probeAnswered: z.boolean().optional(), // M4: whether probe.json holds an answer; absent: no last question was asked
  signalCatalogVersion: z.string(),
  coverage: z.strictObject({
    activeMs: z.number().int().min(0),
    coveredMs: z.number().int().min(0),
  }),
  gaps: z
    .array(
      z.strictObject({
        from: z.iso.datetime(),
        to: z.iso.datetime(),
        label: z.literal('connectivity'),
      }),
    )
    .max(50),
  photo: z
    .strictObject({
      key: z.string(),
      sha256: z.string(),
      bytes: z.number().int(),
      mime: z.literal('image/jpeg'),
      blurredOnDevice: z.literal(true),
    })
    .nullable(),
  photoSkippedReason: PhotoSkippedReason.nullable(),
  ...M3bMirrorFinal,
  /** The candidate withdrew after the end, before this message was sent (§3.6). */
  withdrawnAfterEndAt: Time.optional(),
});
export type SessionMirrorMessageV1 = z.infer<typeof SessionMirrorMessageV1>;

/**
 * The v2 mirror (package v2 sessions; R5-19, R5-42). Served rows gain their section, variant, option order and draw
 * seed hash; `draws` lists, per entered pool section, the drawn item versions in draw order with a parallel list of
 * variant ids (null for an item that is not parameterised). `poolSectionIds` names every pool section of the test
 * version. The schema is structural only (strict shapes, bounds): D1's consumer acks a schema failure with no retry,
 * so the cross-field invariants live in `checkMirrorV2`, which the mirror stage runs so that a violation retries and
 * reaches the DLQ with an error report (R5-8, R5-42). Positions are checked by the jobs code.
 */
export const SessionMirrorMessageV2 = SessionMirrorMessageV1.extend({
  v: z.literal(2),
  served: z
    .array(
      z.strictObject({
        position: z.number().int(),
        itemVersionId: z.uuid(),
        servedAt: z.iso.datetime(),
        sectionId: z.uuid(),
        itemVariantId: z.uuid().optional(),
        optionOrder: z.array(OptionId).min(2).max(6).optional(),
        drawSeedSha256: Sha256Hex.optional(),
        nonceSha256: Sha256Hex.optional(), // as v1
        ...M3bServed,
      }),
    )
    .max(100),
  poolSectionIds: z.array(z.uuid()).max(10),
  draws: z
    .array(
      z.strictObject({
        sectionId: z.uuid(),
        itemVersionIds: z.array(z.uuid()).min(1).max(100),
        itemVariantIds: z.array(z.uuid().nullable()).min(1).max(100),
      }),
    )
    .max(10),
  // M4 (§6.4): a session of bundle b2 only; an edge of before M4 sends none of them.
  evidence: SessionMirrorMessageV1.shape.evidence.extend({
    editsKey: z.string().optional(),
    editsSha256: Sha256Hex.optional(),
    warmupKey: z.string().optional(),
    warmupSha256: Sha256Hex.optional(),
    probeKey: z.string().optional(),
    probeSha256: Sha256Hex.optional(),
    integrityInputKey: z.string().optional(),
    integrityInputSha256: Sha256Hex.optional(),
  }),
  media: z.array(MediaMirror).max(20).optional(),
  /** What the pauses of a Strict test added to the deadline (M4-21). */
  strictPauseSeconds: z.int().min(0).max(300).optional(),
  labMode: z.boolean().optional(),
  warmupState: WarmupState.optional(),
});
export type SessionMirrorMessageV2 = z.infer<typeof SessionMirrorMessageV2>;

export const MIRROR_INVARIANT_CODES = [
  'duplicate_pool_section',
  'draw_not_pool_section',
  'duplicate_draw',
  'variant_ids_not_parallel',
  'item_drawn_twice',
  'too_many_drawn',
  'option_order_not_permutation',
  'served_missing_from_draw',
  'served_variant_mismatch',
  'retake_without_original',
] as const;
export type MirrorInvariantCode = (typeof MIRROR_INVARIANT_CODES)[number];

/** A v2 mirror message that parses but breaks a cross-field invariant. The message names the code only. */
export class MirrorInvariantError extends Error {
  readonly code: MirrorInvariantCode;
  constructor(code: MirrorInvariantCode) {
    super(`mirror v2 invariant: ${code}`);
    this.name = 'MirrorInvariantError';
    this.code = code;
  }
}

/**
 * The cross-field invariants of a parsed v2 mirror message; throws MirrorInvariantError on the first one broken.
 * Every served item of a pool section is in that section's draw with the drawn variant (R5-42); draws belong to pool
 * sections, one per section, with a variant entry per item and no repeat; at most 100 items are drawn in total (R5-9).
 */
export function checkMirrorV2(
  msg: Pick<SessionMirrorMessageV2, 'served' | 'poolSectionIds' | 'draws'>,
): void {
  const fail = (code: MirrorInvariantCode): never => {
    throw new MirrorInvariantError(code);
  };
  const pool = new Set(msg.poolSectionIds);
  if (pool.size !== msg.poolSectionIds.length) fail('duplicate_pool_section');
  const drawOf = new Map<string, SessionMirrorMessageV2['draws'][number]>();
  let drawn = 0;
  for (const draw of msg.draws) {
    if (!pool.has(draw.sectionId)) fail('draw_not_pool_section');
    if (drawOf.has(draw.sectionId)) fail('duplicate_draw');
    if (draw.itemVariantIds.length !== draw.itemVersionIds.length) fail('variant_ids_not_parallel');
    if (new Set(draw.itemVersionIds).size !== draw.itemVersionIds.length) fail('item_drawn_twice');
    drawOf.set(draw.sectionId, draw);
    drawn += draw.itemVersionIds.length;
  }
  if (drawn > 100) fail('too_many_drawn');
  for (const row of msg.served) {
    if (row.optionOrder !== undefined && new Set(row.optionOrder).size !== row.optionOrder.length) {
      fail('option_order_not_permutation');
    }
    if (row.attempt === 2) {
      // M3b B-18: the replacement is in no stored draw; what it replaces was served at the same place.
      const original = msg.served.some(
        (o) =>
          o.attempt !== 2 &&
          o.itemVersionId === row.retakeOf &&
          o.sectionId === row.sectionId &&
          o.position === row.position,
      );
      if (!original || row.retakeReason === undefined) fail('retake_without_original');
      if (drawOf.get(row.sectionId)?.itemVersionIds.includes(row.itemVersionId)) {
        fail('retake_without_original');
      }
      continue;
    }
    if (row.retakeOf !== undefined || row.retakeReason !== undefined)
      fail('retake_without_original');
    if (!pool.has(row.sectionId)) continue;
    const draw = drawOf.get(row.sectionId);
    const at = draw === undefined ? -1 : draw.itemVersionIds.indexOf(row.itemVersionId);
    if (draw === undefined || at < 0) return fail('served_missing_from_draw');
    if ((row.itemVariantId ?? null) !== draw.itemVariantIds[at]) fail('served_variant_mismatch');
  }
}

/** What `workers/jobs` parses (R5-8): v1 and v2, accepted before the edge emits v2 (deploy api -> jobs -> edge). */
export const SessionMirrorMessage = z.discriminatedUnion('v', [
  SessionMirrorMessageV1,
  SessionMirrorMessageV2,
]);
export type SessionMirrorMessage = z.infer<typeof SessionMirrorMessage>;

/**
 * The mirror of a session that is not final (M3a §3.7): at start, at each section close (package v2), at suspension
 * and after a suspended session's tail batches. Ids, times and counts only: no answer, event list, nonce or key. It
 * never starts a quality or integrity stage.
 */
export const SessionProgressMessage = z.strictObject({
  v: z.literal(1),
  jobKind: z.literal('session_progress'),
  mirrorSeq: z.int().min(1),
  kind: z.enum(['start', 'section', 'suspend', 'tail']),
  sessionId: Uuid,
  orgId: Uuid,
  invitationId: Uuid,
  testVersionId: Uuid,
  rulesetVersionId: Uuid,
  consentId: Uuid,
  receiptRef: Receipt.shape.receiptRef,
  state: z.enum(['in_progress', 'suspended_awaiting_reschedule']),
  startedAt: Time,
  deadlineAt: Time,
  authority: SessionAuthorityMirror,
  ...M3bMirrorAlways,
  // `suspend` and `tail` only (SR2-3): no final message may ever come, and the audio needs its rows.
  // `draws` and `poolSectionIds` come with `served`: the jobs find each row's place in its section from them.
  served: SessionMirrorMessageV2.shape.served.optional(),
  poolSectionIds: SessionMirrorMessageV2.shape.poolSectionIds.optional(),
  draws: SessionMirrorMessageV2.shape.draws.optional(),
  voice: M3bMirrorFinal.voice,
  // Also on `suspend` and `tail` only: the status page lists every stored picture (AT-M3b-20).
  photo: SessionMirrorMessageV1.shape.photo.optional(),
  // M4: the pictures as the photo, so that a suspended session's are checked too (A4-29); the other two because this message makes
  // the row of the session and moves its deadline. Only for bundle b2.
  media: SessionMirrorMessageV2.shape.media,
  labMode: SessionMirrorMessageV2.shape.labMode,
  strictPauseSeconds: SessionMirrorMessageV2.shape.strictPauseSeconds,
});
export type SessionProgressMessage = z.infer<typeof SessionProgressMessage>;

/**
 * The last message of a session its candidate withdrew from during the test (M3b W0-10). A kind of its own: no quality or
 * integrity stage can start from it, by its type (rules 1, 2). It has no submit time and no final answers.
 */
export const SessionWithdrawnMessage = z.strictObject({
  ...SessionProgressMessage.omit({ kind: true, served: true }).shape,
  jobKind: z.literal('session_withdrawn'),
  state: z.literal('withdrawn'),
  withdrawnAt: Time,
  lastEventSeq: Tally,
  /** The rows of a package v1 session, which have no section, or of a later one. */
  served: z.union([SessionMirrorMessageV2.shape.served, SessionMirrorMessageV1.shape.served]),
  evidence: SessionMirrorMessageV1.shape.evidence.omit({ finalKey: true, finalSha256: true }),
  photo: SessionMirrorMessageV1.shape.photo,
  photoSkippedReason: PhotoSkippedReason.nullable(),
  ...M3bMirrorFinal,
});
export type SessionWithdrawnMessage = z.infer<typeof SessionWithdrawnMessage>;

/**
 * The served rows of a progress or withdrawn message, checked as a final v2 mirror's (`checkMirrorV2`), or null when it has
 * none with a section (a package v1 session, or a start or section message). Rows without their draws are refused: the
 * jobs could only guess their place.
 */
export function servedRowsOf(
  msg: SessionProgressMessage | SessionWithdrawnMessage,
): Pick<SessionMirrorMessageV2, 'served' | 'poolSectionIds' | 'draws'> | null {
  const rows = msg.served ?? [];
  const served = rows.filter(
    (row): row is SessionMirrorMessageV2['served'][number] => 'sectionId' in row,
  );
  if (served.length !== rows.length) return null;
  if (served.length === 0 && msg.draws === undefined) return null;
  if (msg.draws === undefined || msg.poolSectionIds === undefined) {
    throw new MirrorInvariantError('served_missing_from_draw');
  }
  const found = { served, poolSectionIds: msg.poolSectionIds, draws: msg.draws };
  checkMirrorV2(found);
  return found;
}

/** Every message on the trace-session-mirror queue (M3a §5), and what the sweep replays from R2. */
export const MirrorQueueMessage = z.discriminatedUnion('jobKind', [
  SessionMirrorMessage,
  SessionProgressMessage,
  SessionWithdrawnMessage,
]);
export type MirrorQueueMessage = z.infer<typeof MirrorQueueMessage>;

// ---- CandidateRpc (service binding edge -> services/api; §4.2) --------------------------------------------------
// Internal, validated inside api. Methods after lobbyMint receive the raw lobby token and re-verify it there.

/**
 * `sessionLive` (M2, R5-66 c; build-notes "B4 first reviews" a): the edge's `SessionDO.peek()` for a drive row the
 * api answered with a schedule; when true the api treats the row as started (`schedule: null`), so a candidate whose
 * `sessionStarted` failed is never shown `window_missed` and resumes through the lobby OTP.
 */
export const InviteResolveRpcIn = z.strictObject({
  token: LinkToken,
  sessionLive: z.boolean().optional(),
});
export const InviteResolveRpcOut = z
  .strictObject({
    invitationId: Uuid,
    orgId: Uuid,
    candidateId: Uuid,
    state: InvitationState,
    title: z.string().min(1).max(200).optional(),
    durationMinutes: z.int().min(1).max(120).optional(),
    schedule: CandidateSchedule.nullable().optional(),
    usesCamera: z.boolean().optional(), // M4: as InviteResolveRes
  })
  .refine(scheduleFitsState, { message: 'schedule_after_start' });

/**
 * The edge hands api the OTP; api resolves the address itself, so no address crosses this boundary. M2: `purpose`
 * picks the lobby or manage email copy (R5-22); `sessionLive` comes from `SessionDO.peek()` for a drive row (R5-66 c).
 */
export const MessagingSendRpcIn = z.strictObject({
  invitationId: Uuid,
  orgId: Uuid,
  code: OtpCode,
  idempotencyKey: z.string().min(1).max(200),
  purpose: OtpPurpose.optional(),
  sessionLive: z.boolean().optional(),
});
export const MessagingSendRpcOut = z.strictObject({ ok: z.literal(true) });

/** The edge generates the lobby nonce at each OTP verify and keeps its hash; api puts the nonce in the token. */
export const LobbyMintRpcIn = z.strictObject({
  invitationId: Uuid,
  orgId: Uuid,
  nonce: Nonce,
  sessionLive: z.boolean().optional(),
});
export const LobbyMintRpcOut = z.strictObject({
  lobbyToken: Jws,
  expiresAt: Time,
  next: LobbyNext,
  /**
   * M3b B-43. Optional: api leaves it out when a started test is resumed without its second login (W2-3). The flags are
   * not api's to know: the edge adds them from its lobby record.
   * M4 (R2): `hasWriting` false: the test has no written or typing question, so a warm-up has nothing to do and `warmup/begin`
   * answers `left_out`. The edge keeps it in its lobby record and tells no page. Left out for a test of bundle b1.
   */
  lobby: LobbyContext.omit({ flags: true })
    .extend({ hasWriting: z.boolean().optional() })
    .optional(),
});

export const AgeDeclareRpcIn = z.strictObject({ lobbyToken: Jws, adult: z.boolean() });
/** `blocked: true` -> the edge answers 403 `not_eligible` (the invitation is now `blocked_age`). */
export const AgeDeclareRpcOut = z.strictObject({ blocked: z.boolean() });

export const NoticeGetRpcIn = z.strictObject({ lobbyToken: Jws, language: Language.optional() });
export const NoticeGetRpcOut = NoticeRes;

export const ConsentRecordRpcIn = z.strictObject({
  lobbyToken: Jws,
  language: Language.optional(),
  noticeVersionId: Uuid,
  renderedSha256: Sha256Hex,
  accepted: z.literal(true),
});
export const ConsentRecordRpcOut = z.strictObject({ ok: z.literal(true) });

export const PhotoPermitRpcIn = z.strictObject({ lobbyToken: Jws });
export const PhotoPermitRpcOut = z.strictObject({
  orgId: Uuid,
  sessionId: Uuid,
  locked: z.boolean(),
});

export const SessionGrantRpcIn = z.strictObject({
  lobbyToken: Jws,
  rulesAcknowledged: z.literal(true),
  photo: PhotoChoice,
  sessionLive: z.boolean().optional(),
});
/** M2 R5-63: a drive row's start window, returned with a first start (never a resume); SessionDO re-checks it. */
const StartWindow = z
  .strictObject({ nb: Time, na: Time })
  .refine((w) => Date.parse(w.na) > Date.parse(w.nb), { message: 'na_after_nb' });
export const SessionGrantRpcOut = z
  .strictObject({
    resume: z.boolean(),
    startedAt: Time.nullable(),
    durationSeconds: z.int().min(60).max(7200),
    sessionToken: Jws,
    nonce: Nonce,
    packageKey: z.string().min(1).max(256),
    packageSha256: Sha256Hex,
    testVersionId: Uuid,
    rulesetVersionId: Uuid,
    consentId: Uuid,
    adultConfirmed: z.literal(true),
    sessionId: Uuid,
    sw: StartWindow.optional(),
    // M3b B-12: from the decided request in the database, never from the client. Required: a missing value would take
    // granted time away without a word. The seconds are an upper bound: a timed test sums its sections' floors.
    grantedPct: z.int().min(0).max(100),
    extraTimeSeconds: z.int().min(0).max(7200),
    support: SupportContact, // W0-21: the session pins it for the help panel
    // M4 (A4-14): only for a drive in lab mode, else left out, never false: an edge of before M4 refuses a key it does not know.
    labMode: z.literal(true).optional(),
  })
  // `startedAt` is the stored, set-once start of a session that already began: only a resume has one.
  .refine((out) => out.startedAt === null || out.resume, {
    message: 'startedAt belongs to a resume only',
  })
  .refine((out) => out.sw === undefined || !out.resume, { message: 'sw belongs to a first start' });

export const SessionStartedRpcIn = z.strictObject({
  invitationId: Uuid,
  orgId: Uuid,
  sessionId: Uuid,
  startedAt: Time,
});
export const SessionStartedRpcOut = z.strictObject({ startedAt: Time });

/** D1's nine CandidateRpc methods; CandidateRpcSchemas below adds the M2 portal methods. */
const D1CandidateRpcSchemas = {
  inviteResolve: { in: InviteResolveRpcIn, out: InviteResolveRpcOut },
  messagingSend: { in: MessagingSendRpcIn, out: MessagingSendRpcOut },
  lobbyMint: { in: LobbyMintRpcIn, out: LobbyMintRpcOut },
  ageDeclare: { in: AgeDeclareRpcIn, out: AgeDeclareRpcOut },
  noticeGet: { in: NoticeGetRpcIn, out: NoticeGetRpcOut },
  consentRecord: { in: ConsentRecordRpcIn, out: ConsentRecordRpcOut },
  photoPermit: { in: PhotoPermitRpcIn, out: PhotoPermitRpcOut },
  sessionGrant: { in: SessionGrantRpcIn, out: SessionGrantRpcOut },
  sessionStarted: { in: SessionStartedRpcIn, out: SessionStartedRpcOut },
} as const;

// ---- M2 portal (R5-19, R5-21, R5-24; E25, rule 5) ---------------------------------------------------------------
// The portal token (typ `portal`, 1,800 s) is minted after an OTP with purpose `manage` and accepted only on
// GET /v1/portal/slots and POST /v1/portal/reschedule. Availability is a boolean, never a count.

export const PortalSlotsRes = z.strictObject({
  slots: z.array(z.strictObject({ slotId: Uuid, startsAt: Time, available: z.boolean() })).max(500),
});
export type PortalSlotsRes = z.infer<typeof PortalSlotsRes>;
export const PortalRescheduleReq = z.strictObject({ toSlotId: Uuid });
export type PortalRescheduleReq = z.infer<typeof PortalRescheduleReq>;
/** The answer of POST /v1/portal/reschedule (and of the portalReschedule RPC): the new slot's start, nothing else. */
export const PortalRescheduleRes = z.strictObject({ ok: z.literal(true), slotStartsAt: Time });
export type PortalRescheduleRes = z.infer<typeof PortalRescheduleRes>;

/**
 * The answer of POST /v1/otp/verify when the challenge was issued with purpose `manage` (R5-19: the purpose stored
 * at issue decides; a manage code never mints a lobby token): the portal token only, no lobby token and no next step.
 */
export const OtpVerifyPortalRes = z.strictObject({ portalToken: Jws, expiresAt: Time });
export type OtpVerifyPortalRes = z.infer<typeof OtpVerifyPortalRes>;
/** What the candidate app parses from POST /v1/otp/verify: D1's lobby shape or the portal shape, never a mix. */
export const OtpVerifyAnyRes = z.union([OtpVerifyRes, OtpVerifyPortalRes]);
export type OtpVerifyAnyRes = z.infer<typeof OtpVerifyAnyRes>;

/** `SessionDO.peek()` (R5-66 c): read-only, whether the per-invitation DO already holds a session. */
export const SessionPeekRes = z.strictObject({ live: z.boolean() });
export type SessionPeekRes = z.infer<typeof SessionPeekRes>;

/**
 * The portal CandidateRpc methods (R5-23), merged into CandidateRpcSchemas at the M2 Wave 2 merge (B2 api, B4 edge).
 * `portalCheck` (SEC-B6-1) is the edge's pre-check before it issues a `manage` code: the portalMint input without its
 * nonce (no code is verified yet), answered { ok: true } or a reschedule refusal, so a refused manage request issues
 * no challenge and sends no email.
 */
export const PortalRpcSchemas = {
  portalCheck: {
    in: z.strictObject({
      invitationId: Uuid,
      orgId: Uuid,
      sessionLive: z.boolean().optional(),
      purpose: PortalPurpose.optional(),
    }),
    out: OkRes,
  },
  // `sessionLive` (R5-66 c): a live DO session counts as started; the api refuses a self-reschedule while it is true.
  portalMint: {
    in: z.strictObject({
      invitationId: Uuid,
      orgId: Uuid,
      nonce: Nonce,
      sessionLive: z.boolean().optional(),
      purpose: PortalPurpose.optional(),
    }),
    out: OtpVerifyPortalRes,
  },
  portalSlots: { in: z.strictObject({ portalToken: Jws }), out: PortalSlotsRes },
  portalReschedule: {
    in: z.strictObject({ portalToken: Jws, toSlotId: Uuid, sessionLive: z.boolean().optional() }),
    out: PortalRescheduleRes,
  },
} as const;

/** Every CandidateRpc method (D1's nine, M2's four, M3b's four); the api and the edge type every method from it. */
export const CandidateRpcSchemas = {
  ...D1CandidateRpcSchemas,
  ...PortalRpcSchemas,
  ...M3bRpcSchemas,
} as const;

// ---- Inferred types for every exported wire schema (the edge, the api and the candidate app import types only) -------

export type LinkToken = z.infer<typeof LinkToken>;
export type InvitationState = z.infer<typeof InvitationState>;
export type SessionState = z.infer<typeof SessionState>;
export type PhotoSkippedReason = z.infer<typeof PhotoSkippedReason>;
export type LobbyNext = z.infer<typeof LobbyNext>;
export type OkRes = z.infer<typeof OkRes>;

export type InviteResolveReq = z.infer<typeof InviteResolveReq>;
export type OtpRequestReq = z.infer<typeof OtpRequestReq>;
export type OtpRequestRes = z.infer<typeof OtpRequestRes>;
export type OtpVerifyReq = z.infer<typeof OtpVerifyReq>;
export type OtpVerifyRes = z.infer<typeof OtpVerifyRes>;
export type AgeDeclareReq = z.infer<typeof AgeDeclareReq>;
export type NoticeRes = z.infer<typeof NoticeRes>;
export type ConsentReq = z.infer<typeof ConsentReq>;
export type PhotoRes = z.infer<typeof PhotoRes>;
export type SessionStartReq = z.infer<typeof SessionStartReq>;
export type SessionStartRes = z.infer<typeof SessionStartRes>;
export type SessionAttachRes = z.infer<typeof SessionAttachRes>;
export type EventBatchReq = z.infer<typeof EventBatchReq>;
export type EventBatchAck = z.infer<typeof EventBatchAck>;
export type SubmitReq = z.infer<typeof SubmitReq>;
export type CandidateErrorBody = z.infer<typeof CandidateErrorBody>;
export type OutOfOrderBody = z.infer<typeof OutOfOrderBody>;

export type InviteResolveRpcIn = z.infer<typeof InviteResolveRpcIn>;
export type InviteResolveRpcOut = z.infer<typeof InviteResolveRpcOut>;
export type MessagingSendRpcIn = z.infer<typeof MessagingSendRpcIn>;
export type MessagingSendRpcOut = z.infer<typeof MessagingSendRpcOut>;
export type LobbyMintRpcIn = z.infer<typeof LobbyMintRpcIn>;
export type LobbyMintRpcOut = z.infer<typeof LobbyMintRpcOut>;
export type AgeDeclareRpcIn = z.infer<typeof AgeDeclareRpcIn>;
export type AgeDeclareRpcOut = z.infer<typeof AgeDeclareRpcOut>;
export type NoticeGetRpcIn = z.infer<typeof NoticeGetRpcIn>;
export type NoticeGetRpcOut = z.infer<typeof NoticeGetRpcOut>;
export type ConsentRecordRpcIn = z.infer<typeof ConsentRecordRpcIn>;
export type ConsentRecordRpcOut = z.infer<typeof ConsentRecordRpcOut>;
export type PhotoPermitRpcIn = z.infer<typeof PhotoPermitRpcIn>;
export type PhotoPermitRpcOut = z.infer<typeof PhotoPermitRpcOut>;
export type SessionGrantRpcIn = z.infer<typeof SessionGrantRpcIn>;
export type SessionGrantRpcOut = z.infer<typeof SessionGrantRpcOut>;
export type SessionStartedRpcIn = z.infer<typeof SessionStartedRpcIn>;
export type SessionStartedRpcOut = z.infer<typeof SessionStartedRpcOut>;
