// The contracts of M4 (specs/m4-capture-integrity.md §6), exported as "@trace/shared/contracts/m4". Owned by M4; the parts marked
// (shared) are read by M5 and change only with a word to it.
import { z } from 'zod';
import {
  AnswerTextEvent,
  CANDIDATE_ERROR_STATUS,
  checkPackageV4,
  checkSessionView,
  EventBatchAck,
  EventBatchReq,
  EvidenceEventLineV3,
  isStorableText,
  ItemGetQuery,
  PackageV3Fields,
  plainEventVariants,
  Receipt,
  ServedItemV3,
  SessionAttachResV3,
  SessionStartReq,
  SessionStartResM3b,
  SessionViewV3Fields,
  signalVariants,
  SubmitReq,
} from './contracts-candidate.js';
import { MediaMissedReason, MediaTicket, TicketKind, TicketNo } from './contracts-m4-media.js';
import {
  Language,
  m3bEventsWith,
  m3bLineVariants,
  NudgeKeyV4,
  VoiceView,
} from './contracts-m3b.js';
import {
  FAMILIES_V2,
  SIGNAL_KIND_NAMES_V2,
  SIGNAL_NAMES_V2,
  type SignalKindV2,
  type SignalV2,
} from './signal-catalog.js';

export * from './contracts-m4-media.js';

const Uuid = z.uuid();
const Time = z.iso.datetime();
const Position = z.int().min(1);
const Tally = z.int().min(0);
const Permille = z.int().min(0).max(1000);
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

/** The signals a bundle b2 test may record: the names on the wire (signal-catalog.ts SIGNALS_V2). */
export const PackageSignalV4 = z.enum(SIGNAL_NAMES_V2 as [SignalV2, ...SignalV2[]]);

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

// ---- Detector parameters (§4.4 to §4.7): every number of derive-1, coverage-v2, the picture check and the similarity ----------

const Ms = z.int().min(0).max(86_400_000);
/**
 * `ruleset_versions.detector_params`. Pinned with the ruleset, so a changed number is a new ruleset, never an edit.
 * `private.detector_params_valid` checks the same names and bounds.
 */
export const DetectorParamsV1 = z.strictObject({
  v: z.literal(1),
  assistedInput: z.strictObject({ maxChars: Tally, afterKeyMs: Ms }),
  focus: z.strictObject({
    hiddenMinMs: Ms,
    /** How much hidden time inside help windows is left out. */
    helpCapMs: Ms,
    /** A nudge counts as followed when the tab does not change again for so long, or full screen is back within so long. */
    tabQuietMs: Ms,
    fullscreenBackMs: Ms,
  }),
  screen: z.strictObject({ goneWithinMs: Ms }),
  camera: z.strictObject({
    clearWithinMs: Ms,
    absentRawMs: Ms,
    absentMs: Ms,
    absentBeforeBurstMs: Ms,
    burstWithinMs: Ms,
    absentPerItemMs: Ms,
    secondMs: Ms,
    secondHeightPermille: Permille,
  }),
  burst: z.strictObject({
    minChars: Tally,
    windowMs: Ms,
    /** Against the candidate's own median speed: 1500 = one and a half times. */
    speedPermille: z.int().min(1000).max(10_000),
    minAbsenceMs: Ms,
  }),
  retyping: z.strictObject({
    /** A break between two edits of at least so long is a pause; a burst is what lies between two. */
    pauseMs: Ms,
    minKeystrokes: Tally,
    minWords: Tally,
    /** How many of the five features must lie beyond the candidate's own baseline. */
    minFeatures: z.int().min(2).max(5),
    /** How far beyond it a feature must lie, relative to the baseline's own value. */
    marginPermille: z.int().min(0).max(10_000),
    /** A second baseline further away than this from the warm-up makes provenance unusable. */
    baselineDriftPermille: z.int().min(0).max(10_000),
    maxLatencyP95Ms: Ms,
  }),
  speaker: z.strictObject({ minMs: Ms }),
  stream: z.strictObject({ minEdits: z.int().min(50).max(1000) }),
  similarity: z.strictObject({
    shingleWords: z.int().min(3).max(10),
    window: z.int().min(2).max(20),
    minWords: Tally,
    containmentPermille: Permille,
    maxHashes: z.int().min(50).max(400),
    bandKeys: z.int().min(4).max(32),
    /** How many sessions of one shared key are compared. */
    maxPerKey: z.int().min(10).max(200),
  }),
  coverage: z
    .strictObject({
      contactGapMs: Ms,
      hiddenContactGapMs: Ms,
      corePermille: Permille,
      cameraPermille: Permille,
      lowCorePermille: Permille,
      lowCameraPermille: Permille,
    })
    .refine((c) => c.corePermille + c.cameraPermille === 1000, {
      message: 'the two shares are one',
    }),
  pictures: z.strictObject({
    /** The highest energy of a block that still counts as blurred, for luma and chroma (DC-M4-3). */
    maxBlockEnergy: z.int().min(1).max(100_000),
    badBlocksPermille: Permille,
    maskAreaPermille: Permille,
    maskAspectPermille: z.int().min(1000).max(3000),
  }),
});
export type DetectorParamsV1 = z.infer<typeof DetectorParamsV1>;

