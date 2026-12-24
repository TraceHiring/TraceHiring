// AT-M3b-42 (specs/m3b-candidate-experience.md §3.6, SR2-4, SEC2-5, DB2-3): a withdrawal against a start, interleaved inside the
// real route over both real objects. Whichever reaches the session object first wins, and the other one learns of it.
// Synthetic data only.
import { describe, expect, it } from 'vitest';
import type { Harness } from './edge.test-helpers.js';
import { progressOf, sessionHarness } from './session.test-helpers.js';
import { INVITATION } from './token.test-helpers.js';

const START = { rulesAcknowledged: true, photo: { skippedReason: 'declined' } };
const start = (h: Harness, token: string) =>
  h.request('POST', '/v1/session/start', { token, json: START });
const withdraw = (h: Harness, token: string) =>
  h.request('POST', '/v1/lobby/withdraw', { token, json: { confirm: 'withdraw' } });
/** Runs `step` when the start route has api's answer to `method` in its hands. */
const after = (h: Harness, method: string, step: () => Promise<unknown>) => {
  const api = h.env.API as unknown as Record<string, (i: unknown) => Promise<unknown>>;
  const real = api[method];
  api[method] = async (input) => {
    const out = await real?.(input);
    await step();
    return out;
  };
};
const harness = () =>
  sessionHarness({ overrides: { consentWithdraw: async () => ({ state: 'withdrawn' }) } });

describe('withdraw against start (AT-M3b-42)', () => {
  it('sessionGrant committed, then the withdrawal, then SessionDO.start: the start is refused', async () => {
    const h = await harness();
    const token = await h.login();
    let answer: Response | undefined;
    after(h, 'sessionGrant', async () => {
      answer = await withdraw(h, token);
    });
    const res = await start(h, token);
    expect(await answer?.json()).toEqual({ state: 'withdrawn', pending: false });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'withdrawn' });
    expect(await h.session.sessions.get(INVITATION)?.core.peek()).toEqual({ live: false });
    expect(h.queue.sent).toEqual([]);
    expect(h.calls.map((c) => c.method)).not.toContain('sessionStarted');
  });

  it('SessionDO.start first, then the withdrawal: 409, and the test runs', async () => {
    const h = await harness();
    const token = await h.login();
    let answer: Response | undefined;
    after(h, 'sessionStarted', async () => {
      answer = await withdraw(h, token);
    });
    const res = await start(h, token);
    expect(answer?.status).toBe(409);
    expect(await answer?.json()).toEqual({ error: 'conflict' });
    expect(res.status).toBe(200);
    const record = await h.otp.cores.get(INVITATION)?.lobbyRecord();
    expect(record?.withdrawal).toBeNull();
  });

  it.each([0, 1, 2, 3, 4, 5, 6, 8, 10, 14, 20])(
    'sent together with %i turns between them, exactly one of the two stands',
    async (turns) => {
      const h = await harness();
      const token = await h.login();
      const starting = start(h, token);
      for (let n = 0; n < turns; n += 1) await Promise.resolve();
      const [started, withdrawn] = await Promise.all([starting, withdraw(h, token)]);
      const session = h.session.sessions.get(INVITATION);
      const live = (await session?.core.peek())?.live === true;
      expect([started.status, withdrawn.status].sort()).toEqual([200, 409]);
      expect(live).toBe(started.status === 200);
      await session?.core.alarm();
      expect(progressOf(h.queue.sent)).toHaveLength(live ? 1 : 0);
      const record = await h.otp.cores.get(INVITATION)?.lobbyRecord();
      expect(record?.withdrawal !== null).toBe(!live);
    },
  );
});
