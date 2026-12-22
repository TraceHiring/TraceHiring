// Error reporting for the jobs Worker (spec m0-foundations §9.2 "Before D1: the Sentry adapter";
// d1 AT-D22). Errors reach Sentry only through the shared adapter (@trace/shared/sentry): already
// serialised and redacted by reportError, then scrubbed again by beforeSend. The SDK
// (@sentry/cloudflare) is initialised only when the var SENTRY_DSN_WORKERS holds a DSN; without one,
// requests are served by the plain handler and reports go nowhere.
import * as Sentry from '@sentry/cloudflare';
import {
  createSentryReporter,
  sentryDsn,
  sentryOptions,
  type SentryOptions,
} from '@trace/shared/sentry';

/** The reporter createApp gets: Sentry's captureEvent in the request's scope, a no-op without a client. */
export const sentryReporter = createSentryReporter((event, hint) => {
  Sentry.captureEvent(event as Sentry.Event, hint as Sentry.EventHint);
});

/** Worker options: the shared ones, plus SDK metadata telling Sentry never to infer an IP or user agent. */
type WorkerSentryOptions = SentryOptions & {
  cacheClient: false;
  _metadata: { sdk: { settings: { infer_ip: 'never'; infer_user_agent: 'never' } } };
};

/**
 * The SDK options for this env, or undefined when SENTRY_DSN_WORKERS holds no DSN. The DSN is read
 * first, so without one nothing else of env is read here; an env that throws when read gives
 * undefined, and the app's own error path then answers the request. Never throws.
 *
 * Fails closed when the env holds any other SENTRY_* name: @sentry/cloudflare reads
 * SENTRY_TRACES_SAMPLE_RATE, SENTRY_TUNNEL, SENTRY_DSN, SENTRY_DEBUG and others from env, which could
 * turn tracing back on or send envelopes elsewhere (AT-D22 re-review Mi-1).
 */
export const workerSentryOptions = (env: Env): WorkerSentryOptions | undefined => {
  try {
    const dsn = sentryDsn(env.SENTRY_DSN_WORKERS);
    if (dsn === undefined) return undefined;
    if (Object.keys(env).some((k) => k.startsWith('SENTRY_') && k !== 'SENTRY_DSN_WORKERS')) {
      return undefined;
    }
    const options = sentryOptions({ dsn, release: env.VERSION });
    return (
      options && {
        ...options,
        // A client per invocation (M3a W1-19). The SDK drops an event equal to the last one its client sent, and a client
        // kept for the isolate's life would report one stranded session and then none of the next. The jobs Worker
        // runs once a minute and per queue batch, so the cost is small and so is the most it can send.
        cacheClient: false,
        // The Cloudflare client sets no sdk.settings itself (AT-D22 re-review N-1).
        _metadata: { sdk: { settings: { infer_ip: 'never', infer_user_agent: 'never' } } },
      }
    );
  } catch {
    return undefined;
  }
};

interface FetchHandler {
  fetch: (request: Request, env: Env, ctx: ExecutionContext) => Response | Promise<Response>;
}

/**
 * The handlers this Worker exports: `fetch` always, `queue` (the session-mirror consumer) and
 * `scheduled` (the sweep cron) when the Worker has them (spec d1 §5.1, §7.1).
 */
export interface Handlers extends FetchHandler {
  queue?: ExportedHandlerQueueHandler<Env, unknown>;
  scheduled?: ExportedHandlerScheduledHandler<Env>;
}

/** The part of @sentry/cloudflare used here; tests pass their own. */
interface Sdk {
  withSentry: (
    options: (env: Env) => Sentry.CloudflareOptions | undefined,
    handler: Handlers,
  ) => Handlers;
}

/**
 * Wraps `handler` with the SDK when the env has a DSN, and serves it unwrapped when it has none.
 * The SDK instruments `fetch`, `queue` and `scheduled`, so a request, a queue batch or a cron run
 * that throws sends one scrubbed event. The choice is made per call, from that call's env.
 * `overrides` is for tests only (a capturing transport); production passes nothing.
 */
export const withErrorReporting = <H extends Handlers>(
  handler: H,
  overrides: Pick<Sentry.CloudflareOptions, 'transport'> = {},
  sdk: Sdk = { withSentry: Sentry.withSentry },
): H => {
  const { queue, scheduled } = handler;
  // withSentry instruments the object it is given in place, so it gets its own.
  const instrumented = sdk.withSentry(
    (env) => {
      const options = workerSentryOptions(env);
      return options && { ...options, ...overrides };
    },
    {
      fetch: handler.fetch,
      ...(queue === undefined ? {} : { queue }),
      ...(scheduled === undefined ? {} : { scheduled }),
    },
  );
  const wrapped: Handlers = {
    fetch(request, env, ctx) {
      return workerSentryOptions(env) === undefined
        ? handler.fetch(request, env, ctx)
        : instrumented.fetch(request, env, ctx);
    },
  };
  if (queue !== undefined) {
    wrapped.queue = (batch, env, ctx) =>
      workerSentryOptions(env) === undefined
        ? queue(batch, env, ctx)
        : (instrumented.queue ?? queue)(batch, env, ctx);
  }
  if (scheduled !== undefined) {
    wrapped.scheduled = (controller, env, ctx) =>
      workerSentryOptions(env) === undefined
        ? scheduled(controller, env, ctx)
        : (instrumented.scheduled ?? scheduled)(controller, env, ctx);
  }
  return wrapped as H;
};
