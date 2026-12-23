// A synthetic package-3 session with a voice section before the mirror runs (test only; specs/m3b-candidate-experience.md
// §3.4, W0-20). Two sections in `position` order: sM inline MCQ (2 items, candidate positions 1-2) and sV a voice pool
// section drawing 2 of 4 (candidate positions 3-4). v2 is drawn first and v1 second, so a row's place in the draw is never its
// place in the test. The first recording at position 3 failed (no audio) and was retaken with v3; position 4 is complete.
// Over the same table set as the other worlds. Synthetic data only.
import type {
  SessionMirrorMessageV2,
  SessionProgressMessage,
  SessionWithdrawnMessage,
} from '@trace/shared/contracts/candidate';
import { voiceObjectKey } from '@trace/shared/voice-policy';
import { ALL_SIGNALS_ENABLED, D1_RULES as rules } from '../integrity/world.test-helpers.js';
import { MemoryEvidence, heartbeat, ndjson } from '../integrity/world.test-helpers.js';
import { sha256Hex } from './evidence.js';
import { newDb, table, type FakeDb } from './fake-db.test-helpers.js';
import { authority, chainOf } from './authority.test-helpers.js';

const id = (n: number): string =>
  `b7e1c4a9-2d6f-4b3e-8a57-1f9d3c${(0x6b10 + n).toString(16).padStart(6, '0')}`;

export const V3 = {
  org: id(1),
  session: id(3),
  invitation: id(4),
  testVersion: id(5),
  ruleset: id(6),
  consent: id(7),
  bandRules: id(8),
  sM: id(10),
  sV: id(11),
  m1: id(20),
  m2: id(21),
  v1: id(30),
  v2: id(31),
  v3: id(32),
  v4: id(33),
  stream: id(60),
} as const;

export const START = '2026-10-15T09:00:00.000Z';
export const atV3 = (ms: number): string => new Date(Date.parse(START) + ms).toISOString();
export const SUSPENDED_AT = atV3(900_000);
export const WITHDRAWN_AT = atV3(1_000_000);
const WEBM = 'audio/webm;codecs=opus';

export const PHOTO_KEY_V3 = `media/${V3.org}/${V3.session}/start_photo.jpg`;
/** The start photo as the edge reports it; `patch` breaks it. */
export const photoV3 = (patch: { key?: string; sha256?: string; bytes?: number } = {}) => ({
  ...{ key: PHOTO_KEY_V3, sha256: '9'.repeat(64), bytes: 2048 },
  ...{ mime: 'image/jpeg' as const, blurredOnDevice: true as const },
  ...patch,
});

/** The R2 key of a voice attempt of this world, by its place in the draw (W0-20). */
export const voiceKey = (drawPosition: number, attempt: number): string =>
  voiceObjectKey(
    { orgId: V3.org, sessionId: V3.session, sectionId: V3.sV, drawPosition, attempt },
    WEBM,
  );

export const DEVICE = {
  policyId: 'dev-v1',
  tier: 2,
  inputMethod: 'keyboard',
  browser: { family: 'chrome', major: 143 },
  cameraAvailable: true,
  micAvailable: true,
  network: 'ok',
} as const satisfies NonNullable<SessionMirrorMessageV2['device']>;

type Voice = NonNullable<SessionMirrorMessageV2['voice']>[number];
const recording = (patch: Partial<Voice>): Voice => ({
  sectionId: V3.sV,
  position: 3,
  attempt: 1,
  itemVersionId: V3.v2,
  r2Key: null,
  sha256: null,
  bytes: 0,
  durationMs: 0,
  mime: WEBM,
  complete: false,
  failure: null,
  prepUsedMs: 4_000,
  ttfsMs: null,
  durationUnverified: false,
  overLength: false,
  firstChunkAt: null,
  lastChunkAt: null,
  chunksAfterEnd: 0,
  ...patch,
});
/** Attempt 1 at position 3 stored nothing; its retake and the answer at position 4 are complete. */
export const voiceOf = (): Voice[] => [
  recording({ failure: 'no_audio' }),
  recording({
    attempt: 2,
    itemVersionId: V3.v3,
    r2Key: voiceKey(1, 2),
    sha256: 'a'.repeat(64),
    bytes: 90_000,
    durationMs: 21_500,
    complete: true,
    ttfsMs: 800,
    firstChunkAt: atV3(240_000),
    lastChunkAt: atV3(262_000),
  }),
  recording({
    position: 4,
    itemVersionId: V3.v1,
    r2Key: voiceKey(2, 1),
    sha256: 'b'.repeat(64),
    bytes: 41_000,
    durationMs: 10_000,
    complete: true,
    firstChunkAt: atV3(300_000),
    lastChunkAt: atV3(311_000),
  }),
];

