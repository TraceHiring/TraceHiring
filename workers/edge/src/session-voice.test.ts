// AT-M3b-15 (specs/m3b-candidate-experience.md B-16, B-19, §7.3, W0-17, W0-20): the chunk protocol of a voice answer. Which
// attempt takes a chunk, how large and how many, one body per index, R2 before the receipt, the manifest that binds the
// chunks, the assembled object with its hash and length, and what the session refuses once it is over. Synthetic audio.
import { VoiceChunkRes } from '@trace/shared/contracts/m3b';
import { SessionMirrorMessage, type ClientEventV3 } from '@trace/shared/contracts/candidate';
import { CONNECTIVITY_POLICY_V1 } from '@trace/shared/connectivity-policy';
import { VOICE_POLICY_V1, voiceChunksMax } from '@trace/shared/voice-policy';
import { describe, expect, it } from 'vitest';
import { sha256HexBytes } from './encoding.js';
import { objectText, serveNonce } from './edge.test-helpers.js';
import { evidenceKeys } from './session-core.js';
import {
  alarms,
  manifest,
  partsLeft,
  Q1,
  Q2,
  recordingKey,
  recordings,
  S,
  stored,
  take,
  VoicePage,
  voicePage,
  voiceRows,
  vStart,
  WEBM,
} from './session-voice.test-helpers.js';
import {
  AUTH,
  coreHarness,
  extras,
  finish,
  heartbeat,
  liveView,
  makePackageV3,
  OTHER_VOICE,
  POOL,
  SECTION_SECONDS,
  sessionHarness,
  startCoreV3,
  startInput,
  suspendAlarm,
  twoVoiceSections,
  VOICE,
  VOICE_SECONDS,
} from './session.test-helpers.js';
import { INVITATION, ORG, SESSION } from './token.test-helpers.js';
import { mp4, ogg } from './voice.test-helpers.js';

const none = new Uint8Array();
const joined = (chunks: readonly Uint8Array[]) => new Uint8Array(chunks.flatMap((c) => [...c]));
const chainKinds = (text: string) =>
  text
    .trimEnd()
    .split('\n')
    .map((l) => (JSON.parse(l) as { kind: string }).kind);

describe('a voice answer (B-19)', () => {
  it('is recorded, uploaded while it runs, bound by its manifest and put together by the alarm', async () => {
    const page = await voicePage();
    const { h } = page;
    const chunks = take(1, 12, 3);
    await page.wait(6 * S);
    const at = h.clock.ms;
    expect((await page.start(Q1)).voice).toEqual([
      { position: Q1, attempt: 1, state: 'open', retakeOffered: false },
    ]);
    h.clock.ms += 5 * S;
    await page.upload(Q1, chunks.slice(0, 2));
    h.clock.ms += 5 * S;
    const ack = await page.finish(Q1, chunks, { durationMs: 12_000 });
    expect(ack.voice?.[0]?.state).toBe('recorded');
    expect(recordings(h)).toEqual([]);
    expect(await page.chunk(Q1, 2, chunks[2] ?? new Uint8Array())).toEqual({ ok: true, chunk: 2 });
    // The request only arms the alarm.
    expect(recordings(h)).toEqual([]);
    expect(h.alarm.at).toBe(h.clock.ms);
    await alarms(h);

    const key = recordingKey(1, 1);
    expect(recordings(h)).toEqual([key]);
    expect(h.evidence.objects.get(key)?.body).toEqual(joined(chunks));
    expect(h.evidence.objects.get(key)?.httpMetadata?.contentType).toBe(WEBM);
    expect(partsLeft(h)).toEqual([]);
    expect(await page.voice()).toEqual([
      { position: Q1, attempt: 1, state: 'complete', retakeOffered: false },
    ]);
    expect(stored(h, Q1)).toMatchObject({ startedAt: at, allowedMs: VOICE_SECONDS * S });

    await page.submit();
    const final = SessionMirrorMessage.parse(h.queue.sent[0]);
    expect(final.v).toBe(2);
    expect(voiceRows(final)).toEqual([
      {
        sectionId: stored(h, Q1).sectionId,
        position: Q1,
        attempt: 1,
        itemVersionId: stored(h, Q1).itemVersionId,
        r2Key: key,
        sha256: await sha256HexBytes(joined(chunks)),
        bytes: joined(chunks).length,
        durationMs: 12_000,
        mime: WEBM,
        complete: true,
        failure: null,
        prepUsedMs: 4_000,
        ttfsMs: 700,
        durationUnverified: false,
        overLength: false,
        firstChunkAt: new Date(at + 5 * S).toISOString(),
        lastChunkAt: new Date(at + 10 * S).toISOString(),
        chunksAfterEnd: 0,
      },
    ]);
    // The manifest is an answer: it has a leaf in the chain and no line in the events file, and no hash of audio is in either.
    const files = evidenceKeys(ORG, SESSION);
    const chain = objectText(h.evidence, files.chain);
    const whole = chain
      .trimEnd()
      .split('\n')
      .map((l) => JSON.parse(l) as { kind: string; data?: unknown })
      .filter((e) => e.kind === 'voice_complete');
    expect(whole.map((e) => e.data)).toEqual([
      {
        sectionId: stored(h, Q1).sectionId,
        position: Q1,
        attempt: 1,
        chunks: 3,
        bytes: joined(chunks).length,
      },
    ]);
    const lines = objectText(h.evidence, files.events);
    expect(lines).not.toContain('answer.voice');
    expect(JSON.parse(lines.split('\n')[1] ?? '')).toMatchObject({ kind: 'voice.start', item: Q1 });
    for (const hash of await Promise.all(chunks.map((c) => sha256HexBytes(c)))) {
      expect(chain + lines).not.toContain(hash);
    }
    expect(objectText(h.evidence, files.final)).not.toContain('voice');
  });

  it('keys use the place in the draw, never the position the page sends', async () => {
    const page = await voicePage();
    await page.serve(Q2);
    const chunks = take(2);
    await page.start(Q2);
    await page.upload(Q2, chunks);
    expect(partsLeft(page.h).every((k) => k.includes(`-2-1/`))).toBe(true);
    await page.finish(Q2, chunks);
    await alarms(page.h);
    expect(recordings(page.h)).toEqual([recordingKey(2, 1)]);
  });

  it('chunks may come in any order, and only a complete set is put together', async () => {
    const page = await voicePage();
    const chunks = take(3, 20, 4);
    await page.start(Q1);
    await page.finish(Q1, chunks, { durationMs: 20_000 });
    for (const i of [3, 0, 2]) await page.chunk(Q1, i, chunks[i] ?? new Uint8Array());
    await alarms(page.h);
    expect(recordings(page.h)).toEqual([]);
    await page.chunk(Q1, 1, chunks[1] ?? new Uint8Array());
    await alarms(page.h);
    expect(page.h.evidence.objects.get(recordingKey(1, 1))?.body).toEqual(joined(chunks));
  });

  it.each([
    ['audio/ogg;codecs=opus', ogg],
    ['audio/mp4;codecs=mp4a.40.2', mp4],
    ['audio/mp4', mp4],
  ] as const)('takes %s and stores it as that', async (mime, make) => {
    const page = await voicePage();
    const body = make(7);
    await page.start(Q1, { mime });
    expect(await page.chunk(Q1, 0, body, { mime })).toMatchObject({ ok: true });
    await page.finish(Q1, [body], { mime });
    await alarms(page.h);
    expect(recordings(page.h)).toEqual([recordingKey(1, 1, mime)]);
    expect(stored(page.h, Q1).recording).toMatchObject({ durationMs: 7_000 });
  });
});

