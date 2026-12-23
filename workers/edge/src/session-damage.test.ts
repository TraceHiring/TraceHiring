// The session object's checks on its own storage, and small rules at their edges (specs/d1-demo-slice.md §4.4; plan gate G12).
// A part that is missing or does not fit makes the one request fail: it never becomes another question, an answer key, a
// refusal of the candidate's work or a session that cannot end. Found by the coverage list (M3A-REV-10). Synthetic data only.
import type { FinalAnswers } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import { objectText, type MapKv } from './edge.test-helpers.js';
import { sha256Hex } from './encoding.js';
import { initialConn, MAX_RECORDED, policyOf, withTail } from './session-connectivity.js';
import { evidenceKeys } from './session-core.js';
import { K2, type StoredDraw } from './session-core-v2.js';
import {
  applyAnswer,
  computeCoverage,
  DEFAULT_MAX_CHARS,
  type EventBody,
  type StoredEvent,
} from './session-evidence.js';
import { corrected, notePage, shown } from './session-notes.test-helpers.js';
import {
  AUTH,
  choice,
  coreHarness,
  makePackageV2,
  MCQ,
  serveCore,
  startCore,
  startCoreV2,
} from './session.test-helpers.js';
import { within } from './session-timeout.js';
import { parsePublicJwks, verifyCandidateToken } from './token.js';
import { lobbyClaims, makeKey, ORG, publicVar, SESSION, signToken } from './token.test-helpers.js';

describe('a part of a stored test that is missing or does not fit', () => {
  const draw = (kv: MapKv): StoredDraw => {
    const found = kv.get<StoredDraw>(K2.draw(0));
    if (found === undefined) throw new Error('no draw');
    return found;
  };
  /** The key of the item the first position was drawn. */
  const drawnItem = (kv: MapKv) => K2.item(0, draw(kv).itemIndex[0] ?? -1);
  type Damage = (kv: MapKv) => void;
  it.each<[string, string, Damage]>([
    ['the header', 'session_package_missing', (kv) => kv.delete(K2.header)],
    ['the question', 'session_package_missing', (kv) => kv.delete(drawnItem(kv))],
    [
      'a variant of the question',
      'session_package_missing',
      (kv) => {
        // The question says that it has a part of variants more than there is.
        const key = drawnItem(kv);
        kv.put(key, { ...kv.get<{ vparts: number }>(key), vparts: 2 });
      },
    ],
    [
      'the draw’s first question',
      'session_draw_missing',
      (kv) => {
        kv.put(K2.draw(0), { ...draw(kv), items: [], itemIndex: [] });
      },
    ],
    [
      'an option that was drawn',
      'session_draw_invalid',
      (kv) => {
        const { items, ...rest } = draw(kv);
        kv.put(K2.draw(0), {
          ...rest,
          items: items.map((item) => ({ ...item, optionOrder: ['a', 'b', 'c', 'gone'] })),
        });
      },
    ],
    [
      'the seed of a section that opens',
      'session_seed_missing',
      (kv) => {
        kv.delete(K2.seeds);
        kv.delete(K2.draw(0));
      },
    ],
  ])('%s: the request fails, and nothing is served', async (_what, error, damage) => {
    const h = await coreHarness(makePackageV2());
    await startCoreV2(h);
    damage(h.kv);
    await expect(h.core.item(AUTH, 1)).rejects.toThrow(error);
    expect(h.kv.get('served')).toBeUndefined();
  });

  it('the test ends all the same: the receipt comes, and the message waits for its next try', async () => {
    const h = await coreHarness(makePackageV2());
    const { view } = await startCoreV2(h);
    await serveCore(h, [1]);
    h.kv.put(K2.draw(0), { ...draw(h.kv), items: [], itemIndex: [] });
    const out = await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 0 });
    expect(out).toMatchObject({ ok: true });
    expect(h.queue.sent).toEqual([]);
    expect(h.kv.get('meta')).toMatchObject({
      state: 'submitted',
      mirror: { state: 'pending', attempts: 1 },
    });
    expect(h.alarm.at).toBe(h.clock.ms + 5_000);
  });
});