export const servedOf = (): SessionMirrorMessageV2['served'] => [
  { position: 1, itemVersionId: V3.m1, servedAt: atV3(10_000), sectionId: V3.sM },
  { position: 2, itemVersionId: V3.m2, servedAt: atV3(60_000), sectionId: V3.sM },
  { position: 3, itemVersionId: V3.v2, servedAt: atV3(120_000), sectionId: V3.sV },
  {
    position: 3,
    itemVersionId: V3.v3,
    servedAt: atV3(200_000),
    sectionId: V3.sV,
    attempt: 2,
    retakeOf: V3.v2,
    retakeReason: 'no_audio',
  },
  { position: 4, itemVersionId: V3.v1, servedAt: atV3(280_000), sectionId: V3.sV },
];

export const drawsOf = (): SessionMirrorMessageV2['draws'] => [
  { sectionId: V3.sV, itemVersionIds: [V3.v2, V3.v1], itemVariantIds: [null, null] },
];

export interface SessionWorldV3 {
  db: FakeDb;
  evidence: MemoryEvidence;
  message: SessionMirrorMessageV2;
}

export interface SessionWorldV3Options {
  invitationStatus?: string;
  /** A withdrawal request the candidate made on the status page before the mirror came. */
  requested?: boolean;
  /** What the employer granted, in percent (the sessions guard caps the extra time with it). */
  grantedPct?: number;
  patch?: Partial<SessionMirrorMessageV2>;
}

export const sessionWorldV3 = async (opts: SessionWorldV3Options = {}): Promise<SessionWorldV3> => {
  const db = newDb();
  const org = V3.org;
  const tv = V3.testVersion;
  table(db, 'invitations').push({
    org_id: org,
    id: V3.invitation,
    status: opts.invitationStatus ?? 'started',
    session_id: V3.session,
    adult_confirmed_by_inviter: true,
    adult_self_declared: true,
  });
  table(db, 'consents').push({
    org_id: org,
    id: V3.consent,
    invitation_id: V3.invitation,
    ruleset_version_id: V3.ruleset,
    event: 'granted',
  });
  if (opts.requested === true) {
    table(db, 'withdrawal_requests').push({
      org_id: org,
      invitation_id: V3.invitation,
      stage: 'lobby',
      requested_at: WITHDRAWN_AT,
    });
    table(db, 'consents').push({
      org_id: org,
      invitation_id: V3.invitation,
      ruleset_version_id: V3.ruleset,
      event: 'withdrawn',
    });
  }
  if (opts.grantedPct !== undefined) {
    table(db, 'extra_time_requests').push({
      org_id: org,
      invitation_id: V3.invitation,
      granted_pct: opts.grantedPct,
    });
  }
  table(db, 'test_versions').push({
    org_id: org,
    id: tv,
    quality_cutoff: 40,
    package_version: 3,
    total_time_seconds: 3600,
  });
  table(db, 'sections').push(
    {
      ...{ org_id: org, id: V3.sM, test_version_id: tv, position: 1, weight: '50.00' },
      ...{ draw_count: null, format: 'mcq' },
    },
    {
      ...{ org_id: org, id: V3.sV, test_version_id: tv, position: 2, weight: '50.00' },
      ...{ draw_count: 2, format: 'voice' },
    },
  );
  const item = (iid: string, format: string, position: number | null) => ({
    org_id: org,
    id: iid,
    section_id: position === null ? null : V3.sM,
    test_version_id: position === null ? null : tv,
    format,
    position,
    stem: '[synthetic] prompt',
    rubric_version_id: null,
    is_parameterised: false,
  });
  const voice = [V3.v1, V3.v2, V3.v3, V3.v4];
  table(db, 'item_versions').push(
    item(V3.m1, 'mcq', 1),
    item(V3.m2, 'mcq', 2),
    ...voice.map((v) => item(v, 'voice', null)),
  );
  table(db, 'item_answer_keys').push(
    { org_id: org, item_version_id: V3.m1, option_id: 'b' },
    { org_id: org, item_version_id: V3.m2, option_id: 'c' },
  );
  const snap = (section: string, itemId: string) => ({
    org_id: org,
    test_version_id: tv,
    section_id: section,
    item_version_id: itemId,
  });
  table(db, 'section_pool_snapshot').push(
    snap(V3.sM, V3.m1),
    snap(V3.sM, V3.m2),
    ...voice.map((v) => snap(V3.sV, v)),
  );
  table(db, 'ruleset_versions').push({
    org_id: org,
    id: V3.ruleset,
    band_rule_version_id: V3.bandRules,
    signal_settings: ALL_SIGNALS_ENABLED,
  });
  table(db, 'band_rule_versions').push({
    org_id: org,
    id: V3.bandRules,
    version_no: 1,
    families: rules.families,
    coverage_floor_permille: rules.coverageFloorPermille,
    coverage_photo_missing_factor_permille: rules.coveragePhotoMissingFactorPermille,
    rules: rules.rules,
  });

  const finalBody = JSON.stringify({
    v: 1,
    sessionId: V3.session,
    answers: [
      { position: 1, kind: 'choice', choice: 'b', sha256: await sha256Hex('b'), finalSeq: 2 },
    ],
  });
  const eventsBody = ndjson([heartbeat(1, 10_000, V3.stream), heartbeat(4, 30_000, V3.stream)]);
  const evidence = new MemoryEvidence();
  const finalKey = `sessions/${org}/${V3.session}/final.json`;
  const eventsKey = `sessions/${org}/${V3.session}/events.ndjson`;
  evidence.put(finalKey, finalBody);
  evidence.put(eventsKey, eventsBody);

  const message: SessionMirrorMessageV2 = {
    v: 2,
    jobKind: 'session_mirror',
    mirrorSeq: 9,
    jobKey: `${V3.session}:session_mirror:${V3.ruleset}`,
    sessionId: V3.session,
    orgId: org,
    invitationId: V3.invitation,
    testVersionId: tv,
    rulesetVersionId: V3.ruleset,
    consentId: V3.consent,
    state: 'submitted',
    receiptRef: 'M2Q7R4TX',
    startedAt: START,
    deadlineAt: atV3(3_600_000),
    submittedAt: atV3(1_800_000),
    lastEventSeq: 8,
    streamCount: 1,
    resumeCount: 0,
    served: servedOf(),
    evidence: {
      finalKey,
      finalSha256: await sha256Hex(finalBody),
      eventsKey,
      eventsSha256: await sha256Hex(eventsBody),
      ...chainOf(org, V3.session),
    },
    authority: authority({ lastEventSeq: 8, chainLength: 6, chainHead: 'c'.repeat(64) }),
    replay: 'ok',
    signalCatalogVersion: 'd1-signals-v1',
    coverage: { activeMs: 1_800_000, coveredMs: 1_800_000 },
    gaps: [],
    photo: null,
    photoSkippedReason: 'declined',
    poolSectionIds: [V3.sV],
    draws: drawsOf(),
    extraTimeSeconds: 0,
    accommodationApplied: false,
    device: DEVICE,
    voice: voiceOf(),
    diary: [],
    nudges: [],
    ...opts.patch,
  };
  return { db, evidence, message };
};

