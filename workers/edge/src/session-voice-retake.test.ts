// AT-M3b-21 (specs/m3b-candidate-experience.md B-17, B-18, W0-16, W0-20; E4, E7, E11): one retake, only for a failure the object
// saw itself, only in place while the test runs, with another question of the pool. The first attempt and its audio are kept.
// Synthetic audio only.
import { ServedItemV3, SessionMirrorMessage } from '@trace/shared/contracts/candidate';
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
import { sha256HexSync } from '@trace/shared/sha256-sync';
import { describe, expect, it } from 'vitest';
import { objectText, serveNonce } from './edge.test-helpers.js';
import { sha256HexBytes } from './encoding.js';
import { evidenceKeys } from './session-core.js';
import { DRAW_PREFIX, type StoredDraw } from './session-core-v2.js';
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
  counterNonces,
  finish,
  heartbeat,
  INLINE,
  liveView,
  makePackageV3,
  mediaPath,
  OTHER_VOICE,
  POOL,
  postEvents,
  sessionHarness,
  startCoreV3,
  suspendAlarm,
  twoVoiceSections,
  VOICE,
  VOICE_POSITIONS,
} from './session.test-helpers.js';
import { ORG, SESSION } from './token.test-helpers.js';

const OFFERED = [{ position: Q1, attempt: 1, retakeOffered: true }];
const none = new Uint8Array();
const body = (seed = 1) => take(seed)[0] ?? new Uint8Array();
const failEvent = (seq: number, reason: string, attempt = 1) =>
  ({ seq, t: seq * 100, kind: 'voice.fail', item: Q1, attempt, reason }) as ClientEventV3;
/** An outage of `ms`, then the page attaches again as it does after one. */
const outage = async (page: VoicePage, ms: number): Promise<void> => {
  page.h.clock.ms += ms;
  const view = liveView(await page.h.core.attach(AUTH));
  page.stream = view.streamId;
  page.seq = 0;
};

/** Each condition of B-17, brought about on the first question. */
const FAILURES: [string, (page: VoicePage) => Promise<void>][] = [
  [
    'no_audio',
    async (page) => {
      await page.start(Q1);
      await page.wait(20 * S);
    },
  ],
  [
    'corrupt',
    async (page) => {
      await page.start(Q1);
      const out = await page.chunk(Q1, 0, new Uint8Array(500).fill(3));
      expect(out).toEqual({ ok: false, error: 'bad_media' });
    },
  ],
  [
    'interrupted',
    async (page) => {
      await page.start(Q1);
      await page.chunk(Q1, 0, body());
      await outage(page, 121 * S);
    },
  ],
];

