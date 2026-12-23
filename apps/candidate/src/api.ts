// The candidate app's only network client and its only `fetch` caller (specs/d1-demo-slice.md §4.2, §4.7).
// It talks to the edge Worker only: JSON with `Content-Type: application/json` exactly, `Authorization: Bearer` (no
// cookies, no credentials), and narrows every answer by status plus a small hand check, because the bundle imports the
// zod contracts as types only (spec D3). Errors are the edge's constant codes; a body that does not fit is read
// defensively. Nothing here logs: a token, code, link or answer never reaches the logger.
import type {
  AccommodationsReq,
  AccommodationsRes,
  AgeDeclareReq,
  CandidateErrorCode,
  CandidateSchedule,
  ConsentReq,
  EventBatchAck,
  EventBatchReqV3,
  ExtraTimeStartNowRes,
  ExtraTimeState,
  InviteResolveRes,
  Language,
  LobbyContext,
  NoticeRes,
  OkRes,
  OtpPurpose,
  OtpRequestRes,
  OtpVerifyAnyRes,
  PhotoRes,
  PortalRescheduleRes,
  PortalSlotsRes,
  PortalStatusRes,
  Receipt,
  ServedItem,
  ServedItemV2,
  ServedItemV3,
  SessionAttachAnswer,
  SessionStartAnswer,
  SessionStartReq,
  SessionView,
  SessionViewV2,
  SessionViewV3,
  SubmitReq,
  SuspendedSessionView,
  SuspendedSessionViewV2,
  SuspendedSessionViewV3,
  VoiceChunkRes,
  VoiceView,
  WithdrawReq,
  WithdrawRes,
} from '@trace/shared/contracts/candidate';
import { VOICE_POLICY_V1, type VoiceMime } from '@trace/shared/voice-policy';

/** A view with sections that have rules: v2 (M1, R5-9), or v3 (M3b B-15), which adds voice questions. */
export type SectionedView = SessionViewV2 | SessionViewV3;
/** A view of a live or finished session: `v` tells v1 (D1, without it), v2 and v3 apart. */
export type AnyView = SessionView | SectionedView;
/** What attach answers on a suspended session (M3a §3.4, W2-5): no stream, items, answers or receipt. */
export type SuspendedView = SuspendedSessionView | SuspendedSessionViewV2 | SuspendedSessionViewV3;
/** An item with its serve nonce (M3a A-11, W2-4): every answer event of the position carries it back as `n`. */
export type Served<Item> = Item & { nonce: string };
/** A served item of any package version. */
export type AnyItem = Served<ServedItem> | Served<ServedItemV2> | Served<ServedItemV3>;
/** An ack with the fields M3a adds (W2-4). */
export type FullAck = EventBatchAck & {
  ackStreamId: string;
  connectivity: { creditedSeconds: number; creditedResumes: number };
};

export const isSuspendedView = (view: SessionAttachAnswer['view']): view is SuspendedView =>
  view.state === 'suspended_awaiting_reschedule';

/** The time a view says was given back so far, in seconds (M3a §5). */
export const creditedSecondsOf = (view: AnyView): number => view.connectivity?.creditedSeconds ?? 0;

/** Whether the sections of this view have rules, states and deadlines: v2 and v3. */
export const isV2 = (view: AnyView): view is SectionedView => 'v' in view;
/** Whether this session can have voice questions. */
export const isV3 = (view: AnyView): view is SessionViewV3 => 'v' in view && view.v === 3;

/** Item images (R5-66 e): only these types, at most 1 MiB (the edge's own cap, item-media.ts). */
export const ITEM_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type ItemImageType = (typeof ITEM_IMAGE_TYPES)[number];
export const ITEM_IMAGE_MAX_BYTES = 1_048_576;

/** The bytes of one item image, as the edge served them. Never stored; the screen shows them as a `data:` URL. */
export interface ItemImage {
  type: ItemImageType;
  bytes: Uint8Array;
}

/** The edge's status for each constant code; api.test.ts checks it equals the contract's table. */
export const ERROR_STATUS: Record<CandidateErrorCode, number> = {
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
  section_closed: 410,
  out_of_order: 409,
  // M2 (R5-23): the start window, the lobby window, and the three self-reschedule refusals (each has its own copy).
  outside_start_window: 409,
  lobby_closed: 409,
  reschedule_used: 409,
  too_late_to_reschedule: 409,
  slot_full: 409,
  suspended: 409,
  stream_closed: 409,
  // M3b (§6).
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
};

/** A constant code, `network` (no answer reached us) or `unexpected` (an answer that fits no contract). */
export type ApiCode = CandidateErrorCode | 'network' | 'unexpected';

export interface ApiFailure {
  ok: false;
  code: ApiCode;
  /** HTTP status, 0 for a network failure. */
  status: number;
  retryAfterSeconds?: number;
  /** 409 `out_of_order` or `stream_closed`: the stream's high-water mark; resend or carry from `ackSeq + 1`. */
  ackSeq?: number;
  /** 409 `stream_closed` (M3a W2-6): the closed stream, which `ackSeq` counts. */
  streamId?: string;
  /**
   * 409 `out_of_order` on events (R5-67) and `stream_closed` (W2-16): the seqs of what the edge has that it recorded as
   * refused, checked as an ack's (distinct, each <= `ackSeq`, at most 100). Absent when none.
   */
  refusedSeqs?: number[];
}

export type ApiResult<T> = { ok: true; value: T } | ApiFailure;

/** Codes and failures the app treats as "offline": nothing reached the server, or it is unavailable (RT-1, RT-11). */
export const isOffline = (f: ApiFailure): boolean =>
  f.code === 'network' || f.code === 'unavailable' || f.code === 'unexpected';

/**
 * How a session route says that this page can go on no more: another page has the session, the candidate withdrew (from another
 * page), or its token is no good.
 */
export type SessionOver = 'superseded' | 'withdrawn' | 'invalid';
export const sessionOver = (code: ApiCode): SessionOver =>
  code === 'superseded' || code === 'withdrawn' ? code : 'invalid';

