// AT-M3a-16, edge half (specs/m3a-session-authority.md A-9, A-13, A-28, §11; R3 SEC-12): the candidate cannot extend
// the time from the client. Client stamps, forged pause-like events, origin batches and repeated re-logins never move
// the deadline; only outages the object measured itself do, and only within the pinned policy's caps. A first start
// more than 60 s after its grant is refused, so the session token always outlives the deadline (A-9's δ).
import { CONNECTIVITY_POLICY_V1 } from '@trace/shared/connectivity-policy';
import { describe, expect, it } from 'vitest';
import { START_GRANT_SKEW_MS, type StartInput } from './session-core.js';
import {
  AUTH,
  coreHarness,
  DURATION_SECONDS,
  heartbeat,
  startCore,
  startInput,
  tabHidden,
  type CoreHarness,
} from './session.test-helpers.js';

const S = 1000;
const MIN = 60 * S;
const P = CONNECTIVITY_POLICY_V1;

const deadline = (h: CoreHarness) => {
  const stored = h.kv.get<{ deadlineAt: number; state: string }>('meta');
  if (stored === undefined) throw new Error('no session');
  return stored;
};
const nonce = (n: number) => `session-nonce-${String(n).padStart(4, '0')}-abcdef`;

describe('the client cannot extend the time (AT-M3a-16)', () => {
  it('client stamps and forged pause-like events never move the deadline', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    const d = deadline(h).deadlineAt;
    h.clock.ms += 1000;
    await h.core.events(AUTH, {
      streamId: view.streamId,
      events: [
        heartbeat(1, 0),
        // A stamp 2 h ahead, a tab hidden "for 20 min", another "gap" between stamps: client claims only.
        heartbeat(2, 2 * 60 * MIN),
        tabHidden(3, null, 20 * MIN, 2 * 60 * MIN + 1),
        heartbeat(4, 3 * 60 * MIN),
      ],
    });
    expect(deadline(h).deadlineAt).toBe(d);
  });

  it('origin batches and repeated re-logins inside 120 s never move the deadline', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    const d = deadline(h).deadlineAt;
    let stream = view.streamId;
    let who = AUTH;
    for (let n = 2; n <= 8; n += 1) {
      h.clock.ms += 100 * S;
      const again = await startCore(h, { nonce: nonce(n) });
      // The older stream's tail, stamped far ahead, carried on the new one.
      await h.core.events(
        { ...AUTH, nonce: nonce(n) },
        {
          streamId: again.view.streamId,
          origin: { streamId: stream },
          events: [heartbeat(1, 50 * 60 * MIN)],
        },
      );
      stream = again.view.streamId;
      who = { ...AUTH, nonce: nonce(n) };
    }
    expect(deadline(h).deadlineAt).toBe(d);
    expect(who.nonce).toBe(nonce(8));
  });

  it('only DO-measured outages move it, within the caps: the fourth outage suspends, the credit stops at 1,800 s', async () => {
    const h = await coreHarness();
    await startCore(h);
    const start = h.clock.ms;
    for (let k = 0; k < 4; k += 1) {
      h.clock.ms += 10 * MIN;
      await h.core.attach(AUTH);
    }
    expect(deadline(h)).toEqual(
      expect.objectContaining({
        state: 'suspended_awaiting_reschedule',
        deadlineAt: start + (DURATION_SECONDS + P.creditMaxSeconds) * S,
      }),
    );
  });
});

describe('a start is never later than δ after its grant (A-9, R3 SEC-12)', () => {
  it('60 s after the grant is accepted; one millisecond more is refused unavailable and stores nothing', async () => {
    for (const late of [0, 1]) {
      const h = await coreHarness();
      const grantIat = Math.floor(h.clock.ms / 1000);
      h.clock.ms = grantIat * 1000 + START_GRANT_SKEW_MS + late;
      const out = await h.core.start(startInput(h.sha256, { grantIat }));
      if (late === 0) expect(out).toMatchObject({ ok: true, kind: 'live' });
      else {
        expect(out).toEqual({ ok: false, error: 'unavailable' });
        expect(h.kv.map.size).toBe(0);
      }
    }
  });

  it('a first start without a usable grant time is refused, never let through unchecked', async () => {
    for (const grantIat of [undefined, Number.NaN]) {
      const h = await coreHarness();
      const input = { ...startInput(h.sha256), grantIat } as StartInput;
      expect(await h.core.start(input)).toEqual({ ok: false, error: 'unavailable' });
      expect(h.kv.map.size).toBe(0);
    }
  });

  it('a resume is never refused for its grant age (the session exists; the token is re-minted)', async () => {
    const h = await coreHarness();
    await startCore(h, { grantIat: Math.floor(h.clock.ms / 1000) });
    h.clock.ms += 30 * S;
    expect(
      await h.core.start(startInput(h.sha256, { nonce: nonce(2), grantIat: 0 })),
    ).toMatchObject({ ok: true, kind: 'live' });
  });
});
