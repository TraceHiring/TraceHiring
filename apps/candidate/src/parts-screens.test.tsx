// @vitest-environment happy-dom
// A failed load of code never takes a running test away, and what a test needs is on the device before Start: the whole app with
// its real screens over a small edge. A load fails here as it does in a browser, by a rejected import.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { linkHashOf, type Boot } from './boot';
import type { BufferStatus, Recover } from './buffer/types';
import { deviceCheckCopy } from './device-check/copy';
import {
  buttonByText,
  click,
  deferred,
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
} from './dom.test-helpers';
import {
  ackFields,
  BUFFER_KEY,
  json,
  LINK_TOKEN,
  LOBBY_TOKEN,
  lobbyContext,
  MCQ_ITEM,
  mcqItemV2,
  NO_FLAGS,
  NOTICE,
  RECEIPT,
  SESSION_ID,
  SESSION_TOKEN,
  STREAM_ID,
  STREAM_ID_2,
  viewAt,
  viewV3At,
  voiceItem,
  voiceSection,
  WRITTEN_ITEM,
} from './fixtures.test-helpers';
import { helpCopy } from './help/copy';
import { commonCopy } from './i18n/common';
import type { Language } from './i18n/define';
import { lobbyCopy } from './lobby/copy';
import { practiceCopy } from './practice/copy';
import { dropConsent, isProof, type ConsentProof } from './media/consent';
import { openMicrophone } from './media/permissions';
import { createParts, type PartName, type Parts } from './parts';
import { scheduleCopy } from './schedule/copy';
import { driveResolve, scheduled } from './schedule/fixtures.test-helpers';
import type { SessionDeps } from './session-deps';
import { fakeDeps, fakeDevice, fakeRecover, type FakeDevice } from './session-fakes.test-helpers';
import { loadSession, lostOf, saveSession } from './session-store';
import { statusCopy } from './status/copy';
import { testCopy } from './test/copy';
import type { TestProps } from './test/Test';
import { voiceCopy } from './voice/copy';
import { fakeMicrophone, type FakeMicrophone } from './voice/fake-recorder.test-helpers';
import { fakeTakes } from './voice/fake-voice.test-helpers';

const ORIGIN = 'https://edge.example.test';
const common = (key: keyof typeof commonCopy) => commonCopy[key].en;
const RETRY = common('common.retry');
const START = 'POST /v1/session/start';

/** The code that comes on its own, under this test's hand. */
const REAL = createParts();
const code = () => {
  /** What was asked for, in order. */
  const asked: PartName[] = [];
  const missing = new Set<PartName>();
  /** In place of the real screen. */
  const instead: Partial<Record<PartName, () => null>> = {};
  /** A load of this part waits for it. */
  const gates: Partial<Record<PartName, Promise<unknown>>> = {};
  const names = Object.keys(REAL) as PartName[];
  const loaders = Object.fromEntries(
    names.map((name) => [
      name,
      async () => {
        asked.push(name);
        await gates[name];
        if (missing.has(name)) throw new TypeError('Failed to fetch dynamically imported module');
        const screen = instead[name];
        return screen === undefined ? REAL[name].load() : { default: screen };
      },
    ]),
  );
  return {
    asked,
    missing,
    instead,
    parts: createParts(loaders as never) as Parts,
    gates,
  };
};

let app: Mounted | undefined;
let net: ReturnType<typeof mockFetch>;
let device: FakeDevice;
let load: ReturnType<typeof code>;

const routes = (over: Record<string, Route>, next: string, lobby = lobbyContext()) => {
  const now = Date.now();
  const until = (ms: number) => new Date(now + ms).toISOString();
  net = mockFetch({
    'POST /v1/invite/resolve': () => json(200, { state: 'sent', title: 'Synthetic test' }),
    'POST /v1/otp/request': () =>
      json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
    'POST /v1/otp/verify': () =>
      json(200, { lobbyToken: LOBBY_TOKEN, expiresAt: until(1_800_000), next, lobby }),
    'POST /v1/lobby/age': () => json(200, { ok: true }),
    'GET /v1/lobby/notice': () => json(200, NOTICE),
    'POST /v1/lobby/consent': () => json(200, { ok: true }),
    'POST /v1/lobby/accommodations': () => json(200, { extraTime: null, flags: NO_FLAGS }),
    [START]: () =>
      json(200, { sessionToken: SESSION_TOKEN, expiresAt: until(5_400_000), view: viewAt(now) }),
    'POST /v1/session/attach': () => json(200, { view: viewAt(now) }),
    'GET /v1/session/items/:pos': (req) =>
      json(200, req.path.endsWith('/1') ? MCQ_ITEM : WRITTEN_ITEM),
    'POST /v1/session/events': (req) => {
      const { events } = req.body as { events: { seq: number }[] };
      return json(200, {
        ...{ ackSeq: events.at(-1)?.seq ?? 0, ...ackFields(), state: 'in_progress' },
        ...{ serverNow: new Date().toISOString(), deadlineAt: until(1_800_000) },
      });
    },
    ...over,
  });
};
interface Opened {
  link?: boolean;
  next?: string;
  lobby?: ReturnType<typeof lobbyContext>;
  over?: Record<string, Route>;
  deps?: Partial<SessionDeps>;
}
const open = async ({ link = true, next = 'start', lobby, over = {}, deps }: Opened = {}) => {
  routes(over, next, lobby);
  const boot: Boot = {
    ...{ linkToken: link ? LINK_TOKEN : null, badLink: false, stored: null, origin: ORIGIN },
  };
  app = await mount(<App boot={boot} deps={{ ...fakeDeps(device), parts: load.parts, ...deps }} />);
  return app.container;
};
/** Logged in at the step that the server names. */
const login = async (opened: Opened = {}) => {
  const c = await open(opened);
  await enterCode(c);
  return c;
};
const enterCode = async (c: HTMLElement) => {
  await click(await waitForButton(c, lobbyCopy['otp.send'].en));
  const field = await waitFor(
    () => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
    'the code',
  );
  await typeInto(field, '123456');
  await click(await waitForButton(c, common('common.continue')));
};
/** A page that is loaded again while its test runs. */
const reload = async (opened: Opened = {}) => {
  saveSession({ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewAt(Date.now()) });
  return open({ link: false, ...opened });
};
/** Whether the browser would ask before the page goes. */
const asksToStay = () => {
  const event = new Event('beforeunload', { cancelable: true });
  globalThis.dispatchEvent(event);
  return event.defaultPrevented;
};
const says = (c: HTMLElement, key: keyof typeof commonCopy, language: Language = 'en') =>
  waitFor(() => c.textContent?.includes(commonCopy[key][language]), key);
const tick = (c: HTMLElement) => click(c.querySelector('input[type="checkbox"]') as HTMLElement);
const starts = () => net.paths().filter((path) => path === START);
/** What React says of an error that a boundary caught. */
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);