describe('what a chunk is refused for (§7.3)', () => {
  it('no question served by voice, no start, another attempt: 409 conflict, and nothing is stored', async () => {
    const page = await voicePage();
    const [body = new Uint8Array()] = take();
    const conflict = { ok: false, error: 'conflict' };
    expect(await page.chunk(1, 0, body)).toEqual(conflict);
    expect(await page.chunk(Q2, 0, body)).toEqual(conflict);
    expect(await page.chunk(Q1, 0, body)).toEqual(conflict); // served, never started
    await page.start(Q1);
    expect(await page.chunk(Q1, 0, body, { attempt: 2 })).toEqual(conflict);
    expect(page.h.evidence.objects.size).toBe(0);
  });

  it('too many chunks, too many bytes, another type, an empty or mislabelled body', async () => {
    const page = await voicePage();
    const { h } = page;
    await page.start(Q1);
    const [body = new Uint8Array()] = take();
    const last = voiceChunksMax(VOICE_SECONDS) - 1;
    expect(last).toBe(19);
    expect(await page.chunk(Q1, last + 1, body)).toEqual({ ok: false, error: 'too_large' });
    expect(await page.chunk(Q1, last, body)).toMatchObject({ ok: true });
    const big = new Uint8Array(VOICE_POLICY_V1.chunkMaxBytes + 1);
    expect(await page.chunk(Q1, 1, big)).toEqual({ ok: false, error: 'too_large' });
    expect(await page.chunk(Q1, 0, body, { mime: 'audio/ogg;codecs=opus' })).toEqual({
      ok: false,
      error: 'bad_media',
    });
    expect(await page.chunk(Q1, 1, new Uint8Array())).toEqual({ ok: false, error: 'bad_request' });
    expect(await page.chunk(Q1, 1, body, { sha256: 'a'.repeat(64) })).toEqual({
      ok: false,
      error: 'bad_request',
    });
    expect(partsLeft(h)).toHaveLength(1);
  });

  it('5 MiB together, counted before R2 is asked', async () => {
    const page = await voicePage();
    await page.start(Q1);
    const max = VOICE_POLICY_V1.chunkMaxBytes;
    // An attempt of 90 s has 20 chunks at most: 20 full ones are exactly the cap, so shrink the room with the state.
    const a = stored(page.h, Q1);
    page.h.kv.put('voice:004:1', { ...a, allowedMs: 300_000 });
    for (let i = 1; i <= 20; i += 1) {
      const body = new Uint8Array(max).fill(i);
      expect(await page.chunk(Q1, i, body)).toMatchObject({ ok: true });
    }
    expect(await page.chunk(Q1, 21, new Uint8Array(1))).toEqual({ ok: false, error: 'too_large' });
  });

  it('the same bytes again are acknowledged without a second write, other bytes are a conflict', async () => {
    const page = await voicePage();
    const [body = new Uint8Array(), other = new Uint8Array()] = take();
    await page.start(Q1);
    await page.chunk(Q1, 0, body);
    const writes = page.h.ops.length;
    expect(await page.chunk(Q1, 0, body)).toEqual({ ok: true, chunk: 0 });
    expect(await page.chunk(Q1, 0, other)).toEqual({ ok: false, error: 'conflict' });
    expect(page.h.ops).toHaveLength(writes);
  });

  it('R2 down: 503 and no receipt; the same bytes work later, others stay refused', async () => {
    const page = await voicePage();
    const [body = new Uint8Array(), other = new Uint8Array()] = take();
    await page.start(Q1);
    page.h.evidence.state.failPuts = 1;
    expect(await page.chunk(Q1, 0, body)).toEqual({ ok: false, error: 'unavailable' });
    expect(stored(page.h, Q1)).toMatchObject({
      firstChunkAt: null,
      chunks: { 0: { stored: false } },
    });
    expect(await page.chunk(Q1, 0, other)).toEqual({ ok: false, error: 'conflict' });
    expect(await page.chunk(Q1, 0, body)).toEqual({ ok: true, chunk: 0 });
    expect(stored(page.h, Q1).firstChunkAt).toBe(page.h.clock.ms);
  });

  it('two bodies for one index at once: one reservation wins, one part is written', async () => {
    const page = await voicePage();
    const [body = new Uint8Array(), other = new Uint8Array()] = take();
    await page.start(Q1);
    const answers = await Promise.all([page.chunk(Q1, 1, body), page.chunk(Q1, 1, other)]);
    // The second is not even read while the first is on its way (D1-SEC-7); asked again, it learns that it lost.
    expect(answers.map((a) => (a.ok ? 'ok' : a.error)).sort()).toEqual(['ok', 'rate_limited']);
    const again = [await page.chunk(Q1, 1, body), await page.chunk(Q1, 1, other)];
    expect(again.map((a) => (a.ok ? 'ok' : a.error)).sort()).toEqual(['conflict', 'ok']);
    expect(partsLeft(page.h)).toHaveLength(1);
  });

  it('a flood holds four bodies at most, one per piece, and none for a stranger (D1-SEC-7)', async () => {
    const page = await voicePage();
    const { h } = page;
    await page.start(Q1);
    const [body = none] = take();
    const put = h.evidence.bucket.put.bind(h.evidence.bucket);
    let [held, most] = [0, 0];
    h.evidence.bucket.put = async (key, value, options) => {
      held += 1;
      most = Math.max(most, held);
      await new Promise((resolve) => setTimeout(resolve, 5));
      held -= 1;
      return put(key, value, options);
    };
    const copies = await Promise.all(Array.from({ length: 100 }, () => page.chunk(Q1, 0, body)));
    expect([most, copies.filter((a) => a.ok).length]).toEqual([1, 1]);
    expect(copies.find((a) => !a.ok)).toMatchObject({ retryAfterSeconds: 1 });
    most = 0;
    const pieces = await Promise.all(
      Array.from({ length: 10 }, (_, i) => page.chunk(Q1, i + 1, body)),
    );
    expect([most, pieces.filter((a) => a.ok).length]).toEqual([4, 4]);
    // The places are free again.
    expect(await page.chunk(Q1, 9, body)).toMatchObject({ ok: true });

    // Neither a wrong token nor one past its rate makes the object hash a body.
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    const sizes: number[] = [];
    crypto.subtle.digest = ((name: string, data: ArrayBuffer) => {
      sizes.push(data.byteLength);
      return digest(name, data);
    }) as typeof crypto.subtle.digest;
    try {
      const sha256 = 'a'.repeat(64);
      const big = new Uint8Array(100_000);
      page.auth = { ...AUTH, nonce: 'session-nonce-0009-abcdef' };
      expect(await page.chunk(Q1, 10, big, { sha256 })).toMatchObject({ error: 'superseded' });
      page.auth = AUTH;
      h.kv.put('rate:voice', { start: h.clock.ms, n: 240 });
      expect(await page.chunk(Q1, 10, big, { sha256 })).toMatchObject({ error: 'rate_limited' });
    } finally {
      crypto.subtle.digest = digest;
    }
    expect(Math.max(...sizes)).toBeLessThan(100);
  });

  it('the 5 MiB count pieces that are still on their way', async () => {
    const page = await voicePage();
    const { h } = page;
    await page.start(Q1);
    const max = VOICE_POLICY_V1.chunkMaxBytes;
    const chunks = Object.fromEntries(
      Array.from({ length: 19 }, (_, i) => [
        i,
        { bytes: max, sha256: 'b'.repeat(64), stored: true },
      ]),
    );
    h.kv.put('voice:004:1', { ...stored(h, Q1), allowedMs: 300_000, chunks });
    // Room for one more: two different ones at the same time.
    const pair = [19, 20].map((i) => page.chunk(Q1, i, new Uint8Array(max).fill(i)));
    const answers = (await Promise.all(pair)).map((a) => (a.ok ? 'ok' : a.error)).sort();
    expect(answers).toEqual(['ok', 'too_large']);
  });

  it('240 a minute', async () => {
    const page = await voicePage();
    await page.start(Q1);
    const [body = new Uint8Array()] = take();
    const answers = [];
    for (let i = 0; i < 241; i += 1) answers.push(await page.chunk(Q1, 0, body));
    expect(answers.slice(0, 240).every((a) => a.ok)).toBe(true);
    expect(answers[240]).toMatchObject({ ok: false, error: 'rate_limited' });
  });
});

