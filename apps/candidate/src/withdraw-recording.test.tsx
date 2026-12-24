// @vitest-environment happy-dom
// M3B-REV-3 (B-22, B-27; rule 8): the microphone never opens by itself behind the withdrawal dialog, nor after a withdrawal that
// nobody has confirmed. The real app, dialog and recorder, in the test and in the device check. Synthetic sound only.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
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

/** The app at a spoken question whose time to prepare is over; no withdrawal is ever confirmed. */
const atTheQuestion = async () => {
  saveSession({
    ...{ sessionToken: SESSION_TOKEN, streamId: STREAM_ID, view: view() },
    linkHash: await linkHashOf(LINK_TOKEN),
  });
  const servedAt = new Date(Date.now() - 60_000).toISOString();
  const net = mockFetch({
    'POST /v1/session/attach': () => json(200, { view: view(), bufferKey: BUFFER_KEY }),
    'GET /v1/session/items/:pos': () => json(200, voiceItem(1, { servedAt })),
    'POST /v1/session/withdraw': () => json(503, { error: 'unavailable' }),
    'POST /v1/session/events': (req) => {
      const { events } = req.body as { events: ClientEventV3[] };
      return json(200, {
        ...{ ackSeq: events.at(-1)?.seq, ...ackFields(STREAM_ID), state: 'in_progress' },
        serverNow: new Date().toISOString(),
        deadlineAt: new Date(Date.now() + 1_000_000).toISOString(),
      });
    },
  });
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
  expect(c.textContent).toContain(voiceCopy['voice.prep.held'].en.slice(0, 40));
  expect(mic.getUserMedia).not.toHaveBeenCalled();
  expect(net.paths().filter((p) => p.includes('/voice/'))).toEqual([]);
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