beforeEach(() => {
  device = fakeDevice();
  load = code();
  sessionStorage.clear();
  history.replaceState(null, '', '/i'); // the bare page: any other address is a damaged link, also for a late event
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

describe('a step whose code does not arrive says so, and its button loads it again', () => {
  const DEVICE = deviceCheckCopy['device.title'].en;
  const cases: [PartName, Opened, string, ((c: HTMLElement) => Promise<void>)?][] = [
    ['DeviceCheck', { next: 'deviceCheck' }, DEVICE],
    ['PhotoStep', { next: 'photo' }, lobbyCopy['photo.title'].en],
  ];
  it.each(cases)('%s', async (name, opened, title) => {
    load.missing.add(name);
    const c = await login(opened);
    await says(c, 'common.part.closed');
    expect(h1Text(c)).toBe(common('common.error.title'));
    expect(document.activeElement).toBe(c.querySelector('h1'));
    // Once more without a line: the button comes back, and nothing else changes.
    await click(await waitForButton(c, RETRY));
    const again = await waitForButton(c, RETRY);
    expect(h1Text(c)).toBe(common('common.error.title'));
    load.missing.clear();
    await click(again);
    await waitFor(() => h1Text(c) === title, title);
  });

  it('StatusPage, from a link that is over', async () => {
    load.missing.add('StatusPage');
    const c = await open({
      over: { 'POST /v1/invite/resolve': () => json(200, { state: 'expired' }) },
    });
    await click(await waitForButton(c, statusCopy['status.entry'].en));
    await says(c, 'common.part.closed');
    load.missing.clear();
    await click(await waitForButton(c, RETRY));
    await waitFor(() => h1Text(c) === statusCopy['status.title'].en, 'the status page');
  });

  it('Practice, before the login', async () => {
    load.missing.add('Practice');
    const c = await open();
    await click(await waitForButton(c, lobbyCopy['practice.entry'].en));
    await says(c, 'common.part.closed');
    load.missing.clear();
    await click(await waitForButton(c, RETRY));
    await waitFor(() => h1Text(c) === practiceCopy['practice.title'].en, 'the practice test');
  });

  it('in Hindi too', async () => {
    load.missing.add('DeviceCheck');
    const c = await login({ next: 'deviceCheck' });
    await says(c, 'common.part.closed');
    await click(await waitForButton(c, common('common.language.hi')));
    await says(c, 'common.part.closed', 'hi');
    expect(buttonByText(c, commonCopy['common.retry'].hi)).toBeDefined();
  });

  it('beside a step that broke, help and the withdrawal still open', async () => {
    quiet();
    load.instead.DeviceCheck = () => {
      throw new Error('broken');
    };
    const c = await login({ next: 'deviceCheck' });
    await says(c, 'common.part.closed');
    await toDialog(c);
    await waitFor(() => c.querySelector('dialog'), 'the dialog');
  });
});

/** A running test with text in the written question. */
const typing = async (over: Record<string, Route> = {}, deps: Partial<SessionDeps> = {}) =>
  written(await reload({ over, deps }));
/** The same from a page that shows its first question. */
const written = async (c: HTMLElement) => {
  await click(await waitForButton(c, testCopy['test.next'].en));
  const field = await waitFor(() => c.querySelector('textarea'), 'the written question');
  await typeInto(field, 'what I wrote');
  /** The same field, not a new one with the same text: the test was never mounted anew. */
  const goesOn = async () => {
    expect(c.querySelector('textarea')).toBe(field);
    expect(field.isConnected && !field.disabled).toBe(true);
    const text = `${field.value} and more`;
    await typeInto(field, text);
    expect(field.value).toBe(text);
    const shown = c.querySelector('[data-testid="timer"]')?.textContent;
    expect(shown).toBeTruthy();
    await waitFor(
      () => c.querySelector('[data-testid="timer"]')?.textContent !== shown,
      'the timer to go on',
    );
    const sent = () => JSON.stringify(net.calls.filter((k) => k.path.endsWith('/events')));
    await waitFor(() => sent().includes('and more'), 'the edit at the edge', 15_000);
    expect(net.calls.filter((k) => k.path.endsWith('/attach'))).toHaveLength(1);
  };
  return { c, field, goesOn };
};
/** Opens the dialog of the withdrawal by the help panel. */
const toDialog = async (c: HTMLElement) => {
  await click(await waitForButton(c, common('common.help')));
  await click(await waitForButton(c, helpCopy['withdraw.open'].en));
};

/** A test that breaks with words that the edge does not have. */
const breaks = async (
  status: BufferStatus,
  over: Record<string, Route> = {},
  begin: (over: Record<string, Route>) => ReturnType<typeof typing> = typing,
) => {
  quiet();
  device.setStatus(status);
  let broken = false;
  const Real = (await REAL.Test.load()).default as unknown as (props: object) => null;
  load.instead.Test = ((props: object) => {
    if (broken) throw new Error('broken');
    return <Real {...props} />;
  }) as unknown as () => null;
  const { c, field } = await begin(over);
  await typeInto(field, 'the last words');
  broken = true;
  await click(await waitForButton(c, common('common.help')));
  await says(c, 'common.part.testBroke');
  return { c, mend: () => void (broken = false) };
};
const words = () => JSON.stringify(net.calls.filter((k) => k.path.endsWith('/events')));

describe('help and the withdrawal during a running test', { timeout: 30_000 }, () => {
  it('help whose code is missing says so beside the test; the test goes on, and the button brings the help', async () => {
    load.missing.add('HelpPanel');
    const { c, goesOn } = await typing();
    await click(await waitForButton(c, common('common.help')));
    await says(c, 'common.part.inTest');
    expect(c.textContent).not.toContain(common('common.part.closed')); // no word of a reload or the link
    expect(document.activeElement?.textContent).toBe(RETRY);
    await goesOn();
    load.missing.clear();
    await click(await waitForButton(c, RETRY));
    await waitFor(() => c.querySelector('#help h2'), 'the help');
    expect(document.activeElement).toBe(c.querySelector('#help h2'));
    await goesOn();
  });

  it('it can be closed without its code, and the focus goes back to its button', async () => {
    load.missing.add('HelpPanel');
    const { c, goesOn } = await typing();
    await click(await waitForButton(c, common('common.help')));
    await says(c, 'common.part.inTest');
    await click(await waitForButton(c, common('common.close')));
    expect(c.querySelector('#help')).toBeNull();
    expect(document.activeElement?.textContent).toBe(common('common.help'));
    await goesOn();
  });

  it('whoever types when the failure comes keeps the focus', async () => {
    const line = deferred<undefined>();
    load.gates.HelpPanel = line.promise;
    load.missing.add('HelpPanel');
    const { c, field } = await typing();
    await click(await waitForButton(c, common('common.help')));
    await says(c, 'common.loading');
    field.focus();
    line.resolve(undefined);
    await says(c, 'common.part.inTest');
    expect(document.activeElement).toBe(field);
  });

  it('the dialog of the withdrawal likewise; nothing is sent by it', async () => {
    load.missing.add('WithdrawDialog');
    const { c, goesOn } = await typing();
    await toDialog(c);
    await says(c, 'common.part.inTest');
    await goesOn();
    load.missing.clear();
    await click(await waitForButton(c, RETRY));
    await waitFor(() => c.querySelector('dialog'), 'the dialog');
    expect(net.paths().filter((p) => p.includes('withdraw'))).toEqual([]);
  });

  it.each([
    ['HelpPanel', async (c: HTMLElement) => click(await waitForButton(c, common('common.help')))],
    ['WithdrawDialog', toDialog],
  ] as const)('an error inside %s takes only that part away', async (name, show) => {
    const errors = quiet();
    let broken = true;
    const Real = (await REAL[name].load()).default as unknown as (props: object) => null;
    load.instead[name] = ((props: object) => {
      if (broken) throw new Error('broken');
      return <Real {...props} />;
    }) as unknown as () => null;
    const { c, goesOn } = await typing();
    await show(c);
    await says(c, 'common.part.inTest');
    await goesOn();
    broken = false;
    await click(await waitForButton(c, RETRY));
    await waitFor(() => c.querySelector('#help h2, dialog'), 'the part');
    await goesOn();
    expect(errors).toHaveBeenCalled();
  });

  it('offline with everything loaded: the dialog is there and says that nothing is confirmed', async () => {
    let cut = false;
    const { c, goesOn } = await typing({
      'POST /v1/session/withdraw': () => {
        if (cut) throw new TypeError('offline');
        return json(200, { state: 'withdrawn', pending: false });
      },
    });
    await waitFor(() => load.parts.WithdrawDialog.code(), 'the dialog on the device');
    cut = true;
    await toDialog(c);
    await click(await waitFor(() => c.querySelector<HTMLElement>('dialog input'), 'the box'));
    await click(await waitForButton(c, helpCopy['withdraw.confirm'].en));
    await waitFor(() => net.paths().includes('POST /v1/session/withdraw'), 'the request');
    expect(c.querySelector('dialog')).not.toBeNull();
    await waitFor(() => c.textContent?.includes(helpCopy['withdraw.unconfirmed'].en), 'the words');
    await click(await waitForButton(c, common('common.close')));
    await goesOn();
  });

  // SEC-A-1: what is typed is on the device or, where the browser refuses storage, in the memory of the page only.
  it('an error in the test loses no word that was only in memory: "Try again" brings it to the edge', async () => {
    quiet();
    device.setStatus('off');
    let broken = false;
    const Real = (await REAL.Test.load()).default as unknown as (props: object) => null;
    load.instead.Test = ((props: object) => {
      if (broken) throw new Error('broken');
      return <Real {...props} />;
    }) as unknown as () => null;
    let attached = 0;
    const { c, field } = await typing({
      // Every attach opens a stream of its own, as at the edge.
      'POST /v1/session/attach': () => {
        attached += 1;
        const streamId = attached === 1 ? STREAM_ID : STREAM_ID_2;
        return json(200, { view: { ...viewAt(Date.now()), streamId } });
      },
    });
    await typeInto(field, 'only in memory');
    const sent = () =>
      net.calls
        .filter((k) => k.path.endsWith('/events'))
        .flatMap((k) => (k.body as { events: { kind: string; i?: string }[] }).events);
    expect(JSON.stringify(sent())).not.toContain('only in memory');
    broken = true;
    await click(await waitForButton(c, common('common.help')));
    await says(c, 'common.part.testBroke');
    expect(device.events(SESSION_ID)).toEqual([]);
    broken = false;
    await click(await waitForButton(c, RETRY));
    await waitFor(() => c.querySelector('#question'), 'the test');
    const carried = net.calls.filter(
      (k) => (k.body as { origin?: { streamId: string } } | undefined)?.origin !== undefined,
    );
    expect(carried.map((k) => (k.body as { origin: object }).origin)).toEqual([
      { streamId: STREAM_ID },
    ]);
    expect(JSON.stringify(carried.map((k) => k.body))).toContain('only in memory');
  });

  describe('while an answer is recorded', () => {
    let mic: FakeMicrophone;
    /** A running test whose first question is a spoken one. */
    const spoken = (): Opened => {
      const view = () => viewV3At(Date.now(), { sections: [voiceSection({ position: 1 })] });
      const open = fakeDeps(device).openVoice;
      const { takes } = fakeTakes();
      return {
        over: {
          'POST /v1/session/attach': () => json(200, { view: view() }),
          'GET /v1/session/items/:pos': () =>
            json(200, voiceItem(1, { servedAt: new Date().toISOString() })),
        },
        deps: { openVoice: async (session) => ({ ...(await open(session)), takes }) },
      };
    };
    it.each(['missing', 'broken'] as const)('help is %s: the recording goes on', async (how) => {
      quiet();
      mic = fakeMicrophone();
      if (how === 'missing') load.missing.add('HelpPanel');
      else
        load.instead.HelpPanel = () => {
          throw new Error('broken');
        };
      const c = await reload(spoken());
      await click(await waitForButton(c, voiceCopy['voice.prep.ready'].en));
      await waitFor(() => mic.recorders.length === 1, 'the recorder');
      await waitForButton(c, voiceCopy['voice.stop'].en);
      const clock = () => c.querySelector('[data-testid="voice-clock"]')?.textContent;
      await click(await waitForButton(c, common('common.help')));
      await says(c, 'common.part.inTest');
      const shown = clock();
      await waitFor(() => clock() !== shown, 'the clock of the recording');
      expect(mic.recorder().state).toBe('recording');
      expect(mic.recorders).toHaveLength(1);
      expect(mic.tracks.map((t) => t.readyState)).toEqual(['live']);
      await click(await waitForButton(c, voiceCopy['voice.stop'].en));
      expect(mic.tracks.map((t) => t.readyState)).toEqual(['ended']);
    });

    // SEC-A-3: not only the recorder's own cleanup ends it, which goes with the screen.
    it('an error in the test ends what the app’s proof has opened, whoever holds it, and the proof is worthless', async () => {
      quiet();
      mic = fakeMicrophone();
      let broken = false;
      let proof: ConsentProof | null = null;
      load.instead.Test = ((props: TestProps) => {
        proof = props.consent;
        if (broken) throw new Error('broken');
        return <h1>the test</h1>;
      }) as unknown as () => null;
      const c = await reload();
      await waitFor(() => h1Text(c) === 'the test', 'the test');
      const opened = await openMicrophone(proof as unknown as ConsentProof);
      expect(opened.ok).toBe(true);
      expect(mic.tracks.map((t) => t.readyState)).toEqual(['live']);
      broken = true;
      await click(await waitForButton(c, common('common.help')));
      await says(c, 'common.part.testBroke');
      expect(mic.tracks.map((t) => t.readyState)).toEqual(['ended']);
      expect(isProof(proof as unknown as ConsentProof)).toBe(false);
    });

    it('an error in the test itself ends the microphone, and "Try again" opens the session anew', async () => {
      quiet();
      mic = fakeMicrophone();
      let broken = false;
      const Real = (await REAL.Test.load()).default as unknown as (props: object) => null;
      load.instead.Test = ((props: object) => {
        if (broken) throw new Error('broken');
        return <Real {...props} />;
      }) as unknown as () => null;
      const c = await reload(spoken());
      await click(await waitForButton(c, voiceCopy['voice.prep.ready'].en));
      await waitForButton(c, voiceCopy['voice.stop'].en);
      broken = true;
      await click(await waitForButton(c, common('common.help'))); // the test is drawn again
      await says(c, 'common.part.testBroke');
      await waitFor(() => mic.tracks.every((t) => t.readyState === 'ended'), 'the microphone');
      expect(device.log).toContain('close');
      expect(device.log).toContain('voice:close');
      expect(device.log.filter((l) => /wipe|delete/.test(l))).toEqual([]);
      broken = false;
      const attaches = () => net.paths().filter((p) => p.endsWith('/attach')).length;
      const before = attaches();
      await click(await waitForButton(c, RETRY));
      await waitFor(() => c.querySelector('#question'), 'the test');
      expect(attaches()).toBe(before + 1);
    });
  });
});

describe('Start', () => {
  const NO_VOICE = { voice: false, microphone: false };
  const START_TEST = lobbyCopy['start.button'].en;
  /** At the last button of the lobby, from the rules or after the photo step. */
  const toStart = async (next: 'start' | 'photo', opened: Opened = {}) => {
    const c = await login({ next, ...opened });
    if (next === 'start') {
      await waitFor(() => h1Text(c) === lobbyCopy['rules.title'].en, 'the rules');
      await tick(c);
    } else await click(await waitForButton(c, lobbyCopy['photo.skip'].en));
    return c;
  };

  it.each(['start', 'photo'] as const)(
    'waits until everything a test needs is there, and then asks the edge (%s)',
    async (next) => {
      const line = deferred<undefined>();
      load.gates.WithdrawDialog = line.promise;
      const c = await toStart(next);
      await click(await waitForButton(c, START_TEST));
      await settle(50);
      expect(starts()).toEqual([]);
      expect(buttonByText(c, START_TEST)?.disabled).toBe(true);
      // SPEC-A-4 b: said beside the button, politely, while it lasts.
      const waits = [...c.querySelectorAll('[role="status"]')].map((el) => el.textContent);
      expect(waits).toContain(common('common.startWaits'));
      line.resolve(undefined);
      await waitFor(() => c.querySelector('#question'), 'the test');
      expect(starts()).toHaveLength(1);
    },
  );

  it.each<[PartName, 'start' | 'photo']>([
    ['Test', 'start'],
    ['HelpPanel', 'start'],
    ['WithdrawDialog', 'photo'],
    ['StatusPage', 'start'],
    ['session-voice', 'photo'],
    ['purge', 'start'],
  ])('without %s no session starts (%s): words, and the button tries again', async (name, next) => {
    load.missing.add(name);
    const c = await toStart(next);
    await click(await waitForButton(c, START_TEST));
    await says(c, 'common.problem.parts');
    await waitForButton(c, START_TEST);
    expect(starts()).toEqual([]);
    expect(c.textContent).not.toContain(common('common.startWaits'));
    load.missing.clear();
    await click(await waitForButton(c, START_TEST));
    await waitFor(() => c.querySelector('#question'), 'the test');
    expect(starts()).toHaveLength(1);
  });

  // SPEC-A-4 d: without a photo step the declaration itself starts the test.
  it('without the camera: the declaration is taken, but no session starts without the code; then the button starts it', async () => {
    const exit = vi.fn(async () => undefined);
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: document.body,
    });
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
    load.missing.add('Test');
    const c = await login({
      next: 'deviceCheck', // the rules with the declaration come after it
      over: {
        'POST /v1/lobby/accommodations': () =>
          json(200, { extraTime: null, flags: { ...NO_FLAGS, applied: true, cameraOff: true } }),
      },
    });
    await waitFor(() => h1Text(c) === deviceCheckCopy['device.title'].en, 'the device check');
    await click(await waitForButton(c, common('common.continue')));
    await waitFor(() => h1Text(c) === lobbyCopy['rules.title'].en, 'the rules');
    await tick(c);
    const label = [...c.querySelectorAll('label')].find(
      (l) => l.textContent === lobbyCopy['need.no_camera'].en,
    );
    await click(document.getElementById(label?.htmlFor ?? '') as HTMLElement);
    await click(await waitForButton(c, START_TEST));
    await says(c, 'common.problem.parts');
    expect(net.paths().filter((p) => p.endsWith('/accommodations'))).toHaveLength(1);
    expect(starts()).toEqual([]);
    expect(exit).toHaveBeenCalled(); // nothing has started: no full screen
    load.missing.clear();
    await click(await waitForButton(c, START_TEST));
    await waitFor(() => c.querySelector('#question'), 'the test');
    expect(starts()).toHaveLength(1);
    expect(net.paths().filter((p) => p.endsWith('/accommodations'))).toHaveLength(1);
    Reflect.deleteProperty(document, 'fullscreenElement');
    Reflect.deleteProperty(document, 'exitFullscreen');
  });

  it('a test without spoken answers does not wait for the code of the recordings, nor load it', async () => {
    load.missing.add('session-voice').add('purge');
    const c = await toStart('start', { lobby: lobbyContext({ uses: NO_VOICE }) });
    await click(await waitForButton(c, START_TEST));
    await waitFor(() => c.querySelector('#question'), 'the test');
    expect(load.asked).not.toContain('session-voice');
  });

  it('a candidate who withdraws while it waits has not started', async () => {
    const line = deferred<undefined>();
    load.gates.StatusPage = line.promise;
    const c = await toStart('start', {
      over: { 'POST /v1/lobby/withdraw': () => json(200, { state: 'withdrawn', pending: false }) },
    });
    await click(await waitForButton(c, START_TEST));
    await toDialog(c);
    await click(c.querySelector('dialog input') as HTMLElement);
    await click(await waitForButton(c, helpCopy['withdraw.confirm'].en));
    await waitFor(() => h1Text(c) === statusCopy['status.withdrawn.title'].en, 'withdrawn');
    line.resolve(undefined);
    await settle(50);
    expect(starts()).toEqual([]);
    expect(h1Text(c)).toBe(statusCopy['status.withdrawn.title'].en);
  });
});

