// Test fakes for the messaging consumer and claim stage: an in-memory world that behaves like migration M2-c for the paths
// the worker takes (claim compare-and-set on claim_id, rotate only for a queued invite/reschedule of an open invitation,
// record_send / record_send_failure / record_message_event with the status ranks and the unmatched reconcile, the
// 15-minute reclaim bounded as lead decision g (the send_claim_id mark, reclaims capped at 8), attempts capped at 8), real contact ciphertexts made with a DevKeyManager key (pii-crypto), a
// scripted sender and a capturing logger. Synthetic data only: names and addresses are built here, never real.
import { createLogger, type Logger } from '@trace/shared/log';
import { encryptField } from '@trace/pii-crypto';
import { DevKeyManager, type OutboundMessageV2, type SendResultV2 } from '@trace/vendors';
import type { MessagingDeps, MessagingSender } from './consumer.js';
import { createSendRateLimiter } from './rate-limit.js';
import type {
  MessageEventInput,
  MessagingDb,
  MessagingStore,
  OrgKeyRow,
  SendContext,
  SendErrorCode,
  TemplateRow,
} from './store.js';

export const ORG = '5d0c6a52-41f3-4b8e-9c27-1e6f0a3b7d01';
export const OTHER_ORG = '5d0c6a52-41f3-4b8e-9c27-1e6f0a3b7d02';
export const INVITATION = '5d0c6a52-41f3-4b8e-9c27-1e6f0a3b7d11';
export const TEMPLATE_INVITE = '5d0c6a52-41f3-4b8e-9c27-1e6f0a3b7d21';
export const TEMPLATE_REMINDER = '5d0c6a52-41f3-4b8e-9c27-1e6f0a3b7d22';
export const TEMPLATE_EXTRA_TIME = '5d0c6a52-41f3-4b8e-9c27-1e6f0a3b7d24';
export const TEMPLATE_RESCHEDULE = '5d0c6a52-41f3-4b8e-9c27-1e6f0a3b7d23';
export const ORIGIN = 'https://candidate.example.test';

/** Synthetic candidate values, assembled at run time (never a literal address in a fixture). */
export const SYNTH = {
  fullName: ['Zorawar', 'Synthetica', 'Testcase'].join(' '),
  firstName: 'Zorawar',
  email: `${['zorawar', 'synthetica'].join('.')}@${['loadsim', 'test'].join('.')}`,
};

const STATUS_RANK: Record<string, number> = {
  planned: 0,
  queued: 1,
  sent: 2,
  delivered: 3,
  bounced: 3,
  failed: 3,
  complained: 4,
};

export interface FakeMessage {
  id: string;
  orgId: string;
  invitationId: string;
  purpose: 'invite' | 'reminder' | 'reschedule' | 'extra_time';
  channel: 'email';
  templateId: string;
  idempotencyKey: string;
  scheduledFor: number;
  status: string;
  claimId: string | null;
  queuedAt: number | null;
  attempts: number;
  /** Stale finds of the 15-minute reclaim (M2-REV-4, capped at 8). */
  reclaims: number;
  /** The claim whose provider call may have started (rotate / mark_send_started), until that call's failure is recorded. */
  sendClaimId: string | null;
  /** record_send_failure's codes, plus `reclaim_exhausted`, which only the claim sets. */
  lastErrorCode: SendErrorCode | 'reclaim_exhausted' | null;
  provider: string | null;
  providerMessageId: string | null;
}

export interface FakeInvitation {
  id: string;
  orgId: string;
  status: string;
  tokenVersion: number;
  linkTokenHash: string;
  language: string;
  driveMode: 'scheduled' | 'open_window';
  /** drives.status as the send context, rotate and mark read it (M2-REV-1); scheduled unless a test changes it. */
  driveStatus: 'draft' | 'scheduled' | 'closed' | 'cancelled';
  slotStartsAt: number | null;
  deadlineAt: number;
  fullNameCt: string;
  emailCt: string;
  /** candidates.key_version and candidate_contacts.key_version as stored (1 unless a test changes them). */
  nameKeyVersion: number;
  contactKeyVersion: number;
}

export interface FakeWorld {
  now: number;
  messages: Map<string, FakeMessage>;
  invitations: Map<string, FakeInvitation>;
  templates: TemplateRow[];
  keys: Map<string, OrgKeyRow[]>;
  events: {
    messageId: string;
    providerEventId: string;
    event: string;
    bounceKind: string | null;
  }[];
  unmatched: (MessageEventInput & { id: string })[];
  /** Every SQL-function call, by name, in order (ids only). */
  calls: string[];
  /** Thrown by the next call of that name, once. */
  failNext: Map<string, Error>;
  keyManager: DevKeyManager;
}

