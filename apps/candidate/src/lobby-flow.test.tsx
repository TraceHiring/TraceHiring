// @vitest-environment happy-dom
// The lobby of M3b in the real App against a fake edge (specs/m3b-candidate-experience.md §3.1, §7.2, B-20, B-29, B-43): what each
// answer of the declaration, the extra time and the start does, and that a withdrawal on another page ends this one. The
// camera's walks are in candidate-guards.test.ts, the pure rules in flow.test.ts.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { linkHashOf, type Boot } from './boot';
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
  SUPPORT,
  viewAt,
  viewV3At,
} from './fixtures.test-helpers';
import type { HelpPanelProps } from './help/HelpPanel';
import type { WithdrawDialogProps } from './help/WithdrawDialog';
import { commonCopy } from './i18n/common';
import { lobbyCopy } from './lobby/copy';
import { startsTheTest } from './media/accommodations';
import { dropConsent, isCameraOff } from './media/consent';
import { driveResolve, scheduled } from './schedule/fixtures.test-helpers';
import { fakeDeps, fakeDevice, type FakeDevice } from './session-fakes.test-helpers';
import { saveSession, SESSION_KEY } from './session-store';
import { statusCopy } from './status/copy';
import { scheduleCopy } from './schedule/copy';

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
  default: ({ withdraw, support }: HelpPanelProps) => (
    <>
      <p>contact: {support?.email}</p>
      {withdraw?.from === 'here' ? (
        <button type="button" onClick={withdraw.open}>
          open the dialog
        </button>
      ) : null}
    </>
  ),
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
  await click(await waitForButton(c, lobbyCopy['otp.send'].en));
  const code = await waitFor(
    () => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
    'code',
  );
  await typeInto(code, '123456');
  await click(await waitForButton(c, commonCopy['common.continue'].en));
};
const at = (c: HTMLElement, title: string) => waitFor(() => h1Text(c) === title, title);
const tick = async (c: HTMLElement) =>
  click(await waitFor(() => c.querySelector<HTMLInputElement>('input[type="checkbox"]'), 'box'));
/** From a login at the device check to the declaration. */
const declare = async (c: HTMLElement) => {
  await at(c, deviceCheckCopy['device.title'].en);
  await click(await waitForButton(c, CONTINUE));
  await at(c, lobbyCopy['rules.title'].en);
  await tick(c);
  await click(await waitForButton(c, CONTINUE));
};
/** Back at a test that runs or is over: the rules, then "Start test". */
const startAgain = async (c: HTMLElement) => {
  await at(c, lobbyCopy['rules.title'].en);
  await tick(c);
  await click(await waitForButton(c, lobbyCopy['start.button'].en));
};
/** Withdraws through the panel and the dialog, both stand-ins here. */
const withdrawHere = async (c: HTMLElement) => {
  await click(await waitForButton(c, commonCopy['common.help'].en));
  await click(await waitForButton(c, 'open the dialog'));
  await click(await waitForButton(c, 'send'));
};
/** Somebody opens a link in this very tab. */
const arrive = (token: string) =>
  act(async () => {
    history.replaceState(null, '', '/i');
    location.hash = token;
    window.dispatchEvent(new Event('hashchange'));
  });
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
    await waitFor(
      () => c.textContent?.includes(commonCopy['common.problem.network'].en),
      'the problem',
    );
    expect(h1Text(c)).toBe(lobbyCopy['rules.title'].en);
    up = true;
    await click(await waitForButton(c, CONTINUE));
    await at(c, lobbyCopy['photo.title'].en);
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
    await waitFor(() => c.textContent?.includes(lobbyCopy['error.step'].en), 'the link again');
  });
});

