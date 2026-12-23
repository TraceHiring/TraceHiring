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
  click,
  h1Text,
  mockFetch,
  mount,
  settle,
  typeInto,
  waitFor,
  waitForButton,
  type Mounted,
  type Route,
} from './dom.test-helpers';
import {
  BUFFER_KEY,
  json,
  LINK_TOKEN,
  LOBBY_TOKEN,
  lobbyContext,
  RECEIPT,
  SECTION_ID,
  SESSION_ID,
  SESSION_TOKEN,
  STREAM_ID,
  viewV3At,
} from './fixtures.test-helpers';
import { commonCopy } from './i18n/common';
import { lobbyCopy } from './lobby/copy';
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
const leave = async (events: ClientEventV3[] = [START]) => {
  const offline = async () => ({ ok: false, code: 'network', status: 0 }) as const;
  const buffer = openBuffer({
    ...{ api: { bufferKey: offline }, sessionToken: SESSION_TOKEN, sessionId: SESSION_ID },
  });
  buffer.useKey(BUFFER_KEY);
  await waitFor(() => buffer.status() === 'saving', 'the buffer');
  await buffer.sync({ streamId: STREAM_ID, events });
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
const reload = async (
  view: object | (() => object),
  acked: object,
  piece: Route,
  deps = SESSION_DEPS,
) => {
  const viewNow = () => (typeof view === 'function' ? (view as () => object)() : view);
  saveSession({
    ...{ sessionToken: SESSION_TOKEN, streamId: STREAM_ID, view: viewV3At(Date.now()) },
  });
  const now = () => new Date().toISOString();
  net = mockFetch({
    'POST /v1/session/attach': () => json(200, { view: viewNow(), bufferKey: BUFFER_KEY }),
    'POST /v1/session/events': () =>
      json(200, {
        ...{ ackSeq: 1, ackStreamId: STREAM_ID, serverNow: now(), deadlineAt: now() },
        state: (viewNow() as { state: string }).state,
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

/** The real recordings, and what the app tells them, in order. */
const listening = () => {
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
  return { heard, deps: { ...SESSION_DEPS, openVoice: openVoiceHeard } };
};

it('the recordings hear of a start that was not taken before any list (RE7-1; rule 8)', async () => {
  const { heard, deps } = listening();
  const taken = () => json(200, { chunk: 0, received: true });
  await reload(onHold(), { voice: [open], refusedSeqs: [1] }, taken, deps);
  await holds(0);
  expect(heard).toEqual(['not begun 2/1', 'known open']);
  expect(sent()).toEqual([]);
});

it('back in the test, the view that came after the carry is the newer list, and only it is told', async () => {
  const { heard, deps } = listening();
  // The first attach, the carry, whose ack lists it as open, and the second attach.
  const views = () => net.calls.filter((k) => k.path === '/v1/session/attach').length;
  const live = () => ({
    ...viewV3At(Date.now(), { voice: [{ ...open, state: views() > 1 ? 'complete' : 'open' }] }),
    streamId: NEXT_STREAM,
  });
  const taken = () => json(200, { chunk: 0, received: true });
  await reload(live, { voice: [open] }, taken, deps);
  await holds(0); // the edge has it all
  expect(views()).toBe(2);
  expect(heard[0]).toBe('known complete');
  expect(heard).not.toContain('known open');
  expect(sent()).toEqual([]);
});

it('at the receipt, the ack of what was carried is newer than the view before it', async () => {
  globalThis.indexedDB = new IDBFactory();
  const end: ClientEventV3 = {
    ...{ seq: 2, t: 9_000, kind: 'answer.voice', item: PLACE.position, attempt: 1, n: NONCE },
    ...{ mime: MIME, bytes: 15, chunkSha256: ['c'.repeat(64)], durationMs: 5_000 },
    ...{ endedBy: 'deadline', prepUsedMs: 0, ttfsMs: null, onsetMethod: 'energy-v1' },
  };
  await leave([START, end]);
  const { heard, deps } = listening();
  const view = {
    ...viewV3At(Date.now(), { receipt: RECEIPT, voice: [open] }),
    streamId: NEXT_STREAM,
  };
  const taken = () => json(200, { chunk: 0, received: true });
  const complete = { ackSeq: 2, voice: [{ ...open, state: 'complete' }] };
  const c = await reload(view, complete, taken, deps);
  await waitFor(() => h1Text(c) === statusCopy['receipt.title'].en, 'the receipt');
  await holds(0);
  expect(heard).toEqual(['known complete']);
  expect(sent()).toEqual([]);
});

/** A new login on this device while the edge still takes recordings: the start answers the receipt and a grant. */
const logInAgain = async (over: object) => {
  const LATER = 'laterHead.laterBody.laterSig';
  net = mockFetch({
    'POST /v1/invite/resolve': () => json(200, { state: 'started', title: 'Synthetic test' }),
    'POST /v1/otp/request': () =>
      json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
    'POST /v1/otp/verify': () =>
      json(200, {
        ...{ lobbyToken: LOBBY_TOKEN, expiresAt: new Date(Date.now() + 900_000).toISOString() },
        ...{ next: 'start', lobby: lobbyContext() },
      }),
    'POST /v1/session/start': () =>
      json(200, {
        ...{ state: 'submitted', sessionId: SESSION_ID, receipt: RECEIPT },
        settle: {
          ...{ sessionToken: LATER, bufferKey: BUFFER_KEY },
          expiresAt: new Date(Date.now() + 900_000).toISOString(),
          ...over,
        },
      }),
    'PUT /v1/session/voice/2/1/0': () => {
      answered += 1;
      return json(200, { chunk: 0, received: true });
    },
  });
  app = await mount(
    <App
      boot={{ linkToken: LINK_TOKEN, badLink: false, stored: null, origin: ORIGIN }}
      deps={SESSION_DEPS}
    />,
  );
  const c = app.container;
  await click(await waitForButton(c, lobbyCopy['otp.send'].en));
  const field = await waitFor(
    () => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
    'the code',
  );
  await typeInto(field, '123456');
  await click(await waitForButton(c, commonCopy['common.continue'].en));
  await click(
    await waitFor(() => c.querySelector<HTMLElement>('input[type="checkbox"]'), 'the rules'),
  );
  await click(await waitForButton(c, lobbyCopy['start.button'].en));
  await waitFor(() => h1Text(c) === statusCopy['receipt.title'].en, 'the receipt');
  return LATER;
};

it('a new login after the end: the list of its grant brings the piece whose start was never acknowledged here', async () => {
  const token = await logInAgain({ voice: [open] });
  await waitFor(() => sent().length === 1, 'the piece');
  expect(sent()[0]?.headers).toMatchObject({ authorization: `Bearer ${token}` });
  await holds(0);
  expect(answered).toBe(1);
});

it.each([
  ['a list without it', { voice: [] }],
  ['no list, from an older edge', {}],
])(
  'a new login after the end, %s: nothing is sent, and the piece stays (rule 8)',
  async (_what, over) => {
    await logInAgain(over);
    await settle(200);
    expect([sent().length, (await kept()).length]).toEqual([0, 1]);
  },
);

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
