// @vitest-environment happy-dom
// The lobby of M3b in the real App against a fake edge (specs/m3b-candidate-experience.md §3.1, §7.2, B-20, B-29, B-43): what each
// answer of the declaration, the extra time and the start does, and that a withdrawal on another page ends this one. The
// camera's walks are in candidate-guards.test.ts, the pure rules in flow.test.ts.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Boot } from './boot';
import { COPY } from './copy';
import { deviceCheckCopy } from './device-check/copy';
import {
  buttonByText,
  click,
  deferred,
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
  NO_FLAGS,
  NOTICE,
  RECEIPT,
  SESSION_ID,
  SESSION_TOKEN,
  viewAt,
  viewV3At,
} from './fixtures.test-helpers';
import type { HelpPanelProps } from './help/HelpPanel';
import type { WithdrawDialogProps } from './help/WithdrawDialog';
import { commonCopy } from './i18n/common';
import { lobbyCopy } from './lobby/copy';
import { dropConsent } from './media/consent';
import { driveResolve, scheduled } from './schedule/fixtures.test-helpers';
import { fakeDeps, fakeDevice, type FakeDevice } from './session-fakes.test-helpers';
import { saveSession, SESSION_KEY } from './session-store';
import { statusCopy } from './status/copy';

const ORIGIN = 'https://edge.example.test';
const BOOT: Boot = { linkToken: LINK_TOKEN, badLink: false, stored: null, origin: ORIGIN };
const CONTINUE = commonCopy['common.continue'].en;
const PENDING = {
  status: 'pending',
  requestedPct: 50,
  grantedPct: null,
  decisionDueAt: '2026-10-21T10:00:00.000Z',
} as const;
const TAKEN = { ...PENDING, status: 'auto_approved', grantedPct: 25 } as const;
const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();

vi.mock('./help/HelpPanel', () => ({
  default: ({ withdraw }: HelpPanelProps) =>
    withdraw?.from === 'here' ? (
      <button type="button" onClick={withdraw.open}>
        open the dialog
      </button>
    ) : null,
}));
vi.mock('./help/WithdrawDialog', () => ({
  default: ({ send }: WithdrawDialogProps) => (
    <button type="button" onClick={() => void send()}>
      send
    </button>
  ),
}));

let app: Mounted | undefined;
let device: FakeDevice;
let net: ReturnType<typeof mockFetch>;

const open = async (routes: Record<string, Route>, login: object, boot = BOOT) => {
  net = mockFetch({
    'POST /v1/invite/resolve': () => json(200, { state: 'sent', title: 'Synthetic test' }),
    'POST /v1/otp/request': () =>
      json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
    'POST /v1/otp/verify': () =>
      json(200, {
        lobbyToken: LOBBY_TOKEN,
        expiresAt: inAnHour(),
        lobby: lobbyContext(),
        ...login,
      }),
    'GET /v1/lobby/notice': () => json(200, NOTICE),
    'POST /v1/lobby/accommodations': () => json(200, { extraTime: null, flags: NO_FLAGS }),
    ...routes,
  });
  app = await mount(<App boot={boot} deps={fakeDeps(device)} />);
  return app.container;
};
const logIn = async (c: HTMLElement) => {
  await click(await waitForButton(c, COPY.otp.send));
  const code = await waitFor(
    () => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
    'code',
  );
  await typeInto(code, '123456');
  await click(await waitForButton(c, COPY.otp.verify));
};
const at = (c: HTMLElement, title: string) => waitFor(() => h1Text(c) === title, title);
const tick = async (c: HTMLElement) =>
  click(await waitFor(() => c.querySelector<HTMLInputElement>('input[type="checkbox"]'), 'box'));
/** From a login at the device check to the declaration. */
const declare = async (c: HTMLElement) => {
  await at(c, deviceCheckCopy['device.title'].en);
  await click(await waitForButton(c, CONTINUE));
  await at(c, COPY.rules.title);
  await tick(c);
  await click(await waitForButton(c, CONTINUE));
};
/** Back at a test that runs or is over: the rules, then "Start test". */
const startAgain = async (c: HTMLElement) => {
  await at(c, COPY.rules.title);
  await tick(c);
  await click(await waitForButton(c, COPY.rules.start));
};
/** Withdraws through the panel and the dialog, both stand-ins here. */
const withdrawHere = async (c: HTMLElement) => {
  await click(await waitForButton(c, commonCopy['common.help'].en));
  await click(await waitForButton(c, 'open the dialog'));
  await click(await waitForButton(c, 'send'));
};
const bodiesOf = (path: string) => net.calls.filter((k) => k.path === path).map((k) => k.body);
const WITHDRAWN = statusCopy['status.withdrawn.title'].en;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  sessionStorage.clear();
  device = fakeDevice();
});
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  dropConsent();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the declaration', () => {
  it('keeps one id through a lost answer: it is asked for again with the same', async () => {
    let up = false;
    const c = await open(
      {
        'POST /v1/lobby/accommodations': () =>
          up
            ? json(200, { extraTime: null, flags: NO_FLAGS })
            : json(503, { error: 'unavailable' }),
      },
      { next: 'deviceCheck' },
    );
    await logIn(c);
    await declare(c);
    await waitFor(() => c.textContent?.includes(COPY.error.network), 'the problem');
    expect(h1Text(c)).toBe(COPY.rules.title);
    up = true;
    await click(await waitForButton(c, CONTINUE));
    await at(c, COPY.photo.title);
    const [first, second] = bodiesOf('/v1/lobby/accommodations') as { declarationId: string }[];
    expect(first).toMatchObject({ kinds: [], extraTime: null });
    expect(first?.declarationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toEqual(first);
  });

  it('another page declared something else (409): only a new login knows what holds', async () => {
    const c = await open(
      { 'POST /v1/lobby/accommodations': () => json(409, { error: 'conflict' }) },
      { next: 'deviceCheck' },
    );
    await logIn(c);
    await declare(c);
    await waitFor(() => c.textContent?.includes(COPY.error.step), 'the link again');
  });
});