let seq = 0;
export const uuidN = (n: number): string =>
  `7a3e1f90-0c4b-4d2a-8e6f-${n.toString(16).padStart(12, '0')}`;
export const nextId = (): string => uuidN(++seq + 1000);

const INVITE_BODY =
  'Hello {{candidate_first_name}},\n\nWhen: {{starts_at_ist}}\nLast time to finish: {{deadline_ist}}\n' +
  'Duration: {{duration_minutes}} minutes\nYou need: {{equipment_note}}.\n\nOpen your test here:\n{{invite_url}}';

export const templates = (): TemplateRow[] => [
  {
    id: TEMPLATE_INVITE,
    version: 1,
    language: 'en',
    subjectTemplate: 'Your {{test_name}} test from {{org_name}}',
    bodyTemplate: INVITE_BODY,
  },
  {
    id: TEMPLATE_RESCHEDULE,
    version: 1,
    language: 'en',
    subjectTemplate: 'New time for your {{test_name}} test',
    bodyTemplate: INVITE_BODY,
  },
  {
    id: TEMPLATE_REMINDER,
    version: 1,
    language: 'en',
    subjectTemplate: 'Reminder: your {{test_name}} test',
    bodyTemplate:
      'Hello {{candidate_first_name}},\n\nWhen: {{starts_at_ist}}\nUse the link in your invitation email.',
  },
  {
    id: TEMPLATE_EXTRA_TIME,
    version: 1,
    language: 'en',
    subjectTemplate: 'News about your {{test_name}} test',
    bodyTemplate: 'Hello {{candidate_first_name}},\n\nThere is news about your request.',
  },
];

const TEMPLATE_OF: Record<FakeMessage['purpose'], string> = {
  invite: TEMPLATE_INVITE,
  reminder: TEMPLATE_REMINDER,
  reschedule: TEMPLATE_RESCHEDULE,
  extra_time: TEMPLATE_EXTRA_TIME,
};

/** The world clock's start (epoch ms). */
export const WORLD_START = Date.parse('2026-11-02T04:30:00Z');

/** A world with one org, its contacts key (version 1) and one scheduled-drive invitation with real ciphertexts. */
export const world = async (
  patch: { fullName?: string; email?: string; driveMode?: 'scheduled' | 'open_window' } = {},
): Promise<FakeWorld> => {
  const kek = crypto.getRandomValues(new Uint8Array(32));
  const keyManager = new DevKeyManager('dev', { kek });
  const dk = await keyManager.generateDataKey(ORG, 'contacts', { keyVersion: 1 });
  const ctx = { orgId: ORG, keyVersion: 1 };
  const [fullNameCt, emailCt] = await Promise.all([
    encryptField(dk.plaintext, { ...ctx, field: 'full_name' }, patch.fullName ?? SYNTH.fullName),
    encryptField(dk.plaintext, { ...ctx, field: 'email' }, patch.email ?? SYNTH.email),
  ]);
  const now = WORLD_START;
  const mode = patch.driveMode ?? 'scheduled';
  return {
    now,
    messages: new Map(),
    invitations: new Map([
      [
        INVITATION,
        {
          id: INVITATION,
          orgId: ORG,
          status: 'created',
          tokenVersion: 1,
          linkTokenHash: '0'.repeat(64),
          language: 'en',
          driveMode: mode,
          driveStatus: 'scheduled',
          slotStartsAt: mode === 'scheduled' ? Date.parse('2026-11-04T04:30:00Z') : null,
          deadlineAt: Date.parse('2026-11-30T12:30:00Z'),
          fullNameCt,
          emailCt,
          nameKeyVersion: 1,
          contactKeyVersion: 1,
        },
      ],
    ]),
    templates: templates(),
    keys: new Map([[ORG, [{ keyVersion: 1, kmsKeyRef: dk.kmsKeyRef, wrappedDek: dk.wrapped }]]]),
    events: [],
    unmatched: [],
    calls: [],
    failNext: new Map(),
    keyManager,
  };
};

