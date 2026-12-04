// Load-sim delivery events into the same ingestion function the SES webhook uses (specs/m2-scheduling-invites.md M2-1,
// R2-18, R3-5, R4-6): private.record_message_event, called as trace_messaging_worker bound to the event's org (the org
// tag). `delivered` maps to `delivery`; `bounced` to a permanent `bounce` (the load-sim's permanent failure, the way SES
// reports a hard bounce). An event that arrives before record_send is kept unmatched and reconciled by record_send.
// Logs carry ids and the outcome only.
import type { LoadSimDeliveryEvent } from '@trace/vendors';
import type { Logger } from '@trace/shared/log';
import { sqlStateOf, type MessageEventInput, type MessagingDb } from './store.js';

/** The record_message_event arguments of one load-sim event. */
export const loadSimEventInput = (e: LoadSimDeliveryEvent): MessageEventInput => ({
  provider: e.provider,
  providerEventId: e.providerEventId,
  providerMessageId: e.providerMessageId,
  event: e.event === 'delivered' ? 'delivery' : 'bounce',
  bounceKind: e.event === 'delivered' ? null : 'permanent',
  occurredAt: e.occurredAt,
  orgId: e.orgId,
});

/** Records one load-sim event; returns the function's outcome, or 'error' (logged with the SQLSTATE only). */
export const recordLoadSimEvent = async (
  db: MessagingDb,
  log: Logger,
  e: LoadSimDeliveryEvent,
): Promise<string> => {
  try {
    const outcome = await db.run(e.orgId, (s) => s.recordEvent(loadSimEventInput(e)));
    log.info('messaging.event_recorded', { outboundId: e.outboundMessageId, outcome });
    return outcome;
  } catch (err) {
    log.error('messaging.event_failed', {
      outboundId: e.outboundMessageId,
      sqlstate: sqlStateOf(err) ?? 'none',
    });
    return 'error';
  }
};