// ---- The edge origin (fail closed) ----------------------------------------------------------------------------

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

/**
 * The edge origin from the build (`VITE_EDGE_ORIGIN`): an `https:` origin, or `http:` on 127.0.0.1 / localhost only,
 * with no path, query, fragment or user info. Anything else is null and the app shows "unavailable" (never a guess).
 */
export const resolveEdgeOrigin = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.trim() !== value || value === '') return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const secure = url.protocol === 'https:';
  const local = url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  if (!secure && !local) return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') return null;
  if (value !== url.origin && value !== `${url.origin}/`) return null;
  return url.origin;
};

// ---- Hand checks ------------------------------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isText = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length >= 1 && v.length <= max;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const isTime = (v: unknown): v is string =>
  typeof v === 'string' && ISO.test(v) && Number.isFinite(Date.parse(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const isSha = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const JWS = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const isJws = (v: unknown): v is string => typeof v === 'string' && v.length <= 2048 && JWS.test(v);
const oneOf =
  <T extends string>(...values: T[]) =>
  (v: unknown): v is T =>
    typeof v === 'string' && (values as string[]).includes(v);
const isOptionId = (v: unknown): v is string => isText(v, 64);
const isPosition = (v: unknown): v is number => isInt(v, 1);
const isServeNonce = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v);
const isBufferKey = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v);
const optionalBufferKey = (v: unknown): boolean => v === undefined || isBufferKey(v);

const isInvitationState = oneOf(
  'created',
  'sent',
  'otp_verified',
  'started',
  'submitted',
  'expired',
  'revoked',
  'blocked_age',
  'withdrawn',
);
/** A live or finished session: the states whose view has a stream, items and answers. */
const isOpenState = oneOf('in_progress', 'submitted', 'auto_submitted');
const SUSPENDED = 'suspended_awaiting_reschedule';
const isSessionState = (v: unknown): boolean => isOpenState(v) || v === SUSPENDED;
const isLobbyNext = oneOf('age', 'consent', 'deviceCheck', 'photo', 'start');
const isItemKind = oneOf('mcq', 'written');
const isItemKindV3 = oneOf('mcq', 'written', 'voice');
const isLanguage = oneOf('en', 'hi');

export const isOk = (v: unknown): v is OkRes => isObj(v) && v['ok'] === true;

/** Every own key of `v` is one of `keys` (the contract's strict objects: an unknown key, such as a count, fails). */
const onlyKeys = (v: Obj, keys: readonly string[]): boolean =>
  Object.keys(v).every((k) => keys.includes(k));

/** `v` is an object with exactly these keys, each of which passes; a key with `?` may be missing. */
const isExactly = (v: unknown, checks: Record<string, (x: unknown) => boolean>): v is Obj =>
  isObj(v) &&
  Object.keys(v).every((k) => Object.hasOwn(checks, k) || Object.hasOwn(checks, `${k}?`)) &&
  Object.entries(checks).every(([key, check]) =>
    key.endsWith('?')
      ? v[key.slice(0, -1)] === undefined || check(v[key.slice(0, -1)])
      : check(v[key]),
  );
const isBool = (v: unknown): boolean => typeof v === 'boolean';
const orNull =
  (check: (v: unknown) => boolean) =>
  (v: unknown): boolean =>
    v === null || check(v);
const intBetween = (min: number, max: number) => (v: unknown) => isInt(v, min, max);

// ---- M3b: accommodations, extra time, support, the status page (specs/m3b-candidate-experience.md §6) -------------

const isFlags = (v: unknown): boolean =>
  isExactly(v, { applied: isBool, cameraOff: isBool, micMonitoringOff: isBool });

const isExtraTime = (v: unknown): v is ExtraTimeState =>
  isExactly(v, {
    status: oneOf('auto_approved', 'pending', 'approved', 'denied', 'expired'),
    requestedPct: (x) => x === 25 || x === 50 || x === 75 || x === 100,
    grantedPct: orNull(intBetween(0, 100)),
    decisionDueAt: orNull(isTime),
  }) && (v['status'] === 'pending') === (v['grantedPct'] === null);

const WHATSAPP = /^\+[1-9][0-9]{7,14}$/;
const isSupport = (v: unknown): boolean =>
  isExactly(v, {
    email: orNull((x) => typeof x === 'string' && x.length <= 254),
    whatsapp: orNull((x) => typeof x === 'string' && WHATSAPP.test(x)),
  });

/** What the lobby screens need after a code (B-43): the candidate's own data. */
const isLobbyContext = (v: unknown): v is LobbyContext =>
  isExactly(v, {
    uses: (x) => isExactly(x, { voice: isBool, microphone: isBool }),
    'invitationEndsAt?': isTime,
    extraTimeAutoMaxPct: intBetween(0, 25),
    accommodationsDeclared: isBool,
    extraTime: orNull(isExtraTime),
    flags: orNull(isFlags),
    support: isSupport,
  });

export const isAccommodationsRes = (v: unknown): v is AccommodationsRes =>
  isExactly(v, {
    extraTime: orNull(isExtraTime),
    flags: isFlags,
    'extraTimeAutoMaxPct?': intBetween(0, 25),
  });
export const isExtraTimeStartNowRes = (v: unknown): v is ExtraTimeStartNowRes =>
  isExactly(v, { extraTime: isExtraTime });
/** `pending`: recorded, and completed shortly. */
export const isWithdrawRes = (v: unknown): v is WithdrawRes =>
  isExactly(v, { state: (x) => x === 'withdrawn', pending: isBool });

const isReceiptRef = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9A-HJKMNP-TV-Z]{8}$/.test(v);

