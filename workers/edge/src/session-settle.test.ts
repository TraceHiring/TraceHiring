// AT-M3b-31, edge half (specs/m3b-candidate-experience.md B-19, B-20, E5 to E7; SR-1, SEC-1, SEC-2, SEC-10, SEC2-1, SEC2-3): the
// 15 minutes after the end. The receipt is final at once; only what was recorded by then may still arrive; the chain, the
// buffer key and the one final mirror wait until every recording is here or the window ends, whether or not the page comes
// back. Synthetic audio only.
import { SessionMirrorMessage, SessionStartResM3b } from '@trace/shared/contracts/candidate';
import { verifyChain } from '@trace/shared/session-chain';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sha256HexBytes } from './encoding.js';
import { objectText } from './edge.test-helpers.js';
import { evidenceKeys, GRACE_MS } from './session-core.js';
import { uploadDeadline } from './session-voice.js';
import { VOICE_GIVE_UP_MS } from './session-voice-desk.js';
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
} from './session-voice.test-helpers.js';
import {
  AUTH,
  finalsOf,
  finish,
  heartbeat,
  liveView,
  makePackageV3,
  postEvents,
  sessionHarness,
  startInput,
  suspendAlarm,
  text,
  VOICE,
} from './session.test-helpers.js';
import { INVITATION, ORG, SESSION } from './token.test-helpers.js';

const MIN = 60 * S;
const KEY = 'k'.repeat(43);
const NEW = { ...AUTH, nonce: 'session-nonce-0002-abcdef' };
const none = new Uint8Array();
const files = evidenceKeys(ORG, SESSION);
const chainOf = (page: VoicePage) =>
  objectText(page.h.evidence, files.chain)
    .trimEnd()
    .split('\n')
    .map((l) => JSON.parse(l) as { kind: string; data?: unknown });
const upload = (page: VoicePage) => page.h.kv.get<{ until: number; closed: boolean }>('meta');

/** Three chunks of a recording, the first here; `bound`: its manifest is acknowledged. Then the submit. */
const submitted = async (bound = true) => {
  const page = await voicePage();
  const chunks = take(1, 15, 3);
  await page.h.core.bufferKey(AUTH, KEY);
  await page.start(Q1);
  page.h.clock.ms += 15 * S;
  await page.chunk(Q1, 0, chunks[0] ?? none);
  if (bound) await page.finish(Q1, chunks);
  const receipt = await page.submit();
  if (!receipt.ok) throw new Error(receipt.error);
  return { page, chunks, end: page.h.clock.ms, receipt: receipt.receipt };
};

/** The same recording, of a test that silence put on hold: the tail window is open for its other pieces. */
const suspendedWithPiece = async () => {
  const page = await voicePage();
  const { h } = page;
  const chunks = take(1, 15, 3);
  await h.core.bufferKey(AUTH, KEY);
  await page.start(Q1);
  h.clock.ms += 15 * S;
  await page.chunk(Q1, 0, chunks[0] ?? none);
  await page.finish(Q1, chunks);
  h.clock.ms = suspendAlarm(h.clock.ms);
  await alarms(h);
  expect(h.kv.get('meta')).toMatchObject({ state: 'suspended_awaiting_reschedule' });
  return page;
};

type Ended = 'submitted' | 'on hold';
const ended = async (kind: Ended) =>
  kind === 'submitted' ? (await submitted()).page : suspendedWithPiece();
/** The last moment of the window that a recording of an ended test may still use. */
const windowEnd = (page: VoicePage): number => {
  const meta = page.h.kv.get<{
    settle?: { until: number };
    conn: { tailWindowEnd: number | null };
  }>('meta');
  const end = meta?.settle?.until ?? meta?.conn.tailWindowEnd;
  if (end == null) throw new Error('no window');
  return end;
};

