// AT-M3a-19 (specs/m3a-session-authority.md A-29, §14; build-order exit "OTP brute force rate-limited"): 1,000 wrong
// guesses over 2 h of fake time on one invitation reach at most 5 compares per 15-minute lock; the lock survives a new
// code; a `LINK_LIMITER` refusal answers as today and costs the invitation nothing. The real OtpCore runs on its
// injected clock; compares are counted at `constantTimeEqual`, the one place a guess is checked against the code.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHarness, LINK, MapKv } from './edge.test-helpers.js';

const compares = vi.hoisted(() => ({ n: 0 }));
vi.mock('./encoding.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./encoding.js')>();
  return {
    ...actual,
    constantTimeEqual: (a: string, b: string): boolean => {
      compares.n += 1;
      return actual.constantTimeEqual(a, b);
    },
  };
});

const { FAILURES_BEFORE_LOCK, LOCK_MS, OtpCore } = await import('./otp-core.js');

const T0 = 1_790_000_000_000;
const GUESSES = 1000;
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

/** A six-digit code that is not `code`. */
const wrong = (code: string): string => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

afterEach(() => {
  compares.n = 0;
});

describe('OTP brute force (AT-M3a-19)', () => {
  it('pins the lock constants the bounds below rely on', () => {
    expect(FAILURES_BEFORE_LOCK).toBe(5);
    expect(LOCK_MS).toBe(15 * 60 * 1000);
  });

  it('1,000 wrong guesses over 2 h: at most 5 compares per 15-minute lock, the lock survives new codes', async () => {
    const clock = { ms: T0 };
    const core = new OtpCore(new MapKv(), { now: () => clock.ms });
    let code = '';
    let sinceLock = 0; // compares since the last lock began (or since the start)
    let locks = 0;
    let lockEndsAt = 0;
    let refusedInLock = 0;
    let wrongSeen = 0;

    for (let i = 0; i < GUESSES; i += 1) {
      clock.ms = T0 + Math.floor((i * TWO_HOURS_MS) / GUESSES);
      // The attacker asks for a fresh code whenever none is live (a new code never resets the count).
      const issue = await core.issue();
      if (issue.ok) code = issue.code;
      if (clock.ms < lockEndsAt) {
        expect(issue).toMatchObject({ ok: false, error: 'otp_locked' });
      }
      const before = compares.n;
      const res = await core.verify(wrong(code === '' ? '000000' : code));
      const used = compares.n - before;
      if (clock.ms < lockEndsAt) {
        // Inside a lock nothing is compared, whatever the guess or the code.
        expect(res).toMatchObject({ ok: false, error: 'otp_locked' });
        expect(used).toBe(0);
        refusedInLock += 1;
        continue;
      }
      // An unlocked verify of a live code is compared exactly once: the counter really counts.
      expect(used).toBe(1);
      sinceLock += used;
      expect(sinceLock).toBeLessThanOrEqual(FAILURES_BEFORE_LOCK);
      expect(res.ok).toBe(false);
      if (!res.ok && res.error === 'otp_wrong') wrongSeen += 1;
      if (!res.ok && res.error === 'otp_locked' && 'lockedNow' in res && res.lockedNow) {
        locks += 1;
        lockEndsAt = clock.ms + LOCK_MS;
        sinceLock = 0;
        code = '';
      }
    }

    // 2 h hold at most 8 full lock periods plus the first window: 5 compares each.
    const windows = TWO_HOURS_MS / LOCK_MS + 1;
    expect(compares.n).toBeLessThanOrEqual(windows * FAILURES_BEFORE_LOCK);
    expect(compares.n).toBeGreaterThanOrEqual(locks * FAILURES_BEFORE_LOCK);
    expect(compares.n).toBeLessThan(GUESSES / 10);
    expect(locks).toBeGreaterThanOrEqual(7);
    expect(refusedInLock).toBeGreaterThan(GUESSES / 2);
    expect(wrongSeen + locks).toBeGreaterThan(0);
  });

  it('a new code does not reset the count or end the lock', async () => {
    const clock = { ms: T0 };
    const core = new OtpCore(new MapKv(), { now: () => clock.ms });
    const first = await core.issue();
    if (!first.ok) throw new Error('issue');
    for (let i = 0; i < FAILURES_BEFORE_LOCK - 1; i += 1) await core.verify(wrong(first.code));
    clock.ms += 31_000;
    // A second code: the four earlier misses still count, so one more miss locks.
    const second = await core.issue();
    if (!second.ok) throw new Error('issue');
    expect(await core.verify(wrong(second.code))).toMatchObject({
      ok: false,
      error: 'otp_locked',
      lockedNow: true,
    });
    const used = compares.n;
    clock.ms += 60_000;
    expect(await core.issue()).toMatchObject({ ok: false, error: 'otp_locked' });
    expect(await core.verify(second.code)).toMatchObject({ ok: false, error: 'otp_locked' });
    expect(await core.verify(first.code)).toMatchObject({ ok: false, error: 'otp_locked' });
    expect(compares.n).toBe(used);
  });

  it('through the routes: the fifth wrong code locks, a new code request is refused, the right code stays refused', async () => {
    const h = await createHarness();
    await h.request('POST', '/v1/otp/request', { json: { token: LINK() } });
    const right = h.codes()[0] ?? '000000';
    const bad = wrong(right);
    const verify = (code: string) =>
      h.request('POST', '/v1/otp/verify', { json: { token: LINK(), code } });
    for (let i = 0; i < FAILURES_BEFORE_LOCK; i += 1) await verify(bad);
    const used = compares.n;
    expect(used).toBe(FAILURES_BEFORE_LOCK);
    h.clock.ms += 31_000;
    const again = await h.request('POST', '/v1/otp/request', { json: { token: LINK() } });
    expect(again.status).toBe(429);
    expect(await again.json()).toEqual({ error: 'otp_locked' });
    const rightNow = await verify(right);
    expect(rightNow.status).toBe(429);
    expect(h.calls.some((c) => c.method === 'lobbyMint')).toBe(false);
    expect(compares.n).toBe(used);
    // After the lock a fresh code works and the count starts again.
    h.clock.ms += LOCK_MS;
    expect((await h.request('POST', '/v1/otp/request', { json: { token: LINK() } })).status).toBe(
      200,
    );
    const fresh = h.codes().at(-1) ?? '000000';
    expect((await verify(wrong(fresh))).status).toBe(401);
    expect((await verify(fresh)).status).toBe(200);
  });

  it('a LINK_LIMITER refusal answers 429 rate_limited as today and never reaches the OTP object or api', async () => {
    const h = await createHarness();
    await h.request('POST', '/v1/otp/request', { json: { token: LINK() } });
    const right = h.codes()[0] ?? '000000';
    const bad = wrong(right);
    const apiBefore = h.calls.length;
    const otpBefore = h.otp.calls.length;
    h.limiter.state.mode = 'deny';
    for (let i = 0; i < 50; i += 1) {
      const res = await h.request('POST', '/v1/otp/verify', {
        json: { token: LINK(), code: bad },
      });
      expect(res.status).toBe(429);
      expect(res.headers.get('retry-after')).toBe('10');
      expect(await res.json()).toEqual({ error: 'rate_limited' });
    }
    expect(h.calls.length).toBe(apiBefore);
    expect(h.otp.calls.length).toBe(otpBefore);
    expect(compares.n).toBe(0);
    // The refusals counted nothing against the invitation: four wrong codes are still wrong, not locked.
    h.limiter.state.mode = 'allow';
    for (let i = 0; i < FAILURES_BEFORE_LOCK - 1; i += 1) {
      const res = await h.request('POST', '/v1/otp/verify', {
        json: { token: LINK(), code: bad },
      });
      expect(res.status).toBe(401);
    }
  });
});
