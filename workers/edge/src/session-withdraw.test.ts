// AT-M3b-05, edge half (specs/m3b-candidate-experience.md B-27, §3.6 `in_test`, W0-10): the candidate's own withdrawal during
// the test. Only the literal confirmation withdraws, only a running session, once; the buffer key goes, the chain says so,
// nothing is served or taken after it, and the last message is of its own kind. Synthetic data only.
import { SessionStartResM3b, SessionWithdrawnMessage } from '@trace/shared/contracts/candidate';
import { verifyChain, verifyEventLines } from '@trace/shared/session-chain';
import { describe, expect, it } from 'vitest';
import { objectText, serveNonce } from './edge.test-helpers.js';
import { evidenceKeys, MIRROR_GIVE_UP_MS } from './session-core.js';
import {
  AUTH,
  coreHarness,
  extras,
  heartbeat,
  makePackageV3,
  paste,
  postEvents,
  serveCore,
  serveHttp,
  sessionHarness,
  startCore,
  startCoreV3,
  startInput,
  suspendAlarm,
  text,
  WRITTEN,
  type CoreHarness,
} from './session.test-helpers.js';
import { INVITATION, ORG, SESSION } from './token.test-helpers.js';

const KEY = 'k'.repeat(43);
const keys = evidenceKeys(ORG, SESSION);
/** The last message the queue took, as the jobs parse it. */
const lastOf = (h: Pick<CoreHarness, 'queue'>) =>
  SessionWithdrawnMessage.parse(h.queue.sent.at(-1));

const running = async (pkg?: unknown) => {
  const h = await coreHarness(pkg);
  const start = pkg === undefined ? startCore : startCoreV3;
  const { view } = await start(h);
  await serveCore(h, pkg === undefined ? [WRITTEN] : [1, 4]);
  await h.core.bufferKey(AUTH, KEY);
  h.clock.ms += 5_000;
  const events = [paste(1, null, 3), heartbeat(2)];
  await h.core.events(AUTH, { streamId: view.streamId, events });
  h.clock.ms += 5_000;
  return { h, streamId: view.streamId };
};

describe('withdrawing during the test (B-27)', () => {
  it('ends the session: no key, no receipt, no answers; the chain and the evidence say so', async () => {
    const { h, streamId } = await running();
    await h.core.events(AUTH, { streamId, events: [text(3, WRITTEN, 0, 0, 'my own words')] });
    expect(await h.core.withdraw(AUTH)).toEqual({ ok: true });
    expect(h.kv.get('bufkey')).toBeUndefined();

    const message = lastOf(h);
    expect(message).toMatchObject({
      jobKind: 'session_withdrawn',
      state: 'withdrawn',
      withdrawnAt: new Date(h.clock.ms).toISOString(),
      lastEventSeq: 3,
      extraTimeSeconds: 0,
      accommodationApplied: false,
      photo: null,
      photoSkippedReason: 'declined',
      served: [{ position: WRITTEN, nonceSha256: expect.stringMatching(/^[0-9a-f]{64}$/) }],
    });
    expect(h.evidence.objects.has(keys.final)).toBe(false);
    expect(JSON.parse(objectText(h.evidence, keys.mirror))).toEqual(message);
    const chain = objectText(h.evidence, keys.chain).trimEnd().split('\n');
    const { chainHead: head, chainLength: length } = message.authority;
    expect(verifyChain(SESSION, chain, { head, length })).toMatchObject({ ok: true });
    expect(JSON.parse(chain.at(-1) ?? '')).toMatchObject({ kind: 'withdraw', data: {} });
    const lines = objectText(h.evidence, keys.events).trimEnd().split('\n');
    expect(verifyEventLines(chain, lines)).toBe(true);
    expect(JSON.stringify([message, chain, lines])).not.toContain('my own words');
  });

  it('a package with sections sends its rows with the draws that place them', async () => {
    const { h } = await running(makePackageV3());
    await h.core.withdraw(AUTH);
    const message = lastOf(h);
    expect(message.served.map((row) => row.position)).toEqual([1, 4]);
    expect(message.draws).toHaveLength(2);
    expect(message.poolSectionIds).toHaveLength(2);
  });

  it('a second withdrawal is answered the same and sends nothing more', async () => {
    const { h } = await running();
    await h.core.withdraw(AUTH);
    h.clock.ms += 60_000;
    expect(await h.core.withdraw(AUTH)).toEqual({ ok: true });
    expect(h.queue.sent).toHaveLength(1);
    expect(h.alarm.at).toBeNull();
  });

  it('after it every call answers withdrawn, and a new login learns the state alone', async () => {
    const { h, streamId } = await running();
    await h.core.withdraw(AUTH);
    const gone = { ok: false, error: 'withdrawn' };
    expect(await h.core.attach(AUTH)).toEqual(gone);
    expect(await h.core.item(AUTH, WRITTEN)).toEqual(gone);
    expect(await h.core.events(AUTH, { streamId, events: [heartbeat(3)] })).toEqual(gone);
    const carry = { streamId, origin: { streamId }, events: [heartbeat(3)] };
    expect(await h.core.events(AUTH, carry)).toEqual(gone);
    expect(await h.core.submit(AUTH, { streamId, finalSeq: 2 })).toEqual(gone);
    expect(await h.core.media(AUTH, 'a'.repeat(64))).toEqual(gone);
    expect(await h.core.bufferKey(AUTH, KEY)).toEqual(gone);
    const again = startInput(h.sha256, { nonce: 'session-nonce-0002-abcdef' });
    expect(await h.core.start(again)).toEqual({ ok: true, kind: 'withdrawn' });
    // Another session's token is refused as before.
    expect(await h.core.attach({ ...AUTH, nonce: 'session-nonce-0009-abcdef' })).toMatchObject({
      error: 'superseded',
    });
  });

  it('works while the queue and R2 are down: the alarm brings the message', async () => {
    const { h } = await running();
    h.queue.state.fail = 2;
    h.evidence.state.failPuts = 1;
    expect(await h.core.withdraw(AUTH)).toEqual({ ok: true });
    expect(h.queue.sent).toEqual([]);
    for (let n = 0; n < 5 && h.alarm.at !== null; n += 1) {
      h.clock.ms = h.alarm.at;
      await h.core.alarm();
    }
    expect(h.queue.sent).toHaveLength(1);
    expect(lastOf(h).mirrorSeq).toBe(2);
  });

  it('a queue down for a day ends in one operator line; the message is in R2 for the sweep', async () => {
    const { h } = await running();
    const t0 = h.clock.ms;
    h.queue.state.fail = 10_000;
    await h.core.withdraw(AUTH);
    while (h.alarm.at !== null) {
      h.clock.ms = h.alarm.at;
      await h.core.alarm();
    }
    expect(h.clock.ms).toBeGreaterThanOrEqual(t0 + MIRROR_GIVE_UP_MS);
    expect(h.lines.map((l) => (JSON.parse(l) as { event: string }).event)).toEqual([
      'session.mirror_failed',
    ]);
    expect(JSON.parse(objectText(h.evidence, keys.mirror))).toMatchObject({ state: 'withdrawn' });
  });

  it('only a running session: a submitted one is closed, a suspended one says so', async () => {
    const { h, streamId } = await running();
    await h.core.submit(AUTH, { streamId, finalSeq: 2 });
    expect(await h.core.withdraw(AUTH)).toEqual({ ok: false, error: 'closed' });
    expect(h.queue.sent[0]).toMatchObject({ state: 'submitted' });

    const s = await running();
    s.h.clock.ms = suspendAlarm(s.h.clock.ms) + 1;
    expect(await s.h.core.withdraw(AUTH)).toEqual({ ok: false, error: 'suspended' });
  });

  it('a silence, a closed page or a lost object never withdraws', async () => {
    const { h } = await running();
    while (h.alarm.at !== null) {
      h.clock.ms = h.alarm.at;
      await h.core.alarm();
    }
    expect(h.kv.get<{ state: string }>('meta')?.state).toBe('suspended_awaiting_reschedule');
    expect(h.queue.sent).toEqual([]);
  });
});