/** GET /v1/portal/status (B-29, rules 1, 2, 5): its own facts only; any other key fails, so a score could not be shown. */
export const isPortalStatusRes = (v: unknown): v is PortalStatusRes =>
  isExactly(v, {
    title: (x) => isText(x, 200),
    progress: oneOf('not_started', 'in_progress', 'submitted', 'on_hold', 'withdrawn', 'closed'),
    consentLanguage: isLanguage,
    submittedAt: orNull(isTime),
    receiptRef: orNull(isReceiptRef),
    reportDueAt: orNull(isTime),
    extraTime: orNull(isExtraTime),
    support: isSupport,
    withdrawal: orNull((x) =>
      isExactly(x, { status: oneOf('recorded', 'processing', 'done'), requestedAt: isTime }),
    ),
    media: orNull((x) =>
      isExactly(x, {
        startPhoto: isBool,
        voiceAnswers: (list) =>
          isArrayOf(
            list,
            (a) =>
              isExactly(a, {
                number: isPosition,
                attempt: intBetween(1, VOICE_POLICY_V1.attemptsMax),
                durationMs: (n) => isInt(n),
                complete: isBool,
              }),
            0,
            200,
          ),
      }),
    ),
  });

/** One attempt at a voice question, in a view or an ack (B-17). */
const isVoiceView = (v: unknown): v is VoiceView =>
  isExactly(v, {
    position: isPosition,
    attempt: intBetween(1, VOICE_POLICY_V1.attemptsMax),
    state: oneOf('open', 'recorded', 'complete', 'incomplete', 'skipped'),
    retakeOffered: isBool,
  });
const isVoiceList = (v: unknown): boolean => isArrayOf(v, isVoiceView, 0, 200);

/** A piece of a recording that the edge has stored. */
export const isVoiceChunkRes = (v: unknown): v is VoiceChunkRes =>
  isExactly(v, { chunk: (x) => isInt(x), received: (x) => x === true });

const isScheduleMode = oneOf('open_window', 'scheduled');
const isSchedulePhase = oneOf(
  'wait_lobby',
  'lobby_open',
  'window_missed',
  'reschedule_offer',
  'closed',
);
const optionalTime = (v: unknown): boolean => v === undefined || isTime(v);
const SCHEDULE_KEYS = [
  'mode',
  'phase',
  'slotStartsAt',
  'lobbyOpensAt',
  'startWindowEndsAt',
  'deadlineAt',
] as const;

/** M2 (R5-23): where a drive invitation stands against its slot or window. Times only, never a count (rule 5). */
const isSchedule = (v: unknown): v is CandidateSchedule =>
  isObj(v) &&
  onlyKeys(v, SCHEDULE_KEYS) &&
  isScheduleMode(v['mode']) &&
  isSchedulePhase(v['phase']) &&
  optionalTime(v['slotStartsAt']) &&
  optionalTime(v['lobbyOpensAt']) &&
  optionalTime(v['startWindowEndsAt']) &&
  optionalTime(v['deadlineAt']);

/** R5-64 b: a schedule only for `created`, `sent` or `otp_verified`; a started or finished row never has one. */
const SCHEDULED_STATES: readonly string[] = ['created', 'sent', 'otp_verified'];

export const isInviteResolveRes = (v: unknown): v is InviteResolveRes =>
  isObj(v) &&
  isInvitationState(v['state']) &&
  (v['title'] === undefined || isText(v['title'], 200)) &&
  (v['durationMinutes'] === undefined || isInt(v['durationMinutes'], 1, 120)) &&
  (v['schedule'] === undefined ||
    v['schedule'] === null ||
    (isSchedule(v['schedule']) && SCHEDULED_STATES.includes(v['state'])));

export const isOtpRequestRes = (v: unknown): v is OtpRequestRes =>
  isObj(v) &&
  isInt(v['resendAfterSeconds'], 0, 3600) &&
  isInt(v['expiresInSeconds'], 1, 3600) &&
  v['channel'] === 'email';

/**
 * POST /v1/otp/verify (R5-19): D1's lobby shape, or (a code issued for `manage` or `status`) the portal shape with the
 * portal token only. Never a mix: an answer with a portal token has exactly the portal shape's keys.
 */
export const isOtpVerifyRes = (v: unknown): v is OtpVerifyAnyRes => {
  if (!isObj(v)) return false;
  if ('portalToken' in v)
    return (
      onlyKeys(v, ['portalToken', 'expiresAt']) && isJws(v['portalToken']) && isTime(v['expiresAt'])
    );
  return (
    isJws(v['lobbyToken']) &&
    isTime(v['expiresAt']) &&
    isLobbyNext(v['next']) &&
    // Absent when a started test is resumed without its second login (W2-3).
    (v['lobby'] === undefined || isLobbyContext(v['lobby']))
  );
};

const SLOT_KEYS = ['slotId', 'startsAt', 'available'] as const;

/** GET /v1/portal/slots (E25, rule 5): each slot is an id, a time and a boolean; any other key (a count) fails. */
export const isPortalSlotsRes = (v: unknown): v is PortalSlotsRes =>
  isObj(v) &&
  onlyKeys(v, ['slots']) &&
  Array.isArray(v['slots']) &&
  v['slots'].length <= 500 &&
  v['slots'].every(
    (s) =>
      isObj(s) &&
      onlyKeys(s, SLOT_KEYS) &&
      isUuid(s['slotId']) &&
      isTime(s['startsAt']) &&
      typeof s['available'] === 'boolean',
  );

/** POST /v1/portal/reschedule: the new slot's start, nothing else. */
export const isPortalRescheduleRes = (v: unknown): v is PortalRescheduleRes =>
  isObj(v) && onlyKeys(v, ['ok', 'slotStartsAt']) && v['ok'] === true && isTime(v['slotStartsAt']);

export const isNoticeRes = (v: unknown): v is NoticeRes =>
  isObj(v) &&
  isUuid(v['noticeVersionId']) &&
  isLanguage(v['language']) &&
  isText(v['bodyText'], 20000) &&
  isSha(v['renderedSha256']);

export const isPhotoRes = (v: unknown): v is PhotoRes =>
  isObj(v) && isSha(v['sha256']) && isInt(v['bytes'], 1, 512000);

export const isReceipt = (v: unknown): v is Receipt =>
  isObj(v) && isReceiptRef(v['receiptRef']) && isTime(v['submittedAt']);

const isAnswer = (v: unknown): boolean =>
  isObj(v) &&
  isPosition(v['position']) &&
  ((typeof v['text'] === 'string' && v['choice'] === undefined) ||
    (isOptionId(v['choice']) && v['text'] === undefined));