describe('the failures the object sees (B-17)', () => {
  it.each(FAILURES)(
    '%s grants one retake, with another question in the same place',
    async (failure, bring) => {
      const page = await voicePage({}, {}, counterNonces());
      const { h } = page;
      page.auth = AUTH;
      // The counter nonces: the page reads the one it was served.
      const first = ServedItemV3.parse(await page.serve(Q1));
      const real = page.start.bind(page);
      page.start = (item, over = {}) => real(item, { n: first.nonce, ...over });
      await bring(page);
      expect(await page.voice()).toMatchObject(OFFERED);
      expect(stored(h, Q1).failure).toBe(failure);

      const again = ServedItemV3.parse(await page.retake(Q1));
      expect(again).toMatchObject({ position: Q1, sectionId: VOICE, kind: 'voice', attempt: 2 });
      expect(again.prompt).not.toBe(first.prompt);
      expect(again.nonce).not.toBe(first.nonce);
      expect(again.servedAt).toBe(new Date(h.clock.ms).toISOString());
      // The same one on every later call; the offer is taken.
      expect(await page.serve(Q1)).toEqual(again);
      expect((await page.voice()).map((v) => v.retakeOffered)).toEqual([false]);

      // The new attempt is answered; the old one takes nothing more.
      expect(await page.chunk(Q1, 1, body(2))).toEqual({ ok: false, error: 'conflict' });
      await real(Q1, { attempt: 2, n: again.nonce });
      const chunks = take(5);
      await page.upload(Q1, chunks, 2);
      await page.finish(Q1, chunks, { attempt: 2, n: again.nonce });
      await alarms(h);
      expect(stored(h, Q1, 2).state).toBe('complete');
      expect(partsLeft(h)).toEqual([]);

      await page.submit();
      const final = SessionMirrorMessage.parse(h.queue.sent[0]);
      if (final.v !== 2) throw new Error('v2');
      const [one, two] = final.served;
      expect(one).toMatchObject({ position: Q1, itemVersionId: stored(h, Q1).itemVersionId });
      expect(two).toEqual({
        position: Q1,
        sectionId: VOICE,
        itemVersionId: stored(h, Q1, 2).itemVersionId,
        servedAt: again.servedAt,
        nonceSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        attempt: 2,
        retakeOf: one?.itemVersionId,
        retakeReason: failure,
      });
      expect(final.draws.flatMap((d) => d.itemVersionIds)).not.toContain(two?.itemVersionId);
      const kept = failure === 'interrupted' ? recordingKey(1, 1) : null;
      expect(voiceRows(final)).toMatchObject([
        { attempt: 1, failure, complete: false, r2Key: kept },
        { attempt: 2, failure: null, complete: true, r2Key: recordingKey(1, 2) },
      ]);
      const chain = objectText(h.evidence, evidenceKeys(ORG, SESSION).chain);
      const entry = chain.split('\n').find((l) => l.includes('"kind":"retake"'));
      expect(JSON.parse(entry ?? '{}')).toMatchObject({
        data: { sectionId: VOICE, position: Q1, failure },
      });
    },
  );

  it('chunks that came before a manifest which does not name them make it corrupt; none is put together', async () => {
    const page = await voicePage();
    await page.start(Q1);
    await page.chunk(Q1, 0, body(7));
    const ack = await page.finish(Q1, take(1));
    expect(ack.voice).toMatchObject([{ state: 'incomplete', retakeOffered: true }]);
    await alarms(page.h);
    expect(stored(page.h, Q1).failure).toBe('corrupt');
    expect(partsLeft(page.h)).toEqual([]);
    expect(recordings(page.h)).toEqual([]);
  });

  it('an outage that cut into it: the retake and the label stay when every piece arrives after all (W1-13)', async () => {
    const page = await voicePage();
    const { h } = page;
    const chunks = take(1, 20, 4);
    const [one = none, two = none, three = none, four = none] = chunks;
    await page.start(Q1);
    h.clock.ms += 10 * S;
    await page.chunk(Q1, 0, one);
    await page.chunk(Q1, 1, two);
    const old = { stream: page.stream, seq: page.seq };
    await outage(page, 150 * S);
    // As the app does it: first what it kept, by carry and by the voice route, then the question.
    const events = [await manifest(old.seq + 1, Q1, chunks, { endedBy: 'pause' })];
    const carry = { streamId: page.stream, origin: { streamId: old.stream }, events };
    expect(await h.core.events(AUTH, carry)).toMatchObject({ ok: true });
    await page.chunk(Q1, 2, three);
    await page.chunk(Q1, 3, four);
    expect(await page.voice()).toMatchObject(OFFERED);
    await alarms(h);
    expect(await page.voice()).toMatchObject([{ state: 'complete', retakeOffered: true }]);

    expect(ServedItemV3.parse(await page.retake(Q1))).toMatchObject({ attempt: 2 });
    await page.submit();
    const final = SessionMirrorMessage.parse(h.queue.sent[0]);
    expect(voiceRows(final)).toMatchObject([
      { attempt: 1, complete: true, failure: 'interrupted', r2Key: recordingKey(1, 1) },
    ]);
    expect(final.served).toMatchObject([
      { itemVersionId: stored(h, Q1).itemVersionId },
      { attempt: 2, retakeReason: 'interrupted' },
    ]);
  });

  it('an outage after a missing first piece: `interrupted` replaces `no_audio`, and stays (B-17 d)', async () => {
    const page = await voicePage();
    const { h } = page;
    const chunks = take(1, 20, 4);
    await page.start(Q1);
    await page.wait(20 * S);
    expect(stored(h, Q1).failure).toBe('no_audio');
    const old = { stream: page.stream, seq: page.seq };
    await outage(page, 150 * S);
    const events = [await manifest(old.seq + 1, Q1, chunks, { endedBy: 'pause' })];
    const carry = { streamId: page.stream, origin: { streamId: old.stream }, events };
    expect(await h.core.events(AUTH, carry)).toMatchObject({ ok: true });
    await page.upload(Q1, chunks);
    await alarms(h);
    expect(await page.voice()).toMatchObject([{ state: 'complete', retakeOffered: true }]);
    expect(stored(h, Q1).failure).toBe('interrupted');
  });

  it('the same for a session that was suspended: its last message says `interrupted`', async () => {
    const page = await voicePage();
    const { h } = page;
    const chunks = take(1, 20, 4);
    await page.start(Q1);
    await page.wait(20 * S);
    expect(stored(h, Q1).failure).toBe('no_audio');
    h.clock.ms = suspendAlarm(h.clock.ms) + 1;
    await alarms(h);
    const events = [await manifest(page.seq + 1, Q1, chunks, { endedBy: 'pause' })];
    const tail = { streamId: page.stream, origin: { streamId: page.stream }, events };
    expect(await h.core.events(AUTH, tail)).toMatchObject({ ok: true });
    await page.upload(Q1, chunks);
    await alarms(h);
    expect(stored(h, Q1)).toMatchObject({ state: 'complete', failure: 'interrupted' });
    await alarms(h, 1);
    const row = { complete: true, failure: 'interrupted' };
    expect(voiceRows(h.progress.at(-1))).toMatchObject([row]);
  });

  it('the same when the question is asked for before the alarm put the pieces together', async () => {
    const page = await voicePage();
    const { h } = page;
    const chunks = take();
    await page.start(Q1);
    await page.chunk(Q1, 0, chunks[0] ?? none);
    await outage(page, 150 * S);
    await page.finish(Q1, chunks);
    await page.chunk(Q1, 1, chunks[1] ?? none);
    expect(ServedItemV3.parse(await page.retake(Q1))).toMatchObject({ attempt: 2 });
    await alarms(h);
    expect(stored(h, Q1)).toMatchObject({ state: 'complete', failure: 'interrupted' });
  });

  it('a short answer whose first piece never comes: the manifest does not hide it (W1-14)', async () => {
    const page = await voicePage();
    const chunks = take(1, 15, 3);
    await page.start(Q1);
    await page.wait(8 * S);
    await page.finish(Q1, chunks);
    await page.chunk(Q1, 1, chunks[1] ?? none);
    await page.wait(11 * S);
    expect((await page.voice())[0]?.retakeOffered).toBe(false);
    await page.wait(2 * S);
    expect(await page.voice()).toMatchObject([{ state: 'recorded', retakeOffered: true }]);
    expect(stored(page.h, Q1).failure).toBe('no_audio');
    expect(ServedItemV3.parse(await page.retake(Q1))).toMatchObject({ attempt: 2 });
    // Its pieces may still come (W1-20): with all of them nothing was lost.
    await alarms(page.h);
    expect(stored(page.h, Q1)).toMatchObject({ state: 'recorded', failure: 'no_audio' });
    await page.upload(Q1, chunks);
    await alarms(page.h);
    expect(stored(page.h, Q1)).toMatchObject({ state: 'complete', failure: null });
  });

  it('a part that changed or went missing in R2 is found when it is read again', async () => {
    for (const change of ['bytes', 'gone'] as const) {
      const page = await voicePage();
      const chunks = take(1);
      await page.start(Q1);
      await page.upload(Q1, chunks);
      const [, part = ''] = partsLeft(page.h);
      if (change === 'gone') page.h.evidence.objects.delete(part);
      else page.h.evidence.objects.set(part, { body: body(9) });
      await page.finish(Q1, chunks);
      await alarms(page.h);
      expect(await page.voice()).toMatchObject(OFFERED);
      expect(stored(page.h, Q1)).toMatchObject({ failure: 'corrupt', recording: null });
      expect(recordings(page.h)).toEqual([]);
    }
  });
});

