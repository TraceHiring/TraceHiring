// @vitest-environment happy-dom
// What stands around every step (specs/m3b-candidate-experience.md B-25, B-27, B-33, §3.6): the help button in one place, the skip
// link, and the withdrawal: which request a step sends, what each answer does, and that nothing but the dialog's own call
// sends one. The panel, the dialog, the status page and the test are stand-ins that show what they were given.
import { act, useState } from 'react';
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
  json,
  LINK_TOKEN,
  LOBBY_TOKEN,
  lobbyContext,
  RECEIPT,
  SESSION_ID,
  SESSION_TOKEN,
  SUPPORT,
  viewV3At,
} from './fixtures.test-helpers';
import type { HelpPanelProps } from './help/HelpPanel';
import type { WithdrawDialogProps } from './help/WithdrawDialog';
import { commonCopy } from './i18n/common';
import { lobbyCopy } from './lobby/copy';
import { dropConsent, isProof, type ConsentProof } from './media/consent';
import { PORTAL_TOKEN } from './schedule/fixtures.test-helpers';
import { fakeDeps, fakeDevice, type FakeDevice } from './session-fakes.test-helpers';
import { saveSession, SESSION_KEY } from './session-store';
import { statusCopy } from './status/copy';
import type { StatusPageProps } from './status/StatusPage';
import type { TestProps } from './test/Test';

let panel: HelpPanelProps | null = null;
let dialog: WithdrawDialogProps | null = null;
let page: StatusPageProps | null = null;
let test: TestProps | null = null;
let pageMounts = 0;
vi.mock('./help/HelpPanel', () => ({
  default: (props: HelpPanelProps) => {
    panel = props;
    return (
      <button type="button" onClick={props.onClose}>
        close the panel
      </button>
    );
  },
}));
vi.mock('./help/WithdrawDialog', () => ({
  default: (props: WithdrawDialogProps) => {
    dialog = props;
    return <div role="dialog" />;
  },
}));
vi.mock('./status/StatusPage', () => ({
  default: function Page(props: StatusPageProps) {
    page = props;
    useState(() => {
      pageMounts += 1;
    });
    return <h1>the status page</h1>;
  },
}));
vi.mock('./test/Test', () => ({
  default: (props: TestProps) => {
    test = props;
    return (
      <>
        <h1>the test</h1>
        <h2 id="question" tabIndex={-1}>
          Question 1
        </h2>
      </>
    );
  },
}));

const ORIGIN = 'https://edge.example.test';
const BOOT: Boot = { linkToken: LINK_TOKEN, badLink: false, stored: null, origin: ORIGIN };
const HELP = commonCopy['common.help'].en;
const DEVICE = deviceCheckCopy['device.title'].en;
const WITHDRAWN = statusCopy['status.withdrawn.title'].en;
const DONE = { state: 'withdrawn', pending: true };

let app: Mounted | undefined;
let device: FakeDevice;
let net: ReturnType<typeof mockFetch>;

const open = async (next: string, routes: Record<string, Route> = {}, boot = BOOT) => {
  net = mockFetch({
    'POST /v1/invite/resolve': () => json(200, { state: 'sent', title: 'Synthetic test' }),
    'POST /v1/otp/request': () =>
      json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
    'POST /v1/otp/verify': () =>
      json(200, {
        lobbyToken: LOBBY_TOKEN,
        expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
        next,
        lobby: lobbyContext(),
      }),
    'POST /v1/session/attach': () => json(200, { view: viewV3At(Date.now()) }),
    ...routes,
  });
  app = await mount(<App boot={boot} deps={fakeDeps(device)} />);
  return app.container;
};
const at = (c: HTMLElement, title: string) => waitFor(() => h1Text(c) === title, title);
/** Logged in at the step the server names. */
const lobby = async (next: string, title: string, routes?: Record<string, Route>) => {
  const c = await open(next, routes);
  await click(await waitForButton(c, lobbyCopy['otp.send'].en));
  const code = await waitFor(
    () => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
    'code',
  );
  await typeInto(code, '123456');
  await click(await waitForButton(c, commonCopy['common.continue'].en));
  await at(c, title);
  return c;
};
/** In the middle of the test: after a reload the page's memory has no link, after opening the link again it has one. */
const inTest = async (routes?: Record<string, Route>, linkToken: string | null = null) => {
  saveSession({
    sessionToken: SESSION_TOKEN,
    streamId: 'x',
    view: viewV3At(Date.now()),
    linkHash: linkToken === null ? undefined : await linkHashOf(linkToken),
  });
  const c = await open('start', routes, { ...BOOT, linkToken });
  await at(c, 'the test');
  return c;
};
const help = async (c: HTMLElement) => {
  panel = null;
  await click(buttonByText(c.querySelector('header') as HTMLElement, HELP) as HTMLElement);
  return waitFor(() => panel, 'the panel');
};
/** Opens the dialog from the help panel, as the candidate does. */
const openDialog = async (c: HTMLElement) => {
  const { withdraw } = await help(c);
  if (withdraw?.from !== 'here') throw new Error('no withdrawal offered');
  await act(async () => withdraw.open());
  return waitFor(() => dialog, 'the dialog');
};
const send = async () => {
  let out: unknown;
  await act(async () => {
    out = await dialog?.send();
  });
  return out;
};
const withdrawals = () => net.calls.filter((k) => k.path.endsWith('/withdraw'));