describe('the settle window (B-20)', () => {
  it('receipt at once; the chain, the key and the mirror wait; the last chunk ends it', async () => {
    const { page, chunks, end, receipt } = await submitted();
    const { h } = page;
    expect(receipt.submittedAt).toBe(new Date(end).toISOString());
    expect(h.queue.sent).toEqual([]);
    expect(h.kv.get('bufkey')).toBe(KEY);
    expect(h.alarm.at).toBe(end + 15 * MIN + 1);
    expect(await page.submit()).toEqual({ ok: true, receipt });

    h.clock.ms += 3 * MIN;
    await page.chunk(Q1, 1, chunks[1] ?? none);
    await alarms(h);
    expect(h.queue.sent).toEqual([]);
    h.clock.ms += S;
    expect(await page.chunk(Q1, 2, chunks[2] ?? none)).toMatchObject({ ok: true });
    await alarms(h);

    expect(h.kv.get('bufkey')).toBeUndefined();
    expect(h.queue.sent).toHaveLength(1);
    const final = SessionMirrorMessage.parse(h.queue.sent[0]);
    expect(final).toMatchObject({ state: 'submitted', submittedAt: receipt.submittedAt });
    expect(voiceRows(final)).toMatchObject([
      { complete: true, chunksAfterEnd: 2, failure: null, r2Key: recordingKey(1, 1) },
    ]);
    const chain = chainOf(page);
    expect(chain.slice(-3).map((e) => e.kind)).toEqual(['voice_complete', 'settle', 'finalise']);
    expect(chain.at(-2)?.data).toEqual({ complete: 1, incomplete: 0 });
    const text = objectText(h.evidence, files.chain).trimEnd().split('\n');
    const { chainHead: head = '', chainLength: length = 0 } = final.authority ?? {};
    expect(verifyChain(SESSION, text, { head, length })).toMatchObject({ ok: true });
    expect(partsLeft(h)).toEqual([]);
    expect(h.alarm.at).toBeNull();
  });

  it('nothing outstanding: the final mirror goes with the submit, without a settle entry', async () => {
    const page = await voicePage();
    await page.start(Q1);
    const chunks = take();
    await page.upload(Q1, chunks);
    await page.finish(Q1, chunks);
    await alarms(page.h);
    await page.submit();
    expect(page.h.queue.sent).toHaveLength(1);
    expect(chainOf(page).map((e) => e.kind)).not.toContain('settle');
  });

  it('a page that never comes back: the alarm at the end of the window finishes alone', async () => {
    const { page, chunks, end } = await submitted();
    const { h } = page;
    // Chunk 2 without chunk 1: only what follows on from the first is put together.
    await page.chunk(Q1, 2, chunks[2] ?? none);
    await alarms(h, 1);
    expect(h.clock.ms).toBe(end + 15 * MIN + 1);
    expect(h.queue.sent).toHaveLength(1);
    expect(h.evidence.objects.get(recordingKey(1, 1))?.body).toEqual(chunks[0]);
    expect(voiceRows(h.queue.sent[0])).toMatchObject([
      {
        complete: false,
        failure: 'incomplete',
        r2Key: recordingKey(1, 1),
        sha256: await sha256HexBytes(chunks[0] ?? none),
        bytes: chunks[0]?.length,
        chunksAfterEnd: 1,
      },
    ]);
    expect(chainOf(page).at(-2)).toMatchObject({
      kind: 'settle',
      data: { complete: 0, incomplete: 1 },
    });
    expect(h.kv.get('bufkey')).toBeUndefined();
    expect(partsLeft(h)).toEqual([]);
    expect(await page.chunk(Q1, 1, chunks[1] ?? none)).toEqual({
      ok: false,
      error: 'upload_closed',
    });
  });

  // It is deleted again with the last message, which can be hours later: only the wait for storage tells the two apart.
  it.each<Ended>(['submitted', 'on hold'])(
    '%s: the buffer key goes when the window ends, also while the last message still waits (M3B-REV-25)',
    async (kind) => {
      const page = await ended(kind);
      const { h } = page;
      const sent = () => [...h.queue.sent, ...h.progress.filter((m) => m.kind === 'tail')];
      h.evidence.state.failGets = 100_000;
      const until = windowEnd(page);
      // The window's last moment is still in it.
      h.clock.ms = until;
      await h.core.alarm();
      expect(h.kv.get('bufkey')).toBe(KEY);
      expect(h.alarm.at).toBe(until + 1);
      await alarms(h, 1);
      expect(h.kv.get('bufkey')).toBeUndefined();
      expect(stored(h, Q1)).toMatchObject({ state: 'recorded', closing: true });
      expect(sent()).toEqual([]);
    },
  );

  it('the auto-submit at the deadline opens the same window', async () => {
    const page = await voicePage();
    const { h } = page;
    const deadline = h.kv.get<{ deadlineAt: number }>('meta')?.deadlineAt ?? 0;
    await page.wait(deadline - 30 * S - h.clock.ms);
    await page.start(Q1);
    await page.wait(20 * S);
    await alarms(h, 1);
    expect(h.clock.ms).toBe(deadline + GRACE_MS);
    expect(h.queue.sent).toEqual([]);
    expect(h.alarm.at).toBe(deadline + GRACE_MS + 15 * MIN + 1);
    // The page comes back after the auto-submit: what it recorded before is still taken.
    const [late = none] = take(1, 5, 1);
    expect(await page.chunk(Q1, 0, late)).toEqual({ ok: true, chunk: 0 });
    await alarms(h, 1);
    expect(h.queue.sent[0]).toMatchObject({ state: 'auto_submitted' });
    expect(h.evidence.objects.get(recordingKey(1, 1))?.body).toEqual(late);
    expect(voiceRows(h.queue.sent[0])).toMatchObject([
      { r2Key: recordingKey(1, 1), failure: 'no_audio', complete: false, chunksAfterEnd: 1 },
    ]);
  });
});

