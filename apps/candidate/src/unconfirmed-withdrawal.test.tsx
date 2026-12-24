// @vitest-environment happy-dom
// A withdrawal that nobody confirmed (specs/m3b-candidate-experience.md B-27, B-29; D6-SEC-1, RE6-1, RE6-4, RE6-5), through the real app,
// dialog, panel and status page over a fake edge. The line about it stays until the status page has read whether a withdrawal
// is recorded, either way; a call that failed ends nothing; and the focus is never lost with the line. shell.test.tsx has the
// same line around stand-ins.
import type { PortalStatusRes } from '@trace/shared/contracts/candidate';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { deviceCheckCopy } from './device-check/copy';
import {
  buttonByText,
  deferred,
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
  json,
  LINK_TOKEN,
  LOBBY_TOKEN,
  lobbyContext,
  RECEIPT,
  SESSION_ID,
  statusRes,
} from './fixtures.test-helpers';
import { helpCopy } from './help/copy';
import { commonCopy } from './i18n/common';
import { lobbyCopy } from './lobby/copy';
import { dropConsent } from './media/consent';
import { PORTAL_TOKEN } from './schedule/fixtures.test-helpers';
import { fakeDeps } from './session-fakes.test-helpers';
import { statusCopy } from './status/copy';
import { pressFocused } from './steps/screens.test-helpers';

const LINE = commonCopy['common.unconfirmed'].en;
const BY_LINK = commonCopy['common.unconfirmed.byLink'].en;
const CHECK = commonCopy['common.unconfirmed.check'].en;
const CONTINUE = commonCopy['common.continue'].en;
const CLOSE = commonCopy['common.close'].en;
const BACK = commonCopy['common.back'].en;
const RECEIVED = statusCopy['receipt.title'].en;
const STATUS = statusCopy['status.title'].en;
const RECORDED = statusCopy['status.withdrawal.recorded'].en;
const WITHDRAW = helpCopy['withdraw.open'].en;

const away = () => json(503, { error: 'unavailable' });
const facts = (over: Partial<PortalStatusRes> = {}) => json(200, statusRes(over));
const recorded = () =>
  facts({ withdrawal: { status: 'recorded', requestedAt: '2026-10-20T04:30:00.000Z' } });

let app: Mounted | undefined;
let net: ReturnType<typeof mockFetch>;
/** What the edge answers next, in this order; asked more often than that, the test fails. */
let statuses: (() => Response | Promise<Response>)[];
let withdrawals: (() => Response | Promise<Response>)[];
const next = (answers: (() => Response | Promise<Response>)[], what: string) => {
  const answer = answers.shift();
  if (answer === undefined) throw new Error(`one ${what} too many`);
  return answer();
};
const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();

const open = async (step: 'start' | 'deviceCheck') => {
  net = mockFetch({
    'POST /v1/invite/resolve': () => json(200, { state: 'sent', title: 'Synthetic test' }),
    'POST /v1/otp/request': () =>
      json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
    'POST /v1/otp/verify': () =>
      net.calls.filter((k) => k.path === '/v1/otp/verify').length === 1
        ? json(200, {
            ...{ lobbyToken: LOBBY_TOKEN, expiresAt: inAnHour() },
            ...{ next: step, lobby: lobbyContext() },
          })
        : json(200, { portalToken: PORTAL_TOKEN, expiresAt: inAnHour() }),
    'POST /v1/session/start': () =>
      json(200, { state: 'submitted', sessionId: SESSION_ID, receipt: RECEIPT }),
    'GET /v1/portal/status': () => next(statuses, 'status'),
    'POST /v1/portal/withdraw': () => next(withdrawals, 'withdrawal'),
    'POST /v1/lobby/withdraw': () => next(withdrawals, 'withdrawal'),
  });
  app = await mount(
    <App
      boot={{
        ...{ linkToken: LINK_TOKEN, badLink: false, stored: null },
        origin: 'https://edge.example.test',
      }}
      deps={fakeDeps()}
    />,
  );
  await code(app.container);
  return app.container;
};
const press = async (c: ParentNode, label: string) => pressFocused(await waitForButton(c, label));
const at = (c: HTMLElement, title: string) => waitFor(() => h1Text(c) === title, title);
const code = async (c: HTMLElement) => {
  await press(c, lobbyCopy['otp.send'].en);
  const field = await waitFor(
    () => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
    'the code',
  );
  await typeInto(field, '123456');
  await press(c, CONTINUE);
};
const dialog = (c: HTMLElement) => c.querySelector('dialog');
const theDialog = (c: HTMLElement) => waitFor(() => dialog(c), 'the dialog');
const line = (c: HTMLElement) =>
  [...c.querySelectorAll('[role="alert"]')].find((el) => el.textContent?.includes(LINE));