/**
 * The parameters of m4-v1. Where the spec names no number (`retyping` margins, `window`, `maxBlockEnergy`) the value is a first
 * one: it moves no band, because nothing that reads it is validated, and DC-M4-3 and DC-M4-7 measure it before M4-a runs on
 * staging. After that a new number is a new ruleset.
 */
export const DETECTOR_PARAMS_M4_V1: DetectorParamsV1 = Object.freeze({
  v: 1,
  assistedInput: { maxChars: 24, afterKeyMs: 1500 },
  focus: { hiddenMinMs: 3000, helpCapMs: 600_000, tabQuietMs: 300_000, fullscreenBackMs: 30_000 },
  screen: { goneWithinMs: 60_000 },
  camera: {
    ...{ clearWithinMs: 30_000, absentRawMs: 3000, absentMs: 20_000, absentBeforeBurstMs: 10_000 },
    ...{ burstWithinMs: 20_000, absentPerItemMs: 60_000, secondMs: 10_000 },
    secondHeightPermille: 500,
  },
  burst: { minChars: 40, windowMs: 20_000, speedPermille: 1500, minAbsenceMs: 3000 },
  retyping: {
    ...{ pauseMs: 2000, minKeystrokes: 300, minWords: 60, minFeatures: 2, marginPermille: 500 },
    ...{ baselineDriftPermille: 1000, maxLatencyP95Ms: 100 },
  },
  speaker: { minMs: 10_000 },
  stream: { minEdits: 100 },
  similarity: {
    ...{ shingleWords: 5, window: 4, minWords: 60, containmentPermille: 600 },
    ...{ maxHashes: 400, bandKeys: 16, maxPerKey: 50 },
  },
  coverage: {
    ...{ contactGapMs: 25_000, hiddenContactGapMs: 75_000, corePermille: 800, cameraPermille: 200 },
    ...{ lowCorePermille: 900, lowCameraPermille: 800 },
  },
  pictures: {
    ...{ maxBlockEnergy: 400, badBlocksPermille: 5 },
    ...{ maskAreaPermille: 450, maskAspectPermille: 1600 },
  },
});

// ---- Events (§6.2) -----------------------------------------------------------------------------------------------------------

/** What kind of input an edit was, never which key (M4-10, rule 7). */
export const InputClass = z.enum([
  'type',
  'compose',
  'replace',
  'paste',
  'drop',
  'delete',
  'undo',
  'other',
]);
export type InputClass = z.infer<typeof InputClass>;

const Item = Position.nullable();
const Count = z.int().min(0).max(10_000_000);
/** A duration inside a test: 120 minutes with double the time are four hours (W0-SEC-13). */
const Duration = z.int().min(0).max(86_400_000);
const Frames = z.int().min(0).max(100_000);
/** Whether the detector can tell one face from none, over so many frames. Never sent from the dark (§3.2). */
export const CameraCalibration = z.strictObject({
  usable: z.boolean(),
  one: Frames,
  none: Frames,
  many: Frames,
});
export type CameraCalibration = z.infer<typeof CameraCalibration>;

