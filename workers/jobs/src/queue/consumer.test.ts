// Queue consumer (spec d1 §5.1): per message, mirror -> quality -> integrity, each stage injected.
// The ack/retry matrix, the invalid-message path and the log hygiene are pinned here. The stages
// themselves (stream R2) are tested in their own folders.
import { LogLine } from '@trace/shared/contracts';
import { MirrorQueueMessage, type SessionMirrorMessageV2 } from '@trace/shared/contracts/candidate';
import { createLogger, type ErrorReporter, type SerializedError } from '@trace/shared/log';
import { describe, expect, it } from 'vitest';
import {
  DB_UNAVAILABLE,
  NOT_IMPLEMENTED,
  SESSION_CONCURRENCY,
  notImplementedStages,
  processBatch,
  retryDelaySeconds,
  type Stages,
  type StageName,
} from './consumer.js';
import {
  fakeBatch,
  fakeMessage,
  validMessage,
  validProgress,
  validWithdrawn,
} from './test-fixtures.js';

// A valid v2 message (spec m1 R5-19): the v1 fixture's one served item, now in a pool section that drew it.
const POOL_SECTION = '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0f0';
const OTHER_ITEM = '3f2b8c1e-9a47-4d6b-8e15-7c0a2d94b0f1';
const validMessageV2 = (): SessionMirrorMessageV2 => {
  const v1 = validMessage();
  return {
    ...v1,
    v: 2,
    served: v1.served.map((s) => ({ ...s, sectionId: POOL_SECTION })),
    poolSectionIds: [POOL_SECTION],
    draws: [
      {
        sectionId: POOL_SECTION,
        itemVersionIds: v1.served.map((s) => s.itemVersionId),
        itemVariantIds: v1.served.map(() => null),
      },
    ],
  };
};

const setup = (overrides: Partial<Record<StageName, () => Promise<void>>> = {}) => {
  const calls: string[] = [];
  const lines: string[] = [];
  const reports: SerializedError[] = [];
  const reporter: ErrorReporter = {
    capture(err) {
      reports.push(err);
    },
  };
  const stage = (name: StageName) => async (): Promise<void> => {
    calls.push(name);
    await overrides[name]?.();
  };
  const stages: Stages = {
    mirror: stage('mirror'),
    quality: stage('quality'),
    integrity: stage('integrity'),
    progress: stage('progress'),
    withdrawn: stage('withdrawn'),
  };
  const log = createLogger({ service: 'jobs', version: 'dev', sink: (line) => lines.push(line) });
  return { calls, lines, reports, deps: { stages, log, reporter, release: 'dev' } };
};

const fails = (what: string) => (): Promise<void> => Promise.reject(new Error(what));