describe('the start and the manifest (B-16, B-19, SEC2-1)', () => {
  it('a start needs the question, its nonce and its attempt; a wrong nonce is counted', async () => {
    const page = await voicePage();
    const { h } = page;
    expect((await page.start(Q2)).voice).toEqual([]); // not served
    await page.start(Q1, { n: serveNonce(Q2) });
    await page.start(Q1, { attempt: 2 });
    expect(stored(h, Q1).state).toBe('served');
    expect(h.kv.get<{ conn: { nonceMismatches: number } }>('meta')?.conn.nonceMismatches).toBe(1);
    // Acknowledged, and never stored: only an answer is kept as refused (W1-6).
    expect([...h.kv.list({ prefix: 'ev:' })]).toEqual([]);
    expect(await page.send(vStart(page.next(), 1))).toEqual({ ok: false, error: 'bad_request' });
  });

  // W3-1 (D7-SEC-3): the page that recorded offline learns that its start was not taken, so none of its sound leaves it.
  it('a start that is not taken is listed as refused, also when it is sent again', async () => {
    const page = await voicePage();
    const { h } = page;
    expect((await page.start(Q1, { n: serveNonce(Q2) })).refusedSeqs).toEqual([page.seq]);
    expect((await page.start(Q1, { attempt: 2 })).refusedSeqs).toEqual([page.seq]);
    expect((await page.start(Q1)).refusedSeqs).toBeUndefined();
    const again = await page.must(vStart(page.seq - 1, Q1), vStart(page.seq, Q1));
    expect(again.refusedSeqs).toEqual([page.seq - 1]);
    h.clock.ms += 10 * S; // the limit of batches
    await page.must(heartbeat(page.next(), 50_000));
    expect((await page.start(Q2, { t: 40_000 })).refusedSeqs).toEqual([page.seq]);
    // Listed, and still not stored: nothing of it counts (W1-6).
    const kinds = [...h.kv.list<{ body: { kind: string } }>({ prefix: 'ev:' })].map(
      ([, e]) => e.body.kind,
    );
    expect(kinds.filter((k) => k === 'voice.start')).toHaveLength(1);
    // What the page only tells is acknowledged as before.
    const told = await page.must({
      ...{ seq: page.next(), t: 60_000, kind: 'voice.fail', item: Q2 },
      ...{ attempt: 1, reason: 'recorder_error' },
    });
    expect(told).not.toHaveProperty('refusedSeqs');
  });

  it('a manifest from before another page began the recording is not its manifest (W2-15, W3-1)', async () => {
    const page = await voicePage();
    const { h } = page;
    // The first device: its start and its manifest never arrive before the outage is over.
    const old = page.stream;
    h.clock.ms += 200 * S;
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach');
    page.stream = attached.view.streamId;
    page.seq = 0;
    await page.start(Q1);
    const theirs = [vStart(1, Q1), await manifest(2, Q1, take())];
    const carry = { streamId: page.stream, origin: { streamId: old }, events: theirs };
    expect(await h.core.events(AUTH, carry)).toMatchObject({ ok: true, refusedSeqs: [1, 2] });
    expect(stored(h, Q1)).toMatchObject({ state: 'open', manifest: null });
    // Its own manifest is taken as ever.
    expect((await page.finish(Q1, take())).refusedSeqs).toBeUndefined();
    expect(stored(h, Q1).state).toBe('recorded');
  });

  it('a carried manifest of a recording that never began here makes none', async () => {
    const page = await voicePage();
    const { h } = page;
    const old = page.stream;
    h.clock.ms += 200 * S;
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach');
    const carry = {
      ...{ streamId: attached.view.streamId, origin: { streamId: old } },
      events: [await manifest(1, Q1, take())],
    };
    expect(await h.core.events(AUTH, carry)).toMatchObject({ ok: true, refusedSeqs: [1] });
    expect(stored(h, Q1)).toMatchObject({ startedAt: null, manifest: null });
  });

  it('a manifest from a stream opened after the recording began is its manifest, whoever carries it (W3-1)', async () => {
    const page = await voicePage();
    const { h } = page;
    const goOn = async () => {
      const attached = await h.core.attach(AUTH);
      if (!attached.ok || attached.kind !== 'live') throw new Error('attach');
      page.stream = attached.view.streamId;
      page.seq = 0;
    };
    await page.start(Q1);
    h.clock.ms += 5 * S;
    await goOn(); // a short outage: the same recording goes on, and its end is told on the next stream
    const second = page.stream;
    h.clock.ms += 200 * S;
    await goOn();
    const end = [await manifest(1, Q1, take())];
    const carry = { streamId: page.stream, origin: { streamId: second }, events: end };
    const out = await h.core.events(AUTH, carry);
    expect(out).toMatchObject({ ok: true, ackSeq: 1 });
    expect(out).not.toHaveProperty('refusedSeqs');
    expect(stored(h, Q1)).toMatchObject({ state: 'recorded', manifest: { durationMs: 10_000 } });
  });

  it('one recording at a time; a page that is gone does not hold the next one up', async () => {
    const page = await voicePage({}, {}, undefined, twoVoiceSections());
    const { h } = page;
    await page.start(Q1);
    await page.serve(OTHER_VOICE);
    await page.start(OTHER_VOICE);
    expect(stored(h, OTHER_VOICE).state).toBe('served');
    // A reload: the old page's recorder is gone with it.
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach');
    page.stream = attached.view.streamId;
    page.seq = 0;
    await page.start(OTHER_VOICE);
    expect(stored(h, OTHER_VOICE).state).toBe('open');
  });

  it('each page’s recording keeps its own bounds; after the end only the latest may still be sent (W1-15)', async () => {
    const page = await voicePage({}, {}, undefined, twoVoiceSections());
    const { h } = page;
    const [one = none, two = none, three = none] = take(1, 15, 3);
    await page.start(Q1);
    await page.chunk(Q1, 0, one);
    await page.serve(OTHER_VOICE);
    h.clock.ms += 5 * S;
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach');
    page.stream = attached.view.streamId;
    page.seq = 0;
    await page.start(OTHER_VOICE);
    await page.chunk(OTHER_VOICE, 0, one);
    // The first question is still open in its own section: the old page's pieces are taken.
    expect(await page.chunk(Q1, 1, two)).toMatchObject({ ok: true });
    h.clock.ms += 5 * S;
    await page.submit();
    expect(await page.chunk(Q1, 2, three)).toEqual({ ok: false, error: 'upload_closed' });
    expect(await page.chunk(OTHER_VOICE, 1, two)).toMatchObject({ ok: true });
    const allowed = [stored(h, Q1).allowedMs, stored(h, OTHER_VOICE).allowedMs];
    expect(allowed).toEqual([90 * S, 10 * S]);
  });

  it('in a timed section it may last until the section’s last save, not the test’s (W1-16)', async () => {
    const h = await coreHarness(makePackageV3({ timed: true }));
    const { view } = await startCoreV3(h);
    const page = new VoicePage(h, view.streamId);
    await page.must(finish(page.next(), POOL));
    // The voice section opened just now and closes in 400 s, 1,200 s into the test.
    const opened = h.clock.ms;
    await page.serve(Q1);
    await page.wait(SECTION_SECONDS * S - 10 * S);
    await page.start(Q1);
    expect(stored(h, Q1).allowedMs).toBe(70 * S);
    const chunks = take(1, 71, 2);
    expect((await page.finish(Q1, chunks, { durationMs: 71_001 })).refusedSeqs).toHaveLength(1);
    // Fourteen pieces of five seconds and two more.
    expect(await page.chunk(Q1, 16, chunks[0] ?? new Uint8Array())).toMatchObject({
      error: 'too_large',
    });
    expect((await page.finish(Q1, chunks, { durationMs: 71_000 })).refusedSeqs).toBeUndefined();
    expect(h.clock.ms).toBeLessThan(opened + SECTION_SECONDS * S);
  });

  it('a recording whose time is over does not hold the next one up either', async () => {
    const page = await voicePage({}, {}, undefined, twoVoiceSections());
    await page.start(Q1);
    await page.chunk(Q1, 0, take()[0] ?? none);
    await page.serve(OTHER_VOICE);
    await page.wait(VOICE_SECONDS * S);
    await page.start(OTHER_VOICE);
    expect(stored(page.h, OTHER_VOICE).state).toBe('served');
    await page.wait(6 * S);
    await page.start(OTHER_VOICE);
    expect(stored(page.h, OTHER_VOICE).state).toBe('open');
  });

  it('near the end a recording may last until the last save, no longer', async () => {
    const page = await voicePage();
    const { h } = page;
    const meta = h.kv.get<{ deadlineAt: number }>('meta');
    await page.wait((meta?.deadlineAt ?? 0) - 10 * S - h.clock.ms);
    await page.start(Q1);
    expect(stored(h, Q1).allowedMs).toBe(70 * S);
    const chunks = take(1, 80, 2);
    const long = await page.finish(Q1, chunks, { durationMs: 71_001 });
    expect(long.refusedSeqs).toEqual([page.seq]);
    expect(stored(h, Q1).manifest).toBeNull();
    const fits = await page.finish(Q1, chunks, { durationMs: 71_000 });
    expect(fits.refusedSeqs).toBeUndefined();
  });

  it('refuses a manifest with too many chunks, another type, or before the start', async () => {
    const page = await voicePage();
    const chunks = take();
    const early = await page.finish(Q1, chunks);
    expect(early.refusedSeqs).toEqual([page.seq]);
    await page.start(Q1);
    const many = Array.from(
      { length: voiceChunksMax(VOICE_SECONDS) + 1 },
      (_, i) => new Uint8Array([i]),
    );
    expect((await page.finish(Q1, many)).refusedSeqs).toEqual([page.seq]);
    expect((await page.finish(Q1, chunks, { mime: 'audio/mp4' })).refusedSeqs).toEqual([page.seq]);
    expect((await page.finish(Q1, chunks)).refusedSeqs).toBeUndefined();
    page.h.clock.ms += S;
    // It is bound now: a second one changes nothing.
    expect((await page.finish(Q1, take(9))).refusedSeqs).toEqual([page.seq]);
  });

  it('after the manifest a chunk with another hash, or one it does not name, never reaches R2', async () => {
    const page = await voicePage();
    const chunks = take();
    await page.start(Q1);
    await page.chunk(Q1, 0, chunks[0] ?? new Uint8Array());
    await page.finish(Q1, chunks);
    const writes = page.h.ops.length;
    const [, foreign = new Uint8Array()] = take(8);
    expect(await page.chunk(Q1, 1, foreign)).toEqual({ ok: false, error: 'conflict' });
    expect(await page.chunk(Q1, 2, foreign)).toEqual({ ok: false, error: 'conflict' });
    expect(page.h.ops).toHaveLength(writes);
    expect(await page.chunk(Q1, 1, chunks[1] ?? new Uint8Array())).toMatchObject({ ok: true });
  });

  it('a recording longer than allowed is kept and labelled, whatever the manifest says', async () => {
    const page = await voicePage();
    const chunks = take(1, 100, 10);
    await page.start(Q1);
    await page.upload(Q1, chunks);
    await page.finish(Q1, chunks, { durationMs: 90_000 });
    await alarms(page.h);
    expect(stored(page.h, Q1)).toMatchObject({
      state: 'complete',
      recording: { durationMs: 100_000, overLength: true, durationUnverified: false },
    });
  });

  it('a container that tells no time leaves the page its own number, marked', async () => {
    const page = await voicePage();
    const body = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x80]);
    await page.start(Q1);
    await page.upload(Q1, [body]);
    await page.finish(Q1, [body], { durationMs: 3_000 });
    await alarms(page.h);
    expect(stored(page.h, Q1).recording).toMatchObject({
      durationMs: 3_000,
      durationUnverified: true,
      overLength: false,
    });
  });

  it('the manifest and the skip need the nonce of the question too', async () => {
    const page = await voicePage();
    const { h } = page;
    const mismatches = () =>
      h.kv.get<{ conn: { nonceMismatches: number } }>('meta')?.conn.nonceMismatches;
    const skip = (n: string) =>
      ({
        ...{ seq: page.next(), t: page.seq * 100, kind: 'voice.skip' },
        item: Q1,
        n,
        reason: 'mic_unavailable',
      }) as ReturnType<typeof vStart>;
    await page.must(skip(serveNonce(Q2)));
    expect([stored(h, Q1).state, mismatches()]).toEqual(['served', 1]);
    await page.start(Q1);
    const out = await page.finish(Q1, take(), { n: serveNonce(Q2) });
    expect(out.refusedSeqs).toEqual([page.seq]);
    expect([stored(h, Q1).state, mismatches()]).toEqual(['open', 2]);
  });

  it('a page clock that went back: a start is dropped, an answer is refused, both are counted (A-13)', async () => {
    const page = await voicePage();
    const { h } = page;
    const regressions = () =>
      h.kv.get<{ conn: { clockRegressions: number } }>('meta')?.conn.clockRegressions;
    await page.must(heartbeat(page.next(), 50_000));
    await page.start(Q1, { t: 40_000 });
    expect([stored(h, Q1).state, regressions()]).toEqual(['served', 1]);
    await page.start(Q1, { t: 60_000 });
    const out = await page.finish(Q1, take(), { t: 55_000 });
    expect(out.refusedSeqs).toEqual([page.seq]);
    expect([stored(h, Q1).state, regressions()]).toEqual(['open', 2]);
  });

  it('what is carried from before an outage is no work done since (FX-2)', async () => {
    const page = await voicePage();
    const { h } = page;
    await page.start(Q1);
    await page.chunk(Q1, 0, take()[0] ?? none);
    const worked = () => h.kv.get<{ lastWorkAt?: number }>('meta')?.lastWorkAt;
    const before = worked();
    h.clock.ms += 200 * S;
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach');
    const origin = { streamId: page.stream };
    const events = [await manifest(2, Q1, take())];
    const carry = { streamId: attached.view.streamId, origin, events };
    expect(await h.core.events(AUTH, carry)).not.toHaveProperty('refusedSeqs');
    expect(stored(h, Q1).state).toBe('recorded');
    expect(worked()).toBe(before);
  });

  it('counts as working on (FX-2): the start, the answer and the skip', async () => {
    const page = await voicePage();
    const worked = () => page.h.kv.get<{ lastWorkAt?: number }>('meta')?.lastWorkAt;
    page.h.clock.ms += S;
    await page.start(Q1);
    expect(worked()).toBe(page.h.clock.ms);
    page.h.clock.ms += S;
    await page.finish(Q1, take());
    expect(worked()).toBe(page.h.clock.ms);
    const at = page.h.clock.ms;
    page.h.clock.ms += S;
    await page.must(heartbeat(page.next()));
    expect(worked()).toBe(at);
  });
});