// The words of a failed part send the candidate to the link. A browser that keeps a failed import only loads it again in a new
// page, and a link opened in the same tab changes no more than the fragment (SPEC-A-2).
describe('a link that arrives after a part has failed', () => {
  const NEW_LINK = 'C'.repeat(43);
  /** What the page did: the address it was loaded with again, or null. */
  const arrive = async (fragment: string) => {
    let loaded: string | null = null;
    vi.spyOn(location, 'reload').mockImplementation(() => {
      loaded = `${location.pathname}${location.hash}`;
    });
    history.replaceState(null, '', `/i#${fragment}`);
    await act(async () => void window.dispatchEvent(new Event('hashchange')));
    await settle(20);
    expect(location.href).toBe(`${location.origin}/i`); // the page is still here, as after "stay" (SEC-N-1)
    return loaded as string | null;
  };

  it.each([
    ['the same link', LINK_TOKEN],
    ['another link', NEW_LINK],
  ])('loads the page anew with %s', async (_name, link) => {
    load.missing.add('DeviceCheck');
    const c = await login({ next: 'deviceCheck' });
    await says(c, 'common.part.closed');
    expect(await arrive(link)).toBe(`/i#${link}`);
  });

  const brokenHelp = () => {
    quiet();
    load.instead.HelpPanel = () => {
      throw new Error('broken');
    };
  };
  it('also when the part stopped with an error', async () => {
    brokenHelp();
    const c = await login({ next: 'deviceCheck' });
    await click(await waitForButton(c, common('common.help')));
    await says(c, 'common.part.closed');
    expect(await arrive(LINK_TOKEN)).toBe(`/i#${LINK_TOKEN}`);
  });

  // SPEC-N-3
  it('not in a running test whose help is missing or broken: the test goes on', async () => {
    brokenHelp();
    load.missing.add('StatusPage');
    const { c, goesOn } = await typing();
    await click(await waitForButton(c, common('common.help')));
    await says(c, 'common.part.inTest');
    saveSession({
      ...{ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewAt(Date.now()) },
      linkHash: await linkHashOf(LINK_TOKEN),
    });
    expect(await arrive(LINK_TOKEN)).toBeNull();
    await goesOn();
  }, 30_000);

  it('in a running test whose own code is missing', async () => {
    load.missing.add('Test');
    const c = await reload();
    await says(c, 'common.part.test');
    expect(await arrive(LINK_TOKEN)).toBe(`/i#${LINK_TOKEN}`);
  });

  // SEC-N-2: the new page has another memory.
  it('in a test that broke: words that are only in memory go to the edge first', async () => {
    await breaks('off');
    expect(words()).not.toContain('the last words');
    let before = '';
    // happy-dom also tells of a fragment that a script has put there, which no browser does: the load may be asked for twice.
    const reloaded = vi.fn(() => void (before ||= words()));
    vi.spyOn(location, 'reload').mockImplementation(reloaded);
    history.replaceState(null, '', `/i#${LINK_TOKEN}`);
    await act(async () => void window.dispatchEvent(new Event('hashchange')));
    await waitFor(() => reloaded.mock.calls.length > 0, 'the load');
    expect(before).toContain('the last words');
    expect(lostOf(SESSION_TOKEN)).toBe(0);
  });

  it.each([
    ['off', 'are counted, for the next page to tell', true],
    ['saving', 'wait on the device, and nobody is told of a loss', false],
  ] as const)('without a line, the device %s: the words %s', async (status, _what, counted) => {
    let up = true;
    await breaks(status, {
      'POST /v1/session/events': (req) => {
        const { events } = req.body as { events: { seq: number; kind: string }[] };
        if (!up || events.some((e) => e.kind === 'answer.text')) throw new TypeError('offline');
        return json(200, {
          ...{ ackSeq: events.at(-1)?.seq ?? 0, ...ackFields(), state: 'in_progress' },
          ...{ serverNow: new Date().toISOString(), deadlineAt: viewAt(Date.now()).deadlineAt },
        });
      },
    });
    up = false;
    expect(await arrive(LINK_TOKEN)).toBe(`/i#${LINK_TOKEN}`);
    expect(lostOf(SESSION_TOKEN) > 0).toBe(counted);
    expect(device.events(SESSION_ID).some((e) => e.kind === 'answer.text')).toBe(!counted);
  });

  it('not once the broken test is back', async () => {
    const { c, mend } = await breaks('saving');
    mend();
    await click(await waitForButton(c, RETRY));
    await waitFor(() => c.querySelector('#question'), 'the test');
    saveSession({
      ...{ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewAt(Date.now()) },
      linkHash: await linkHashOf(LINK_TOKEN),
    });
    expect(await arrive(LINK_TOKEN)).toBeNull();
  });

  // LAST-2
  it('not when the broken test came back while its words were on their way', async () => {
    const answered = deferred<undefined>();
    let holds = false;
    let attaches = 0;
    const { c, mend } = await breaks('off', {
      'POST /v1/session/attach': () => {
        attaches += 1;
        const streamId = attaches === 1 ? STREAM_ID : STREAM_ID_2;
        return json(200, { view: { ...viewAt(Date.now()), streamId } });
      },
      'POST /v1/session/events': async (req) => {
        const { events, origin } = req.body as { events: { seq: number }[]; origin?: object };
        if (holds && origin === undefined) await answered.promise; // what the link sends, not what recovery carries
        return json(200, {
          ...{ ackSeq: events.at(-1)?.seq ?? 0, ...ackFields(), state: 'in_progress' },
          ...{ serverNow: new Date().toISOString(), deadlineAt: viewAt(Date.now()).deadlineAt },
        });
      },
    });
    holds = true;
    saveSession({
      ...{ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewAt(Date.now()) },
      linkHash: await linkHashOf(LINK_TOKEN),
    });
    const reload_ = vi.spyOn(location, 'reload').mockImplementation(() => undefined);
    history.replaceState(null, '', `/i#${LINK_TOKEN}`);
    await act(async () => void window.dispatchEvent(new Event('hashchange')));
    await settle(20);
    mend();
    await click(await waitForButton(c, RETRY));
    await waitFor(() => c.querySelector('#question'), 'the test');
    await act(async () => answered.resolve(undefined));
    await settle(50);
    expect(asksToStay()).toBe(false); // recovery has them at the edge
    expect(reload_).not.toHaveBeenCalled();
    expect(c.querySelector('#question')).not.toBeNull();
    // "Try again" had them too: whichever way was first, they are at the edge, and nobody is told of a loss.
    const carried = net.calls.filter((k) => (k.body as { origin?: object } | undefined)?.origin);
    expect(JSON.stringify(carried.map((k) => k.body))).toContain('the last words');
    expect(lostOf(SESSION_TOKEN)).toBe(0);
  });

  // SR-L-1: the page stays, and they are still only here.
  it('and while the test is still on its way back, the browser asks again before the page goes', async () => {
    const answered = deferred<Response>();
    const again = deferred<undefined>();
    let holds = false;
    let attaches = 0;
    const { c, mend } = await breaks('off', {
      'POST /v1/session/attach': () => {
        attaches += 1;
        const next = () => json(200, { view: { ...viewAt(Date.now()), streamId: STREAM_ID_2 } });
        return attaches === 1 ? json(200, { view: viewAt(Date.now()) }) : again.promise.then(next);
      },
      'POST /v1/session/events': (req) => {
        const { events } = req.body as { events: { seq: number }[] };
        if (holds) return answered.promise;
        return json(200, {
          ...{ ackSeq: events.at(-1)?.seq ?? 0, ...ackFields(), state: 'in_progress' },
          ...{ serverNow: new Date().toISOString(), deadlineAt: viewAt(Date.now()).deadlineAt },
        });
      },
    });
    holds = true;
    saveSession({
      ...{ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewAt(Date.now()) },
      linkHash: await linkHashOf(LINK_TOKEN),
    });
    vi.spyOn(location, 'reload').mockImplementation(() => undefined);
    history.replaceState(null, '', `/i#${LINK_TOKEN}`);
    await act(async () => void window.dispatchEvent(new Event('hashchange')));
    await settle(20);
    mend();
    await click(await waitForButton(c, RETRY));
    await waitFor(() => attaches === 2, 'the second attach');
    await act(async () => answered.resolve(json(503, { error: 'unavailable' })));
    await waitFor(() => asksToStay(), 'the warning');
    holds = false;
    await act(async () => again.resolve(undefined));
    await waitFor(() => c.querySelector('#question'), 'the test');
    await waitFor(() => !asksToStay(), 'nothing to lose any more');
  });

  it('not while "Try again" opens the test anew, whatever else is broken', async () => {
    const again = deferred<Response>();
    let attaches = 0;
    const { c, mend } = await breaks('saving', {
      'POST /v1/session/attach': () => {
        attaches += 1;
        return attaches === 1 ? json(200, { view: viewAt(Date.now()) }) : again.promise;
      },
    });
    load.parts.StatusPage.broke();
    mend();
    saveSession({
      ...{ sessionToken: SESSION_TOKEN, streamId: 'x', view: viewAt(Date.now()) },
      linkHash: await linkHashOf(LINK_TOKEN),
    });
    await click(await waitForButton(c, RETRY));
    await waitFor(() => attaches === 2, 'the second attach');
    expect(await arrive(LINK_TOKEN)).toBeNull();
    await act(async () => again.resolve(json(200, { view: viewAt(Date.now()) })));
    await waitFor(() => c.querySelector('#question'), 'the test');
  });

  it('not when every part is there, also after a failure that is over, and not by a damaged link', async () => {
    load.missing.add('DeviceCheck');
    const c = await login({ next: 'deviceCheck' });
    await says(c, 'common.part.closed');
    expect(await arrive('damaged')).toBeNull();
    load.missing.clear();
    await app?.unmount(); // or it takes the links of the tests after this one
    const next = await login({ next: 'deviceCheck' });
    await waitFor(() => h1Text(next) === deviceCheckCopy['device.title'].en, 'the device check');
    expect(await arrive(LINK_TOKEN)).toBeNull();
  });
});

