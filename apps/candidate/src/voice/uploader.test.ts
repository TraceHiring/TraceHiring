// AT-M3b-16 (B-19 to B-21, W1-20; rule 8): what leaves the device, when, and what is kept until the edge has it. The real store
// (fake-indexeddb), real encryption and the real sink; the edge is a list of answers. Synthetic bytes only.
import 'fake-indexeddb/auto';
import type { VoiceView } from '@trace/shared/contracts/candidate';
import { EventBatchReqV3 } from '@trace/shared/contracts/candidate';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiFailure, ApiResult, VoiceChunk } from '../api';
import { newRawKey } from '../buffer/seal';
import { openVoice } from './session-voice';
import type { VoiceSink } from './sink';
import { createVoiceStore, VOICE_CAP_BYTES } from './store';
import type { SessionVoice, VoiceEventBody, VoiceTakes, VoiceUpload } from './types';

const SESSION = '11111111-1111-4111-8111-111111111111';
const SECTION = '77777777-7777-4777-8777-777777777777';
const TOKEN = 'fakeSessionHead.fakeSessionBody.fakeSessionSig';
const NONCE = 'n'.repeat(22);
const MIME = 'audio/webm;codecs=opus' as const;
const RESULT = { durationMs: 9_000, endedBy: 'stop', prepUsedMs: 2_000, ttfsMs: 700 } as const;

const failure = (
  code: ApiFailure['code'],
  status: number,
  retryAfterSeconds?: number,
): ApiFailure => ({
  ok: false,
  code,
  status,
  ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
});
const OFFLINE = failure('network', 0);
const sha256 = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

let key: string;
let answer: (piece: VoiceChunk) => ApiFailure | null | Promise<ApiFailure | null>;
let sent: { place: string; text: string; piece: VoiceChunk; token: string }[];
let events: VoiceEventBody[];
let pages: SessionVoice[];
const bufferKey = vi.fn(async (): Promise<ApiResult<{ key: string }>> => ({
  ok: true,
  value: { key },
}));

/** A page of this session. The store of the device outlives it. */
const page = async (over: { bufferKey?: string | undefined; token?: string } = {}) => {
  const voice = await openVoice({
    api: {
      bufferKey,
      async voiceChunk(token, piece) {
        const { position, attempt, chunk } = piece;
        const text = new TextDecoder().decode(piece.body);
        sent.push({ place: `${position}/${attempt}/${chunk}`, text, piece, token });
        const refused = await answer(piece);
        return refused ?? { ok: true, value: { chunk, received: true } };
      },
    },
    sessionToken: over.token ?? TOKEN,
    sessionId: SESSION,
    ...('bufferKey' in over ? { bufferKey: over.bufferKey } : { bufferKey: key }),
  });
  pages.push(voice);
  if (voice.takes === undefined) throw new Error('no takes');
  return { voice, takes: voice.takes };
};
const view = (state: VoiceView['state'], over: Partial<VoiceView> = {}): VoiceView => ({
  position: 3,
  attempt: 1,
  state,
  retakeOffered: false,
  ...over,
});
const sinkOf = (takes: VoiceTakes, attempt: 1 | 2 = 1) =>
  takes.sink({
    ...{ sectionId: SECTION, position: 3, attempt, nonce: NONCE },
    emit: (event) => events.push(event),
  });
const begin = (sink: VoiceSink, attempt: 1 | 2 = 1) => sink.begin({ item: 3, attempt, mime: MIME });
const say = (sink: VoiceSink, ...texts: string[]) =>
  texts.forEach((text, k) => sink.chunk(k, new Blob([text])));

const places = () => sent.map((s) => s.place);
const onDevice = async () =>
  ((await createVoiceStore().list(SESSION)) ?? []).map((t) => [
    `${t.position}/${t.attempt}`,
    t.acknowledged,
    ...t.chunks,
  ]);