describe('answers for the candidate before (rule 5, W2-17)', () => {
  const CAMERA_OFF = { applied: true, cameraOff: true, micMonitoringOff: false };
  const codeForm = (c: HTMLElement) => waitForButton(c, lobbyCopy['otp.send'].en);

  it('a login that comes late does not switch the next candidate’s camera off', async () => {
    const held = deferred<Response>();
    const lobbyAnswer = (flags: object) =>
      json(200, {
        lobbyToken: LOBBY_TOKEN,
        expiresAt: inAnHour(),
        next: 'photo',
        lobby: { ...lobbyContext({ accommodationsDeclared: true }), flags },
      });
    let asked = 0;
    const c = await open(
      { 'POST /v1/otp/verify': () => (asked++ === 0 ? held.promise : lobbyAnswer(NO_FLAGS)) },
      {},
    );
    await logIn(c);
    await arrive('C'.repeat(43));
    await codeForm(c);
    held.resolve(lobbyAnswer(CAMERA_OFF));
    await settle(20);
    expect(isCameraOff()).toBe(false);
    await logIn(c);
    await at(c, lobbyCopy['photo.title'].en);
    expect(isCameraOff()).toBe(false);
  });

  it('a "withdrawn" that comes late leaves the next candidate’s session alone', async () => {
    const held = deferred<Response>();
    let asked = 0;
    const c = await open(
      {
        'POST /v1/otp/request': () =>
          asked++ === 0
            ? held.promise
            : json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
      },
      {},
    );
    await click(await codeForm(c));
    await arrive('C'.repeat(43));
    await codeForm(c);
    saveSession({ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewV3At(Date.now()) });
    held.resolve(json(409, { error: 'withdrawn' }));
    await settle(20);
    expect(sessionStorage.getItem(SESSION_KEY)).not.toBeNull();
    expect(h1Text(c)).toBe(lobbyCopy['otp.title'].en);
  });

  it('a "lobby closed" that comes late does not resolve the old link over the next one', async () => {
    const held = deferred<Response>();
    let asked = 0;
    const c = await open(
      {
        'POST /v1/otp/request': () =>
          asked++ === 0
            ? held.promise
            : json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
      },
      {},
    );
    await click(await codeForm(c));
    await arrive('C'.repeat(43));
    await codeForm(c);
    saveSession({ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewV3At(Date.now()) });
    const resolves = () => net.paths().filter((p) => p === 'POST /v1/invite/resolve').length;
    const before = resolves();
    held.resolve(json(409, { error: 'lobby_closed' }));
    await settle(20);
    expect(sessionStorage.getItem(SESSION_KEY)).not.toBeNull();
    expect(resolves()).toBe(before);
  });
});

