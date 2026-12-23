// AT-M3b-36, edge half (specs/m3b-candidate-experience.md §3.6 `lobby`, SR2-4, SR3-7): what a withdrawal from the lobby finds in
// the session object. No session: a mark that every later start refuses. A session: what it is, never a mark. Synthetic data.
import { describe, expect, it } from 'vitest';
import {
  AUTH,
  coreHarness,
  DURATION_SECONDS,
  keepAlive,
  startCore,
  startInput,
  suspendAlarm,
} from './session.test-helpers.js';

const WITHDRAWN = { ok: false, error: 'withdrawn' };

describe('withdrawBeforeStart (§3.6)', () => {
  it('without a session it marks the object once, and no start is taken any more', async () => {
    const h = await coreHarness();
    expect(await h.core.withdrawBeforeStart()).toEqual({ session: 'none' });
    expect(await h.core.withdrawBeforeStart()).toEqual({ session: 'none' });
    expect(await h.core.start(startInput(h.sha256))).toEqual(WITHDRAWN);
    // A start that api already recorded is refused too.
    const grantStartedAt = new Date(h.clock.ms).toISOString();
    expect(await h.core.start(startInput(h.sha256, { grantStartedAt }))).toEqual(WITHDRAWN);
    expect(await h.core.peek()).toEqual({ live: false });
    expect([...h.kv.map.keys()]).toEqual(['withdrawn:before_start']);
    expect(h.queue.sent).toEqual([]);
    expect(h.alarm.at).toBeNull();
  });

  it('a withdrawal that is taken back takes its mark along, and touches no session', async () => {
    const h = await coreHarness();
    await h.core.withdrawBeforeStart();
    await h.core.takeBackWithdrawal();
    expect(h.kv.map.size).toBe(0);
    await startCore(h);
    const before = structuredClone([...h.kv.map]);
    await h.core.takeBackWithdrawal();
    expect([...h.kv.map]).toEqual(before);
    expect(await h.core.attach(AUTH)).toMatchObject({ ok: true, kind: 'live' });
  });

  it('a withdrawal that lands while a start reads its package wins', async () => {
    const h = await coreHarness();
    const read = h.packages.bucket.get.bind(h.packages.bucket);
    let found: unknown;
    h.packages.bucket.get = async (key: string) => {
      found = await h.core.withdrawBeforeStart();
      return read(key);
    };
    expect(await h.core.start(startInput(h.sha256))).toEqual(WITHDRAWN);
    expect(found).toEqual({ session: 'none' });
  });

  it('a running session is told, and goes on', async () => {
    const h = await coreHarness();
    await startCore(h);
    expect(await h.core.withdrawBeforeStart()).toEqual({ session: 'in_progress' });
    expect(await h.core.attach(AUTH)).toMatchObject({ ok: true, kind: 'live' });
    expect(h.kv.get('withdrawn:before_start')).toBeUndefined();
  });

  it.each(['submitted', 'withdrawn', 'suspended by time', 'ended by time'])(
    'a session that is %s is over',
    async (kind) => {
      const h = await coreHarness();
      const { view } = await startCore(h);
      if (kind === 'submitted') {
        await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 0 });
      } else if (kind === 'withdrawn') {
        await h.core.withdraw(AUTH);
      } else if (kind === 'suspended by time') {
        h.clock.ms = suspendAlarm(h.clock.ms) + 1;
      } else {
        const end = h.clock.ms + DURATION_SECONDS * 1000;
        await keepAlive(h, view.streamId, 1, end);
        h.clock.ms = end + 60_001;
      }
      expect(await h.core.withdrawBeforeStart()).toEqual({ session: 'over' });
      if (kind === 'ended by time')
        expect(h.queue.sent[0]).toMatchObject({ state: 'auto_submitted' });
    },
  );
});