describe('a retake is served when the candidate asks for it (W1-19)', () => {
  it.each(FAILURES)(
    '%s: a read answers the attempt the position is at and changes none',
    async (_f, bring) => {
      const page = await voicePage();
      const first = await page.serve(Q1);
      await bring(page);
      const before = stored(page.h, Q1);
      expect(await page.serve(Q1)).toEqual(first);
      expect(await page.serve(Q1)).toEqual(first);
      expect(stored(page.h, Q1)).toEqual(before);
      expect(await page.voice()).toMatchObject(OFFERED);

      const again = await page.retake(Q1);
      expect(again).toMatchObject({ attempt: 2 });
      // Its answer may be lost: asked again, and read again, it is the same one.
      expect(await page.retake(Q1)).toEqual(again);
      expect(await page.serve(Q1)).toEqual(again);
    },
  );

  it('a recording that an outage cut into and that is whole: a reload does not replace it', async () => {
    const page = await voicePage();
    const chunks = take();
    await page.start(Q1);
    await page.chunk(Q1, 0, chunks[0] ?? none);
    await outage(page, 150 * S);
    await page.finish(Q1, chunks);
    await page.chunk(Q1, 1, chunks[1] ?? none);
    await alarms(page.h);
    expect(await page.serve(Q1)).toMatchObject({ attempt: 1 });
    expect(await page.voice()).toMatchObject([{ state: 'complete', retakeOffered: true }]);
    expect(await page.retake(Q1)).toMatchObject({ attempt: 2 });
  });

  it('asked for with none offered, it is the same question', async () => {
    const page = await voicePage();
    const first = await page.serve(Q1);
    expect(await page.retake(Q1)).toEqual(first);
    await page.start(Q1);
    expect(await page.retake(Q1)).toEqual(first);
    expect(await page.retake(1)).toEqual(await page.serve(1));
  });

  it('through the route: `retake=1`, any other value of it is 400; a key the route does not know is not read (D1)', async () => {
    const h = await sessionHarness({ pkg: makePackageV3() });
    const { token, view } = await h.startSession();
    const get = (query: string) => h.request('GET', `/v1/session/items/${Q1}${query}`, { token });
    const first = ServedItemV3.parse(await (await get('')).json());
    await postEvents(h, token, view.streamId, [vStart(1, Q1)]);
    const noise = new Uint8Array(500).fill(3);
    const put = await h.request('PUT', `/v1/session/voice/${Q1}/1/0`, {
      token,
      body: noise,
      headers: { 'content-type': WEBM, 'x-chunk-sha256': await sha256HexBytes(noise) },
    });
    expect(put.status).toBe(415);
    for (const query of [
      ...['?retake=0', '?retake=', '?retake', '?retake=true', '?retake=1&retake=1'],
      ...['?retake=1&retake=0', '?afterSeq=1&afterSeq=1', '?afterSeq=x&retake=1'],
    ]) {
      const res = await get(query);
      expect([query, res.status, await res.json()]).toEqual([query, 400, { error: 'bad_request' }]);
    }
    expect(ServedItemV3.parse(await (await get('')).json())).toEqual(first);
    expect(ServedItemV3.parse(await (await get('?afterSeq=1')).json())).toEqual(first);
    // Another candidate's ids in the address change nothing and are not refused; nor is the one key misspelt.
    for (const query of [`?sessionId=${SESSION}&invitationId=x`, '?Retake=1', '?attempt=2']) {
      expect(ServedItemV3.parse(await (await get(query)).json())).toEqual(first);
    }
    const again = ServedItemV3.parse(await (await get('?afterSeq=1&retake=1&x=1')).json());
    expect(again).toMatchObject({ position: Q1, attempt: 2 });
    expect(ServedItemV3.parse(await (await get('?retake=1')).json())).toEqual(again);
  });
});

