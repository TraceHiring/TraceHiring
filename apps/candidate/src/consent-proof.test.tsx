// @vitest-environment happy-dom
// AT-M3b-03: the proof that opens the microphone in the test comes from the answer that opened the running session (B-22), also
// after a reload, where no consent or lobby answer is left. It ends with a withdrawal and with the next candidate. The test
// screen is a stand-in that shows what it was given; the camera's proofs are in link.test.tsx and candidate-guards.test.ts.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Boot } from './boot';
import {
  click,
  h1Text,
  mockFetch,
  mount,
  typeInto,
  waitFor,
  waitForButton,
  type Mounted,
} from './dom.test-helpers';
import {
  json,
  LINK_TOKEN,
  LOBBY_TOKEN,
  lobbyContext,
  RECEIPT,
  SESSION_TOKEN,
  suspendedViewV2At,
  viewV3At,
} from './fixtures.test-helpers';
import { dropConsent, isProof, type ConsentProof } from './media/consent';
import { openMicrophone } from './media/permissions';
import { fakeDeps } from './session-fakes.test-helpers';
import { saveSession } from './session-store';
import type { TestProps } from './test/Test';
import { statusCopy } from './status/copy';
import { commonCopy } from './i18n/common';
import { lobbyCopy } from './lobby/copy';

let shown: TestProps[] = [];
vi.mock('./test/Test', () => ({
  default: (props: TestProps) => {
    shown.push(props);
    return <h1>the test</h1>;
  },
}));

const ORIGIN = 'https://edge.example.test';
let app: Mounted | undefined;
const proofNow = (): ConsentProof => {
  const proof = shown.at(-1)?.consent ?? null;
  if (proof === null) throw new Error('the test has no proof');
  return proof;
};
const reload = async (view: object, boot: Partial<Boot> = {}) => {
  saveSession({ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewV3At(Date.now()) });
  mockFetch({
    'POST /v1/session/attach': () => json(200, { view }),
    'POST /v1/invite/resolve': () => json(200, { state: 'started' }),
    'POST /v1/otp/request': () =>
      json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
    'POST /v1/otp/verify': () =>
      json(200, {
        lobbyToken: LOBBY_TOKEN,
        expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
        next: 'start',
        lobby: lobbyContext({ accommodationsDeclared: true, flags: null }),
      }),
    'POST /v1/session/start': () =>
      json(200, {
        sessionToken: SESSION_TOKEN,
        expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
        view,
      }),
  });
  app = await mount(
    <App
      boot={{ linkToken: null, badLink: false, stored: null, origin: ORIGIN, ...boot }}
      deps={fakeDeps()}
    />,
  );
  return app.container;
};
const inTest = (c: HTMLElement) => waitFor(() => h1Text(c) === 'the test', 'the test');

beforeEach(() => {
  shown = [];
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

describe('the proof of a running session', () => {
  it('comes from its own answer after a reload', async () => {
    await inTest(await reload(viewV3At(Date.now())));
    expect(isProof(proofNow())).toBe(true);
  });

  it('comes from the start as well, for a candidate who logs in again', async () => {
    const c = await reload(viewV3At(Date.now()), { linkToken: LINK_TOKEN }); // another link's session: forgotten
    await click(await waitForButton(c, lobbyCopy['otp.send'].en));
    const code = await waitFor(
      () => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
      'code',
    );
    await typeInto(code, '123456');
    await click(await waitForButton(c, commonCopy['common.continue'].en));
    await click(
      await waitFor(() => c.querySelector<HTMLInputElement>('input[type="checkbox"]'), 'box'),
    );
    await click(await waitForButton(c, lobbyCopy['start.button'].en));
    await inTest(c);
    expect(isProof(proofNow())).toBe(true);
  });

  it('is never made from a finished or a suspended session', async () => {
    const over = await reload(viewV3At(Date.now(), { receipt: RECEIPT }));
    await waitFor(() => h1Text(over) === statusCopy['receipt.title'].en, 'the receipt');
    await app?.unmount();
    const held = await reload(suspendedViewV2At(Date.now()));
    await waitFor(() => h1Text(held) === statusCopy['hold.title'].en, 'on hold');
    expect(shown).toEqual([]);
  });

  it.each<[string, (test: TestProps) => void]>([
    ['the candidate has withdrawn', (test) => test.onEnd('withdrawn')],
    ['the test is submitted', (test) => test.onReceipt(RECEIPT, 0)],
    ['the test is on hold', (test) => test.onSuspended(0)],
    ['another page has the test', (test) => test.onEnd('superseded')],
    ['the edge cannot be reached any more', (test) => test.onEnd('network')],
  ])(
    'is worthless once %s: an open microphone goes off and a late prompt gives none',
    async (_n, end) => {
      const stop = vi.fn();
      const track = { kind: 'audio', stop };
      const stream = {
        getTracks: () => [track],
        getVideoTracks: () => [],
        getAudioTracks: () => [track],
      };
      const getUserMedia = vi.fn(async () => stream);
      vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
      const c = await reload(viewV3At(Date.now()));
      await inTest(c);
      const proof = proofNow();
      expect((await openMicrophone(proof)).ok).toBe(true);
      await act(async () => end(shown.at(-1) as TestProps));
      await waitFor(() => h1Text(c) !== 'the test', 'the next screen');
      expect(stop).toHaveBeenCalled();
      expect(isProof(proof)).toBe(false);
      expect((await openMicrophone(proof)).ok).toBe(false);
      expect(getUserMedia).toHaveBeenCalledTimes(1);
    },
  );
});
