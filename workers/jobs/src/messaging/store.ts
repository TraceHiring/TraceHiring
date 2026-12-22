// The messaging worker's SQL (specs/m2-scheduling-invites.md §3.3, §6.3, R2-4, R3-5, R3-6, R5-9, R5-45; migration M2-c
// lead decisions a-c). Every call runs on the `messaging` stage (trace_messaging_worker bound to the message's org) and
// goes through the DEFINER functions as built, never a table write: message_send_context (the render facts and the
// recipient ciphertext, only while the claim holds), message_template, rotate_link_for_send, mark_send_started,
// record_send, record_send_failure and record_message_event; plus the org's own org_keys rows (SELECT policy on job_org_id). SQL
// text is constant; values are bound parameters. A row that does not have the expected shape is a constant error.
import type { SqlTx } from '@trace/shared/jobs';
import { z } from 'zod';

/** The constant error for a result row of an unexpected shape. */
export const MESSAGING_BAD_ROW = 'messaging_bad_row';

/** `extra_time` (M3b §3.5): planned by the database with a decision on a drive row; it has no link, like a reminder. */
export type MessagePurposeRow = 'invite' | 'reminder' | 'reschedule' | 'extra_time';
export type MessageChannelRow = 'email' | 'sms' | 'whatsapp';

/** outbound_messages.last_error_code (the record_send_failure list). */
export type SendErrorCode =
  | 'bad_recipient'
  | 'provider_rejected'
  | 'provider_unavailable'
  | 'throttled'
  | 'render_failed'
  | 'crypto_unavailable'
  | 'invitation_closed'
  | 'timeout'
  | 'unknown';

/** One claimed message's render facts and recipient ciphertext (private.message_send_context). */
export interface SendContext {
  messageId: string;
  invitationId: string;
  purpose: MessagePurposeRow;
  channel: MessageChannelRow;
  templateId: string;
  language: string;
  idempotencyKey: string;
  attempts: number;
  invitationStatus: string;
  driveMode: 'scheduled' | 'open_window';
  /** drives.status (M2-REV-1): a message of a drive that is not scheduled is never sent. */
  driveStatus: 'draft' | 'scheduled' | 'closed' | 'cancelled';
  /** epoch ms; null for an open-window drive. */
  slotStartsAt: number | null;
  /** epoch ms. */
  deadlineAt: number;
  durationSeconds: number;
  testName: string;
  orgName: string;
  fullNameCt: string;
  /** candidates.key_version as stored (must be the full-name ciphertext's own version, DB-B3-8). */
  nameKeyVersion: number;
  emailCt: string;
  /** candidate_contacts.key_version as stored (must be the email ciphertext's own version, DB-B3-8). */
  contactKeyVersion: number;
}

export interface TemplateRow {
  id: string;
  version: number;
  language: string;
  subjectTemplate: string | null;
  bodyTemplate: string;
}

export interface OrgKeyRow {
  keyVersion: number;
  kmsKeyRef: string;
  wrappedDek: string;
}

export interface MessageEventInput {
  provider: string;
  providerEventId: string;
  providerMessageId: string;
  event: 'send' | 'delivery' | 'bounce' | 'complaint' | 'reject' | 'delivery_delay';
  bounceKind: 'permanent' | 'transient' | 'undetermined' | null;
  /** ISO-8601. */
  occurredAt: string;
  /** The org tag of the event (the message's org). */
  orgId: string;
}