describe('processBatch: ack and retry matrix (spec §5.1)', () => {
  it('runs mirror, quality, integrity in order and acks when all succeed', async () => {
    const { calls, deps } = setup();
    const message = fakeMessage(validMessage());

    await processBatch(fakeBatch([message]), deps);

    expect(calls).toEqual(['mirror', 'quality', 'integrity']);
    expect(message.acked()).toBe(1);
    expect(message.retried()).toBe(0);
  });

  it('M3b: one info line says how the quality stage ended, by ids and its code (D3-SPEC-5)', async () => {
    const { lines, deps } = setup();
    for (const [outcome, logged] of [
      ['quality_voice_pending', true],
      ['score 87', false],
      ['scored_87', false],
    ] as const) {
      lines.length = 0;
      const stages: Stages = { ...deps.stages, quality: () => Promise.resolve(outcome) };
      await processBatch(fakeBatch([fakeMessage(validMessage())]), { ...deps, stages });
      expect(lines).toHaveLength(logged ? 1 : 0);
      if (!logged) continue;
      expect(LogLine.parse(JSON.parse(lines[0] ?? ''))).toMatchObject({
        ...{ level: 'info', event: 'queue.quality_ended', orgId: validMessage().orgId },
        data: { sessionId: validMessage().sessionId, outcome },
      });
    }
  });

  it('M3b: a quality stage that failed has no such line', async () => {
    const { lines, deps } = setup({ quality: fails('quality_failed') });
    await processBatch(fakeBatch([fakeMessage(validMessage())]), deps);
    expect(lines.join('')).not.toContain('queue.quality_ended');
  });

  it('passes the parsed message to every stage', async () => {
    const seen: unknown[] = [];
    const { deps } = setup();
    const stages: Stages = {
      ...notImplementedStages,
      mirror: (m) => Promise.resolve(void seen.push(m)),
      quality: (m) => Promise.resolve(void seen.push(m)),
      integrity: (m) => Promise.resolve(void seen.push(m)),
    };

    await processBatch(fakeBatch([fakeMessage(validMessage())]), { ...deps, stages });

    expect(seen).toEqual([validMessage(), validMessage(), validMessage()]);
  });

  it('skips quality and integrity and retries when the mirror stage fails', async () => {
    const { calls, deps } = setup({ mirror: fails('boom') });
    const message = fakeMessage(validMessage());

    await processBatch(fakeBatch([message]), deps);

    expect(calls).toEqual(['mirror']);
    expect(message.retried()).toBe(1);
    expect(message.acked()).toBe(0);
  });

  it('still runs integrity when quality fails, then retries', async () => {
    const { calls, deps } = setup({ quality: fails('boom') });
    const message = fakeMessage(validMessage());

    await processBatch(fakeBatch([message]), deps);

    expect(calls).toEqual(['mirror', 'quality', 'integrity']);
    expect(message.retried()).toBe(1);
    expect(message.acked()).toBe(0);
  });

  it('retries when only integrity fails', async () => {
    const { calls, deps } = setup({ integrity: fails('boom') });
    const message = fakeMessage(validMessage());

    await processBatch(fakeBatch([message]), deps);

    expect(calls).toEqual(['mirror', 'quality', 'integrity']);
    expect(message.retried()).toBe(1);
    expect(message.acked()).toBe(0);
  });

  it('retries exactly once when both quality and integrity fail', async () => {
    const { calls, deps } = setup({ quality: fails('a'), integrity: fails('b') });
    const message = fakeMessage(validMessage());

    await processBatch(fakeBatch([message]), deps);

    expect(calls).toEqual(['mirror', 'quality', 'integrity']);
    expect(message.retried()).toBe(1);
    expect(message.acked()).toBe(0);
  });

  it('treats a stage that throws synchronously like a rejection', async () => {
    const { deps } = setup();
    const stages: Stages = {
      ...deps.stages,
      quality: () => {
        throw new Error('sync');
      },
    };
    const message = fakeMessage(validMessage());

    await processBatch(fakeBatch([message]), { ...deps, stages });

    expect(message.retried()).toBe(1);
  });

  it('handles each message of a batch on its own', async () => {
    const calls: string[] = [];
    const { deps } = setup();
    const stages: Stages = {
      ...notImplementedStages,
      mirror: (m) => {
        calls.push(`mirror:${m.receiptRef}`);
        return m.receiptRef === 'BADBADBA' ? Promise.reject(new Error('x')) : Promise.resolve();
      },
      quality: (m) => Promise.resolve(void calls.push(`quality:${m.receiptRef}`)),
      integrity: (m) => Promise.resolve(void calls.push(`integrity:${m.receiptRef}`)),
    };
    const bad = fakeMessage(validMessage({ receiptRef: 'BADBADBA' }), 'a');
    const good = fakeMessage(validMessage({ receiptRef: 'G00DG00D' }), 'b');

    await processBatch(fakeBatch([bad, good]), { ...deps, stages });

    expect(calls).toEqual([
      'mirror:BADBADBA',
      'mirror:G00DG00D',
      'quality:G00DG00D',
      'integrity:G00DG00D',
    ]);
    expect(bad.retried()).toBe(1);
    expect(good.acked()).toBe(1);
  });

  it('does nothing for an empty batch', async () => {
    const { calls, deps } = setup();

    await processBatch(fakeBatch([]), deps);

    expect(calls).toEqual([]);
  });
});

