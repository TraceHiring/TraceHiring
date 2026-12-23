// @vitest-environment happy-dom
// A spoken answer that is still on the device when its session goes on hold (specs/m3b-candidate-experience.md B-19 to B-21, §7.3; Q38;
// ruling W3-1): the real app, encrypted buffer, recovery, store and uploader over an edge that answers for a session on hold.
// Being on hold is no withdrawal: what the edge still takes is sent, and a piece leaves the device when it arrived or was
// refused for good. Synthetic sound only.
import 'fake-indexeddb/auto';
import type { ClientEventV3, VoiceView } from '@trace/shared/contracts/candidate';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from './App';
import { openBuffer } from './buffer/session-buffer';
import {
  h1Text,
  mockFetch,
  mount,
  settle,
  waitFor,
  type Mounted,
  type Route,
} from './dom.test-helpers';
import {
  BUFFER_KEY,
  json,
  RECEIPT,
  SECTION_ID,
  SESSION_ID,
  SESSION_TOKEN,
  STREAM_ID,
  viewV3At,
} from './fixtures.test-helpers';
import { dropConsent } from './media/consent';
import { SESSION_DEPS } from './session-deps';
import { saveSession } from './session-store';
import { statusCopy } from './status/copy';
import { openVoice } from './voice/session-voice';
import { createVoiceStore } from './voice/store';

const ORIGIN = 'https://edge.example.test';
const NEXT_STREAM = '33333333-3333-4333-8333-333333333333';
const PLACE = { position: 2, attempt: 1 as const };
const MIME = 'audio/webm;codecs=opus' as const;
const NONCE = 'n'.repeat(22);
const START: ClientEventV3 = {
  ...{ seq: 1, t: 1_000, kind: 'voice.start', item: PLACE.position },
  ...{ attempt: 1, n: NONCE, mime: MIME },
};
const open: VoiceView = { ...PLACE, state: 'open', retakeOffered: false };

let app: Mounted | undefined;
let net: ReturnType<typeof mockFetch>;
/** How often the edge answered for the piece: an unknown path would read as a refusal. */
let answered = 0;
const kept = async () =>
  ((await createVoiceStore().list(SESSION_ID)) ?? []).flatMap((take) => take.chunks);
/** Until the device holds this many pieces. */
const holds = async (count: number) => {
  for (let k = 0; (await kept()).length !== count; k += 1) {
    if (k > 400) throw new Error(`the device never held ${count} pieces`);
    await settle(10);
  }
};
const sent = () => net.calls.filter((k) => k.path.startsWith('/v1/session/voice/'));

/** What the page before left: a start that the edge has not acknowledged, and one sealed piece. */
const leave = async () => {
  const offline = async () => ({ ok: false, code: 'network', status: 0 }) as const;
  const buffer = openBuffer({
    ...{ api: { bufferKey: offline }, sessionToken: SESSION_TOKEN, sessionId: SESSION_ID },
  });
  buffer.useKey(BUFFER_KEY);
  await waitFor(() => buffer.status() === 'saving', 'the buffer');
  await buffer.sync({ streamId: STREAM_ID, events: [START] });
  buffer.close();
  const voice = await openVoice({
    api: { bufferKey: offline, voiceChunk: offline },
    ...{ sessionToken: SESSION_TOKEN, sessionId: SESSION_ID, bufferKey: BUFFER_KEY },
  });
  const sink = voice.takes.sink({
    ...{ sectionId: SECTION_ID, ...PLACE, nonce: NONCE, emit: () => undefined },
  });
  sink.begin({ item: PLACE.position, attempt: 1, mime: MIME });
  sink.chunk(0, new Blob(['synthetic sound']));
  await holds(1);
  voice.close();
};