// SEC-N-4: the words that the app keeps of a broken test are of one candidate and one session.
describe('the kept words of a test that broke', () => {
  /** What every recovery was given of the page's memory. */
  const listening = () => {
    const memories: unknown[] = [];
    const recover: Recover = (deps) => {
      memories.push(deps.memory);
      return fakeRecover(deps);
    };
    return { memories, recover };
  };

  it('are gone with a withdrawal, also when "Try again" was pressed before its answer came', async () => {
    const withdrawn = deferred<Response>();
    const attached = deferred<Response>();
    let attaches = 0;
    const { memories, recover } = listening();
    const { c } = await breaks(
      'off',
      {
        'POST /v1/session/withdraw': () => withdrawn.promise,
        'POST /v1/session/attach': () => {
          attaches += 1;
          return attaches === 1 ? json(200, { view: viewAt(Date.now()) }) : attached.promise;
        },
      },
      (over) => typing(over, { recover }),
    );
    await click(await waitForButton(c, helpCopy['withdraw.open'].en));
    await click(await waitFor(() => c.querySelector<HTMLElement>('dialog input'), 'the box'));
    await click(await waitForButton(c, helpCopy['withdraw.confirm'].en));
    await click(await waitForButton(c, common('common.close')));
    await click(await waitForButton(c, RETRY));
    await waitFor(() => attaches === 2, 'the second attach');
    await act(async () => withdrawn.resolve(json(200, { state: 'withdrawn', pending: false })));
    await waitFor(() => h1Text(c) === statusCopy['status.withdrawn.title'].en, 'withdrawn');
    await act(async () =>
      attached.resolve(json(200, { view: { ...viewAt(Date.now()), streamId: STREAM_ID_2 } })),
    );
    await settle(50);
    expect(memories.slice(1).flat()).toEqual([]);
    expect(h1Text(c)).toBe(statusCopy['status.withdrawn.title'].en);
    expect(words()).not.toContain('the last words');
  });

  // M3B-REV-22: a reload by hand would drop them without a word.
  it('the browser asks before the page goes while they are only in its memory, and no longer', async () => {
    const { c, mend } = await breaks('off');
    expect(asksToStay()).toBe(true);
    mend();
    await click(await waitForButton(c, RETRY));
    await waitFor(() => c.querySelector('#question'), 'the test');
    await waitFor(() => !asksToStay(), 'nothing to lose any more');
  });

  it('nobody is asked when they are on the device', async () => {
    await breaks('saving');
    expect(asksToStay()).toBe(false);
  });

  it('nor when a link has taken them to the edge and loads the page anew', async () => {
    await breaks('off');
    let asked: boolean | null = null;
    vi.spyOn(location, 'reload').mockImplementation(() => void (asked ??= asksToStay()));
    history.replaceState(null, '', `/i#${LINK_TOKEN}`);
    await act(async () => void window.dispatchEvent(new Event('hashchange')));
    await waitFor(() => asked !== null, 'the load');
    expect(asked).toBe(false);
  });

  it('nor when the session is over for this page: staying would save nothing', async () => {
    let over = false;
    const { c } = await breaks('off', {
      'POST /v1/session/attach': () =>
        over ? json(401, { error: 'superseded' }) : json(200, { view: viewAt(Date.now()) }),
    });
    over = true;
    expect(asksToStay()).toBe(true);
    await click(await waitForButton(c, RETRY));
    await waitFor(() => !asksToStay(), 'the end');
  });

  it('are not given to the session of another login', async () => {
    const OTHER = 'otherSessionHead.otherSessionBody.otherSessionSig';
    const { memories, recover } = listening();
    let logins = 0;
    const token = (req: { headers: Record<string, string> }) =>
      req.headers['authorization']?.replace('Bearer ', '');
    const pressStart = async (c: HTMLElement) => {
      await waitFor(() => h1Text(c) === lobbyCopy['rules.title'].en, 'the rules');
      await tick(c);
      await click(await waitForButton(c, lobbyCopy['start.button'].en));
    };
    const { c, mend } = await breaks(
      'off',
      {
        [START]: () => {
          logins += 1;
          return json(200, {
            sessionToken: logins === 1 ? SESSION_TOKEN : OTHER,
            expiresAt: new Date(Date.now() + 5_400_000).toISOString(),
            view: { ...viewAt(Date.now()), streamId: logins === 1 ? STREAM_ID : STREAM_ID_2 },
          });
        },
        // The first login is over when the candidate comes back.
        'POST /v1/session/attach': (req) =>
          token(req) === OTHER
            ? json(200, { view: { ...viewAt(Date.now()), streamId: STREAM_ID_2 } })
            : json(401, { error: 'token_expired' }),
      },
      async (over) => {
        const page = await login({ over, deps: { recover } });
        await pressStart(page);
        return written(page);
      },
    );
    mend();
    await click(await waitForButton(c, RETRY));
    await enterCode(c);
    await pressStart(c);
    await waitFor(() => c.querySelector('#question'), 'the test of the new login');
    expect(logins).toBe(2);
    expect(memories.at(-1)).toEqual([]);
    expect(words()).not.toContain('the last words');
  });
});

