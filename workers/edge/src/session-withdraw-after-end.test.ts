// AT-M3b-36, edge half (specs/m3b-candidate-experience.md §3.6 `after_end`, L8, SEC2-2): a withdrawal after the test. The state
// does not change; the final mirror carries the time when it is still to be built, else the caller is told that nothing
// will; a suspended session's tail window closes at once. The voice half is in session-settle.test.ts. Synthetic data only.
import { SessionMirrorMessage } from '@trace/shared/contracts/candidate';
import { verifyChain } from '@trace/shared/session-chain';
import { describe, expect, it } from 'vitest';
import { objectText } from './edge.test-helpers.js';
import { evidenceKeys } from './session-core.js';
import {
  AUTH,
  coreHarness,
  fireDue,
  heartbeat,
  startCore,
  startInput,
  suspendAlarm,
} from './session.test-helpers.js';
import { ORG, SESSION } from './token.test-helpers.js';

const KEY = 'k'.repeat(43);
const iso = (ms: number) => new Date(ms).toISOString();

const started = async () => {
  const h = await coreHarness();
  const { view } = await startCore(h);
  await h.core.bufferKey(AUTH, KEY);
  return { h, streamId: view.streamId };
};

describe('withdrawAfterEnd (§3.6)', () => {
  it('refuses a running session and an object without one', async () => {
    const { h } = await started();
    expect(await h.core.withdrawAfterEnd()).toEqual({ ok: false, error: 'conflict' });
    const empty = await coreHarness();
    expect(await empty.core.withdrawAfterEnd()).toEqual({ ok: false, error: 'conflict' });
  });

  it('after the final mirror nothing will carry it, and the message stays what was sent', async () => {
    const { h, streamId } = await started();
    await h.core.submit(AUTH, { streamId, finalSeq: 0 });
    for (let n = 0; n < 2; n += 1) {
      expect(await h.core.withdrawAfterEnd()).toEqual({
        ok: true,
        mirrorFollows: false,
        duringTest: false,
      });
    }
    expect(h.queue.sent).toHaveLength(1);
    expect(h.queue.sent[0]).not.toHaveProperty('withdrawnAfterEndAt');
    // The state is no outcome and does not change: the receipt is still the answer.
    const again = await h.core.start(startInput(h.sha256));
    expect(again).toMatchObject({ kind: 'submitted' });
  });

  it.each([
    ['the message was built, and never sent', false],
    ['the message was never built', true],
  ])('after the last message failed for good nothing will carry it: %s', async (_name, unbuilt) => {
    const { h, streamId } = await started();
    const list = h.kv.list.bind(h.kv);
    const failBuild = () => {
      h.kv.list = (options) => {
        if (options.prefix === 'chain:') throw new Error('down');
        return list(options);
      };
    };
    h.queue.state.fail = 10_000;
    failBuild();
    await h.core.submit(AUTH, { streamId, finalSeq: 0 });
    h.kv.list = list;
    // While it is still tried, the message will carry it.
    const follows = { ok: true, mirrorFollows: true, duringTest: false };
    expect(await h.core.withdrawAfterEnd()).toEqual(follows);
    if (unbuilt) failBuild();
    while (h.alarm.at !== null) {
      h.clock.ms = Math.max(h.clock.ms, h.alarm.at);
      await h.core.alarm();
    }
    expect(h.kv.get<{ mirror: { state: string } }>('meta')?.mirror.state).toBe('failed');
    expect(h.kv.get('mirror') === undefined).toBe(unbuilt);
    expect(await h.core.withdrawAfterEnd()).toEqual({ ...follows, mirrorFollows: false });
    expect(h.queue.sent).toEqual([]);
  });

  it('while R2 is slow: a withdrawal during the first attempt is in the message that is built then', async () => {
    const { h, streamId } = await started();
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    let during: unknown;
    let armed = false;
    // The hash of the evidence is the last wait before the message is built.
    crypto.subtle.digest = (async (name: string, data: ArrayBuffer) => {
      if (armed && during === undefined) {
        during = 'asked';
        during = await h.core.withdrawAfterEnd();
      }
      const out = await digest(name, data);
      if (h.kv.get<{ state: string }>('meta')?.state === 'submitted') armed = true;
      return out;
    }) as typeof crypto.subtle.digest;
    try {
      await h.core.submit(AUTH, { streamId, finalSeq: 0 });
    } finally {
      crypto.subtle.digest = digest;
    }
    await fireDue(h);
    expect(during).toEqual({ ok: true, mirrorFollows: true, duringTest: false });
    expect(SessionMirrorMessage.parse(h.queue.sent[0])).toMatchObject({
      state: 'submitted',
      withdrawnAfterEndAt: iso(h.clock.ms),
    });
  });

  it('a suspended session closes its tail at once: no key, no carry, a last message with the chain', async () => {
    const { h, streamId } = await started();
    h.clock.ms = suspendAlarm(h.clock.ms) + 1;
    expect(await h.core.withdrawAfterEnd()).toEqual({
      ok: true,
      mirrorFollows: false,
      duringTest: false,
    });
    expect(h.kv.get('bufkey')).toBeUndefined();
    const carry = { streamId, origin: { streamId }, events: [heartbeat(1)] };
    expect(await h.core.events(AUTH, carry)).toEqual({ ok: false, error: 'suspended' });
    expect(await h.core.start(startInput(h.sha256))).toMatchObject({
      kind: 'suspended',
      tail: false,
    });
    await fireDue(h);
    const last = h.progress.at(-1);
    expect(last).toMatchObject({ kind: 'tail', state: 'suspended_awaiting_reschedule' });
    const chain = objectText(h.evidence, evidenceKeys(ORG, SESSION).chain).trimEnd().split('\n');
    const head = last?.authority.chainHead ?? '';
    expect(verifyChain(SESSION, chain, { head, length: chain.length })).toMatchObject({ ok: true });
    expect(chain.slice(-2).map((l) => (JSON.parse(l) as { kind: string }).kind)).toEqual([
      'withdraw_after_end',
      'tail_close',
    ]);
    // Again, much later: nothing more happens.
    h.clock.ms += 86_400_000;
    expect(await h.core.withdrawAfterEnd()).toEqual({
      ok: true,
      mirrorFollows: false,
      duringTest: false,
    });
    expect(h.alarm.at).toBeNull();
  });
});