// e2e-staging run 39791480658 (AT-D17): one message takes ~25 s on staging, so four sessions handled one after
// another put the last one's cards past 90 s. Sessions now run side by side; one session's messages stay in order.
describe('processBatch: concurrency across sessions', () => {
  const sessionId = (n: number): string =>
    `3f2b8c1e-9a47-4d6b-8e15-7c0a2d94c${n.toString(16).padStart(3, '0')}`;
  /** A promise and its resolver, to hold a stage open. */
  const gate = () => {
    let open!: () => void;
    const shut = new Promise<void>((resolve) => {
      open = resolve;
    });
    return { shut, open };
  };
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  it('runs a second session while the first is still in its mirror stage', async () => {
    const { deps } = setup();
    const held = gate();
    const started: string[] = [];
    const stages: Stages = {
      ...notImplementedStages,
      mirror: (m) => {
        started.push(m.sessionId);
        return m.sessionId === sessionId(1) ? held.shut : Promise.resolve();
      },
      quality: () => Promise.resolve(),
      integrity: () => Promise.resolve(),
    };
    const first = fakeMessage(validMessage({ sessionId: sessionId(1) }), 'a');
    const second = fakeMessage(validMessage({ sessionId: sessionId(2) }), 'b');

    const done = processBatch(fakeBatch([first, second]), { ...deps, stages });
    await tick();

    expect(started).toEqual([sessionId(1), sessionId(2)]);
    expect(second.acked()).toBe(1);
    expect(first.acked()).toBe(0);
    held.open();
    await done;
    expect(first.acked()).toBe(1);
  });

  it("keeps one session's messages in order: the second starts after the first has settled", async () => {
    const { deps } = setup();
    const held = gate();
    const calls: string[] = [];
    const stages: Stages = {
      ...notImplementedStages,
      mirror: (m) => {
        calls.push(`mirror:${m.receiptRef}`);
        return Promise.resolve();
      },
      quality: (m) => {
        calls.push(`quality:${m.receiptRef}`);
        return m.receiptRef === 'F1RST111' ? held.shut : Promise.resolve();
      },
      integrity: (m) => Promise.resolve(void calls.push(`integrity:${m.receiptRef}`)),
    };
    const first = fakeMessage(validMessage({ receiptRef: 'F1RST111' }), 'a');
    const again = fakeMessage(validMessage({ receiptRef: 'AGA1N222' }), 'b');

    const done = processBatch(fakeBatch([first, again]), { ...deps, stages });
    await tick();
    expect(calls).toEqual(['mirror:F1RST111', 'quality:F1RST111']);

    held.open();
    await done;
    expect(calls).toEqual([
      'mirror:F1RST111',
      'quality:F1RST111',
      'integrity:F1RST111',
      'mirror:AGA1N222',
      'quality:AGA1N222',
      'integrity:AGA1N222',
    ]);
    expect(first.acked()).toBe(1);
    expect(again.acked()).toBe(1);
  });

  it('runs at most three stages at once across every stage (DB sockets plus R2 reads stay within six)', async () => {
    const { deps } = setup();
    const held = gate();
    let inFlight = 0;
    let most = 0;
    const counted = async (): Promise<void> => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await held.shut;
      inFlight -= 1;
    };
    const stages: Stages = {
      ...notImplementedStages,
      mirror: counted,
      quality: counted,
      integrity: counted,
    };
    const messages = [1, 2, 3, 4, 5, 6, 7].map((n) =>
      fakeMessage(validMessage({ sessionId: sessionId(n) }), `m${n}`),
    );

    const done = processBatch(fakeBatch(messages), { ...deps, stages });
    await tick();
    expect(SESSION_CONCURRENCY).toBe(3);
    expect(inFlight).toBe(3);

    held.open();
    await done;
    expect(most).toBe(3);
    expect(messages.map((m) => m.acked())).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });

  it("a failed first message of a session is retried and that session's next message still runs", async () => {
    const { deps } = setup();
    const stages: Stages = {
      ...notImplementedStages,
      mirror: (m) =>
        m.receiptRef === 'F1RST111' ? Promise.reject(new Error('x')) : Promise.resolve(),
      quality: () => Promise.resolve(),
      integrity: () => Promise.resolve(),
    };
    const first = fakeMessage(validMessage({ receiptRef: 'F1RST111' }), 'a');
    const again = fakeMessage(validMessage({ receiptRef: 'AGA1N222' }), 'b');

    await processBatch(fakeBatch([first, again]), { ...deps, stages });

    expect([first.retried(), first.acked()]).toEqual([1, 0]);
    expect([again.retried(), again.acked()]).toEqual([0, 1]);
  });

  it('a throw while settling one message retries it and never rejects the batch or stops other sessions', async () => {
    const { deps } = setup();
    let retries = 0;
    const throwing = {
      ...fakeMessage(validMessage({ sessionId: sessionId(1) }), 'a'),
      ack: () => {
        throw new Error('ack failed');
      },
      retry: () => {
        retries += 1;
      },
    } as unknown as Message<unknown>;
    const other = fakeMessage(validMessage({ sessionId: sessionId(2) }), 'b');

    await expect(processBatch(fakeBatch([throwing, other]), deps)).resolves.toBeUndefined();

    expect(retries).toBe(1);
    expect(other.acked()).toBe(1);
  });

  it('a throw from retry() itself never rejects the batch or stops other sessions (review D1R-DB-3)', async () => {
    const { deps } = setup();
    const stages: Stages = {
      ...notImplementedStages,
      mirror: (m) =>
        m.sessionId === sessionId(1) ? Promise.reject(new Error('x')) : Promise.resolve(),
      quality: () => Promise.resolve(),
      integrity: () => Promise.resolve(),
    };
    let retryCalls = 0;
    const throwing = {
      ...fakeMessage(validMessage({ sessionId: sessionId(1) }), 'a'),
      retry: () => {
        retryCalls += 1;
        throw new Error('retry failed');
      },
    } as unknown as Message<unknown>;
    const other = fakeMessage(validMessage({ sessionId: sessionId(2) }), 'b');

    await expect(
      processBatch(fakeBatch([throwing, other]), { ...deps, stages }),
    ).resolves.toBeUndefined();

    expect(retryCalls).toBe(2);
    expect(other.acked()).toBe(1);
  });

  // Review D1R-DB-1: the integrity stage buffers the whole events file (worst accepted input peaks at 32-54 MB,
  // docs/reviews/D1-r2-writer-report.md), so three at once could pass the 128 MB isolate limit.
  it('runs at most one integrity stage at a time; other sessions keep running mirror and quality meanwhile', async () => {
    const { deps } = setup();
    const held = gate();
    const calls: string[] = [];
    let integrityInFlight = 0;
    let integrityMost = 0;
    const stages: Stages = {
      ...notImplementedStages,
      mirror: (m) => Promise.resolve(void calls.push(`mirror:${m.sessionId}`)),
      quality: (m) => Promise.resolve(void calls.push(`quality:${m.sessionId}`)),
      integrity: async (m) => {
        integrityInFlight += 1;
        integrityMost = Math.max(integrityMost, integrityInFlight);
        calls.push(`integrity:${m.sessionId}`);
        await held.shut;
        integrityInFlight -= 1;
      },
    };
    const messages = [1, 2, 3].map((n) =>
      fakeMessage(validMessage({ sessionId: sessionId(n) }), `m${n}`),
    );

    const done = processBatch(fakeBatch(messages), { ...deps, stages });
    await tick();
    expect(integrityInFlight).toBe(1);
    for (const n of [1, 2, 3]) {
      expect(calls).toContain(`mirror:${sessionId(n)}`);
      expect(calls).toContain(`quality:${sessionId(n)}`);
    }

    held.open();
    await done;
    expect(integrityMost).toBe(1);
    expect(calls.filter((c) => c.startsWith('integrity:'))).toHaveLength(3);
    expect(messages.map((m) => m.acked())).toEqual([1, 1, 1]);
  });

  it('a failed integrity stage holds the slot until it settles, then releases it for the next session', async () => {
    const { deps } = setup();
    let fail!: (err: Error) => void;
    const failing = new Promise<void>((_resolve, reject) => {
      fail = reject;
    });
    const started: string[] = [];
    const stages: Stages = {
      ...notImplementedStages,
      mirror: () => Promise.resolve(),
      quality: () => Promise.resolve(),
      integrity: (m) => {
        started.push(m.sessionId);
        return m.sessionId === sessionId(1) ? failing : Promise.resolve();
      },
    };
    const first = fakeMessage(validMessage({ sessionId: sessionId(1) }), 'a');
    const second = fakeMessage(validMessage({ sessionId: sessionId(2) }), 'b');

    const done = processBatch(fakeBatch([first, second]), { ...deps, stages });
    await tick();
    expect(started).toEqual([sessionId(1)]);

    fail(new Error('x'));
    await done;
    expect(started).toEqual([sessionId(1), sessionId(2)]);
    expect([first.retried(), first.acked()]).toEqual([1, 0]);
    expect([second.retried(), second.acked()]).toEqual([0, 1]);
  });

  it("one session's failure never holds back or settles another session's message", async () => {
    const { deps } = setup();
    const stages: Stages = {
      ...notImplementedStages,
      mirror: (m) =>
        m.sessionId === sessionId(1) ? Promise.reject(new Error('x')) : Promise.resolve(),
      quality: () => Promise.resolve(),
      integrity: () => Promise.resolve(),
    };
    const bad = fakeMessage(validMessage({ sessionId: sessionId(1) }), 'a');
    const good = fakeMessage(validMessage({ sessionId: sessionId(2) }), 'b');

    await processBatch(fakeBatch([bad, good]), { ...deps, stages });

    expect([bad.retried(), bad.acked()]).toEqual([1, 0]);
    expect([good.retried(), good.acked()]).toEqual([0, 1]);
  });
});