// SEC-2, SEC-3: the rule holds on every step (FIX-3). Neither the sound check nor the start photo goes on after "Withdraw".
describe('before the test, after a withdrawal that nobody confirmed', () => {
  it.each(['deviceCheck', 'photo'] as const)(
    '%s: every device goes off, and none opens',
    async (next) => {
      const camera = next === 'photo' ? fakeCamera() : null;
      const mic = camera === null ? fakeMicrophone() : null;
      /** For each device that was opened, whether it is still on. */
      const devices = (): boolean[] => [
        ...(mic?.tracks ?? []).map((track) => track.readyState === 'live'),
        ...(camera?.tracks ?? []).map((track) => vi.mocked(track.stop).mock.calls.length === 0),
      ];
      const c = await login({
        next,
        over: { 'POST /v1/lobby/withdraw': () => json(503, { error: 'unavailable' }) },
      });
      const start =
        next === 'photo' ? lobbyCopy['photo.start'].en : deviceCheckCopy['device.start'].en;
      await click(await waitForButton(c, start));
      await waitFor(() => devices().includes(true), 'a device on');
      await toDialog(c);
      const asked = devices().length;
      await click(await waitFor(() => c.querySelector<HTMLElement>('dialog input'), 'the box'));
      await click(await waitForButton(c, helpCopy['withdraw.confirm'].en));
      await waitFor(() => !devices().includes(true), 'every device off');
      await waitFor(
        () => c.textContent?.includes(helpCopy['withdraw.unconfirmed'].en),
        'the words',
      );
      await click(await waitForButton(c, common('common.close')));
      await settle(300);
      expect(devices()).toHaveLength(asked);
      expect(c.textContent).toContain(voiceCopy['voice.prep.held'].en);
      expect(buttonByText(c, start)).toBeUndefined();
      await click(await waitForButton(c, voiceCopy['voice.prep.goOn'].en));
      await waitForButton(c, start);
    },
  );

  /** "Start test" is under way, and "Withdraw" is pressed. */
  const startsAndWithdraws = async (opened: Opened, status: number) => {
    const c = await login({
      ...opened,
      over: {
        ...opened.over,
        'POST /v1/lobby/withdraw': () =>
          json(status, { error: status === 409 ? 'conflict' : 'unavailable' }),
      },
    });
    await waitFor(() => h1Text(c) === lobbyCopy['rules.title'].en, 'the rules');
    await tick(c);
    await click(await waitForButton(c, lobbyCopy['start.button'].en));
    if (opened.over?.[START] !== undefined) await waitFor(() => starts().length === 1, 'the start');
    await toDialog(c);
    await click(await waitFor(() => c.querySelector<HTMLElement>('dialog input'), 'the box'));
    await click(await waitForButton(c, helpCopy['withdraw.confirm'].en));
    await waitFor(() => net.paths().includes('POST /v1/lobby/withdraw'), 'the request');
    await settle(100);
    return c;
  };

  it('a start that is answered after it: the session is stored with the rule, whatever comes next (CL-1, CL-3)', async () => {
    const started = deferred<undefined>();
    const answer = () =>
      json(200, {
        ...{ sessionToken: SESSION_TOKEN, view: viewV3At(Date.now()) },
        expiresAt: new Date(Date.now() + 5_400_000).toISOString(),
      });
    await startsAndWithdraws(
      {
        over: { [START]: () => started.promise.then(answer) },
        deps: { recover: () => new Promise(() => undefined) }, // a reload may come at this very moment
      },
      409,
    );
    await act(async () => started.resolve(undefined));
    await waitFor(() => loadSession() !== null, 'the session');
    await settle(50);
    expect(loadSession()?.noRecording).toBe(true);
  });

  it('a start that still waits for its code is not sent any more (CL-2)', async () => {
    const code = deferred<undefined>();
    load.gates.Test = code.promise;
    const c = await startsAndWithdraws({}, 503);
    await act(async () => code.resolve(undefined));
    await settle(200);
    expect(starts()).toEqual([]);
    // Taken back by "Cancel": the button works again, and nothing of the rule goes into the test.
    await click(
      await waitForButton(c.querySelector('dialog') as HTMLElement, common('common.close')),
    );
    await click(await waitForButton(c, common('common.unconfirmed.check')));
    await click(await waitForButton(c, helpCopy['withdraw.cancel'].en));
    await click(await waitForButton(c, lobbyCopy['start.button'].en));
    await waitFor(() => c.querySelector('#question'), 'the test');
    expect(starts()).toHaveLength(1);
    expect(loadSession()?.noRecording).toBeUndefined();
  });

  const withdrawUnanswered = async (c: HTMLElement) => {
    await toDialog(c);
    await click(await waitFor(() => c.querySelector<HTMLElement>('dialog input'), 'the box'));
    await click(await waitForButton(c, helpCopy['withdraw.confirm'].en));
    await waitFor(() => net.paths().some((path) => path.endsWith('/withdraw')), 'the request');
    await settle(100);
  };
  const AWAY = { 'POST /v1/lobby/withdraw': () => json(503, { error: 'unavailable' }) };

  it('a declaration under way, which would have started the test, starts none (CL-4)', async () => {
    const declared = deferred<undefined>();
    const answer = () =>
      json(200, { extraTime: null, flags: { ...NO_FLAGS, applied: true, cameraOff: true } });
    const c = await login({
      next: 'deviceCheck',
      over: { ...AWAY, 'POST /v1/lobby/accommodations': () => declared.promise.then(answer) },
    });
    await click(await waitForButton(c, common('common.continue')));
    await waitFor(() => h1Text(c) === lobbyCopy['rules.title'].en, 'the rules');
    await tick(c);
    const label = [...c.querySelectorAll('label')].find(
      (l) => l.textContent === lobbyCopy['need.no_camera'].en,
    );
    await click(document.getElementById(label?.htmlFor ?? '') as HTMLElement);
    await click(await waitForButton(c, lobbyCopy['start.button'].en));
    await withdrawUnanswered(c);
    await act(async () => declared.resolve(undefined));
    await settle(300);
    expect(starts()).toEqual([]);
  });

  it('a press while the started test is being opened is stored at once, and so is taking it back (CL-5)', async () => {
    const c = await login({
      over: AWAY,
      deps: { recover: () => new Promise(() => undefined) },
    });
    await waitFor(() => h1Text(c) === lobbyCopy['rules.title'].en, 'the rules');
    await tick(c);
    await click(await waitForButton(c, lobbyCopy['start.button'].en));
    await waitFor(() => loadSession() !== null, 'the session');
    await withdrawUnanswered(c);
    expect(loadSession()?.noRecording).toBe(true);
    await click(
      await waitForButton(c.querySelector('dialog') as HTMLElement, common('common.close')),
    );
    await click(await waitForButton(c, common('common.unconfirmed.check')));
    await click(await waitForButton(c, helpCopy['withdraw.cancel'].en));
    expect(loadSession()?.noRecording).toBeUndefined();
  });

  it('a camera prompt that is answered behind the dialog starts no sound check', async () => {
    const mic = fakeMicrophone();
    const answered = deferred<undefined>();
    const real = mic.getUserMedia.getMockImplementation() as (of: unknown) => Promise<MediaStream>;
    mic.getUserMedia.mockImplementationOnce(async (of: unknown) => {
      await answered.promise;
      return real(of);
    });
    const c = await login({ next: 'deviceCheck' });
    await click(await waitForButton(c, deviceCheckCopy['device.start'].en));
    await toDialog(c);
    await act(async () => answered.resolve(undefined));
    await settle(200);
    expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
  });
});

