// AT-M3a-08, edge half (specs/m3a-session-authority.md A-10, §3.5): the SessionDO links one chain entry per stored
// batch and per server transition, in the transaction that stores it. The written `chain.ndjson` verifies, its head
// and length are the mirror's, every `events.ndjson` line is the leaf its batch holds, an answer's leaf names the
// serve nonce by its hash only and is salted from a key that never leaves the object (FX-5), a thinned heartbeat or a resend stores no leaf, and a transition whose data the
// contract refuses (an address, a device field) is never stored.
import { canonicalJson } from '@trace/shared/canonical-json';
import { SessionMirrorMessage } from '@trace/shared/contracts/candidate';
import { eventLeaf, verifyChain, verifyEventLines } from '@trace/shared/session-chain';
import { sha256HexSync } from '@trace/shared/sha256-sync';
import { describe, expect, it } from 'vitest';
import { LEAF_KEY, MapKv, objectText, serveNonce } from './edge.test-helpers.js';
import { chainNdjson, chainStart, linkTransition } from './session-chain-do.js';
import { evidenceKeys } from './session-core.js';
import type { StoredEvent } from './session-evidence.js';
import {
  AUTH,
  coreHarness,
  fireDue,
  heartbeat,
  makePackage,
  paste,
  serveCore,
  startCore,
  startInput,
  text,
  WRITTEN,
  type CoreHarness,
} from './session.test-helpers.js';
import { ORG, SESSION } from './token.test-helpers.js';

const KEYS = evidenceKeys(ORG, SESSION);
const lines = (body: string) => body.split('\n').filter((l) => l !== '');
const entries = (h: CoreHarness) =>
  [...h.kv.list<string>({ prefix: 'chain:' })].map(
    ([, line]) =>
      JSON.parse(line) as { n: number; kind: string; leaves?: string[]; streamId?: string },
  );
const chainMeta = (h: CoreHarness) =>
  h.kv.get<{ chain: { head: string; length: number } }>('meta')?.chain;