/** The shapes of every b2 signal around an envelope, for the wire event and the evidence line alike. Numbers and fixed words. */
const signalVariantsV4 = <E extends z.ZodRawShape>(envelope: E) => {
  const [paste, drop, untrusted, hidden, fullscreen] = signalVariants(envelope);
  const head = { ...envelope, kind: z.literal('signal') };
  return [
    paste,
    drop,
    z.strictObject({
      ...untrusted.shape,
      /** How much was inserted, and how long after the last real key: tells a transliteration from a program (M4-11). */
      len: Count.optional(),
      afterKeyMs: Duration.nullable().optional(),
    }),
    z.strictObject({ ...hidden.shape, ms: Duration }),
    fullscreen,
    z.strictObject({ ...head, sig: z.literal('question_copy'), item: Item, len: Count }),
    z.strictObject({ ...head, sig: z.literal('input_nokey'), item: Item, count: Count.min(1) }),
    z.strictObject({ ...head, sig: z.literal('face.absent'), item: Item, ms: Duration }),
    z.strictObject({
      ...{ ...head, sig: z.literal('face.second'), item: Item, ms: Duration },
      relPermille: z.int().min(0).max(10_000),
    }),
    z.strictObject({
      ...{ ...head, sig: z.literal('face.stat'), item: Item, frames: Frames },
      ...{ one: Frames, none: Frames, many: Frames, dark: Frames, confPermille: Permille },
    }),
    z.strictObject({
      ...{ ...head, sig: z.literal('camera.state'), item: Item },
      state: z.enum(['off', 'dark', 'ok']),
    }),
    z.strictObject({
      ...{ ...head, sig: z.literal('camera.calibrated'), item: Item },
      ...CameraCalibration.shape,
    }),
    z.strictObject({
      ...{ ...head, sig: z.literal('media.missed'), item: Item },
      ...{ ticketNo: TicketNo, reason: MediaMissedReason },
    }),
    z.strictObject({
      ...{ ...head, sig: z.literal('speech.stat'), item: Item },
      ms: z.int().min(0).max(60_000),
    }),
    z.strictObject({ ...head, sig: z.literal('screen.extended'), item: Item, on: z.boolean() }),
    z.strictObject({
      ...{ ...head, sig: z.literal('marker'), item: Item },
      mark: z.enum(['webdriver', 'virtual_camera']),
    }),
  ] as const;
};

export const PauseReason = z.enum(['camera', 'screen']);
export type PauseReason = z.infer<typeof PauseReason>;
export const PauseEnd = z.enum(['resolved', 'continued']);
export type PauseEnd = z.infer<typeof PauseEnd>;
/** The pause of a Strict test, with a line in `events.ndjson` each. The session's object stamps begin and end itself. */
const pauseVariants = <E extends z.ZodRawShape>(envelope: E) =>
  [
    z.strictObject({ ...envelope, kind: z.literal('pause.request'), reason: PauseReason }),
    z.strictObject({ ...envelope, kind: z.literal('pause.end'), how: PauseEnd }),
  ] as const;

const WireEnvelope = { seq: Position, t: Tally };
export const PROBE_MAX_CHARS = 4000;
/** M4-28, A4-7: the events and the recording belong to the follow-up question; they carry the question's own `n`. */
const VoicePart = { part: z.literal('follow_up').optional() };
/**
 * W3-LOW-1: a random name that the page gives each recording, repeated in the list of recordings, so that with two devices each is
 * offered its own pieces only. No meaning, in no evidence line, leaf or mirror. Absent from an older page: today's rule.
 */
const Recording = { recording: Uuid.optional() };
/** The signal of a b2 page: `sig` is the name that `captureSignals` lists. */
export const ClientSignalV4 = z.discriminatedUnion('sig', signalVariantsV4(WireEnvelope));
export type ClientSignalV4 = z.infer<typeof ClientSignalV4>;
/** Every event of a session of bundle b2. The edge takes it over from ClientEventV3 when stream S2 merges. */
export const ClientEventV4 = z.discriminatedUnion('kind', [
  AnswerTextEvent.extend({ c: InputClass.optional() }),
  ClientSignalV4,
  ...plainEventVariants,
  ...m3bEventsWith(NudgeKeyV4, z.enum(['energy-v1', 'vad-v1']), VoicePart, Recording),
  ...pauseVariants(WireEnvelope),
  // The last question (M4-27): an edit of its text, or leaving it. After the end; no line of their own, like answers.
  z.strictObject({
    ...{ ...WireEnvelope, kind: z.literal('probe.text') },
    p: Tally.max(PROBE_MAX_CHARS),
    d: Tally.max(PROBE_MAX_CHARS),
    i: z.string().max(PROBE_MAX_CHARS).refine(isStorableText, { message: 'unstorable_text' }),
  }),
  z.strictObject({ ...WireEnvelope, kind: z.literal('probe.skip') }),
  /**
   * M4-29: "I use assistive tools" or "I need to turn the camera off" during the test. It takes effect with the next event and is
   * stored in no event file: the chain gets an entry without data.
   */
  z
    .strictObject({
      ...{ ...WireEnvelope, kind: z.literal('accommodation.declare') },
      inputAssist: z.literal(true).optional(),
      cameraOff: z.literal(true).optional(),
    })
    .refine((e) => e.inputAssist === true || e.cameraOff === true, { message: 'declares nothing' }),
]);
export type ClientEventV4 = z.infer<typeof ClientEventV4>;