describe('POST /v1/session/withdraw', () => {
  it('needs the literal confirmation; then answers the state, twice', async () => {
    const h = await sessionHarness();
    const { token, view } = await h.startSession();
    await serveHttp(h, token, [WRITTEN]);
    for (const json of [{}, { confirm: true }, { confirm: 'yes' }, { confirm: 'withdraw', x: 1 }]) {
      expect((await h.request('POST', '/v1/session/withdraw', { token, json })).status).toBe(400);
    }
    const beat = await postEvents(h, token, view.streamId, [heartbeat(1)]);
    expect(beat.status).toBe(200);

    const calls = h.calls.length;
    for (let n = 0; n < 2; n += 1) {
      const res = await h.request('POST', '/v1/session/withdraw', {
        token,
        json: { confirm: 'withdraw' },
      });
      expect(await res.json()).toEqual({ state: 'withdrawn', pending: true });
    }
    // The session object alone: api is not asked.
    expect(h.calls).toHaveLength(calls);
    const batch = [text(2, WRITTEN, 0, 0, 'x')].map((e) => ({ ...e, n: serveNonce(WRITTEN) }));
    const late = await postEvents(h, token, view.streamId, batch);
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({ error: 'withdrawn' });
  });

  it('a new login on a withdrawn session is answered its state, and api is told of no start', async () => {
    const h = await sessionHarness();
    const { token } = await h.startSession();
    await h.request('POST', '/v1/session/withdraw', { token, json: { confirm: 'withdraw' } });
    h.clock.ms += 30_000;
    const lobby = await h.login();
    const before = h.calls.length;
    const res = await h.request('POST', '/v1/session/start', {
      token: lobby,
      json: { rulesAcknowledged: true, photo: { skippedReason: 'declined' } },
    });
    expect(SessionStartResM3b.parse(await res.json())).toEqual({ state: 'withdrawn' });
    expect(h.calls.slice(before).map((c) => c.method)).toEqual(['sessionGrant']);
    expect(h.session.sessions.get(INVITATION)?.kv.get('bufkey')).toBeUndefined();
  });

  it('says that an accommodation applied, never which (W0-19)', async () => {
    const h = await coreHarness();
    const flags = { applied: true, cameraOff: true, micMonitoringOff: true };
    await startCore(h, { extras: extras({ flags }) });
    await h.core.withdraw(AUTH);
    expect(lastOf(h).accommodationApplied).toBe(true);
    expect(JSON.stringify(h.queue.sent)).not.toMatch(/cameraOff|micMonitoring|no_camera|no_voice/);
  });
});