describe('a start that a short outage held up (M3B-REV-1, B-19, E3)', () => {
  /** A page whose stamps are its own clock, served its question, `lead` seconds before the last save's deadline. */
  const near = async (timed: boolean, lead: number) => {
    const h = await coreHarness(makePackageV3({ timed }));
    const { view } = await startCoreV3(h);
    const page = new VoicePage(h, view.streamId);
    if (timed) await page.must(finish(page.next(), POOL));
    const deadlineAt = timed
      ? h.clock.ms + SECTION_SECONDS * S
      : (h.kv.get<{ deadlineAt: number }>('meta')?.deadlineAt ?? 0);
    await page.serve(Q1);
    await page.wait(deadlineAt - lead * S - h.clock.ms);
    await page.must(heartbeat(page.next(), h.clock.ms));
    return { h, page, deadlineAt, from: h.clock.ms };
  };
  /** What the page made offline: the start a second after the line went, and the manifest `seconds` later. */
  const spoken = async (page: VoicePage, from: number, seconds: number, chunks: Uint8Array[]) => [
    vStart(page.next(), Q1, { t: from + S }),
    await manifest(page.next(), Q1, chunks, {
      t: from + S + seconds * S,
      durationMs: seconds * S,
    }),
  ];

  it.each([
    [false, 95, 95],
    [false, 95, 110],
    [false, 92, 119],
    [true, 95, 95],
    [true, 95, 110],
    [true, 92, 119],
  ])(
    'an answer finished in time is whole (section: %s, %i s left, %i s offline)',
    async (timed, lead, offline) => {
      const { h, page, from } = await near(timed, lead);
      const chunks = take(1, 90, 18);
      const events = await spoken(page, from, 90, chunks);
      h.clock.ms = from + offline * S;
      expect((await page.must(...events)).refusedSeqs).toBeUndefined();
      await page.upload(Q1, chunks);
      await page.submit();
      await alarms(h, 10);
      expect(voiceRows(h.queue.sent[0])).toMatchObject([
        { complete: true, failure: null, durationMs: 90 * S },
      ]);
    },
  );

  it('also when something else of the page arrives first', async () => {
    const { h, page, from } = await near(false, 95);
    const chunks = take(1, 90, 18);
    const before = heartbeat(page.next(), from + 500);
    const [start, end] = await spoken(page, from, 90, chunks);
    h.clock.ms = from + 110 * S;
    await page.must(before);
    h.clock.ms += 2 * S;
    await page.must(start as ClientEventV3);
    h.clock.ms += 2 * S;
    expect((await page.must(end as ClientEventV3)).refusedSeqs).toBeUndefined();
    await page.upload(Q1, chunks);
    expect(stored(h, Q1)).toMatchObject({ state: 'recorded', manifest: { durationMs: 90 * S } });
  });

  it('a page whose first word it is, and one whose line tells nothing new: the earlier estimate counts', async () => {
    // Nothing of this stream arrived before the silence: only the rest of the batch says how old the start is.
    const { h, page, from } = await near(false, 200);
    page.stream = liveView(await h.core.attach(AUTH)).streamId;
    h.clock.ms = from + 60 * S;
    await page.must(vStart(1, Q1, { t: S }), heartbeat(2, 60 * S));
    expect(stored(h, Q1).startedAt).toBe(from + S);
    // And alone in its batch, what the page's clock was found to be before.
    const other = await near(false, 200);
    other.h.clock.ms = other.from + 60 * S;
    await other.page.must(vStart(other.page.next(), Q1, { t: other.from + S }));
    expect(stored(other.h, Q1).startedAt).toBe(other.from + S);
  });

  it('a recording that still ran at the end keeps all of it', async () => {
    const { h, page, from } = await near(false, 200);
    const start = vStart(page.next(), Q1, { t: from + S });
    h.clock.ms = from + 60 * S;
    await page.must(start, heartbeat(page.next(), h.clock.ms));
    h.clock.ms += 10 * S;
    await page.submit();
    // It began 69 s before the end, and has 5 s of slack.
    expect(stored(h, Q1).allowedMs).toBe(74 * S);
  });

  it('a silence is one from 15 s on, and what was made in it is dated', async () => {
    const { h, page, from } = await near(false, 200);
    h.clock.ms = from + 20 * S;
    await page.must(vStart(page.next(), Q1, { t: from + S }), heartbeat(page.next(), h.clock.ms));
    expect(stored(h, Q1).startedAt).toBe(from + S);
  });

  it('after a minute in contact the next silence is one of its own', async () => {
    const { h, page, from } = await near(false, 300);
    h.clock.ms = from + 20 * S;
    await page.serve(Q1);
    for (let k = 0; k < 7; k += 1) {
      h.clock.ms += 10 * S;
      await page.serve(Q1);
    }
    const second = h.clock.ms;
    h.clock.ms += 20 * S;
    await page.must(vStart(page.next(), Q1, { t: from + S }), heartbeat(page.next(), h.clock.ms));
    expect(stored(h, Q1).startedAt).toBe(second);
  });

  it('one contact in the middle does not end an outage; two outages are two', async () => {
    const { h, page, from } = await near(false, 300);
    const [first, second] = [
      heartbeat(page.next(), from + 500),
      heartbeat(page.next(), from + 700),
    ];
    const start = vStart(page.next(), Q1, { t: from + S });
    h.clock.ms = from + 60 * S;
    await page.must(first);
    h.clock.ms = from + 90 * S;
    await page.must(second, start, heartbeat(page.next(), h.clock.ms));
    expect(stored(h, Q1).startedAt).toBe(from + S);

    const later = await near(false, 300);
    const late = vStart(later.page.seq + 2, Q1, { t: later.from + S });
    later.h.clock.ms = later.from + 70 * S;
    await later.page.must(heartbeat(later.page.next(), later.from + 500));
    later.page.next();
    later.h.clock.ms = later.from + 125 * S;
    await later.page.must(late, heartbeat(later.page.next(), later.h.clock.ms));
    // Together longer than the page records without an answer: only the second one counts.
    expect(stored(later.h, Q1).startedAt).toBe(later.from + 70 * S);
  });

  it('a stamp never makes it older than the silence, the question or the page', async () => {
    const { h, page, from } = await near(false, 200);
    h.clock.ms = from + 60 * S;
    // The page says that its clock is far ahead, and so that the recording began long ago.
    await page.must(
      vStart(page.next(), Q1, { t: from + S }),
      heartbeat(page.next(), from + 900 * S),
    );
    expect(stored(h, Q1).startedAt).toBe(from);

    const other = await near(false, 200);
    other.h.clock.ms = other.from + 60 * S;
    const { servedAt } = await other.page.serve(Q2);
    await other.page.must(
      vStart(other.page.next(), Q2, { t: other.from + S }),
      heartbeat(other.page.next(), other.from + 900 * S),
    );
    expect(stored(other.h, Q2).startedAt).toBe(Date.parse(servedAt));

    // A page that was opened after it: what it stamps, it made itself.
    const next = await near(false, 200);
    next.h.clock.ms = next.from + 60 * S;
    next.page.stream = liveView(await next.h.core.attach(AUTH)).streamId;
    const opened = next.h.clock.ms;
    next.h.clock.ms += 5 * S;
    await next.page.must(vStart(1, Q1, { t: 0 }), heartbeat(2, 900 * S));
    expect(stored(next.h, Q1).startedAt).toBe(opened);
  });

  it('a page in contact cannot say so at all: its recording begins when the start arrives', async () => {
    const { h, page, from } = await near(false, 200);
    h.clock.ms = from + 10 * S;
    await page.must(heartbeat(page.next(), h.clock.ms));
    h.clock.ms += 10 * S;
    await page.must(
      vStart(page.next(), Q1, { t: from + 11 * S }),
      heartbeat(page.next(), h.clock.ms),
    );
    expect(stored(h, Q1).startedAt).toBe(h.clock.ms);
  });

  it('nor one whose silence was over a minute ago', async () => {
    const { h, page, from } = await near(false, 300);
    h.clock.ms = from + 60 * S;
    await page.serve(Q1);
    for (let k = 0; k < 7; k += 1) {
      h.clock.ms += 10 * S;
      await page.serve(Q1);
    }
    await page.must(vStart(page.next(), Q1, { t: from + S }), heartbeat(page.next(), h.clock.ms));
    expect(stored(h, Q1).startedAt).toBe(h.clock.ms);
  });
});