describe('extra time that waits for the employer (B-11)', () => {
  const EXTRA = lobbyCopy['extra.title'].en;
  const takeButton = (c: HTMLElement) =>
    waitForButton(c, lobbyCopy['extra.startNow'].en.replace('{pct}', '25'));

  it('is shown after the declaration, and the automatic amount leads on', async () => {
    const c = await open(
      {
        'POST /v1/lobby/accommodations': () => json(200, { extraTime: PENDING, flags: NO_FLAGS }),
        'POST /v1/lobby/extra-time/start-now': () => json(200, { extraTime: TAKEN }),
      },
      { next: 'deviceCheck' },
    );
    await logIn(c);
    await declare(c);
    await at(c, EXTRA);
    await click(await takeButton(c));
    await at(c, COPY.photo.title);
  });

  it('is shown again after a reload; an employer who answers at the same moment sends to the link', async () => {
    const lobby = lobbyContext({
      accommodationsDeclared: true,
      extraTime: PENDING,
      flags: NO_FLAGS,
    });
    const c = await open(
      { 'POST /v1/lobby/extra-time/start-now': () => json(409, { error: 'conflict' }) },
      { next: 'photo', lobby },
    );
    await logIn(c);
    await at(c, EXTRA);
    await click(await takeButton(c));
    await waitFor(() => c.textContent?.includes(COPY.error.step), 'the link again');
  });
});

describe('the consent', () => {
  it('names its language, and a notice that changed is read and agreed to again (RE-SPEC-7)', async () => {
    let changed = true;
    const c = await open(
      {
        'POST /v1/lobby/consent': () => {
          if (!changed) return json(200, { ok: true });
          changed = false;
          return json(409, { error: 'conflict' });
        },
      },
      { next: 'consent' },
    );
    await logIn(c);
    await at(c, COPY.consent.title);
    await tick(c);
    await click(await waitForButton(c, COPY.consent.agree));
    await waitFor(() => c.textContent?.includes(lobbyCopy['consent.changed'].en), 'it says so');
    const box = () => c.querySelector<HTMLInputElement>('input[type="checkbox"]');
    await waitFor(() => box()?.checked === false, 'the box is empty again');
    expect(net.paths().filter((p) => p === 'GET /v1/lobby/notice')).toHaveLength(2);
    await tick(c);
    await click(await waitForButton(c, COPY.consent.agree));
    await at(c, deviceCheckCopy['device.title'].en);
    const sent = {
      language: 'en',
      noticeVersionId: NOTICE.noticeVersionId,
      renderedSha256: NOTICE.renderedSha256,
      accepted: true,
    };
    expect(bodiesOf('/v1/lobby/consent')).toEqual([sent, sent]);
  });
});

