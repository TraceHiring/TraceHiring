// Two tries of one withdrawal before the test that overlap (specs/m3b-candidate-experience.md §3.6, W1-18): the page asks twice,
// or the object's alarm comes while the page's own try is still out. The first one that carries it through ends it, and the
// later answer neither undoes that nor asks for it again. Also an object that is given no session object or no api: the
// request stands and is tried again. Found by the coverage list (M3A-REV-10). Synthetic data only.
import { describe, expect, it } from 'vitest';
import { base64UrlEncode, utf8 } from './encoding.js';
import { MapKv } from './edge.test-helpers.js';
import { LobbyCore, WITHDRAW_LEASE_MS, type LobbyCoreDeps } from './lobby-core.js';
import type { LobbyRecord, WithdrawBeforeStart } from './lobby-record.js';
import { lobbyClaims } from './token.test-helpers.js';

const T0 = 1_790_000_000_000;
const part = (value: unknown) => base64UrlEncode(utf8(JSON.stringify(value)));
const TOKEN = [part({ alg: 'ES256' }), part(lobbyClaims(T0 / 1000)), 'c2ln'].join('.');

/** A call whose answer the test gives. */
interface Out<T> {
  resolve: (value: T) => void;
  reject: (error: Error) => void;
}
const asked = <T>(list: Out<T>[]): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    list.push({ resolve, reject });
  });

const setup = (over: Partial<LobbyCoreDeps> = {}) => {
  const kv = new MapKv();
  const s = { now: T0, alarm: null as number | null };
  const sessions: Out<WithdrawBeforeStart>[] = [];
  const told: Out<unknown>[] = [];
  const core = new LobbyCore(kv, {
    now: () => s.now,
    alarm: {
      set: (at) => {
        s.alarm = at;
      },
      clear: () => {
        s.alarm = null;
      },
    },
    api: {
      portalMint: async () => ({ portalToken: 'minted' }),
      consentWithdraw: () => asked(told),
    },
    session: () => ({
      withdrawBeforeStart: () => asked(sessions),
      withdrawAfterEnd: async () => ({ ok: true, duringTest: false, mirrorFollows: false }),
    }),
    ...over,
  });
  const withdrawal = () => kv.get<LobbyRecord>('lobby:record')?.withdrawal;
  return { kv, s, sessions, told, core, withdrawal };
};

describe('two tries of one withdrawal', () => {
  it('the second page’s answer from the session comes after the first carried it through: told once', async () => {
    const { core, sessions, told, withdrawal, s } = setup();
    const both = [core.withdraw(TOKEN), core.withdraw(TOKEN)];
    await expect.poll(() => sessions.length).toBe(2);
    sessions[0]?.resolve({ session: 'none' });
    await expect.poll(() => told.length).toBe(1);
    told[0]?.resolve({ state: 'withdrawn' });
    await expect.poll(() => withdrawal()?.state).toBe('recorded');
    sessions[1]?.resolve({ session: 'none' });
    // Both pages hear that it is withdrawn, never an error.
    for (const answer of await Promise.all(both)) expect(answer).not.toHaveProperty('error');
    expect(told).toHaveLength(1);
    expect(withdrawal()).toMatchObject({ state: 'recorded', marked: true });
    expect(s.alarm).toBeNull();
    // And a later alarm finds nothing to do.
    s.now += WITHDRAW_LEASE_MS;
    await core.alarm();
    expect(sessions).toHaveLength(2);
    expect(told).toHaveLength(1);
  });

  it.each([
    ['is taken as well', (out: Out<unknown>) => out.resolve({ state: 'withdrawn' })],
    ['fails', (out: Out<unknown>) => out.reject(new Error('unavailable'))],
    ['is refused for good', (out: Out<unknown>) => out.reject(new Error('conflict'))],
  ])(
    'the alarm’s try got through while the page’s own was out, which then %s',
    async (_how, end) => {
      const { core, sessions, told, withdrawal, s } = setup();
      const page = core.withdraw(TOKEN);
      await expect.poll(() => sessions.length).toBe(1);
      sessions[0]?.resolve({ session: 'none' });
      await expect.poll(() => told.length).toBe(1);

      s.now += WITHDRAW_LEASE_MS;
      const alarm = core.alarm();
      await expect.poll(() => told.length).toBe(2);
      told[1]?.resolve({ state: 'withdrawn' });
      await alarm;
      const recorded = { state: 'recorded', at: T0, attempts: 0, marked: true };
      expect(withdrawal()).toEqual(recorded);
      expect(s.alarm).toBeNull();

      if (told[0] !== undefined) end(told[0]);
      expect(await page).toEqual({ pending: false });
      expect(withdrawal()).toEqual(recorded);
      expect(s.alarm).toBeNull();
    },
  );
});

describe('a withdrawal with a part missing', () => {
  it('no session object: the request stands, nobody is told, and the alarm comes back', async () => {
    const kv = new MapKv();
    const s = { alarm: null as number | null };
    const told: unknown[] = [];
    const core = new LobbyCore(kv, {
      now: () => T0,
      alarm: { set: (at) => void (s.alarm = at), clear: () => void (s.alarm = null) },
      api: {
        portalMint: async () => ({ portalToken: 'minted' }),
        consentWithdraw: async (input) => told.push(input),
      },
    });
    expect(await core.withdraw(TOKEN)).toEqual({ error: 'unavailable' });
    expect(kv.get<LobbyRecord>('lobby:record')?.withdrawal).toMatchObject({
      state: 'pending',
      attempts: 1,
    });
    expect(told).toEqual([]);
    expect(s.alarm).toBe(T0 + 5_000);
  });

  it('no api: the mark stands, and it is still to be told', async () => {
    const kv = new MapKv();
    const s = { alarm: null as number | null };
    const core = new LobbyCore(kv, {
      now: () => T0,
      alarm: { set: (at) => void (s.alarm = at), clear: () => void (s.alarm = null) },
      session: () => ({
        withdrawBeforeStart: async () => ({ session: 'none' }),
        withdrawAfterEnd: async () => ({ ok: false, error: 'conflict' }),
      }),
    });
    expect(await core.withdraw(TOKEN)).toEqual({ pending: true });
    expect(kv.get<LobbyRecord>('lobby:record')?.withdrawal).toMatchObject({
      state: 'pending',
      attempts: 1,
      marked: true,
    });
    expect(s.alarm).toBe(T0 + 5_000);
  });
});