/** A reload on this device. `acked`: what the edge says of the carried start; `piece`: of the sound. */
const reload = async (view: object, acked: object, piece: Route, deps = SESSION_DEPS) => {
  saveSession({
    ...{ sessionToken: SESSION_TOKEN, streamId: STREAM_ID, view: viewV3At(Date.now()) },
  });
  const now = () => new Date().toISOString();
  net = mockFetch({
    'POST /v1/session/attach': () => json(200, { view, bufferKey: BUFFER_KEY }),
    'POST /v1/session/events': () =>
      json(200, {
        ...{ ackSeq: 1, ackStreamId: STREAM_ID, serverNow: now(), deadlineAt: now() },
        state: (view as { state: string }).state,
        connectivity: { creditedSeconds: 0, creditedResumes: 0 },
        ...acked,
      }),
    'PUT /v1/session/voice/2/1/0': (req) => {
      answered += 1;
      return piece(req);
    },
  });
  app = await mount(
    <App boot={{ linkToken: null, badLink: false, stored: null, origin: ORIGIN }} deps={deps} />,
  );
  return app.container;
};
const onHold = () => ({
  ...(JSON.parse(
    JSON.stringify({
      ...viewV3At(Date.now()),
      ...{ streamId: undefined, items: undefined, answers: undefined, voice: undefined },
    }),
  ) as object),
  state: 'suspended_awaiting_reschedule',
});
const HOLD = statusCopy['hold.title'].en;

beforeEach(async () => {
  answered = 0;
  globalThis.indexedDB = new IDBFactory();
  sessionStorage.clear();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  await leave();
});
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  dropConsent();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('on hold: a piece whose start only now arrives is sent, and leaves the device once it is there', async () => {
  const c = await reload(onHold(), { voice: [open] }, () =>
    json(200, { chunk: 0, received: true }),
  );
  await waitFor(() => h1Text(c) === HOLD, 'the hold screen');
  await waitFor(() => sent().length === 1, 'the piece');
  expect(sent()[0]).toMatchObject({
    path: '/v1/session/voice/2/1/0',
    headers: { authorization: `Bearer ${SESSION_TOKEN}` },
  });
  await holds(0);
  expect(answered).toBe(1);
});

it('on hold: a piece that the edge refuses for good leaves the device too, after one try', async () => {
  const c = await reload(onHold(), { voice: [open] }, () => json(409, { error: 'suspended' }));
  await waitFor(() => h1Text(c) === HOLD, 'the hold screen');
  await holds(0);
  expect([sent().length, answered]).toEqual([1, 1]);
});

it('on hold: without an answer the piece stays here and is sent again', async () => {
  const there: number[] = [];
  const c = await reload(onHold(), { voice: [open] }, async () => {
    there.push((await kept()).length);
    return there.length === 1
      ? json(503, { error: 'unavailable' })
      : json(200, { chunk: 0, received: true });
  });
  await waitFor(() => h1Text(c) === HOLD, 'the hold screen');
  await waitFor(() => there.length === 2, 'the second try');
  expect(there).toEqual([1, 1]);
  await holds(0);
  expect(there).toHaveLength(2);
});

it('a start that was not taken: nothing of its sound is ever sent, though the edge lists that place (W3-1)', async () => {
  const c = await reload(onHold(), { voice: [open], refusedSeqs: [1] }, () =>
    json(200, { chunk: 0, received: true }),
  );
  await waitFor(() => h1Text(c) === HOLD, 'the hold screen');
  await holds(0);
  expect(sent()).toEqual([]);
});

it('the recordings hear of a start that was not taken before any list (RE7-1; rule 8)', async () => {
  const heard: string[] = [];
  const openVoiceHeard: typeof openVoice = async (deps) => {
    const voice = await openVoice(deps);
    const { known, startRefused } = voice.takes;
    voice.takes.known = (list) => {
      heard.push(`known ${list.map((v) => v.state).join()}`);
      known(list);
    };
    voice.takes.startRefused = (...place) => {
      heard.push(`not begun ${place.join('/')}`);
      startRefused(...place);
    };
    return voice;
  };
  await reload(
    onHold(),
    { voice: [open], refusedSeqs: [1] },
    () => json(200, { chunk: 0, received: true }),
    { ...SESSION_DEPS, openVoice: openVoiceHeard },
  );
  await holds(0);
  expect(heard).toEqual(['not begun 2/1', 'known open']);
  expect(sent()).toEqual([]);
});

it('at the receipt: the list of its view counts, and what is still taken is sent', async () => {
  const view = {
    ...viewV3At(Date.now(), { receipt: RECEIPT, voice: [open] }),
    streamId: NEXT_STREAM,
  };
  const c = await reload(view, { voice: [open] }, () => json(200, { chunk: 0, received: true }));
  await waitFor(() => h1Text(c) === statusCopy['receipt.title'].en, 'the receipt');
  await waitFor(() => sent().length === 1, 'the piece');
  await holds(0);
  expect(answered).toBe(1);
});
