// POST /webhooks/ses (specs/m2-scheduling-invites.md M2-14, M2-15, R2-18, R3-5, R4-6, R5-26, R5-37, E14, E15, E16;
// AT-M2-13): SES event notifications through an SNS HTTPS subscription. No org route and no caller token: the SNS
// signature (sns.ts) is the authentication. Order: strict parse → topic allow-list (before any certificate fetch,
// M2-REV-13) → signature and certificate host and path → then, by type:
// - SubscriptionConfirmation: confirmed by a GET of `SubscribeURL` (already checked to be on the SNS host);
// - UnsubscribeConfirmation: acknowledged, nothing else;
// - Notification: the SES event is reduced to ids, an event name, a bounce kind and a time, and handed to
//   private.record_message_event as trace_api with no org bound (the function derives the org from the provider
//   message id; an unknown id is kept as unmatched under the `org` message tag, or dropped without one, R4-6). The
//   SNS MessageId is the provider event id, so a replay is a no-op (E15).
// A forged or unverifiable request is 403 and writes nothing (E16); a certificate host that cannot answer is 503. The SES payload carries recipient addresses; none
// is read, stored, logged or answered. Delivery status changes only the message row; nothing acts on a candidate (E14,
// rule 2). Answers are constant (`{ ok: true }` or `{ error: { code } }`).
import { Hono } from 'hono';
import { z } from 'zod';
import { openApiDb } from '../candidate/api-db.js';
import { readJson } from '../tests/http.js';
import { pgTimeInRange } from '../tests/pg-time.js';
import { allowedTopics, createSnsVerifier, SnsEnvelope, type SnsVerifierDeps } from './sns.js';

export const SES_WEBHOOK_PATH = '/webhooks/ses';
/** SNS messages are at most 256 KB, plus the envelope. */
export const SES_WEBHOOK_BYTES = 300 * 1024;

export type SesEventName =
  'send' | 'delivery' | 'bounce' | 'complaint' | 'reject' | 'delivery_delay';

/** What private.record_message_event takes (ids, an event name, a bounce kind, a time; no address). */
export interface SesEventRecord {
  providerEventId: string;
  providerMessageId: string;
  event: SesEventName;
  bounceKind: 'permanent' | 'transient' | 'undetermined' | null;
  occurredAt: string;
  /** The `org` SES message tag when it is a uuid (R4-6), else null. */
  orgTag: string | null;
}

export type RecordOutcome = 'applied' | 'duplicate' | 'unmatched' | 'dropped';

export interface SesEventSink {
  record(e: SesEventRecord): Promise<RecordOutcome>;
  close(): Promise<void>;
}

const EVENTS: Readonly<Record<string, SesEventName>> = {
  Send: 'send',
  Delivery: 'delivery',
  Bounce: 'bounce',
  Complaint: 'complaint',
  Reject: 'reject',
  DeliveryDelay: 'delivery_delay',
};
const BOUNCE: Readonly<Record<string, SesEventRecord['bounceKind']>> = {
  Permanent: 'permanent',
  Transient: 'transient',
  Undetermined: 'undetermined',
};
const UUID = z.uuid();
const ID = z.string().regex(/^[!-~]{1,255}$/);
/** An event time Postgres takes as `$5::text::timestamptz` (no year 0000, offset within ±15:59; CF-SEC-2). */
const Time = z.iso.datetime({ offset: true }).refine(pgTimeInRange);

/** The few SES event fields read; everything else (destinations, headers, diagnostics) is ignored. */
const SesEvent = z.object({
  eventType: z.string().optional(),
  notificationType: z.string().optional(),
  mail: z.object({
    messageId: ID,
    timestamp: z.string().optional(),
    tags: z.record(z.string(), z.array(z.string())).optional(),
  }),
  bounce: z.object({ bounceType: z.string(), timestamp: z.string().optional() }).optional(),
  delivery: z.object({ timestamp: z.string().optional() }).optional(),
  complaint: z.object({ timestamp: z.string().optional() }).optional(),
  deliveryDelay: z.object({ timestamp: z.string().optional() }).optional(),
});