export interface MessagingStore {
  /** The claimed message's facts, or null when the claim no longer holds (sent, reclaimed, or another claim). */
  sendContext(messageId: string, claimId: string): Promise<SendContext | null>;
  /** The newest template for purpose, channel and language (English fallback), or null. */
  template(purpose: string, channel: string, language: string): Promise<TemplateRow | null>;
  /** The org's `contacts` keys of the given versions. */
  contactKeys(versions: readonly number[]): Promise<OrgKeyRow[]>;
  /**
   * rotate_link_for_send: the new token version; it also marks the provider call that follows (M2-REV-4). Throws the
   * database error (see rotateErrorKind).
   */
  rotateLink(messageId: string, claimId: string, hash: string): Promise<number>;
  /**
   * mark_send_started: marks the provider call of a message with no link (a reminder) under the claim, right before it
   * (M2-REV-4). Throws the database error (see rotateErrorKind).
   */
  markSendStarted(messageId: string, claimId: string): Promise<void>;
  /** record_send: false when the claim no longer holds. */
  recordSend(
    messageId: string,
    claimId: string,
    provider: string,
    providerMessageId: string,
  ): Promise<boolean>;
  /**
   * record_send_failure: 'queued' (retry), 'failed', or null when the claim no longer holds. `sendStarted`: this
   * delivery made the provider call that failed. Without it a claim whose provider call is marked stays as it is:
   * 'send_started' (M2-REV-4 fix round 2).
   */
  recordSendFailure(
    messageId: string,
    claimId: string,
    code: SendErrorCode,
    final: boolean,
    sendStarted: boolean,
  ): Promise<'queued' | 'failed' | 'send_started' | null>;
  /** record_message_event: applied | duplicate | unmatched | dropped. */
  recordEvent(event: MessageEventInput): Promise<string>;
}

/** How the consumer gets a store: one transaction on the messaging stage bound to `orgId`. */
export interface MessagingDb {
  run<T>(orgId: string, fn: (store: MessagingStore) => Promise<T>): Promise<T>;
}

export const SEND_CONTEXT_SQL =
  'select c.message_id::text as message_id, c.invitation_id::text as invitation_id, c.purpose, c.channel, ' +
  'c.template_id::text as template_id, c.language, c.idempotency_key, c.attempts::int as attempts, ' +
  'c.invitation_status::text as invitation_status, c.drive_mode::text as drive_mode, ' +
  'c.drive_status::text as drive_status, ' +
  '(extract(epoch from c.slot_starts_at) * 1000)::float8 as slot_starts_ms, ' +
  '(extract(epoch from c.deadline_at) * 1000)::float8 as deadline_ms, c.duration_seconds::int as duration_seconds, ' +
  'c.test_name, c.org_name, c.full_name_ct, c.name_key_version::int as name_key_version, c.email_ct, ' +
  'c.contact_key_version::int as contact_key_version ' +
  'from private.message_send_context($1::uuid, $2::uuid, $3::uuid) as c';
export const TEMPLATE_SQL =
  'select t.id::text as id, t.version::int as version, t.language, t.subject_template, t.body_template ' +
  'from private.message_template($1, $2, $3) as t';
export const CONTACT_KEYS_SQL =
  'select k.key_version::int as key_version, k.kms_key_ref, k.wrapped_dek from public.org_keys as k ' +
  "where k.org_id = $1::uuid and k.purpose = 'contacts' and k.key_version in ($2::int, $3::int)";
export const ROTATE_SQL =
  'select private.rotate_link_for_send($1::uuid, $2::uuid, $3::uuid, $4)::int as token_version';
export const MARK_SEND_SQL =
  'select private.mark_send_started($1::uuid, $2::uuid, $3::uuid)::text as marked';
export const RECORD_SEND_SQL =
  'select private.record_send($1::uuid, $2::uuid, $3::uuid, $4, $5) as recorded';
export const RECORD_FAILURE_SQL =
  'select private.record_send_failure($1::uuid, $2::uuid, $3::uuid, $4, $5::boolean, $6::boolean) as status';
export const RECORD_EVENT_SQL =
  'select private.record_message_event($1, $2, $3, $4, $5, $6::text::timestamptz, $7::uuid) as outcome';

