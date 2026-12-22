// AT-M3a-30 (specs/m3a-session-authority.md A-12, §3.6, R3 SEC2-1; E25): the buffer key escrow. The object keeps the
// first key posted (set once) and answers every post with the stored one, so a second device adopts it; start and
// attach return it beside the view (never inside it), to a live token or a tail grant only; it is deleted at finalise
// and at a suspended session's tail window end, never at a running session's carry-window end; a start or attach
// without a key tells the client to post its own; it never reaches a mirror, a log line or an R2 object.
import { describe, expect, it } from 'vitest';
import { objectText } from './edge.test-helpers.js';
import {
  AUTH,
  coreHarness,
  heartbeat,
  sessionHarness,
  startCore,
  startInput,
  type CoreHarness,
} from './session.test-helpers.js';

const S = 1000;
const MIN = 60 * S;
const KEY = 'A'.repeat(21) + '_' + 'b'.repeat(21);
const OTHER = 'Z'.repeat(43);
const nonce2 = 'session-nonce-0002-abcdef';

const stored = (h: CoreHarness) => h.kv.get<string>('bufkey');

describe('buffer key escrow (A-12, AT-M3a-30)', () => {
  it('is set once: a different key is answered with the stored one (a second device adopts it, E25)', async () => {
    const h = await coreHarness();
    await startCore(h);
    expect(await h.core.bufferKey(AUTH, KEY)).toEqual({ ok: true, key: KEY });
    h.clock.ms += 1000;
    expect(await h.core.bufferKey(AUTH, OTHER)).toEqual({ ok: true, key: KEY });
    expect(stored(h)).toBe(KEY);
  });

  it('is limited to 6 posts a minute per session, then 429 rate_limited with the wait (W1-12)', async () => {
    const h = await sessionHarness();
    const { token } = await h.startSession();
    const post = (key: string) =>
      h.request('POST', '/v1/session/buffer-key', { token, json: { key } });
    for (let k = 0; k < 6; k += 1) expect((await post(KEY)).status).toBe(200);
    h.clock.ms += 20 * S;
    const refused = await post(KEY);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: 'rate_limited' });
    expect(refused.headers.get('retry-after')).toBe('40');
    // The window ends a minute after its first post; the stored key is still the first one.
    h.clock.ms += 40 * S;
    const again = await post(OTHER);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ key: KEY });
  });

  it('start and attach carry no key until one is posted (the client then posts its own), then return it beside the view', async () => {
    const h = await coreHarness();
    const first = await h.core.start(startInput(h.sha256));
    expect(first).toMatchObject({ ok: true, kind: 'live' });
    expect(first).not.toHaveProperty('bufferKey');
    h.clock.ms += 1000;
    const plain = await h.core.attach(AUTH);
    expect(plain).not.toHaveProperty('bufferKey');
    await h.core.bufferKey(AUTH, KEY);
    h.clock.ms += 11_000;
    const attached = await h.core.attach(AUTH);
    expect(attached).toMatchObject({ ok: true, kind: 'live', bufferKey: KEY });
    if (!attached.ok) throw new Error('attach refused');
    expect(JSON.stringify(attached.view)).not.toContain(KEY);
    h.clock.ms += 1000;
    const resumed = await h.core.start(startInput(h.sha256, { nonce: nonce2 }));
    expect(resumed).toMatchObject({ ok: true, kind: 'live', bufferKey: KEY });
    // An older token (superseded) gets nothing.
    expect(await h.core.bufferKey(AUTH, KEY)).toEqual({ ok: false, error: 'superseded' });
  });

  it('is deleted at finalise; the receipt token gets closed', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await h.core.bufferKey(AUTH, KEY);
    h.clock.ms += 1000;
    expect((await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 0 })).ok).toBe(true);
    expect(stored(h)).toBeUndefined();
    expect(await h.core.bufferKey(AUTH, KEY)).toEqual({ ok: false, error: 'closed' });
  });

  it('is never deleted at a running session carry-window end (SEC2-1)', async () => {
    const h = await coreHarness();
    await startCore(h);
    await h.core.bufferKey(AUTH, KEY);
    // A 5-minute outage retires the stream (carry window 15 min); the session keeps running well past it.
    h.clock.ms += 5 * MIN;
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach refused');
    let seq = 1;
    const until = h.clock.ms + 16 * MIN;
    while (h.clock.ms < until) {
      h.clock.ms += 100 * S;
      await h.core.events(AUTH, {
        streamId: attached.view.streamId,
        events: [heartbeat(seq, seq * 100)],
      });
      seq += 1;
      if (h.alarm.at !== null && h.alarm.at <= h.clock.ms) await h.core.alarm();
    }
    expect(stored(h)).toBe(KEY);
  });

  it('never reaches a mirror, a log line or an R2 object', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await h.core.bufferKey(AUTH, KEY);
    h.clock.ms += 1000;
    await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 0 });
    const everything = JSON.stringify([
      h.queue.sent,
      h.progress,
      h.lines,
      [...h.evidence.objects.keys()].map((key) => [key, objectText(h.evidence, key)]),
    ]);
    expect(everything).not.toContain(KEY);
  });

  it('through the route: POST /v1/session/buffer-key answers the stored key; start and attach carry it beside the view', async () => {
    const h = await sessionHarness();
    const { token } = await h.startSession();
    const post = (key: string) =>
      h.request('POST', '/v1/session/buffer-key', { token, json: { key } });
    const res = await post(KEY);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ key: KEY });
    expect(await (await post(OTHER)).json()).toEqual({ key: KEY });
    expect((await post('short')).status).toBe(400);
    const attached = await h.request('POST', '/v1/session/attach', { token });
    const body = (await attached.json()) as { view: Record<string, unknown>; bufferKey?: string };
    expect(body.bufferKey).toBe(KEY);
    expect(JSON.stringify(body.view)).not.toContain(KEY);
    h.clock.ms += 31_000;
    const again = await h.startSession();
    expect(((await again.res.json()) as { bufferKey?: string }).bufferKey).toBe(KEY);
    expect(h.lines.join('\n')).not.toContain(KEY);
  });
});