/** Plans one message (status planned) and returns it. */
export const plan = (
  w: FakeWorld,
  patch: Partial<FakeMessage> & { purpose?: FakeMessage['purpose'] } = {},
): FakeMessage => {
  const purpose = patch.purpose ?? 'invite';
  const m: FakeMessage = {
    id: nextId(),
    orgId: ORG,
    invitationId: INVITATION,
    purpose,
    channel: 'email',
    templateId: TEMPLATE_OF[purpose],
    idempotencyKey: `${INVITATION}:invite:0`,
    scheduledFor: w.now,
    status: 'planned',
    claimId: null,
    queuedAt: null,
    attempts: 0,
    reclaims: 0,
    sendClaimId: null,
    lastErrorCode: null,
    provider: null,
    providerMessageId: null,
    ...patch,
  };
  w.messages.set(m.id, m);
  return m;
};

/**
 * claim_due_messages as M2-c: planned rows due, plus queued rows older than 15 min, attempts < 8; a new claim each. A
 * stale queued row (lead decision g, M2-REV-4) whose claim may have reached the provider (sendClaimId) ends failed
 * `timeout`, its 8th stale find ends it failed `reclaim_exhausted`, any other gets a new claim and reclaims + 1. Only the rows left
 * queued are returned.
 */
export const claimDue = (
  w: FakeWorld,
  limit: number,
): { org_id: string; id: string; claim_id: string; reclaimed: boolean }[] => {
  const due = [...w.messages.values()]
    .filter(
      (m) =>
        m.attempts < 8 &&
        ((m.status === 'planned' && m.scheduledFor <= w.now) ||
          (m.status === 'queued' && m.queuedAt !== null && m.queuedAt < w.now - 15 * 60_000)),
    )
    .sort((a, b) => a.scheduledFor - b.scheduledFor || a.id.localeCompare(b.id))
    .slice(0, limit);
  const out: { org_id: string; id: string; claim_id: string; reclaimed: boolean }[] = [];
  for (const m of due) {
    const reclaimed = m.status === 'queued';
    if (reclaimed) {
      const maybeSent = m.sendClaimId !== null && m.sendClaimId === m.claimId;
      const exhausted = m.reclaims + 1 >= 8;
      m.reclaims = Math.min(m.reclaims + 1, 8);
      if (maybeSent || exhausted) {
        m.status = 'failed';
        m.lastErrorCode = maybeSent ? 'timeout' : 'reclaim_exhausted';
        continue;
      }
    }
    m.status = 'queued';
    m.queuedAt = w.now;
    m.claimId = nextId();
    out.push({ org_id: m.orgId, id: m.id, claim_id: m.claimId, reclaimed });
  }
  return out;
};

/** Claims one message now and returns its queue body. */
export const claim = (
  w: FakeWorld,
  m: FakeMessage,
): { orgId: string; id: string; claimId: string } => {
  m.status = 'queued';
  m.queuedAt = w.now;
  m.claimId = nextId();
  return { orgId: m.orgId, id: m.id, claimId: m.claimId };
};

const applyEvent = (w: FakeWorld, m: FakeMessage, e: MessageEventInput): string => {
  if (w.events.some((x) => x.providerEventId === e.providerEventId)) return 'duplicate';
  w.events.push({
    messageId: m.id,
    providerEventId: e.providerEventId,
    event: e.event,
    bounceKind: e.bounceKind,
  });
  const to: Record<string, string | null> = {
    send: 'sent',
    delivery: 'delivered',
    bounce: e.bounceKind === 'transient' ? null : 'bounced',
    complaint: 'complained',
    reject: 'failed',
    delivery_delay: null,
  };
  const next = to[e.event] ?? null;
  if (
    next !== null &&
    m.status !== 'planned' &&
    m.status !== 'cancelled' &&
    (STATUS_RANK[next] ?? 0) > (STATUS_RANK[m.status] ?? 0)
  ) {
    m.status = next;
  }
  return 'applied';
};

const guardError = (text: string): Error =>
  Object.assign(new Error(`TRACE_GUARD: ${text}`), { code: '42501' });

/** M2-REV-19: the 12-minute database-clock lease of rotate_link_for_send and mark_send_started. */
const leaseExpired = (w: FakeWorld, m: FakeMessage): boolean =>
  m.queuedAt !== null && m.queuedAt < w.now - 12 * 60_000;

const take = (w: FakeWorld, name: string): void => {
  w.calls.push(name);
  const e = w.failNext.get(name);
  if (e !== undefined) {
    w.failNext.delete(name);
    throw e;
  }
};