const LineEnvelope = { gseq: Position, streamId: Uuid, t: Tally, tServer: Time };
/** A line of `events.ndjson` of any bundle: a line of before M4 parses to the same bytes. */
export const EvidenceEventLineV4 = z.discriminatedUnion('kind', [
  z.discriminatedUnion('sig', signalVariantsV4(LineEnvelope)),
  z.strictObject({ ...LineEnvelope, kind: z.literal('heartbeat') }),
  ...m3bLineVariants(LineEnvelope, { nSha256: Sha256Hex }, {}, NudgeKeyV4, VoicePart),
  ...pauseVariants(LineEnvelope),
]);
export type EvidenceEventLineV4 = z.infer<typeof EvidenceEventLineV4>;
/** Every kind of line of before M4 is one here: a compile error when M3b's list grows alone. */
export type LineKindsKept = z.infer<
  typeof EvidenceEventLineV3
>['kind'] extends EvidenceEventLineV4['kind']
  ? true
  : never;

// ---- Session api (§6.3). New names: a part takes one over when its stream merges ------------------------------------------------

export const EventBatchReqV4 = EventBatchReq.extend({
  events: z.array(ClientEventV4).min(1).max(100),
});
export type EventBatchReqV4 = z.infer<typeof EventBatchReqV4>;

/** The open pause (M4-21): the item is hidden and the timer stands. "Continue" is always offered. */
export const StrictPauseView = z.strictObject({
  reason: PauseReason,
  since: Time,
  /** How much of the 300 s is left; at 0 only "Continue without …" is offered. */
  creditLeftSeconds: z.int().min(0).max(300),
});
export type StrictPauseView = z.infer<typeof StrictPauseView>;

/** The one short question after a spoken answer (M4-28, A4-39). `attempt` is that of the answer it follows. */
export const FollowUpView = z.strictObject({
  position: Position,
  attempt: z.union([z.literal(1), z.literal(2)]),
  text: z.string().min(1).max(300),
  /** 5 s and 45 s, longer by the granted extra time. */
  prepSeconds: z.int().min(0).max(10),
  answerSeconds: z.int().min(15).max(90),
  language: Language.optional(),
});
export type FollowUpView = z.infer<typeof FollowUpView>;

/** The last question (M4-27): one sentence of the candidate's own answer, typed, optional. */
export const ProbeView = z.strictObject({
  quote: z.string().min(1).max(200),
  seconds: z.int().min(60).max(180),
  /** The object's own end of it, so a reload does not start the time again. */
  endsAt: Time,
  language: Language.optional(),
});
export type ProbeView = z.infer<typeof ProbeView>;

/** A `recording` is answered only to a page that sent one, so an app of before never meets the key. */
export const VoiceViewV4 = VoiceView.extend({ ...VoicePart, ...Recording });
export type VoiceViewV4 = z.infer<typeof VoiceViewV4>;
const VoiceList = z.array(VoiceViewV4).max(200);

export const EventBatchAckV4 = EventBatchAck.safeExtend({
  voice: VoiceList.optional(),
  mediaRequests: z.array(MediaTicket).min(1).max(5).optional(),
  strictPause: StrictPauseView.optional(),
  followUp: FollowUpView.optional(),
});
export type EventBatchAckV4 = z.infer<typeof EventBatchAckV4>;