/** The record of one SES notification, or null when it is not an event M2 stores (open, click, …) or malformed. */
export const toRecord = (
  snsMessageId: string,
  snsTimestamp: string,
  message: string,
): SesEventRecord | null => {
  let raw: unknown;
  try {
    raw = JSON.parse(message) as unknown;
  } catch {
    return null;
  }
  const parsed = SesEvent.safeParse(raw);
  if (!parsed.success) return null;
  const e = parsed.data;
  const event = EVENTS[e.eventType ?? e.notificationType ?? ''];
  if (event === undefined) return null;
  let bounceKind: SesEventRecord['bounceKind'] = null;
  if (event === 'bounce') {
    bounceKind = BOUNCE[e.bounce?.bounceType ?? ''] ?? 'undetermined';
  }
  const when =
    [
      e.delivery?.timestamp,
      e.bounce?.timestamp,
      e.complaint?.timestamp,
      e.deliveryDelay?.timestamp,
      e.mail.timestamp,
      snsTimestamp,
    ].find((t) => t !== undefined && Time.safeParse(t).success) ?? null;
  if (when === null || !ID.safeParse(snsMessageId).success) return null;
  const tag = e.mail.tags?.org?.[0];
  return {
    providerEventId: snsMessageId,
    providerMessageId: e.mail.messageId,
    event,
    bounceKind,
    occurredAt: when,
    orgTag: tag !== undefined && UUID.safeParse(tag).success ? tag.toLowerCase() : null,
  };
};

export const RECORD_SQL =
  "select private.record_message_event('ses', $1, $2, $3, $4, $5::text::timestamptz, $6::uuid) as outcome";

/** The production sink: trace_api with no org bound (record_message_event derives it, R2-18). */
export const sesSinkFromEnv = (env: Env): SesEventSink | null => {
  const handle = openApiDb(env);
  if (handle === null) return null;
  return {
    async record(e) {
      const rows = await handle.db.withOrg(null, (tx) =>
        tx.query<{ outcome: RecordOutcome }>(RECORD_SQL, [
          e.providerEventId,
          e.providerMessageId,
          e.event,
          e.bounceKind,
          e.occurredAt,
          e.orgTag,
        ]),
      );
      return rows[0]?.outcome ?? 'dropped';
    },
    close: () => handle.close(),
  };
};

export interface SesWebhookDeps {
  /** Certificate fetches and SubscribeURL confirmations (the global fetch in production). */
  sns: SnsVerifierDeps;
  sink(env: Env): SesEventSink | null;
}

const reply = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
const refuse = (status: number, code: string) => reply(status, { error: { code } });

/** The sub-router the lead mounts with `app.route('/', createSesWebhookRoutes({ sns: { fetch }, sink: sesSinkFromEnv }))`. */
export const createSesWebhookRoutes = (deps: SesWebhookDeps): Hono<{ Bindings: Env }> => {
  const app = new Hono<{ Bindings: Env }>();
  const verify = createSnsVerifier(deps.sns);

  app.post(SES_WEBHOOK_PATH, async (c) => {
    let body: unknown;
    try {
      body = await readJson(c.req.raw, SES_WEBHOOK_BYTES);
    } catch {
      return refuse(400, 'bad_request');
    }
    const parsed = SnsEnvelope.safeParse(body);
    if (!parsed.success) return refuse(400, 'bad_request');
    const m = parsed.data;
    const declared = c.req.header('x-amz-sns-message-type');
    if (declared !== undefined && declared !== m.Type) return refuse(400, 'bad_request');
    // M2-REV-13: the topic first, so a message for any other topic costs no certificate fetch; TopicArn is a signed
    // field, so the verify below still proves it.
    if (!allowedTopics(c.env.SES_SNS_TOPIC_ARN).has(m.TopicArn)) return refuse(403, 'forbidden');
    const verdict = await verify(m);
    // The certificate host could not answer: 503, so SNS retries (sec F2); a refusal is 403 and writes nothing.
    if (verdict === 'unavailable') return refuse(503, 'unavailable');
    if (verdict !== 'ok') return refuse(403, 'forbidden');

    if (m.Type === 'SubscriptionConfirmation') {
      try {
        const res = await deps.sns.fetch(m.SubscribeURL as string, { redirect: 'manual' });
        return res.ok ? reply(200, { ok: true }) : refuse(503, 'unavailable');
      } catch {
        return refuse(503, 'unavailable');
      }
    }
    if (m.Type === 'UnsubscribeConfirmation') return reply(200, { ok: true });

    const record = toRecord(m.MessageId, m.Timestamp, m.Message);
    // Not an event M2 stores (open, click, rendering failure) or not an SES event at all: acknowledged, nothing written.
    if (record === null) return reply(200, { ok: true });
    const sink = deps.sink(c.env);
    if (sink === null) return refuse(503, 'unavailable');
    try {
      await sink.record(record);
    } catch {
      // SNS retries a 5xx with backoff; a replay of an applied event is a no-op (E15).
      return refuse(503, 'unavailable');
    } finally {
      await sink.close();
    }
    return reply(200, { ok: true });
  });

  return app;
};