/** None of these keys has a value. */
const without = (v: Obj, keys: readonly string[]): boolean => keys.every((k) => v[k] === undefined);

const isArrayOf = (v: unknown, check: (x: unknown) => boolean, min: number, max: number) =>
  Array.isArray(v) && v.length >= min && v.length <= max && v.every(check);

/** The pinned policy's limits and the credit so far (M3a §5). */
const isViewConnectivity = (v: unknown): boolean =>
  isObj(v) &&
  typeof v['policyId'] === 'string' &&
  /^conn-v[0-9]{1,10}$/.test(v['policyId']) &&
  isInt(v['creditedSeconds']) &&
  isInt(v['creditedResumes']) &&
  isInt(v['creditMaxSeconds']) &&
  isInt(v['resumesMax']);

/** What M3b adds to every view: the candidate's own accommodation, extra time, notes and the employer's contact. */
const isM3bView = (v: Obj): boolean => {
  const optional = (key: string, check: (x: unknown) => boolean) =>
    v[key] === undefined || check(v[key]);
  return (
    optional('extraTimeSeconds', (x) => isInt(x)) &&
    optional('nudgesShown', intBetween(0, 3)) &&
    optional('language', isLanguage) &&
    optional('accommodationFlags', isFlags) &&
    optional('support', isSupport) &&
    optional('scratch', (x) => typeof x === 'string' && x.length <= 10_000)
  );
};

/** The fields of a v1 view that every state has. */
const isViewBase = (v: Obj): boolean =>
  isM3bView(v) &&
  isUuid(v['sessionId']) &&
  isTime(v['serverNow']) &&
  isTime(v['startedAt']) &&
  isTime(v['deadlineAt']) &&
  isViewConnectivity(v['connectivity']) &&
  v['heartbeatSeconds'] === 10 &&
  isText(v['title'], 200);

/** A suspended view has none of these (M3a §3.4). */
const hasNoContent = (v: Obj): boolean =>
  v['state'] === SUSPENDED && without(v, ['streamId', 'items', 'answers', 'receipt']);

/** A live or finished view: a finished one has its receipt, and only that one has. */
const isOpenView = (v: Obj): boolean =>
  isOpenState(v['state']) &&
  (v['state'] === 'in_progress' ? v['receipt'] === undefined : isReceipt(v['receipt']));

const isBaseV1 = (v: Obj): boolean =>
  isViewBase(v) &&
  typeof v['pasteBlocked'] === 'boolean' &&
  isArrayOf(
    v['sections'],
    (s) => isObj(s) && isUuid(s['id']) && isText(s['title'], 120) && isPosition(s['position']),
    1,
    10,
  );

export const isSessionView = (v: unknown): v is SessionView =>
  isObj(v) &&
  isBaseV1(v) &&
  isOpenView(v) &&
  isUuid(v['streamId']) &&
  isArrayOf(
    v['items'],
    (i) =>
      isObj(i) &&
      isPosition(i['position']) &&
      isUuid(i['sectionId']) &&
      isItemKind(i['kind']) &&
      (i['servedAt'] === null || isTime(i['servedAt'])),
    1,
    100,
  ) &&
  isArrayOf(v['answers'], isAnswer, 0, 100);

const isNavigation = oneOf('free', 'forward_only');
const isPasteRule = oneOf('blocked', 'allowed_logged');
const isSectionState = oneOf('not_entered', 'open', 'closed');

/**
 * R5-24 (the contract's section rule): a written or voice section is forward-only; only a written one has a paste rule.
 */
const sectionRulesOk = (s: Obj): boolean =>
  (s['format'] === 'mcq' || s['navigation'] === 'forward_only') &&
  (s['format'] === 'written') === (s['pasteRule'] !== undefined);

const isSectionOf = (isKind: (v: unknown) => boolean) => (s: unknown) =>
  isObj(s) &&
  isUuid(s['id']) &&
  isText(s['title'], 120) &&
  isPosition(s['position']) &&
  isKind(s['format']) &&
  isNavigation(s['navigation']) &&
  (s['pasteRule'] === undefined || isPasteRule(s['pasteRule'])) &&
  isSectionState(s['state']) &&
  (s['deadlineAt'] === undefined || isTime(s['deadlineAt'])) &&
  sectionRulesOk(s);

type Sectioned = 2 | 3;
const KIND_OF = { 2: isItemKind, 3: isItemKindV3 } as const;

const isSectionedBase = (v: Obj, version: Sectioned): boolean =>
  v['v'] === version &&
  isViewBase(v) &&
  v['pasteBlocked'] === undefined &&
  isArrayOf(v['sections'], isSectionOf(KIND_OF[version]), 1, 10);

const isSectionedView = (v: unknown, version: Sectioned): boolean => {
  if (!isObj(v) || !isSectionedBase(v, version) || !isOpenView(v) || !isUuid(v['streamId']))
    return false;
  const sectionIds = new Set((v['sections'] as Obj[]).map((s) => s['id']));
  return (
    isArrayOf(
      v['items'],
      (i) =>
        isObj(i) &&
        isPosition(i['position']) &&
        isUuid(i['sectionId']) &&
        sectionIds.has(i['sectionId']) &&
        KIND_OF[version](i['kind']) &&
        (i['servedAt'] === null || isTime(i['servedAt'])),
      1,
      100,
    ) && isArrayOf(v['answers'], isAnswer, 0, 100)
  );
};

/** The v2 view (M1, R5-9): sections carry format, navigation, paste rule, state and deadline; no `pasteBlocked`. */
export const isSessionViewV2 = (v: unknown): v is SessionViewV2 =>
  isSectionedView(v, 2) && without(v as Obj, ['voice']);
/** The v3 view (M3b B-15): v2's with voice questions, and every attempt at one so far. */
export const isSessionViewV3 = (v: unknown): v is SessionViewV3 =>
  isSectionedView(v, 3) && isVoiceList((v as Obj)['voice']);

