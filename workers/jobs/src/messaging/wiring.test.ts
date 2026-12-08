// The messaging consumer's production dependencies (spec m2 §6.3, §6.4, R5-9; Wave 2 lead decisions b, c, d): the
// messaging stage bound to the message's org; `outbox` (and any refused configuration) gives no adapter, so nothing is
// sent; the load-sim runs its timers and events under ctx.waitUntil and records events as the worker of their org;
// DevKeyManager only in dev and staging; the candidate app origin as an https origin (and http loopback in dev only).
import type { SqlTx } from '@trace/shared/jobs';
import { describe, expect, it } from 'vitest';
import {
  candidateOriginOf,
  keyManagerFor,
  loadSimOptionsFor,
  loadSimProfileOf,
  messagingDepsFor,
  messagingFor,
  waitUntilScheduler,
} from './wiring.js';
import type { MessagingDb } from './store.js';
import { ORG, capturedLog } from './fakes.test-helpers.js';

const kek = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};

const envOf = (patch: Record<string, unknown> = {}): Env =>
  ({ VERSION: 'dev', TRACE_ENV: 'dev', ...patch }) as unknown as Env;

const ctxOf = () => {
  const waits: Promise<unknown>[] = [];
  return {
    waits,
    ctx: {
      waitUntil: (p: Promise<unknown>) => void waits.push(p),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext,
  };
};

const noDb: MessagingDb = { run: () => Promise.reject(new Error('no db in this test')) };

describe('candidateOriginOf (decision d, amended 2026-11-28; B3-SR-1, SEC-B3-1, DB-B3-1)', () => {
  it.each([
    'https://candidate.example.test',
    'https://app.tracehiring.tech',
    'https://a-b.example.test:8443',
  ])('accepts %s', (origin) => {
    expect(candidateOriginOf(envOf({ CANDIDATE_APP_ORIGIN: origin }))).toBe(origin);
  });

  it.each([
    ['dev', 'https://candidate.example.test'],
    ['staging', 'https://candidate.example.test'],
    ['production', 'https://candidate.example.test'],
    [undefined, 'https://candidate.example.test'],
    ['dev', 'http://localhost:5173'],
    ['dev', 'http://127.0.0.1:8787'],
    ['dev', 'http://localhost:1'],
    ['dev', 'http://127.0.0.1:65535'],
  ])('TRACE_ENV %s accepts %s', (traceEnv, origin) => {
    const env = envOf({ TRACE_ENV: traceEnv, CANDIDATE_APP_ORIGIN: origin });
    expect(candidateOriginOf(env)).toBe(origin);
  });

  it.each([
    ['dev', 'http://example.test'],
    ['dev', 'http://candidate.example.test:5173'],
    ['dev', 'http://localhost'],
    ['dev', 'http://127.0.0.1'],
    ['dev', 'http://localhost:5173/'],
    ['dev', 'http://localhost:5173/path'],
    ['dev', 'http://localhost:123456'],
    ['dev', 'http://localhost:0'],
    ['dev', 'http://localhost:99999'],
    ['dev', 'http://[::1]:5173'],
    ['dev', 'http://0.0.0.0:5173'],
    ['dev', 'http://LOCALHOST:5173'],
    ['dev', 'http://user@localhost:5173'],
    ['dev', 'http://localhost.example.test:5173'],
    ['dev', 'http://127.0.0.2:5173'],
    ['staging', 'http://localhost:5173'],
    ['staging', 'http://127.0.0.1:5173'],
    ['production', 'http://localhost:5173'],
    ['production', 'http://127.0.0.1:5173'],
    [undefined, 'http://localhost:5173'],
    [undefined, 'http://127.0.0.1:5173'],
    ['', 'http://localhost:5173'],
    ['Dev', 'http://localhost:5173'],
    ['local', 'http://localhost:5173'],
  ])('TRACE_ENV %s refuses %s (fails closed)', (traceEnv, origin) => {
    const env = envOf({ TRACE_ENV: traceEnv, CANDIDATE_APP_ORIGIN: origin });
    expect(candidateOriginOf(env)).toBeNull();
  });

  it.each([
    undefined,
    '',
    42,
    'http://candidate.example.test',
    'https://candidate.example.test/',
    'https://candidate.example.test/path',
    'https://candidate.example.test?x=1',
    'https://user@candidate.example.test',
    'https://Candidate.example.test',
    'javascript:alert(1)',
    ' https://candidate.example.test',
  ])('refuses %s (fails closed)', (origin) => {
    expect(candidateOriginOf(envOf({ CANDIDATE_APP_ORIGIN: origin }))).toBeNull();
  });
});

describe('messagingFor (decision b)', () => {
  const { log } = capturedLog();

  it.each([undefined, '', 'outbox'])('gives no adapter for provider %s', (provider) => {
    expect(
      messagingFor(envOf({ MESSAGING_EMAIL_PROVIDER: provider }), ctxOf().ctx, noDb, log),
    ).toBeNull();
  });

  it.each([
    ['production', 'loadsim'],
    [undefined, 'loadsim'],
    ['dev', 'ses'],
    ['staging', 'ses'],
    ['dev', 'mailgun'],
  ])('refuses TRACE_ENV %s with provider %s', (traceEnv, provider) => {
    expect(
      messagingFor(
        envOf({ TRACE_ENV: traceEnv, MESSAGING_EMAIL_PROVIDER: provider }),
        ctxOf().ctx,
        noDb,
        log,
      ),
    ).toBeNull();
  });

  it('refuses a malformed SMS flag', () => {
    expect(
      messagingFor(
        envOf({ MESSAGING_EMAIL_PROVIDER: 'loadsim', MESSAGING_SMS_ENABLED: 'yes' }),
        ctxOf().ctx,
        noDb,
        log,
      ),
    ).toBeNull();
  });

  it('builds the load-sim in dev and staging (50 per second on email, other channels off)', () => {
    for (const traceEnv of ['dev', 'staging']) {
      const m = messagingFor(
        envOf({ TRACE_ENV: traceEnv, MESSAGING_EMAIL_PROVIDER: 'loadsim' }),
        ctxOf().ctx,
        noDb,
        log,
      );
      expect(m?.emailProvider).toBe('loadsim');
      expect(m?.sendRatePerSecond('email')).toBe(50);
      expect(m?.sendRatePerSecond('sms')).toBe(0);
    }
  });

  it('runs the load-sim send and its delivery event under ctx.waitUntil, recorded as the event org’s worker', async () => {
    const { ctx, waits } = ctxOf();
    const opened: string[] = [];
    const events: unknown[] = [];
    const db: MessagingDb = {
      run: async (orgId, fn) => {
        opened.push(orgId);
        return fn({
          recordEvent: async (e: unknown) => {
            events.push(e);
            return 'unmatched';
          },
        } as never);
      },
    };
    const m = messagingFor(envOf({ MESSAGING_EMAIL_PROVIDER: 'loadsim' }), ctx, db, log)!;
    let result: Awaited<ReturnType<typeof m.send>> | null = null;
    for (let i = 0; i < 20 && result === null; i += 1) {
      try {
        result = await m.send({
          orgId: ORG,
          channel: 'email',
          purpose: 'reminder',
          to: `w${i}@loadsim.test`,
          subject: 'S',
          bodyText: 'B',
          idempotencyKey: `k-${i}`,
          outboundMessageId: '5d0c6a52-41f3-4b8e-9c27-1e6f0a3b7d31',
        });
      } catch {
        // The load-sim's injected transient failure (2 %): try another key.
      }
    }
    expect(result?.provider).toBe('loadsim');
    // The latency timer and the event timer each ran inside waitUntil; then the event was recorded.
    while (waits.length > 0) await waits.shift();
    expect(opened.length).toBeGreaterThanOrEqual(1);
    expect(new Set(opened)).toEqual(new Set([ORG]));
    expect(events.length).toBeGreaterThanOrEqual(1);
  }, 40_000);
});

// M2 BUILD 4 lead decision L3: MESSAGING_LOADSIM_PROFILE=transient_only turns the load-sim's permanent failures off
// (AT-M2-01 runs with transient failures only, R2-6), honoured only when TRACE_ENV is exactly `dev`; any other env or
// value keeps the default rates, so staging cannot switch it.
describe('loadSimProfileOf and loadSimOptionsFor (L3)', () => {
  const { log } = capturedLog();

  it('is transient_only only for TRACE_ENV dev with the exact value', () => {
    expect(
      loadSimProfileOf(envOf({ TRACE_ENV: 'dev', MESSAGING_LOADSIM_PROFILE: 'transient_only' })),
    ).toBe('transient_only');
  });

  it.each([
    ['staging', 'transient_only'],
    ['production', 'transient_only'],
    [undefined, 'transient_only'],
    ['', 'transient_only'],
    ['Dev', 'transient_only'],
    ['dev', undefined],
    ['dev', ''],
    ['dev', 'default'],
    ['dev', 'TRANSIENT_ONLY'],
    ['dev', ' transient_only'],
    ['dev', 'transient-only'],
    ['dev', 42],
  ])('TRACE_ENV %s with profile %s keeps the default rates', (traceEnv, profile) => {
    const env = envOf({ TRACE_ENV: traceEnv, MESSAGING_LOADSIM_PROFILE: profile });
    expect(loadSimProfileOf(env)).toBe('default');
    expect(loadSimOptionsFor(env, ctxOf().ctx, noDb, log)).not.toHaveProperty(
      'permanentFailureRate',
    );
  });

  it('dev transient_only sets permanentFailureRate 0 and keeps the transient failures (default rate)', () => {
    const options = loadSimOptionsFor(
      envOf({ TRACE_ENV: 'dev', MESSAGING_LOADSIM_PROFILE: 'transient_only' }),
      ctxOf().ctx,
      noDb,
      log,
    );
    expect(options.permanentFailureRate).toBe(0);
    expect(options).not.toHaveProperty('transientFailureRate');
    expect(typeof options.scheduler?.schedule).toBe('function');
    expect(typeof options.sink.emit).toBe('function');
  });

  it('staging ignores transient_only: the default options, and the adapter still builds', () => {
    const env = envOf({
      TRACE_ENV: 'staging',
      MESSAGING_EMAIL_PROVIDER: 'loadsim',
      MESSAGING_LOADSIM_PROFILE: 'transient_only',
    });
    const options = loadSimOptionsFor(env, ctxOf().ctx, noDb, log);
    expect(Object.keys(options).sort()).toEqual(['scheduler', 'sink']);
    expect(messagingFor(env, ctxOf().ctx, noDb, log)?.emailProvider).toBe('loadsim');
  });

  it('builds the load-sim in dev with transient_only', () => {
    const m = messagingFor(
      envOf({
        TRACE_ENV: 'dev',
        MESSAGING_EMAIL_PROVIDER: 'loadsim',
        MESSAGING_LOADSIM_PROFILE: 'transient_only',
      }),
      ctxOf().ctx,
      noDb,
      log,
    );
    expect(m?.emailProvider).toBe('loadsim');
    expect(m?.sendRatePerSecond('email')).toBe(50);
  });

  it('the profile never makes another provider send (outbox stays null)', () => {
    expect(
      messagingFor(
        envOf({ MESSAGING_EMAIL_PROVIDER: 'outbox', MESSAGING_LOADSIM_PROFILE: 'transient_only' }),
        ctxOf().ctx,
        noDb,
        log,
      ),
    ).toBeNull();
  });
});

describe('waitUntilScheduler', () => {
  it('runs the callback after the delay inside ctx.waitUntil; a throwing callback still settles', async () => {
    const { ctx, waits } = ctxOf();
    let ran = 0;
    waitUntilScheduler(ctx).schedule(1, () => {
      ran += 1;
      throw new Error('x');
    });
    expect(waits).toHaveLength(1);
    expect(ran).toBe(0);
    await expect(waits[0]).resolves.toBeUndefined();
    expect(ran).toBe(1);
  });
});

describe('keyManagerFor', () => {
  it('builds the dev key manager in dev and staging with a KEK', () => {
    for (const traceEnv of ['dev', 'staging']) {
      expect(
        keyManagerFor(
          envOf({ TRACE_ENV: traceEnv, KEY_MANAGER_PROVIDER: 'dev', KEY_MANAGER_DEV_KEK: kek() }),
        ),
      ).not.toBeNull();
    }
  });

  it.each([
    [
      'production refuses the dev key manager',
      { TRACE_ENV: 'production', KEY_MANAGER_PROVIDER: 'dev' },
    ],
    ['no KEK', { KEY_MANAGER_PROVIDER: 'dev', KEY_MANAGER_DEV_KEK: undefined }],
    ['a short KEK', { KEY_MANAGER_PROVIDER: 'dev', KEY_MANAGER_DEV_KEK: 'c2hvcnQ=' }],
    ['an unknown provider', { KEY_MANAGER_PROVIDER: 'vault' }],
    ['kms without credentials', { KEY_MANAGER_PROVIDER: 'kms' }],
  ])('is null for %s', (_label, patch) => {
    expect(keyManagerFor(envOf({ KEY_MANAGER_DEV_KEK: kek(), ...patch }))).toBeNull();
  });

  it('keeps one manager per isolate for one configuration (the unwrap cache outlives an invocation)', () => {
    const env = envOf({ KEY_MANAGER_PROVIDER: 'dev', KEY_MANAGER_DEV_KEK: kek() });
    expect(keyManagerFor(env)).toBe(keyManagerFor(env));
  });
});

describe('messagingDepsFor', () => {
  it('opens the messaging stage bound to the message org', async () => {
    const opened: [string, string | null][] = [];
    const tx: SqlTx = { query: async () => [] };
    const deps = messagingDepsFor(envOf(), ctxOf().ctx, {
      open: async (_env, stage, orgId, fn) => {
        opened.push([stage, orgId]);
        return fn(tx);
      },
      sink: () => {},
    });
    expect(await deps.db.run(ORG, (s) => s.sendContext(ORG, ORG))).toBeNull();
    expect(opened).toEqual([['messaging', ORG]]);
  });

  it('fails closed on the defaults: outbox, no origin, no key manager', () => {
    const deps = messagingDepsFor(envOf({ MESSAGING_EMAIL_PROVIDER: 'outbox' }), ctxOf().ctx, {
      sink: () => {},
    });
    expect(deps.messaging).toBeNull();
    expect(deps.candidateOrigin).toBeNull();
    expect(deps.keys).toBeNull();
  });

  it('wires the load-sim, the key manager and the origin when configured', () => {
    const deps = messagingDepsFor(
      envOf({
        MESSAGING_EMAIL_PROVIDER: 'loadsim',
        KEY_MANAGER_PROVIDER: 'dev',
        KEY_MANAGER_DEV_KEK: kek(),
        CANDIDATE_APP_ORIGIN: 'https://candidate.example.test',
      }),
      ctxOf().ctx,
      { sink: () => {} },
    );
    expect(deps.messaging).not.toBeNull();
    expect(deps.keys).not.toBeNull();
    expect(deps.candidateOrigin).toBe('https://candidate.example.test');
  });
});