/** Real encryption and storage run on their own threads: waits for a condition, in real time. */
const until = async (check: () => boolean | Promise<boolean>, what: string) => {
  const end = process.hrtime.bigint() + 10_000_000_000n;
  while (process.hrtime.bigint() < end) {
    if (await check()) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error(`never: ${what}`);
};
const quiet = async () => {
  for (let k = 0; k < 40; k += 1) await new Promise<void>((resolve) => setImmediate(resolve));
};
const stored = (...rows: unknown[]) =>
  until(
    async () => JSON.stringify(await onDevice()) === JSON.stringify(rows),
    JSON.stringify(rows),
  );

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  key = newRawKey();
  answer = () => null;
  sent = [];
  events = [];
  pages = [];
  bufferKey.mockClear();
});
afterEach(() => {
  for (const voice of pages) voice.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a recording on its way', () => {
  it('no piece leaves before the edge has the start; then each once, in order, with its own hash', async () => {
    const { voice, takes } = await page();
    const sink = sinkOf(takes);
    begin(sink);
    say(sink, 'one', 'two');
    await stored(['3/1', false, 0, 1]);
    takes.known([]); // an ack that does not list it
    takes.known([view('open', { position: 4 })]); // nor another question's
    await quiet();
    expect(sent).toEqual([]);
    expect(takes.take(3, 1)).toEqual({ state: 'sending', sent: 0, total: 2 });

    takes.known([view('open')]);
    await until(() => sent.length === 2, 'two pieces');
    expect(sent.map(({ place, text, token }) => [place, text, token])).toEqual([
      ['3/1/0', 'one', TOKEN],
      ['3/1/1', 'two', TOKEN],
    ]);
    expect(sent[0]?.piece).toMatchObject({ mime: MIME, sha256: await sha256('one') });
    await stored(['3/1', true]); // what the edge has is kept no longer; the row goes with the recording's end
    expect(voice.upload()).toEqual({ kind: 'done' });
  });

  it('tells the start, then a manifest that names exactly the pieces', async () => {
    const { takes } = await page();
    const sink = sinkOf(takes);
    begin(sink);
    say(sink, 'one', 'two!');
    await sink.finish(RESULT);
    expect(events).toEqual([
      { kind: 'voice.start', item: 3, attempt: 1, n: NONCE, mime: MIME },
      {
        ...{ kind: 'answer.voice', item: 3, attempt: 1, n: NONCE, mime: MIME, bytes: 7 },
        chunkSha256: [await sha256('one'), await sha256('two!')],
        ...{ ...RESULT, onsetMethod: 'energy-v1' },
      },
    ]);
    // As the edge reads them.
    const batch = { streamId: SESSION, events: events.map((e, k) => ({ ...e, seq: k + 1, t: k })) };
    expect(EventBatchReqV3.safeParse(batch).success).toBe(true);
    // Saved only when the edge has the pieces and the manifest.
    takes.known([view('open')]);
    await until(() => takes.take(3, 1).sent === 2, 'both sent');
    expect(takes.take(3, 1).state).toBe('sending');
    takes.known([view('recorded')]);
    expect(takes.take(3, 1)).toEqual({ state: 'sent', sent: 2, total: 2 });
  });

  it('nothing recorded, or a piece that cannot be read: a failure instead of a manifest', async () => {
    const { takes } = await page();
    const silent = sinkOf(takes);
    begin(silent);
    await silent.finish(RESULT);
    const broken = sinkOf(takes, 2);
    begin(broken, 2);
    broken.chunk(0, new Blob(['one']));
    broken.chunk(1, { arrayBuffer: () => Promise.reject(new Error('gone')) } as unknown as Blob);
    await broken.finish(RESULT);
    expect(events.map((e) => [e.kind, e.attempt])).toEqual([
      ['voice.start', 1],
      ['voice.fail', 1],
      ['voice.start', 2],
      ['voice.fail', 2],
    ]);
    expect(takes.take(3, 1).state).toBe('lost');
    expect(takes.take(3, 2).state).toBe('lost');
  });

  it('a failure before the start is told too, and begins nothing', async () => {
    const { takes } = await page();
    sinkOf(takes).fail('mic_denied');
    expect(events).toEqual([{ kind: 'voice.fail', item: 3, attempt: 1, reason: 'mic_denied' }]);
    expect(takes.take(3, 1).state).toBe('none');
  });
});