describe('processBatch: invalid messages', () => {
  // Built at run time so no PII-shaped literal sits in the repo.
  const email = (): string => ['pat', 'example.test'].join('@');
  const mobile = (): string => ['98765', '43210'].join('');

  it.each([
    ['null', null],
    ['a string', 'not a message'],
    ['an empty object', {}],
    ['a wrong kind', { ...validMessage(), jobKind: 'other' }],
    ['an unknown field (strict)', { ...validMessage(), extra: 1 }],
    ['a bad session id', { ...validMessage(), sessionId: 'not-a-uuid' }],
  ])('acks %s without running a stage', async (_label, body) => {
    const { calls, lines, deps } = setup();
    const message = fakeMessage(body);

    await processBatch(fakeBatch([message]), deps);

    expect(calls).toEqual([]);
    expect(message.acked()).toBe(1);
    expect(message.retried()).toBe(0);
    expect(lines).toHaveLength(1);
    expect(LogLine.parse(JSON.parse(lines[0] ?? ''))).toMatchObject({
      level: 'warn',
      service: 'jobs',
      event: 'queue.message_invalid',
    });
  });

  it('acks a v2 message whose shape is wrong without running a stage (as D1: it can never become valid)', async () => {
    const { calls, deps } = setup();
    const message = fakeMessage({ ...validMessageV2(), draws: 'none' });

    await processBatch(fakeBatch([message]), deps);

    expect(calls).toEqual([]);
    expect(message.acked()).toBe(1);
  });

  it('logs no payload field, value or id for an invalid message', async () => {
    const { lines, deps } = setup();
    const body = {
      ...validMessage(),
      jobKind: 'other',
      contact: email(),
      phone: mobile(),
      note: `failed for ${email()}`,
    };

    await processBatch(fakeBatch([fakeMessage(body)]), deps);

    const out = lines.join('\n');
    for (const value of [email(), mobile(), 'contact', 'phone', 'note', validMessage().sessionId]) {
      expect(out).not.toContain(value);
    }
    expect(JSON.parse(lines[0] ?? '')).not.toHaveProperty('data');
  });

  it('keeps going after an invalid message in the same batch', async () => {
    const { calls, deps } = setup();
    const bad = fakeMessage({ nope: true }, 'a');
    const good = fakeMessage(validMessage(), 'b');

    await processBatch(fakeBatch([bad, good]), deps);

    expect(bad.acked()).toBe(1);
    expect(good.acked()).toBe(1);
    expect(calls).toEqual(['mirror', 'quality', 'integrity']);
  });
});

