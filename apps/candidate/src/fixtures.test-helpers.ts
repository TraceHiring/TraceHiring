// Synthetic wire samples for the candidate tests (no PII: fixed fake ids, invented titles). Each one parses with its
// zod contract (api.test.ts checks that), so a test that builds on them talks the edge's real shapes.
import type {
  LobbyContext,
  NoticeRes,
  PortalStatusRes,
  Receipt,
  ServedItem,
  ServedItemV2,
  ServedItemV3,
  SessionView,
  SessionViewV2,
  SessionViewV3,
  SuspendedSessionView,
  SuspendedSessionViewV2,
  VoiceView,
} from '@trace/shared/contracts/candidate';
import type { FullAck, Served } from './api';

export const LINK_TOKEN = 'A'.repeat(22) + 'b'.repeat(21);
/** A compact JWS shape (format only; nothing verifies it in the app). */
export const LOBBY_TOKEN = 'fakeLobbyHead.fakeLobbyBody.fakeLobbySig';
export const SESSION_TOKEN = 'fakeSessionHead.fakeSessionBody.fakeSessionSig';

export const SESSION_ID = '11111111-1111-4111-8111-111111111111';
export const STREAM_ID = '22222222-2222-4222-8222-222222222222';
export const STREAM_ID_2 = '33333333-3333-4333-8333-333333333333';
export const SECTION_ID = '44444444-4444-4444-8444-444444444444';
export const NOTICE_ID = '55555555-5555-4555-8555-555555555555';
export const SHA = 'a'.repeat(64);
/** A buffer key's shape (43 base64url characters); not a real key. */
export const BUFFER_KEY = 'k'.repeat(43);
/** The serve nonce of a position (M3a A-11): 22 base64url characters. */
export const nonceOf = (position: number): string => `n${position}`.padEnd(22, '_');

/** What a view says about connectivity (M3a §5), with nothing credited yet. */
export const connectivityOf = (creditedSeconds = 0, creditedResumes = 0) => ({
  policyId: 'conn-v1',
  creditedSeconds,
  creditedResumes,
  creditMaxSeconds: 1800,
  resumesMax: 3,
});

export const RECEIPT: Receipt = { receiptRef: 'ABCD2345', submittedAt: '2026-10-19T10:30:00.000Z' };

export const NOTICE: NoticeRes = {
  noticeVersionId: NOTICE_ID,
  language: 'en',
  bodyText: 'Synthetic notice.\n\n  Line two keeps its spaces.\nWhat we record: answers.',
  renderedSha256: SHA,
};

/** A view of a two-item test (an MCQ and a written item) that started `startedAgoMs` before `nowMs`. */
export const viewAt = (
  nowMs: number,
  {
    startedAgoMs = 0,
    durationMs = 30 * 60_000,
    streamId = STREAM_ID,
    answers = [],
    creditedSeconds = 0,
    receipt,
  }: {
    startedAgoMs?: number;
    durationMs?: number;
    streamId?: string;
    answers?: SessionView['answers'];
    /** M3a: time given back; it is added to the deadline too. */
    creditedSeconds?: number;
    receipt?: Receipt;
  } = {},
): SessionView => ({
  sessionId: SESSION_ID,
  state: receipt === undefined ? 'in_progress' : 'submitted',
  serverNow: new Date(nowMs).toISOString(),
  startedAt: new Date(nowMs - startedAgoMs).toISOString(),
  deadlineAt: new Date(nowMs - startedAgoMs + durationMs + creditedSeconds * 1000).toISOString(),
  connectivity: connectivityOf(creditedSeconds, creditedSeconds > 0 ? 1 : 0),
  streamId,
  heartbeatSeconds: 10,
  pasteBlocked: true,
  title: 'Synthetic aptitude test',
  sections: [{ id: SECTION_ID, title: 'Section one', position: 1 }],
  items: [
    { position: 1, sectionId: SECTION_ID, kind: 'mcq', servedAt: null },
    { position: 2, sectionId: SECTION_ID, kind: 'written', servedAt: null },
  ],
  answers,
  ...(receipt === undefined ? {} : { receipt }),
});

/** What attach answers on a suspended session: no stream, items, answers or receipt (M3a §3.4). */
const suspendedOf = (view: SessionView | SessionViewV2): unknown => ({
  ...view,
  state: 'suspended_awaiting_reschedule',
  streamId: undefined,
  items: undefined,
  answers: undefined,
  receipt: undefined,
});
export const suspendedViewAt = (nowMs: number): SuspendedSessionView =>
  JSON.parse(JSON.stringify(suspendedOf(viewAt(nowMs)))) as SuspendedSessionView;

