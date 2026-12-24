// @vitest-environment happy-dom
// M3B-REV-2 (B-20, B-28): whoever leaves while spoken answers are still on their way can lose them. So every screen after the test
// says so and the browser asks before the page goes: the receipt, the hold screen, and the status page that both lead to. The
// real app, store and uploader; the edge does not answer for the piece until the test says so. Synthetic sound only.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from './App';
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
} from './dom.test-helpers';
import {
  BUFFER_KEY,
  json,
  LINK_TOKEN,
  RECEIPT,
  SECTION_ID,
  SESSION_ID,
  SESSION_TOKEN,
  statusRes,
  STREAM_ID,
  viewV3At,
} from './fixtures.test-helpers';
import { linkHashOf } from './boot';
import { commonCopy } from './i18n/common';
import { lobbyCopy } from './lobby/copy';
import { dropConsent } from './media/consent';
import { createParts } from './parts';
import { PORTAL_TOKEN } from './schedule/fixtures.test-helpers';
import { SESSION_DEPS } from './session-deps';
import { saveSession } from './session-store';
import { statusCopy } from './status/copy';
import { openVoice } from './voice/session-voice';
import { createVoiceStore } from './voice/store';

const PLACE = { position: 2, attempt: 1 as const };
const LISTED = { ...PLACE, state: 'open' as const, retakeOffered: false };
const SENDING = statusCopy['status.upload.sending'].en;
const PROGRESS = '0 of 1 parts are saved.';

let app: Mounted | undefined;
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  sessionStorage.clear();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  dropConsent();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const asksToStay = () => {
  const event = new Event('beforeunload', { cancelable: true });
  globalThis.dispatchEvent(event);
  return event.defaultPrevented;
};

/** What the page before left on the device: one sealed piece of a recording whose start the edge has. */
const leavePiece = async () => {
  const offline = async () => ({ ok: false, code: 'network', status: 0 }) as const;
  const voice = await openVoice({
    api: { bufferKey: offline, voiceChunk: offline },
    ...{ sessionToken: SESSION_TOKEN, sessionId: SESSION_ID, bufferKey: BUFFER_KEY },
  });
  const sink = voice.takes.sink({
    ...{ sectionId: SECTION_ID, ...PLACE, nonce: 'n'.repeat(22), emit: () => undefined },
  });
  sink.begin({ item: PLACE.position, attempt: 1, mime: 'audio/webm;codecs=opus' });
  sink.chunk(0, new Blob(['synthetic sound']));
  voice.takes.known([LISTED]);
  for (let k = 0; ; k += 1) {
    const kept = (await createVoiceStore().list(SESSION_ID))?.[0];
    if (kept?.acknowledged === true && kept.chunks.length === 1) break;
    if (k > 400) throw new Error('the device never held the piece');
    await settle(10);
  }
  voice.close();
};

const SCREENS = {
  hold: {
    title: statusCopy['hold.title'].en,
    view: () => ({
      ...(JSON.parse(
        JSON.stringify({
          ...viewV3At(Date.now()),
          ...{ streamId: undefined, items: undefined, answers: undefined, voice: undefined },
        }),
      ) as object),
      state: 'suspended_awaiting_reschedule',
    }),
  },
  receipt: {
    title: statusCopy['receipt.title'].en,
    view: () => viewV3At(Date.now(), { receipt: RECEIPT, voice: [LISTED] }),
  },
};

