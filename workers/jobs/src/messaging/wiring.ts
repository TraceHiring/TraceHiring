// The production dependencies of the messaging consumer, built per invocation from its env and ctx (specs/
// m2-scheduling-invites.md §6.3, §6.4, R5-9, R5-22, R5-27; build-notes 2026-10-31 "Wave 1 lead part" g, "B1 first
// reviews" e, g; Wave 2 lead decisions b, c, d). The lead swaps the stub at merge:
//   messages: createMessagesConsumer((env, ctx) => messagingDepsFor(env, ctx, { reporter: sentryReporter }))
// - db: the `messaging` stage (JOBS_MESSAGING_DB / _URL as trace_messaging_worker) bound to the message's org.
// - messaging: createMessagingV2 from MESSAGING_EMAIL_PROVIDER. `outbox` (the dev and staging default) has no store in
//   jobs, so it is null and the consumer fails closed (decision b); so is any configuration the factory refuses
//   (production, ses outside staging, a missing option). The load-sim's timers and delivery events run under
//   ctx.waitUntil (a Worker cancels plain timers when the handler returns), and its events go to the same ingestion
//   function as the SES webhook (record_message_event, M2-1). MESSAGING_LOADSIM_PROFILE=transient_only (dev only,
//   BUILD 4 lead decision L3) turns its permanent failures off for AT-M2-01.
// - keys: createKeyManager from KEY_MANAGER_PROVIDER (DevKeyManager in dev/staging with KEY_MANAGER_DEV_KEK, or KMS),
//   cached per isolate (CachingKeyManager, 300 s); null when refused (crypto_unavailable, retried).
// - candidateOrigin: CANDIDATE_APP_ORIGIN through a narrow accessor (decision d, amended 2026-11-28): an https origin,
//   or in TRACE_ENV dev also an http loopback origin with a port; anything else is null and invites fail closed.
// Nothing here logs a value; a refused construction is a null, never an error with its input.
import { resolveVersion } from '@trace/shared';
import { createLogger, type ErrorReporter, type Logger } from '@trace/shared/log';
import type { SqlTx } from '@trace/shared/jobs';
import {
  createKeyManager,
  createMessagingV2,
  devKekFromBase64,
  parseMessagingFlag,
  type CreateKeyManagerOptions,
  type CreateMessagingV2Options,
  type KeyManager,
  type LoadSimOptions,
  type LoadSimScheduler,
  type RoutedMessagingV2,
} from '@trace/vendors';
import { withStageConnection, type StageDbName } from '../queue/stage-db.js';
import type { MessagingDeps } from './consumer.js';
import { recordLoadSimEvent } from './events.js';
import { createSendRateLimiter, type SendRateLimiter } from './rate-limit.js';
import { sqlMessagingStore, type MessagingDb } from './store.js';

/** How a stage gets its transaction (queue/wiring.ts OpenStage). */
export type OpenStage = <T>(
  env: Env,
  stage: StageDbName,
  orgId: string | null,
  fn: (tx: SqlTx) => Promise<T>,
) => Promise<T>;

/** The candidate app origin: https, a lower-case host name, an optional port, nothing else. */
const HTTPS_ORIGIN =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::[0-9]{1,5})?$/;

/** Dev only (amended decision d): plain http on the loopback name or address, a port, nothing after it. */
const DEV_LOOPBACK_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1):[0-9]{1,5}$/;

/**
 * CANDIDATE_APP_ORIGIN (decision d as amended on 2026-11-28), read without the Env type naming it yet: an https origin
 * in every TRACE_ENV; when TRACE_ENV is exactly `dev`, also `http://localhost:<port>` or `http://127.0.0.1:<port>`
 * (dev and the local load-sim run). Anything else is null and invites fail closed: a missing, non-string or non-origin
 * value (a path, a query, credentials, upper case, a trailing slash), http on any other host, and loopback http in
 * staging, production or a missing or unknown TRACE_ENV.
 */
export const candidateOriginOf = (env: Env): string | null =>
  appOriginOf(env, (env as unknown as { CANDIDATE_APP_ORIGIN?: unknown }).CANDIDATE_APP_ORIGIN);