describe('what is taken after the end (SEC-1, SEC-2, SEC2-1)', () => {
  it('a recording bound before it: only its own chunks', async () => {
    const { page, chunks } = await submitted();
    const writes = page.h.ops.length;
    expect(await page.chunk(Q1, 1, take(9)[1] ?? none)).toEqual({ ok: false, error: 'conflict' });
    expect(page.h.ops).toHaveLength(writes);
    expect(await page.chunk(Q1, 1, chunks[1] ?? none)).toMatchObject({ ok: true });
  });

  it('a made-up manifest before the end does not open the door for audio made after it', async () => {
    const page = await voicePage();
    await page.start(Q1);
    await page.finish(Q1, [new Uint8Array([1])], { durationMs: 1 });
    await page.submit();
    for (const [i, body] of take(4).entries()) {
      expect(await page.chunk(Q1, i, body)).toEqual({ ok: false, error: 'conflict' });
    }
    expect(partsLeft(page.h)).toEqual([]);
  });

  it('the one recording that ran at the end, as long as it can have been by then, and its manifest', async () => {
    const { page, chunks } = await submitted(false);
    const { h } = page;
    // 15 s to the end and 5 s of slack: 20 s, so at most 6 chunks.
    expect(stored(h, Q1).allowedMs).toBe(20 * S);
    expect(await page.chunk(Q1, 6, chunks[1] ?? none)).toEqual({ ok: false, error: 'too_large' });
    const long = await manifest(page.seq + 1, Q1, chunks, { durationMs: 21_001 });
    const refused = await page.send(long);
    expect(refused).toMatchObject({ ok: true, refusedSeqs: [page.seq + 1] });
    page.seq += 1;
    expect(await page.finish(Q1, chunks)).toMatchObject({ state: 'submitted' });
    await page.upload(Q1, chunks.slice(0, 1));
    await page.chunk(Q1, 1, chunks[1] ?? none);
    await page.chunk(Q1, 2, chunks[2] ?? none);
    await alarms(h);
    expect(voiceRows(h.queue.sent[0])).toMatchObject([{ complete: true, durationMs: 15_000 }]);
    // The manifest came after the submit: the chain and the last event number count it, the receipt does not move.
    expect(h.queue.sent[0]?.lastEventSeq).toBe(h.kv.get<{ gseqHw: number }>('meta')?.gseqHw);
  });

  it('a stream whose carry window is over delivers no manifest, though the settle window is open', async () => {
    const page = await voicePage();
    const { h } = page;
    const old = { stream: page.stream, seq: page.seq };
    await page.start(Q1);
    h.clock.ms += 200 * S;
    const view = liveView(await h.core.attach(AUTH));
    page.stream = view.streamId;
    page.seq = 0;
    await page.wait(10 * MIN);
    await page.submit();
    const events = [await manifest(old.seq + 2, Q1, take())];
    const carry = { streamId: page.stream, origin: { streamId: old.stream }, events };
    h.clock.ms += 6 * MIN;
    expect(await h.core.events(AUTH, carry)).toMatchObject({
      ok: false,
      error: 'stream_closed',
      streamId: old.stream,
    });
    expect(upload(page)).toMatchObject({ settle: { closed: false } });
  });

  it('no start, no answer, no signal: acknowledged, answers named as refused, nothing kept', async () => {
    const { page } = await submitted(false);
    const events = page.h.kv.list({ prefix: 'ev:' });
    const before = [...events].length;
    const [a, b, c] = [page.next(), page.next(), page.next()];
    const out = await page.send(heartbeat(a), text(b, 1, 0, 0, 'late'), vStart(c, Q2));
    // The start too (W3-1): its page must send none of its sound.
    expect(out).toMatchObject({ ok: true, ackSeq: c, refusedSeqs: [b, c] });
    expect([...page.h.kv.list({ prefix: 'ev:' })]).toHaveLength(before);
    expect(await page.h.core.item(AUTH, Q1)).toEqual({ ok: false, error: 'closed' });
  });

  it('an older recording without a manifest is closed at the end, with what came of it', async () => {
    const page = await voicePage();
    const [one = none, two = none] = take(1);
    await page.start(Q1);
    await page.chunk(Q1, 0, one);
    await page.serve(Q2);
    await page.wait(96 * S);
    await page.start(Q2);
    await page.submit();
    expect(await page.chunk(Q1, 1, two)).toEqual({ ok: false, error: 'upload_closed' });
    expect(await page.chunk(Q2, 0, one)).toMatchObject({ ok: true });
    await alarms(page.h);
    expect(recordings(page.h)).toEqual([recordingKey(1, 1)]);
  });

  it('the latest one is closed too when its section was finished before the end (W1-17)', async () => {
    const page = await voicePage();
    const [one = none, two = none] = take(1);
    await page.start(Q1);
    await page.chunk(Q1, 0, one);
    await page.must(finish(page.next(), VOICE));
    await page.submit();
    expect(await page.chunk(Q1, 1, two)).toEqual({ ok: false, error: 'upload_closed' });
    await alarms(page.h);
    expect(voiceRows(page.h.queue.sent[0])).toMatchObject([
      { complete: false, r2Key: recordingKey(1, 1), chunksAfterEnd: 0 },
    ]);
  });

  it('a recording that was already whole at the submit is only waited for, for a moment', async () => {
    const page = await voicePage();
    const chunks = take();
    await page.start(Q1);
    await page.upload(Q1, chunks);
    await page.finish(Q1, chunks);
    await page.submit();
    expect(page.h.queue.sent).toEqual([]);
    await alarms(page.h);
    expect(voiceRows(page.h.queue.sent[0])).toMatchObject([{ complete: true, chunksAfterEnd: 0 }]);
  });
});