beforeEach(() => {
  [panel, dialog, page, test] = [null, null, null, null];
  history.replaceState(null, '', '/');
  sessionStorage.clear();
  device = fakeDevice();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  dropConsent();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the help button (WCAG 3.2.6)', () => {
  it('is on every screen, in the same place and order', async () => {
    const order = (c: HTMLElement) =>
      [...c.querySelectorAll('header button')].map((b) => b.textContent);
    const expected = ['English', 'हिन्दी', HELP];
    const screens = [
      () => lobby('age', lobbyCopy['age.title'].en),
      () => lobby('deviceCheck', DEVICE),
      () => lobby('start', lobbyCopy['rules.title'].en),
      () => inTest(),
    ];
    for (const screen of screens) {
      expect(order(await screen())).toEqual(expected);
      await app?.unmount();
      sessionStorage.clear();
    }
    const c = await open('age', {
      'POST /v1/invite/resolve': () => json(404, { error: 'invalid_link' }),
    });
    await at(c, lobbyCopy['unavailable.title'].en);
    expect(order(c)).toEqual(expected);
  });

  it('says whether the panel is open, and gets the focus back when it closes', async () => {
    const c = await lobby('deviceCheck', DEVICE);
    const button = buttonByText(c.querySelector('header') as HTMLElement, HELP) as HTMLElement;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    const { where, support } = await help(c);
    expect([where, support]).toEqual(['deviceCheck', SUPPORT]);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(c.querySelector(`#${button.getAttribute('aria-controls')}`)).not.toBeNull();
    const close = buttonByText(c, 'close the panel') as HTMLElement;
    close.focus();
    await click(close);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
  });

  it('the panel belongs to its step: the next one starts without it, with the focus on its heading', async () => {
    const c = await lobby('deviceCheck', DEVICE);
    await help(c);
    await click(await waitForButton(c.querySelector('main') as HTMLElement, 'Continue'));
    await at(c, lobbyCopy['rules.title'].en);
    expect(buttonByText(c, 'close the panel')).toBeUndefined();
    expect(document.activeElement).toBe(c.querySelector('h1'));
  });

  it('knows no contact before the code, and tells the test when it is open', async () => {
    const early = await open('age');
    await at(early, lobbyCopy['otp.title'].en);
    expect((await help(early)).support).toBeNull();
    await app?.unmount();
    const c = await inTest();
    expect(test?.helpOpen).toBe(false);
    await help(c);
    expect(test?.helpOpen).toBe(true);
    await click(buttonByText(c, 'close the panel') as HTMLElement);
    expect(test?.helpOpen).toBe(false);
  });
});

describe('the skip link (WCAG 2.4.1)', () => {
  it('is the first stop on the test screen only, and leaves the address alone (W2-17)', async () => {
    const lobbyPage = await lobby('deviceCheck', DEVICE);
    const skip = commonCopy['common.skip'].en;
    expect(buttonByText(lobbyPage, skip)).toBeUndefined();
    await app?.unmount();
    const c = await inTest();
    const first = c.querySelector('button, a, input') as HTMLElement;
    expect(first.textContent).toBe(skip);
    const before = location.href;
    await click(first);
    expect(document.activeElement?.id).toBe('question');
    expect(location.href).toBe(before);
  });
});