describe('an outage', () => {
  it('sends the same piece again until it arrives, later and later', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    answer = () => OFFLINE;
    const { takes } = await page();
    const sink = sinkOf(takes);
    begin(sink);
    say(sink, 'one', 'two');
    takes.known([view('open')]);
    await until(() => sent.length === 1, 'the first try');
    for (const [tries, ms] of [1_000, 2_000, 4_000, 8_000, 10_000, 10_000].entries()) {
      await quiet();
      await vi.advanceTimersByTimeAsync(ms - 1);
      expect(sent).toHaveLength(tries + 1);
      await vi.advanceTimersByTimeAsync(1);
      await until(() => sent.length === tries + 2, `try ${tries + 2}`);
    }
    expect(new Set(places())).toEqual(new Set(['3/1/0']));
    answer = () => null;
    await quiet();
    await vi.advanceTimersByTimeAsync(10_000);
    await until(() => sent.some((s) => s.text === 'two'), 'the second piece');
    await until(() => takes.take(3, 1).sent === 2, 'both');
  });

  it('waits as long as a 429 says', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    answer = () => failure('rate_limited', 429, 7);
    const { takes } = await page();
    const sink = sinkOf(takes);
    begin(sink);
    say(sink, 'one');
    takes.known([view('open')]);
    await until(() => sent.length === 1, 'the first try');
    await quiet();
    await vi.advanceTimersByTimeAsync(6_999);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await until(() => sent.length === 2, 'the second');
  });
});

describe('the next page (E7)', () => {
  /** A page that recorded two pieces, stored them, and died before anything was sent. */
  const died = async (acknowledged: boolean) => {
    answer = () => new Promise(() => undefined); // it dies while the first piece is on its way
    const { voice, takes } = await page();
    const sink = sinkOf(takes);
    begin(sink);
    say(sink, 'one', 'two');
    await stored(['3/1', false, 0, 1]);
    if (acknowledged) {
      takes.known([view('open')]);
      await stored(['3/1', true, 0, 1]);
    }
    voice.close();
    sent = [];
    answer = () => null;
  };

  it('sends by itself what is stored of an acknowledged start, also with a settle grant', async () => {
    await died(true);
    const { voice } = await page({ token: 'settle' });
    const told: VoiceUpload[] = [];
    voice.onUpload((u) => told.push(u));
    await until(() => sent.length === 2, 'both');
    expect(sent.map((s) => [s.place, s.text, s.piece.mime, s.token])).toEqual([
      ['3/1/0', 'one', MIME, 'settle'],
      ['3/1/1', 'two', MIME, 'settle'],
    ]);
    await stored();
    expect(told).toEqual([
      { kind: 'sending', sent: 0, total: 2 },
      { kind: 'sending', sent: 1, total: 2 },
      { kind: 'done' },
    ]);
  });

  it('keeps back what the edge never acknowledged, until a view lists it', async () => {
    await died(false);
    const { voice, takes } = await page();
    await until(() => takes.take(3, 1).total === 2, 'loaded');
    await quiet();
    expect(sent).toEqual([]);
    expect(voice.upload()).toEqual({ kind: 'incomplete' }); // nothing is on its way
    takes.known([view('open')]);
    await until(() => sent.length === 2, 'both');
  });

  it('a view that comes before the store was read counts all the same', async () => {
    await died(false);
    const { takes } = await page();
    takes.known([view('recorded')]);
    await until(() => sent.length === 2, 'both');
  });

  it('asks for the key where the answer had none, and with another key nothing is sent', async () => {
    await died(true);
    await page({ bufferKey: undefined });
    await until(() => sent.length === 2, 'both');
    expect(bufferKey).toHaveBeenCalledTimes(1);

    await died(true);
    key = newRawKey();
    const { voice } = await page();
    await until(() => voice.upload().kind === 'incomplete', 'lost');
    expect(sent).toEqual([]);
  });

  it('a piece that another page of the session has sent meanwhile is no loss', async () => {
    await died(true);
    answer = async ({ chunk }) => {
      if (chunk === 0)
        await createVoiceStore().drop(SESSION, { sectionId: SECTION, position: 3, attempt: 1 }, 1);
      return null;
    };
    const { voice } = await page();
    await until(() => voice.upload().kind === 'done', 'done');
    expect(places()).toEqual(['3/1/0']);
  });

  it('records the question again when its start never arrived: nothing of the old recording is mixed in', async () => {
    await died(false);
    const { takes } = await page();
    const sink = sinkOf(takes);
    begin(sink);
    say(sink, 'new');
    await stored(['3/1', false, 0]);
    takes.known([view('open')]);
    await until(() => sent.length === 1, 'one');
    await quiet();
    expect(sent.map((s) => s.text)).toEqual(['new']);
  });
});

