// Ruling W2-6 (docs/progress/m3b-wave2-preflight.md; specs/m3b-candidate-experience.md §3.6): `SessionDO.withdrawal()`, what the
// status page asks the session object: whether a test runs, and when its candidate withdrew. It only reads: no upgrade, no
// settling, no write, no alarm. Synthetic data only.
import { describe, expect, it } from 'vitest';
import {
  AUTH,
  coreHarness,
  DURATION_SECONDS,
  startCore,
  suspendAlarm,
  type CoreHarness,
} from './session.test-helpers.js';
import { seed } from './session-upgrade.test-helpers.js';
import { alarms, Q1, stored, take, voicePage } from './session-voice.test-helpers.js';

const iso = (ms: number) => new Date(ms).toISOString();
const snapshot = (h: CoreHarness) => ({
  kv: structuredClone([...h.kv.map]),
  alarm: h.alarm.at,
  sent: h.queue.sent.length,
});
/** The answer, asked twice; the object is after it what it was before. */
const asked = async (h: CoreHarness) => {
  const before = snapshot(h);
  const answer = await h.core.withdrawal();
  expect(await h.core.withdrawal()).toEqual(answer);
  expect(snapshot(h)).toEqual(before);
  return answer;
};

describe('SessionDO.withdrawal (W2-6)', () => {
  it('without a session nothing is held, also after the mark that none may start', async () => {
    const h = await coreHarness();
    expect(await asked(h)).toEqual({ at: null, receipt: null, test: 'none' });
    expect(h.kv.map.size).toBe(0);
    await h.core.withdrawBeforeStart();
    expect(await asked(h)).toEqual({ at: null, receipt: null, test: 'none' });
  });

  it('a running test, and the time of a withdrawal during it', async () => {
    const h = await coreHarness();
    await startCore(h);
    expect(await asked(h)).toEqual({ at: null, receipt: null, test: 'running' });
    h.clock.ms += 5_000;
    await h.core.withdraw(AUTH);
    const at = iso(h.clock.ms);
    h.clock.ms += 60_000;
    expect(await asked(h)).toEqual({ at, receipt: null, test: 'over' });
  });

  it.each(['submitted', 'suspended'])('a %s test, and a withdrawal after its end', async (kind) => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    let receipt: unknown = null;
    if (kind === 'submitted') {
      const out = await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 0 });
      receipt = out.ok ? out.receipt : 'none';
    } else {
      h.clock.ms = suspendAlarm(h.clock.ms) + 1;
      await h.core.alarm();
    }
    const test = kind === 'submitted' ? 'over' : 'on_hold';
    expect(await asked(h)).toEqual({ at: null, receipt, test });
    h.clock.ms += 5_000;
    await h.core.withdrawAfterEnd();
    const at = iso(h.clock.ms);
    h.clock.ms += 60_000;
    expect(await asked(h)).toEqual({ at, receipt, test });
  });

  it('on hold: a recording that began and is not all here, until it is and the message about it has left (CONF-2)', async () => {
    const onHold = { at: null, receipt: null, test: 'on_hold' };
    const held = async (began: boolean) => {
      const page = await voicePage();
      const { h } = page;
      const chunks = take();
      if (began) {
        await page.start(Q1);
        await page.finish(Q1, chunks);
      }
      h.clock.ms = suspendAlarm(h.clock.ms) + 1;
      await h.core.alarm();
      return { page, h, chunks };
    };
    // A test that runs is not on hold, whatever is recorded in it.
    const running = await voicePage();
    await running.start(Q1);
    expect(await asked(running.h)).toEqual({ ...onHold, test: 'running' });
    // Nothing was recorded: there is nothing to wait for.
    const none = await held(false);
    expect(await asked(none.h)).toEqual(onHold);

    const { page, h, chunks } = await held(true);
    expect(await asked(h)).toEqual({ ...onHold, mayGrow: true });
    h.progressState.fail = 1_000;
    await page.upload(Q1, chunks);
    await h.core.alarm();
    expect(stored(h, Q1).state).toBe('complete');
    expect(await asked(h)).toEqual({ ...onHold, mayGrow: true });
    h.progressState.fail = 0;
    await alarms(h, 3);
    expect(await asked(h)).toEqual(onHold);
  });

  it('a test whose time is over and a session stored before M3a are left as they are', async () => {
    const h = await coreHarness();
    await startCore(h);
    h.clock.ms += (DURATION_SECONDS + 3_600) * 1000;
    expect(await asked(h)).toEqual({ at: null, receipt: null, test: 'running' });
    const old = await seed();
    expect(await asked(old.h)).toEqual({ at: null, receipt: null, test: 'running' });
  });
});
