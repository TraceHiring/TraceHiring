// @vitest-environment happy-dom
// M3B-REV-3 (B-22, B-27; rule 8): the microphone never opens by itself behind the withdrawal dialog, nor after a withdrawal that
// nobody has confirmed. The real app, dialog and recorder, in the test and in the device check. Synthetic sound only.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from './App';
import {
  buttonByText,
  click,
  mockFetch,
  mount,
  settle,
  waitFor,
  waitForButton,
  type Mounted,
} from './dom.test-helpers';
import {
  ackFields,
  BUFFER_KEY,
  json,
  LINK_TOKEN,
  SESSION_TOKEN,
  STREAM_ID,
  viewV3At,
  voiceItem,
  voiceSection,
} from './fixtures.test-helpers';
import { linkHashOf } from './boot';
import { helpCopy } from './help/copy';
import { commonCopy } from './i18n/common';
import { dropConsent } from './media/consent';
import { SESSION_DEPS } from './session-deps';
import { saveSession } from './session-store';
import { fakeMicrophone, type FakeMicrophone } from './voice/fake-recorder.test-helpers';
import { LEAD_IN_MS } from './voice/prep';
import { voiceCopy } from './voice/copy';

let app: Mounted | undefined;
let mic: FakeMicrophone;
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  sessionStorage.clear();
  mic = fakeMicrophone();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  dropConsent();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const view = () => viewV3At(Date.now(), { sections: [voiceSection({ position: 1 })] });

/** The app as this tab opens it, with the session that it has stored. */
const reopened = async () => {
  app = await mount(
    <App
      boot={{
        ...{ linkToken: LINK_TOKEN, badLink: false, stored: null },
        origin: 'https://edge.example.test',
      }}
      deps={SESSION_DEPS}
    />,
  );
  const c = app.container;
  await waitFor(() => c.querySelector('[data-testid="voice-item"]'), 'the question', 10_000);
  return c;
};

/** The app at a spoken question whose time to prepare is over; no withdrawal is ever confirmed. */
const atTheQuestion = async (
  withdraws: () => Response | Promise<Response> = () => json(503, { error: 'unavailable' }),
) => {
  saveSession({
    ...{ sessionToken: SESSION_TOKEN, streamId: STREAM_ID, view: view() },
    linkHash: await linkHashOf(LINK_TOKEN),
  });
  const servedAt = new Date(Date.now() - 60_000).toISOString();
  const net = mockFetch({
    'POST /v1/session/attach': () => json(200, { view: view(), bufferKey: BUFFER_KEY }),
    'GET /v1/session/items/:pos': () => json(200, voiceItem(1, { servedAt })),
    'POST /v1/session/withdraw': withdraws,
    'POST /v1/session/events': (req) => {
      const { events } = req.body as { events: ClientEventV3[] };
      return json(200, {
        ...{ ackSeq: events.at(-1)?.seq, ...ackFields(STREAM_ID), state: 'in_progress' },
        serverNow: new Date().toISOString(),
        deadlineAt: new Date(Date.now() + 1_000_000).toISOString(),
      });
    },
  });
  const c = await reopened();
  await click(await waitForButton(c, commonCopy['common.help'].en));
  await click(await waitForButton(c, helpCopy['withdraw.open'].en));
  const dialog = await waitFor(() => c.querySelector('dialog'), 'the dialog');
  return { c, dialog, net };
};

it('in the test: not while the dialog is open, not after "Withdraw" without an answer, not after it was closed', async () => {
  const { c, dialog, net } = await atTheQuestion();
  await settle(LEAD_IN_MS + 1_000);
  expect(mic.getUserMedia).not.toHaveBeenCalled();
  await click(dialog.querySelector('input') as HTMLElement);
  await click(await waitForButton(dialog, helpCopy['withdraw.confirm'].en));
  await waitFor(
    () => dialog.textContent?.includes(helpCopy['withdraw.unconfirmed'].en),
    'no confirmation',
  );
  await settle(LEAD_IN_MS + 1_000);
  expect(net.paths()).toContain('POST /v1/session/withdraw');
  await click(await waitForButton(dialog, commonCopy['common.close'].en));
  await waitFor(() => c.querySelector('dialog') === null, 'the test again');
  await settle(LEAD_IN_MS + 1_000);
  expect(c.textContent).toContain(voiceCopy['voice.prep.held'].en);
  expect(mic.getUserMedia).not.toHaveBeenCalled();
  expect(net.paths().filter((p) => p.includes('/voice/'))).toEqual([]);
}, 60_000);