const uuid = z.uuid();
const ContextRow = z.object({
  message_id: uuid,
  invitation_id: uuid,
  purpose: z.enum(['invite', 'reminder', 'reschedule', 'extra_time']),
  channel: z.enum(['email', 'sms', 'whatsapp']),
  template_id: uuid,
  language: z.string().min(1).max(8),
  idempotency_key: z.string().min(1).max(200),
  attempts: z.number().int().min(0).max(8),
  invitation_status: z.string().min(1).max(32),
  drive_mode: z.enum(['scheduled', 'open_window']),
  drive_status: z.enum(['draft', 'scheduled', 'closed', 'cancelled']),
  slot_starts_ms: z.number().finite().nullable(),
  deadline_ms: z.number().finite(),
  duration_seconds: z.number().int().positive(),
  test_name: z.string().min(1).max(500),
  org_name: z.string().min(1).max(500),
  full_name_ct: z.string().min(1).max(2048),
  name_key_version: z.number().int().min(1),
  email_ct: z.string().min(1).max(2048),
  contact_key_version: z.number().int().min(1),
});
const TemplateRowSchema = z.object({
  id: uuid,
  version: z.number().int().min(1),
  language: z.string().min(1).max(8),
  subject_template: z.string().nullable(),
  body_template: z.string().min(1),
});
const KeyRow = z.object({
  key_version: z.number().int().min(1),
  kms_key_ref: z.string().min(1).max(256),
  wrapped_dek: z.string().min(1).max(1024),
});

const parse = <T>(schema: z.ZodType<T>, row: unknown): T => {
  const r = schema.safeParse(row);
  if (!r.success) throw new Error(MESSAGING_BAD_ROW);
  return r.data;
};

const one = <R extends object>(rows: readonly R[]): R => {
  if (rows.length !== 1 || rows[0] === undefined) throw new Error(MESSAGING_BAD_ROW);
  return rows[0];
};

export const sqlMessagingStore = (tx: SqlTx, orgId: string): MessagingStore => ({
  sendContext: async (messageId, claimId) => {
    const rows = await tx.query(SEND_CONTEXT_SQL, [orgId, messageId, claimId]);
    if (rows.length === 0) return null;
    const r = parse(ContextRow, one(rows));
    return {
      messageId: r.message_id,
      invitationId: r.invitation_id,
      purpose: r.purpose,
      channel: r.channel,
      templateId: r.template_id,
      language: r.language,
      idempotencyKey: r.idempotency_key,
      attempts: r.attempts,
      invitationStatus: r.invitation_status,
      driveMode: r.drive_mode,
      driveStatus: r.drive_status,
      slotStartsAt: r.slot_starts_ms,
      deadlineAt: r.deadline_ms,
      durationSeconds: r.duration_seconds,
      testName: r.test_name,
      orgName: r.org_name,
      fullNameCt: r.full_name_ct,
      nameKeyVersion: r.name_key_version,
      emailCt: r.email_ct,
      contactKeyVersion: r.contact_key_version,
    };
  },
  template: async (purpose, channel, language) => {
    const rows = await tx.query(TEMPLATE_SQL, [purpose, channel, language]);
    if (rows.length === 0) return null;
    const r = parse(TemplateRowSchema, one(rows));
    return {
      id: r.id,
      version: r.version,
      language: r.language,
      subjectTemplate: r.subject_template,
      bodyTemplate: r.body_template,
    };
  },
  contactKeys: async (versions) => {
    const [a, b] = [versions[0], versions[1] ?? versions[0]];
    if (a === undefined || b === undefined) return [];
    const rows = await tx.query(CONTACT_KEYS_SQL, [orgId, a, b]);
    return rows.map((row) => {
      const r = parse(KeyRow, row);
      return { keyVersion: r.key_version, kmsKeyRef: r.kms_key_ref, wrappedDek: r.wrapped_dek };
    });
  },
  rotateLink: async (messageId, claimId, hash) => {
    const r = one(
      await tx.query<{ token_version: unknown }>(ROTATE_SQL, [orgId, messageId, claimId, hash]),
    );
    if (typeof r.token_version !== 'number' || !Number.isInteger(r.token_version)) {
      throw new Error(MESSAGING_BAD_ROW);
    }
    return r.token_version;
  },
  markSendStarted: async (messageId, claimId) => {
    one(await tx.query(MARK_SEND_SQL, [orgId, messageId, claimId]));
  },
  recordSend: async (messageId, claimId, provider, providerMessageId) => {
    const r = one(
      await tx.query<{ recorded: unknown }>(RECORD_SEND_SQL, [
        orgId,
        messageId,
        claimId,
        provider,
        providerMessageId,
      ]),
    );
    if (typeof r.recorded !== 'boolean') throw new Error(MESSAGING_BAD_ROW);
    return r.recorded;
  },
  recordSendFailure: async (messageId, claimId, code, final, sendStarted) => {
    const r = one(
      await tx.query<{ status: unknown }>(RECORD_FAILURE_SQL, [
        orgId,
        messageId,
        claimId,
        code,
        final,
        sendStarted,
      ]),
    );
    if (r.status === null) return null;
    if (r.status !== 'queued' && r.status !== 'failed' && r.status !== 'send_started') {
      throw new Error(MESSAGING_BAD_ROW);
    }
    return r.status;
  },
  recordEvent: async (e) => {
    const r = one(
      await tx.query<{ outcome: unknown }>(RECORD_EVENT_SQL, [
        e.provider,
        e.providerEventId,
        e.providerMessageId,
        e.event,
        e.bounceKind,
        e.occurredAt,
        e.orgId,
      ]),
    );
    if (typeof r.outcome !== 'string') throw new Error(MESSAGING_BAD_ROW);
    return r.outcome;
  },
});

