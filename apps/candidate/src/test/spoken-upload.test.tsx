// @vitest-environment happy-dom
// The test screen with the real recordings behind it (specs/m3b-candidate-experience.md B-19, B-21; rule 8): recorder, encrypted
// store, uploader and event stream together. Only the edge and the microphone are fakes. Synthetic bytes only.
import 'fake-indexeddb/auto';
import type { VoiceView } from '@trace/shared/contracts/candidate';
import { IDBFactory } from 'fake-indexeddb';
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VoiceChunk } from '../api';
import { recover } from '../buffer/recover';
import { newRawKey } from '../buffer/seal';
import {
  SESSION_ID,
  SESSION_TOKEN,
  STREAM_ID,
  STREAM_ID_2,
  viewV3At,
  voiceSection,
} from '../fixtures.test-helpers';
import { createSessionVoices, type SessionVoices } from '../session-voices';
import { fakeMicrophone, type FakeMicrophone } from '../voice/fake-recorder.test-helpers';
import { openVoice } from '../voice/session-voice';
import { createVoiceStore } from '../voice/store';
import { voiceCopy } from '../voice/copy';
import { createScreen, fakeClock, refusal, type Screen } from './screen.test-helpers';

const say = (key: keyof typeof voiceCopy) => voiceCopy[key].en;
const attempt = (state: VoiceView['state']): VoiceView => ({
  ...{ position: 1, attempt: 1, state, retakeOffered: false },
});
let screen: Screen;
let mic: FakeMicrophone;
let chunks: VoiceChunk[];
let line: boolean;
let voices: SessionVoices;
let key: string;

/** The app's part: one set of recordings, opened with the key of the answer that opened the session. */
const openVoices = () => {
  voices = createSessionVoices(openVoice, {
    bufferKey: async () => ({ ok: true, value: { key } }),
    async voiceChunk(_token, piece) {
      chunks.push(piece);
      if (!line) return refusal('network', 0);
      return { ok: true, value: { chunk: piece.chunk, received: true } };
    },
  });
  void voices.open({ sessionToken: SESSION_TOKEN, sessionId: SESSION_ID, bufferKey: key });
};
/** Encryption and storage run outside the fake clock: moves it a little and lets them work. */
const until = async (check: () => boolean | Promise<boolean>, what: string) => {
  const end = process.hrtime.bigint() + 10_000_000_000n;
  while (process.hrtime.bigint() < end) {
    if (await check()) return;
    await screen.tick(50);
    await act(async () => void (await new Promise<void>((resolve) => setImmediate(resolve))));
  }
  throw new Error(`never: ${what}`);
};
const stored = async () => (await createVoiceStore().list(SESSION_ID))?.map((t) => t.chunks) ?? [];
const view = (over = {}) =>
  viewV3At(Date.now(), { sections: [voiceSection({ position: 1 })], ...over });

beforeEach(() => {
  fakeClock();
  globalThis.indexedDB = new IDBFactory();
  mic = fakeMicrophone();
  screen = createScreen();
  chunks = [];
  line = true;
  key = newRawKey();
  openVoices();
});
afterEach(async () => {
  await screen.close();
  voices.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const record = async () => {
  await screen.press(say('voice.prep.ready'));
  mic.recorder().piece('first piece');
};

it('no piece leaves before the edge lists the attempt; then it is saved, and the device keeps nothing', async () => {
  screen.voice = []; // the edge has not taken the start yet
  await screen.open(view(), { voices });
  await record();
  await until(async () => (await stored()).flat().length === 1, 'the piece in the store');
  await screen.tick(12_000);
  expect(screen.events('voice.start')).toHaveLength(1);
  expect(chunks).toEqual([]);

  screen.voice = [attempt('open')];
  await until(() => chunks.length === 1, 'the first piece');
  mic.recorder().rest = 'the rest';
  await screen.press(say('voice.stop'));
  await until(() => screen.events('answer.voice').length === 1, 'the manifest');
  screen.voice = [attempt('recorded')];
  await until(() => screen.c.textContent?.includes(say('voice.saved')) ?? false, 'saved');
  expect(chunks.map((c) => new TextDecoder().decode(c.body))).toEqual(['first piece', 'the rest']);
  expect(screen.events('answer.voice')).toMatchObject([
    { chunkSha256: chunks.map((c) => c.sha256), bytes: 19 },
  ]);
  expect(voices.upload()).toEqual({ kind: 'done' });
  await until(async () => (await stored()).length === 0, 'an empty store');
});

it('a start that the edge refuses while this page carries it: no piece leaves, though the edge lists that place (RE7-1)', async () => {
  await screen.open(view(), { voices, recover });
  await screen.tick(1_000);
  screen.up = false; // the start stays on this page
  await record();
  await until(async () => (await stored()).flat().length === 1, 'the piece in the store');
  // The outage retired this page's stream, and another recording was begun there meanwhile.
  screen.refuses = ['voice.start'];
  screen.voice = [attempt('open')];
  screen.retired = STREAM_ID;
  screen.next = view({ streamId: STREAM_ID_2, served: [1], voice: [attempt('open')] });
  screen.up = true;
  await until(() => screen.carried.some((e) => e.kind === 'voice.start'), 'the carried start');
  await until(async () => (await stored()).length === 0, 'an empty store');
  await screen.tick(12_000);
  expect(chunks).toEqual([]);
});

it('the page dies before the piece is sent: the next page sends it, and says what became of the recording (E7)', async () => {
  line = false;
  screen.voice = [attempt('open')];
  await screen.open(view(), { voices });
  await record();
  await until(() => chunks.length === 1, 'a try');
  await until(async () => (await stored()).flat().length === 1, 'the piece in the store');
  await screen.close();
  voices.close();

  screen = createScreen();
  line = true;
  chunks = [];
  openVoices();
  await screen.open(view({ served: [1], voice: [attempt('open')] }), { voices });
  await until(() => chunks.length === 1, 'the piece again');
  expect(new TextDecoder().decode(chunks[0]?.body)).toBe('first piece');
  expect(screen.c.textContent).toContain(say('voice.cut'));
  expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
});