describe('a voice question follows the rules of every other one (W1-17, D1-SEC-2)', () => {
  const closed = { ok: false, error: 'upload_closed' };

  it('a start needs an open section and a question that was not passed', async () => {
    const passed = await voicePage();
    await passed.serve(Q2);
    await passed.start(Q1);
    expect(stored(passed.h, Q1).state).toBe('served');

    const over = await voicePage();
    await over.must(finish(over.next(), VOICE));
    await over.start(Q1);
    expect(stored(over.h, Q1).state).toBe('served');
    expect([...over.h.kv.list({ prefix: 'ev:' })]).toHaveLength(1);
  });

  it('serving the next question closes a recording without its manifest: what came is kept, no more is taken', async () => {
    const page = await voicePage();
    const { h } = page;
    const chunks = take(1, 15, 3);
    await page.start(Q1);
    await page.chunk(Q1, 0, chunks[0] ?? none);
    await page.serve(Q2);
    expect(await page.chunk(Q1, 1, chunks[1] ?? none)).toEqual(closed);
    expect((await page.finish(Q1, chunks)).refusedSeqs).toEqual([page.seq]);
    await alarms(h);
    expect(recordings(h)).toEqual([recordingKey(1, 1)]);
    expect(stored(h, Q1)).toMatchObject({ state: 'incomplete', failure: 'incomplete' });
  });

  it('audio made later never takes the place of one that gave none', async () => {
    const page = await voicePage();
    const { h } = page;
    await page.start(Q1);
    await page.wait(21 * S);
    await page.serve(Q2);
    await page.wait(60 * S);
    const chunks = take(3);
    for (const [i, body] of chunks.entries()) expect(await page.chunk(Q1, i, body)).toEqual(closed);
    expect((await page.finish(Q1, chunks)).refusedSeqs).toHaveLength(1);
    await alarms(h);
    expect(stored(h, Q1)).toMatchObject({ state: 'incomplete', failure: 'no_audio' });
    expect(recordings(h)).toEqual([]);
  });

  it('finishing the section does the same; pieces of an acknowledged manifest still arrive', async () => {
    const page = await voicePage();
    const { h } = page;
    const [one, two] = [take(1), take(2)];
    await page.start(Q1);
    await page.finish(Q1, one);
    await page.serve(Q2);
    await page.start(Q2);
    await page.chunk(Q2, 0, two[0] ?? none);
    await page.must(finish(page.next(), VOICE));
    expect(await page.chunk(Q2, 1, two[1] ?? none)).toEqual(closed);
    expect((await page.finish(Q2, two)).refusedSeqs).toEqual([page.seq]);
    await page.wait(100 * S);
    await page.upload(Q1, one);
    await alarms(h);
    expect(stored(h, Q1).state).toBe('complete');
    expect(stored(h, Q2)).toMatchObject({ state: 'incomplete' });
  });

  it('also a recording that is not the latest one', async () => {
    const page = await voicePage({}, {}, undefined, twoVoiceSections());
    const { h } = page;
    const chunks = take(1);
    await page.start(Q1);
    await page.wait(100 * S);
    await page.serve(OTHER_VOICE);
    await page.start(OTHER_VOICE);
    await page.must(finish(page.next(), VOICE));
    expect((await page.finish(Q1, chunks)).refusedSeqs).toEqual([page.seq]);
    expect(await page.chunk(Q1, 0, chunks[0] ?? none)).toEqual(closed);
    expect(stored(h, OTHER_VOICE).state).toBe('open');
  });

  it('a section that ran out of time too, a minute after it', async () => {
    const h = await coreHarness(makePackageV3({ timed: true }));
    const { view } = await startCoreV3(h);
    const page = new VoicePage(h, view.streamId);
    await page.must(finish(page.next(), POOL));
    await page.serve(Q1);
    await page.wait(SECTION_SECONDS * S - 5 * S);
    await page.start(Q1);
    const chunks = take(1, 15, 3);
    await page.wait(60 * S);
    expect(await page.chunk(Q1, 0, chunks[0] ?? none)).toMatchObject({ ok: true });
    h.clock.ms += 10 * S;
    expect(await page.chunk(Q1, 1, chunks[1] ?? none)).toEqual(closed);
    expect((await page.finish(Q1, chunks)).refusedSeqs).toEqual([page.seq]);
    await alarms(h);
    expect(recordings(h)).toEqual([recordingKey(1, 1)]);
  });

  it.each([
    ['the next question was served', (page: VoicePage) => page.serve(Q2)],
    ['its section was finished', (page: VoicePage) => page.must(finish(page.next(), VOICE))],
  ])('nor may a suspension or an outage keep it open: %s', async (_name, pass) => {
    const [one = none, two = none] = take();
    for (const ends of ['suspended', 'resumed'] as const) {
      const page = await voicePage();
      const { h } = page;
      await page.start(Q1);
      await page.chunk(Q1, 0, one);
      await pass(page);
      if (ends === 'suspended') {
        h.clock.ms = suspendAlarm(h.clock.ms) + 1;
        await alarms(h);
      } else {
        h.clock.ms += 150 * S;
      }
      expect(await page.chunk(Q1, 1, two)).toEqual(closed);
      await alarms(h);
      // What came is kept, and nothing interrupted it: it was over.
      expect(stored(h, Q1)).toMatchObject({ state: 'incomplete', failure: 'incomplete' });
      expect(stored(h, Q1).retakeGranted).toBe(false);
      expect(recordings(h)).toEqual([recordingKey(1, 1)]);
    }
  });

  it('nor one whose section ran out of time before the last contact, and one that had time left stays', async () => {
    for (const [before, open] of [
      [-70 * S, false],
      [30 * S, true],
    ] as const) {
      const h = await coreHarness(makePackageV3({ timed: true }));
      const { view } = await startCoreV3(h);
      const page = new VoicePage(h, view.streamId);
      await page.must(finish(page.next(), POOL));
      await page.serve(Q1);
      await page.wait(SECTION_SECONDS * S - 40 * S);
      const chunks = take(1, 10, 2);
      await page.start(Q1);
      await page.chunk(Q1, 0, chunks[0] ?? none);
      h.clock.ms += 40 * S - before;
      // The last contact is a request that says nothing of the recording.
      await h.core.attach(AUTH);
      h.clock.ms = suspendAlarm(h.clock.ms) + 1;
      await alarms(h);
      expect(stored(h, Q1).failure).toBe(open ? 'interrupted' : 'incomplete');
      const t = page.seq * 100 + 5_000;
      const events = [await manifest(page.seq + 1, Q1, chunks, { t, endedBy: 'pause' })];
      const tail = { streamId: page.stream, origin: { streamId: page.stream }, events };
      const out = await h.core.events(AUTH, tail);
      expect(out).toMatchObject({ ok: true });
      expect('refusedSeqs' in out).toBe(!open);
      const piece = await page.chunk(Q1, 1, chunks[1] ?? none);
      expect(piece).toEqual(open ? { ok: true, chunk: 1 } : closed);
      await alarms(h);
      expect(stored(h, Q1).state).toBe(open ? 'complete' : 'incomplete');
    }
  });

  it('a manifest from before an outage counts at its own stamp, though the section closed meanwhile (FX-2)', async () => {
    const h = await coreHarness(makePackageV3({ timed: true }));
    const { view } = await startCoreV3(h);
    const page = new VoicePage(h, view.streamId);
    await page.must(finish(page.next(), POOL));
    await page.serve(Q1);
    // The last contact is 30 s before the section ends, so the outage gives it no time back.
    await page.wait(SECTION_SECONDS * S - 30 * S);
    await page.start(Q1);
    const chunks = take(1, 20, 4);
    await page.chunk(Q1, 0, chunks[0] ?? none);
    const old = { stream: page.stream, seq: page.seq };
    h.clock.ms += 300 * S;
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach');
    expect(await h.core.item(AUTH, Q1)).toEqual({ ok: false, error: 'section_closed' });
    // Its pieces first, as well as after it.
    expect(await page.chunk(Q1, 1, chunks[1] ?? none)).toMatchObject({ ok: true });
    const t = old.seq * 100 + 20_000;
    const events = [await manifest(old.seq + 1, Q1, chunks, { t, endedBy: 'pause' })];
    const carry = { streamId: attached.view.streamId, origin: { streamId: old.stream }, events };
    expect(await h.core.events(AUTH, carry)).not.toHaveProperty('refusedSeqs');
    for (const i of [2, 3]) await page.chunk(Q1, i, chunks[i] ?? none);
    await alarms(h);
    expect(stored(h, Q1)).toMatchObject({ state: 'complete', failure: 'interrupted' });
  });
});