describe('a chunk that R2 is still taking (interleavings)', () => {
  /** Runs `step` while the put of chunk 1 is on its way. */
  const during = async (page: VoicePage, chunks: Uint8Array[], step: () => Promise<unknown>) => {
    const { bucket } = page.h.evidence;
    const put = bucket.put.bind(bucket);
    let done = false;
    bucket.put = async (key, body, options) => {
      if (!done && key.includes('/1-')) {
        done = true;
        await step();
      }
      return put(key, body, options);
    };
    return page.chunk(Q1, 1, chunks[1] ?? none);
  };

  it('when the test is submitted: it counts, and its receipt is not lost', async () => {
    const page = await voicePage();
    const chunks = take();
    await page.start(Q1);
    await page.chunk(Q1, 0, chunks[0] ?? none);
    await page.finish(Q1, chunks);
    expect(await during(page, chunks, () => page.submit())).toMatchObject({ ok: true });
    await alarms(page.h);
    expect(page.h.queue.sent).toHaveLength(1);
    expect(voiceRows(page.h.queue.sent[0])).toMatchObject([{ complete: true, chunksAfterEnd: 1 }]);
  });

  it('when the window ends: it is refused and does not stay, and the final is sent once', async () => {
    const { page, chunks } = await submitted();
    const out = await during(page, chunks, () => alarms(page.h, 1));
    expect(out).toEqual({ ok: false, error: 'upload_closed' });
    await alarms(page.h);
    expect(partsLeft(page.h)).toEqual([]);
    expect(page.h.queue.sent).toHaveLength(1);
    expect(page.h.evidence.objects.get(recordingKey(1, 1))?.body).toEqual(chunks[0]);
  });

  it('when a retake is served in its place: it is refused, and the first chunk is what is kept', async () => {
    const page = await voicePage();
    const chunks = take();
    await page.start(Q1);
    await page.wait(20 * S);
    await page.chunk(Q1, 0, chunks[0] ?? none);
    const out = await during(page, chunks, () => page.retake(Q1));
    expect(out).toEqual({ ok: false, error: 'upload_closed' });
    await alarms(page.h);
    expect(stored(page.h, Q1)).toMatchObject({ state: 'incomplete', failure: 'no_audio' });
    expect(page.h.evidence.objects.get(recordingKey(1, 1))?.body).toEqual(chunks[0]);
    expect(partsLeft(page.h)).toEqual([]);
  });

  it('two alarms at once put one recording together and send one final', async () => {
    const { page, chunks } = await submitted();
    await page.chunk(Q1, 1, chunks[1] ?? none);
    await page.chunk(Q1, 2, chunks[2] ?? none);
    await Promise.all([page.h.core.alarm(), page.h.core.alarm()]);
    await alarms(page.h);
    expect(page.h.queue.sent).toHaveLength(1);
    expect(chainOf(page).filter((e) => e.kind === 'voice_complete')).toHaveLength(1);
  });
});