/** RECRUITER_APP_ORIGIN by the same rule (M3b §3.5): the extra-time reminder links to the recruiter app. */
export const recruiterOriginOf = (env: Env): string | null =>
  appOriginOf(env, (env as unknown as { RECRUITER_APP_ORIGIN?: unknown }).RECRUITER_APP_ORIGIN);

const appOriginOf = (env: Env, value: unknown): string | null => {
  if (typeof value !== 'string' || value.length > 253) return null;
  if (HTTPS_ORIGIN.test(value)) return value;
  if (env.TRACE_ENV === 'dev' && DEV_LOOPBACK_ORIGIN.test(value)) {
    const port = Number(value.slice(value.lastIndexOf(':') + 1));
    return port >= 1 && port <= 65535 ? value : null;
  }
  return null;
};

const nonEmpty = (v: string | undefined): string | undefined =>
  v === undefined || v === '' ? undefined : v;

const workerFetch = (
  url: string,
  init: { method: 'POST'; headers: Headers; body: string; signal?: AbortSignal },
): Promise<Response> => fetch(url, init);

/** The load-sim scheduler: each timer runs inside ctx.waitUntil, so the invocation outlives it; it never throws. */
export const waitUntilScheduler = (ctx: ExecutionContext): LoadSimScheduler => ({
  schedule: (delayMs, fn) => {
    ctx.waitUntil(
      new Promise<void>((resolve) => {
        setTimeout(() => {
          try {
            fn();
          } catch {
            // The load-sim's callbacks settle their own errors; a throw here never escapes the timer.
          } finally {
            resolve();
          }
        }, delayMs);
      }),
    );
  },
});

/** The load-sim's failure profile (M2 BUILD 4 lead decision L3). */
export type LoadSimProfile = 'default' | 'transient_only';

/**
 * MESSAGING_LOADSIM_PROFILE (L3): `transient_only` turns the load-sim's permanent failures off and keeps its transient
 * ones (AT-M2-01 runs with transient failures only, R2-6; permanent failures are AT-M2-24's). Honoured only when
 * TRACE_ENV is exactly `dev` (the local stack, whose harness sets it in the jobs .dev.vars); any other env, a missing
 * value or any other value is `default`, so staging cannot switch it. The repo's wrangler.jsonc never sets it.
 */
export const loadSimProfileOf = (env: Env): LoadSimProfile =>
  env.TRACE_ENV === 'dev' && env.MESSAGING_LOADSIM_PROFILE === 'transient_only'
    ? 'transient_only'
    : 'default';

/** The load-sim's options: timers and events under ctx.waitUntil, events into record_message_event, the L3 profile. */
export const loadSimOptionsFor = (
  env: Env,
  ctx: ExecutionContext,
  db: MessagingDb,
  log: Logger,
): LoadSimOptions => ({
  scheduler: waitUntilScheduler(ctx),
  sink: {
    emit: (event) => {
      const recorded = recordLoadSimEvent(db, log, event).then(() => undefined);
      ctx.waitUntil(recorded);
      return recorded;
    },
  },
  ...(loadSimProfileOf(env) === 'transient_only' ? { permanentFailureRate: 0 } : {}),
});

/** The Messaging v2 router for this env, or null when no adapter may send from jobs (decision b) or it is refused. */
export const messagingFor = (
  env: Env,
  ctx: ExecutionContext,
  db: MessagingDb,
  log: Logger,
): RoutedMessagingV2 | null => messagingWith(env, () => loadSimOptionsFor(env, ctx, db, log));