describe('how long an outage keeps a question open whose section closed meanwhile (W1-17, FX-2)', () => {
  const HOUR = 3_600;
  /** Recording Q1 when the outage came; back after its section closed, with one piece of three still to send. */
  const back = async () => {
    const pkg = makePackageV3({ timed: true }, { durationSeconds: HOUR });
    const h = await coreHarness(pkg);
    const { view } = await startCoreV3(h, { durationSeconds: HOUR });
    const page = new VoicePage(h, view.streamId);
    await page.must(finish(page.next(), POOL));
    await page.serve(Q1);
    await page.wait(SECTION_SECONDS * S - 30 * S);
    await page.start(Q1);
    const chunks = take(1, 15, 3);
    await page.chunk(Q1, 0, chunks[0] ?? none);
    h.clock.ms += 300 * S;
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach');
    page.stream = attached.view.streamId;
    page.seq = 0;
    expect(await h.core.item(AUTH, Q1)).toEqual({ ok: false, error: 'section_closed' });
    return { page, h, send: (n: number) => page.chunk(Q1, n, chunks[n] ?? none) };
  };
  const closed = { ok: false, error: 'upload_closed' };

  it('as long as the edits of that page may still be carried', async () => {
    const { page, send } = await back();
    await page.wait(CONNECTIVITY_POLICY_V1.tailWindowSeconds * S - S);
    expect(await send(1)).toEqual({ ok: true, chunk: 1 });
    await page.wait(2 * S);
    expect(await send(2)).toEqual(closed);
  });

  it('and never a question that was passed: the request that ended the outage asked for the next one', async () => {
    const page = await voicePage();
    const [one = none, two = none] = take();
    await page.start(Q1);
    await page.chunk(Q1, 0, one);
    page.h.clock.ms += 150 * S;
    await page.serve(Q2);
    expect(await page.chunk(Q1, 1, two)).toEqual(closed);
    await alarms(page.h);
    expect(stored(page.h, Q1)).toMatchObject({ state: 'incomplete', failure: 'interrupted' });
  });

  it('and until the candidate works on', async () => {
    const { page, h, send } = await back();
    expect(await send(1)).toEqual({ ok: true, chunk: 1 });
    // The next section is open: its first question is served.
    h.clock.ms += S;
    await page.serve(6);
    expect(await send(2)).toEqual(closed);
  });

  // The first question of all was served by the very request that ended an earlier outage: that is no work counted.
  it('also when no work was ever counted', async () => {
    const pkg = makePackageV3({ timed: true }, { durationSeconds: HOUR });
    const h = await coreHarness(pkg);
    const { view } = await startCoreV3(h, { durationSeconds: HOUR });
    const page = new VoicePage(h, view.streamId);
    // Nothing is opened until the first section is over by itself; then the connection is lost.
    await page.wait(SECTION_SECONDS * S + 10 * S);
    h.clock.ms += 150 * S;
    await page.serve(Q1);
    const again = await h.core.attach(AUTH);
    if (!again.ok || again.kind !== 'live') throw new Error('attach');
    page.stream = again.view.streamId;
    page.seq = 0;
    await page.wait(SECTION_SECONDS * S - 30 * S);
    // The recording begins as the connection is lost again: its start arrives with the backlog.
    const begun = vStart(page.next(), Q1, { t: (page.seq - 1) * 100 + S });
    const chunks = take();
    h.clock.ms += 300 * S;
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach');
    expect(await h.core.item(AUTH, Q1)).toEqual({ ok: false, error: 'section_closed' });
    const carry = {
      ...{ streamId: attached.view.streamId, origin: { streamId: page.stream } },
      events: [begun],
    };
    expect(await h.core.events(AUTH, carry)).not.toHaveProperty('refusedSeqs');
    expect(h.kv.get<{ lastWorkAt?: number }>('meta')?.lastWorkAt).toBeUndefined();
    expect(await page.chunk(Q1, 0, chunks[0] ?? none)).toEqual({ ok: true, chunk: 0 });
    expect(stored(h, Q1).state).toBe('open');
  });
});