describe('the chain in the object (A-10, §3.5)', () => {
  it('one link per stored batch and per transition; resends and thinned heartbeats add none', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    expect(entries(h).map((e) => e.kind)).toEqual(['start']);
    await serveCore(h, [WRITTEN]);
    h.clock.ms += 1000;
    await h.core.events(AUTH, {
      streamId: view.streamId,
      events: [text(1, WRITTEN, 0, 0, 'hi'), paste(2, WRITTEN, 2)],
    });
    h.clock.ms += 1000;
    // A pure resend stores nothing and links nothing.
    await h.core.events(AUTH, { streamId: view.streamId, events: [text(1, WRITTEN, 0, 0, 'hi')] });
    expect(entries(h).map((e) => e.kind)).toEqual(['start', 'batch']);
    // 20 heartbeats at once: 12 stored and linked as one batch of 12 leaves, 8 thinned (no leaf, no gseq).
    h.clock.ms += 1000;
    await h.core.events(AUTH, {
      streamId: view.streamId,
      events: Array.from({ length: 20 }, (_v, i) => heartbeat(3 + i, 300 + i * 100)),
    });
    const batches = entries(h).filter((e) => e.kind === 'batch');
    expect(batches.map((b) => b.leaves?.length)).toEqual([2, 12]);
    h.clock.ms += 1000;
    await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 22 });
    expect(entries(h).map((e) => e.kind)).toEqual(['start', 'batch', 'batch', 'finalise']);
    expect(entries(h).map((e) => e.n)).toEqual([1, 2, 3, 4]);
  });

  it('chain.ndjson verifies against the mirror head and length; events.ndjson lines are their batch leaves', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await serveCore(h, [WRITTEN]);
    h.clock.ms += 1000;
    await h.core.events(AUTH, {
      streamId: view.streamId,
      events: [heartbeat(1), text(2, WRITTEN, 0, 0, 'answer'), paste(3, WRITTEN, 6)],
    });
    h.clock.ms += 1000;
    await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 3 });
    const message = SessionMirrorMessage.parse(h.queue.sent[0]);
    const chain = lines(objectText(h.evidence, KEYS.chain));
    const authority = message.authority;
    if (authority === undefined) throw new Error('no authority');
    expect(
      verifyChain(SESSION, chain, { head: authority.chainHead, length: authority.chainLength }),
    ).toEqual({
      ok: true,
      head: authority.chainHead,
      length: 3,
    });
    expect(chainMeta(h)).toEqual({ head: authority.chainHead, length: 3 });
    expect(verifyEventLines(chain, lines(objectText(h.evidence, KEYS.events)))).toBe(true);
    // Any edit, drop or reorder fails.
    expect(verifyChain(SESSION, [chain[1] ?? '', chain[0] ?? '', chain[2] ?? '']).ok).toBe(false);
    expect(verifyChain(SESSION, chain.slice(1)).ok).toBe(false);
    expect(
      verifyChain(SESSION, chain.slice(0, 2), { head: authority.chainHead, length: 3 }).ok,
    ).toBe(false);
    // No answer text in the chain or the events file.
    expect(objectText(h.evidence, KEYS.chain)).not.toContain('answer');
  });

  it('an answer leaf is salted and names the serve nonce by its sha256 only (SEC-11, FX-5)', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    const served = await h.core.item(AUTH, WRITTEN);
    if (!served.ok || !('item' in served) || served.item.nonce === undefined)
      throw new Error('no nonce');
    const n = served.item.nonce;
    h.clock.ms += 1000;
    await h.core.events(AUTH, {
      streamId: view.streamId,
      events: [{ seq: 1, t: 100, kind: 'answer.text', item: WRITTEN, p: 0, d: 0, i: 'x', n }],
    });
    const stored = [...h.kv.list<StoredEvent>({ prefix: 'ev:' })].map(([, e]) => e);
    const [batch] = entries(h).filter((e) => e.kind === 'batch');
    expect(batch?.leaves).toEqual([eventLeaf(stored[0] as StoredEvent, LEAF_KEY)]);
    // The leaf text, by hand: the event made flat, with `n` replaced by its sha256 and the salt of its gseq.
    expect(batch?.leaves?.[0]).toBe(
      sha256HexSync(
        canonicalJson({
          gseq: 1,
          streamId: view.streamId,
          tServer: new Date(h.clock.ms).toISOString(),
          seq: 1,
          t: 100,
          kind: 'answer.text',
          item: WRITTEN,
          p: 0,
          d: 0,
          i: 'x',
          nSha256: sha256HexSync(n),
          salt: sha256HexSync(`${LEAF_KEY}\n1`),
        }),
      ),
    );
    expect(chainNdjson(h.kv)).not.toContain(n);
  });

  it('the leaf key is made once, at the start, and every batch of the session uses it (FX-5)', async () => {
    let made = 0;
    const h = await coreHarness(makePackage(), serveNonce, () => {
      made += 1;
      return String(made).padStart(64, '0');
    });
    await startCore(h);
    const key = h.kv.get<string>('leafkey') ?? '';
    expect([made, key]).toEqual([1, '1'.padStart(64, '0')]);
    await serveCore(h, [WRITTEN]);
    const again = { nonce: 'session-nonce-0002-abcdef', orgId: ORG };
    const { view } = await startCore(h, { nonce: again.nonce });
    for (const seq of [1, 2]) {
      h.clock.ms += 1000;
      expect(
        await h.core.events(again, {
          streamId: view.streamId,
          events: [text(seq, WRITTEN, seq - 1, 0, 'x')],
        }),
      ).toMatchObject({ ok: true });
    }
    h.clock.ms += 1000;
    await h.core.submit(again, { streamId: view.streamId, finalSeq: 2 });
    const stored = [...h.kv.list<StoredEvent>({ prefix: 'ev:' })].map(([, e]) => e);
    expect(entries(h).flatMap((e) => e.leaves ?? [])).toEqual(stored.map((e) => eventLeaf(e, key)));
    // Kept with the events it opens, after the session has ended too.
    expect(h.kv.get('leafkey')).toBe(key);
    expect(made).toBe(1);
  });

  it('neither the leaf key nor a salt is in any answer, message, file, chain line or log line (FX-5)', async () => {
    for (const suspended of [false, true]) {
      const h = await coreHarness();
      const answers: unknown[] = [await h.core.start(startInput(h.sha256))];
      await fireDue(h);
      const stream = h.kv.get<{ activeStreamId: string }>('meta')?.activeStreamId ?? '';
      answers.push(await h.core.item(AUTH, WRITTEN));
      answers.push(await h.core.bufferKey(AUTH, 'K'.repeat(43)));
      const events = [text(1, WRITTEN, 0, 0, 'x'), paste(2, WRITTEN, 1)];
      answers.push(await h.core.events(AUTH, { streamId: stream, events }));
      if (suspended) {
        h.clock.ms = h.alarm.at ?? 0;
        await h.core.alarm();
        const origin = { streamId: stream };
        const tail = { streamId: stream, origin, events: [text(3, WRITTEN, 1, 0, 'y')] };
        answers.push(await h.core.events(AUTH, tail));
        await fireDue(h);
      } else {
        // The queue refuses the final mirror for a day, so the object writes its one log line too.
        h.queue.queue.send = () => Promise.reject(new Error('queue unavailable'));
        answers.push(await h.core.submit(AUTH, { streamId: stream, finalSeq: 2 }));
        for (let fired = 0; h.alarm.at !== null && fired < 1000; fired += 1) {
          h.clock.ms = h.alarm.at;
          await h.core.alarm();
        }
        expect(h.lines).toHaveLength(1);
      }
      answers.push(await h.core.attach(AUTH), await h.core.start(startInput(h.sha256)));
      expect(answers.map((a) => (a as { ok: boolean }).ok)).not.toContain(false);
      const files = [...h.evidence.objects.keys()].map((key) => objectText(h.evidence, key));
      expect(files.length).toBeGreaterThanOrEqual(3);
      const rest = [...h.kv.map.entries()].filter(([key]) => key !== 'leafkey');
      const out = JSON.stringify([answers, h.queue.sent, h.progress, files, h.lines, rest]);
      expect(h.kv.get('leafkey')).toBe(LEAF_KEY);
      expect(out).not.toContain(LEAF_KEY);
      for (let gseq = 1; gseq <= 3; gseq += 1) {
        expect(out).not.toContain(sha256HexSync(`${LEAF_KEY}\n${gseq}`));
      }
    }
  });

  it('a transition whose data names an address or a device field throws, and nothing is stored', () => {
    const kv = new MapKv();
    const chain = chainStart(SESSION);
    for (const key of ['ip', 'ua', 'userAgent', 'cf']) {
      expect(() =>
        linkTransition(kv, chain, 'relogin', Date.UTC(2026, 9, 18), { [key]: 1 } as never),
      ).toThrow();
    }
    expect(() =>
      linkTransition(kv, chain, 'relogin', Date.UTC(2026, 9, 18), {
        reloginCount: 'free text' as never,
      }),
    ).toThrow();
    expect(kv.map.size).toBe(0);
    expect(
      linkTransition(kv, chain, 'relogin', Date.UTC(2026, 9, 18), { reloginCount: 1 }),
    ).toMatchObject({
      length: 1,
    });
  });
});
