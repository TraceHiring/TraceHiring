// AT-9 wiring (spec §9.2, §13) and AT-B14 wiring (specs/m0b-tenancy.md §1.1 item 9b): the error and
// 404 handling itself lives in @trace/workers-http and is tested there (redaction, the release
// label, a failing reporter or sink, non-Error throws, HTTPException, no request data anywhere).
// This pins only that the jobs app uses it with the injected ErrorReporter: /health answers, an
// unknown path answers the JSON 404, and a thrown Error or non-Error answers the JSON 500, reaches
// the reporter once with the release and is logged once under the jobs service. M0a injects
// noopErrorReporter in src/index.ts; the Sentry adapter (before D1) implements the same interface,
// so nothing here changes when it is swapped in.
import { HealthResponse, LogLine } from '@trace/shared/contracts';
import { reportError, type ErrorReporter, type SerializedError } from '@trace/shared/log';
import { beforeEach, describe, expect, it } from 'vitest';
import { SENTRY_DATA_COLLECTION } from '@trace/shared/sentry';
import { createApp } from './app.js';
import {
  sentryReporter,
  withErrorReporting,
  workerSentryOptions,
  type Handlers,
} from './error-reporting.js';
import { fakeBatch, fakeMessage, validMessage } from './queue/test-fixtures.js';

interface Captured {
  err: SerializedError;
  ctx: { release: string } | undefined;
}

const spyReporter = () => {
  const captured: Captured[] = [];
  const reporter: ErrorReporter = {
    capture(err, ctx) {
      captured.push({ err, ctx });
    },
  };
  return { reporter, captured };
};

// Synthesised at run time, so no PII-shaped literal sits in the repo.
const email = (): string => ['pat', 'example.test'].join('@');
const mobile = (): string => ['98765', '43210'].join('');
const piiMessage = (): string => `failed for ${email()} and ${mobile()}`;

const throwValue = (value: unknown): never => {
  throw value;
};

const request = (app: ReturnType<typeof createApp>, path = '/health') =>
  app.request(`https://jobs.test${path}`, undefined, { VERSION: 'abcdef1' } as Env);

describe('jobs app wiring (AT-9, AT-B14)', () => {
  it('answers /health 200 as the jobs service, never cached, and reports nothing', async () => {
    const { reporter, captured } = spyReporter();
    const app = createApp({ reporter, now: () => new Date('2026-10-12T00:00:00.000Z') });

    const response = await request(app);

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(HealthResponse.parse(await response.json())).toMatchObject({
      status: 'ok',
      service: 'jobs',
      version: 'abcdef1',
    });
    expect(captured).toHaveLength(0);
  });

  it('answers an unknown path with the JSON 404, and reports and logs nothing', async () => {
    const lines: string[] = [];
    const { reporter, captured } = spyReporter();
    const app = createApp({ reporter, sink: (line) => lines.push(line) });

    const response = await request(app, '/nope');

    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('{"error":"not_found"}');
    expect(captured).toHaveLength(0);
    expect(lines).toHaveLength(0);
  });

  it.each([
    ['an Error', () => new Error(piiMessage())],
    ['a string', () => piiMessage()],
    ['null', () => null],
    ['an object with an email field', () => ({ contact: email(), phone: mobile() })],
  ])(
    'answers the JSON 500, reports once and logs once under jobs when a handler throws %s',
    async (_label, make) => {
      const lines: string[] = [];
      const { reporter, captured } = spyReporter();
      const app = createApp({
        reporter,
        now: () => throwValue(make()),
        sink: (line) => lines.push(line),
      });

      const response = await request(app);

      expect(response.status).toBe(500);
      expect(response.headers.get('content-type')).toContain('application/json');
      expect(response.headers.get('cache-control')).toBe('no-store');
      const text = await response.text();
      expect(text).toBe('{"error":"internal"}');
      expect(captured).toHaveLength(1);
      expect(captured[0]?.ctx).toEqual({ release: 'abcdef1' });
      expect(captured[0]?.err.name).toBe('Error');
      expect(lines).toHaveLength(1);
      expect(LogLine.parse(JSON.parse(lines[0] ?? ''))).toMatchObject({
        level: 'error',
        service: 'jobs',
        version: 'abcdef1',
        event: 'request.failed',
      });
      const everything = [text, ...lines, JSON.stringify(captured)].join(' | ');
      for (const sensitive of [email(), mobile(), 'failed for']) {
        expect(everything).not.toContain(sensitive);
      }
    },
  );
});