describe('a withdrawal (B-27)', () => {
  it('is offered from the consent on, and never before it (RE-SEC-3)', async () => {
    for (const [next, title, offered] of [
      ['age', lobbyCopy['age.title'].en, false],
      ['consent', lobbyCopy['consent.title'].en, false],
      ['deviceCheck', DEVICE, true],
      ['start', lobbyCopy['rules.title'].en, true],
    ] as const) {
      const c = await lobby(next, title, { 'GET /v1/lobby/notice': () => json(503, {}) });
      expect([next, (await help(c)).withdraw !== null]).toEqual([next, offered]);
      await app?.unmount();
    }
  });

  it('opening and closing the dialog sends nothing, nor does anything on the way out of the page', async () => {
    const c = await inTest();
    const { onClose } = await openDialog(c);
    await act(async () => onClose());
    expect(c.querySelector('[role="dialog"]')).toBeNull();
    for (const type of ['visibilitychange', 'pagehide', 'beforeunload', 'unload', 'freeze'])
      await act(async () => {
        window.dispatchEvent(new Event(type));
        document.dispatchEvent(new Event(type));
      });
    await app?.unmount();
    app = undefined;
    expect(withdrawals()).toEqual([]);
  });

  it('in the lobby goes with the lobby token, says whether it is pending, and ends the page’s camera proof', async () => {
    const c = await lobby('deviceCheck', DEVICE, {
      'POST /v1/lobby/withdraw': () => json(200, DONE),
    });
    await openDialog(c);
    expect(await send()).toEqual({ kind: 'done' });
    await at(c, WITHDRAWN);
    expect(c.textContent).toContain(statusCopy['status.withdrawn.pending'].en);
    expect(c.querySelector('[role="dialog"]')).toBeNull();
    expect(withdrawals()).toMatchObject([
      {
        path: '/v1/lobby/withdraw',
        headers: { authorization: `Bearer ${LOBBY_TOKEN}` },
        body: { confirm: 'withdraw' },
      },
    ]);
  });

  it('in the test goes with the session token; the proof, both stores and the stored session go', async () => {
    const c = await inTest({ 'POST /v1/session/withdraw': () => json(200, DONE) });
    const proof = test?.consent as ConsentProof;
    expect(isProof(proof)).toBe(true);
    await openDialog(c);
    await send();
    await at(c, WITHDRAWN);
    await settle();
    expect(withdrawals()).toMatchObject([
      { path: '/v1/session/withdraw', headers: { authorization: `Bearer ${SESSION_TOKEN}` } },
    ]);
    expect(isProof(proof)).toBe(false);
    expect(device.log).toEqual(expect.arrayContaining(['wipe', 'voice:wipe']));
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('that is not confirmed changes nothing here: the dialog stays and can ask again', async () => {
    let answer = json(503, { error: 'unavailable' });
    const c = await inTest({ 'POST /v1/session/withdraw': () => answer });
    await openDialog(c);
    expect(await send()).toEqual({ kind: 'unconfirmed' });
    expect(h1Text(c)).toBe('the test');
    expect(isProof(test?.consent as ConsentProof)).toBe(true);
    expect(device.log).not.toContain('wipe');
    answer = json(200, DONE);
    expect(await send()).toEqual({ kind: 'done' });
    await at(c, WITHDRAWN);
  });

  describe('that nobody confirmed is not forgotten when its dialog goes (D6-SEC-1, D6-SEC-2)', () => {
    const NOTE = commonCopy['common.unconfirmed'].en;
    const CHECK = commonCopy['common.unconfirmed.check'].en;
    const away = { 'POST /v1/session/withdraw': () => json(503, { error: 'unavailable' }) };

    it.each([
      ['on hold', () => test?.onSuspended(0), statusCopy['hold.title'].en],
      ['the receipt', () => test?.onReceipt(RECEIPT, 0), statusCopy['receipt.title'].en],
    ] as const)('the test ends under it (%s)', async (_name, end, title) => {
      const c = await inTest(away, LINK_TOKEN);
      await openDialog(c);
      expect(c.textContent).not.toContain(NOTE);
      expect(await send()).toEqual({ kind: 'unconfirmed' });
      expect(c.textContent).not.toContain(NOTE); // the dialog says it
      await act(async () => end());
      await at(c, title);
      expect(c.querySelector('[role="alert"]')?.textContent).toContain(NOTE);
      expect(withdrawals()).toHaveLength(1);
      // To the status page, which says what is recorded and offers the withdrawal again; nothing is sent by itself.
      await click(await waitForButton(c, CHECK));
      await at(c, 'the status page');
      expect(page?.withdraw).toBe(true);
      expect(c.textContent).not.toContain(NOTE);
      expect(withdrawals()).toHaveLength(1);
    });

    it('without a link in the page it says that the link leads there', async () => {
      const c = await inTest(away);
      await openDialog(c);
      await send();
      await act(async () => test?.onReceipt(RECEIPT, 0));
      await at(c, statusCopy['receipt.title'].en);
      expect(c.querySelector('[role="alert"]')?.textContent).toBe(
        `${NOTE} ${commonCopy['common.unconfirmed.byLink'].en}`,
      );
      expect(buttonByText(c, CHECK)).toBeUndefined();
    });

    it.each([
      ['no answer', () => json(503, { error: 'unavailable' })],
      ['a test that is over', () => json(410, { error: 'closed' })],
    ])('closed before the first answer (%s)', async (_name, response) => {
      const answer = deferred<Response>();
      const c = await inTest({ 'POST /v1/session/withdraw': () => answer.promise });
      const { onClose, send: ask } = await openDialog(c);
      const asked = ask();
      await act(async () => onClose());
      expect(c.textContent).not.toContain(NOTE);
      await act(async () => {
        answer.resolve(response());
        await asked;
      });
      expect(c.textContent).toContain(NOTE);
      // Still in the test: the dialog again.
      dialog = null;
      await click(await waitForButton(c, CHECK));
      await waitFor(() => dialog, 'the dialog');
      expect(c.textContent).not.toContain(NOTE);
    });

    it('is not spoken of once it is confirmed, nor when the dialog itself said why nothing was sent', async () => {
      let answer = json(409, { error: 'conflict' });
      const c = await inTest({ 'POST /v1/session/withdraw': () => answer });
      const { onClose } = await openDialog(c);
      expect(await send()).toEqual({ kind: 'running' });
      await act(async () => onClose());
      expect(c.textContent).not.toContain(NOTE);
      await act(async () => panel?.onClose());
      await openDialog(c);
      answer = json(503, { error: 'unavailable' });
      await send();
      answer = json(200, DONE);
      await send();
      await at(c, WITHDRAWN);
      expect(c.textContent).not.toContain(NOTE);
    });

    it('is over once the status page knows better', async () => {
      const c = await inTest(away, LINK_TOKEN);
      await openDialog(c);
      await send();
      await act(async () => test?.onReceipt(RECEIPT, 0));
      await click(await waitForButton(c, CHECK));
      await at(c, 'the status page');
      await act(async () => page?.onWithdrawal(async () => ({ ok: true }) as never));
      await act(async () => page?.onBack?.());
      await at(c, statusCopy['receipt.title'].en);
      expect(c.textContent).not.toContain(NOTE);
    });
  });

  it('of a test on hold, through the status page: what this device kept of the session goes too', async () => {
    const c = await lobby('start', lobbyCopy['rules.title'].en, {
      'POST /v1/session/start': () =>
        json(200, { state: 'suspended_awaiting_reschedule', sessionId: SESSION_ID, tail: null }),
      'POST /v1/portal/withdraw': () => json(200, DONE),
    });
    device.stores.set(SESSION_ID, new Map([['s', []]]));
    device.stores.set('another candidate’s', new Map([['s', []]]));
    await click(c.querySelector<HTMLInputElement>('input[type="checkbox"]') as HTMLElement);
    await click(await waitForButton(c, lobbyCopy['start.button'].en));
    await at(c, statusCopy['hold.title'].en);
    const { withdraw } = await help(c);
    if (withdraw?.from !== 'here') throw new Error('not offered');
    await act(async () => withdraw.open());
    await at(c, 'the status page');
    const api = page?.api;
    await act(async () => page?.onWithdrawal(() => api?.portalWithdraw(PORTAL_TOKEN) as never));
    await act(async () => page?.onWithdraw());
    await waitFor(() => dialog, 'the dialog');
    await send();
    await at(c, WITHDRAWN);
    await settle();
    expect([...device.stores.keys()]).toEqual(['another candidate’s']);
    expect(device.log).toContain(`voice:delete:${SESSION_ID}`);
  });

  it('that a reload hears of: the store of the session it had goes', async () => {
    device.stores.set(SESSION_ID, new Map([['s', []]]));
    saveSession({ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewV3At(Date.now()) });
    const c = await open(
      'start',
      { 'POST /v1/session/attach': () => json(409, { error: 'withdrawn' }) },
      { ...BOOT, linkToken: null },
    );
    await at(c, WITHDRAWN);
    await settle();
    expect(device.stores.size).toBe(0);
  });

  it('confirmed after another link took the page over: its own store goes, the next candidate’s page stays', async () => {
    const held = deferred<Response>();
    const c = await inTest({ 'POST /v1/session/withdraw': () => held.promise });
    device.stores.set(SESSION_ID, new Map([['s', []]]));
    await openDialog(c);
    const sending = dialog?.send();
    history.replaceState(null, '', '/i');
    await act(async () => {
      location.hash = 'C'.repeat(43);
      window.dispatchEvent(new Event('hashchange'));
    });
    await at(c, lobbyCopy['otp.title'].en);
    held.resolve(json(200, DONE));
    await act(async () => void (await sending));
    await settle();
    expect(h1Text(c)).toBe(lobbyCopy['otp.title'].en);
    expect(device.stores.size).toBe(0);
  });

  it('the dialog and the panel belong to one visit of a screen: a second visit starts without them', async () => {
    const c = await lobby('start', lobbyCopy['rules.title'].en, {
      'POST /v1/session/start': () =>
        json(200, { state: 'submitted', sessionId: SESSION_ID, receipt: RECEIPT }),
    });
    await click(c.querySelector<HTMLInputElement>('input[type="checkbox"]') as HTMLElement);
    await click(await waitForButton(c, lobbyCopy['start.button'].en));
    await at(c, statusCopy['receipt.title'].en);
    await help(c);
    const visit = async () => {
      await click(await waitForButton(c, statusCopy['status.entry'].en));
      await at(c, 'the status page');
      await act(async () => page?.onWithdrawal(async () => json(503, {}) as never));
    };
    await visit();
    await act(async () => page?.onWithdraw());
    await waitFor(() => c.querySelector('[role="dialog"]'), 'the dialog');
    await act(async () => page?.onBack?.());
    await at(c, statusCopy['receipt.title'].en);
    expect(buttonByText(c, 'close the panel')).toBeUndefined();
    await visit();
    expect(c.querySelector('[role="dialog"]')).toBeNull();
  });

  it('from the lobby while the test runs on another page withdraws nothing', async () => {
    const c = await lobby('start', lobbyCopy['rules.title'].en, {
      'POST /v1/lobby/withdraw': () => json(409, { error: 'conflict' }),
    });
    await openDialog(c);
    expect(await send()).toEqual({ kind: 'running' });
    expect(h1Text(c)).toBe(lobbyCopy['rules.title'].en);
  });

  it('with a login that is over leads to the status page and its code', async () => {
    const c = await lobby('deviceCheck', DEVICE, {
      'POST /v1/lobby/withdraw': () => json(401, { error: 'token_expired' }),
    });
    await openDialog(c);
    expect(await send()).toEqual({ kind: 'newCode' });
    await act(async () => dialog?.onNewCode?.());
    await at(c, 'the status page');
    expect(page).toMatchObject({ withdraw: true, onBack: null, linkToken: LINK_TOKEN });
  });

  it('on the status page itself a login that ran out starts the page again (30 minutes)', async () => {
    const c = await open('start', {
      'POST /v1/invite/resolve': () => json(200, { state: 'submitted' }),
      'POST /v1/portal/withdraw': () => json(401, { error: 'token_expired' }),
    });
    await at(c, 'the status page');
    const first = page;
    await act(async () =>
      first?.onWithdrawal(() => first.api.portalWithdraw(PORTAL_TOKEN) as never),
    );
    await act(async () => page?.onWithdraw());
    await waitFor(() => dialog, 'the dialog');
    expect(await send()).toEqual({ kind: 'newCode' });
    const mounts = pageMounts;
    await act(async () => dialog?.onNewCode?.());
    expect(page?.withdraw).toBe(true);
    expect(pageMounts).toBe(mounts + 1); // nothing of the old login is left in it
    expect(c.querySelector('[role="dialog"]')).toBeNull();
    // The old login's way to send is gone with it.
    expect((await help(c)).withdraw).toBeNull();
  });

  it.each([
    ['start', '/v1/session/start', lobbyCopy['rules.title'].en],
    ['photo', '/v1/lobby/extra-time/start-now', lobbyCopy['extra.title'].en],
  ])(
    'a refusal that comes after the candidate left the step (%s) does not take the status page away',
    async (next, path, title) => {
      const held = deferred<Response>();
      const extraTime = {
        status: 'pending' as const,
        requestedPct: 50 as const,
        grantedPct: null,
        decisionDueAt: '2026-10-21T10:00:00.000Z',
      };
      const declared = lobbyContext({ accommodationsDeclared: true, extraTime });
      const c = await lobby(next, title, {
        'POST /v1/otp/verify': () =>
          json(200, {
            lobbyToken: LOBBY_TOKEN,
            expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
            next,
            lobby: declared,
          }),
        [`POST ${path}`]: () => held.promise,
        'POST /v1/lobby/withdraw': () => json(401, { error: 'token_expired' }),
      });
      const box = c.querySelector<HTMLInputElement>('main input[type="checkbox"]');
      if (box !== null) await click(box);
      await click(c.querySelector('main button') as HTMLElement);
      expect(net.calls.at(-1)?.path).toBe(path);
      await openDialog(c);
      await send();
      await act(async () => dialog?.onNewCode?.());
      await at(c, 'the status page');
      held.resolve(json(410, { error: 'link_expired' }));
      await settle(20);
      expect(h1Text(c)).toBe('the status page');
    },
  );

  it('the same link opened on a status page without a way back starts over: the way back to the test', async () => {
    const c = await lobby('deviceCheck', DEVICE, {
      'POST /v1/lobby/withdraw': () => json(401, { error: 'token_expired' }),
    });
    await openDialog(c);
    await send();
    await act(async () => dialog?.onNewCode?.());
    await at(c, 'the status page');
    await act(async () => {
      history.replaceState(null, '', '/i');
      location.hash = LINK_TOKEN;
      window.dispatchEvent(new Event('hashchange'));
    });
    await at(c, lobbyCopy['otp.title'].en);
  });

  it('counts as done also when the code that clears the recordings cannot be loaded', async () => {
    const c = await inTest({ 'POST /v1/session/withdraw': () => json(200, DONE) });
    device.failDelete = true;
    await openDialog(c);
    expect(await send()).toEqual({ kind: 'done' });
    await at(c, WITHDRAWN);
  });

  it('after the test goes through the status page, whose login brings the way to send it', async () => {
    const c = await lobby('start', lobbyCopy['rules.title'].en, {
      'POST /v1/session/start': () =>
        json(200, { state: 'submitted', sessionId: SESSION_ID, receipt: RECEIPT }),
      'POST /v1/portal/withdraw': () => json(200, { state: 'withdrawn', pending: false }),
    });
    await click(c.querySelector<HTMLInputElement>('input[type="checkbox"]') as HTMLElement);
    await click(await waitForButton(c, lobbyCopy['start.button'].en));
    await at(c, statusCopy['receipt.title'].en);
    const { withdraw } = await help(c);
    if (withdraw?.from !== 'here') throw new Error('not offered');
    await act(async () => withdraw.open());
    await at(c, 'the status page');
    expect(page?.withdraw).toBe(true);
    // Before that page's own login nothing can be withdrawn.
    expect((await help(c)).withdraw).toBeNull();
    const api = page?.api;
    await act(async () => {
      page?.onWithdrawal(() => api?.portalWithdraw(PORTAL_TOKEN) as never);
    });
    await act(async () => page?.onWithdraw());
    await waitFor(() => dialog, 'the dialog');
    await send();
    await at(c, WITHDRAWN);
    expect(c.textContent).toContain(statusCopy['status.withdrawn.body'].en);
    expect(withdrawals()).toMatchObject([
      { path: '/v1/portal/withdraw', headers: { authorization: `Bearer ${PORTAL_TOKEN}` } },
    ]);
  });

  it('on a receipt without a link in the page: the panel says that the link leads there', async () => {
    saveSession({ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewV3At(Date.now()) });
    const c = await open(
      'start',
      {
        'POST /v1/session/attach': () =>
          json(200, { view: viewV3At(Date.now(), { receipt: RECEIPT }) }),
      },
      { ...BOOT, linkToken: null },
    );
    await at(c, statusCopy['receipt.title'].en);
    expect((await help(c)).withdraw).toEqual({ from: 'link' });
  });
});