describe('the gate of the camera knows the accommodation (E12, W3-SEC-10)', () => {
  const CAMERA_OFF = { applied: true, cameraOff: true, micMonitoringOff: false };

  it('from the login', async () => {
    const lobby = lobbyContext({ accommodationsDeclared: true, flags: CAMERA_OFF });
    const c = await open({}, { next: 'photo', lobby });
    await logIn(c);
    await at(c, lobbyCopy['rules.title'].en);
    expect(isCameraOff()).toBe(true);
  });

  it('from the answer to the declaration, before the next screen', async () => {
    const c = await open(
      {
        'POST /v1/lobby/accommodations': () => json(200, { extraTime: PENDING, flags: CAMERA_OFF }),
      },
      { next: 'deviceCheck' },
    );
    await logIn(c);
    expect(isCameraOff()).toBe(false);
    await declare(c);
    await at(c, lobbyCopy['extra.title'].en);
    expect(isCameraOff()).toBe(true);
  });

  it('from the running session after a reload', async () => {
    saveSession({ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewV3At(Date.now()) });
    const view = { ...viewV3At(Date.now()), accommodationFlags: CAMERA_OFF };
    const c = await open(
      { 'POST /v1/session/attach': () => json(200, { view }) },
      {},
      { ...BOOT, linkToken: null },
    );
    await at(c, 'Synthetic sectioned test');
    expect(isCameraOff()).toBe(true);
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
    await at(c, lobbyCopy['photo.title'].en);
  });

  it('names this employer’s own amount, none in its own words, and offers a drive another time', async () => {
    const waiting = (extraTimeAutoMaxPct: number) => ({
      next: 'photo',
      lobby: lobbyContext({
        accommodationsDeclared: true,
        extraTime: PENDING,
        flags: NO_FLAGS,
        extraTimeAutoMaxPct,
      }),
    });
    let c = await open({}, waiting(10));
    await logIn(c);
    await at(c, EXTRA);
    expect(buttonByText(c, 'Start now with 10 % extra time')).toBeDefined();
    expect(buttonByText(c, scheduleCopy['manage.entry'].en)).toBeUndefined();
    await app?.unmount();
    c = await open(
      { 'POST /v1/invite/resolve': () => json(200, driveResolve(scheduled('lobby_open'))) },
      waiting(0),
    );
    await logIn(c);
    await at(c, EXTRA);
    expect(buttonByText(c, lobbyCopy['extra.startNowWithout'].en)).toBeDefined();
    await click(await waitForButton(c, scheduleCopy['manage.entry'].en));
    await at(c, scheduleCopy['manage.title'].en);
  });

  it('the answer is told before the test starts (B-11)', async () => {
    for (const [status, grantedPct, text] of [
      ['approved', 50, 'Your test has 50 % extra time.'],
      ['denied', 25, 'Your test has 25 % extra time.'],
      ['expired', 0, lobbyCopy['extra.none'].en],
    ] as const) {
      const extraTime = { ...PENDING, status, grantedPct };
      const lobby = lobbyContext({ accommodationsDeclared: true, extraTime, flags: NO_FLAGS });
      const c = await open({}, { next: 'photo', lobby });
      await logIn(c);
      await at(c, lobbyCopy['photo.title'].en);
      await click(await waitForButton(c, lobbyCopy['photo.skip'].en));
      await at(c, lobbyCopy['start.title'].en);
      expect(c.textContent).toContain(text);
      await app?.unmount();
    }
  });

  it('says when the link ends before the employer has to answer (E15), and only then', async () => {
    for (const [invitationEndsAt, told] of [
      ['2026-10-20T10:00:00.000Z', true],
      ['2026-10-22T10:00:00.000Z', false],
    ] as const) {
      const lobby = lobbyContext({
        accommodationsDeclared: true,
        extraTime: PENDING,
        flags: NO_FLAGS,
        invitationEndsAt,
      });
      const c = await open({}, { next: 'photo', lobby });
      await logIn(c);
      await at(c, EXTRA);
      expect(c.textContent?.includes('Your invitation link works only until')).toBe(told);
      await app?.unmount();
    }
    app = undefined;
  });

  it('is told on the rules too, where there is no photo step', async () => {
    const lobby = lobbyContext({
      accommodationsDeclared: true,
      extraTime: { ...PENDING, status: 'approved', grantedPct: 50 },
      flags: { applied: true, cameraOff: true, micMonitoringOff: false },
    });
    const c = await open({}, { next: 'photo', lobby });
    await logIn(c);
    await at(c, lobbyCopy['rules.title'].en);
    expect(c.textContent).toContain('Your test has 50 % extra time.');
  });

  it('an answer that comes after the candidate has withdrawn moves nothing', async () => {
    const held = deferred<Response>();
    const lobby = lobbyContext({
      accommodationsDeclared: true,
      extraTime: PENDING,
      flags: NO_FLAGS,
    });
    const c = await open(
      {
        'POST /v1/lobby/extra-time/start-now': () => held.promise,
        'POST /v1/lobby/withdraw': () => json(200, { state: 'withdrawn', pending: true }),
      },
      { next: 'photo', lobby },
    );
    await logIn(c);
    await at(c, EXTRA);
    await click(await takeButton(c));
    await withdrawHere(c);
    await at(c, WITHDRAWN);
    held.resolve(json(429, { error: 'rate_limited' }));
    await settle(20);
    expect(h1Text(c)).toBe(WITHDRAWN);
  });

  it('the same link opened on the waiting screen asks again: the answer may be there', async () => {
    const lobby = lobbyContext({
      accommodationsDeclared: true,
      extraTime: PENDING,
      flags: NO_FLAGS,
    });
    const c = await open({}, { next: 'photo', lobby });
    await logIn(c);
    await at(c, EXTRA);
    await arrive(LINK_TOKEN);
    await at(c, lobbyCopy['otp.title'].en);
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
    await waitFor(() => c.textContent?.includes(lobbyCopy['error.step'].en), 'the link again');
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
    await at(c, lobbyCopy['consent.title'].en);
    await tick(c);
    await click(await waitForButton(c, lobbyCopy['consent.agree'].en));
    await waitFor(() => c.textContent?.includes(lobbyCopy['consent.changed'].en), 'it says so');
    const box = () => c.querySelector<HTMLInputElement>('input[type="checkbox"]');
    await waitFor(() => box()?.checked === false, 'the box is empty again');
    expect(net.paths().filter((p) => p === 'GET /v1/lobby/notice')).toHaveLength(2);
    await tick(c);
    await click(await waitForButton(c, lobbyCopy['consent.agree'].en));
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
    await at(c, statusCopy['receipt.title'].en);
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

  it('a finished test without a grant opens no recording; what is left of them here goes (B-21)', async () => {
    const c = await resume({ state: 'submitted', sessionId: SESSION_ID, receipt: RECEIPT });
    await at(c, statusCopy['receipt.title'].en);
    expect(voiceLog()).toEqual([`voice:delete:${SESSION_ID}`]);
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

  it('410 closed: the time for this test is over, with the way to the status page', async () => {
    const c = await resume({ error: 'closed' }, 410);
    await waitFor(() => c.textContent?.includes(lobbyCopy['unavailable.closed'].en), 'it says so');
    expect(buttonByText(c, statusCopy['status.entry'].en)).toBeDefined();
  });

  it('a test on hold with a tail grant: the employer can still be asked for help (W0-21)', async () => {
    const view = {
      ...viewV3At(Date.now()),
      state: 'suspended_awaiting_reschedule',
      ...{ streamId: undefined, items: undefined, answers: undefined, voice: undefined },
      support: { email: 'other@example.test', whatsapp: null },
    };
    const c = await open(
      {
        'POST /v1/session/start': () =>
          json(200, {
            state: 'suspended_awaiting_reschedule',
            sessionId: SESSION_ID,
            tail: { sessionToken: SESSION_TOKEN, expiresAt: inAnHour() },
          }),
        'POST /v1/session/attach': () => json(200, { view }),
      },
      { next: 'start' },
    );
    await logIn(c);
    await startAgain(c);
    await at(c, statusCopy['hold.title'].en);
    await click(await waitForButton(c, commonCopy['common.help'].en));
    await waitFor(() => c.textContent?.includes('contact: other@example.test'), 'the contact');
  });

  it('a tail grant whose session was withdrawn meanwhile: the withdrawn screen', async () => {
    const c = await open(
      {
        'POST /v1/session/start': () =>
          json(200, {
            state: 'suspended_awaiting_reschedule',
            sessionId: SESSION_ID,
            tail: { sessionToken: SESSION_TOKEN, expiresAt: inAnHour() },
          }),
        'POST /v1/session/attach': () => json(409, { error: 'withdrawn' }),
      },
      { next: 'start' },
    );
    await logIn(c);
    await startAgain(c);
    await at(c, WITHDRAWN);
  });

  it('a start answered after a withdrawal shows no error over it', async () => {
    const held = deferred<Response>();
    const c = await open(
      {
        'POST /v1/session/start': () => held.promise,
        'POST /v1/lobby/withdraw': () => json(200, { state: 'withdrawn', pending: true }),
      },
      { next: 'start' },
    );
    await logIn(c);
    await startAgain(c);
    await withdrawHere(c);
    await at(c, WITHDRAWN);
    held.resolve(json(410, { error: 'closed' }));
    await settle(20);
    expect(h1Text(c)).toBe(WITHDRAWN);
  });

  it('409: a request for extra time stands that this page knows nothing of, so the link again', async () => {
    const c = await resume({ error: 'conflict' }, 409);
    await waitFor(() => c.textContent?.includes(lobbyCopy['error.step'].en), 'the link again');
  });
});

describe('a reload on the last screens', () => {
  const reload = async (view: object) => {
    const linkHash = await linkHashOf(LINK_TOKEN);
    const stored = { sessionToken: SESSION_TOKEN, streamId: 'x', view: viewV3At(Date.now()) };
    saveSession({ ...stored, linkHash });
    return open(
      // As long as the edge takes pieces, its answer has the key (B-20).
      { 'POST /v1/session/attach': () => json(200, { view, bufferKey: BUFFER_KEY }) },
      {},
      { ...BOOT, linkToken: null },
    );
  };
  const receipt = () => ({ ...viewV3At(Date.now(), { receipt: RECEIPT }), support: SUPPORT });
  const onHold = () => ({ ...JSON.parse(JSON.stringify(suspendedViewV3())), support: SUPPORT });
  const suspendedViewV3 = () => ({
    ...viewV3At(Date.now()),
    state: 'suspended_awaiting_reschedule',
    ...{ streamId: undefined, items: undefined, answers: undefined, voice: undefined },
  });

  it.each([
    ['the receipt', receipt, statusCopy['receipt.title'].en],
    ['on hold', onHold, statusCopy['hold.title'].en],
  ])(
    '%s: recordings go on being sent, the employer can be asked, and the link leads to the status page',
    async (_name, view, title) => {
      const c = await reload(view());
      await at(c, title);
      await waitFor(() => device.log.includes(`voice:open:${SESSION_TOKEN}`), 'the recordings');
      await click(await waitForButton(c, commonCopy['common.help'].en));
      await waitFor(() => c.textContent?.includes(`contact: ${SUPPORT.email}`), 'the contact');
      // The page forgot its link; the candidate opens it again in this very tab (B-27).
      expect(buttonByText(c, statusCopy['status.entry'].en)).toBeUndefined();
      await arrive(LINK_TOKEN);
      await waitForButton(c, statusCopy['status.entry'].en);
      expect(h1Text(c)).toBe(title);
    },
  );
});

describe('full screen (§3.3, RT-14)', () => {
  const asked = vi.fn(async () => undefined);
  const left = vi.fn(async () => undefined);
  const screenOf = (pointer: string, element: Element | null = null) => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === `(pointer: ${pointer})`,
    }));
    Object.assign(document.documentElement, { requestFullscreen: asked });
    Object.assign(document, { exitFullscreen: left });
    Object.defineProperty(document, 'fullscreenElement', { value: element, configurable: true });
  };
  beforeEach(() => {
    asked.mockClear();
    left.mockClear();
  });
  afterEach(() => screenOf('none'));

  it.each([
    ['fine', 1],
    ['coarse', 0],
  ])('is asked for by "Start test" with a %s pointer: %i time', async (pointer, times) => {
    screenOf(pointer);
    const c = await open(
      { 'POST /v1/session/start': () => json(503, { error: 'unavailable' }) },
      { next: 'start' },
    );
    await logIn(c);
    await startAgain(c);
    expect(asked).toHaveBeenCalledTimes(times);
  });

  it('is asked for by a declaration only when that press starts the test (W3-SPEC-8, D6-SPEC-5)', () => {
    const body = { declarationId: SESSION_ID, extraTime: null };
    const without = { ...body, kinds: ['no_camera' as const] };
    const ask = { pct: 50, choice: 'ask' } as const;
    expect(startsTheTest(without, 25)).toBe(true);
    // Above the employer's maximum the request waits for an answer; up to it the edge says yes at once (B-11).
    expect(startsTheTest({ ...without, extraTime: ask }, 25)).toBe(false);
    expect(startsTheTest({ ...without, extraTime: { pct: 25, choice: 'ask' } }, 25)).toBe(true);
    expect(startsTheTest({ ...without, extraTime: { pct: 25, choice: 'ask' } }, 10)).toBe(false);
    expect(startsTheTest({ ...without, extraTime: { ...ask, choice: 'start_now' } }, 0)).toBe(true);
    expect(startsTheTest({ ...body, kinds: ['no_voice'] }, 25)).toBe(false);
  });

  it('is left when the candidate has withdrawn', async () => {
    screenOf('fine', document.body);
    const c = await open(
      { 'POST /v1/lobby/withdraw': () => json(200, { state: 'withdrawn', pending: true }) },
      { next: 'deviceCheck' },
    );
    await logIn(c);
    await at(c, deviceCheckCopy['device.title'].en);
    await withdrawHere(c);
    await at(c, WITHDRAWN);
    expect(left).toHaveBeenCalledTimes(1);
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
    expect(buttonByText(c, statusCopy['status.check'].en)).toBeDefined();
  });

  it('asking for a code says so too, on the code screen and for a new time (W0-14)', async () => {
    const withdrawn = { 'POST /v1/otp/request': () => json(409, { error: 'withdrawn' }) };
    let c = await open(withdrawn, {});
    await click(await waitForButton(c, lobbyCopy['otp.send'].en));
    await at(c, WITHDRAWN);
    expect(buttonByText(c, statusCopy['status.check'].en)).toBeDefined();
    await app?.unmount();
    c = await open(
      {
        ...withdrawn,
        'POST /v1/invite/resolve': () => json(200, driveResolve(scheduled('lobby_open'))),
      },
      {},
    );
    await click(await waitForButton(c, scheduleCopy['manage.entry'].en));
    await click(await waitForButton(c, lobbyCopy['otp.send'].en));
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
    expect(buttonByText(c, statusCopy['status.check'].en)).toBeUndefined();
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