// AT-D22 / AT-9-sentry wiring (specs/d1-demo-slice.md AT-D22, m0-foundations §9.2): src/index.ts
// reports through the shared Sentry adapter, and the SDK (@sentry/cloudflare) runs only when the
// var SENTRY_DSN_WORKERS holds a DSN. With one, a failing request sends one scrubbed event: no
// message text, query string, header, IP or user, the exception value [REDACTED], the release the
// VERSION. The DSN is built at run time, so no DSN-shaped literal sits in the repo.
describe('jobs Sentry wiring (AT-D22)', () => {
  const dsn = (): string => `https://${'ab12'.repeat(8)}@o1.ingest.de.sentry.io/42`;
  const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
  const ip = (): string => ['10', '1', '2', '3'].join('.');

  /** A Worker ctx whose waitUntil promises the test can await (the SDK flushes through it). */
  const execution = () => {
    const pending: Promise<unknown>[] = [];
    const ctx = {
      waitUntil(p: Promise<unknown>) {
        pending.push(p);
      },
      passThroughOnException() {},
      props: {},
    } as unknown as ExecutionContext;
    return { ctx, settle: () => Promise.all(pending) };
  };

  /** A Sentry transport that keeps every envelope instead of sending it. */
  const capturing = () => {
    const envelopes: unknown[] = [];
    const transport = () => ({
      send(envelope: unknown) {
        envelopes.push(envelope);
        return Promise.resolve({});
      },
      flush() {
        return Promise.resolve(true);
      },
    });
    /** The event payloads of all envelopes. */
    const events = (): Record<string, unknown>[] =>
      envelopes.flatMap((envelope) =>
        ((envelope as [unknown, [{ type?: string }, unknown][]])[1] ?? [])
          .filter(([header]) => header.type === 'event')
          .map(([, payload]) => payload as Record<string, unknown>),
      );
    return { transport, envelopes, events };
  };

  // @sentry/cloudflare caches one client per isolate (its options and transport are read once), so every
  // test shares this transport, emptied before each test.
  const sentry = capturing();
  beforeEach(() => {
    sentry.envelopes.length = 0;
  });

  const failingHandler = (lines: string[]) => {
    const app = createApp({
      reporter: sentryReporter,
      now: () => throwValue(new Error(piiMessage())),
      sink: (line) => lines.push(line),
    });
    return { fetch: app.fetch };
  };

  it('takes the DSN from SENTRY_DSN_WORKERS and the release from VERSION', () => {
    expect(workerSentryOptions({ SENTRY_DSN_WORKERS: dsn(), VERSION: SHA } as Env)).toMatchObject({
      dsn: dsn(),
      release: SHA,
      dataCollection: SENTRY_DATA_COLLECTION,
    });
    expect(
      workerSentryOptions({ SENTRY_DSN_WORKERS: dsn(), VERSION: SHA } as Env),
    ).not.toHaveProperty('tracesSampleRate');
    expect(workerSentryOptions({ SENTRY_DSN_WORKERS: '', VERSION: SHA } as Env)).toBeUndefined();
  });

  it.each([
    'SENTRY_TRACES_SAMPLE_RATE',
    'SENTRY_TUNNEL',
    'SENTRY_DSN',
    'SENTRY_DEBUG',
    'SENTRY_RELEASE',
  ])(
    'fails closed (no SDK) when the env also holds %s, which the SDK would read (AT-D22 re-review Mi-1)',
    (name) => {
      const env = { SENTRY_DSN_WORKERS: dsn(), VERSION: SHA, [name]: '1' } as unknown as Env;
      expect(workerSentryOptions(env)).toBeUndefined();
    },
  );

  it('tells Sentry never to infer an IP from the Worker (AT-D22 re-review N-1)', () => {
    expect(workerSentryOptions({ SENTRY_DSN_WORKERS: dsn(), VERSION: SHA } as Env)).toMatchObject({
      _metadata: { sdk: { settings: { infer_ip: 'never' } } },
    });
  });

  it('serves requests without initialising the SDK when there is no DSN', async () => {
    const lines: string[] = [];
    let wrapped = 0;
    const handler = withErrorReporting(
      failingHandler(lines),
      {},
      {
        withSentry: (_options, inner) => ({
          fetch: (...args: Parameters<typeof inner.fetch>) => {
            wrapped++;
            return inner.fetch(...args);
          },
        }),
      },
    );
    const { ctx } = execution();

    const response = await handler.fetch(
      new Request('https://jobs.test/health'),
      { SENTRY_DSN_WORKERS: '', VERSION: SHA } as Env,
      ctx,
    );

    expect(response.status).toBe(500);
    expect(wrapped).toBe(0);
    expect(lines).toHaveLength(1);
  });

  it('sends one scrubbed event for a failing request, and the DSN reaches no log line', async () => {
    const lines: string[] = [];
    const handler = withErrorReporting(failingHandler(lines), { transport: sentry.transport });
    const { ctx, settle } = execution();

    const response = await handler.fetch(
      new Request(`https://jobs.test/health?email=${email()}&m=${mobile()}`, {
        headers: { authorization: `Bearer ${mobile()}`, 'cf-connecting-ip': ip() },
      }),
      { SENTRY_DSN_WORKERS: dsn(), VERSION: SHA } as Env,
      ctx,
    );
    await settle();

    expect(response.status).toBe(500);
    expect(await response.text()).toBe('{"error":"internal"}');
    const events = sentry.events();
    expect(events).toHaveLength(1);
    const event = events[0] as {
      release?: string;
      user?: unknown;
      request?: { url?: string; headers?: unknown };
      exception?: { values?: { type?: string; value?: string }[] };
    };
    expect(event.release).toBe(SHA);
    expect((event as { sdk?: { settings?: { infer_ip?: string } } }).sdk?.settings?.infer_ip).toBe(
      'never',
    );
    expect(event.user).toBeUndefined();
    expect(event.request?.headers).toBeUndefined();
    if (event.request?.url !== undefined) expect(event.request.url).not.toContain('?');
    expect(event.exception?.values?.[0]).toMatchObject({ type: 'Error', value: '[REDACTED]' });
    const everything = JSON.stringify(sentry.envelopes);
    for (const sensitive of [email(), mobile(), ip(), 'failed for']) {
      expect(everything).not.toContain(sensitive);
    }
    expect(lines.join('\n')).not.toContain(dsn());
  });

  it('sends no transaction or span when a request asks for a sampled trace (tracing stays off)', async () => {
    // Any tracesSampleRate (0 included) would let this header force a sampled transaction, which never
    // passes beforeSend and carries headers, the query and the body (AT-D22 security review, blocker 2).
    const healthy = createApp({ reporter: sentryReporter, sink: () => {} });
    // A different error type from the test above: the SDK caches its client, and Dedupe would drop a repeat.
    const failingApp = createApp({
      reporter: sentryReporter,
      now: () => throwValue(new RangeError(piiMessage())),
      sink: () => {},
    });
    const failing = { fetch: failingApp.fetch };
    const trace = {
      'sentry-trace': `${'ab'.repeat(16)}-${'cd'.repeat(8)}-1`,
      baggage: 'sentry-sampled=true',
    };

    for (const handler of [{ fetch: healthy.fetch }, failing]) {
      const { ctx, settle } = execution();
      await withErrorReporting(handler, { transport: sentry.transport }).fetch(
        new Request(`https://jobs.test/health?m=${mobile()}`, { headers: trace }),
        { SENTRY_DSN_WORKERS: dsn(), VERSION: SHA } as Env,
        ctx,
      );
      await settle();
    }

    const types = sentry.envelopes.flatMap((envelope) =>
      ((envelope as [unknown, [{ type?: string }, unknown][]])[1] ?? []).map(
        ([header]) => header.type,
      ),
    );
    expect(types).toEqual(['event']);
    expect(JSON.stringify(sentry.envelopes)).not.toContain(mobile());
  });

  // M3a W1-19: the SDK drops an event equal to the one before it, for as long as its client lives. One client per isolate
  // would therefore report the first stranded session and stay silent about the next one.
  it('reports the same error again on a later cron run and a later queue batch', async () => {
    const same = new TypeError('the same error, with the same frames, every time');
    const report = () => reportError(sentryReporter, same, { release: SHA });
    const handlers: Required<Handlers> = {
      fetch: () => new Response(null, { status: 204 }),
      // Two functions: the SDK keeps its wrapper per function.
      scheduled: () => report(),
      queue: () => report(),
    };
    const handler = withErrorReporting(handlers, { transport: sentry.transport });
    const env = { SENTRY_DSN_WORKERS: dsn(), VERSION: SHA } as Env;
    const controller = { cron: '* * * * *', scheduledTime: 0, noRetry() {} } as ScheduledController;
    for (const expected of [1, 2]) {
      const { ctx, settle } = execution();
      await handler.scheduled(controller, env, ctx);
      await settle();
      expect(sentry.events()).toHaveLength(expected);
    }
    const { ctx, settle } = execution();
    await handler.queue(fakeBatch([fakeMessage(validMessage())]), env, ctx);
    await settle();
    expect(sentry.events()).toHaveLength(3);
  });

  // The queue consumer and the sweep cron are wrapped the same way as fetch (spec d1 §5.1, §7.1).
  describe('queue and scheduled handlers', () => {
    const controller = { cron: '* * * * *', scheduledTime: 0, noRetry() {} } as ScheduledController;
    const batch = () => fakeBatch([fakeMessage(validMessage())]);
    const noFetch = () => new Response(null, { status: 204 });
    const dsnEnv = () => ({ SENTRY_DSN_WORKERS: dsn(), VERSION: SHA }) as Env;
    const noDsnEnv = () => ({ SENTRY_DSN_WORKERS: '', VERSION: SHA }) as Env;

    /** A fake SDK that records which handlers it was asked to instrument. */
    const recordingSdk = () => {
      const seen: string[] = [];
      return {
        seen,
        sdk: {
          withSentry: (_options: unknown, inner: Handlers): Handlers => {
            seen.push(...Object.keys(inner));
            return {
              fetch: inner.fetch,
              ...(inner.queue === undefined
                ? {}
                : {
                    queue: (...args: Parameters<NonNullable<Handlers['queue']>>) => {
                      seen.push('queue:instrumented');
                      return inner.queue?.(...args);
                    },
                  }),
              ...(inner.scheduled === undefined
                ? {}
                : {
                    scheduled: (...args: Parameters<NonNullable<Handlers['scheduled']>>) => {
                      seen.push('scheduled:instrumented');
                      return inner.scheduled?.(...args);
                    },
                  }),
            };
          },
        },
      };
    };

    it('hands the SDK queue and scheduled only when the Worker has them', () => {
      const withBoth = recordingSdk();
      withErrorReporting(
        { fetch: noFetch, queue: () => {}, scheduled: () => {} },
        {},
        withBoth.sdk,
      );
      expect(withBoth.seen).toEqual(['fetch', 'queue', 'scheduled']);

      const fetchOnly = recordingSdk();
      const handler = withErrorReporting({ fetch: noFetch }, {}, fetchOnly.sdk);
      expect(fetchOnly.seen).toEqual(['fetch']);
      expect(handler).not.toHaveProperty('queue');
      expect(handler).not.toHaveProperty('scheduled');
    });

    it('runs queue and scheduled through the SDK with a DSN, and directly without one', async () => {
      const calls: string[] = [];
      const { seen, sdk } = recordingSdk();
      const handler: Handlers = withErrorReporting(
        {
          fetch: noFetch,
          queue: () => void calls.push('queue'),
          scheduled: () => void calls.push('scheduled'),
        },
        {},
        sdk,
      );
      const { ctx } = execution();

      await handler.queue?.(batch(), noDsnEnv(), ctx);
      await handler.scheduled?.(controller, noDsnEnv(), ctx);
      expect(seen.filter((s) => s.endsWith(':instrumented'))).toEqual([]);

      await handler.queue?.(batch(), dsnEnv(), ctx);
      await handler.scheduled?.(controller, dsnEnv(), ctx);
      expect(seen.filter((s) => s.endsWith(':instrumented'))).toEqual([
        'queue:instrumented',
        'scheduled:instrumented',
      ]);
      expect(calls).toEqual(['queue', 'scheduled', 'queue', 'scheduled']);
    });

    it('sends one scrubbed event when a queue batch throws', async () => {
      const handler: Handlers = withErrorReporting(
        {
          fetch: noFetch,
          queue: () => throwValue(new TypeError(piiMessage())),
        },
        { transport: sentry.transport },
      );
      const { ctx, settle } = execution();

      await expect(handler.queue?.(batch(), dsnEnv(), ctx)).rejects.toThrow(TypeError);
      await settle();

      const events = sentry.events();
      expect(events).toHaveLength(1);
      expect(
        (events[0] as { exception?: { values?: { value?: string }[] } }).exception?.values?.[0],
      ).toMatchObject({ value: '[REDACTED]' });
      const everything = JSON.stringify(sentry.envelopes);
      for (const sensitive of [email(), mobile(), 'failed for', validMessage().receiptRef]) {
        expect(everything).not.toContain(sensitive);
      }
    });

    it('sends one scrubbed event when the cron handler throws', async () => {
      const handler: Handlers = withErrorReporting(
        {
          fetch: noFetch,
          scheduled: () => throwValue(new EvalError(piiMessage())),
        },
        { transport: sentry.transport },
      );
      const { ctx, settle } = execution();

      await expect(handler.scheduled?.(controller, dsnEnv(), ctx)).rejects.toThrow(EvalError);
      await settle();

      expect(sentry.events()).toHaveLength(1);
      const everything = JSON.stringify(sentry.envelopes);
      for (const sensitive of [email(), mobile(), 'failed for']) {
        expect(everything).not.toContain(sensitive);
      }
    });
  });
});