describe('the first attempt after the retake was taken (W1-20)', () => {
  /** An answer of three pieces that an outage cut into: its manifest came after it, and of its pieces only `came`. */
  const taken = async (came: readonly number[] = []) => {
    const page = await voicePage();
    const chunks = take(1, 15, 3);
    await page.start(Q1);
    await outage(page, 150 * S);
    await page.finish(Q1, chunks);
    for (const n of came) await page.chunk(Q1, n, chunks[n] ?? none);
    expect(await page.retake(Q1)).toMatchObject({ attempt: 2 });
    const send = (n: number) => page.chunk(Q1, n, chunks[n] ?? none);
    return { page, h: page.h, chunks, send };
  };

  it('pieces its manifest names are still taken and put together while the test runs', async () => {
    const { page, h, chunks, send } = await taken([1]);
    await alarms(h);
    expect(stored(h, Q1)).toMatchObject({ state: 'recorded', closing: false });
    await page.start(Q1, { attempt: 2 });
    expect(await send(0)).toEqual({ ok: true, chunk: 0 });
    expect(await page.chunk(Q1, 2, body(9))).toEqual({ ok: false, error: 'conflict' });
    expect(await page.chunk(Q1, 3, body(9))).toEqual({ ok: false, error: 'conflict' });
    expect(await send(2)).toEqual({ ok: true, chunk: 2 });
    await alarms(h);
    expect(stored(h, Q1)).toMatchObject({ state: 'complete', failure: 'interrupted' });
    expect((await page.voice()).map((v) => [v.state, v.retakeOffered])).toEqual([
      ['complete', false],
      ['open', false],
    ]);
    const again = take(4);
    await page.upload(Q1, again, 2);
    await page.finish(Q1, again, { attempt: 2 });
    await page.submit();
    await alarms(h);
    expect(voiceRows(h.queue.sent[0])).toMatchObject([
      { attempt: 1, complete: true, r2Key: recordingKey(1, 1), chunksAfterEnd: 0 },
      { attempt: 2, complete: true, r2Key: recordingKey(1, 2) },
    ]);
    const whole = new Uint8Array(chunks.flatMap((c) => [...c]));
    expect(h.evidence.objects.get(recordingKey(1, 1))?.body).toEqual(whole);
    expect(partsLeft(h)).toEqual([]);
  });

  it('and after the end, until its window closes', async () => {
    const { page, h, send } = await taken([0]);
    await page.submit();
    expect(await send(1)).toEqual({ ok: true, chunk: 1 });
    expect(await send(2)).toEqual({ ok: true, chunk: 2 });
    await alarms(h);
    expect(voiceRows(h.queue.sent[0])).toMatchObject([{ complete: true, chunksAfterEnd: 2 }]);

    const late = await taken([0]);
    await late.page.submit();
    await alarms(late.h, 1);
    await alarms(late.h);
    expect(await late.send(1)).toEqual({ ok: false, error: 'upload_closed' });
    expect(voiceRows(late.h.queue.sent[0])).toMatchObject([
      { complete: false, r2Key: recordingKey(1, 1) },
    ]);
  });

  it('and after a suspension, inside its tail window', async () => {
    const { h, send } = await taken([0]);
    h.clock.ms = suspendAlarm(h.clock.ms) + 1;
    await alarms(h);
    expect(await send(1)).toEqual({ ok: true, chunk: 1 });
    expect(await send(2)).toEqual({ ok: true, chunk: 2 });
    await alarms(h);
    expect(stored(h, Q1).state).toBe('complete');
  });

  it('after a withdrawal nothing of it is taken or put together, during the test or after it', async () => {
    const during = await taken([0, 1]);
    await during.h.core.withdraw(AUTH);
    const after = await taken([0, 1]);
    await after.page.submit();
    await after.h.core.withdrawAfterEnd();
    for (const { h, send } of [during, after]) {
      expect(await send(2)).toEqual({ ok: false, error: 'withdrawn' });
      await alarms(h);
      expect(recordings(h)).toEqual([]);
      expect(partsLeft(h)).toEqual([]);
      expect(voiceRows(h.queue.sent[0])).toMatchObject([{ complete: false, r2Key: null }]);
    }
  });

  it('one without a manifest is closed: what came is kept, and nothing more is taken', async () => {
    const page = await voicePage();
    const [one = none, two = none] = take();
    await page.start(Q1);
    await page.wait(20 * S);
    await page.chunk(Q1, 0, one);
    await page.retake(Q1);
    expect(await page.chunk(Q1, 1, two)).toEqual({ ok: false, error: 'conflict' });
    const old = await page.finish(Q1, [one, two]);
    expect(old.refusedSeqs).toHaveLength(1);
    await alarms(page.h);
    expect(stored(page.h, Q1)).toMatchObject({ state: 'incomplete', failure: 'no_audio' });
    expect(page.h.evidence.objects.get(recordingKey(1, 1))?.body).toEqual(one);
  });
});