// SR-M-1. The rule: from the first press on "Withdraw" nothing records, by any button and after a reload, until the withdrawal is refused
// or the candidate takes it back.
const live = () => mic.tracks.filter((track) => track.readyState === 'live').length;
const pressWithdraw = async (d: HTMLElement) => {
  await click(d.querySelector('input') as HTMLElement);
  await click(await waitForButton(d, helpCopy['withdraw.confirm'].en));
};
const unconfirmed = async (d: HTMLElement) => {
  await pressWithdraw(d);
  await waitFor(() => d.textContent?.includes(helpCopy['withdraw.unconfirmed'].en), 'no answer');
  await click(await waitForButton(d, commonCopy['common.close'].en));
};
const askAgain = async (c: HTMLElement) => {
  await click(await waitForButton(c, commonCopy['common.unconfirmed.check'].en));
  return waitFor(() => c.querySelector('dialog'), 'the dialog');
};
/** Closes the dialog without a word about the withdrawal: only "Cancel" takes one back. */
const escape = () =>
  act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));

const nothingRecords = async (c: HTMLElement) => {
  await waitFor(() => live() === 0, 'the microphone off');
  const calls = mic.getUserMedia.mock.calls.length;
  await settle(LEAD_IN_MS + 1_000);
  expect(mic.getUserMedia.mock.calls.length).toBe(calls);
  expect(buttonByText(c, voiceCopy['voice.prep.ready'].en)).toBeUndefined();
  expect(c.textContent).toContain(voiceCopy['voice.prep.held'].en);
};

it('in the test: a withdrawal that nobody confirmed ends the recording, and none can begin until it is taken back', async () => {
  const { c, dialog } = await atTheQuestion();
  await unconfirmed(dialog);
  await nothingRecords(c);
  // Taken back by the button at the question: the lead-in, then the recording.
  await click(await waitForButton(c, voiceCopy['voice.prep.goOn'].en));
  await waitForButton(c, voiceCopy['voice.prep.ready'].en);
  await click(await waitForButton(c, voiceCopy['voice.prep.ready'].en));
  await waitFor(() => live() === 1, 'the microphone');
  // The page still says that nobody confirmed it: it may stand at the edge.
  expect(c.textContent).toContain(commonCopy['common.unconfirmed'].en);
  // The second press ends this one too, while its answer is still awaited.
  await pressWithdraw(await askAgain(c));
  await waitFor(() => live() === 0, 'the microphone off');
  const calls = mic.getUserMedia.mock.calls.length;
  await settle(LEAD_IN_MS + 1_000);
  expect([live(), mic.getUserMedia.mock.calls.length]).toEqual([0, calls]);
}, 90_000);

it('in the test: "Cancel" in the dialog takes an unconfirmed withdrawal back', async () => {
  const { c, dialog } = await atTheQuestion();
  await unconfirmed(dialog);
  await nothingRecords(c);
  const again = await askAgain(c);
  await click(await waitForButton(again, helpCopy['withdraw.cancel'].en));
  await waitForButton(c, voiceCopy['voice.prep.ready'].en);
}, 90_000);

it('in the test: "Close" takes nothing back, nor does a reload', async () => {
  let answer = 503;
  const { c, dialog } = await atTheQuestion(() => json(answer, { error: 'unavailable' }));
  await unconfirmed(dialog);
  await nothingRecords(c);
  await app?.unmount();
  const next = await reopened();
  await waitFor(() => next.textContent?.includes(commonCopy['common.unconfirmed'].en), 'the line');
  await nothingRecords(next);
  // Nor does a refusal: the request of the page before is still open.
  answer = 429;
  const again = await askAgain(next);
  await pressWithdraw(again);
  await waitFor(() => again.querySelector('[role="alert"]'), 'the refusal');
  await escape();
  await nothingRecords(next);
  await click(await waitForButton(next, voiceCopy['voice.prep.goOn'].en));
  await waitForButton(next, voiceCopy['voice.prep.ready'].en);
  await app?.unmount();
  const last = await reopened(); // and that is kept too
  await waitForButton(last, voiceCopy['voice.prep.ready'].en);
}, 90_000);

