// AT-M2-30 (specs/m2-scheduling-invites.md §6.3): sends are spaced per org and channel at the rate the channel's adapter
// declares (SES sandbox 1/s, load-sim 50/s); a transient error retries through the Queue with an exponential backoff
// whose total stays under the 15-minute reclaim; the eighth failure ends the message `failed`.
import { MessagingSendError } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { createMessagesConsumer, handleMessage } from './consumer.js';
import {
  CTX,
  ENV,
  INVITATION,
  OTHER_ORG,
  ORG,
  batchOf,
  claim,
  depsOf,
  fakeMessage,
  plan,
  scriptedSender,
  world,
} from './fakes.test-helpers.js';
import {
  FINAL_ATTEMPT,
  RETRY_MAX_SECONDS,
  createSendRateLimiter,
  retryDelaySeconds,
} from './rate-limit.js';

describe('createSendRateLimiter', () => {
  it('spaces one org and channel at the declared rate', () => {
    let now = 1_000;
    const l = createSendRateLimiter(() => now);
    expect([
      l.reserve(ORG, 'email', 1),
      l.reserve(ORG, 'email', 1),
      l.reserve(ORG, 'email', 1),
    ]).toEqual([0, 1000, 2000]);
    now += 2_500;
    expect(l.reserve(ORG, 'email', 1)).toBe(500);
  });

  it('keeps orgs and channels apart', () => {
    const l = createSendRateLimiter(() => 0);
    expect(l.reserve(ORG, 'email', 1)).toBe(0);
    expect(l.reserve(OTHER_ORG, 'email', 1)).toBe(0);
    expect(l.reserve(ORG, 'sms', 1)).toBe(0);
    expect(l.reserve(ORG, 'email', 1)).toBe(1000);
  });

  it('carries 50 per second for the load-sim (20 ms apart)', () => {
    const l = createSendRateLimiter(() => 0);
    const waits = Array.from({ length: 5 }, () => l.reserve(ORG, 'email', 50));
    expect(waits).toEqual([0, 20, 40, 60, 80]);
  });

  it('books nothing for a rate that is not positive (a channel that is off)', () => {
    const l = createSendRateLimiter(() => 0);
    expect(l.reserve(ORG, 'sms', 0)).toBe(0);
    expect(l.reserve(ORG, 'sms', 0)).toBe(0);
  });

  it('stays bounded: the oldest key goes first', () => {
    const l = createSendRateLimiter(() => 0, 2);
    l.reserve('a', 'email', 1);
    l.reserve('b', 'email', 1);
    l.reserve('c', 'email', 1);
    expect(l.reserve('a', 'email', 1)).toBe(0);
    expect(l.reserve('c', 'email', 1)).toBe(1000);
  });
});

describe('the consumer waits for its send slot', () => {
  it('sleeps for the reserved slot before each send at 1 per second', async () => {
    const w = await world();
    const slept: number[] = [];
    const sender = scriptedSender([], 1);
    const deps = depsOf(w, {
      messaging: sender,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });
    for (let i = 0; i < 3; i += 1) {
      const m = plan(w, { idempotencyKey: `${INVITATION}:invite:${i}` });
      expect((await handleMessage(claim(w, m), 1, deps)).outcome).toBe('sent');
    }
    expect(slept).toEqual([1000, 2000]);
    expect(sender.sent).toHaveLength(3);
  });
});

describe('retry with backoff (AT-M2-30)', () => {
  it('doubles from 5 s and caps at 300 s; seven retries stay under the 15-minute reclaim', () => {
    const delays = Array.from({ length: FINAL_ATTEMPT - 1 }, (_, i) => retryDelaySeconds(i + 1));
    expect(delays).toEqual([5, 10, 20, 40, 80, 160, 300]);
    expect(delays.reduce((a, b) => a + b, 0)).toBeLessThan(15 * 60);
    expect(retryDelaySeconds(40)).toBe(RETRY_MAX_SECONDS);
    expect(retryDelaySeconds(0)).toBe(5);
  });

  it('a transient error retries with the attempt’s delay; the 8th failure ends the message failed', async () => {
    const w = await world();
    const m = plan(w);
    const body = claim(w, m);
    const consumer = createMessagesConsumer(() =>
      depsOf(w, {
        messaging: scriptedSender(
          Array.from({ length: 8 }, () => new MessagingSendError('provider_unavailable')),
        ),
      }),
    );
    const delays: (number | undefined)[] = [];
    for (let attempt = 1; attempt <= FINAL_ATTEMPT; attempt += 1) {
      const raw = fakeMessage(body, attempt);
      await consumer(batchOf([raw]), ENV, CTX);
      if (attempt < FINAL_ATTEMPT) {
        expect(raw.retries).toBe(1);
        delays.push(...raw.delays);
        expect(m.status).toBe('queued');
      } else {
        expect(raw.acks).toBe(1);
        expect(raw.retries).toBe(0);
      }
    }
    expect(delays).toEqual([5, 10, 20, 40, 80, 160, 300]);
    expect(m.status).toBe('failed');
    expect(m.attempts).toBe(8);
    expect(m.lastErrorCode).toBe('provider_unavailable');
  });

  it('the queue’s last delivery is final even when the row has fewer attempts', async () => {
    const w = await world();
    const m = plan(w);
    const s = await handleMessage(
      claim(w, m),
      FINAL_ATTEMPT,
      depsOf(w, { messaging: scriptedSender([new MessagingSendError('provider_throttled')]) }),
    );
    expect(s).toEqual({ action: 'ack', outcome: 'failed_throttled' });
    expect(m.status).toBe('failed');
    expect(m.attempts).toBe(1);
  });
});