describe('the offer after every piece of the first attempt arrived (W1-13, W1-19)', () => {
  /** The first attempt is `interrupted` and whole; its retake is served and started, and one piece of it arrived. */
  const wholeAndRetaken = async () => {
    const page = await voicePage();
    const chunks = take();
    await page.start(Q1);
    await outage(page, 150 * S);
    await page.finish(Q1, chunks);
    await page.upload(Q1, chunks);
    await alarms(page.h);
    expect(await page.voice()).toMatchObject([{ state: 'complete', retakeOffered: true }]);
    expect(await page.retake(Q1)).toMatchObject({ attempt: 2 });
    await page.start(Q1, { attempt: 2 });
    await page.chunk(Q1, 0, body(5), { attempt: 2 });
    return page;
  };
  const expectBoth = (h: VoicePage['h'], message: unknown, second: object) => {
    const [first, other] = [stored(h, Q1), stored(h, Q1, 2)];
    expect(voiceRows(message)).toMatchObject([
      {
        ...{ position: Q1, attempt: 1, itemVersionId: first.itemVersionId },
        ...{ complete: true, failure: 'interrupted', r2Key: recordingKey(1, 1) },
      },
      { position: Q1, attempt: 2, itemVersionId: other.itemVersionId, complete: false, ...second },
    ]);
    const { served = [] } = message as { served?: object[] };
    expect(served).toHaveLength(2);
    expect(served[0]).toMatchObject({ position: Q1, itemVersionId: first.itemVersionId });
    expect(served[0]).not.toHaveProperty('retakeOf');
    expect(served[1]).toMatchObject({
      ...{ position: Q1, itemVersionId: other.itemVersionId, attempt: 2 },
      ...{ retakeOf: first.itemVersionId, retakeReason: 'interrupted' },
    });
  };

  it('a retake that brings no whole recording: the final message carries both attempts as they are', async () => {
    const page = await wholeAndRetaken();
    const { h } = page;
    await page.submit();
    // The window ends without the rest of the second one.
    await alarms(h, 1);
    await alarms(h);
    expect(h.queue.sent).toHaveLength(1);
    const final = SessionMirrorMessage.parse(h.queue.sent[0]);
    expectBoth(h, final, { failure: 'incomplete', r2Key: recordingKey(1, 2) });
  });

  it('so do the messages of a suspended session', async () => {
    const { h } = await wholeAndRetaken();
    h.clock.ms = suspendAlarm(h.clock.ms) + 1;
    await alarms(h);
    expect(h.progress.at(-1)?.kind).toBe('suspend');
    expectBoth(h, h.progress.at(-1), { failure: 'interrupted', r2Key: null });
    await alarms(h, 1);
    expect(h.progress.at(-1)?.kind).toBe('tail');
    expectBoth(h, h.progress.at(-1), { failure: 'interrupted', r2Key: recordingKey(1, 2) });
  });

  it('is not served after the end, on a suspended session or on a withdrawn one', async () => {
    const ends: [string, (page: VoicePage) => Promise<unknown>][] = [
      ['closed', (page) => page.submit()],
      ['withdrawn', (page) => page.h.core.withdraw(AUTH)],
      [
        'suspended',
        (page) => {
          page.h.clock.ms = suspendAlarm(page.h.clock.ms) + 1;
          return alarms(page.h);
        },
      ],
    ];
    for (const [error, end] of ends) {
      const page = await voicePage();
      const chunks = take();
      await page.start(Q1);
      await outage(page, 150 * S);
      await page.finish(Q1, chunks);
      await page.upload(Q1, chunks);
      await alarms(page.h);
      expect(await page.voice()).toMatchObject([{ state: 'complete', retakeOffered: true }]);
      await end(page);
      const out = await page.h.core.item(AUTH, Q1, undefined, true);
      expect(out).toEqual({ ok: false, error });
      expect(page.h.kv.get(`voice:00${Q1}:2`)).toBeUndefined();
    }
  });

  it('`no_audio` whose audio turned out whole offers none: asked for, it is the first attempt', async () => {
    const page = await voicePage();
    const chunks = take();
    await page.start(Q1);
    await page.wait(20 * S);
    expect(await page.voice()).toMatchObject(OFFERED);
    await page.upload(Q1, chunks);
    await page.finish(Q1, chunks);
    await alarms(page.h);
    expect(await page.voice()).toMatchObject([{ state: 'complete', retakeOffered: false }]);
    expect(await page.retake(Q1)).toMatchObject({ attempt: 1 });
    expect(page.h.kv.get(`voice:00${Q1}:2`)).toBeUndefined();
  });
});

