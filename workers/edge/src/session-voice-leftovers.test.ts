// What becomes of a recording that did not arrive as it should have, and of its pieces (specs/m3b-candidate-experience.md B-19,
// B-20, §3.6): parts that R2 no longer gives, a container without a length, a withdrawal in the middle of an upload or while
// a suspended session still waits, a start at the very last moment. Found by the coverage list (M3A-REV-10). Synthetic
// audio only.
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
import { describe, expect, it, vi } from 'vitest';
import { sha256HexBytes } from './encoding.js';
import { MapKv, objectText, serveNonce } from './edge.test-helpers.js';
import { evidenceKeys, GRACE_MS, MIRROR_LEASE_MS } from './session-core.js';
import { VoiceBook } from './session-voice.js';
import {
  alarms,
  partsLeft,
  Q1,
  Q2,
  recordingKey,
  recordings,
  S,
  stored,
  take,
  voicePage,
  type VoicePage,
  voiceRows,
} from './session-voice.test-helpers.js';
import { AUTH, heartbeat, suspendAlarm } from './session.test-helpers.js';
import { ORG, SESSION } from './token.test-helpers.js';

const chainKinds = (page: VoicePage): string[] =>
  objectText(page.h.evidence, evidenceKeys(ORG, SESSION).chain)
    .trimEnd()
    .split('\n')
    .map((line) => (JSON.parse(line) as { kind: string }).kind);
/** Deletes the part of `chunk` from R2, as if it had been lost there. */
const lose = (page: VoicePage, chunk: number): void => {
  const { objects } = page.h.evidence;
  const { sha256 } = stored(page.h, Q1).chunks[chunk] ?? { sha256: '-' };
  const [key, ...more] = partsLeft(page.h).filter((name) => name.includes(sha256));
  if (key === undefined || more.length > 0) throw new Error('not one part');
  objects.delete(key);
};

describe('a recording that was closed, and R2 lost some of it', () => {
  /** Three pieces, no manifest; the test was submitted, so nothing more may name them after the window. */
  const closed = async (chunks: readonly Uint8Array[]) => {
    const page = await voicePage();
    await page.start(Q1);
    page.h.clock.ms += 15 * S;
    await page.upload(Q1, chunks);
    await page.submit();
    return page;
  };

  it('what is left before the first lost piece is kept', async () => {
    const chunks = take(1, 15, 3);
    const page = await closed(chunks);
    lose(page, 1);
    await alarms(page.h, 1);
    const { evidence, queue } = page.h;
    expect(evidence.objects.get(recordingKey(1, 1))?.body).toEqual(chunks[0]);
    expect(voiceRows(queue.sent[0])).toMatchObject([
      { complete: false, failure: 'incomplete', bytes: chunks[0]?.length },
    ]);
  });

  it('without its first piece there is no recording, and the last message goes all the same', async () => {
    const page = await closed(take(1, 15, 3));
    lose(page, 0);
    await alarms(page.h, 1);
    expect(recordings(page.h)).toEqual([]);
    expect(page.h.queue.sent).toHaveLength(1);
    expect(voiceRows(page.h.queue.sent[0])).toMatchObject([
      { complete: false, failure: 'incomplete', r2Key: null, sha256: null },
    ]);
    expect(partsLeft(page.h)).toEqual([]);
    expect(page.h.alarm.at).toBeNull();
  });

  it('a length that its container does not tell is no length: never the page’s word for it', async () => {
    const bare = new Uint8Array(400).fill(0);
    bare.set([0x1a, 0x45, 0xdf, 0xa3]);
    const page = await closed([bare]);
    await alarms(page.h, 1);
    expect(voiceRows(page.h.queue.sent[0])).toMatchObject([
      { complete: false, bytes: 400, durationMs: 0, durationUnverified: true, overLength: false },
    ]);
  });
});