describe('a refusal', () => {
  /** Two pieces of an acknowledged recording, the first of which is answered with `code`. */
  const refusedWith = async (code: ApiFailure['code'], status: number) => {
    answer = ({ chunk }) => (chunk === 0 ? failure(code, status) : null);
    const { voice, takes } = await page();
    const sink = sinkOf(takes);
    begin(sink);
    say(sink, 'one', 'two');
    await stored(['3/1', false, 0, 1]);
    await sink.finish(RESULT);
    takes.known([view('open')]);
    await until(() => sent.length > 0, 'a request');
    await quiet();
    return { voice, takes };
  };

  it.each([
    ['upload_closed', 409],
    ['closed', 410],
    ['suspended', 409],
    ['bad_media', 415],
  ] as const)(
    '%s: the edge takes no more of the recording, and the device keeps none',
    async (code, status) => {
      const { voice, takes } = await refusedWith(code, status);
      expect(places()).toEqual(['3/1/0']);
      expect(takes.take(3, 1).state).toBe('lost');
      expect(voice.upload()).toEqual({ kind: 'incomplete' });
      await stored();
    },
  );

  it.each([
    ['conflict', 409],
    ['too_large', 413],
    ['bad_request', 400],
  ] as const)('%s: that piece is lost, the others still go (E8)', async (code, status) => {
    const { voice, takes } = await refusedWith(code, status);
    expect(places()).toEqual(['3/1/0', '3/1/1']);
    expect(takes.take(3, 1).state).toBe('lost');
    expect(voice.upload()).toEqual({ kind: 'incomplete' });
  });

  it.each([
    ['superseded', 401],
    ['token_expired', 401],
  ] as const)(
    '%s: this page stops, and the next login finds the recording',
    async (code, status) => {
      const { voice } = await refusedWith(code, status);
      expect(places()).toEqual(['3/1/0']);
      expect(voice.upload()).toEqual({ kind: 'incomplete' });
      await stored(['3/1', true, 0, 1]);
    },
  );

  it('withdrawn: everything of the session goes (B-27)', async () => {
    const { voice } = await refusedWith('withdrawn', 409);
    expect(places()).toEqual(['3/1/0']);
    await stored();
    expect(voice.upload()).toEqual({ kind: 'none' });
  });

  it('a manifest that the edge refused: the recording is lost', async () => {
    const { takes } = await page();
    const sink = sinkOf(takes);
    begin(sink);
    say(sink, 'one');
    await sink.finish(RESULT);
    takes.refused(3, 1);
    expect(takes.take(3, 1).state).toBe('lost');
  });
});

describe('the retake (W1-19, W1-20)', () => {
  const first = async () => {
    answer = () => OFFLINE;
    const { voice, takes } = await page();
    const sink = sinkOf(takes);
    begin(sink);
    say(sink, 'one');
    await sink.finish(RESULT);
    await stored(['3/1', false, 0]);
    return { voice, takes };
  };

  it('ends a first attempt whose manifest the edge does not have, and that is no loss to show', async () => {
    const { voice, takes } = await first();
    takes.known([view('open')]);
    takes.retaken(3);
    await stored();
    expect(voice.upload()).toEqual({ kind: 'none' });
  });

  it('goes on sending what an acknowledged manifest names', async () => {
    const { takes } = await first();
    takes.known([view('recorded')]);
    takes.retaken(3);
    await quiet();
    await stored(['3/1', true, 0]);
  });
});