describe('what grants none', () => {
  it('a word of the page: voice.fail alone, whatever it says', async () => {
    const page = await voicePage();
    await page.start(Q1);
    await page.chunk(Q1, 0, body());
    await page.must(
      failEvent(page.next(), 'track_ended'),
      failEvent(page.next(), 'recorder_error'),
    );
    expect(await page.voice()).toEqual([
      { position: Q1, attempt: 1, state: 'open', retakeOffered: false },
    ]);
    expect(ServedItemV3.parse(await page.retake(Q1))).toMatchObject({ attempt: 1 });
  });

  it('a question that was skipped after its recording failed (B-8)', async () => {
    const page = await voicePage();
    await page.start(Q1);
    await page.wait(20 * S);
    expect(await page.voice()).toMatchObject(OFFERED);
    const seq = page.next();
    const skip = { seq, t: seq * 100, kind: 'voice.skip', item: Q1, n: serveNonce(Q1) };
    await page.must({ ...skip, reason: 'mic_unavailable' } as ClientEventV3);
    expect(await page.voice()).toMatchObject([{ state: 'skipped', retakeOffered: false }]);
    expect(await page.retake(Q1)).toMatchObject({ attempt: 1 });
  });

  it('a question that was served and never started, however long', async () => {
    const page = await voicePage();
    await page.wait(60 * S);
    await page.must(failEvent(page.next(), 'mic_denied'));
    expect(await page.voice()).toEqual([]);
    expect(ServedItemV3.parse(await page.retake(Q1))).toMatchObject({ attempt: 1 });
  });

  it('a short time offline: it is not time in contact, and the recording goes on (E3)', async () => {
    const page = await voicePage();
    await page.start(Q1);
    await page.wait(10 * S);
    page.h.clock.ms += 100 * S;
    expect((await page.voice())[0]?.retakeOffered).toBe(false);
    const chunks = take(1, 80, 3);
    await page.upload(Q1, chunks);
    await page.finish(Q1, chunks, { durationMs: 80_000 });
    await alarms(page.h);
    expect(stored(page.h, Q1)).toMatchObject({ state: 'complete', failure: null });
  });

  it('chunks that never came: incomplete is a label, at the end only', async () => {
    const page = await voicePage();
    const chunks = take(1, 15, 3);
    await page.start(Q1);
    await page.chunk(Q1, 0, chunks[0] ?? new Uint8Array());
    await page.finish(Q1, chunks);
    await page.wait(120 * S);
    expect((await page.voice())[0]).toMatchObject({ state: 'recorded', retakeOffered: false });
  });

  it('a recording that arrived after all takes the offer back', async () => {
    const page = await voicePage();
    await page.start(Q1);
    await page.wait(20 * S);
    expect(await page.voice()).toMatchObject(OFFERED);
    const chunks = take();
    await page.upload(Q1, chunks);
    await page.finish(Q1, chunks);
    expect((await page.voice())[0]?.retakeOffered).toBe(false);
    expect(ServedItemV3.parse(await page.retake(Q1))).toMatchObject({ attempt: 1 });
    await alarms(page.h);
    expect(stored(page.h, Q1)).toMatchObject({ state: 'complete', failure: null });
  });

  it('a second failure', async () => {
    const page = await voicePage();
    await page.start(Q1);
    await page.wait(20 * S);
    await page.retake(Q1);
    await page.start(Q1, { attempt: 2 });
    await page.wait(20 * S);
    expect(stored(page.h, Q1, 2)).toMatchObject({ failure: 'no_audio', retakeGranted: false });
    expect((await page.voice()).map((v) => v.retakeOffered)).toEqual([false, false]);
    expect(ServedItemV3.parse(await page.retake(Q1))).toMatchObject({ attempt: 2 });
  });

  it('a question the candidate has left, a section that is finished, a deadline that passed', async () => {
    const left = await voicePage();
    await left.start(Q1);
    await left.wait(20 * S);
    await left.serve(Q2);
    expect((await left.voice())[0]?.retakeOffered).toBe(false);
    expect(await left.h.core.item(AUTH, Q1, undefined, true)).toEqual({
      ok: false,
      error: 'section_closed',
    });

    const done = await voicePage();
    await done.start(Q1);
    await done.wait(20 * S);
    await done.must(finish(done.next(), VOICE));
    expect((await done.voice())[0]?.retakeOffered).toBe(false);
    expect(await done.h.core.item(AUTH, Q1, undefined, true)).toEqual({
      ok: false,
      error: 'section_closed',
    });

    const late = await voicePage();
    const end = late.h.kv.get<{ deadlineAt: number }>('meta')?.deadlineAt ?? 0;
    await late.wait(end - 15 * S - late.h.clock.ms);
    await late.start(Q1);
    await late.wait(20 * S);
    expect(stored(late.h, Q1).retakeGranted).toBe(true);
    expect((await late.voice())[0]?.retakeOffered).toBe(false);
    expect(await late.h.core.item(AUTH, Q1, undefined, true)).toEqual({
      ok: false,
      error: 'closed',
    });
  });

  it('an outage after the time to record was over: it cut into nothing (B-17 d)', async () => {
    // 90 s to answer and 5 s of slack.
    for (const [recorded, failure] of [
      [94 * S, 'interrupted'],
      [96 * S, null],
    ] as const) {
      const page = await voicePage();
      const { h } = page;
      const chunks = take(1, 80, 3);
      await page.start(Q1);
      await page.chunk(Q1, 0, chunks[0] ?? none);
      await page.wait(recorded);
      await outage(page, 150 * S);
      const offered = failure !== null;
      expect(await page.voice()).toMatchObject([{ state: 'open', retakeOffered: offered }]);
      await page.finish(Q1, chunks, { durationMs: 80_000 });
      await page.upload(Q1, chunks);
      await alarms(h);
      expect(stored(h, Q1)).toMatchObject({ state: 'complete', failure });

      const last = await voicePage();
      await last.start(Q1);
      await last.chunk(Q1, 0, chunks[0] ?? none);
      await last.wait(recorded);
      last.h.clock.ms = suspendAlarm(last.h.clock.ms) + 1;
      await alarms(last.h);
      expect(stored(last.h, Q1)).toMatchObject({ failure, retakeGranted: false });
    }
  });

  it('a suspension: the session does not go on', async () => {
    const page = await voicePage();
    await page.start(Q1);
    page.h.clock.ms = suspendAlarm(page.h.clock.ms) + 1;
    await alarms(page.h);
    expect(stored(page.h, Q1)).toMatchObject({ failure: 'interrupted', retakeGranted: false });
  });
});