describe('the answer to the start picks the screen (B-29)', () => {
  const resume = async (answer: object, status = 200) => {
    const c = await open(
      { 'POST /v1/session/start': () => json(status, answer) },
      { next: 'start' },
    );
    await logIn(c);
    await startAgain(c);
    return c;
  };
  const voiceLog = () => device.log.filter((l) => l.startsWith('voice'));

  it('a finished test: the receipt; with a grant, what is left of a spoken answer is sent (B-20)', async () => {
    const c = await resume({
      state: 'submitted',
      sessionId: SESSION_ID,
      receipt: RECEIPT,
      settle: { sessionToken: SESSION_TOKEN, expiresAt: inAnHour(), bufferKey: BUFFER_KEY },
    });
    await at(c, COPY.submitted.title);
    expect(voiceLog()).toEqual([`voice:open:${SESSION_TOKEN}`]);
    // The grant is never stored: a reload comes back through the link and a code.
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    const line = () => c.querySelector('[role="status"]')?.textContent;
    await act(async () => device.upload.set({ kind: 'sending', sent: 1, total: 3 }));
    expect(line()).toBe(statusCopy['status.upload.sending'].en);
    await act(async () => device.upload.set({ kind: 'done' }));
    expect(line()).toBe(statusCopy['status.upload.done'].en);
    await app?.unmount();
    app = undefined;
    await settle();
    expect(voiceLog().at(-1)).toBe('voice:close');
  });

  it('a finished test without a grant opens no recording', async () => {
    const c = await resume({ state: 'submitted', sessionId: SESSION_ID, receipt: RECEIPT });
    await at(c, COPY.submitted.title);
    expect(voiceLog()).toEqual([]);
  });

  it('a withdrawn test: the withdrawn screen', async () => {
    await at(await resume({ state: 'withdrawn' }), WITHDRAWN);
  });

  it('only a session that can have voice questions opens its recordings', async () => {
    const live = { sessionToken: SESSION_TOKEN, expiresAt: inAnHour() };
    await resume({ ...live, view: viewV3At(Date.now()) });
    await waitFor(() => voiceLog().length > 0, 'the recordings');
    expect(voiceLog()).toEqual([`voice:open:${SESSION_TOKEN}`]);
    await app?.unmount();
    sessionStorage.clear();
    device = fakeDevice();
    await at(await resume({ ...live, view: viewAt(Date.now()) }), 'Synthetic aptitude test');
    expect(voiceLog()).toEqual([]);
  });

  it('409: a request for extra time stands that this page knows nothing of, so the link again', async () => {
    const c = await resume({ error: 'conflict' }, 409);
    await waitFor(() => c.textContent?.includes(COPY.error.step), 'the link again');
  });
});

describe('the candidate withdrew on another page (W0-14)', () => {
  it('a lobby call says so: the withdrawn screen, with the way to the status page', async () => {
    const c = await open(
      { 'POST /v1/lobby/accommodations': () => json(409, { error: 'withdrawn' }) },
      { next: 'deviceCheck' },
    );
    await logIn(c);
    await declare(c);
    await at(c, WITHDRAWN);
    expect(buttonByText(c, statusCopy['status.entry'].en)).toBeDefined();
  });

  it('asking for a code says so too, on the code screen and for a new time (W0-14)', async () => {
    const withdrawn = { 'POST /v1/otp/request': () => json(409, { error: 'withdrawn' }) };
    let c = await open(withdrawn, {});
    await click(await waitForButton(c, COPY.otp.send));
    await at(c, WITHDRAWN);
    expect(buttonByText(c, statusCopy['status.entry'].en)).toBeDefined();
    await app?.unmount();
    c = await open(
      {
        ...withdrawn,
        'POST /v1/invite/resolve': () => json(200, driveResolve(scheduled('lobby_open'))),
      },
      {},
    );
    await click(await waitForButton(c, COPY.manage.entry));
    await click(await waitForButton(c, COPY.otp.send));
    await at(c, WITHDRAWN);
  });

  it('a declaration answered after a withdrawal starts nothing and moves nothing', async () => {
    const held = deferred<Response>();
    const c = await open(
      {
        'POST /v1/lobby/accommodations': () => held.promise,
        'POST /v1/lobby/withdraw': () => json(200, { state: 'withdrawn', pending: true }),
      },
      { next: 'deviceCheck' },
    );
    await logIn(c);
    await declare(c);
    await withdrawHere(c);
    await at(c, WITHDRAWN);
    const flags = { applied: true, cameraOff: true, micMonitoringOff: false };
    held.resolve(json(200, { extraTime: null, flags }));
    await settle(20);
    expect(h1Text(c)).toBe(WITHDRAWN);
    expect(net.paths()).not.toContain('POST /v1/session/start');
  });

  it('a reload of the test says so, and the tab forgets the session', async () => {
    saveSession({ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewV3At(Date.now()) });
    const c = await open(
      { 'POST /v1/session/attach': () => json(409, { error: 'withdrawn' }) },
      {},
      { ...BOOT, linkToken: null },
    );
    await at(c, WITHDRAWN);
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    // This page has no link in its memory, and the status page needs one.
    expect(buttonByText(c, statusCopy['status.entry'].en)).toBeUndefined();
  });

  it('a running test that hears of it ends, and both stores of this device go', async () => {
    const c = await open(
      {
        'POST /v1/session/start': () =>
          json(200, {
            sessionToken: SESSION_TOKEN,
            expiresAt: inAnHour(),
            view: viewV3At(Date.now()),
          }),
        'GET /v1/session/items/:pos': () => json(409, { error: 'withdrawn' }),
        'POST /v1/session/events': () => json(409, { error: 'withdrawn' }),
      },
      { next: 'start' },
    );
    await logIn(c);
    await startAgain(c);
    await at(c, WITHDRAWN);
    await settle();
    expect(device.log).toEqual(expect.arrayContaining(['wipe', 'voice:wipe']));
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });
});