/** A view of any package version. A v1 view has no `v` key (D1). */
export const isAnyView = (v: unknown): v is AnyView =>
  isObj(v) && (v['v'] === undefined ? isSessionView(v) : isSessionViewV2(v) || isSessionViewV3(v));

/** A suspended view of any package version (M3a §3.4): no voice attempts either. */
const isAnySuspendedView = (v: unknown): v is SuspendedView =>
  isObj(v) &&
  hasNoContent(v) &&
  without(v, ['voice']) &&
  (v['v'] === undefined ? isBaseV1(v) : isSectionedBase(v, 2) || isSectionedBase(v, 3));

const LIVE_KEYS = ['sessionToken', 'expiresAt', 'view', 'bufferKey'] as const;

/** A session token with its end and, when the session has one, the buffer key (beside the view, A-12). */
const isGrant = (v: Obj): boolean =>
  isJws(v['sessionToken']) && isTime(v['expiresAt']) && optionalBufferKey(v['bufferKey']);

/** With it, the attempts the edge has as begun; absent from an older edge. */
const isSettle = (v: unknown): boolean =>
  isObj(v) && isGrant(v) && (v['voice'] === undefined || isVoiceList(v['voice']));

/**
 * A live start, a finished one (the receipt; M3b B-20: with a grant to send what is left of a voice answer), one the
 * candidate withdrew, or a suspended one: its tail grant, or null after the window. Exactly one of the four: an answer with
 * the fields of two says nothing certain. A finished and a suspended one name their session (FX-6).
 */
export const isSessionStartRes = (v: unknown): v is SessionStartAnswer =>
  isObj(v) &&
  ((isGrant(v) &&
    isAnyView(v['view']) &&
    without(v, ['state', 'sessionId', 'receipt', 'settle', 'tail'])) ||
    (v['state'] === 'submitted' &&
      isUuid(v['sessionId']) &&
      isReceipt(v['receipt']) &&
      without(v, [...LIVE_KEYS, 'tail']) &&
      (v['settle'] === undefined || isSettle(v['settle']))) ||
    (v['state'] === SUSPENDED &&
      isUuid(v['sessionId']) &&
      without(v, [...LIVE_KEYS, 'receipt', 'settle']) &&
      (v['tail'] === null || (isObj(v['tail']) && isGrant(v['tail'])))) ||
    isExactly(v, { state: (x) => x === 'withdrawn' }));

export const isSessionAttachRes = (v: unknown): v is SessionAttachAnswer =>
  isObj(v) &&
  (isAnyView(v['view']) || isAnySuspendedView(v['view'])) &&
  optionalBufferKey(v['bufferKey']);

/** POST /v1/session/buffer-key: the key the session uses. */
const isBufferKeyRes = (v: unknown): v is { key: string } => isObj(v) && isBufferKey(v['key']);

/** What every served item has. */
const isPrompt = (v: Obj): boolean =>
  isPosition(v['position']) &&
  isUuid(v['sectionId']) &&
  isText(v['prompt'], 4000) &&
  isTime(v['servedAt']) &&
  isServeNonce(v['nonce']);
const hasImages = (v: Obj): boolean =>
  v['media'] === undefined ||
  isArrayOf(v['media'], (m) => isObj(m) && isSha(m['hash']) && isText(m['alt'], 300), 1, 4);

/** The fields a v1 and a v2 item share, and the mcq/written shape rule. */
const isItemBase = (v: Obj): boolean => {
  if (!isPrompt(v) || !isItemKind(v['kind'])) return false;
  if (v['maxChars'] !== undefined && !isInt(v['maxChars'], 1, 10000)) return false;
  if (v['kind'] === 'mcq') {
    return (
      v['maxChars'] === undefined &&
      isArrayOf(
        v['options'],
        (o) => isObj(o) && isOptionId(o['id']) && isText(o['label'], 500),
        2,
        6,
      )
    );
  }
  return v['options'] === undefined;
};

export const isServedItem = (v: unknown): v is Served<ServedItem> => isObj(v) && isItemBase(v);

/** A v2 item: options already in served order, images by hash (1-4), a variant id on mcq items only. */
export const isServedItemV2 = (v: unknown): v is Served<ServedItemV2> =>
  isObj(v) &&
  isItemBase(v) &&
  hasImages(v) &&
  (v['variantId'] === undefined || (v['kind'] === 'mcq' && isUuid(v['variantId'])));

/** A v3 item (B-15): a v2 item, or a voice question with its two times and the attempt it is served for. */
export const isServedItemV3 = (v: unknown): v is Served<ServedItemV3> =>
  isServedItemV2(v) ||
  (isObj(v) &&
    v['kind'] === 'voice' &&
    isPrompt(v) &&
    hasImages(v) &&
    without(v, ['options', 'maxChars', 'variantId']) &&
    isInt(v['prepSeconds'], 0, 120) &&
    isInt(v['maxAnswerSeconds'], 15, 300) &&
    (v['attempt'] === 1 || v['attempt'] === 2));

/** `refusedSeqs` (R5-20): distinct, each acknowledged (≤ ackSeq). */
const isRefusedSeqs = (v: unknown, ackSeq: number): boolean =>
  isArrayOf(v, (s) => isPosition(s) && s <= ackSeq, 0, 100) &&
  new Set(v as number[]).size === (v as number[]).length;

export const isEventBatchAck = (v: unknown): v is FullAck =>
  isObj(v) &&
  isInt(v['ackSeq'], 0) &&
  isUuid(v['ackStreamId']) &&
  isObj(v['connectivity']) &&
  isInt(v['connectivity']['creditedSeconds']) &&
  isInt(v['connectivity']['creditedResumes']) &&
  isTime(v['serverNow']) &&
  isTime(v['deadlineAt']) &&
  isSessionState(v['state']) &&
  (v['voice'] === undefined || isVoiceList(v['voice'])) && // M3b B-17: how the page learns of a retake
  (v['refusedSeqs'] === undefined || isRefusedSeqs(v['refusedSeqs'], v['ackSeq']));

// ---- Failures --------------------------------------------------------------------------------------------------