describe('the other question (B-18)', () => {
  it('is in no stored draw, and the one spare is used once: then 409 retake_unavailable (E11)', async () => {
    // Two drawn of three: one spare.
    const page = await voicePage({ voiceItems: 3 });
    const { h } = page;
    await page.start(Q1);
    await page.wait(20 * S);
    await page.retake(Q1);
    await page.serve(Q2);
    await page.start(Q2);
    await page.wait(20 * S);
    expect((await page.voice()).at(-1)).toMatchObject({ position: Q2, retakeOffered: true });
    const refused = await h.core.item(AUTH, Q2, undefined, true);
    expect(refused).toEqual({ ok: false, error: 'retake_unavailable' });
    expect((await page.voice()).at(-1)).toMatchObject({ position: Q2, retakeOffered: false });
    // The question itself is still there, and nothing was lost.
    expect(ServedItemV3.parse(await page.serve(Q2))).toMatchObject({ attempt: 1 });
    expect(stored(h, Q2)).toMatchObject({ failure: 'no_audio', retakeUnavailable: true });
    const versions = VOICE_POSITIONS.map((p) => stored(h, p).itemVersionId);
    expect(new Set([...versions, stored(h, Q1, 2).itemVersionId]).size).toBe(3);
  });

  it("is of the failed one's skill and difficulty while the pool has such a one (W0-16)", async () => {
    for (const voiceItems of [5, 6, 7, 8]) {
      const page = await voicePage({ voiceItems });
      const drawn = page.h.kv.get<{ itemIndex: number[] }>('draw:01')?.itemIndex ?? [];
      await page.start(Q1);
      await page.wait(20 * S);
      await page.retake(Q1);
      // The first three of the pool are of one skill, the rest of another (makePackageV3).
      const kind = (index: number) => index < 3;
      const failedKind = kind(drawn[0] ?? 0);
      const free = Array.from({ length: voiceItems }, (_, n) => n).filter(
        (n) => !drawn.includes(n) && kind(n) === failedKind,
      );
      const picked = stored(page.h, Q1, 2).itemIndex;
      expect(drawn).not.toContain(picked);
      if (free.length > 0) expect(free).toContain(picked);
    }
  });
});

describe('a question that a later section may still draw (W1-21)', () => {
  /**
   * The first voice question of a test whose last section draws from its own versions of the first one's questions: of all of
   * them, but not of number `without`.
   */
  const shared = async (timed: boolean, without?: number) => {
    const pkg = twoVoiceSections();
    const limit = timed ? { timeLimitSeconds: 300 } : {};
    const sections = pkg.sections.map((section) => ({ ...section, ...limit }));
    const own = pkg.items.filter((i) => i.sectionId === VOICE);
    const items = pkg.items.map((item) => {
      if (item.kind !== 'voice' || item.sectionId === VOICE) return item;
      const n = pkg.items.filter((i) => i.sectionId === item.sectionId).indexOf(item);
      return n === without ? item : { ...item, itemId: own[n]?.itemId ?? item.itemId };
    });
    const h = await coreHarness({ ...pkg, sections, items });
    const { view } = await startCoreV3(h);
    const page = new VoicePage(h, view.streamId);
    if (timed) await page.must(finish(page.next(), POOL));
    await page.serve(Q1);
    await page.start(Q1);
    await page.wait(20 * S);
    return { page, h, items };
  };
  const drawOf = (h: VoicePage['h'], section: number) =>
    h.kv.get<StoredDraw>(`${DRAW_PREFIX}0${section}`)?.itemIndex;

  it('is not taken by a retake, in any version', async () => {
    const drawn = drawOf((await shared(true)).h, 1) ?? [];
    for (const free of [0, 1, 2, 3, 4].filter((n) => !drawn.includes(n))) {
      const { page, h, items } = await shared(true, free);
      expect(drawOf(h, 3)).toBeUndefined();
      expect(await page.retake(Q1)).toMatchObject({ attempt: 2 });
      expect(stored(h, Q1, 2).itemIndex).toBe(free);
      await page.must(finish(page.next(), VOICE));
      await page.must(finish(page.next(), INLINE));
      await page.serve(OTHER_VOICE);
      // The later section was drawn now, and asks nothing the retake asked.
      expect(drawOf(h, 3)).toHaveLength(2);
      const questionOf = (id: string) => items.find((i) => i.itemVersionId === id)?.itemId;
      const drawnNow = [...h.kv.list<StoredDraw>({ prefix: DRAW_PREFIX })].flatMap(([, d]) =>
        d.items.map((i) => questionOf(i.itemVersionId)),
      );
      expect(drawnNow).not.toContain(questionOf(stored(h, Q1, 2).itemVersionId));
    }
  });

  it('may leave none: then 409 retake_unavailable, and the first attempt stays', async () => {
    const { page, h } = await shared(true);
    const refused = await h.core.item(AUTH, Q1, undefined, true);
    expect(refused).toEqual({ ok: false, error: 'retake_unavailable' });
    expect(await page.voice()).toMatchObject([{ attempt: 1, state: 'open', retakeOffered: false }]);
    expect(await page.serve(Q1)).toMatchObject({ attempt: 1 });
  });

  it('is free again once that section was drawn without it', async () => {
    const { page, h } = await shared(false);
    const used = [...(drawOf(h, 1) ?? []), ...(drawOf(h, 3) ?? [])];
    expect(await page.retake(Q1)).toMatchObject({ attempt: 2 });
    expect(used).not.toContain(stored(h, Q1, 2).itemIndex);
  });
});