describe('a withdrawal while a recording is on its way (§3.6)', () => {
  /** Sends a piece; the candidate withdraws while the object hashes its body, after it let the page in. */
  const overtaken = async (page: VoicePage, body: Uint8Array) => {
    const sha256 = await sha256HexBytes(body);
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    let out: unknown;
    const spy = vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (algorithm, data) => {
      if (data.byteLength === body.length) out = await page.h.core.withdraw(AUTH);
      return digest(algorithm, data);
    });
    try {
      const chunk = await page.chunk(Q1, 0, body, { sha256 });
      expect(out).toEqual({ ok: true });
      return chunk;
    } finally {
      spy.mockRestore();
    }
  };
  const piece = (): Uint8Array => {
    const body = new Uint8Array(5_000).fill(1);
    body.set([0x1a, 0x45, 0xdf, 0xa3]);
    return body;
  };

  it('during an upload: the page hears `withdrawn`, and nothing of the piece stays', async () => {
    const page = await voicePage();
    await page.start(Q1);
    expect(await overtaken(page, piece())).toEqual({ ok: false, error: 'withdrawn' });
    await alarms(page.h);
    expect(partsLeft(page.h)).toEqual([]);
    expect(recordings(page.h)).toEqual([]);
  });

  it('during a repeat of a piece that was received: also `withdrawn`, not a receipt', async () => {
    const page = await voicePage();
    await page.start(Q1);
    expect(await page.chunk(Q1, 0, piece())).toEqual({ ok: true, chunk: 0 });
    expect(await overtaken(page, piece())).toEqual({ ok: false, error: 'withdrawn' });
  });

  it('while the alarm finds that R2 lost it: it stays as the withdrawal left it', async () => {
    const page = await voicePage();
    const chunks = take();
    await page.start(Q1);
    await page.upload(Q1, chunks);
    await page.finish(Q1, chunks);
    const { bucket } = page.h.evidence;
    const get = bucket.get.bind(bucket);
    let asked = false;
    bucket.get = async (key) => {
      if (!asked) {
        asked = true;
        expect(await page.h.core.withdraw(AUTH)).toEqual({ ok: true });
      }
      await get(key);
      return null;
    };
    await alarms(page.h);
    expect(asked).toBe(true);
    // Not `corrupt`: nobody is asked for a retake of a test that was withdrawn from.
    expect(stored(page.h, Q1)).toMatchObject({
      state: 'incomplete',
      failure: 'incomplete',
      retakeGranted: false,
      recording: null,
    });
    expect(recordings(page.h)).toEqual([]);
    expect(partsLeft(page.h)).toEqual([]);
  });

  it('on a suspended session whose window is over but whose recording is not put together: its chain still ends', async () => {
    const page = await voicePage();
    const { h } = page;
    const chunks = take();
    await page.start(Q1);
    await page.upload(Q1, chunks);
    await page.finish(Q1, chunks);
    // R2 answers no read, so the recording waits, past the suspension and its tail window.
    h.evidence.state.failGets = 1_000;
    h.clock.ms = suspendAlarm(h.clock.ms);
    await h.core.alarm();
    const windowEnd = h.kv.get<{ conn: { tailWindowEnd: number } }>('meta')?.conn.tailWindowEnd;
    h.clock.ms = (windowEnd ?? 0) + 1;
    await h.core.alarm();
    expect(h.kv.get('meta')).toMatchObject({ tailClosed: true, tailClosing: true });

    expect(await h.core.withdrawAfterEnd()).toEqual({
      ok: true,
      mirrorFollows: false,
      duringTest: false,
    });
    expect(h.kv.get('meta')).toMatchObject({ tailClosing: false });
    h.evidence.state.failGets = 0;
    await alarms(h);
    expect(chainKinds(page).slice(-2)).toEqual(['withdraw_after_end', 'tail_close']);
    expect(recordings(h)).toEqual([]);
    expect(partsLeft(h)).toEqual([]);
    expect(voiceRows(h.progress.at(-1))).toMatchObject([{ complete: false, r2Key: null }]);
    expect(h.alarm.at).toBeNull();
  });
});

describe('two alarms that overlap', () => {
  it('the slow one finds the pieces gone that the other put together: the recording stays whole', async () => {
    const page = await voicePage();
    const { h } = page;
    const chunks = take();
    await page.start(Q1);
    await page.upload(Q1, chunks);
    await page.finish(Q1, chunks);
    const { bucket } = h.evidence;
    const get = bucket.get.bind(bucket);
    let release = () => undefined as void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let slow = true;
    bucket.get = async (key) => {
      if (slow) await gate;
      return get(key);
    };
    const first = h.core.alarm();
    await expect.poll(() => bucket.get !== get && h.alarm.at !== null).toBe(true);
    slow = false;
    // Its lease is over: the runtime fires the alarm that was armed for that.
    h.clock.ms += MIRROR_LEASE_MS + 1;
    await alarms(h);
    expect(stored(h, Q1)).toMatchObject({ state: 'complete', failure: null });
    expect(partsLeft(h)).toEqual([]);

    release();
    await first;
    await alarms(h);
    expect(stored(h, Q1)).toMatchObject({ state: 'complete', failure: null, retakeGranted: false });
    expect(recordings(h)).toEqual([recordingKey(1, 1)]);
  });
});

describe('events about a recording that cannot be', () => {
  const event = (page: VoicePage, item: number, over: object) =>
    ({ seq: page.next(), t: page.seq * 100, item, ...over }) as ClientEventV3;

  it('a skip or a failure of a question that was not served is acknowledged and kept nowhere', async () => {
    const page = await voicePage();
    const { kv } = page.h;
    const before = [...kv.list({ prefix: 'ev:' })].length;
    const n = serveNonce(Q2);
    await page.must(
      event(page, Q2, { kind: 'voice.skip', n, reason: 'mic_unavailable' }),
      event(page, Q2, { kind: 'voice.fail', attempt: 1, reason: 'track_ended' }),
      event(page, Q1, { kind: 'voice.fail', attempt: 2, reason: 'track_ended' }),
    );
    expect([...kv.list({ prefix: 'ev:' })]).toHaveLength(before);
    expect([...kv.list({ prefix: 'voice:' })].map(([key]) => key)).toHaveLength(1);
    expect(await page.serve(Q2)).toMatchObject({ attempt: 1 });
  });

  it('a start in the last moment a save is taken has no time left to record: it is no recording', async () => {
    for (const [early, state] of [
      [1, 'open'],
      [0, 'served'],
    ] as const) {
      const page = await voicePage();
      const { h } = page;
      const deadline = h.kv.get<{ deadlineAt: number }>('meta')?.deadlineAt ?? 0;
      await page.wait(deadline - h.clock.ms);
      // The stamps are the page's own time, so that the start says when it was made (M3B-REV-1).
      await page.must(heartbeat(page.next(), h.clock.ms));
      h.clock.ms = deadline + GRACE_MS - early;
      await page.start(Q1, { t: h.clock.ms });
      expect(stored(h, Q1)).toMatchObject({ state, allowedMs: early });
    }
  });
});

describe('the deletion list', () => {
  it('a key that came while R2 deleted the others stays on it', () => {
    const book = new VoiceBook(new MapKv());
    book.discard('004:1', ['a', 'b']);
    const [batch] = book.trash();
    book.discard('004:1', ['b', 'c']);
    book.deleted('004:1', batch?.keys ?? []);
    expect(book.trash()).toEqual([{ name: '004:1', keys: ['c'] }]);
    book.deleted('004:1', ['c']);
    expect(book.trash()).toEqual([]);
  });
});
