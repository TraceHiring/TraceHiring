// Send rate per org and channel, and the retry backoff (specs/m2-scheduling-invites.md §6.3; AT-M2-30).
// - The limiter spaces sends of one (org, channel) at the rate the channel's adapter declares (SES 1/s in the sandbox or
//   the configured account rate, load-sim 50/s): `reserve` books the next free slot and returns how long to wait before
//   sending. It lives per isolate (concurrent consumers in one isolate share it), bounded in size, oldest key first out.
//   ASSUMPTION (B3-SR-5, DB-B3-9): the declared rate is the real per-org rate only while one consumer invocation runs at
//   a time. Cloudflare Queues may scale a consumer across isolates, and with N of them the combined rate is N times the
//   declared one (the excess comes back as `throttled`, which costs one of the 8 attempts). The lead pins
//   "max_concurrency": 1 on every trace-messages-<env> consumer in workers/jobs/wrangler.jsonc (asserted in
//   scripts/test/wrangler-bindings.test.mjs), which makes this limiter the global one; a Durable Object keyed by
//   (org, channel) replaces it if one invocation ever cannot carry the load (DC-M2-3 measures it).
// - A transient failure retries through the Queue with an exponential delay; the sum of every delay stays well under the
//   15-minute reclaim of private.claim_due_messages, so a retried message is not reclaimed while it waits.

/** The queue's deliveries: the first try plus max_retries 7 (workers/jobs/wrangler.jsonc; spec §6.3, 8 attempts). */
export const FINAL_ATTEMPT = 8;

/** The first retry's delay, doubled per attempt and capped. */
export const RETRY_BASE_SECONDS = 5;
export const RETRY_MAX_SECONDS = 300;

/** The Queue retry delay after the given (1-based) delivery failed: 5, 10, 20, 40, 80, 160, 300 s. */
export const retryDelaySeconds = (attempt: number): number => {
  const n = Number.isInteger(attempt) && attempt >= 1 ? attempt : 1;
  return Math.min(RETRY_MAX_SECONDS, RETRY_BASE_SECONDS * 2 ** Math.min(n - 1, 16));
};

export interface SendRateLimiter {
  /**
   * Books the next send of (org, channel) at `ratePerSecond` and returns the milliseconds to wait before it (0 when the
   * slot is free now). A rate that is not a positive number books nothing (the send then fails on its own). With
   * `maxWaitMs`, a wait longer than it books nothing and is returned as is, so the caller can defer (SEC-B3-2).
   */
  reserve(orgId: string, channel: string, ratePerSecond: number, maxWaitMs?: number): number;
}

export const RATE_LIMIT_MAX_KEYS = 10_000;

export const createSendRateLimiter = (
  now: () => number = Date.now,
  maxKeys: number = RATE_LIMIT_MAX_KEYS,
): SendRateLimiter => {
  const next = new Map<string, number>();
  return {
    reserve: (orgId, channel, ratePerSecond, maxWaitMs = Infinity) => {
      if (
        typeof ratePerSecond !== 'number' ||
        !Number.isFinite(ratePerSecond) ||
        ratePerSecond <= 0
      ) {
        return 0;
      }
      const key = `${orgId}:${channel}`;
      const t = now();
      const slot = Math.max(t, next.get(key) ?? t);
      if (slot - t > maxWaitMs) return slot - t;
      next.delete(key);
      while (next.size >= maxKeys) {
        const oldest = next.keys().next();
        if (oldest.done === true) break;
        next.delete(oldest.value);
      }
      next.set(key, slot + 1000 / ratePerSecond);
      return slot - t;
    },
  };
};