describe('the time of a retake question (D1-SEC-1)', () => {
  it.each([
    [30, 90],
    [90, 30],
  ])('is its own: %i s for the first question, %i s for the other', async (first, other) => {
    const original = stored((await voicePage()).h, Q1).itemVersionId;
    const pkg = makePackageV3();
    const items = pkg.items.map((i) =>
      i.kind === 'voice'
        ? { ...i, maxAnswerSeconds: i.itemVersionId === original ? first : other }
        : i,
    );
    const page = await voicePage({}, {}, undefined, { ...pkg, items });
    const { h } = page;
    await page.start(Q1);
    expect(stored(h, Q1).allowedMs).toBe(first * S);
    await page.wait(20 * S);
    expect(await page.retake(Q1)).toMatchObject({ attempt: 2, maxAnswerSeconds: other });
    await page.start(Q1, { attempt: 2 });
    expect(stored(h, Q1, 2).allowedMs).toBe(other * S);
    const long = take(4, 60, 12);
    const out = await page.finish(Q1, long, { attempt: 2, durationMs: 60_000 });
    expect(out.refusedSeqs === undefined).toBe(other === 90);
  });
});

describe('the images of a retake question', () => {
  it('are its own: the retake names and may read them, the question it replaced no longer', async () => {
    const pkg = makePackageV3();
    const hashOf = (id: string) => sha256HexSync(id);
    const items = pkg.items.map((item) => {
      const hash = hashOf(item.itemVersionId);
      const objectPath = mediaPath(ORG, hash, 'png');
      const media = [{ hash, ext: 'png' as const, alt: '[synthetic] figure', objectPath }];
      return item.kind === 'voice' ? { ...item, media } : item;
    });
    const page = await voicePage({}, {}, undefined, { ...pkg, items });
    const { h } = page;
    const first = hashOf(stored(h, Q1).itemVersionId);
    expect(await h.core.media(AUTH, first)).toMatchObject({ ok: true });
    await page.start(Q1);
    await page.wait(20 * S);
    const again = ServedItemV3.parse(await page.retake(Q1));
    const second = hashOf(stored(h, Q1, 2).itemVersionId);
    expect(second).not.toBe(first);
    expect(again.media).toEqual([{ hash: second, alt: '[synthetic] figure' }]);
    expect(await h.core.media(AUTH, second)).toEqual({
      ok: true,
      objectPath: mediaPath(ORG, second, 'png'),
      contentType: 'image/png',
    });
    expect(await h.core.media(AUTH, first)).toEqual({ ok: false, error: 'invalid_link' });
  });
});

describe('a carried start (E4)', () => {
  it('of a recording the outage cut off is interrupted at once', async () => {
    const page = await voicePage();
    const { h } = page;
    await page.wait(10 * S);
    const old = page.stream;
    // Recorded offline: its start is still in the page's own store when the outage ends.
    const t = page.seq * 100 + 5_000;
    const start = {
      ...{ seq: page.seq + 1, t, kind: 'voice.start', item: Q1, n: serveNonce(Q1) },
      ...{ attempt: 1, mime: WEBM },
    } as ClientEventV3;
    await outage(page, 200 * S);
    const carry = { streamId: page.stream, origin: { streamId: old }, events: [start] };
    expect(await h.core.events(AUTH, carry)).toMatchObject({ ok: true });
    expect(await page.voice()).toMatchObject(OFFERED);
    const a = stored(h, Q1);
    expect(a.failure).toBe('interrupted');
    // By the object's clock it began within the pause, not when it arrived.
    expect(a.startedAt).toBeLessThan(h.clock.ms - 70 * S);
    // What was kept of it may still come.
    expect(await page.chunk(Q1, 0, body())).toMatchObject({ ok: true });
  });

  it('stamped after the pause edge is refused, like an answer', async () => {
    const page = await voicePage();
    await page.must(heartbeat(page.next()));
    const old = page.stream;
    const start = {
      ...{ seq: page.seq + 1, t: 400_000, kind: 'voice.start', item: Q1, n: serveNonce(Q1) },
      ...{ attempt: 1, mime: WEBM },
    } as ClientEventV3;
    await outage(page, 500 * S);
    const carry = { streamId: page.stream, origin: { streamId: old }, events: [start] };
    const out = await page.h.core.events(AUTH, carry);
    expect(out).toMatchObject({ ok: true });
    expect(out).not.toHaveProperty('refusedSeqs');
    expect(stored(page.h, Q1).state).toBe('served');
    const { conn } = page.h.kv.get<{ conn: { pausedEditRefusals: number } }>('meta') ?? {
      conn: { pausedEditRefusals: 0 },
    };
    expect(conn.pausedEditRefusals).toBe(1);
  });
});