describe('in the background', () => {
  it('nothing of a test is loaded before the consent is recorded; then all of it, before any Start', async () => {
    const recorded = deferred<Response>();
    const c = await login({
      next: 'age',
      over: { 'POST /v1/lobby/consent': () => recorded.promise },
    });
    await click(await waitForButton(c, lobbyCopy['age.yes'].en));
    await waitFor(() => c.querySelector('[data-testid="notice-text"]'), 'the notice');
    await tick(c);
    await click(await waitForButton(c, lobbyCopy['consent.agree'].en));
    await settle(50);
    expect(net.paths()).toContain('POST /v1/lobby/consent');
    expect(load.asked).toEqual([]);
    await act(async () => recorded.resolve(json(200, { ok: true })));
    await waitFor(() => load.parts['session-voice'].code(), 'the last part');
    expect([...new Set(load.asked)].sort()).toEqual([
      ...['DeviceCheck', 'HelpPanel', 'StatusPage', 'Test', 'WithdrawDialog', 'purge'],
      'session-voice',
    ]);
    expect(starts()).toEqual([]);
  });

  // SEC-A-3: the other screens before a consent, each with the help open. The code of a test or of a device is on none of them.
  const resolves = (answer: object): Opened => ({
    over: { 'POST /v1/invite/resolve': () => json(200, answer) },
  });
  it.each<[string, Opened, string, ((c: HTMLElement) => Promise<void>)?]>([
    [
      'the schedule',
      resolves(driveResolve(scheduled('wait_lobby'))),
      scheduleCopy['schedule.waitTitle'].en,
    ],
    [
      'the change of a time',
      resolves(driveResolve(scheduled('wait_lobby'))),
      scheduleCopy['manage.title'].en,
      async (c) => click(await waitForButton(c, scheduleCopy['manage.entry'].en)),
    ],
    [
      'the status page',
      resolves({ state: 'expired' }),
      statusCopy['status.title'].en,
      async (c) => click(await waitForButton(c, statusCopy['status.entry'].en)),
    ],
    [
      'the end for a candidate under 18',
      { next: 'age', over: { 'POST /v1/lobby/age': () => json(403, { error: 'not_eligible' }) } },
      lobbyCopy['age.blocked.title'].en,
      async (c) => {
        await click(await waitForButton(c, lobbyCopy['age.no'].en));
        await waitFor(() => h1Text(c) === lobbyCopy['age.confirm.question'].en, 'the question');
        await click(await waitForButton(c, lobbyCopy['age.yes'].en));
      },
    ],
  ])('nothing of a test on a screen without a consent: %s', async (_name, opened, title, go) => {
    const c = opened.next === undefined ? await open(opened) : await login(opened);
    await go?.(c);
    await waitFor(() => h1Text(c) === title, title);
    await click(await waitForButton(c, common('common.help')));
    await waitFor(() => c.querySelector('#help h2'), 'the help');
    await settle(50);
    const allowed: PartName[] = ['HelpPanel', 'StatusPage'];
    expect(load.asked.filter((name) => !allowed.includes(name))).toEqual([]);
  });

  // SPEC-A-4 a: whoever sees no test thinks of the time and of the answers first.
  it.each(['common.part.test', 'common.part.testBroke'] as const)(
    '%s says that the time may be running and that saved answers are kept',
    (key) => {
      expect(commonCopy[key].en).toMatch(/Your time may be running\. .*saved are kept/);
      expect(commonCopy[key].hi).toMatch(/आपका समय चल रहा हो। .*सहेजे गए सभी उत्तर सुरक्षित/);
    },
  );

  it('a reload of a running test loads the same, and again by itself until it is there', async () => {
    load.missing.add('Test').add('WithdrawDialog');
    const c = await reload();
    await says(c, 'common.part.test');
    expect(h1Text(c)).toBe(common('common.error.title'));
    const { length } = load.asked.filter((name) => name === 'Test');
    await waitFor(() => load.asked.filter((n) => n === 'Test').length > length, 'the next try');
    load.missing.clear();
    await waitFor(() => c.querySelector('#question'), 'the test, without a click', 8_000);
    await waitFor(() => load.parts.WithdrawDialog.code(), 'the dialog', 8_000);
    expect(load.asked).not.toContain('PhotoStep');
    expect(load.asked).not.toContain('DeviceCheck');
  }, 20_000);

  it('a withdrawal deletes the recordings also when the code for it comes late, and nothing opens them again', async () => {
    load.missing.add('purge').add('session-voice');
    const opened: string[] = [];
    const deleted: string[] = [];
    const c = await reload({
      over: {
        'POST /v1/session/attach': () =>
          json(200, { view: viewV3At(Date.now()), bufferKey: BUFFER_KEY }),
        'GET /v1/session/items/:pos': () => json(200, mcqItemV2(1)),
        'POST /v1/session/withdraw': () => json(200, { state: 'withdrawn', pending: false }),
      },
      deps: {
        async openVoice(session) {
          await load.parts['session-voice'].load();
          opened.push(session.sessionId);
          return fakeDeps(device).openVoice(session);
        },
        async deleteVoice(id) {
          await load.parts.purge.load();
          deleted.push(id);
        },
      },
    });
    await waitFor(() => c.querySelector('input[type="radio"]'), 'the question');
    await toDialog(c);
    await click(await waitFor(() => c.querySelector<HTMLElement>('dialog input'), 'the box'));
    await click(await waitForButton(c, helpCopy['withdraw.confirm'].en));
    await waitFor(() => h1Text(c) === statusCopy['status.withdrawn.title'].en, 'withdrawn');
    expect(deleted).toEqual([]);
    load.missing.clear();
    await waitFor(() => deleted.length === 1, 'the code that deletes', 12_000);
    await settle(2_500); // longer than the next try of whoever still waited for the recordings
    expect(deleted).toEqual([SESSION_ID]);
    expect(opened).toEqual([]);
  }, 30_000);

  it('in a running test too: they are opened when the code comes, by the newest list, and the receipt says what waits', async () => {
    load.missing.add('session-voice');
    const fakes = fakeDeps(device);
    const { takes, told } = fakeTakes();
    let opened = 0;
    const begun = (state: 'open' | 'recorded') => [
      { position: 2, attempt: 1 as const, state, retakeOffered: false },
    ];
    // On a multiple-choice question; an earlier page has recorded the spoken one.
    const c = await reload({
      over: {
        'POST /v1/session/attach': () =>
          json(200, {
            view: viewV3At(Date.now(), { voice: begun('open') }),
            bufferKey: BUFFER_KEY,
          }),
        'GET /v1/session/items/:pos': () => json(200, mcqItemV2(1)),
        'POST /v1/session/events': (req) => {
          const { events } = req.body as { events: { seq: number }[] };
          return json(200, {
            ...{ ackSeq: events.at(-1)?.seq ?? 0, ...ackFields(), state: 'in_progress' },
            serverNow: new Date().toISOString(),
            deadlineAt: new Date(Date.now() + 1_800_000).toISOString(),
            voice: begun('recorded'),
          });
        },
        'POST /v1/session/submit': () => json(200, RECEIPT),
      },
      deps: {
        async openVoice(session) {
          await load.parts['session-voice'].load();
          opened += 1;
          return { ...(await fakes.openVoice(session)), takes };
        },
      },
    });
    await waitFor(() => c.querySelector('input[type="radio"]'), 'the question');
    await waitFor(() => net.paths().includes('POST /v1/session/events'), 'an ack');
    await settle(50);
    expect(opened).toBe(0);
    device.upload.now = { kind: 'sending', sent: 0, total: 2 };
    load.missing.clear();
    await waitFor(() => opened === 1, 'the recordings', 12_000);
    await settle(20);
    // Only a list lets the pieces leave (rule 8), and an older one never replaces a newer one.
    expect(told.filter((l) => l.startsWith('known')).at(-1)).toBe('known recorded');
    await click(await waitForButton(c, testCopy['test.submit'].en));
    await click(await waitForButton(c, testCopy['test.confirm'].en));
    await waitFor(() => h1Text(c) === statusCopy['receipt.title'].en, 'the receipt');
    expect(c.textContent).toContain(statusCopy['status.upload.sending'].en);
    expect(opened).toBe(1);
    device.upload.now = { kind: 'none' };
  }, 30_000);

  it('at the receipt what the recordings need comes late: they are opened then, with this session', async () => {
    load.missing.add('session-voice');
    const opened: string[] = [];
    const fakes = fakeDeps(device);
    const c = await reload({
      over: {
        'POST /v1/session/attach': () =>
          json(200, {
            view: viewV3At(Date.now(), { receipt: RECEIPT }),
            bufferKey: BUFFER_KEY,
          }),
      },
      deps: {
        async openVoice(session) {
          await load.parts['session-voice'].load();
          opened.push(session.sessionId);
          return fakes.openVoice(session);
        },
      },
    });
    await waitFor(() => h1Text(c) === statusCopy['receipt.title'].en, 'the receipt');
    await settle(50);
    expect(opened).toEqual([]);
    load.missing.clear();
    await waitFor(() => opened.length === 1, 'the recordings');
    expect(opened).toEqual([SESSION_ID]);
  });
});