const isCode = (v: unknown): v is CandidateErrorCode =>
  typeof v === 'string' && Object.hasOwn(ERROR_STATUS, v);

/** Integer seconds of a `Retry-After` header (a date form is ignored). */
const retryAfter = (res: Response): number | undefined => {
  const raw = res.headers.get('retry-after');
  if (raw === null || !/^\d{1,5}$/.test(raw.trim())) return undefined;
  return Number(raw.trim());
};

/** Status-only fallbacks for a body that names no contract code (proxies, platform errors). */
const BY_STATUS: Partial<Record<number, CandidateErrorCode>> = {
  413: 'too_large',
  429: 'rate_limited',
  503: 'unavailable',
};

const failureOf = (res: Response, body: unknown): ApiFailure => {
  const status = res.status;
  const wait = retryAfter(res);
  const extra = wait === undefined ? {} : { retryAfterSeconds: wait };
  const named = isObj(body) ? body['error'] : undefined;
  if (isCode(named) && ERROR_STATUS[named] === status) {
    if (named === 'out_of_order') {
      const ackSeq = isObj(body) ? body['ackSeq'] : undefined;
      if (!isInt(ackSeq, 0)) return { ok: false, code: 'unexpected', status };
      const refused = isObj(body) ? body['refusedSeqs'] : undefined;
      if (refused === undefined) return { ok: false, code: named, status, ackSeq };
      if (!isRefusedSeqs(refused, ackSeq)) return { ok: false, code: 'unexpected', status };
      return { ok: false, code: named, status, ackSeq, refusedSeqs: refused as number[] };
    }
    if (named === 'stream_closed') {
      // W2-6: without the closed stream and its mark the app cannot tell what to carry or drop.
      const { ackSeq, streamId, refusedSeqs } = isObj(body) ? body : {};
      if (!isInt(ackSeq, 0) || !isUuid(streamId)) return { ok: false, code: 'unexpected', status };
      if (refusedSeqs === undefined) return { ok: false, code: named, status, ackSeq, streamId };
      if (!isRefusedSeqs(refusedSeqs, ackSeq)) return { ok: false, code: 'unexpected', status };
      const listed = refusedSeqs as number[];
      return { ok: false, code: named, status, ackSeq, streamId, refusedSeqs: listed };
    }
    return { ok: false, code: named, status, ...extra };
  }
  const fallback = BY_STATUS[status];
  if (fallback !== undefined) return { ok: false, code: fallback, status, ...extra };
  return { ok: false, code: 'unexpected', status };
};

// ---- Requests --------------------------------------------------------------------------------------------------

const TIMEOUT_MS = 30_000;
const JSON_TYPE = 'application/json';

interface Send {
  method: 'GET' | 'POST' | 'PUT';
  path: string;
  bearer?: string;
  json?: unknown;
  raw?: { body: Uint8Array; headers: Record<string, string> };
}

const timeoutSignal = (): AbortSignal | undefined =>
  typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(TIMEOUT_MS)
    : undefined;

/**
 * Brings a file of this app into the browser's cache, for the import that follows (parts.ts). False: it did not arrive, or
 * something else came: for a file that a release took away the host may answer with the page itself and 200.
 */
export const fetchAppFile = async (path: string): Promise<boolean> => {
  try {
    const signal = timeoutSignal();
    const res = await globalThis.fetch(path, {
      cache: 'no-cache', // a wrong answer that is still in the cache is asked for again
      redirect: 'error',
      ...(signal === undefined ? {} : { signal }),
    });
    await res.arrayBuffer();
    const type = res.headers.get('content-type') ?? '';
    return res.ok && (path.endsWith('.css') ? /^text\/css\b/ : /javascript/).test(type);
  } catch {
    return false;
  }
};

export interface CandidateApi {
  resolve(linkToken: string): Promise<ApiResult<InviteResolveRes>>;
  /** `purpose` (R5-19, B-29): absent or `lobby` sends D1's body; `manage` and `status` ask for a portal token's code. */
  otpRequest(linkToken: string, purpose?: OtpPurpose): Promise<ApiResult<OtpRequestRes>>;
  /** The lobby shape, or the portal shape for a code of purpose `manage` or `status` (`portalToken` tells them apart). */
  otpVerify(linkToken: string, otp: string): Promise<ApiResult<OtpVerifyAnyRes>>;
  age(lobbyToken: string, adult: AgeDeclareReq['adult']): Promise<ApiResult<OkRes>>;
  /** The notice in a language (B-3); without one the server's default, English. */
  notice(lobbyToken: string, language?: Language): Promise<ApiResult<NoticeRes>>;
  consent(lobbyToken: string, body: ConsentReq): Promise<ApiResult<OkRes>>;
  photo(lobbyToken: string, jpeg: Uint8Array, sha256: string): Promise<ApiResult<PhotoRes>>;
  start(lobbyToken: string, body: SessionStartReq): Promise<ApiResult<SessionStartAnswer>>;
  attach(sessionToken: string): Promise<ApiResult<SessionAttachAnswer>>;
  /**
   * One served item. `afterSeq` (v2 sessions only, R5-45, R5-59 d): the highest seq the outbox has enqueued; a v1
   * session sends none, as in D1. `retake` (v3, W1-19): only when the candidate pressed the button that asks for the
   * voice question's one retake.
   */
  item(
    sessionToken: string,
    position: number,
    afterSeq?: number,
    retake?: boolean,
  ): Promise<ApiResult<AnyItem>>;
  events(sessionToken: string, batch: EventBatchReqV3): Promise<ApiResult<FullAck>>;
  /** Posts this device's buffer key (M3a A-12); the answer is the key the session uses (set once, E25). */
  bufferKey(sessionToken: string, body: { key: string }): Promise<ApiResult<{ key: string }>>;
  submit(sessionToken: string, body: SubmitReq): Promise<ApiResult<Receipt>>;
  /** An item image's bytes (R5-10): png, jpeg or webp up to 1 MiB, else a failure. */
  media(sessionToken: string, hash: string): Promise<ApiResult<ItemImage>>;
}

