// AT-M3a-09, Wave 1 half (specs/m3a-session-authority.md A-11, §1.8 W1-1; E13): the serve nonce. One per position,
// made at the first serve and the same on every later serve; an answer whose `n` is not its position's nonce is
// acknowledged as refused and counted (context only, rule 3); an answer without `n` is still accepted until C4 makes
// `n` required (W1-1; the "missing n -> 400" half and E12 land with C4); the raw nonce never reaches a mirror, a log
// line or an R2 object, and the mirror carries its sha256.
import { describe, expect, it } from 'vitest';
import { sha256Hex } from './encoding.js';
import { objectText } from './edge.test-helpers.js';
import type { ItemResult } from './session-core.js';
import {
  AUTH,
  coreHarness,
  counterNonces,
  makePackageV2,
  MCQ,
  startCore,
  startCoreV2,
  SHORT,
  WRITTEN,
  type CoreHarness,
} from './session.test-helpers.js';

const nonceOf = (out: ItemResult): string => {
  if (!out.ok) throw new Error(`item refused: ${out.error}`);
  const nonce = 'item' in out ? out.item.nonce : out.v2.nonce;
  if (nonce === undefined) throw new Error('no nonce');
  return nonce;
};
const mismatches = (h: CoreHarness) =>
  h.kv.get<{ conn: { nonceMismatches: number } }>('meta')?.conn.nonceMismatches;
const answerText = (h: CoreHarness) => h.kv.get<{ text: string }>(`ans:${WRITTEN}`)?.text;

const edit = (seq: number, i: string, n?: string) => ({
  seq,
  t: seq * 100,
  kind: 'answer.text' as const,
  item: WRITTEN,
  p: 0,
  d: 0,
  i,
  ...(n === undefined ? {} : { n }),
});

describe('the serve nonce (A-11)', () => {
  it('is made at the first serve, the same on every later serve, different per position', async () => {
    const h = await coreHarness(undefined, counterNonces());
    await startCore(h);
    const first = nonceOf(await h.core.item(AUTH, WRITTEN));
    h.clock.ms += 1000;
    expect(nonceOf(await h.core.item(AUTH, WRITTEN))).toBe(first);
    expect(nonceOf(await h.core.item(AUTH, MCQ))).not.toBe(first);
    expect(first).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('a package v2 serve carries it too', async () => {
    const h = await coreHarness(makePackageV2(), counterNonces());
    await startCoreV2(h);
    expect(nonceOf(await h.core.item(AUTH, 1))).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('E13: an answer with a wrong n is acknowledged as refused, counted and never applied', async () => {
    const h = await coreHarness(undefined, counterNonces());
    const { view } = await startCore(h);
    const n = nonceOf(await h.core.item(AUTH, WRITTEN));
    nonceOf(await h.core.item(AUTH, SHORT));
    h.clock.ms += 1000;
    const wrong = nonceOf(await h.core.item(AUTH, SHORT));
    const out = await h.core.events(AUTH, {
      streamId: view.streamId,
      events: [edit(1, 'right', n), edit(2, 'wrong', wrong)],
    });
    expect(out).toMatchObject({ ok: true, ackSeq: 2, refusedSeqs: [2] });
    expect(answerText(h)).toBe('right');
    expect(mismatches(h)).toBe(1);
  });

  it('W1: an answer without n is accepted until C4', async () => {
    const h = await coreHarness(undefined, counterNonces());
    const { view } = await startCore(h);
    nonceOf(await h.core.item(AUTH, WRITTEN));
    h.clock.ms += 1000;
    const out = await h.core.events(AUTH, {
      streamId: view.streamId,
      events: [edit(1, 'no nonce')],
    });
    expect(out).toMatchObject({ ok: true, ackSeq: 1 });
    expect(out).not.toHaveProperty('refusedSeqs');
    expect(answerText(h)).toBe('no nonce');
    expect(mismatches(h)).toBe(0);
  });

  it('never reaches a mirror, a log line or an R2 object; the mirror carries its sha256', async () => {
    const h = await coreHarness(undefined, counterNonces());
    const { view } = await startCore(h);
    const n = nonceOf(await h.core.item(AUTH, WRITTEN));
    const m = nonceOf(await h.core.item(AUTH, MCQ));
    h.clock.ms += 1000;
    await h.core.events(AUTH, { streamId: view.streamId, events: [edit(1, 'x', n)] });
    h.clock.ms += 1000;
    expect((await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 1 })).ok).toBe(true);

    const everything = JSON.stringify([
      h.queue.sent,
      h.progress,
      h.lines,
      [...h.evidence.objects.keys()].map((key) => [key, objectText(h.evidence, key)]),
    ]);
    expect(everything).not.toContain(n);
    expect(everything).not.toContain(m);
    const served = (h.queue.sent[0] as { served: { position: number; nonceSha256?: string }[] })
      .served;
    expect(served).toEqual([
      expect.objectContaining({ position: MCQ, nonceSha256: await sha256Hex(m) }),
      expect.objectContaining({ position: WRITTEN, nonceSha256: await sha256Hex(n) }),
    ]);
  });
});