const theLine = (c: HTMLElement) => waitFor(() => line(c), 'the line');
const asked = () => net.paths().filter((path) => path === 'GET /v1/portal/status').length;
const closeDialog = async (c: HTMLElement) => press(dialog(c) as HTMLElement, CLOSE);
/** In the open dialog: the tick, the click, and an answer that leaves it open. */
const withdraw = async (c: HTMLElement) => {
  const d = await theDialog(c);
  await pressFocused(d.querySelector('input') as HTMLElement);
  await press(d, helpCopy['withdraw.confirm'].en);
};
const unconfirmed = async (c: HTMLElement) => {
  await withdraw(c);
  await waitFor(
    () => dialog(c)?.textContent?.includes(helpCopy['withdraw.unconfirmed'].en),
    'its words',
  );
};
const toReceipt = async () => {
  const c = await open('start');
  await at(c, lobbyCopy['rules.title'].en);
  await pressFocused(c.querySelector('input[type="checkbox"]') as HTMLElement);
  await press(c, lobbyCopy['start.button'].en);
  await at(c, RECEIVED);
  return c;
};
/** From the receipt to the facts of the status page. */
const toFacts = async () => {
  const c = await toReceipt();
  await press(c, statusCopy['status.entry'].en);
  await at(c, STATUS);
  await code(c);
  await waitForButton(c, WITHDRAW);
  return c;
};

beforeEach(() => {
  history.replaceState(null, '', '/');
  sessionStorage.clear();
  [statuses, withdrawals] = [[], []];
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  dropConsent();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the line at the receipt ends when the status page has read the facts (RE6-1)', () => {
  /** Withdrawn on the status page without an answer, and back at the receipt: nobody knows. */
  const inDoubt = async () => {
    statuses = [facts, away];
    withdrawals = [away];
    const c = await toFacts();
    await press(c, WITHDRAW);
    await unconfirmed(c);
    await closeDialog(c);
    await waitFor(() => asked() === 2, 'the facts again');
    await press(c, BACK);
    await at(c, RECEIVED);
    await theLine(c);
    return c;
  };
  /** The button of the line, and a new code. */
  const check = async (c: HTMLElement) => {
    await press(c, CHECK);
    await at(c, STATUS);
    expect(line(c)).toBeUndefined(); // who comes to check is told by the facts
    await code(c);
  };

  it('one is recorded', async () => {
    const c = await inDoubt();
    statuses = [recorded];
    await check(c);
    await waitFor(() => c.textContent?.includes(RECORDED), 'the withdrawal');
    expect(dialog(c)).toBeNull();
    await press(c, BACK);
    await at(c, RECEIVED);
    expect(line(c)).toBeUndefined();
  });

  it('none is recorded: the dialog is offered again', async () => {
    const c = await inDoubt();
    statuses = [facts];
    await check(c);
    await press(await theDialog(c), helpCopy['withdraw.cancel'].en);
    await press(c, BACK);
    await at(c, RECEIVED);
    expect(line(c)).toBeUndefined();
  });

  it('a status that does not come ends nothing', async () => {
    const c = await inDoubt();
    statuses = [away];
    await check(c);
    await waitForButton(c, commonCopy['common.retry'].en);
    await press(c, BACK);
    await at(c, RECEIVED);
    await theLine(c);
  });
});