/** A progress message of this session; `suspend` and `tail` carry the served rows and the recordings (SR2-3). */
export const progressV3 = (
  w: SessionWorldV3,
  kind: SessionProgressMessage['kind'],
  patch: Partial<SessionProgressMessage> = {},
): SessionProgressMessage => {
  const ended = kind === 'suspend' || kind === 'tail';
  const m = w.message;
  return {
    v: 1,
    jobKind: 'session_progress',
    mirrorSeq: 1,
    kind,
    sessionId: m.sessionId,
    orgId: m.orgId,
    invitationId: m.invitationId,
    testVersionId: m.testVersionId,
    rulesetVersionId: m.rulesetVersionId,
    consentId: m.consentId,
    receiptRef: m.receiptRef,
    state: ended ? 'suspended_awaiting_reschedule' : 'in_progress',
    startedAt: m.startedAt,
    deadlineAt: m.deadlineAt,
    authority: ended ? authority({ suspendedAt: SUSPENDED_AT }) : authority(),
    extraTimeSeconds: 0,
    accommodationApplied: false,
    device: DEVICE,
    ...(ended
      ? { served: servedOf(), poolSectionIds: [V3.sV], draws: drawsOf(), voice: voiceOf() }
      : {}),
    ...patch,
  };
};

/** The last message of this session when its candidate withdrew from it during the test (W0-10). */
export const withdrawnV3 = (
  w: SessionWorldV3,
  patch: Partial<SessionWithdrawnMessage> = {},
): SessionWithdrawnMessage => {
  const m = w.message;
  return {
    v: 1,
    jobKind: 'session_withdrawn',
    mirrorSeq: 5,
    sessionId: m.sessionId,
    orgId: m.orgId,
    invitationId: m.invitationId,
    testVersionId: m.testVersionId,
    rulesetVersionId: m.rulesetVersionId,
    consentId: m.consentId,
    receiptRef: m.receiptRef,
    state: 'withdrawn',
    startedAt: m.startedAt,
    deadlineAt: m.deadlineAt,
    withdrawnAt: WITHDRAWN_AT,
    lastEventSeq: 8,
    authority: authority({ lastEventSeq: 8, chainLength: 4, chainHead: 'd'.repeat(64) }),
    extraTimeSeconds: 0,
    accommodationApplied: false,
    device: DEVICE,
    served: servedOf(),
    poolSectionIds: [V3.sV],
    draws: drawsOf(),
    evidence: {
      eventsKey: m.evidence.eventsKey,
      eventsSha256: m.evidence.eventsSha256,
      ...chainOf(m.orgId, m.sessionId),
    },
    photo: null,
    photoSkippedReason: 'declined',
    voice: voiceOf(),
    diary: [],
    nudges: [],
    ...patch,
  };
};
