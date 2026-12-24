// @vitest-environment happy-dom
// What App.tsx hands to the lazy screens of streams D6 and D7 (specs/m3b-candidate-experience.md B-2, B-6, B-21, B-27): the device
// check's uses, proof and network probe, the practice test's file, and the recordings at the end of a session. The screens
// are stand-ins that show what they were given.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { DeviceCheckProps } from './device-check/DeviceCheck';
import {
  click,
  h1Text,
  mockFetch,
  mount,
  settle as settleDown,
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
  SESSION_ID,
  SESSION_TOKEN,
  viewV3At,
} from './fixtures.test-helpers';
import { lobbyCopy } from './lobby/copy';
import { dropConsent, isProof } from './media/consent';
import type { PracticeProps } from './practice/Practice';
import { SESSION_DEPS } from './session-deps';
import { fakeDeps, fakeDevice } from './session-fakes.test-helpers';
import { saveSession } from './session-store';
import { statusCopy } from './status/copy';
import type { TestProps } from './test/Test';
import { commonCopy } from './i18n/common';

let check: DeviceCheckProps | null = null;
let practice: PracticeProps | null = null;
let test: TestProps | null = null;
const purged = vi.hoisted(() => [] as string[]);
vi.mock('./device-check/DeviceCheck', () => ({
  default: (props: DeviceCheckProps) => {
    check = props;
    return null;
  },
}));
vi.mock('./practice/Practice', () => ({
  default: (props: PracticeProps) => {
    practice = props;
    return null;
  },
}));
vi.mock('./test/Test', () => ({
  default: (props: TestProps) => {
    test = props;
    return null;
  },
}));
vi.mock('./voice/purge', () => ({
  deleteStaleVoice: async (own: string | null) => void purged.push(`stale but ${own}`),
  deleteVoiceOf: async (id: string) => void purged.push(id),
}));

const ORIGIN = 'https://edge.example.test';
let app: Mounted | undefined;
let net: ReturnType<typeof mockFetch>;
const device = fakeDevice();
const open = async (
  linkToken: string | null,
  lobby = lobbyContext(),
  routes: Record<string, Route> = {},
  next = 'deviceCheck',
) => {
  net = mockFetch({
    'POST /v1/invite/resolve': () => json(200, { state: 'sent', title: 'Synthetic test' }),
    'POST /v1/otp/request': () =>
      json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
    'POST /v1/otp/verify': () =>
      json(200, {
        lobbyToken: LOBBY_TOKEN,
        expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
        next,
        lobby,
      }),
    'POST /v1/lobby/netcheck': () => new Response(new Uint8Array(65_536)),
    'POST /v1/session/attach': () => json(200, { view: viewV3At(Date.now()) }),
    ...routes,
  });
  app = await mount(
    <App
      boot={{ linkToken, badLink: false, stored: null, origin: ORIGIN }}
      deps={fakeDeps(device)}
    />,
  );
  return app.container;
};

const logIn = async (c: HTMLElement) => {
  await click(await waitForButton(c, lobbyCopy['otp.send'].en));
  const code = await waitFor(
    () => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
    'code',
  );
  await typeInto(code, '123456');
  await click(await waitForButton(c, commonCopy['common.continue'].en));
};