describe('a question that is not answered by voice (B-8, W0-19)', () => {
  const skipEvent = (seq: number, reason: string) =>
    ({ seq, t: seq * 100, kind: 'voice.skip', item: Q1, n: serveNonce(Q1), reason }) as ReturnType<
      typeof vStart
    >;
  const reasonOf = (page: Awaited<ReturnType<typeof voicePage>>) =>
    [...page.h.kv.list<{ body: { kind: string; reason?: string } }>({ prefix: 'ev:' })].map(
      ([, e]) => e.body.reason,
    );

  it('keeps the reason in the object only, and names the accommodation only when it is pinned', async () => {
    const plain = await voicePage();
    await plain.must(skipEvent(plain.next(), 'accommodation'));
    expect(reasonOf(plain)).toEqual(['mic_unavailable']);
    const flags = { applied: true, cameraOff: false, micMonitoringOff: true };
    const page = await voicePage({}, { extras: extras({ flags }) });
    await page.must(skipEvent(page.next(), 'accommodation'));
    expect(reasonOf(page)).toEqual(['accommodation']);
    expect(await page.voice()).toEqual([
      { position: Q1, attempt: 1, state: 'skipped', retakeOffered: false },
    ]);
    await page.submit();
    // Nothing waits for it, and no file or message says why.
    expect(page.h.queue.sent).toHaveLength(1);
    const texts = [...page.h.evidence.objects.keys()].map((k) => objectText(page.h.evidence, k));
    expect(texts.join('\n')).toContain('voice.skip');
    expect([...texts, JSON.stringify(page.h.queue.sent)].join('\n')).not.toMatch(
      /mic_unavailable|"accommodation"|micMonitoring|no_voice/,
    );
  });

  it('never throws away sound that came', async () => {
    const page = await voicePage();
    await page.start(Q1);
    await page.chunk(Q1, 0, take()[0] ?? none);
    await page.must(skipEvent(page.next(), 'mic_unavailable'));
    expect(stored(page.h, Q1).state).toBe('open');
  });
});

describe('a session that is over takes no recording', () => {
  it('after a submit with nothing outstanding, and after a withdrawal', async () => {
    const page = await voicePage();
    const [body = new Uint8Array()] = take();
    await page.submit();
    expect(await page.chunk(Q1, 0, body)).toEqual({ ok: false, error: 'upload_closed' });

    const other = await voicePage();
    await other.start(Q1);
    await other.chunk(Q1, 0, body);
    await other.h.core.withdraw(AUTH);
    expect(await other.chunk(Q1, 1, body)).toEqual({ ok: false, error: 'withdrawn' });
    await alarms(other.h);
    expect(partsLeft(other.h)).toEqual([]);
    expect(recordings(other.h)).toEqual([]);
    expect(voiceRows(other.h.queue.sent[0])).toMatchObject([{ r2Key: null, complete: false }]);
  });

  it('a withdrawal while R2 works leaves neither the late part nor the late object', async () => {
    const page = await voicePage();
    const { h } = page;
    const chunks = take();
    await page.start(Q1);
    await page.chunk(Q1, 0, chunks[0] ?? new Uint8Array());
    await page.finish(Q1, chunks);
    const put = h.evidence.bucket.put.bind(h.evidence.bucket);
    // The chunk's own put, then (in a second run) the assembled object's.
    let armed = 'voice-parts/';
    h.evidence.bucket.put = async (key, body, options) => {
      if (armed !== '' && key.startsWith(armed)) {
        armed = '';
        await h.core.withdraw(AUTH);
      }
      return put(key, body, options);
    };
    expect(await page.chunk(Q1, 1, chunks[1] ?? new Uint8Array())).toEqual({
      ok: false,
      error: 'withdrawn',
    });
    await alarms(h);
    expect(partsLeft(h)).toEqual([]);
    expect(recordings(h)).toEqual([]);

    const second = await voicePage();
    await second.start(Q1);
    await second.upload(Q1, chunks);
    await second.finish(Q1, chunks);
    const write = second.h.evidence.bucket.put.bind(second.h.evidence.bucket);
    let once = true;
    second.h.evidence.bucket.put = async (key, body, options) => {
      if (once && key.includes('/voice/')) {
        once = false;
        await second.h.core.withdraw(AUTH);
      }
      return write(key, body, options);
    };
    await alarms(second.h);
    expect(once).toBe(false);
    expect(recordings(second.h)).toEqual([]);
    expect(partsLeft(second.h)).toEqual([]);
    expect(voiceRows(second.h.queue.sent[0])).toMatchObject([{ r2Key: null, complete: false }]);
  });

  it('a suspended one takes what was recorded before, in its tail window; its messages carry it', async () => {
    const page = await voicePage();
    const { h } = page;
    const chunks = take();
    await page.start(Q1);
    await page.chunk(Q1, 0, chunks[0] ?? new Uint8Array());
    h.clock.ms = suspendAlarm(h.clock.ms) + 1;
    await alarms(h);
    const suspend = h.progress.find((m) => m.kind === 'suspend');
    expect(suspend?.served?.map((r) => r.position)).toEqual([Q1]);
    expect(voiceRows(suspend)).toMatchObject([
      { complete: false, r2Key: null, failure: 'interrupted' },
    ]);
    // The page comes back: the manifest by carry, the missing chunk by its route.
    const carry = {
      streamId: page.stream,
      origin: { streamId: page.stream },
      events: [await manifest(page.next(), Q1, chunks)],
    };
    expect(await h.core.events(AUTH, carry)).toMatchObject({ ok: true });
    expect(await page.chunk(Q1, 1, chunks[1] ?? new Uint8Array())).toMatchObject({ ok: true });
    h.clock.ms += 61 * S;
    await alarms(h, 2);
    const tail = h.progress.at(-1);
    expect(tail).toMatchObject({ kind: 'tail', draws: suspend?.draws });
    expect(voiceRows(tail)).toMatchObject([{ complete: true, r2Key: recordingKey(1, 1) }]);
    expect(partsLeft(h)).toEqual([]);
  });

  it('at the end of the tail window what came is put together; later chunks are refused', async () => {
    const page = await voicePage();
    const { h } = page;
    const chunks = take(1, 15, 3);
    await page.start(Q1);
    await page.chunk(Q1, 0, chunks[0] ?? new Uint8Array());
    await page.chunk(Q1, 2, chunks[2] ?? new Uint8Array());
    h.clock.ms = suspendAlarm(h.clock.ms) + 1;
    await alarms(h);
    await alarms(h, 1); // the tail window's end
    expect(h.kv.get<{ tailClosed: boolean }>('meta')?.tailClosed).toBe(true);
    expect(await page.chunk(Q1, 1, chunks[1] ?? new Uint8Array())).toEqual({
      ok: false,
      error: 'suspended',
    });
    expect(h.evidence.objects.get(recordingKey(1, 1))?.body).toEqual(chunks[0]);
    const last = h.progress.at(-1);
    expect(last?.kind).toBe('tail');
    expect(voiceRows(last)).toMatchObject([{ complete: false, r2Key: recordingKey(1, 1) }]);
    expect(partsLeft(h)).toEqual([]);
    const suspendFile = objectText(h.evidence, evidenceKeys(ORG, SESSION).suspend);
    expect(JSON.parse(suspendFile)).toEqual(last);
    expect(chainKinds(objectText(h.evidence, evidenceKeys(ORG, SESSION).chain)).at(-1)).toBe(
      'tail_close',
    );
  });
});