describe('answers at their edges (§4.4)', () => {
  const written = { kind: 'written' as const };
  const typed = (i: string) =>
    ({ kind: 'answer.text', item: 2, p: 0, d: 0, i, n: 'n' }) satisfies EventBody;

  it('a question that names no length takes the usual one, and no more', () => {
    const most = 'x'.repeat(DEFAULT_MAX_CHARS);
    expect(applyAnswer(undefined, typed(most), written, 1)).toMatchObject({ text: most });
    expect(applyAnswer(undefined, typed(`${most}x`), written, 1)).toBeNull();
  });

  it('an option of a question that has none is no answer; clearing the choice is', () => {
    const pick = (option: string | null) =>
      ({ kind: 'answer.choice', item: 1, option, n: 'n' }) satisfies EventBody;
    expect(applyAnswer(undefined, pick('a'), { kind: 'mcq' }, 1)).toBeNull();
    expect(applyAnswer(undefined, pick(null), { kind: 'mcq' }, 1)).toMatchObject({ choice: null });
  });

  it('a choice that was taken back is in final.json as none, with the hash of nothing', async () => {
    const h = await coreHarness();
    const { view } = await startCore(h);
    await serveCore(h, [MCQ]);
    const events = [choice(1, MCQ, 'a'), choice(2, MCQ, null)];
    await h.core.events(AUTH, { streamId: view.streamId, events });
    await h.core.submit(AUTH, { streamId: view.streamId, finalSeq: 2 });
    const file = JSON.parse(
      objectText(h.evidence, evidenceKeys(ORG, SESSION).final),
    ) as FinalAnswers;
    expect(file.answers).toEqual([
      { position: MCQ, kind: 'choice', choice: null, sha256: await sha256Hex(''), finalSeq: 2 },
    ]);
  });

  it('a hidden tab of no length, or from before the start, covers no time', () => {
    const at = (tServer: number, ms: number): StoredEvent => ({
      ...{ gseq: 1, streamId: 's', seq: 1, t: 0, tServer },
      body: { kind: 'signal', sig: 'tab_hidden', item: null, ms },
    });
    const covered = (event: StoredEvent) => computeCoverage(100_000, 200_000, [event]).coveredMs;
    expect(covered(at(100_000, 5_000))).toBe(10_000); // the window the signal came in, no more
    expect(covered(at(90_000, 5_000))).toBe(0);
    expect(covered(at(130_000, 0))).toBe(10_000);
    expect(covered(at(130_000, 30_000))).toBe(40_000);
  });
});

describe('the reminders (B-26)', () => {
  it('the end of one is noted on that one only', async () => {
    const page = await notePage();
    await page.must(shown(page.next(), 1), shown(page.next(), 2));
    page.h.clock.ms += 5_000;
    await page.must(corrected(page.next(), 2));
    expect(page.h.kv.get('notes')).toMatchObject({
      nudges: [{ endedAt: null }, { endedAt: page.h.clock.ms }],
    });
  });
});

describe('what is recorded of outages (§3.2)', () => {
  it('the first 50 are kept, and the count goes on elsewhere', () => {
    let conn = initialConn(policyOf('conn-v1'), 0);
    const tail = (events: number) => ({ streamId: 's', events, delaySeconds: 1 });
    for (let n = 1; n <= MAX_RECORDED + 5; n += 1) conn = withTail(conn, tail(n));
    expect(conn.tails).toHaveLength(MAX_RECORDED);
    expect(conn.tails.at(-1)).toEqual(tail(MAX_RECORDED));
  });
});

describe('a call that leaves the object (D1-SEC-8)', () => {
  it('that fails after its time is over is not heard of again, and calls nothing', async () => {
    let fail: (reason: unknown) => void = () => undefined;
    const late: string[] = [];
    const call = new Promise<never>((_resolve, reject) => {
      fail = reject;
    });
    await expect(within(1, call, () => late.push('late'))).rejects.toThrow('call_timed_out');
    fail(new Error('too late'));
    await call.catch(() => undefined);
    expect(late).toEqual([]);
  });

  it('that fails with something that is no error still fails with one', async () => {
    const odd = Promise.resolve().then(() => {
      throw 'text';
    });
    await expect(within(1_000, odd)).rejects.toThrow('call_failed');
  });
});

describe('a public key that has the right form and is no key', () => {
  it('is refused like every other bad one', async () => {
    const good = await makeKey();
    // A point that is not on the curve.
    const bad = { ...good, publicJwk: { ...good.publicJwk, y: String(good.publicJwk.x) } };
    await expect(parsePublicJwks(publicVar(bad))).rejects.toThrow('verify_keys_invalid');
    expect((await parsePublicJwks(publicVar(good))).size).toBe(1);
  });
});

describe('a signature that is no base64url', () => {
  it('is refused like a wrong one', async () => {
    const key = await makeKey();
    const now = 1_790_000_000;
    const env = { CANDIDATE_TOKEN_PUBLIC_JWK: publicVar(key) } as Env;
    const token = await signToken(key, lobbyClaims(now));
    await expect(verifyCandidateToken(token, env, 'lobby', now)).resolves.toBeDefined();
    const [head, claims] = token.split('.');
    for (const signature of ['a', 'a+/=', '%%%%']) {
      const forged = `${String(head)}.${String(claims)}.${signature}`;
      await expect(verifyCandidateToken(forged, env, 'lobby', now)).rejects.toMatchObject({
        code: 'token_invalid',
      });
    }
  });
});