/** M2 (R5-24): the two portal routes, kept apart so the D1/M1 client shape (and its test doubles) is unchanged. */
export interface PortalApi {
  /** M2 (R5-24): the drive's future slots, each with an `available` boolean only (rule 5). Bearer portal token. */
  portalSlots(portalToken: string): Promise<ApiResult<PortalSlotsRes>>;
  /** M2 (R5-24): the one self-reschedule to `toSlotId`. Bearer portal token. */
  portalReschedule(portalToken: string, toSlotId: string): Promise<ApiResult<PortalRescheduleRes>>;
}

/** One piece of a recording on its way (B-19). `sha256` is the hash of exactly `body`. */
export interface VoiceChunk {
  position: number;
  attempt: 1 | 2;
  chunk: number;
  mime: VoiceMime;
  sha256: string;
  body: Uint8Array;
}

/** M3b (§7.1), kept apart like the portal routes. Each withdrawal sends the literal confirmation; only WithdrawDialog's button leads here. */
export interface M3bApi {
  /** One timed round trip of 64 KiB of zeros each way (B-6). */
  netcheck(lobbyToken: string): Promise<ApiResult<{ ms: number }>>;
  accommodations(
    lobbyToken: string,
    body: AccommodationsReq,
  ): Promise<ApiResult<AccommodationsRes>>;
  /** A waiting candidate takes the automatic amount instead (W0-12). */
  extraTimeStartNow(lobbyToken: string): Promise<ApiResult<ExtraTimeStartNowRes>>;
  lobbyWithdraw(lobbyToken: string): Promise<ApiResult<WithdrawRes>>;
  sessionWithdraw(sessionToken: string): Promise<ApiResult<WithdrawRes>>;
  portalWithdraw(portalToken: string): Promise<ApiResult<WithdrawRes>>;
  portalStatus(portalToken: string): Promise<ApiResult<PortalStatusRes>>;
  /**
   * The practice test's questions (B-2): a static file of this app's own origin, not of the edge, so nothing is told to anybody.
   * Null when it cannot be read; `practice/` checks what is in it.
   */
  practiceTest(): Promise<unknown>;
  /** With the session token, or a settle or tail grant. */
  voiceChunk(sessionToken: string, piece: VoiceChunk): Promise<ApiResult<VoiceChunkRes>>;
}
/** Everything the app can ask the edge. */
export type TraceApi = CandidateApi & PortalApi & M3bApi;

const PRACTICE_FILE = '/practice/practice-v1.json';
const NETCHECK_BYTES = 65_536;
const CONFIRM: WithdrawReq = { confirm: 'withdraw' };

