/// <reference types="@cloudflare/vitest-pool-workers/types" />
// A voice answer on the real SessionDO class, its SQLite-backed storage and the local R2 bucket (the `edge-do` pool;
// specs/m3b-candidate-experience.md B-19): full-size chunks cross the object's RPC, only receipts are kept in its storage, and
// after an eviction the alarm joins the parts and deletes them. The logic is covered on fakes. Synthetic bytes only.
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { sha256HexBytes } from './encoding.js';
import { bound, sessionStub } from './real.test-helpers.js';
import { manifest, Q1, vStart, WEBM } from './session-voice.test-helpers.js';
import { AUTH, makePackageV3, startInput } from './session.test-helpers.js';
import { ORG } from './token.test-helpers.js';

const MAX = 262_144;

describe('a voice answer on the real object', () => {
  it('takes 256 KiB chunks, keeps receipts only, and the alarm puts one object together', async () => {
    const packages = env.PACKAGES;
    if (packages === undefined) throw new Error('the edge-do pool has no PACKAGES binding');
    const bytes = new TextEncoder().encode(JSON.stringify(makePackageV3()));
    const packageKey = `packages/${crypto.randomUUID()}.json`;
    await packages.put(packageKey, bytes);
    const sessionId = crypto.randomUUID();
    const name = crypto.randomUUID();
    const stub = sessionStub(name);
    const input = startInput(await sha256HexBytes(bytes), { sessionId, packageKey });
    const started = await stub.start(input);
    if (!started.ok || started.kind !== 'live') throw new Error('start refused');
    const streamId = started.view.streamId;
    const item = await stub.item(AUTH, Q1);
    if (!item.ok || !('v2' in item)) throw new Error('item refused');
    const n = item.v2.nonce;

    const chunks = [0, 1, 2].map((k) => new Uint8Array(MAX).fill(k + 1));
    chunks[0]?.set([0x1a, 0x45, 0xdf, 0xa3]);
    await stub.events(AUTH, { streamId, events: [vStart(1, Q1, { n })] });
    for (const [chunk, body] of chunks.entries()) {
      const sha256 = await sha256HexBytes(body);
      const part = { position: Q1, attempt: 1, chunk, mime: WEBM, sha256, body };
      expect(await stub.voiceChunk(AUTH, part)).toEqual({ ok: true, chunk });
    }
    await stub.events(AUTH, { streamId, events: [await manifest(2, Q1, chunks, { n })] });
    await evictDurableObject(stub);

    const again = sessionStub(name);
    const evidence = bound('EVIDENCE');
    const recording = async () =>
      (await evidence.list({ prefix: `media/${ORG}/${sessionId}/voice/` })).objects;
    // The runtime may fire the alarm itself; whoever does it, the object appears once.
    for (let k = 0; k < 100 && (await recording()).length === 0; k += 1) {
      await runDurableObjectAlarm(again);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const [found, ...rest] = await recording();
    expect(rest).toEqual([]);
    expect(found?.size).toBe(3 * MAX);
    await runDurableObjectAlarm(again);
    const parts = await evidence.list({ prefix: `voice-parts/${ORG}/${sessionId}/` });
    expect(parts.objects).toEqual([]);
    const largest = await runInDurableObject(again, (_o, state) =>
      Math.max(...[...state.storage.kv.list()].map(([, v]) => JSON.stringify(v)?.length ?? 0)),
    );
    expect(largest).toBeLessThan(50_000);
  });
});