describe('a new login in the window (E7, SEC2-7)', () => {
  it('gets the receipt and a grant for the chunks and the buffer key, and nothing else', async () => {
    const { page, chunks, receipt } = await submitted();
    const { h } = page;
    const again = await h.core.start(startInput(h.sha256, { nonce: NEW.nonce }));
    expect(again).toMatchObject({ kind: 'submitted', receipt, settle: { bufferKey: KEY } });
    const other = new VoicePage(h, page.stream);
    other.auth = NEW;
    other.seq = page.seq;
    const closed = { ok: false, error: 'closed' };
    expect(await h.core.attach(NEW)).toEqual(closed);
    expect(await other.submit()).toEqual(closed);
    expect(await other.send(await manifest(other.next(), Q1, chunks))).toEqual(closed);
    expect(await h.core.item(NEW, Q1)).toEqual(closed);
    expect(await h.core.media(NEW, 'a'.repeat(64))).toEqual({ ok: false, error: 'invalid_link' });
    expect(await h.core.bufferKey(NEW, 'z'.repeat(43))).toEqual({ ok: true, key: KEY });
    expect(await other.chunk(Q1, 1, chunks[1] ?? none)).toMatchObject({ ok: true });
    // The page that submitted keeps its own token: a reload of the receipt shows it, with the key.
    expect(await h.core.attach(AUTH)).toMatchObject({ kind: 'live', bufferKey: KEY });
    expect(await page.chunk(Q1, 2, chunks[2] ?? none)).toMatchObject({ ok: true });
    await alarms(h);
    const after = await h.core.start(startInput(h.sha256, { nonce: 'session-nonce-0003-abcdef' }));
    expect(after).toMatchObject({ kind: 'submitted', settle: null });
    expect(await h.core.bufferKey(NEW, KEY)).toEqual(closed);
    expect(await h.core.attach(AUTH)).not.toHaveProperty('bufferKey');
  });

  // The ack of the start may never have reached the page that recorded: the list is how the next one learns that it counts.
  it('the grant lists what the edge has as begun, as every ack does, and no question that was only served', async () => {
    const place = { position: Q1, attempt: 1, retakeOffered: false };
    const login = async ({ h }: VoicePage) => {
      const out = await h.core.start(startInput(h.sha256, { nonce: NEW.nonce }));
      return out.ok && out.kind === 'submitted' ? out.settle : null;
    };
    // Its manifest never came.
    expect(await login((await submitted(false)).page)).toEqual({
      ...{ bufferKey: KEY, voice: [{ ...place, state: 'open' }] },
    });
    // The next question was only looked at.
    const page = await voicePage();
    await page.start(Q1);
    await page.finish(Q1, take());
    await page.serve(Q2);
    await page.submit();
    expect(await login(page)).toEqual({ voice: [{ ...place, state: 'recorded' }] });
  });

  it('two newer logins at a time, and the page that submitted; a third login ends the first', async () => {
    const { page, chunks } = await submitted();
    const { h } = page;
    const nonces = [2, 3, 4].map((n) => `session-nonce-000${n}-abcdef`);
    const as = (nonce: string) => {
      page.auth = { ...AUTH, nonce };
      return page.chunk(Q1, 1, chunks[1] ?? none);
    };
    for (const nonce of nonces.slice(0, 2)) await h.core.start(startInput(h.sha256, { nonce }));
    for (const nonce of nonces.slice(0, 2)) expect(await as(nonce)).toMatchObject({ ok: true });
    await h.core.start(startInput(h.sha256, { nonce: nonces[2] ?? '' }));
    expect(await as(nonces[0] ?? '')).toEqual({ ok: false, error: 'superseded' });
    for (const nonce of nonces.slice(1)) expect(await as(nonce)).toMatchObject({ ok: true });
    expect(await as(AUTH.nonce)).toMatchObject({ ok: true });
  });

  it('through the routes: the token works for the voice route', async () => {
    const h = await sessionHarness({ pkg: makePackageV3() });
    const { token, view } = await h.startSession();
    await h.request('GET', `/v1/session/items/${Q1}`, { token });
    const chunks = take();
    const events = [vStart(1, Q1), await manifest(2, Q1, chunks)];
    await postEvents(h, token, view.streamId, events);
    const submit = await h.request('POST', '/v1/session/submit', {
      token,
      json: { streamId: view.streamId, finalSeq: 2 },
    });
    expect(submit.status).toBe(200);
    h.clock.ms += 30 * S;
    const lobby = await h.login();
    const res = await h.request('POST', '/v1/session/start', {
      token: lobby,
      json: { rulesAcknowledged: true, photo: { skippedReason: 'declined' } },
    });
    const body = SessionStartResM3b.parse(await res.json());
    if (!('state' in body) || body.state !== 'submitted') throw new Error('not submitted');
    const grant = body.settle?.sessionToken ?? '';
    expect(body.settle?.voice).toEqual([
      { position: Q1, attempt: 1, state: 'recorded', retakeOffered: false },
    ]);
    for (const [i, chunk] of chunks.entries()) {
      const put = await h.request('PUT', `/v1/session/voice/${Q1}/1/${i}`, {
        token: grant,
        body: chunk,
        headers: {
          'content-type': 'audio/webm;codecs=opus',
          'x-chunk-sha256': await sha256HexBytes(chunk),
        },
      });
      expect(put.status).toBe(200);
    }
    const session = h.session.sessions.get(INVITATION);
    for (let n = 0; n < 4; n += 1) await session?.core.alarm();
    expect(finalsOf(h.queue.sent)).toHaveLength(1);
    expect(voiceRows(finalsOf(h.queue.sent)[0])).toMatchObject([{ complete: true }]);
  });
});