/** The SQLSTATE of a driver error (five upper-case letters or digits), or null. */
export const sqlStateOf = (err: unknown): string | null => {
  const code = typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : null;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : null;
};

/** SQLSTATEs a retry cannot change: a refused input (22023) or a refused caller (42501). */
export const DETERMINISTIC_SQLSTATES: readonly string[] = ['22023', '42501'];

/**
 * A database error that repeats on every retry (B3-SR-2, DB-B3-6): a result row of an unexpected shape, or a SQLSTATE
 * of DETERMINISTIC_SQLSTATES. Anything else (a lost connection, a timeout) may pass on a later delivery.
 */
export const deterministicDbError = (err: unknown): boolean =>
  (err instanceof Error && err.message === MESSAGING_BAD_ROW) ||
  DETERMINISTIC_SQLSTATES.includes(sqlStateOf(err) ?? '');

/**
 * What a rotate_link_for_send or mark_send_started refusal means: `claim_lost` (TRACE_GUARD: message not claimed, or
 * TRACE_GUARD: claim lease expired, the 12-minute database-clock fence of M2-REV-19), `invitation_closed`
 * (TRACE_GUARD: invitation_closed), `send_started` (TRACE_GUARD: send already started: this claim's provider call
 * was already marked, M2-REV-4 fix round 1), or `other` (any other error: the database). Reads only the functions' own constant
 * guard texts; the error is never logged.
 */
export const rotateErrorKind = (
  err: unknown,
): 'claim_lost' | 'invitation_closed' | 'send_started' | 'other' => {
  if (sqlStateOf(err) !== '42501') return 'other';
  const message =
    typeof err === 'object' && err !== null ? (err as { message?: unknown }).message : null;
  if (typeof message !== 'string') return 'other';
  if (message.includes('TRACE_GUARD: invitation_closed')) return 'invitation_closed';
  if (message.includes('TRACE_GUARD: message not claimed')) return 'claim_lost';
  if (message.includes('TRACE_GUARD: claim lease expired')) return 'claim_lost';
  if (message.includes('TRACE_GUARD: send already started')) return 'send_started';
  return 'other';
};