describe('processBatch: v1 and v2 (spec m1 R5-8)', () => {
  it('runs the three stages for a valid v2 message and acks it', async () => {
    const { calls, lines, deps } = setup();
    const seen: unknown[] = [];
    deps.stages.mirror = (m) => {
      seen.push(m);
      calls.push('mirror');
      return Promise.resolve();
    };
    const message = fakeMessage(validMessageV2());

    await processBatch(fakeBatch([message]), deps);

    expect(calls).toEqual(['mirror', 'quality', 'integrity']);
    expect(message.acked()).toBe(1);
    expect(seen[0]).toMatchObject({ v: 2, draws: validMessageV2().draws });
    expect(lines).toEqual([]);
  });

  it('a sweep-re-enqueued v1 mirror.json (JSON text read back from R2) still parses and runs', async () => {
    const { calls, deps } = setup();
    const message = fakeMessage(JSON.parse(JSON.stringify(validMessage())) as unknown);

    await processBatch(fakeBatch([message]), deps);

    expect(calls).toEqual(['mirror', 'quality', 'integrity']);
    expect(message.acked()).toBe(1);
  });

  it('a v2 message that breaks a cross-field invariant is retried (then the DLQ), runs no stage, and is reported by its code only', async () => {
    const { calls, lines, reports, deps } = setup();
    const v2 = validMessageV2();
    // The served pool item is not in its section's draw (R5-42).
    const body = { ...v2, draws: v2.draws.map((d) => ({ ...d, itemVersionIds: [OTHER_ITEM] })) };
    const message = fakeMessage(body);

    await processBatch(fakeBatch([message]), deps);

    expect(calls).toEqual([]);
    expect(message.retried()).toBe(1);
    expect(message.acked()).toBe(0);
    expect(lines).toHaveLength(1);
    expect(LogLine.parse(JSON.parse(lines[0] ?? ''))).toMatchObject({
      level: 'error',
      service: 'jobs',
      event: 'queue.mirror_invariant',
      data: { invariant: 'served_missing_from_draw' },
    });
    expect(reports).toHaveLength(1);
    expect(JSON.stringify(reports)).toContain('served_missing_from_draw');
    const everything = [...lines, JSON.stringify(reports)].join(' | ');
    for (const id of [v2.sessionId, v2.orgId, v2.invitationId, OTHER_ITEM, POOL_SECTION]) {
      expect(everything).not.toContain(id);
    }
  });

  it('a broken v2 message never holds back another message of the batch', async () => {
    const { calls, deps } = setup();
    const v2 = validMessageV2();
    const bad = fakeMessage({ ...v2, poolSectionIds: [POOL_SECTION, POOL_SECTION] }, 'a');
    const good = fakeMessage(validMessage(), 'b');

    await processBatch(fakeBatch([bad, good]), deps);

    expect(bad.retried()).toBe(1);
    expect(good.acked()).toBe(1);
    expect(calls).toEqual(['mirror', 'quality', 'integrity']);
  });

  it('still retries a broken v2 message when the reporter throws', async () => {
    const { deps } = setup();
    const reporter: ErrorReporter = {
      capture() {
        throw new Error('reporter down');
      },
    };
    const v2 = validMessageV2();
    const message = fakeMessage({ ...v2, poolSectionIds: [POOL_SECTION, POOL_SECTION] });

    await processBatch(fakeBatch([message]), { ...deps, reporter });

    expect(message.retried()).toBe(1);
  });
});

