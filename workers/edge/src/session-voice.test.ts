// AT-M3b-15 (specs/m3b-candidate-experience.md B-16, B-19, §7.3, W0-17, W0-20): the chunk protocol of a voice answer. Which
// attempt takes a chunk, how large and how many, one body per index, R2 before the receipt, the manifest that binds the
// chunks, the assembled object with its hash and length, and what the session refuses once it is over. Synthetic audio.
import { VoiceChunkRes } from '@trace/shared/contracts/m3b';
import { SessionMirrorMessage } from '@trace/shared/contracts/candidate';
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
  makePackageV3,
  POOL,
  SECTION_SECONDS,
  sessionHarness,
  startCoreV3,
  startInput,
  suspendAlarm,
  VOICE_SECONDS,
} from './session.test-helpers.js';
import { INVITATION, ORG, SESSION } from './token.test-helpers.js';
import { mp4, ogg } from './voice.test-helpers.js';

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
    expect(answers.map((a) => (a.ok ? 'ok' : a.error)).sort()).toEqual(['conflict', 'ok']);
    expect(partsLeft(page.h)).toHaveLength(1);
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

  it('one recording at a time; a page that is gone does not hold the next question up', async () => {
    const page = await voicePage();
    const { h } = page;
    await page.start(Q1);
    await page.serve(Q2);
    await page.start(Q2);
    expect(stored(h, Q2).state).toBe('served');
    // A reload: the old page's recorder is gone with it.
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach');
    page.stream = attached.view.streamId;
    page.seq = 0;
    await page.start(Q2);
    expect(stored(h, Q2).state).toBe('open');
  });

  it('each page’s recording keeps its own bounds; after the end only the latest may still be sent (W1-15)', async () => {
    const page = await voicePage();
    const { h } = page;
    const [one = new Uint8Array(), two = new Uint8Array(), three = new Uint8Array()] = take(
      1,
      15,
      3,
    );
    await page.start(Q1);
    await page.chunk(Q1, 0, one);
    await page.serve(Q2);
    h.clock.ms += 5 * S;
    const attached = await h.core.attach(AUTH);
    if (!attached.ok || attached.kind !== 'live') throw new Error('attach');
    page.stream = attached.view.streamId;
    page.seq = 0;
    await page.start(Q2);
    await page.chunk(Q2, 0, one);
    expect(await page.chunk(Q1, 1, two)).toMatchObject({ ok: true });
    h.clock.ms += 5 * S;
    await page.submit();
    expect(await page.chunk(Q1, 2, three)).toEqual({ ok: false, error: 'upload_closed' });
    expect(await page.chunk(Q2, 1, two)).toMatchObject({ ok: true });
    expect([stored(h, Q1).allowedMs, stored(h, Q2).allowedMs]).toEqual([90 * S, 10 * S]);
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
    const page = await voicePage();
    await page.start(Q1);
    await page.chunk(Q1, 0, take()[0] ?? new Uint8Array());
    await page.serve(Q2);
    await page.wait(VOICE_SECONDS * S);
    await page.start(Q2);
    expect(stored(page.h, Q2).state).toBe('served');
    await page.wait(6 * S);
    await page.start(Q2);
    expect(stored(page.h, Q2).state).toBe('open');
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
    await page.chunk(Q1, 0, take()[0] ?? new Uint8Array());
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
    const res = await put(`${Q1}/1/0`, take()[0] ?? new Uint8Array());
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