describe('what the edge says', () => {
  it('complete, or closed without the rest: the device keeps nothing', async () => {
    for (const [state, kind] of [
      ['complete', 'done'],
      ['incomplete', 'incomplete'],
    ] as const) {
      globalThis.indexedDB = new IDBFactory();
      answer = () => new Promise(() => undefined);
      const { voice, takes } = await page();
      const sink = sinkOf(takes);
      begin(sink);
      say(sink, 'one');
      await sink.finish(RESULT);
      await stored(['3/1', false, 0]);
      takes.known([view(state)]);
      await stored();
      expect(voice.upload()).toEqual({ kind });
    }
  });
});

describe('a device that does not store', () => {
  it('refused, or full: the page sends from its memory all the same', async () => {
    globalThis.indexedDB = undefined as unknown as IDBFactory;
    const { takes } = await page();
    const sink = sinkOf(takes);
    begin(sink);
    say(sink, 'one', 'two');
    takes.known([view('open')]);
    await until(() => sent.length === 2, 'both');

    globalThis.indexedDB = new IDBFactory();
    sent = [];
    const other = { sectionId: SECTION, position: 9, attempt: 1 } as const;
    const big = { iv: new Uint8Array(12), data: new ArrayBuffer(VOICE_CAP_BYTES - 12) };
    expect(await createVoiceStore().put('another', other, 0, big)).toBe('stored');
    const second = await page();
    const next = sinkOf(second.takes);
    begin(next);
    say(next, 'three');
    second.takes.known([view('open')]);
    await until(() => sent.length === 1, 'the piece');
    expect(await onDevice()).toEqual([]);
  });

  it('no key yet: nothing is stored until it is there', async () => {
    let give: (k: string) => void = () => undefined;
    bufferKey.mockImplementationOnce(
      () => new Promise((resolve) => (give = (k) => resolve({ ok: true, value: { key: k } }))),
    );
    const { takes } = await page({ bufferKey: undefined });
    const sink = sinkOf(takes);
    begin(sink);
    say(sink, 'one');
    await quiet();
    expect(await onDevice()).toEqual([]);
    give(key);
    await stored(['3/1', false, 0]);
  });
});

describe('the end of it', () => {
  it('wipe comes at any moment: nothing is sent, stored or told afterwards', async () => {
    const { voice, takes } = await page();
    const sink = sinkOf(takes);
    begin(sink);
    say(sink, 'one');
    const wiped = voice.wipe();
    sink.chunk(1, new Blob(['two']));
    takes.known([view('open')]);
    await wiped;
    await quiet();
    expect(sent).toEqual([]);
    expect(await onDevice()).toEqual([]);
    expect(voice.upload()).toEqual({ kind: 'none' });
    await voice.wipe(); // twice is once
  });

  it('wipe before the store and the key are ready', async () => {
    const { voice } = await page({ bufferKey: undefined });
    await voice.wipe();
    await quiet();
    expect(await onDevice()).toEqual([]);
  });

  it('close stops sending and keeps the store', async () => {
    answer = () => OFFLINE;
    const { voice, takes } = await page();
    const sink = sinkOf(takes);
    begin(sink);
    say(sink, 'one');
    await stored(['3/1', false, 0]);
    voice.close();
    takes.known([view('open')]);
    await quiet();
    expect(sent).toEqual([]);
    expect(await onDevice()).toEqual([['3/1', false, 0]]);
  });

  it('`upload` answers the same object until something changes', async () => {
    const { voice, takes } = await page();
    expect(voice.upload()).toBe(voice.upload());
    const sink = sinkOf(takes);
    begin(sink);
    say(sink, 'one');
    takes.known([view('open')]);
    await until(() => voice.upload().kind === 'done', 'done');
    const before = voice.upload();
    const taken = takes.take(3, 1);
    takes.known([view('open')]);
    expect(voice.upload()).toBe(before);
    expect(takes.take(3, 1)).toBe(taken);
  });
});