// M3b W0-10, W0-24: after a withdrawal nothing is scored, so the message can start no other stage by its kind.
describe('processBatch: session_withdrawn (M3b W0-10)', () => {
  it('runs the withdrawn stage alone, with the parsed message', async () => {
    const { calls, deps } = setup();
    const seen: unknown[] = [];
    const stages: Stages = {
      ...deps.stages,
      withdrawn: async (m) => {
        seen.push(m);
        await deps.stages.withdrawn(m);
      },
    };
    const message = fakeMessage(validWithdrawn());

    await processBatch(fakeBatch([message]), { ...deps, stages });

    expect(calls).toEqual(['withdrawn']);
    expect(seen).toEqual([validWithdrawn()]);
    expect([message.acked(), message.retried()]).toEqual([1, 0]);
  });

  it('a failed stage is retried, never acked, and logged by stage and ids only', async () => {
    const { calls, lines, deps } = setup({ withdrawn: fails('secret text') });
    const message = fakeMessage(validWithdrawn());

    await processBatch(fakeBatch([message]), deps);

    expect(calls).toEqual(['withdrawn']);
    expect([message.acked(), message.retried()]).toEqual([0, 1]);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      event: 'queue.stage_failed',
      data: { stage: 'withdrawn', sessionId: validWithdrawn().sessionId },
    });
    expect(lines.join('')).not.toContain('secret text');
  });

  it('a malformed one goes to the DLQ, never acked: it may be all that says the candidate withdrew', async () => {
    for (const body of [
      { jobKind: 'session_withdrawn' },
      { ...validWithdrawn(), note: 'secret words' },
      { ...validWithdrawn(), submittedAt: '2026-10-15T09:30:00.000Z' },
    ]) {
      const { calls, lines, reports, deps } = setup();
      const message = fakeMessage(body);
      await processBatch(fakeBatch([message]), deps);
      expect(calls).toEqual([]);
      expect([message.acked(), message.retried()]).toEqual([0, 1]);
      expect(reports).toHaveLength(1);
      expect(JSON.parse(lines[0] ?? '')).toMatchObject({
        level: 'error',
        event: 'queue.withdrawn_invalid',
      });
      expect(lines.join('')).not.toContain('secret words');
    }
  });
});

describe('processBatch: session_progress (M3a §3.7)', () => {
  it('the fixture is a valid message of the queue', () => {
    expect(MirrorQueueMessage.parse(validProgress())).toEqual(validProgress());
  });

  it.each(['start', 'section', 'suspend', 'tail'] as const)(
    'a %s message runs the progress stage alone, never mirror, quality or integrity (rule 1)',
    async (kind) => {
      const { calls, deps } = setup();
      const message = fakeMessage(validProgress({ kind }));

      await processBatch(fakeBatch([message]), deps);

      expect(calls).toEqual(['progress']);
      expect([message.acked(), message.retried()]).toEqual([1, 0]);
    },
  );

  it('hands the stage the parsed message', async () => {
    const seen: unknown[] = [];
    const { deps } = setup();
    const stages: Stages = {
      ...deps.stages,
      progress: (m) => Promise.resolve(void seen.push(m)),
    };

    await processBatch(fakeBatch([fakeMessage(validProgress())]), { ...deps, stages });

    expect(seen).toEqual([validProgress()]);
  });

  it('a failed progress stage is retried, never acked, and logged by stage and ids only', async () => {
    const { calls, lines, reports, deps } = setup({ progress: fails('secret text') });
    const message = fakeMessage(validProgress());

    await processBatch(fakeBatch([message]), deps);

    expect(calls).toEqual(['progress']);
    expect([message.acked(), message.retried()]).toEqual([0, 1]);
    expect(reports).toHaveLength(1);
    expect(lines).toHaveLength(1);
    expect(LogLine.parse(JSON.parse(lines[0] ?? ''))).toMatchObject({
      level: 'error',
      event: 'queue.stage_failed',
      data: { stage: 'progress', sessionId: validProgress().sessionId },
    });
  });

  // Acking a progress message drops the mirror of a suspended session, so a wrong shape goes to the DLQ instead.
  it.each([
    ['an unknown kind', { ...validProgress(), kind: 'other' }],
    ['a newer version', { ...validProgress(), v: 2 }],
    ['an unknown field', { ...validProgress(), extra: 1 }],
    ['no ids', { jobKind: 'session_progress' }],
  ])('%s is retried (then the DLQ), runs no stage and logs no payload', async (_label, body) => {
    const { calls, lines, reports, deps } = setup();
    const message = fakeMessage(body);

    await processBatch(fakeBatch([message]), deps);

    expect(calls).toEqual([]);
    expect([message.acked(), message.retried()]).toEqual([0, 1]);
    expect(lines).toHaveLength(1);
    const line = LogLine.parse(JSON.parse(lines[0] ?? ''));
    expect(line).toMatchObject({ level: 'error', event: 'queue.progress_invalid' });
    expect(line).not.toHaveProperty('data');
    expect(reports).toHaveLength(1);
    expect(JSON.stringify(reports)).not.toContain(validProgress().sessionId);
  });

  it('a wrong progress message never holds back another message of the batch', async () => {
    const { calls, deps } = setup();
    const bad = fakeMessage({ jobKind: 'session_progress' }, 'a');
    const good = fakeMessage(validMessage(), 'b');

    await processBatch(fakeBatch([bad, good]), {
      ...deps,
      reporter: {
        capture() {
          throw new Error('down');
        },
      },
    });

    expect([bad.acked(), bad.retried()]).toEqual([0, 1]);
    expect([good.acked(), good.retried()]).toEqual([1, 0]);
    expect(calls).toEqual(['mirror', 'quality', 'integrity']);
  });

  it("stays in order with its session's final message", async () => {
    const { calls, deps } = setup();

    await processBatch(
      fakeBatch([fakeMessage(validProgress(), 'a'), fakeMessage(validMessage(), 'b')]),
      deps,
    );

    expect(calls).toEqual(['progress', 'mirror', 'quality', 'integrity']);
  });
});

