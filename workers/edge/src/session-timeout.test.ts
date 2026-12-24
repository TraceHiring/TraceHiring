// The time limit on calls that leave the object (security review D1-SEC-8; D1-SEC-4): a stalled R2 or queue cannot hold the
// object's one alarm, and nothing that lands late stays where nobody looks for it. Synthetic audio only.
import { describe, expect, it } from 'vitest';
import { TimedOut, within } from './session-timeout.js';
import {
  alarms,
  partsLeft,
  Q1,
  recordingKey,
  recordings,
  S,
  stored,
  take,
  VoicePage,
  voiceRows,
} from './session-voice.test-helpers.js';
import {
  AUTH,
  coreHarness,
  LIMIT_MS,
  makePackageV3,
  OTHER_VOICE,
  startCoreV3,
  startInput,
  suspendAlarm,
  twoVoiceSections,
  VOICE,
} from './session.test-helpers.js';
import { ORG, SESSION } from './token.test-helpers.js';

const none = new Uint8Array();
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A whole recording waiting for the alarm, in an object whose calls may take LIMIT_MS. */
const ready = async () => {
  const h = await coreHarness(makePackageV3(), undefined, undefined, LIMIT_MS);
  const { view } = await startCoreV3(h);
  const page = new VoicePage(h, view.streamId);
  await page.serve(Q1);
  await page.start(Q1);
  const chunks = take();
  await page.upload(Q1, chunks);
  await page.finish(Q1, chunks);
  return { h, page, chunks };
};
type Bucket = Awaited<ReturnType<typeof ready>>['h']['evidence']['bucket'];
/** Makes one method stall until `release`, for the keys that match. */
const stall = (bucket: Bucket, method: 'get' | 'put' | 'delete', match: string) => {
  const real = bucket[method].bind(bucket) as (...args: unknown[]) => Promise<unknown>;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  (bucket as unknown as Record<string, unknown>)[method] = async (...args: unknown[]) => {
    if (String(args[0]).includes(match)) {
      calls += 1;
      await gate;
    }
    return real(...args);
  };
  return {
    release,
    calls: () => calls,
    restore: () => {
      (bucket as unknown as Record<string, unknown>)[method] = real;
    },
  };
};

describe('within', () => {
  it('passes the answer or the error on, and gives up after the limit', async () => {
    expect(await within(50, Promise.resolve(7))).toBe(7);
    await expect(within(50, Promise.reject(new Error('down')))).rejects.toThrow('down');
    let late = 0;
    const slow = pause(30).then(() => 1);
    await expect(within(5, slow, () => (late += 1))).rejects.toBeInstanceOf(TimedOut);
    await pause(40);
    expect(late).toBe(1);
  });
});