export const MCQ_ITEM: Served<ServedItem> = {
  position: 1,
  kind: 'mcq',
  sectionId: SECTION_ID,
  prompt: 'Which number is even?',
  options: [
    { id: 'a', label: 'Three' },
    { id: 'b', label: 'Four' },
  ],
  servedAt: '2026-10-19T10:00:00.000Z',
  nonce: nonceOf(1),
};

export const WRITTEN_ITEM: Served<ServedItem> = {
  position: 2,
  kind: 'written',
  sectionId: SECTION_ID,
  prompt: 'Describe a queue in one paragraph.',
  maxChars: 2000,
  servedAt: '2026-10-19T10:00:00.000Z',
  nonce: nonceOf(2),
};

/** The fields M3a adds to every ack. */
export const ackFields = (streamId = STREAM_ID, creditedSeconds = 0) => ({
  ackStreamId: streamId,
  connectivity: { creditedSeconds, creditedResumes: creditedSeconds > 0 ? 1 : 0 },
});

export const ackOf = (
  ackSeq: number,
  nowMs: number,
  deadlineMs: number,
  {
    streamId = STREAM_ID,
    creditedSeconds = 0,
  }: { streamId?: string; creditedSeconds?: number } = {},
): FullAck => ({
  ackSeq,
  ...ackFields(streamId, creditedSeconds),
  serverNow: new Date(nowMs).toISOString(),
  deadlineAt: new Date(deadlineMs).toISOString(),
  state: 'in_progress',
});

// ---- Package v2 (M1, R5-9, R5-10, R5-20, R5-24) -----------------------------------------------------------------

export const SECTION_ID_2 = '66666666-6666-4666-8666-666666666666';
export const SECTION_ID_3 = '77777777-7777-4777-8777-777777777777';
export const STREAM_ID_3 = '88888888-8888-4888-8888-888888888888';

export type SectionV2 = SessionViewV2['sections'][number];

/** An MCQ section with free navigation (no paste rule: only written sections have one). */
export const mcqSection = (over: Partial<SectionV2> = {}): SectionV2 => ({
  id: SECTION_ID,
  title: 'Section one',
  position: 1,
  format: 'mcq',
  navigation: 'free',
  state: 'open',
  ...over,
});

/** A written section: always forward-only with a paste rule (R5-24, the contract's section rule). */
export const writtenSection = (over: Partial<SectionV2> = {}): SectionV2 => ({
  id: SECTION_ID_2,
  title: 'Section two',
  position: 2,
  format: 'written',
  navigation: 'forward_only',
  pasteRule: 'blocked',
  state: 'open',
  ...over,
});

/**
 * A v2 view: by default an MCQ section (positions 1, 2) and a written section (positions 3, 4), both open (an untimed
 * version). `slots` gives each section's number of positions, in section order.
 */
export const viewV2At = (
  nowMs: number,
  {
    startedAgoMs = 0,
    durationMs = 30 * 60_000,
    streamId = STREAM_ID,
    sections = [mcqSection(), writtenSection()],
    slots = sections.map(() => 2),
    served = [],
    answers = [],
    creditedSeconds = 0,
    receipt,
  }: {
    startedAgoMs?: number;
    durationMs?: number;
    streamId?: string;
    sections?: SectionV2[];
    slots?: number[];
    /** Positions the DO has served (their `servedAt` is set). */
    served?: number[];
    answers?: SessionViewV2['answers'];
    creditedSeconds?: number;
    receipt?: Receipt;
  } = {},
): SessionViewV2 => {
  const items: SessionViewV2['items'] = [];
  let position = 1;
  sections.forEach((section, s) => {
    for (let k = 0; k < (slots[s] ?? 0); k += 1) {
      items.push({
        position,
        sectionId: section.id,
        kind: section.format,
        servedAt: served.includes(position) ? new Date(nowMs).toISOString() : null,
      });
      position += 1;
    }
  });
  return {
    v: 2,
    sessionId: SESSION_ID,
    state: receipt === undefined ? 'in_progress' : 'submitted',
    serverNow: new Date(nowMs).toISOString(),
    startedAt: new Date(nowMs - startedAgoMs).toISOString(),
    deadlineAt: new Date(nowMs - startedAgoMs + durationMs + creditedSeconds * 1000).toISOString(),
    connectivity: connectivityOf(creditedSeconds, creditedSeconds > 0 ? 1 : 0),
    streamId,
    heartbeatSeconds: 10,
    title: 'Synthetic sectioned test',
    sections,
    items,
    answers,
    ...(receipt === undefined ? {} : { receipt }),
  };
};