describe('processBatch: logging and reporting', () => {
  it('logs and reports a failing stage by name and ids, never by message or payload', async () => {
    const msg = validMessage();
    const { lines, reports, deps } = setup({
      quality: () =>
        Promise.reject(new Error(`failed for ${msg.receiptRef} ${msg.photoSkippedReason}`)),
    });

    await processBatch(fakeBatch([fakeMessage(msg)]), deps);

    expect(lines).toHaveLength(1);
    const line = LogLine.parse(JSON.parse(lines[0] ?? ''));
    expect(line).toMatchObject({
      level: 'error',
      service: 'jobs',
      event: 'queue.stage_failed',
      data: { stage: 'quality', sessionId: msg.sessionId },
    });
    expect(reports).toHaveLength(1);
    const everything = [...lines, JSON.stringify(reports)].join(' | ');
    for (const sensitive of [msg.receiptRef, 'failed for', msg.invitationId, msg.consentId]) {
      expect(everything).not.toContain(sensitive);
    }
  });

  it('logs nothing and reports nothing when every stage succeeds', async () => {
    const { lines, reports, deps } = setup();

    await processBatch(fakeBatch([fakeMessage(validMessage())]), deps);

    expect(lines).toEqual([]);
    expect(reports).toEqual([]);
  });

  it('still retries when the reporter itself throws', async () => {
    const { deps } = setup({ mirror: fails('boom') });
    const reporter: ErrorReporter = {
      capture() {
        throw new Error('reporter down');
      },
    };
    const message = fakeMessage(validMessage());

    await processBatch(fakeBatch([message]), { ...deps, reporter });

    expect(message.retried()).toBe(1);
  });
});

describe('notImplementedStages (a deploy before stream R2)', () => {
  it.each(['mirror', 'quality', 'integrity'] as const)(
    '%s rejects with a constant error',
    async (name) => {
      await expect(notImplementedStages[name](validMessage())).rejects.toThrow(NOT_IMPLEMENTED);
    },
  );

  it('withdrawn rejects with a constant error', async () => {
    await expect(notImplementedStages.withdrawn(validWithdrawn())).rejects.toThrow(NOT_IMPLEMENTED);
  });

  it('progress rejects with a constant error', async () => {
    await expect(notImplementedStages.progress(validProgress())).rejects.toThrow(NOT_IMPLEMENTED);
  });

  it('sends the message to retry (and so the DLQ), never to ack', async () => {
    const { deps } = setup();
    const message = fakeMessage(validMessage());

    await processBatch(fakeBatch([message]), { ...deps, stages: notImplementedStages });

    expect(message.retried()).toBe(1);
    expect(message.acked()).toBe(0);
  });
});