describe('a stalled R2 (D1-SEC-8)', () => {
  it.each(['get', 'delete'] as const)(
    '%s: the auto-submit and the final mirror still go',
    async (method) => {
      const { h, page } = await ready();
      const block = stall(h.evidence.bucket, method, 'voice-parts/');
      const end = h.kv.get<{ deadlineAt: number }>('meta')?.deadlineAt ?? 0;
      await h.core.alarm();
      await page.wait(end - 5 * S - h.clock.ms);
      await alarms(h, 1);
      h.clock.ms = Math.max(h.clock.ms, end + 60 * S);
      await h.core.alarm();
      expect(h.kv.get<{ state: string }>('meta')?.state).toBe('auto_submitted');
      if (method === 'delete') {
        await h.core.alarm();
        expect(h.queue.sent).toHaveLength(1);
      }
      block.release();
      block.restore();
      await alarms(h, 2);
      expect(h.queue.sent).toHaveLength(1);
      expect(voiceRows(h.queue.sent[0])).toMatchObject([{ complete: true }]);
    },
  );

  it('a suspension is not held either, and one stalled call ends the pass', async () => {
    const { h } = await ready();
    const block = stall(h.evidence.bucket, 'get', 'voice-parts/');
    h.clock.ms = suspendAlarm(h.clock.ms) + 1;
    await h.core.alarm();
    expect(h.progress.map((m) => m.kind)).toContain('suspend');
    expect(block.calls()).toBe(2); // the two parts of one recording, asked together
    block.release();
  });

  it('of two recordings the next pass starts with the other one, so one that stalls holds up none', async () => {
    const h = await coreHarness(twoVoiceSections(), undefined, undefined, LIMIT_MS);
    const { view } = await startCoreV3(h);
    const page = new VoicePage(h, view.streamId);
    const stuck = stall(h.evidence.bucket, 'get', 'voice-parts/');
    const [one, two] = [take(1), take(2)];
    for (const [item, chunks] of [
      [Q1, one],
      [OTHER_VOICE, two],
    ] as const) {
      await page.serve(item);
      await page.start(item);
      await page.upload(item, chunks);
      await page.finish(item, chunks);
    }
    await h.core.alarm();
    // One stalled recording was asked for, its two parts together, and not the other one in the same pass.
    expect(stuck.calls()).toBe(2);
    stuck.restore();
    const first = stall(h.evidence.bucket, 'get', `voice-parts/${ORG}/${SESSION}/${VOICE}-1-1/`);
    await alarms(h, 1);
    expect(stored(h, OTHER_VOICE).state).toBe('complete');
    expect(stored(h, Q1).state).toBe('recorded');
    first.restore();
    await alarms(h, 1);
    expect(stored(h, Q1).state).toBe('complete');
    stuck.release();
    first.release();
  });

  it('a progress message whose send never answers counts as failed, and is sent again', async () => {
    const h = await coreHarness(makePackageV3(), undefined, undefined, LIMIT_MS);
    h.progressState.hang = () => undefined;
    const out = await h.core.start(startInput(h.sha256));
    expect(out).toMatchObject({ ok: true });
    await h.core.alarm();
    expect(h.progress).toEqual([]);
    expect(h.alarm.at).toBeGreaterThan(h.clock.ms);
    h.progressState.hang = null;
    await alarms(h, 1);
    expect(h.progress.map((m) => m.kind)).toEqual(['start']);
  });

  it('evidence and queue calls that never answer count as failed, and are tried again', async () => {
    for (const what of ['evidence', 'queue'] as const) {
      const { h, page } = await ready();
      await alarms(h);
      const send = h.queue.queue.send.bind(h.queue.queue);
      const block = stall(h.evidence.bucket, 'put', what === 'evidence' ? 'final.json' : 'nothing');
      if (what === 'queue') h.queue.queue.send = () => new Promise(() => undefined);
      expect(await page.submit()).toMatchObject({ ok: true });
      expect(h.queue.sent).toEqual([]);
      block.restore();
      h.queue.queue.send = send;
      await alarms(h, 1);
      expect(h.queue.sent).toHaveLength(1);
      block.release();
    }
  });

  it('a chunk R2 does not take in time answers 503, frees its place and may be sent again', async () => {
    const h = await coreHarness(makePackageV3(), undefined, undefined, LIMIT_MS);
    const { view } = await startCoreV3(h);
    const page = new VoicePage(h, view.streamId);
    await page.serve(Q1);
    await page.start(Q1);
    const [body = none] = take();
    const block = stall(h.evidence.bucket, 'put', 'voice-parts/');
    expect(await page.chunk(Q1, 0, body)).toEqual({ ok: false, error: 'unavailable' });
    block.restore();
    expect(await page.chunk(Q1, 0, body)).toEqual({ ok: true, chunk: 0 });
    block.release();
  });
});

describe('what lands after its attempt was given up (D1-SEC-4)', () => {
  it('an object the last pass wrote and died before noting goes with a withdrawal', async () => {
    const { h } = await ready();
    const put = h.evidence.bucket.put.bind(h.evidence.bucket);
    h.evidence.bucket.put = async (key, body, options) => {
      const out = await put(key, body, options);
      return key.includes('/voice/') ? new Promise(() => undefined) : out;
    };
    // The object dies here: nothing after the write runs.
    void h.core.alarm().catch(() => undefined);
    for (let n = 0; n < 20 && recordings(h).length === 0; n += 1) await pause(1);
    expect(recordings(h)).toEqual([recordingKey(1, 1)]);
    h.evidence.bucket.put = put;
    await h.core.withdraw(AUTH);
    await alarms(h, 1);
    expect(recordings(h)).toEqual([]);
    expect(partsLeft(h)).toEqual([]);
    expect(voiceRows(h.queue.sent[0])).toMatchObject([{ r2Key: null }]);
  });

  it('a write that outlives its limit and the withdrawal is deleted when it lands', async () => {
    const { h } = await ready();
    const block = stall(h.evidence.bucket, 'put', '/voice/');
    await h.core.alarm();
    await h.core.withdraw(AUTH);
    await alarms(h, 1);
    expect(recordings(h)).toEqual([]);
    block.release();
    for (let n = 0; n < 20 && recordings(h).length === 0; n += 1) await pause(1);
    await pause(1);
    await alarms(h);
    expect(recordings(h)).toEqual([]);
    expect(h.alarm.at).toBeNull();
  });

  it('one that lands late for a recording that was put together after all stays', async () => {
    const { h } = await ready();
    const block = stall(h.evidence.bucket, 'put', '/voice/');
    await h.core.alarm();
    block.restore();
    await alarms(h, 1);
    expect(stored(h, Q1).state).toBe('complete');
    block.release();
    await pause(5);
    await alarms(h);
    expect(recordings(h)).toEqual([recordingKey(1, 1)]);
  });
});