beforeEach(() => {
  [check, practice, test] = [null, null, null];
  device.log.length = 0;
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

it('the device check gets a valid proof, only what may be looked at, and the network probe', async () => {
  const flags = { applied: true, cameraOff: true, micMonitoringOff: false };
  const c = await open(
    LINK_TOKEN,
    lobbyContext({ flags, uses: { voice: false, microphone: true } }),
  );
  await logIn(c);
  const { uses, consent, netcheck } = await waitFor(() => check, 'the device check');
  expect(uses).toEqual({ camera: false, microphone: true, voice: false });
  expect(isProof(consent)).toBe(true);
  expect(await netcheck()).toBeGreaterThanOrEqual(0);
  expect(net.calls.at(-1)?.headers['authorization']).toBe(`Bearer ${LOBBY_TOKEN}`);
});

it('the practice test gets its one file and nothing of the candidate', async () => {
  const c = await open(LINK_TOKEN);
  await click(await waitForButton(c, lobbyCopy['practice.entry'].en));
  const props = await waitFor(() => practice, 'practice');
  expect(Object.keys(props).sort()).toEqual(['load', 'onLeave']);
  const file = vi.fn(async () => json(200, { v: 1 }));
  vi.stubGlobal('fetch', file);
  expect(await props.load()).toEqual({ v: 1 });
  expect(file).toHaveBeenCalledWith('/practice/practice-v1.json', expect.anything());
});

it.each(['superseded', 'invalid', 'network'] as const)(
  'a session that ends for this page (%s) stops sending its recordings and keeps them',
  async (why) => {
    saveSession({ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewV3At(Date.now()) });
    await open(null);
    const { onEnd } = await waitFor(() => test, 'the test');
    await waitFor(() => device.log.includes(`voice:open:${SESSION_TOKEN}`), 'the recordings');
    await act(async () => onEnd(why));
    await settleDown();
    expect(device.log).toContain('voice:close');
    expect(device.log.filter((l) => /wipe|delete/.test(l))).toEqual([]);
  },
);

describe('the recordings at the receipt (B-20, B-21, D7-SEC-2)', () => {
  const settle = {
    sessionToken: SESSION_TOKEN,
    expiresAt: new Date(Date.now() + 900_000).toISOString(),
    bufferKey: BUFFER_KEY,
  };
  const start = (over: object) => ({
    'POST /v1/session/start': () =>
      json(200, { state: 'submitted', sessionId: SESSION_ID, receipt: RECEIPT, ...over }),
  });
  const attach = (over: object) => ({
    'POST /v1/session/attach': () =>
      json(200, { view: viewV3At(Date.now(), { receipt: RECEIPT }), ...over }),
  });

  it.each([
    ['a settled session, after a login', start({}), true, [`voice:delete:${SESSION_ID}`]],
    ['one that still takes them, after a login', start({ settle }), true, []],
    ['a settled session, after a reload', attach({}), false, [`voice:delete:${SESSION_ID}`]],
    [
      'one that still takes them, after a reload',
      attach({ bufferKey: settle.bufferKey }),
      false,
      [],
    ],
  ] as const)('%s', async (_name, routes, byLink, deleted) => {
    if (!byLink)
      saveSession({ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewV3At(Date.now()) });
    const c = await open(byLink ? LINK_TOKEN : null, undefined, routes, 'start');
    if (byLink) {
      await logIn(c);
      await click(
        await waitFor(() => c.querySelector<HTMLElement>('input[type="checkbox"]'), 'the rules'),
      );
      await click(await waitForButton(c, lobbyCopy['start.button'].en));
    }
    await waitFor(() => h1Text(c) === statusCopy['receipt.title'].en, 'the receipt');
    await settleDown();
    expect(device.log.filter((l) => l.startsWith('voice:delete'))).toEqual(deleted);
    // What can still arrive is on its way.
    expect(device.log.some((l) => l.startsWith('voice:open'))).toBe(deleted.length === 0);
  });

  it('a receipt whose deleting code cannot be loaded is a receipt all the same', async () => {
    device.failDelete = true;
    saveSession({ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewV3At(Date.now()) });
    const c = await open(null, undefined, attach({}), 'start');
    await waitFor(() => h1Text(c) === statusCopy['receipt.title'].en, 'the receipt');
    device.failDelete = false;
  });
});

it('the purge on load covers the recordings, and a withdrawal deletes one session’s (B-14, §3.6)', async () => {
  await SESSION_DEPS.deleteStaleStores('mine');
  await SESSION_DEPS.deleteVoice('one');
  expect(purged).toEqual(['stale but mine', 'one']);
});