export const suspendedViewV2At = (nowMs: number): SuspendedSessionViewV2 =>
  JSON.parse(JSON.stringify(suspendedOf(viewV2At(nowMs)))) as SuspendedSessionViewV2;

/** A served v2 MCQ item; its options are in served order (c, a, b), never sorted. */
export const mcqItemV2 = (position: number, sectionId = SECTION_ID): Served<ServedItemV2> => ({
  position,
  kind: 'mcq',
  sectionId,
  prompt: `Synthetic choice question ${position}`,
  options: [
    { id: 'c', label: 'Option gamma' },
    { id: 'a', label: 'Option alpha' },
    { id: 'b', label: 'Option beta' },
  ],
  variantId: '99999999-9999-4999-8999-999999999999',
  servedAt: '2026-10-19T10:00:00.000Z',
  nonce: nonceOf(position),
});

export const writtenItemV2 = (
  position: number,
  sectionId = SECTION_ID_2,
): Served<ServedItemV2> => ({
  position,
  kind: 'written',
  sectionId,
  prompt: `Synthetic written question ${position}`,
  maxChars: 2000,
  servedAt: '2026-10-19T10:00:00.000Z',
  nonce: nonceOf(position),
});

// ---- M3b (B-15, B-29, B-43) ----------------------------------------------------------------------------------------

export const NO_FLAGS = { applied: false, cameraOff: false, micMonitoringOff: false };
export const SUPPORT = { email: 'help@example.test', whatsapp: '+919800000000' };

/** What a lobby login answers beside the token: nothing declared yet, a test with a voice section. */
export const lobbyContext = (over: Partial<LobbyContext> = {}): LobbyContext => ({
  uses: { voice: true, microphone: true },
  invitationEndsAt: '2026-11-30T18:30:00.000Z',
  extraTimeAutoMaxPct: 25,
  accommodationsDeclared: false,
  extraTime: null,
  flags: NO_FLAGS,
  support: SUPPORT,
  ...over,
});

export type SectionV3 = SessionViewV3['sections'][number];
export const voiceSection = (over: Partial<SectionV3> = {}): SectionV3 => ({
  id: SECTION_ID_3,
  title: 'Section three',
  position: 3,
  format: 'voice',
  navigation: 'forward_only',
  state: 'open',
  ...over,
});

/** A v3 view: an MCQ section (positions 1, 2) and a voice section (positions 3, 4). */
export const viewV3At = (
  nowMs: number,
  {
    sections = [mcqSection(), voiceSection({ position: 2 })],
    voice = [],
    ...rest
  }: Omit<NonNullable<Parameters<typeof viewV2At>[1]>, 'sections'> & {
    sections?: SectionV3[];
    voice?: VoiceView[];
  } = {},
): SessionViewV3 => ({
  ...(viewV2At(nowMs, { ...rest, sections: sections as SectionV2[] }) as unknown as SessionViewV3),
  v: 3,
  voice,
});

export const voiceItem = (
  position: number,
  over: Partial<Extract<ServedItemV3, { kind: 'voice' }>> = {},
): Served<Extract<ServedItemV3, { kind: 'voice' }>> => ({
  position,
  kind: 'voice',
  sectionId: SECTION_ID_3,
  prompt: `Synthetic voice question ${position}`,
  prepSeconds: 30,
  maxAnswerSeconds: 90,
  attempt: 1,
  servedAt: '2026-10-19T10:00:00.000Z',
  nonce: nonceOf(position),
  ...over,
});

/** The status page of a submitted test with one voice answer. */
export const statusRes = (over: Partial<PortalStatusRes> = {}): PortalStatusRes => ({
  title: 'Synthetic aptitude test',
  progress: 'submitted',
  consentLanguage: 'en',
  submittedAt: RECEIPT.submittedAt,
  receiptRef: RECEIPT.receiptRef,
  reportDueAt: '2026-10-26T10:30:00.000Z',
  extraTime: null,
  support: SUPPORT,
  withdrawal: null,
  media: {
    startPhoto: true,
    voiceAnswers: [{ number: 1, attempt: 1, durationMs: 41_000, complete: true }],
  },
  ...over,
});

/** The 8-byte PNG signature plus a few bytes: enough for the app, which never decodes the image. */
export const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4,
]);

/** A JSON Response as the edge sends it. */
export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });
