// @vitest-environment happy-dom
// AT-M3b-36, app half (B-22, B-27, §3.6): a confirmed withdrawal through the real app, panel and dialog. The camera that is on stops, the
// proof that opened it is worthless, the stores of the session and its place in the tab go, and the page says so. Until it is
// confirmed nothing of this happens, and the dialog goes on asking.
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { Boot } from '../boot';
import {
  buttonByText,
  fakeCamera,
  fakeCanvasAndVideo,
  h1Text,
  mockFetch,
  mount,
  settle,
  typeInto,
  waitFor,
  waitForButton,
  type Mounted,
  type Route,
} from '../dom.test-helpers';
import {
  ackFields,
  json,
  LINK_TOKEN,
  LOBBY_TOKEN,
  lobbyContext,
  MCQ_ITEM,
  NO_FLAGS,
  SESSION_ID,
  SESSION_TOKEN,
  viewV3At,
} from '../fixtures.test-helpers';
import { commonCopy } from '../i18n/common';
import { lobbyCopy } from '../lobby/copy';
import { dropConsent, onConsentDropped } from '../media/consent';
import { fakeDeps, fakeDevice, type FakeDevice } from '../session-fakes.test-helpers';
import { saveSession, SESSION_KEY } from '../session-store';
import { statusCopy } from '../status/copy';
import { pressFocused as click } from '../steps/screens.test-helpers';
import { helpCopy } from './copy';

const ORIGIN = 'https://edge.example.test';
const WITHDRAWN = statusCopy['status.withdrawn.title'].en;
const DONE: Route = () => json(200, { state: 'withdrawn', pending: false });
let app: Mounted | undefined;
let device: FakeDevice;
let net: ReturnType<typeof mockFetch>;

const open = async (boot: Partial<Boot>, routes: Record<string, Route>) => {
  const soon = () => new Date(Date.now() + 1_800_000).toISOString();
  net = mockFetch({
    'POST /v1/invite/resolve': () => json(200, { state: 'sent', title: 'Synthetic test' }),
    'POST /v1/otp/request': () =>
      json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
    'POST /v1/otp/verify': () =>
      json(200, {
        lobbyToken: LOBBY_TOKEN,
        expiresAt: soon(),
        next: 'photo',
        lobby: lobbyContext({ accommodationsDeclared: true, flags: NO_FLAGS }),
      }),
    'POST /v1/session/attach': () => json(200, { view: viewV3At(Date.now()) }),
    'GET /v1/session/items/:pos': () => json(200, MCQ_ITEM),
    'POST /v1/session/events': () =>
      json(200, {
        ackSeq: 0,
        ...ackFields(),
        serverNow: new Date().toISOString(),
        deadlineAt: soon(),
        state: 'in_progress',
      }),
    ...routes,
  });
  app = await mount(
    createElement(App, {
      boot: { linkToken: LINK_TOKEN, badLink: false, stored: null, origin: ORIGIN, ...boot },
      deps: fakeDeps(device),
    }),
  );
  return app.container;
};
/** Help, "Withdraw from this test", the box, "Withdraw". */
const withdraw = async (c: HTMLElement) => {
  await click(await waitForButton(c, commonCopy['common.help'].en));
  await click(await waitForButton(c, helpCopy['withdraw.open'].en));
  const dialog = await waitFor(() => c.querySelector('dialog'), 'the dialog');
  await click(dialog.querySelector('input') as HTMLElement);
  await click(buttonByText(dialog, helpCopy['withdraw.confirm'].en) as HTMLElement);
};
const withdrawals = () => net.calls.filter((k) => k.path.endsWith('/withdraw'));

beforeEach(() => {
  sessionStorage.clear();
  device = fakeDevice();
  fakeCanvasAndVideo();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  dropConsent();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a confirmed withdrawal', () => {
  it('with the camera on: the track stops, the proof ends, and nothing asks for the camera again', async () => {
    const camera = fakeCamera();
    const c = await open({}, { 'POST /v1/lobby/withdraw': DONE });
    await click(await waitForButton(c, lobbyCopy['otp.send'].en));
    await typeInto(
      await waitFor(() => c.querySelector<HTMLInputElement>('input'), 'the code'),
      '123456',
    );
    await click(await waitForButton(c, commonCopy['common.continue'].en));
    await click(await waitForButton(c, lobbyCopy['photo.start'].en));
    await waitForButton(c, lobbyCopy['photo.take'].en);
    expect(camera.tracks[0]?.stop).not.toHaveBeenCalled();
    const dropped = vi.fn();
    onConsentDropped(dropped);

    await withdraw(c);
    await waitFor(() => h1Text(c) === WITHDRAWN, 'the withdrawn screen');
    expect(camera.tracks[0]?.stop).toHaveBeenCalled();
    expect(dropped).toHaveBeenCalled();
    expect(camera.getUserMedia).toHaveBeenCalledTimes(1);
    expect(withdrawals()).toMatchObject([
      {
        path: '/v1/lobby/withdraw',
        headers: { authorization: `Bearer ${LOBBY_TOKEN}` },
        body: { confirm: 'withdraw' },
      },
    ]);
    // The dialog and the panel are gone, and the focus is on what the page says now.
    expect(c.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(c.querySelector('h1'));
  });

  it('in the test: both stores and the session of this tab go, and nobody else’s', async () => {
    saveSession({ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewV3At(Date.now()) });
    const c = await open({ linkToken: null }, { 'POST /v1/session/withdraw': DONE });
    await waitFor(() => h1Text(c) === 'Synthetic sectioned test', 'the test');
    device.stores.set(SESSION_ID, new Map([['s', []]]));
    device.stores.set('another candidate’s', new Map([['s', []]]));
    await withdraw(c);
    await waitFor(() => h1Text(c) === WITHDRAWN, 'the withdrawn screen');
    await settle();
    expect([...device.stores.keys()]).toEqual(['another candidate’s']);
    expect(device.log).toEqual(expect.arrayContaining(['wipe', 'voice:wipe']));
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(withdrawals()).toMatchObject([
      {
        path: '/v1/session/withdraw',
        headers: { authorization: `Bearer ${SESSION_TOKEN}` },
        body: { confirm: 'withdraw' },
      },
    ]);
  });
});

it('one that is not confirmed ends nothing; the next try of the same click does', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  try {
    let up = false;
    saveSession({ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewV3At(Date.now()) });
    const c = await open(
      { linkToken: null },
      {
        'POST /v1/session/withdraw': (req) =>
          up ? DONE(req) : json(503, { error: 'unavailable' }),
      },
    );
    await waitFor(() => h1Text(c) === 'Synthetic sectioned test', 'the test');
    await withdraw(c);
    await waitFor(() => c.textContent?.includes(helpCopy['withdraw.unconfirmed'].en), 'the words');
    expect(h1Text(c)).toBe('Synthetic sectioned test');
    expect(device.log).not.toContain('wipe');
    expect(sessionStorage.getItem(SESSION_KEY)).not.toBeNull();
    up = true;
    await act(() => vi.advanceTimersByTimeAsync(3_500));
    await waitFor(() => h1Text(c) === WITHDRAWN, 'the withdrawn screen');
    expect(withdrawals()).toHaveLength(2);
  } finally {
    vi.useRealTimers();
  }
});