it('in the test: a withdrawal that was refused holds nothing back, but for one that nobody confirmed before it', async () => {
  let answer = 429;
  const { c, dialog } = await atTheQuestion(() => json(answer, { error: 'unavailable' }));
  await pressWithdraw(dialog);
  await waitFor(() => dialog.querySelector('[role="alert"]'), 'the refusal');
  await escape();
  await waitForButton(c, voiceCopy['voice.prep.ready'].en);
  answer = 503;
  await click(await waitForButton(c, helpCopy['withdraw.open'].en));
  await unconfirmed(await waitFor(() => c.querySelector('dialog'), 'the dialog'));
  answer = 429;
  const again = await askAgain(c);
  await pressWithdraw(again);
  await waitFor(() => again.querySelector('[role="alert"]'), 'the second refusal');
  await escape();
  await nothingRecords(c);
}, 60_000);

// SEC-1: the refusal of one request says nothing about another one that nobody has answered.
it('in the test: a refusal of the dialog’s own second try lifts nothing', async () => {
  let tries = 0;
  const { c, dialog } = await atTheQuestion(() => {
    tries += 1;
    return json(tries === 1 ? 503 : 429, { error: 'unavailable' });
  });
  await pressWithdraw(dialog);
  await waitFor(() => tries === 2, 'the second try', 6_000);
  await settle(100);
  await click(await waitForButton(dialog, commonCopy['common.close'].en));
  await nothingRecords(c);
}, 60_000);

it('in the test: nor does a late refusal while another press is under way', async () => {
  const answers: ((res: Response) => void)[] = [];
  const { c, dialog } = await atTheQuestion(
    () => new Promise<Response>((resolve) => void answers.push(resolve)),
  );
  await pressWithdraw(dialog);
  await waitFor(() => answers.length === 1, 'the first request');
  await click(await waitForButton(dialog, commonCopy['common.close'].en));
  await click(await waitForButton(c, helpCopy['withdraw.open'].en));
  const again = await waitFor(() => c.querySelector('dialog'), 'the dialog');
  await pressWithdraw(again);
  await waitFor(() => answers.length === 2, 'the second request');
  await act(async () => answers[0]?.(json(429, { error: 'rate_limited' })));
  await click(await waitForButton(again, commonCopy['common.close'].en));
  await nothingRecords(c);
}, 60_000);

it('in the test: nor does the answer to a request that was taken back, while a later one is open', async () => {
  const answers: ((res: Response) => void)[] = [];
  const { c, dialog } = await atTheQuestion(
    () => new Promise<Response>((resolve) => void answers.push(resolve)),
  );
  await pressWithdraw(dialog);
  await waitFor(() => answers.length === 1, 'the first request');
  await click(await waitForButton(dialog, commonCopy['common.close'].en));
  const reopen = async () => {
    await click(await waitForButton(c, helpCopy['withdraw.open'].en));
    return waitFor(() => c.querySelector('dialog'), 'the dialog');
  };
  await click(await waitForButton(await reopen(), helpCopy['withdraw.cancel'].en));
  const again = await reopen();
  await pressWithdraw(again);
  await waitFor(() => answers.length === 2, 'the second request');
  await act(async () => answers[0]?.(json(429, { error: 'rate_limited' })));
  await click(await waitForButton(again, commonCopy['common.close'].en));
  await nothingRecords(c);
}, 60_000);

it('in the test: "Cancel" goes back to the question, and the recording starts after its lead-in', async () => {
  const { c, dialog } = await atTheQuestion();
  await settle(LEAD_IN_MS + 1_000);
  await click(await waitForButton(dialog, helpCopy['withdraw.cancel'].en));
  await settle(1_000);
  expect(mic.getUserMedia).not.toHaveBeenCalled();
  await waitFor(
    () => mic.getUserMedia.mock.calls.length === 1,
    'the microphone',
    LEAD_IN_MS + 2_000,
  );
  expect(buttonByText(c, voiceCopy['voice.stop'].en)).toBeDefined();
}, 60_000);