describe('on the status page itself (RE6-4)', () => {
  it('the facts are read again, and until they come the line says it; then they say it', async () => {
    const held = deferred<Response>();
    statuses = [facts, () => held.promise];
    withdrawals = [away];
    const c = await toFacts();
    await press(c, WITHDRAW);
    await unconfirmed(c);
    expect(line(c)).toBeUndefined(); // the dialog says it
    expect(asked()).toBe(1);
    await closeDialog(c);
    await theLine(c);
    expect(asked()).toBe(2);
    held.resolve(recorded());
    await waitFor(() => c.textContent?.includes(RECORDED), 'the withdrawal');
    expect(line(c)).toBeUndefined();
    expect(buttonByText(c, WITHDRAW)).toBeUndefined();
    // The dialog gave the focus back to a button that is gone now.
    expect(document.activeElement).toBe(c.querySelector('h1'));
    expect(net.paths().filter((path) => path === 'POST /v1/portal/withdraw')).toHaveLength(1);
  });

  it('none is recorded: the line goes, the withdrawal stays offered, and no dialog opens by itself', async () => {
    statuses = [facts, facts];
    withdrawals = [away];
    const c = await toReceipt();
    // Straight to the withdrawal, so this page opens the dialog itself, once.
    await press(c, commonCopy['common.help'].en);
    await press(c, WITHDRAW);
    await at(c, STATUS);
    await code(c);
    await unconfirmed(c);
    await closeDialog(c);
    await waitFor(() => asked() === 2, 'the facts again');
    await settle(20);
    expect(line(c)).toBeUndefined();
    expect(dialog(c)).toBeNull();
    expect(buttonByText(c, WITHDRAW)).toBeDefined();
  });

  it('closed before the answer came: once it left the matter open, the facts are read', async () => {
    const [answer, held] = [deferred<Response>(), deferred<Response>()];
    statuses = [facts, () => held.promise];
    withdrawals = [() => answer.promise];
    const c = await toFacts();
    await press(c, WITHDRAW);
    await withdraw(c);
    await closeDialog(c);
    await settle(20);
    expect([asked(), line(c)]).toEqual([1, undefined]);
    await act(async () => answer.resolve(away()));
    await theLine(c);
    expect(asked()).toBe(2);
  });

  it('facts that were asked for before the next request say nothing about it', async () => {
    const [old, fresh] = [deferred<Response>(), deferred<Response>()];
    statuses = [facts, () => old.promise, () => fresh.promise];
    withdrawals = [away, away];
    const c = await toFacts();
    await press(c, WITHDRAW);
    await unconfirmed(c);
    await closeDialog(c);
    await press(c, CHECK);
    await unconfirmed(c);
    await act(async () => old.resolve(facts()));
    await settle(20);
    await closeDialog(c);
    await theLine(c);
    expect(asked()).toBe(3);
    fresh.resolve(recorded());
    await waitFor(() => c.textContent?.includes(RECORDED), 'the withdrawal');
    expect(line(c)).toBeUndefined();
  });

  it('a login that ran out meanwhile: a new code, no way to send any more, and the line stays', async () => {
    statuses = [facts, () => json(401, { error: 'token_expired' })];
    withdrawals = [away];
    const c = await toFacts();
    await press(c, WITHDRAW);
    await unconfirmed(c);
    await closeDialog(c);
    await waitFor(() => c.textContent?.includes(statusCopy['status.loginOver'].en), 'the words');
    expect(buttonByText(c, WITHDRAW)).toBeUndefined();
    expect(buttonByText(c, CHECK)).toBeUndefined();
    // The way on is on this very page: no word of the link.
    expect((await theLine(c)).textContent).toBe(LINE);
    expect(c.textContent).not.toContain(BY_LINK);
    statuses = [recorded];
    await code(c);
    await waitFor(() => c.textContent?.includes(RECORDED), 'the withdrawal');
    expect(line(c)).toBeUndefined();
  });
});

describe('the focus (RE6-5)', () => {
  it.each(['the button', 'Escape'])(
    'is not lost when the dialog that the line’s button opened is closed (%s)',
    async (how) => {
      withdrawals = [away];
      const c = await open('deviceCheck');
      await at(c, deviceCheckCopy['device.title'].en);
      await press(c, commonCopy['common.help'].en);
      await press(c, WITHDRAW);
      await unconfirmed(c);
      await closeDialog(c);
      // Opened from the panel, the dialog gives the focus back there and the line takes nothing.
      await theLine(c);
      expect(document.activeElement).toBe(buttonByText(c, WITHDRAW));
      await press(c, CHECK);
      await theDialog(c);
      expect(line(c)).toBeUndefined();
      if (how === 'Escape')
        await act(async () => {
          document.activeElement?.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
          );
        });
      else await press(dialog(c) as HTMLElement, helpCopy['withdraw.cancel'].en);
      expect(dialog(c)).toBeNull();
      // "Cancel" takes the withdrawal back (FIX-3): the step itself is there again, and as every new one it begins at its heading.
      if (how === 'Escape') expect(document.activeElement).toBe(buttonByText(c, CHECK));
      else {
        expect(document.activeElement).toBe(c.querySelector('h1'));
        expect(h1Text(c)).toBe(deviceCheckCopy['device.title'].en);
      }
    },
  );

  it('goes to the heading of the status page when the facts take the line away under it', async () => {
    const held = deferred<Response>();
    statuses = [facts, away, () => held.promise];
    withdrawals = [away];
    const c = await toFacts();
    await press(c, WITHDRAW);
    await unconfirmed(c);
    await closeDialog(c);
    await press(c, CHECK);
    await press(await theDialog(c), helpCopy['withdraw.cancel'].en);
    expect(document.activeElement).toBe(buttonByText(c, CHECK));
    held.resolve(facts());
    await waitFor(() => line(c) === undefined, 'the end of the line');
    expect(document.activeElement).toBe(c.querySelector('h1'));
  });
});