export const fakeStore = (w: FakeWorld, orgId: string): MessagingStore => ({
  sendContext: async (messageId, claimId): Promise<SendContext | null> => {
    take(w, 'send_context');
    const m = w.messages.get(messageId);
    if (m === undefined || m.orgId !== orgId || m.status !== 'queued' || m.claimId !== claimId)
      return null;
    const inv = w.invitations.get(m.invitationId)!;
    return {
      messageId: m.id,
      invitationId: m.invitationId,
      purpose: m.purpose,
      channel: m.channel,
      templateId: m.templateId,
      language: inv.language,
      idempotencyKey: m.idempotencyKey,
      attempts: m.attempts,
      invitationStatus: inv.status,
      driveMode: inv.driveMode,
      driveStatus: inv.driveStatus,
      slotStartsAt: inv.slotStartsAt,
      deadlineAt: inv.deadlineAt,
      durationSeconds: 1800,
      testName: 'Synthetic Aptitude',
      orgName: 'Synthetic Org',
      fullNameCt: inv.fullNameCt,
      nameKeyVersion: inv.nameKeyVersion,
      emailCt: inv.emailCt,
      contactKeyVersion: inv.contactKeyVersion,
    };
  },
  template: async (purpose) => {
    take(w, 'template');
    const id = TEMPLATE_OF[purpose as FakeMessage['purpose']];
    return w.templates.find((t) => t.id === id) ?? null;
  },
  contactKeys: async (versions) => {
    take(w, 'contact_keys');
    return (w.keys.get(orgId) ?? []).filter((k) => versions.includes(k.keyVersion));
  },
  rotateLink: async (messageId, claimId, hash) => {
    take(w, 'rotate');
    const m = w.messages.get(messageId);
    if (
      m === undefined ||
      m.orgId !== orgId ||
      m.status !== 'queued' ||
      m.claimId !== claimId ||
      (m.purpose !== 'invite' && m.purpose !== 'reschedule')
    ) {
      throw guardError('message not claimed');
    }
    if (m.sendClaimId === claimId) throw guardError('send already started');
    if (leaseExpired(w, m)) throw guardError('claim lease expired');
    const inv = w.invitations.get(m.invitationId)!;
    if (!['created', 'sent', 'otp_verified'].includes(inv.status))
      throw guardError('invitation_closed');
    if (inv.driveStatus !== 'scheduled') throw guardError('invitation_closed');
    if (!/^[0-9a-f]{64}$/.test(hash))
      throw Object.assign(new Error('TRACE_BAD_INPUT'), { code: '22023' });
    inv.linkTokenHash = hash;
    inv.tokenVersion += 1;
    m.sendClaimId = claimId;
    return inv.tokenVersion;
  },
  markSendStarted: async (messageId, claimId) => {
    take(w, 'mark_send');
    const m = w.messages.get(messageId);
    if (m === undefined || m.orgId !== orgId || m.status !== 'queued' || m.claimId !== claimId) {
      throw guardError('message not claimed');
    }
    if (m.sendClaimId === claimId) throw guardError('send already started');
    if (leaseExpired(w, m)) throw guardError('claim lease expired');
    if (w.invitations.get(m.invitationId)!.driveStatus !== 'scheduled')
      throw guardError('invitation_closed');
    m.sendClaimId = claimId;
  },
  recordSend: async (messageId, claimId, provider, providerMessageId) => {
    take(w, 'record_send');
    const m = w.messages.get(messageId);
    // Fix round 1 (M2-REV-4): also a row the reclaim failed `timeout` while this claim's marked call ran.
    const lateTimeout =
      m?.status === 'failed' && m.lastErrorCode === 'timeout' && m.sendClaimId === claimId;
    if (
      m === undefined ||
      m.orgId !== orgId ||
      (m.status !== 'queued' && !lateTimeout) ||
      m.claimId !== claimId
    )
      return false;
    m.status = 'sent';
    m.provider = provider;
    m.providerMessageId = providerMessageId;
    m.attempts = Math.min(m.attempts + 1, 8);
    m.lastErrorCode = null;
    const inv = w.invitations.get(m.invitationId)!;
    if ((m.purpose === 'invite' || m.purpose === 'reschedule') && inv.status === 'created')
      inv.status = 'sent';
    for (const u of w.unmatched.filter(
      (x) =>
        x.orgId === orgId && x.provider === provider && x.providerMessageId === providerMessageId,
    )) {
      applyEvent(w, m, u);
      w.unmatched.splice(w.unmatched.indexOf(u), 1);
    }
    return true;
  },
  recordSendFailure: async (messageId, claimId, code, final, sendStarted) => {
    take(w, 'record_failure');
    const m = w.messages.get(messageId);
    if (m === undefined || m.orgId !== orgId || m.status !== 'queued' || m.claimId !== claimId)
      return null;
    if (m.sendClaimId === claimId && !sendStarted) return 'send_started';
    m.status = final || m.attempts + 1 >= 8 ? 'failed' : 'queued';
    m.attempts = Math.min(m.attempts + 1, 8);
    m.lastErrorCode = code;
    m.sendClaimId = null;
    return m.status as 'queued' | 'failed';
  },
  recordEvent: async (e) => {
    take(w, 'record_event');
    const m = [...w.messages.values()].find(
      (x) => x.provider === e.provider && x.providerMessageId === e.providerMessageId,
    );
    if ((m?.orgId ?? e.orgId) !== orgId) throw guardError('not the job org');
    if (m !== undefined) return applyEvent(w, m, e);
    if (!w.unmatched.some((u) => u.providerEventId === e.providerEventId)) {
      w.unmatched.push({ ...e, id: nextId() });
    }
    return 'unmatched';
  },
});

