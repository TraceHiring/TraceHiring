// The consumer of both result sides' queues (specs/m4-capture-integrity.md §12.2; bridge.md §9). It knows a schema and a handler.
import { createLogger, type SerializedError } from '@trace/shared/log';
import type { Handled, SideRegistration } from '@trace/shared/stage-registry';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { retryDelaySeconds } from './consumer.js';
import { processSideBatch, type SideConsumerDeps } from './side-consumer.js';
import { ORG_ID, RULESET_ID, SESSION_ID, fakeBatch, fakeMessage } from './test-fixtures.js';

const Body = z.strictObject({
  ...{
    jobKind: z.string(),
    orgId: z.string(),
    sessionId: z.string(),
    rulesetVersionId: z.string(),
  },
  n: z.number(),
});
type Body = z.infer<typeof Body>;
const body = (n: number, sessionId = SESSION_ID): Body => ({
  ...{ jobKind: 'integrity_band', orgId: ORG_ID, sessionId, rulesetVersionId: RULESET_ID },
  n,
});
const DONE: Handled = { done: true };

const setup = (
  handle: (m: Body) => Promise<Handled>,
  patch: Partial<SideRegistration<Body>> & { resend?: SideConsumerDeps<Body>['resend'] } = {},
) => {
  const { resend, ...rest } = patch;
  const lines: string[] = [];
  const reported: SerializedError[] = [];
  const resent: unknown[] = [];
  const deps: SideConsumerDeps<Body> = {
    registration: {
      ...{ side: 'integrity', message: Body, sweep: [], concurrency: 1 },
      ...{ afterMirror: () => Promise.resolve(), handle },
      ...rest,
    },
    resend: resend ?? ((m, options) => Promise.resolve(void resent.push([m, options]))),
    log: createLogger({ service: 'jobs', version: 'dev', sink: (line) => lines.push(line) }),
    reporter: { capture: (error) => reported.push(error) },
    release: 'dev',
  };
  const run = (...messages: ReturnType<typeof fakeMessage>[]) =>
    processSideBatch(fakeBatch(messages), deps);
  return { run, lines, reported, resent };
};
const ended = (m: ReturnType<typeof fakeMessage>) => [m.acked(), m.retried()];