/** The same for a caller with its own load-sim options (the extra-time job has no message rows and no ctx). */
export const messagingWith = (
  env: Env,
  loadSim: () => LoadSimOptions,
): RoutedMessagingV2 | null => {
  const provider = env.MESSAGING_EMAIL_PROVIDER;
  if (provider === undefined || provider === '' || provider === 'outbox') return null;
  try {
    const options: CreateMessagingV2Options = {
      traceEnv: env.TRACE_ENV,
      emailProvider: provider,
      smsEnabled: parseMessagingFlag(env.MESSAGING_SMS_ENABLED),
      whatsappEnabled: parseMessagingFlag(env.MESSAGING_WHATSAPP_ENABLED),
    };
    if (provider === 'loadsim') options.loadSim = loadSim();
    if (provider === 'ses') {
      const configurationSetName = nonEmpty(env.SES_CONFIGURATION_SET);
      const testRecipientHmacKey = nonEmpty(env.SES_TEST_RECIPIENT_HMAC_KEY);
      const allowedTestRecipientHmac = nonEmpty(env.SES_ALLOWED_TEST_RECIPIENT_HMAC);
      options.ses = {
        accessKeyId: env.AWS_WORKERS_ACCESS_KEY_ID ?? '',
        secretAccessKey: env.AWS_WORKERS_SECRET_ACCESS_KEY ?? '',
        fromAddress: env.SES_FROM_ADDRESS ?? '',
        fetch: workerFetch,
        ...(configurationSetName === undefined ? {} : { configurationSetName }),
        ...(testRecipientHmacKey === undefined ? {} : { testRecipientHmacKey }),
        ...(allowedTestRecipientHmac === undefined ? {} : { allowedTestRecipientHmac }),
      };
    }
    return createMessagingV2(options);
  } catch {
    return null;
  }
};

let cachedKeys: { config: string; keys: KeyManager } | null = null;

/**
 * The key manager for this env, cached per isolate so CachingKeyManager's unwrap cache (≤ 300 s, §6.3) outlives one
 * invocation; null when the factory refuses (production refuses DevKeyManager, a missing KEK or KMS option). A secret
 * change redeploys the Worker (new isolates), so the cache key holds no secret.
 */
export const keyManagerFor = (env: Env): KeyManager | null => {
  const config = JSON.stringify([
    env.TRACE_ENV ?? null,
    env.KEY_MANAGER_PROVIDER ?? null,
    env.KMS_KEY_ARN ?? null,
    env.AWS_WORKERS_ACCESS_KEY_ID ?? null,
    env.KEY_MANAGER_DEV_KEK === undefined ? 0 : env.KEY_MANAGER_DEV_KEK.length,
  ]);
  if (cachedKeys?.config === config) return cachedKeys.keys;
  try {
    const options: CreateKeyManagerOptions = {
      traceEnv: env.TRACE_ENV,
      provider: env.KEY_MANAGER_PROVIDER,
      cache: { now: Date.now },
    };
    const kek = devKekFromBase64(env.KEY_MANAGER_DEV_KEK);
    if (kek !== null) options.devKek = kek;
    if (env.KEY_MANAGER_PROVIDER === 'kms') {
      options.kms = {
        accessKeyId: env.AWS_WORKERS_ACCESS_KEY_ID ?? '',
        secretAccessKey: env.AWS_WORKERS_SECRET_ACCESS_KEY ?? '',
        keyArn: env.KMS_KEY_ARN ?? '',
        fetch: workerFetch,
      };
    }
    const keys = createKeyManager(options);
    cachedKeys = { config, keys };
    return keys;
  } catch {
    return null;
  }
};

/** One send limiter and one in-flight set per isolate (shared by concurrent invocations). */
const isolateLimiter: SendRateLimiter = createSendRateLimiter();
const isolateInFlight = new Set<string>();

export const messagingDepsFor = (
  env: Env,
  ctx: ExecutionContext,
  opts: {
    open?: OpenStage;
    reporter?: ErrorReporter;
    sink?: (line: string) => void;
    limiter?: SendRateLimiter;
  } = {},
): MessagingDeps => {
  const open = opts.open ?? withStageConnection;
  const release = resolveVersion(env.VERSION);
  const log = createLogger({
    service: 'jobs',
    version: release,
    ...(opts.sink === undefined ? {} : { sink: opts.sink }),
  });
  const db: MessagingDb = {
    run: (orgId, fn) => open(env, 'messaging', orgId, (tx) => fn(sqlMessagingStore(tx, orgId))),
  };
  return {
    db,
    messaging: messagingFor(env, ctx, db, log),
    keys: keyManagerFor(env),
    candidateOrigin: candidateOriginOf(env),
    limiter: opts.limiter ?? isolateLimiter,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    inFlight: isolateInFlight,
    log,
    reporter: opts.reporter,
    release,
  };
};