/** A MessagingDb over the world: each run is one "transaction" bound to its org. */
export const fakeDb = (w: FakeWorld, opened: string[] = []): MessagingDb => ({
  run: async (orgId, fn) => {
    opened.push(orgId);
    return fn(fakeStore(w, orgId));
  },
});

export interface Sent extends OutboundMessageV2 {
  at: number;
}

/** A scripted sender: each call takes the next outcome (default accepted), and records what it was asked to send. */
export const scriptedSender = (
  outcomes: (Error | 'ok')[] = [],
  rate = 50,
  clock: () => number = () => 0,
): MessagingSender & { sent: Sent[]; attempts: OutboundMessageV2[] } => {
  const sent: Sent[] = [];
  const attempts: OutboundMessageV2[] = [];
  let n = 0;
  return {
    sent,
    attempts,
    sendRatePerSecond: () => rate,
    send: async (msg): Promise<SendResultV2> => {
      attempts.push(msg);
      const outcome = outcomes.shift() ?? 'ok';
      if (outcome !== 'ok') throw outcome;
      sent.push({ ...msg, at: clock() });
      n += 1;
      return { provider: 'loadsim', providerMessageId: `loadsim-pm-${n}`, status: 'accepted' };
    },
  };
};

export const capturedLog = (): { log: Logger; lines: string[] } => {
  const lines: string[] = [];
  return {
    lines,
    log: createLogger({ service: 'jobs', version: 'dev', sink: (l) => lines.push(l) }),
  };
};

/** Consumer dependencies over a world; override any part. */
export const depsOf = (
  w: FakeWorld,
  patch: Partial<MessagingDeps> = {},
): MessagingDeps & { lines: string[] } => {
  const { log, lines } = capturedLog();
  return {
    db: fakeDb(w),
    messaging: scriptedSender(),
    keys: w.keyManager,
    candidateOrigin: ORIGIN,
    limiter: createSendRateLimiter(() => w.now),
    sleep: async () => {},
    now: () => w.now,
    inFlight: new Set(),
    log,
    lines,
    ...patch,
  };
};

export interface Settled {
  acks: number;
  retries: number;
  delays: (number | undefined)[];
}

/** A queue message; its enqueue time defaults to the world's start (inside the claim lease budget). */
export const fakeMessage = (
  body: unknown,
  attempts = 1,
  timestamp: Date = new Date(WORLD_START),
): Message<unknown> & Settled => {
  const m = {
    id: `q-${nextId()}`,
    timestamp,
    body,
    attempts,
    acks: 0,
    retries: 0,
    delays: [] as (number | undefined)[],
    ack() {
      m.acks += 1;
    },
    retry(options?: { delaySeconds?: number }) {
      m.retries += 1;
      m.delays.push(options?.delaySeconds);
    },
  };
  return m;
};

export const batchOf = (messages: readonly Message<unknown>[]): MessageBatch<unknown> => ({
  queue: 'trace-messages-dev',
  messages,
  metadata: { metrics: { backlogCount: 0, backlogBytes: 0, oldestMessageTimestamp: new Date(0) } },
  ackAll() {},
  retryAll() {},
});

export const ENV = { VERSION: 'dev', TRACE_ENV: 'dev' } as unknown as Env;
export const CTX = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