/** The media type of a response, without parameters, if it is an allowed item image type. */
const imageTypeOf = (res: Response): ItemImageType | null => {
  const raw = (res.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return (ITEM_IMAGE_TYPES as readonly string[]).includes(raw) ? (raw as ItemImageType) : null;
};

/** Reads at most `max` bytes of a body; null when it is longer (the rest is cancelled, never buffered). */
const readCapped = async (res: Response, max: number): Promise<Uint8Array | null> => {
  const declared = res.headers.get('content-length');
  if (declared !== null && (!/^\d{1,10}$/.test(declared.trim()) || Number(declared) > max))
    return null;
  const reader = res.body?.getReader();
  if (reader === undefined) {
    const whole = new Uint8Array(await res.arrayBuffer());
    return whole.byteLength > max ? null : whole;
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
};

const HASH = /^[0-9a-f]{64}$/;

/** The client for one edge origin (from `resolveEdgeOrigin`). */
export const createApi = (origin: string): TraceApi => {
  /** The one network call: a Response, or null when nothing reached us. */
  const request = async (req: Send): Promise<Response | null> => {
    const headers: Record<string, string> = {};
    if (req.bearer !== undefined) headers['authorization'] = `Bearer ${req.bearer}`;
    let body: BodyInit | undefined;
    if (req.json !== undefined) {
      headers['content-type'] = JSON_TYPE;
      body = JSON.stringify(req.json);
    } else if (req.raw !== undefined) {
      Object.assign(headers, req.raw.headers);
      body = req.raw.body as BodyInit;
    }
    try {
      const signal = timeoutSignal();
      return await globalThis.fetch(`${origin}${req.path}`, {
        keepalive: req.path.endsWith('/withdraw'),
        method: req.method,
        headers,
        ...(body === undefined ? {} : { body }),
        credentials: 'omit',
        cache: 'no-store',
        mode: 'cors',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        ...(signal === undefined ? {} : { signal }),
      });
    } catch {
      return null;
    }
  };

  /** A failure answer's body, read defensively. */
  const failureFrom = async (res: Response): Promise<ApiFailure> => {
    let parsed: unknown = undefined;
    try {
      const text = await res.text();
      parsed = text === '' ? undefined : (JSON.parse(text) as unknown);
    } catch {
      parsed = undefined;
    }
    return failureOf(res, parsed);
  };

  const send = async <T>(req: Send, check: (v: unknown) => v is T): Promise<ApiResult<T>> => {
    const res = await request(req);
    if (res === null) return { ok: false, code: 'network', status: 0 };
    let parsed: unknown = undefined;
    try {
      const text = await res.text();
      parsed = text === '' ? undefined : (JSON.parse(text) as unknown);
    } catch {
      parsed = undefined;
    }
    if (res.status === 200) {
      return check(parsed)
        ? { ok: true, value: parsed }
        : { ok: false, code: 'unexpected', status: 200 };
    }
    return failureOf(res, parsed);
  };

  const withdraw = (path: string, bearer: string) =>
    send({ method: 'POST', path, bearer, json: CONFIRM }, isWithdrawRes);

  return {
    resolve: (token) =>
      send({ method: 'POST', path: '/v1/invite/resolve', json: { token } }, isInviteResolveRes),
    otpRequest: (token, purpose) =>
      send(
        {
          method: 'POST',
          path: '/v1/otp/request',
          json: purpose === undefined || purpose === 'lobby' ? { token } : { token, purpose },
        },
        isOtpRequestRes,
      ),
    otpVerify: (token, otp) =>
      send({ method: 'POST', path: '/v1/otp/verify', json: { token, code: otp } }, isOtpVerifyRes),
    age: (bearer, adult) =>
      send({ method: 'POST', path: '/v1/lobby/age', bearer, json: { adult } }, isOk),
    notice: (bearer, language) =>
      send(
        {
          method: 'GET',
          path: `/v1/lobby/notice${language === undefined ? '' : `?language=${language}`}`,
          bearer,
        },
        isNoticeRes,
      ),
    consent: (bearer, body) =>
      send({ method: 'POST', path: '/v1/lobby/consent', bearer, json: body }, isOk),
    photo: (bearer, jpeg, sha256) =>
      send(
        {
          method: 'PUT',
          path: '/v1/lobby/photo',
          bearer,
          raw: { body: jpeg, headers: { 'content-type': 'image/jpeg', 'x-photo-sha256': sha256 } },
        },
        isPhotoRes,
      ),
    start: (bearer, body) =>
      send({ method: 'POST', path: '/v1/session/start', bearer, json: body }, isSessionStartRes),
    attach: (bearer) =>
      send({ method: 'POST', path: '/v1/session/attach', bearer, json: {} }, isSessionAttachRes),
    item: async (bearer, position, afterSeq, retake = false) => {
      if (!isInt(position, 1, 999)) return { ok: false, code: 'bad_request', status: 0 };
      if (afterSeq === undefined) {
        return send({ method: 'GET', path: `/v1/session/items/${position}`, bearer }, isServedItem);
      }
      if (!isInt(afterSeq, 0, 999_999_999_999_999)) {
        return { ok: false, code: 'bad_request', status: 0 };
      }
      return send(
        {
          method: 'GET',
          path: `/v1/session/items/${position}?afterSeq=${afterSeq}${retake ? '&retake=1' : ''}`,
          bearer,
        },
        isServedItemV3,
      );
    },
    events: (bearer, batch) =>
      send({ method: 'POST', path: '/v1/session/events', bearer, json: batch }, isEventBatchAck),
    bufferKey: (bearer, body) =>
      send(
        { method: 'POST', path: '/v1/session/buffer-key', bearer, json: { key: body.key } },
        isBufferKeyRes,
      ),
    submit: (bearer, body) =>
      send({ method: 'POST', path: '/v1/session/submit', bearer, json: body }, isReceipt),
    media: async (bearer, hash) => {
      if (!HASH.test(hash)) return { ok: false, code: 'bad_request', status: 0 };
      const res = await request({ method: 'GET', path: `/v1/session/media/${hash}`, bearer });
      if (res === null) return { ok: false, code: 'network', status: 0 };
      if (res.status !== 200) return failureFrom(res);
      const type = imageTypeOf(res);
      let bytes: Uint8Array | null = null;
      try {
        bytes = type === null ? null : await readCapped(res, ITEM_IMAGE_MAX_BYTES);
      } catch {
        return { ok: false, code: 'network', status: 0 };
      }
      if (type === null || bytes === null) return { ok: false, code: 'bad_media', status: 200 };
      return { ok: true, value: { type, bytes } };
    },
    portalSlots: (bearer) =>
      send({ method: 'GET', path: '/v1/portal/slots', bearer }, isPortalSlotsRes),
    portalReschedule: async (bearer, toSlotId) => {
      if (!isUuid(toSlotId)) return { ok: false, code: 'bad_request', status: 0 };
      return send(
        { method: 'POST', path: '/v1/portal/reschedule', bearer, json: { toSlotId } },
        isPortalRescheduleRes,
      );
    },
    netcheck: async (bearer) => {
      const startedAt = performance.now();
      const res = await request({
        method: 'POST',
        path: '/v1/lobby/netcheck',
        bearer,
        raw: {
          body: new Uint8Array(NETCHECK_BYTES),
          headers: { 'content-type': 'application/octet-stream' },
        },
      });
      if (res === null) return { ok: false, code: 'network', status: 0 };
      if (res.status !== 200) return failureFrom(res);
      let bytes: Uint8Array | null;
      try {
        bytes = await readCapped(res, NETCHECK_BYTES);
      } catch {
        return { ok: false, code: 'network', status: 0 };
      }
      if (bytes?.byteLength !== NETCHECK_BYTES)
        return { ok: false, code: 'unexpected', status: 200 };
      return { ok: true, value: { ms: performance.now() - startedAt } };
    },
    accommodations: (bearer, body) =>
      send(
        { method: 'POST', path: '/v1/lobby/accommodations', bearer, json: body },
        isAccommodationsRes,
      ),
    extraTimeStartNow: (bearer) =>
      send(
        { method: 'POST', path: '/v1/lobby/extra-time/start-now', bearer, json: {} },
        isExtraTimeStartNowRes,
      ),
    lobbyWithdraw: (bearer) => withdraw('/v1/lobby/withdraw', bearer),
    sessionWithdraw: (bearer) => withdraw('/v1/session/withdraw', bearer),
    portalWithdraw: (bearer) => withdraw('/v1/portal/withdraw', bearer),
    portalStatus: (bearer) =>
      send({ method: 'GET', path: '/v1/portal/status', bearer }, isPortalStatusRes),
    practiceTest: async () => {
      try {
        const res = await globalThis.fetch(PRACTICE_FILE, {
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
        });
        return res.ok ? ((await res.json()) as unknown) : null;
      } catch {
        return null;
      }
    },
    voiceChunk: async (bearer, { position, attempt, chunk, mime, sha256, body }) => {
      const fits =
        isInt(position, 1, 999) &&
        isInt(chunk, 0, 999) &&
        body.byteLength > 0 &&
        body.byteLength <= VOICE_POLICY_V1.chunkMaxBytes &&
        HASH.test(sha256);
      if (!fits) return { ok: false, code: 'bad_request', status: 0 };
      return send(
        {
          method: 'PUT',
          path: `/v1/session/voice/${position}/${attempt}/${chunk}`,
          bearer,
          raw: { body, headers: { 'content-type': mime, 'x-chunk-sha256': sha256 } },
        },
        isVoiceChunkRes,
      );
    },
  };
};