/** The hash of each text the page shows at the end (M4-7 b). An empty list is a declaration too; an absent one is none. */
export const SubmitReqV4 = SubmitReq.extend({
  finals: z
    .array(z.strictObject({ item: Position, sha256: Sha256Hex, len: Count }))
    .max(100)
    .refine((list) => new Set(list.map((f) => f.item)).size === list.length, {
      message: 'each item once',
    })
    .optional(),
  /** The page's own measure: 95 of 100 input handlers were done within so many ms (E8). Too slow: typing is not judged. */
  latencyP95Ms: z.int().min(0).max(60_000).optional(),
  /** The app's version, for support only (E27). */
  build: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,64}$/)
    .optional(),
});
export type SubmitReqV4 = z.infer<typeof SubmitReqV4>;
export const SubmitResV4 = Receipt.extend({ probe: ProbeView.optional() });
export type SubmitResV4 = z.infer<typeof SubmitResV4>;
/** POST /v1/session/probe/finish, after the last `probe.text` or `probe.skip` was acknowledged. Answers OkRes, as `PUT /v1/lobby/warmup`. */
export const ProbeFinishReq = z.strictObject({ streamId: Uuid, finalSeq: Tally });
export type ProbeFinishReq = z.infer<typeof ProbeFinishReq>;

export const SessionStartReqV4 = SessionStartReq.extend({
  /** M4-26: made in the press that starts the test; dropped without a word in lab mode. The one value about a browser. */
  browserTagSha256: Sha256Hex.optional(),
});
export type SessionStartReqV4 = z.infer<typeof SessionStartReqV4>;

/** `?followup=1`: "Go on" with a retake on offer. Any other value, and both together, answer 400 (A4-39). */
export const ItemGetQueryV4 = ItemGetQuery.extend({
  followup: z.literal('1').optional(),
}).refine((q) => q.retake === undefined || q.followup === undefined, {
  message: 'a retake or going on, not both',
});
export type ItemGetQueryV4 = z.infer<typeof ItemGetQueryV4>;

/** One served item of a b2 session: v3's, with the language of its own, an open follow-up, and the typing item. */
const [servedPlain, servedVoice] = ServedItemV3.options;
const ItemLanguage = { language: Language.optional() };
export const ServedItemV4 = z.union([
  servedPlain.safeExtend(ItemLanguage),
  servedVoice.extend({ ...ItemLanguage, followUp: FollowUpView.optional() }),
  servedVoice
    .omit({ kind: true, prepSeconds: true, maxAnswerSeconds: true, attempt: true })
    .extend({ ...ItemLanguage, kind: z.literal('typing'), typing: PackageTypingV4 }),
]);
export type ServedItemV4 = z.infer<typeof ServedItemV4>;

/** What the page watches, so that a reload keeps it. The package's list: it says nothing of what the candidate asked for. */
export const MonitoringView = z.strictObject({
  level: z.enum(['low', 'standard', 'full']),
  signals: z.array(PackageSignalV4).max(PackageSignalV4.options.length),
  camera: z.boolean(),
  /** A Strict test: a camera that is off or dark, or a second screen, pauses it. */
  coverageMinimum: z.boolean(),
});
export type MonitoringView = z.infer<typeof MonitoringView>;
const KindV4 = z.enum(['mcq', 'written', 'voice', 'typing']);
/** The view of a session of bundle b2: v3's fields and rules, the typing item, and what the page watches. */
export const SessionViewV4 = SessionViewV3Fields.extend({
  v: z.literal(4),
  sections: z
    .array(SessionViewV3Fields.shape.sections.element.extend({ format: KindV4 }))
    .min(1)
    .max(10),
  items: z
    .array(
      z.strictObject({
        ...{ position: Position, sectionId: Uuid, kind: KindV4 },
        servedAt: Time.nullable(),
      }),
    )
    .min(1)
    .max(100)
    .optional(),
  voice: VoiceList.optional(),
  monitoring: MonitoringView,
  strictPause: StrictPauseView.optional(),
  probe: ProbeView.optional(),
}).superRefine((view, ctx) => {
  checkSessionView(view, ctx);
  const issue = (path: string, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message });
  const suspended = view.state === 'suspended_awaiting_reschedule';
  if (((view.voice as unknown) === undefined) !== suspended) {
    issue('voice', 'a suspended view, and no other, has no recordings');
  }
  if (suspended && view.strictPause !== undefined) {
    issue('strictPause', 'a suspended session is not paused');
  }
  if (view.probe !== undefined && view.receipt === undefined) {
    issue('probe', 'the last question comes after the receipt');
  }
});
export type SessionViewV4 = z.infer<typeof SessionViewV4>;