describe('a chunk is a contact, and a lost answer is given again', () => {
  it('chunks alone keep a session running: no outage, no pause (A-1)', async () => {
    const page = await voicePage();
    const { h } = page;
    const [body = new Uint8Array()] = take();
    await page.start(Q1);
    for (let n = 0; n < 4; n += 1) {
      h.clock.ms += 100 * S;
      expect(await page.chunk(Q1, n, body)).toMatchObject({ ok: true });
    }
    const meta = h.kv.get<{ conn: object }>('meta');
    expect(meta?.conn).toMatchObject({ L: h.clock.ms, outageCount: 0, creditedSeconds: 0 });
  });

  it('a chunk that was stored is acknowledged again, also once the session is settled', async () => {
    const page = await voicePage();
    const { h } = page;
    const chunks = take();
    await page.start(Q1);
    await page.chunk(Q1, 0, chunks[0] ?? new Uint8Array());
    await page.finish(Q1, chunks);
    await page.submit();
    const last = chunks[1] ?? new Uint8Array();
    await page.chunk(Q1, 1, last);
    await alarms(h);
    expect(h.queue.sent).toHaveLength(1);
    const writes = h.ops.length;
    expect(await page.chunk(Q1, 1, last)).toEqual({ ok: true, chunk: 1 });
    const closed = { ok: false, error: 'upload_closed' };
    expect(await page.chunk(Q1, 1, chunks[0] ?? last)).toEqual(closed);
    expect(await page.chunk(Q1, 2, last)).toEqual(closed);
    expect(h.ops).toHaveLength(writes);
    // A withdrawal is said first.
    await h.core.withdrawAfterEnd();
    expect(await page.chunk(Q1, 1, last)).toEqual({ ok: false, error: 'withdrawn' });
  });

  it('a new login’s tail grant delivers them on a suspended session', async () => {
    const page = await voicePage();
    const { h } = page;
    const chunks = take();
    await page.start(Q1);
    await page.chunk(Q1, 0, chunks[0] ?? new Uint8Array());
    h.clock.ms = suspendAlarm(h.clock.ms) + 1;
    await alarms(h);
    const nonce = 'session-nonce-0002-abcdef';
    const login = await h.core.start(startInput(h.sha256, { nonce }));
    expect(login).toMatchObject({ kind: 'suspended', tail: true });
    page.auth = { ...AUTH, nonce };
    expect(await page.chunk(Q1, 1, chunks[1] ?? new Uint8Array())).toEqual({ ok: true, chunk: 1 });
    page.auth = { ...AUTH, nonce: 'session-nonce-0009-abcdef' };
    expect(await page.chunk(Q1, 2, chunks[1] ?? new Uint8Array())).toMatchObject({
      error: 'superseded',
    });
  });
});

describe('PUT /v1/session/voice/:position/:attempt/:chunk', () => {
  const setup = async () => {
    const h = await sessionHarness({ pkg: makePackageV3() });
    const { token, view } = await h.startSession();
    await h.request('GET', `/v1/session/items/${Q1}`, { token });
    const events = [vStart(1, Q1)];
    await h.request('POST', '/v1/session/events', {
      token,
      json: { streamId: view.streamId, events },
    });
    const put = async (path: string, body: Uint8Array, headers: Record<string, string> = {}) =>
      h.request('PUT', `/v1/session/voice/${path}`, {
        token,
        body,
        headers: {
          'content-type': 'audio/webm; codecs="opus"',
          'x-chunk-sha256': await sha256HexBytes(body),
          ...headers,
        },
      });
    return { h, token, put };
  };

  it('stores a chunk, its type written as Firefox does', async () => {
    const { h, put } = await setup();
    const res = await put(`${Q1}/1/0`, take()[0] ?? none);
    expect(res.status).toBe(200);
    expect(VoiceChunkRes.parse(await res.json())).toEqual({ chunk: 0, received: true });
    const session = h.session.sessions.get(INVITATION);
    // The bytes are in R2 and not in the object.
    expect(session?.kv.largestEntry).toBeLessThan(40_000);
    expect([...h.evidence.objects.keys()].some((k) => k.startsWith('voice-parts/'))).toBe(true);
  });

  it('answers each refusal with its code', async () => {
    const { h, token, put } = await setup();
    const [body = new Uint8Array()] = take();
    const over = new Uint8Array(VOICE_POLICY_V1.chunkMaxBytes + 1);
    const cases: [string, Uint8Array, Record<string, string>, number, string][] = [
      ['0/1/0', body, {}, 400, 'bad_request'],
      [`${Q1}/3/0`, body, {}, 400, 'bad_request'],
      [`${Q1}/1/01`, body, {}, 400, 'bad_request'],
      [`${Q1}/1/0`, body, { 'content-type': 'audio/wav' }, 415, 'bad_media'],
      [`${Q1}/1/0`, body, { 'x-chunk-sha256': 'nope' }, 400, 'bad_request'],
      [`${Q1}/1/0`, body, { 'x-chunk-sha256': 'b'.repeat(64) }, 400, 'bad_request'],
      [`${Q1}/1/0`, over, {}, 413, 'too_large'],
      [`${Q2}/1/0`, body, {}, 409, 'conflict'],
    ];
    for (const [path, bytes, headers, status, error] of cases) {
      const res = await put(path, bytes, headers);
      expect(res.status, path).toBe(status);
      expect(await res.json()).toEqual({ error });
    }
    const anonymous = await h.request('PUT', `/v1/session/voice/${Q1}/1/0`, { body });
    expect(anonymous.status).toBe(401);
    await h.request('POST', '/v1/session/withdraw', { token, json: { confirm: 'withdraw' } });
    expect(await (await put(`${Q1}/1/0`, body)).json()).toEqual({ error: 'withdrawn' });
  });
});