describe('a withdrawal in the window (§3.6 after_end)', () => {
  it('ends it at once: no key, no parts, nothing put together; the final mirror carries the time', async () => {
    const { page, chunks } = await submitted();
    const { h } = page;
    h.clock.ms += MIN;
    expect(await h.core.withdrawAfterEnd()).toEqual({
      ok: true,
      mirrorFollows: true,
      duringTest: false,
    });
    expect(h.kv.get('bufkey')).toBeUndefined();
    expect(await page.chunk(Q1, 1, chunks[1] ?? none)).toEqual({ ok: false, error: 'withdrawn' });
    await alarms(h);
    expect(partsLeft(h)).toEqual([]);
    expect(recordings(h)).toEqual([]);
    expect(h.queue.sent).toHaveLength(1);
    expect(h.queue.sent[0]).toMatchObject({
      state: 'submitted',
      withdrawnAfterEndAt: new Date(h.clock.ms).toISOString(),
    });
    expect(voiceRows(h.queue.sent[0])).toMatchObject([{ r2Key: null, complete: false }]);
    expect(
      chainOf(page)
        .slice(-3)
        .map((e) => e.kind),
    ).toEqual(['withdraw_after_end', 'settle', 'finalise']);
    // Again: the same answer, and nothing more is sent.
    expect(await h.core.withdrawAfterEnd()).toEqual({
      ok: true,
      mirrorFollows: true,
      duringTest: false,
    });
    expect(h.alarm.at).toBeNull();
  });

  it('while the object is being put together: it does not stay', async () => {
    const { page } = await submitted();
    const { h } = page;
    const put = h.evidence.bucket.put.bind(h.evidence.bucket);
    let during: unknown;
    h.evidence.bucket.put = async (key, body, options) => {
      if (during === undefined && key.includes('/voice/')) during = await h.core.withdrawAfterEnd();
      return put(key, body, options);
    };
    await alarms(h, 1);
    expect(during).toEqual({ ok: true, mirrorFollows: true, duringTest: false });
    expect(recordings(h)).toEqual([]);
    expect(partsLeft(h)).toEqual([]);
    expect(h.queue.sent).toHaveLength(1);
  });
});

