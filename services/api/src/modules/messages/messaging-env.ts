// Messaging v2 for services/api (specs/m2-scheduling-invites.md §6.3, §6.4, M2-2, R5-22; build-notes 2026-10-31
// "Wave 1 lead part" d, g, "B1 first reviews" a, b). The api sends exactly one kind of message itself: a drive row's
// lobby or manage OTP email (invites, reminders and reschedules are the jobs consumer's). The adapter comes from
// MESSAGING_EMAIL_PROVIDER under createMessagingV2's env matrix:
//   outbox   dev, staging, and only with DEMO_OUTBOX === '1' and the OUTBOX binding (§6.4); `@example.test` only
//   loadsim  dev, staging: never sends; an OTP has no outbound_messages row, so its events go nowhere
//   ses      staging only, with the F-2 credentials, SES_FROM_ADDRESS and the test-recipient HMAC guard
// Production refuses every provider before M8 (founder gate). Any construction failure is null (the caller answers
// `unavailable`); nothing here logs or returns an address, subject or body.
import {
  createMessagingV2,
  parseMessagingFlag,
  type MessagingV2,
  type OutboxStore as VendorOutboxStore,
} from '@trace/vendors';
import { outboxNamespace, outboxV2Store, type OutboxNamespace } from '../outbox/outbox-writer.js';

/** What messagingFromEnv reads (vars and secrets of services/api). */
export interface MessagingEnvVars {
  TRACE_ENV?: string | undefined;
  DEMO_OUTBOX?: string | undefined;
  MESSAGING_EMAIL_PROVIDER?: string | undefined;
  MESSAGING_SMS_ENABLED?: string | undefined;
  MESSAGING_WHATSAPP_ENABLED?: string | undefined;
  SES_FROM_ADDRESS?: string | undefined;
  SES_CONFIGURATION_SET?: string | undefined;
  SES_ALLOWED_TEST_RECIPIENT_HMAC?: string | undefined;
  SES_TEST_RECIPIENT_HMAC_KEY?: string | undefined;
  AWS_WORKERS_ACCESS_KEY_ID?: string | undefined;
  AWS_WORKERS_SECRET_ACCESS_KEY?: string | undefined;
  OUTBOX?: unknown;
}

/** One message's Messaging v2; the candidate label is what the demo outbox keeps instead of an address. */
export type MessagingFor = (orgId: string, candidateLabel: string) => MessagingV2 | null;

const set = (v: string | undefined): v is string => typeof v === 'string' && v !== '';

/** A scheduler that never runs anything: the api's load-sim sends emit no delivery events (no outbound row). */
const NO_EVENTS = { sink: { emit: () => {} }, scheduler: { schedule: () => {} } };

export const messagingFromEnv = (
  env: MessagingEnvVars,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
  namespace: OutboxNamespace | undefined = outboxNamespace(env),
): MessagingFor => {
  return (orgId, candidateLabel) => {
    try {
      const provider = env.MESSAGING_EMAIL_PROVIDER;
      let outbox: { store: VendorOutboxStore } | undefined;
      if (provider === 'outbox') {
        const store = outboxV2Store(env, namespace, orgId, candidateLabel);
        if (store === null) return null;
        outbox = { store };
      }
      const ses =
        provider === 'ses' &&
        set(env.SES_FROM_ADDRESS) &&
        set(env.AWS_WORKERS_ACCESS_KEY_ID) &&
        set(env.AWS_WORKERS_SECRET_ACCESS_KEY)
          ? {
              accessKeyId: env.AWS_WORKERS_ACCESS_KEY_ID,
              secretAccessKey: env.AWS_WORKERS_SECRET_ACCESS_KEY,
              fromAddress: env.SES_FROM_ADDRESS,
              fetch: fetcher,
              ...(set(env.SES_CONFIGURATION_SET)
                ? { configurationSetName: env.SES_CONFIGURATION_SET }
                : {}),
              ...(set(env.SES_TEST_RECIPIENT_HMAC_KEY) && set(env.SES_ALLOWED_TEST_RECIPIENT_HMAC)
                ? {
                    testRecipientHmacKey: env.SES_TEST_RECIPIENT_HMAC_KEY,
                    allowedTestRecipientHmac: env.SES_ALLOWED_TEST_RECIPIENT_HMAC,
                  }
                : {}),
            }
          : undefined;
      return createMessagingV2({
        traceEnv: env.TRACE_ENV,
        emailProvider: provider,
        smsEnabled: parseMessagingFlag(env.MESSAGING_SMS_ENABLED),
        whatsappEnabled: parseMessagingFlag(env.MESSAGING_WHATSAPP_ENABLED),
        ...(outbox === undefined ? {} : { outbox }),
        ...(provider === 'loadsim' ? { loadSim: NO_EVENTS } : {}),
        ...(ses === undefined ? {} : { ses }),
      });
    } catch {
      return null;
    }
  };
};
