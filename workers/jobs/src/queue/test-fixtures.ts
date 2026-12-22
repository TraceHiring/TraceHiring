// Synthetic fixtures for the queue tests: a valid SessionMirrorMessage (spec §4.4) and a fake Workers
// Message / MessageBatch. All ids are made-up UUIDs; nothing here is real data.
import type {
  SessionMirrorMessageV1,
  SessionProgressMessage,
  SessionWithdrawnMessage,
} from '@trace/shared/contracts/candidate';

// Realistic (random-looking) v4 ids: the redactor treats long digit runs, such as all zeros, as numbers.
const uuid = (n: number): string =>
  `3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b${n.toString(16).padStart(3, '0')}`;
const HEX = 'a'.repeat(64);

export const ORG_ID = uuid(42);
export const SESSION_ID = uuid(60);
export const RULESET_ID = uuid(51);

export const mirrorKey = (orgId: string, sessionId: string): string =>
  `sessions/${orgId}/${sessionId}/mirror.json`;

/** A valid v1 mirror message; `patch` overrides top-level fields. */
export const validMessage = (
  patch: Partial<SessionMirrorMessageV1> = {},
): SessionMirrorMessageV1 => ({
  v: 1,
  jobKind: 'session_mirror',
  mirrorSeq: 1,
  jobKey: `${SESSION_ID}:session_mirror:${RULESET_ID}`,
  sessionId: SESSION_ID,
  orgId: ORG_ID,
  invitationId: uuid(41),
  testVersionId: uuid(50),
  rulesetVersionId: RULESET_ID,
  consentId: uuid(61),
  state: 'submitted',
  receiptRef: 'ABCD1234',
  startedAt: '2026-10-15T09:00:00.000Z',
  deadlineAt: '2026-10-15T10:00:00.000Z',
  submittedAt: '2026-10-15T09:30:00.000Z',
  lastEventSeq: 42,
  streamCount: 2,
  resumeCount: 1,
  served: [{ position: 1, itemVersionId: uuid(52), servedAt: '2026-10-15T09:00:05.000Z' }],
  evidence: {
    finalKey: `sessions/${ORG_ID}/${SESSION_ID}/final.json`,
    finalSha256: HEX,
    eventsKey: `sessions/${ORG_ID}/${SESSION_ID}/events.ndjson`,
    eventsSha256: HEX,
  },
  replay: 'ok',
  signalCatalogVersion: 'd1-signals-v1', // SIGNAL_CATALOG_VERSION (R2 lead request 4)
  coverage: { activeMs: 600000, coveredMs: 590000 },
  gaps: [],
  photo: null,
  photoSkippedReason: 'declined',
  ...patch,
});

const AUTHORITY: SessionProgressMessage['authority'] = {
  policyId: 'conn-v1',
  creditedSeconds: 0,
  creditedResumes: 0,
  reloginCount: 0,
  amnestyRelogins: 0,
  streamCount: 1,
  outageCount: 0,
  outageSecondsSum: 0,
  outagesNearThreshold: 0,
  pausedEditRefusals: 0,
  nonceMismatches: 0,
  clockRegressions: 0,
  chainHead: HEX,
  chainLength: 1,
  lastEventSeq: 0,
  suspendedAt: null,
  outages: [],
  tails: [],
};

/** A valid progress message (M3a §3.7) of the same session; `patch` overrides top-level fields. */
export const validProgress = (
  patch: Partial<SessionProgressMessage> = {},
): SessionProgressMessage => ({
  v: 1,
  jobKind: 'session_progress',
  mirrorSeq: 1,
  kind: 'start',
  sessionId: SESSION_ID,
  orgId: ORG_ID,
  invitationId: uuid(41),
  testVersionId: uuid(50),
  rulesetVersionId: RULESET_ID,
  consentId: uuid(61),
  receiptRef: 'ABCD1234',
  state: 'in_progress',
  startedAt: '2026-10-15T09:00:00.000Z',
  deadlineAt: '2026-10-15T10:00:00.000Z',
  authority: AUTHORITY,
  ...patch,
});

/** A valid message of a withdrawn package v1 session (M3b W0-10); `patch` overrides top-level fields. */
export const validWithdrawn = (
  patch: Partial<SessionWithdrawnMessage> = {},
): SessionWithdrawnMessage => {
  const { kind, ...always } = validProgress({ mirrorSeq: 3 });
  void kind;
  const { served, evidence, lastEventSeq } = validMessage();
  return {
    ...always,
    jobKind: 'session_withdrawn',
    state: 'withdrawn',
    withdrawnAt: '2026-10-15T09:20:00.000Z',
    lastEventSeq,
    served: served.map(({ position, itemVersionId, servedAt }) => ({
      position,
      itemVersionId,
      servedAt,
    })),
    evidence: { eventsKey: evidence.eventsKey, eventsSha256: evidence.eventsSha256 },
    photo: null,
    photoSkippedReason: 'declined',
    ...patch,
  };
};

export interface FakeMessage extends Message<unknown> {
  readonly acked: () => number;
  readonly retried: () => number;
  /** The options of each retry() call, in order (M3a A-24: every retry carries a delay). */
  readonly retryOptions: () => (QueueRetryOptions | undefined)[];
}

/** A Message whose ack() and retry() calls are counted; `attempts` is the platform's count, from 1. */
export const fakeMessage = (body: unknown, id = 'msg-1', attempts = 1): FakeMessage => {
  let acks = 0;
  const retries: (QueueRetryOptions | undefined)[] = [];
  return {
    id,
    timestamp: new Date('2026-10-15T09:30:00.000Z'),
    body,
    attempts,
    ack() {
      acks++;
    },
    retry(options?: QueueRetryOptions) {
      retries.push(options);
    },
    acked: () => acks,
    retried: () => retries.length,
    retryOptions: () => [...retries],
  };
};

export const fakeBatch = (messages: readonly Message<unknown>[]): MessageBatch<unknown> => ({
  messages,
  queue: 'trace-session-mirror-test',
  metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  retryAll() {},
  ackAll() {},
});