describe('processSideBatch', () => {
  it('a handled message is acknowledged once', async () => {
    const { run, lines } = setup(() => Promise.resolve(DONE));
    const m = fakeMessage(body(1));
    await run(m);
    expect(ended(m)).toEqual([1, 0]);
    expect(lines).toEqual([]);
  });

  it('a message that does not parse is retried, never acknowledged, and holds nothing back', async () => {
    const seen: number[] = [];
    const { run, lines, reported } = setup((m) => Promise.resolve((seen.push(m.n), DONE)));
    const secret = 'a synthetic answer';
    const bad = [{ ...body(1), extra: secret }, null, 'text', { v: 1 }].map((b) => fakeMessage(b));
    const good = fakeMessage(body(2));
    await run(...bad, good);
    expect(bad.map(ended)).toEqual(bad.map(() => [0, 1]));
    expect(bad[0]?.retryOptions()).toEqual([{ delaySeconds: 30 }]);
    expect([ended(good), seen]).toEqual([[1, 0], [2]]);
    expect(reported.map((e) => e.name)).toEqual(bad.map(() => 'SideMessageInvalidError'));
    expect(lines.join()).toContain('side.message_invalid');
    expect(lines.join() + JSON.stringify(reported)).not.toContain(secret);
  });

  it("a throw is retried with the mirror's delays", async () => {
    const { run } = setup(() => Promise.reject(new Error('integrity_evidence_missing')));
    for (const attempts of [1, 2, 5, 15]) {
      const m = fakeMessage(body(1), 'm', attempts);
      await run(m);
      expect(ended(m)).toEqual([0, 1]);
      expect(m.retryOptions()).toEqual([{ delaySeconds: retryDelaySeconds(attempts) }]);
    }
  });

  it('again sends first, then acknowledges: the same message, after the delay', async () => {
    const order: string[] = [];
    const m = fakeMessage(body(7));
    const { run, resent, lines } = setup(() => Promise.resolve({ again: { delaySeconds: 60 } }), {
      resend: (message, options) => {
        order.push(`sent ${message.n} after ${options.delaySeconds}, acked ${m.acked()}`);
        return Promise.resolve();
      },
    });
    await run(m);
    expect(order).toEqual(['sent 7 after 60, acked 0']);
    expect(ended(m)).toEqual([1, 0]);
    expect(resent).toEqual([]);
    expect(lines.join()).toContain('side.job_again');
  });

  it('a failed resend retries', async () => {
    const { run, reported } = setup(() => Promise.resolve({ again: { delaySeconds: 60 } }), {
      resend: () => Promise.reject(new Error('binding_unavailable')),
    });
    const m = fakeMessage(body(1));
    await run(m);
    expect(ended(m)).toEqual([0, 1]);
    expect(reported).toHaveLength(1);
  });

  it("one session's messages in order, different ones side by side up to the limit", async () => {
    const events: string[] = [];
    let running = 0;
    let most = 0;
    const work = async (m: Body): Promise<Handled> => {
      running += 1;
      most = Math.max(most, running);
      events.push(`start ${m.sessionId}${m.n}`);
      await new Promise((resolve) => setTimeout(resolve, 2));
      events.push(`end ${m.sessionId}${m.n}`);
      running -= 1;
      if (m.n === 1) throw new Error('integrity_first_fails');
      return DONE;
    };
    const batch = ['a', 'b', 'c', 'd'].flatMap((s) => [1, 2].map((n) => fakeMessage(body(n, s))));
    for (const concurrency of [1, 2, 3] as const) {
      events.length = most = 0;
      await setup(work, { concurrency }).run(...batch);
      expect(most).toBe(concurrency);
      for (const s of ['a', 'b', 'c', 'd']) {
        // A message that failed does not hold back the next one of its session.
        expect(events.filter((e) => e.endsWith(`${s}1`) || e.endsWith(`${s}2`))).toEqual([
          ...[`start ${s}1`, `end ${s}1`, `start ${s}2`, `end ${s}2`],
        ]);
      }
    }
  });

  // BR-SEC-5, BR-SPEC-6: the platform may refuse an ack or a retry; the other messages of the batch still get theirs.
  it('a message whose ack or retry throws does not end the batch', async () => {
    const down = () => {
      throw new Error('platform refused');
    };
    const { run, lines } = setup((m) =>
      m.n === 2 ? Promise.reject(new Error('integrity_job_down')) : Promise.resolve(DONE),
    );
    const invalid = { ...fakeMessage({ v: 9 }), retry: down };
    const handled = { ...fakeMessage(body(1, 'a')), ack: down };
    const failed = { ...fakeMessage(body(2, 'b')), retry: down };
    const last = fakeMessage(body(3, 'c'));
    await run(invalid, handled, failed, last);
    expect(ended(last)).toEqual([1, 0]);
    // What could not be acknowledged is asked for again, as in the mirror consumer: the job is idempotent.
    expect(handled.retried()).toBe(1);
    expect(lines.filter((l) => l.includes('side.settle_failed'))).toHaveLength(1);
    expect(lines.join()).not.toContain('platform refused');
  });

  it('logs ids and constants only', async () => {
    const secret = 'a synthetic answer';
    const { run, lines, reported } = setup(() => Promise.reject(new Error(`failed on ${secret}`)));
    await run(fakeMessage(body(1)));
    expect(lines).toHaveLength(1);
    expect(lines.join()).toContain('side.job_failed');
    expect(lines.join()).toContain(SESSION_ID);
    expect(lines.join()).toContain('"failure":"unknown"');
    expect(lines.join()).toContain('"errorClass":"stage_failed"');
    expect(lines.join()).not.toContain(secret);
    expect(JSON.stringify(reported)).not.toContain(secret);
  });
});