/** Every answer of POST /v1/session/start from M4 on, for a test of any bundle: M3b's, the view of b2, and an open last question. */
const [startLive, startSubmitted, startWithdrawn, startSuspended] = SessionStartResM3b.options;
export const SessionStartResV4 = z.union([
  startLive,
  startLive.extend({
    view: SessionViewV4.refine((view) => view.state !== 'suspended_awaiting_reschedule', {
      message: 'the start of a suspended session has no view',
    }),
  }),
  startSubmitted.extend({
    settle: startSubmitted.shape.settle.unwrap().extend({ voice: VoiceList.optional() }).optional(),
    /** Beside `settle`, whose token also works for `probe.text`, `probe.skip` and `probe/finish` (RC-14). */
    probe: ProbeView.optional(),
  }),
  startWithdrawn,
  startSuspended,
]);
export type SessionStartResV4 = z.infer<typeof SessionStartResV4>;
/** POST /v1/session/attach of a b2 session, a suspended one and one with an open last question included (`view.probe`). */
export const SessionAttachResV4 = SessionAttachResV3.extend({ view: SessionViewV4 });
export type SessionAttachResV4 = z.infer<typeof SessionAttachResV4>;

/** The codes a b2 session can answer beyond M3b's (§6.3). `paused`: nothing is taken while the test is paused. */
export const CANDIDATE_ERROR_STATUS_V4 = Object.freeze({
  ...CANDIDATE_ERROR_STATUS,
  ticket_invalid: 409,
  ticket_expired: 410,
  paused: 409,
} as const);
export type CandidateErrorCodeV4 = keyof typeof CANDIDATE_ERROR_STATUS_V4;

// ---- Warm-up (§3.2, M4-12) ---------------------------------------------------------------------------------------------------

/** One edit of the warm-up: when, where, how much and what kind. `n` is a length: no character ever leaves the page. */
export const WarmupEdit = z.strictObject({
  t: z.int().min(0).max(600_000),
  p: Tally.max(20_000),
  d: Tally.max(20_000),
  n: Tally.max(20_000),
  c: InputClass,
});
export type WarmupEdit = z.infer<typeof WarmupEdit>;
/** Two tasks full of the longest edits still fit the 128 KiB of the route; the page keeps the first ones. */
export const WARMUP_EDITS_MAX = 1100;
export const WarmupReq = z.strictObject({
  v: z.literal(1),
  free: z.array(WarmupEdit).max(WARMUP_EDITS_MAX),
  copy: z.array(WarmupEdit).max(WARMUP_EDITS_MAX),
  camera: CameraCalibration.nullable(),
});
export type WarmupReq = z.infer<typeof WarmupReq>;
export const WarmupPart = z.enum(['write', 'copy', 'camera']);
/**
 * `left_out`: go straight to the last screen. Nothing says why (A4-37), and the answer is the same byte for byte for every cause: a
 * test without anything to write, a window that ends within five minutes, a warm-up that is stored already, a session that exists, or
 * a candidate to whom writing and copying do not apply (R2). The camera is then tried in the test's first minute.
 */
export const WarmupBeginRes = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('open'),
    parts: z
      .array(WarmupPart)
      .max(3)
      .refine((parts) => parts.includes('write') && parts.includes('copy'), {
        message: 'without its two tasks the warm-up is left out',
      }),
    /** For each of the two tasks: 60, longer by the granted extra time. */
    seconds: z.int().min(60).max(120),
  }),
  z.strictObject({ state: z.literal('left_out') }),
]);
export type WarmupBeginRes = z.infer<typeof WarmupBeginRes>;
/** `warmup.json`: what the page sent, and the edge's own times. */
export const WarmupFileV1 = WarmupReq.extend({
  sessionId: Uuid,
  seconds: z.int().min(60).max(120),
  beganAt: Time,
  endedAt: Time,
});
export type WarmupFileV1 = z.infer<typeof WarmupFileV1>;

// ---- integrity-input.json (§6.4, M4-35): all that the integrity side learns from the session's object ------------------------------

export const FamilyV4 = z.enum(FAMILIES_V2);
export const SignalKindV4 = z.enum(SIGNAL_KIND_NAMES_V2 as [SignalKindV2, ...SignalKindV2[]]);
/** Milliseconds since the start of the session. */
const At = z.int().min(0).max(86_400_000);
const StoredFile = z.strictObject({ key: z.string().min(1).max(400), sha256: Sha256Hex });

/** The object stores the first so many facts of a kind; the page can cause any number of them (W0-SEC-7). */
export const DO_FACTS_PER_KIND = 100;
/**
 * Facts the object saw itself. Numbered 900,000 + n in this order by the jobs. Some rest on numbers that the page chose, so the
 * object cuts every `at` and `ms` to the bounds here before it writes the file: no input that was accepted may ever make this file
 * unreadable, because that would read as damaged evidence and leave the session without a result.
 */