describe('R2 down (at-least-once, exactly-once)', () => {
  it('at the end of the window: the final waits, the alarm asks again, one object and one mirror result', async () => {
    const { page, end } = await submitted();
    const { h } = page;
    h.evidence.state.failGets = 3;
    await alarms(h, 4);
    expect(h.clock.ms).toBeGreaterThan(end + 15 * MIN + 60 * S);
    expect(h.queue.sent).toHaveLength(1);
    expect(recordings(h)).toEqual([recordingKey(1, 1)]);
  });

  it('for six hours: the recording is given up, one line says so with ids only, and the final goes', async () => {
    const { page, end } = await submitted();
    const { h } = page;
    h.evidence.state.failGets = 100_000;
    while (h.queue.sent.length === 0 && h.alarm.at !== null) await alarms(h, 1);
    expect(h.clock.ms).toBeGreaterThanOrEqual(end + 15 * MIN + VOICE_GIVE_UP_MS);
    expect(voiceRows(h.queue.sent[0])).toMatchObject([{ r2Key: null, failure: 'incomplete' }]);
    const lines = h.lines.map((l) => JSON.parse(l) as { event: string; data: object });
    expect(lines.map((l) => [l.event, Object.keys(l.data).sort()])).toEqual([
      ['session.voice_lost', ['failures', 'sessionId']],
    ]);
  });

  /** Written out, not taken from the code: how long after the window's end storage is still asked. */
  const SIX_HOURS = 6 * 60 * MIN;
  it.each<Ended>(['submitted', 'on hold'])(
    '%s: it still asks just before the six hours are over, and gives up at that moment (M3B-REV-25)',
    async (kind) => {
      /** The first pass at or after the window's end has failed; the next one comes `after` ms after that end. */
      const passAt = async (after: number) => {
        const page = await ended(kind);
        const { h } = page;
        h.evidence.state.failGets = 100_000;
        while (stored(h, Q1).closing !== true) await alarms(h, 1);
        const end = windowEnd(page);
        expect(h.clock.ms - end).toBeLessThanOrEqual(1);
        h.clock.ms = end + after;
        const asked = h.evidence.state.failGets;
        await h.core.alarm();
        // Whatever comes of it, storage was asked in this pass.
        expect(h.evidence.state.failGets).toBeLessThan(asked);
        const lost = h.lines.filter((l) => l.includes('session.voice_lost'));
        return { state: stored(h, Q1).state, lost: lost.length };
      };
      expect(await passAt(SIX_HOURS - 1)).toEqual({ state: 'recorded', lost: 0 });
      expect(await passAt(SIX_HOURS)).toEqual({ state: 'incomplete', lost: 1 });
    },
  );

  it('parts that could not be deleted are deleted later, and hold nothing up', async () => {
    const { page, chunks } = await submitted();
    const { h } = page;
    const remove = h.evidence.bucket.delete.bind(h.evidence.bucket);
    h.evidence.bucket.delete = () => Promise.reject(new Error('down'));
    await page.chunk(Q1, 1, chunks[1] ?? none);
    await page.chunk(Q1, 2, chunks[2] ?? none);
    await alarms(h);
    expect(h.queue.sent).toHaveLength(1);
    expect(partsLeft(h)).toHaveLength(3);
    h.evidence.bucket.delete = remove;
    await alarms(h, 1);
    expect(partsLeft(h)).toEqual([]);
    expect(h.alarm.at).toBeNull();
    expect(upload(page)).not.toHaveProperty('settle');
  });
});