/** The app on that screen, with the piece on its way until `arrives`. */
const openOn = async (where: keyof typeof SCREENS, deps = SESSION_DEPS) => {
  const { title, view } = SCREENS[where];
  await leavePiece();
  saveSession({
    ...{ sessionToken: SESSION_TOKEN, streamId: STREAM_ID, view: viewV3At(Date.now()) },
    linkHash: await linkHashOf(LINK_TOKEN),
  });
  let arrives: (res: Response) => void = () => undefined;
  const net = mockFetch({
    'POST /v1/session/attach': () => json(200, { view: view(), bufferKey: BUFFER_KEY }),
    'POST /v1/otp/request': () =>
      json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
    'POST /v1/otp/verify': () =>
      json(200, {
        portalToken: PORTAL_TOKEN,
        expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
      }),
    'GET /v1/portal/status': () => json(200, statusRes({ progress: 'submitted' })),
    'PUT /v1/session/voice/2/1/0': () =>
      new Promise<Response>((resolve) => {
        arrives = resolve;
      }),
  });
  app = await mount(
    <App
      boot={{
        ...{ linkToken: LINK_TOKEN, badLink: false, stored: null },
        origin: 'https://edge.example.test',
      }}
      deps={deps}
    />,
  );
  const c = app.container;
  const main = () => c.querySelector('main')?.textContent ?? '';
  /** The line, how many parts are there, and whether the browser asks. */
  const says = () => [main().includes(SENDING), main().includes(PROGRESS), asksToStay()];
  await waitFor(() => h1Text(c) === title, title, 10_000);
  await waitFor(() => net.paths().includes('PUT /v1/session/voice/2/1/0'), 'the piece', 5_000);
  await waitFor(() => says()[0], 'the line');
  return { c, main, says, title, arrive: () => arrives(json(200, { chunk: 0, received: true })) };
};
const YES = [true, true, true];
const NO = [false, false, false];

it.each(['hold', 'receipt'] as const)(
  '%s, and the status page behind it: the page says that it must stay open, and asks, until all is there',
  async (where) => {
    const { c, main, says, title, arrive } = await openOn(where);
    expect(says()).toEqual(YES);
    await click(await waitForButton(c, statusCopy['status.entry'].en));
    await waitFor(() => h1Text(c) === statusCopy['status.title'].en, 'the status page');
    expect(says()).toEqual(YES);
    await click(await waitForButton(c, commonCopy['common.back'].en));
    await waitFor(() => h1Text(c) === title, title);
    expect(says()).toEqual(YES);
    arrive();
    await waitFor(() => main().includes(statusCopy['status.upload.done'].en), 'the end');
    expect(says()).toEqual(NO);
  },
  30_000,
);

it('the facts of the status page say that all answers are there only when they are (M3B-REV-23)', async () => {
  const { c, main, arrive } = await openOn('receipt');
  await click(await waitForButton(c, statusCopy['status.entry'].en));
  await click(await waitForButton(c, lobbyCopy['otp.send'].en));
  await typeInto(await waitFor(() => c.querySelector('input'), 'the code'), '123456');
  await click(await waitForButton(c, commonCopy['common.continue'].en));
  await waitFor(
    () => main().includes(statusCopy['status.progress.submittedSoFar'].en),
    'the facts',
  );
  expect(main()).not.toContain(statusCopy['status.progress.submitted'].en);
  arrive();
  await waitFor(() => main().includes(statusCopy['status.progress.submitted'].en), 'all of them');
}, 30_000);

it('also while the code of the status page is on its way, when it does not come, and when it breaks', async () => {
  let answer: { resolve(code: unknown): void; reject(why: Error): void } | null = null;
  const parts = createParts({
    StatusPage: () =>
      new Promise<never>((resolve, reject) => {
        answer = { resolve: resolve as (code: unknown) => void, reject };
      }),
  });
  const { c, main, says } = await openOn('receipt', { ...SESSION_DEPS, parts });
  await click(await waitForButton(c, statusCopy['status.entry'].en));
  await waitFor(() => main().includes(commonCopy['common.loading'].en), 'loading');
  expect(says()).toEqual(YES);
  const again = async () => {
    await waitFor(() => main().includes(commonCopy['common.part.closed'].en), 'the problem');
    expect(says()).toEqual(YES);
  };
  const now = () => answer as NonNullable<typeof answer>;
  now().reject(new Error('no line'));
  await again();
  await click(await waitForButton(c, commonCopy['common.retry'].en));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  now().resolve({
    default: () => {
      throw new Error('broken');
    },
  });
  await again();
}, 30_000);