export const DoFact = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('connectivity_gap'), at: At, ms: At }),
  z.strictObject({ kind: z.literal('nonce_unknown'), at: At, item: Position.nullable() }),
  z.strictObject({ kind: z.literal('clock_inconsistent'), at: At, ms: At }),
  z.strictObject({
    ...{ kind: z.literal('strict_pause'), at: At, ms: At },
    ...{ reason: PauseReason, how: PauseEnd },
  }),
  z.strictObject({
    ...{ kind: z.literal('media_missed'), at: At, ticketNo: TicketNo },
    /** What the page said, if it said anything. */
    reason: MediaMissedReason.nullable(),
  }),
  z.strictObject({ kind: z.literal('probe_not_possible'), at: At }),
]);
export type DoFact = z.infer<typeof DoFact>;

export const TicketRecord = z.strictObject({
  ticketNo: TicketNo,
  kind: TicketKind,
  issuedAt: At,
  /** The page was connected when it was asked: only then does a missing picture lower the camera's share (§4.6). */
  connected: z.boolean(),
  /** The stored picture; null when none came. */
  picture: z.strictObject({ r2Key: z.string().min(1).max(400), sha256: Sha256Hex }).nullable(),
});
export type TicketRecord = z.infer<typeof TicketRecord>;

export const ReplayLabel = z.enum(['match', 'explained', 'mismatch', 'undeclared']);
export const CameraScore = z.enum(['scored', 'not_delivered', 'not_scored']);
export type CameraScore = z.infer<typeof CameraScore>;

/**
 * It names every family for every session, and says of a family that a candidate had switched off what it says of a working one
 * (`usable: true`, spec 4.6): so neither this file nor the number made from it tells an accommodation from a session without one.
 * What still differs is what every session shows: no signal of a kind that was not stored. The file is evidence: nobody but the
 * integrity jobs reads it (spec section 11). It holds none of M3a's counters.
 */
export const IntegrityInputV1 = z.strictObject({
  v: z.literal(1),
  sessionId: Uuid,
  startedAt: Time,
  endedAt: Time,
  /** Time that does not count: credited outages and the pauses of a Strict test, in order, without overlap. */
  pauses: z.array(z.strictObject({ from: At, to: At })).max(200),
  /** Runs of contact, first and last moment: within a run no two contacts lie further apart than `contactGapMs`. */
  contacts: z.array(z.tuple([At, At])).max(2000),
  families: z
    .array(z.strictObject({ name: FamilyV4, usable: z.boolean() }))
    .refine((list) => list.map((f) => f.name).join() === FAMILIES_V2.join(), {
      message: 'every family once, in the order of the table',
    }),
  camera: CameraScore,
  /** Every served question once, a retake with the number of its first attempt. */
  items: z
    .array(
      z.strictObject({
        ...{ item: Position, kind: KindV4, servedAt: At },
        /** From the start of a recording to the first word, as the page measured it (§4.4 `first_speech`). */
        ttfsMs: At.nullable(),
      }),
    )
    .max(100),
  /** The written answer whose typing is the second baseline, by the draw seed; null: the test has none (§4.4). */
  baselineItem: Position.nullable(),
  /** From the submit; null when the page sent none. */
  captureLatencyP95Ms: z.int().min(0).max(60_000).nullable(),
  replayCheck: z.array(z.strictObject({ item: Position, label: ReplayLabel })).max(100),
  doFacts: z.array(DoFact).max(500),
  tickets: z.array(TicketRecord).max(20),
  browserTagSha256: Sha256Hex.optional(),
  files: z.strictObject({
    ...{ events: StoredFile, edits: StoredFile, final: StoredFile, chain: StoredFile },
    ...{ warmup: StoredFile.optional(), probe: StoredFile.optional() },
  }),
});
export type IntegrityInputV1 = z.infer<typeof IntegrityInputV1>;

const inSession = (file: string) => (orgId: string, sessionId: string) =>
  `sessions/${orgId}/${sessionId}/${file}`;
export const EDITS_KEY = inSession('edits.ndjson');
export const WARMUP_KEY = inSession('warmup.json');
export const INTEGRITY_INPUT_KEY = inSession('integrity-input.json');