describe('uploadDeadline', () => {
  it('is no limit while the test runs, and never later than the window once it is over', () => {
    const at = fc.integer({ min: 1_700_000_000_000, max: 1_900_000_000_000 });
    fc.assert(
      fc.property(at, at, (endAt, tailWindowEnd) => {
        expect(uploadDeadline({ state: 'in_progress', endAt, tailWindowEnd })).toBe(Infinity);
        expect(uploadDeadline({ state: 'ended', endAt, tailWindowEnd })).toBe(endAt + 900_000);
        expect(uploadDeadline({ state: 'suspended', endAt, tailWindowEnd })).toBe(tailWindowEnd);
        expect(uploadDeadline({ state: 'withdrawn', endAt, tailWindowEnd })).toBe(-Infinity);
      }),
    );
  });

  it('decides what the object does, whenever the chunk comes', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 60 }),
        fc.integer({ min: 0, max: 1200 }),
        fc.boolean(),
        async (before, after, end) => {
          const page = await voicePage();
          const chunks = take(1, 15, 3);
          await page.start(Q1);
          await page.chunk(Q1, 0, chunks[0] ?? none);
          await page.finish(Q1, chunks);
          await page.wait((before + 1) * S);
          const endAt = page.h.clock.ms;
          if (end) await page.submit();
          else await page.wait((after % 600) * S + 1);
          if (end) page.h.clock.ms = endAt + after * S;
          const limit = uploadDeadline(end ? { state: 'ended', endAt } : { state: 'in_progress' });
          const out = await page.chunk(Q1, 1, chunks[1] ?? none);
          expect(out.ok).toBe(page.h.clock.ms <= limit);
          if (!out.ok) expect(out.error).toBe('upload_closed');
        },
      ),
      { numRuns: 60 },
    );
  });
});