// AT-M3a-13 (consumer half), A-24 and lead ruling W1-3: every retry() of the mirror consumer waits
// min(30 * 2^a, 600) s with a = attempts - 1, so an outage nobody recognised cannot spend the queue's 15 retries in
// seconds; the stage failure's class (db_unavailable or not) is logged, never the error itself.
describe('processBatch: retry delay (M3a A-24, W1-3)', () => {
  it('the delay doubles from 30 s per attempt and stops at 600 s', () => {
    expect(Array.from({ length: 16 }, (_, i) => retryDelaySeconds(i + 1))).toEqual([
      30, 60, 120, 240, 480, 600, 600, 600, 600, 600, 600, 600, 600, 600, 600, 600,
    ]);
  });

  it('15 retries wait 6,930 s in all (about 115 min, longer than a 30 min Postgres outage)', () => {
    const total = Array.from({ length: 15 }, (_, i) => retryDelaySeconds(i + 1)).reduce(
      (a, b) => a + b,
      0,
    );
    expect(total).toBe(6930);
  });

  it.each([0, -1, 1.5, Number.NaN])('an attempts count of %s is treated as the first', (n) => {
    expect(retryDelaySeconds(n)).toBe(30);
  });

  it.each([1, 2, 3, 6, 15])(
    'a db_unavailable mirror failure on attempt %i is retried with its delay',
    async (attempts) => {
      const { deps } = setup({ mirror: fails(DB_UNAVAILABLE) });
      const message = fakeMessage(validMessage(), 'm', attempts);

      await processBatch(fakeBatch([message]), deps);

      expect(message.retryOptions()).toEqual([{ delaySeconds: retryDelaySeconds(attempts) }]);
      expect(message.acked()).toBe(0);
    },
  );

  const POISON_V2 = (): SessionMirrorMessageV2 => ({ ...validMessageV2(), poolSectionIds: [] });

  it.each([
    ['mirror fails', validMessage(), { mirror: fails('mirror_failed') }],
    ['quality fails', validMessage(), { quality: fails('quality_failed') }],
    ['integrity fails', validMessage(), { integrity: fails('integrity_failed') }],
    ['progress fails', validProgress(), { progress: fails('mirror_failed') }],
    ['the progress message is malformed', { jobKind: 'session_progress' }, {}],
    ['a v2 invariant breaks', POISON_V2(), {}],
  ] as const)('every retry carries the delay: %s', async (_label, body, overrides) => {
    const { deps } = setup(overrides);
    const message = fakeMessage(body, 'm', 4);

    await processBatch(fakeBatch([message]), deps);

    expect(message.retryOptions()).toEqual([{ delaySeconds: 240 }]);
  });

  it('a throw while settling is retried with the delay too', async () => {
    const { deps } = setup();
    const delays: unknown[] = [];
    const message: Message<unknown> = {
      ...fakeMessage(validMessage(), 'm', 2),
      ack: () => {
        throw new Error('ack failed');
      },
      retry: (options) => {
        delays.push(options);
      },
    };

    await processBatch(fakeBatch([message]), deps);

    expect(delays).toEqual([{ delaySeconds: 60 }]);
  });

  it('logs the class of a stage failure: db_unavailable apart from every other failure', async () => {
    const down = setup({ progress: fails(DB_UNAVAILABLE) });
    await processBatch(fakeBatch([fakeMessage(validProgress())]), down.deps);
    const other = setup({ progress: fails('mirror_failed') });
    await processBatch(fakeBatch([fakeMessage(validProgress())]), other.deps);

    const dataOf = (lines: string[]) => LogLine.parse(JSON.parse(lines[0] ?? '')).data;
    expect(dataOf(down.lines)).toMatchObject({
      stage: 'progress',
      sessionId: validProgress().sessionId,
      errorClass: 'db_unavailable',
    });
    expect(dataOf(other.lines)).toMatchObject({
      stage: 'progress',
      sessionId: validProgress().sessionId,
      errorClass: 'stage_failed',
    });
  });
});

// M3a W1-14 (C3 re-review): the log names a known constant code, so an operator can tell a stuck row's cause without the
// error report. The key is `failure`: the logger redacts every key that contains `reason` or `code`.
describe('processBatch: the failure code of a stage in the log', () => {
  const dataOf = (lines: readonly string[]): unknown[] =>
    lines
      .map((l) => JSON.parse(l) as { event: string; data?: { failure?: unknown } })
      .filter((l) => l.event === 'queue.stage_failed')
      .map((l) => l.data?.failure);

  it.each([
    'mirror_items_mismatch',
    'progress_failed',
    'withdrawn_failed',
    'quality_bad_package',
    'integrity_failed',
    'stage_db_unavailable',
    'binding_unavailable',
    'bad_org',
    DB_UNAVAILABLE,
  ])('logs the known code %s', async (code) => {
    const { deps, lines } = setup({ mirror: fails(code) });
    await processBatch(fakeBatch([fakeMessage(validMessage())]), deps);
    expect(dataOf(lines)).toEqual([code]);
  });

  it('logs `unknown` for anything else, never its text', async () => {
    const word = 'Pat';
    for (const text of [
      `duplicate key value: ${word}`,
      `mirror_failed for ${word}`,
      `mirror_${word}`,
      `mirror_failed\n${word}`,
      '',
    ]) {
      const { deps, lines } = setup({ mirror: fails(text) });
      await processBatch(fakeBatch([fakeMessage(validMessage())]), deps);
      expect(dataOf(lines)).toEqual(['unknown']);
      expect(lines.join('\n')).not.toContain(word);
    }
  });

  it('logs `unknown` for a thrown value that is not an Error', async () => {
    const { deps, lines } = setup({
      mirror: () => Promise.reject('mirror_failed'),
    });
    await processBatch(fakeBatch([fakeMessage(validMessage())]), deps);
    expect(dataOf(lines)).toEqual(['unknown']);
  });
});
