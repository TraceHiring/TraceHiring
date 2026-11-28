// AT-M2-30 (specs/m2-scheduling-invites.md §6.3): sends are spaced per org and channel at the rate the channel's adapter
// declares (SES sandbox 1/s, load-sim 50/s); a transient error retries through the Queue with an exponential backoff
// whose total stays under the 15-minute reclaim; the eighth failure ends the message `failed`.
import { MessagingSendError } from '@trace/vendors';
import { describe, expect, it } from 'vitest';
import { MAX_SEND_WAIT_MS, createMessagesConsumer, handleMessage } from './consumer.js';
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

describe('a capped reservation (SEC-B3-2)', () => {
  it('books only within the cap; a longer wait is returned and books nothing', () => {
    const t = 1_000_000;
    const l = createSendRateLimiter(() => t);
    expect(l.reserve(ORG, 'email', 1, 1500)).toBe(0);
    expect(l.reserve(ORG, 'email', 1, 1500)).toBe(1000);
    expect(l.reserve(ORG, 'email', 1, 1500)).toBe(2000);
    // The refused one booked nothing: the next free slot is still 2 s out.
    expect(l.reserve(ORG, 'email', 1)).toBe(2000);
    expect(l.reserve(ORG, 'email', 1)).toBe(3000);
  });
});

describe('the consumer waits for its send slot', () => {
  it('SEC-B3-2: waits before the rotation, so a claim lost in the wait rotates and sends nothing', async () => {
    const w = await world();
    const sender = scriptedSender([], 1);
    const rotationsAtSleep: number[] = [];
    const deps = depsOf(w, {
      messaging: sender,
      sleep: async () => {
        rotationsAtSleep.push(w.calls.filter((c) => c === 'rotate').length);
        // The cron reclaims the second message while it waits.
        b.claimId = '5d0c6a52-41f3-4b8e-9c27-1e6f0a3b7d96';
      },
    });
    const a = plan(w, { idempotencyKey: `${INVITATION}:invite:a` });
    const b = plan(w, { idempotencyKey: `${INVITATION}:invite:b` });
    expect((await handleMessage(claim(w, a), 1, deps)).outcome).toBe('sent');
    const bodyB = claim(w, b);
    expect((await handleMessage(bodyB, 1, deps)).outcome).toBe('claim_lost');
    // The second message slept with only the first message's rotation done, then rotated nothing.
    expect(rotationsAtSleep).toEqual([1]);
    expect(w.calls.filter((c) => c === 'rotate')).toHaveLength(2);
    expect(w.invitations.get(INVITATION)!.tokenVersion).toBe(2);
    expect(sender.attempts).toHaveLength(1);
  });

  it('SEC-B3-2: a wait over the cap retries after it, with no rotation, send or recorded failure', async () => {
    const w = await world();
    const m = plan(w);
    const caps: (number | undefined)[] = [];
    const sender = scriptedSender();
    const deps = depsOf(w, {
      messaging: sender,
      limiter: {
        reserve: (_org, _channel, _rate, maxWaitMs) => {
          caps.push(maxWaitMs);
          return MAX_SEND_WAIT_MS + 14_500;
        },
      },
      sleep: async () => {
        throw new Error('no sleep over the cap');
      },
    });
    expect(await handleMessage(claim(w, m), 1, deps)).toEqual({
      action: 'retry',
      delaySeconds: Math.ceil((MAX_SEND_WAIT_MS + 14_500) / 1000),
      outcome: 'rate_deferred',
    });
    expect(caps).toEqual([MAX_SEND_WAIT_MS]);
    expect(w.calls).not.toContain('rotate');
    expect(w.calls).not.toContain('record_failure');
    expect(sender.attempts).toHaveLength(0);
    expect(m.attempts).toBe(0);
    expect(m.status).toBe('queued');
  });

  it('SEC-B3-2: on the queue’s last delivery a wait over the cap acks and leaves the row to the reclaim', async () => {
    const w = await world();
    const m = plan(w);
    const deps = depsOf(w, { limiter: { reserve: () => MAX_SEND_WAIT_MS + 1 } });
    expect(await handleMessage(claim(w, m), FINAL_ATTEMPT, deps)).toEqual({
      action: 'ack',
      outcome: 'deferred_to_reclaim',
    });
    expect(m.status).toBe('queued');
    expect(m.attempts).toBe(0);
    expect(w.calls).not.toContain('rotate');
  });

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

  it('NEW-B3-1: seven rate deferrals then a throttled send leave the row queued, not failed', async () => {
    const w = await world();
    const m = plan(w);
    const body = claim(w, m);
    let over = true;
    const consumer = createMessagesConsumer(() =>
      depsOf(w, {
        messaging: scriptedSender([new MessagingSendError('provider_throttled')]),
        limiter: { reserve: () => (over ? MAX_SEND_WAIT_MS + 1 : 0) },
      }),
    );
    for (let attempt = 1; attempt < FINAL_ATTEMPT; attempt += 1) {
      const raw = fakeMessage(body, attempt);
      await consumer(batchOf([raw]), ENV, CTX);
      expect(raw.retries).toBe(1);
    }
    expect(m.attempts).toBe(0);
    over = false;
    const last = fakeMessage(body, FINAL_ATTEMPT);
    await consumer(batchOf([last]), ENV, CTX);
    // One real send, throttled: the Queue has no deliveries left, so the row keeps its claim for the 15-minute reclaim.
    expect(last.acks).toBe(1);
    expect(last.retries).toBe(0);
    expect(m.status).toBe('queued');
    expect(m.attempts).toBe(1);
    expect(m.lastErrorCode).toBe('throttled');
  });

  it('NEW-B3-1: the queue’s last delivery records a non-final failure and acks to the reclaim', async () => {
    const w = await world();
    const m = plan(w);
    const s = await handleMessage(
      claim(w, m),
      FINAL_ATTEMPT,
      depsOf(w, { messaging: scriptedSender([new MessagingSendError('provider_throttled')]) }),
    );
    expect(s).toEqual({ action: 'ack', outcome: 'deferred_to_reclaim' });
    expect(m.status).toBe('queued');
    expect(m.attempts).toBe(1);
  });

  it('NEW-B3-1: the 8th recorded attempt is final even on an early delivery', async () => {
    const w = await world();
    const m = plan(w);
    m.attempts = 7;
    const s = await handleMessage(
      claim(w, m),
      1,
      depsOf(w, { messaging: scriptedSender([new MessagingSendError('provider_throttled')]) }),
    );
    expect(s).toEqual({ action: 'ack', outcome: 'failed_throttled' });
    expect(m.status).toBe('failed');
    expect(m.attempts).toBe(8);
  });

  it('NEW-B3-1: a permanent error is final on the first attempt', async () => {
    const w = await world();
    const m = plan(w);
    const s = await handleMessage(
      claim(w, m),
      1,
      depsOf(w, { messaging: scriptedSender([new MessagingSendError('bad_recipient')]) }),
    );
    expect(s).toEqual({ action: 'ack', outcome: 'failed_bad_recipient' });
    expect(m.status).toBe('failed');
  });
});
