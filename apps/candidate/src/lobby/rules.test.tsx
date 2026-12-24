// @vitest-environment happy-dom
// The rules and the declaration (specs/m3b-candidate-experience.md §3.3, B-7, B-10, B-11, E12, E13): what the test records is
// named, four accommodations without a reason, extra time with this employer's own maximum, and one declaration that is sent
// only once the candidate has chosen. Both languages. The last tests go through the real app: full screen is asked for by the
// press that starts the test, and by no other.
import type { AccommodationsReq } from '@trace/shared/contracts/candidate';
import { CONNECTIVITY_POLICY_V1 as POLICY } from '@trace/shared/connectivity-policy';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { deviceCheckCopy } from '../device-check/copy';
import {
  buttonByText,
  click,
  deferred,
  fakeCamera,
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
import { json, LINK_TOKEN, LOBBY_TOKEN, lobbyContext, NO_FLAGS } from '../fixtures.test-helpers';
import { helpCopy } from '../help/copy';
import { commonCopy } from '../i18n/common';
import type { Language } from '../i18n/define';
import { dropConsent } from '../media/consent';
import type { Problem } from '../refusal';
import { scheduled } from '../schedule/fixtures.test-helpers';
import { startWindowText } from '../schedule/time';
import { fakeDeps } from '../session-fakes.test-helpers';
import { RulesStep } from '../steps/RulesStep';
import {
  describedBy,
  englishIn,
  errorAtButtons,
  OUTCOME,
  show,
  unnamed,
  type Screen,
} from '../steps/screens.test-helpers';
import { lobbyCopy } from './copy';

const said = (key: keyof typeof lobbyCopy, language: Language = 'en') => lobbyCopy[key][language];
const CONTINUE = commonCopy['common.continue'].en;
const CAMERA_OFF = { applied: true, cameraOff: true, micMonitoringOff: false };
const WAITING = {
  status: 'pending',
  requestedPct: 25,
  grantedPct: null,
  decisionDueAt: '2026-10-21T10:00:00.000Z',
} as const;

let screen: Screen | undefined;
const onDeclare = vi.fn<(body: AccommodationsReq) => Promise<Problem | null>>();
const onStart = vi.fn<() => Promise<Problem | null>>();

const open = async (
  {
    max = 25,
    declare = true,
    language = 'en',
  }: { max?: number; declare?: boolean; language?: Language } = {},
  over: object = {},
) => {
  screen = await show(
    <RulesStep
      declare={declare}
      lobby={lobbyContext({ extraTimeAutoMaxPct: max, ...over })}
      onDeclare={onDeclare}
      onStart={onStart}
    />,
    language,
  );
  return screen.container;
};
/** The box or the choice with this name. */
const field = (c: Element, name: string) => {
  const label = [...c.querySelectorAll('label')].find((l) => l.textContent === name);
  return c.querySelector(`#${CSS.escape(label?.htmlFor ?? 'none')}`) as HTMLInputElement;
};
const pick = (c: Element, name: string) => click(field(c, name));
const more = (pct: number) => said('extra.pct').replace('{pct}', String(pct));
const buttons = (c: Element) => [...c.querySelectorAll('button')].map((b) => b.textContent);
const press = (c: Element, label: string) => click(buttonByText(c, label) as HTMLElement);
const read = (c: Element) => pick(c, said('rules.ackLabel'));
const bodies = () => onDeclare.mock.calls.map(([body]) => body);

beforeEach(() => {
  onDeclare.mockReset().mockResolvedValue(null);
  onStart.mockReset().mockResolvedValue(null);
});
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
});

describe.each(['en', 'hi'] as const)('the rules in %s', (language) => {
  it.each([true, false])(
    'no word of the other language, and every field has a name (declare: %s)',
    async (declare) => {
      const c = await open({ language, declare });
      expect(c.textContent).not.toMatch(OUTCOME);
      expect(unnamed(c)).toEqual([]);
      expect(document.activeElement).toBe(c.querySelector('h1'));
      const groups = [...c.querySelectorAll('fieldset')];
      for (const group of groups) expect(group.querySelector('legend')?.textContent).not.toBe('');
      // What stands below the name of a group is read out with it.
      expect(groups.map((group) => describedBy(c, group))).toEqual(
        declare
          ? [said('need.hint', language), said('extra.automatic', language).replace('{pct}', '25')]
          : [],
      );
      if (language === 'hi') expect(englishIn(c)).toEqual([]);
    },
  );

  it('state the connectivity rule with the numbers of its policy (W2-14)', async () => {
    const text = said('rules.item.time', language);
    expect((await open({ language })).textContent).toContain(text);
    expect(text.match(/\d+/g)?.map(Number)).toEqual([
      POLICY.pauseAfterSeconds / 60,
      POLICY.resumesMax,
      POLICY.creditMaxSeconds / 60,
    ]);
  });

  it('name what every test records: spoken answers, scratchpad, notes, help (B-4)', async () => {
    const c = await open({ language });
    const text = c.textContent ?? '';
    const words = {
      en: [/spoken answer/, /scratchpad/, /never graded/, /notes/, /help panel/, /start photo/],
      hi: [/बोले हुए उत्तर/, /स्क्रैचपैड/, /कभी अंक नहीं/, /नोट/, /सहायता पैनल/, /शुरू की फ़ोटो/],
    }[language];
    for (const word of words) expect(text).toMatch(word);
    // No longer true since M3b records spoken answers.
    expect(text).not.toContain('We never record camera video, sound or your screen.');
  });

  // The camera may be off, and the photo is never required: the sentence is read by everybody.
  it('claim no start photo of whoever takes none', async () => {
    const text = (await open({ language })).textContent ?? '';
    expect(text).toContain(
      {
        en: 'We record your answers and every edit, paste and drop attempts, a regular signal that the page is still connected, and a start photo, if you take one.',
        hi: 'हम आपके उत्तर और उनमें हर बदलाव, पेस्ट करने और खींचकर डालने की कोशिशें, पेज के जुड़े होने का नियमित संकेत, और अगर आप शुरू की फ़ोटो लेते हैं तो वह फ़ोटो रिकॉर्ड करते हैं।',
      }[language],
    );
    expect(text).not.toMatch(/your start photo|आपकी शुरू की फ़ोटो/);
  });

  // An open-book test stores neither (candidate-summary.ts), and this screen does not know which test it is.
  it('name no event that some tests do not record, and point to the notice, which is exact', async () => {
    const text = (await open({ language })).textContent ?? '';
    const [sometimes, notice, sound] = {
      en: [
        /full screen|leave this tab|leave the test tab|another program/i,
        'The notice you agreed to names everything this test records.',
        'The microphone is on only while you record a spoken answer, and for a short sound check that stays on your device and sends nothing.',
      ],
      hi: [
        /फ़ुल स्क्रीन|टैब|प्रोग्राम ने/,
        'यह टेस्ट जो कुछ रिकॉर्ड करता है, वह सब उस सूचना में लिखा है जिस पर आपने सहमति दी है।',
        'माइक्रोफ़ोन केवल तब चालू रहता है जब आप बोलकर उत्तर रिकॉर्ड करते हैं, और एक छोटी आवाज़ जाँच के दौरान, जो आपके डिवाइस पर ही रहती है और कुछ नहीं भेजती।',
      ],
    }[language] as [RegExp, string, string];
    expect(text).not.toMatch(sometimes);
    expect(text).toContain(notice);
    expect(text).toContain(sound);
  });

  it('allow rough paper, grade neither it nor the notes, and say nothing of a phone (§3.3)', async () => {
    const text = (await open({ language })).textContent ?? '';
    expect(text).toContain(
      {
        en: 'You may use rough paper. Neither the paper nor the notes you make in the test are graded.',
        hi: 'आप रफ़ काम के लिए कागज़ इस्तेमाल कर सकते हैं। न उस कागज़ पर अंक दिए जाते हैं, न टेस्ट में लिखे आपके नोट पर।',
      }[language],
    );
    expect(text).not.toMatch(/\bphone|mobile|(?<!माइक्रो)फ़ोन|मोबाइल/i); // no such rule exists
  });
});

// The successors of copy.test.ts (W2-14) and test/TestV2.test.tsx (R5-66 c, R5-68 a), on the texts a candidate sees.
describe('the rules that are fixed word for word', () => {
  it('W2-14: the connectivity rule, and no longer that the timer keeps running', async () => {
    const text = (await open()).textContent ?? '';
    expect(text).toContain(
      'The timer starts when you press Start test. If your connection is lost or this page is closed for more than 2 minutes, your time is paused until you are back: up to 3 times, and up to 30 minutes in all. After that your test is put on hold and the recruiter will contact you. Your answers are saved as you type.',
    );
    expect(text).not.toMatch(/keeps running/);
  });

  it('R5-66 c, R5-68 a: no paste rule before the start, and no promise about a section', async () => {
    const c = await open();
    expect(c.textContent).not.toMatch(/Pasting and dropping text are blocked/);
    expect(c.textContent).not.toMatch(/each section/i);
    expect(c.querySelector('li')?.textContent).toBe(
      'Answer on your own. Where you type an answer, the screen shows whether pasting text is allowed. Dropping text is turned off. Paste and drop attempts are recorded.',
    );
  });
});

it.each(['en', 'hi'] as const)(
  'says where one’s data is deleted, by the names of the buttons: %s (M3B-REV-23)',
  (language) => {
    const rule = lobbyCopy['rules.item.people'][language];
    expect(rule).toContain(helpCopy['withdraw.open'][language]);
    expect(rule).toContain(commonCopy['common.help'][language]);
  },
);

describe('the declaration', () => {
  it('without a wish is one press after the rules were read, and nothing is sent before', async () => {
    const c = await open();
    expect(buttons(c)).toEqual([CONTINUE]);
    await press(c, CONTINUE);
    expect(onDeclare).not.toHaveBeenCalled();
    const box = field(c, said('rules.ackLabel'));
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(describedBy(c, box)).toContain(said('rules.mustAck'));
    // At the button: the rules and the choices are longer than a screen.
    expect(errorAtButtons(c, buttonByText(c, CONTINUE))).toContain(said('rules.mustAck'));
    await read(c);
    expect(c.querySelector('[role="alert"]')).toBeNull();
    await press(c, CONTINUE);
    expect(bodies()).toEqual([
      { declarationId: expect.stringMatching(/^[0-9a-f-]{36}$/), kinds: [], extraTime: null },
    ]);
  });

  it('has four accommodations, none ticked, asks for no reason and says what the employer sees', async () => {
    const c = await open();
    const kinds = ['assistive_input', 'screen_reader', 'no_camera', 'no_voice'] as const;
    for (const kind of kinds) {
      const box = field(c, said(`need.${kind}`));
      expect([kind, box.type, box.checked]).toEqual([kind, 'checkbox', false]);
      expect(describedBy(c, box)).toBe(said(`need.${kind}.hint`));
    }
    expect(c.querySelectorAll('textarea, input[type="text"], select')).toHaveLength(0);
    expect(c.textContent).toContain(
      'The employer only sees that an accommodation was applied, never which one.',
    );
    await read(c);
    await pick(c, said('need.no_voice'));
    await pick(c, said('need.assistive_input'));
    await press(c, CONTINUE);
    expect(bodies()[0]?.kinds).toEqual(['assistive_input', 'no_voice']);
  });

  // As a question, though the edge says yes at once: were the maximum lowered meanwhile, "start now" would cut the time
  // without a word, and a question leads to the waiting screen (E13).
  it('extra time within this employer’s maximum is one press, and goes as a question', async () => {
    const c = await open({ max: 25 });
    expect(c.textContent).toContain('The employer gives up to 25 % without being asked');
    expect(field(c, said('extra.no')).checked).toBe(true);
    await read(c);
    await pick(c, more(25));
    expect(buttons(c)).toEqual([CONTINUE]);
    await press(c, CONTINUE);
    expect(bodies()[0]?.extraTime).toEqual({ pct: 25, choice: 'ask' });
  });

  it.each([
    [10, 25, 'Start now with 10 % extra time'],
    [25, 100, 'Start now with 25 % extra time'],
    [0, 50, 'Start now without extra time'],
  ])(
    'above it (%i %%) the candidate chooses, and nothing is sent until then (E13)',
    async (max, pct, now) => {
      for (const [label, choice] of [
        ['Ask the employer', 'ask'],
        [now, 'start_now'],
      ] as const) {
        const c = await open({ max });
        await read(c);
        await pick(c, more(pct));
        expect(buttons(c)).toEqual(['Ask the employer', now]);
        expect(c.querySelector('[role="status"]')?.textContent).toContain(`agree to ${pct} %`);
        expect(onDeclare).not.toHaveBeenCalled();
        await press(c, label);
        expect(bodies()).toMatchObject([{ kinds: [], extraTime: { pct, choice } }]);
        onDeclare.mockClear();
        await screen?.unmount();
      }
    },
  );

  it.each([
    ['en', 'has 48 hours to answer'],
    ['hi', 'उत्तर देने के लिए उनके पास 48 घंटे हैं'],
  ] as const)(
    'above it, how long the employer has is said before the choice, in %s',
    async (language, words) => {
      const c = await open({ language });
      await pick(c, said('extra.pct', language).replace('{pct}', '50'));
      expect(c.querySelector('[role="status"]')?.textContent).toContain(words);
    },
  );

  it('back to an amount that needs nobody’s yes, there is one button again', async () => {
    const c = await open({ max: 25 });
    await pick(c, more(75));
    await pick(c, said('extra.no'));
    expect(buttons(c)).toEqual([CONTINUE]);
    expect(c.querySelector('[role="status"]')?.textContent).toBe('');
  });

  it('without a camera and with nothing to wait for the button says that the test starts', async () => {
    const c = await open({ max: 25 });
    await pick(c, said('need.no_camera'));
    expect(buttons(c)).toEqual([said('start.button')]);
    await pick(c, more(25));
    expect(buttons(c)).toEqual([said('start.button')]);
    await pick(c, more(50));
    expect(buttons(c)).toEqual(['Ask the employer', 'Start now with 25 % extra time']);
    await pick(c, said('extra.no'));
    await read(c);
    await press(c, said('start.button'));
    expect(bodies()).toMatchObject([{ kinds: ['no_camera'], extraTime: null }]);
    expect(onStart).not.toHaveBeenCalled(); // the app starts the test, with the answer to the declaration
  });

  it('the same with an amount within the maximum: "Start test", and the question goes with it', async () => {
    const c = await open({ max: 25 });
    await read(c);
    await pick(c, said('need.no_camera'));
    await pick(c, more(25));
    await press(c, said('start.button'));
    expect(bodies()).toMatchObject([
      { kinds: ['no_camera'], extraTime: { pct: 25, choice: 'ask' } },
    ]);
  });

  it('after a lost answer the same choices go again with the same id, and cannot be changed (B-10)', async () => {
    onDeclare.mockResolvedValueOnce({ why: 'network' });
    const c = await open({ max: 10 });
    await read(c);
    await pick(c, said('need.screen_reader'));
    await pick(c, more(50));
    await press(c, 'Ask the employer');
    expect(c.textContent).toContain(said('rules.sentBefore'));
    expect(buttons(c)).toEqual(['Ask the employer']);
    for (const group of c.querySelectorAll('fieldset')) expect(group.disabled).toBe(true);
    await press(c, 'Ask the employer');
    const [first, second] = bodies();
    expect(second).toEqual(first);
  });

  it('a refusal that stored nothing leaves the choices open, under the same id', async () => {
    onDeclare.mockResolvedValueOnce({ why: 'wait', seconds: 5 });
    const c = await open();
    await read(c);
    await press(c, CONTINUE);
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('Please wait 5 seconds');
    expect(c.textContent).not.toContain(said('rules.sentBefore'));
    await pick(c, said('need.no_voice'));
    await press(c, CONTINUE);
    const [first, second] = bodies();
    expect(second?.declarationId).toBe(first?.declarationId);
    expect(second?.kinds).toEqual(['no_voice']);
  });

  it('a new try takes the old problem away before its answer comes', async () => {
    onDeclare.mockResolvedValueOnce({ why: 'network' });
    const c = await open();
    await read(c);
    await press(c, CONTINUE);
    expect(c.querySelector('[role="alert"]')).not.toBeNull();
    onDeclare.mockReturnValue(deferred<null>().promise);
    await press(c, CONTINUE);
    expect(c.querySelector('[role="alert"]')).toBeNull();
  });

  it('two presses at once declare once', async () => {
    onDeclare.mockReturnValue(deferred<null>().promise);
    const c = await open();
    await read(c);
    const button = buttonByText(c, CONTINUE) as HTMLElement;
    await act(async () => {
      button.click();
      button.click();
    });
    expect(onDeclare).toHaveBeenCalledTimes(1);
  });
});

describe('the rules without a declaration', () => {
  it('ask for the rules only, and "Start test" starts', async () => {
    const c = await open({ declare: false });
    expect(c.querySelectorAll('input')).toHaveLength(1);
    expect(c.querySelector('fieldset')).toBeNull();
    await read(c);
    await press(c, said('start.button'));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onDeclare).not.toHaveBeenCalled();
  });

  it('say when the test can start, in both languages (M2 R5-63)', async () => {
    const schedule = scheduled('lobby_open');
    screen = await show(
      <RulesStep
        declare={false}
        lobby={null}
        schedule={schedule}
        onDeclare={onDeclare}
        onStart={onStart}
      />,
    );
    for (const language of ['en', 'hi'] as const) {
      await screen.speak(language);
      expect(screen.container.textContent).toContain(startWindowText(schedule, language));
    }
    expect(englishIn(screen.container)).toEqual([]);
  });
});

describe('without a camera, through the real app (E12, W3-SPEC-8)', () => {
  const asked = vi.fn(async () => undefined);
  let app: Mounted | undefined;
  let net: ReturnType<typeof mockFetch>;
  beforeEach(() => {
    asked.mockClear();
    sessionStorage.clear();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: fine)' }));
    Object.assign(document.documentElement, { requestFullscreen: asked });
    Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true });
  });
  afterEach(async () => {
    await app?.unmount();
    app = undefined;
    dropConsent();
    Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Logged in, through the device check, the rules read. */
  const toRules = async (declaration: Route) => {
    net = mockFetch({
      'POST /v1/invite/resolve': () => json(200, { state: 'sent', title: 'Synthetic test' }),
      'POST /v1/otp/request': () =>
        json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
      'POST /v1/otp/verify': () =>
        json(200, {
          lobbyToken: LOBBY_TOKEN,
          expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
          next: 'deviceCheck',
          lobby: lobbyContext({ flags: NO_FLAGS }),
        }),
      'POST /v1/lobby/accommodations': declaration,
      'POST /v1/session/start': () => json(503, { error: 'unavailable' }),
    });
    app = await mount(
      <App
        boot={{
          linkToken: LINK_TOKEN,
          badLink: false,
          stored: null,
          origin: 'https://edge.example.test',
        }}
        deps={fakeDeps()}
      />,
    );
    const c = app.container;
    await click(await waitForButton(c, said('otp.send')));
    await typeInto(
      await waitFor(() => c.querySelector<HTMLInputElement>('input'), 'the code'),
      '123456',
    );
    await click(await waitForButton(c, CONTINUE));
    await waitFor(() => h1Text(c) === deviceCheckCopy['device.title'].en, 'the device check');
    await click(await waitForButton(c, CONTINUE));
    await waitFor(() => h1Text(c) === said('rules.title'), 'the rules');
    await read(c);
    return c;
  };

  it.each([
    ['starts the test', null, said('start.button'), 1],
    ['starts the test with an amount within the maximum', 25, said('start.button'), 1],
    ['starts the test with the automatic time', 50, 'Start now with 25 % extra time', 1],
    ['asks the employer', 50, 'Ask the employer', 0],
  ] as const)('the press that %s', async (_name, pct, label, times) => {
    const held = deferred<Response>();
    // Held back: full screen is asked for by the press itself, while it still counts as one for the browser.
    const c = await toRules(() => held.promise);
    await pick(c, said('need.no_camera'));
    if (pct !== null) await pick(c, more(pct));
    expect(asked).not.toHaveBeenCalled();
    await press(c, label);
    expect(asked).toHaveBeenCalledTimes(times);
    held.resolve(json(409, { error: 'conflict' }));
  });

  // D6-SEC-5, B-10: only the encrypted declaration at the edge says which. The guards of the source are in candidate-guards.test.ts.
  it('nothing on this device says which accommodation was asked for: no log, no address, no storage', async () => {
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    const c = await toRules(() =>
      json(200, {
        extraTime: null,
        flags: { applied: true, cameraOff: true, micMonitoringOff: true },
      }),
    );
    const KINDS = ['assistive_input', 'screen_reader', 'no_camera', 'no_voice'] as const;
    for (const kind of KINDS) await pick(c, said(`need.${kind}`));
    await press(c, said('start.button'));
    await waitFor(() => net.paths().includes('POST /v1/session/start'), 'the start');
    await waitFor(() => c.querySelector('main [role="alert"]'), 'the screen after it');
    const declared = net.calls.find((call) => call.path === '/v1/lobby/accommodations');
    expect(declared?.body).toMatchObject({ kinds: KINDS });
    const kept = JSON.stringify([
      logs.map((log) => log.mock.calls),
      net.calls.filter((call) => call !== declared),
      location.href,
      history.state,
      document.cookie,
      document.title,
      { ...sessionStorage },
      { ...localStorage },
    ]);
    expect(kept).toContain('candidate.step'); // the log was heard
    for (const kind of KINDS) expect(kept).not.toContain(kind);
  });

  it('an amount that was within the maximum and waits after all: the waiting screen, no start (E13)', async () => {
    const c = await toRules(() =>
      json(200, {
        extraTime: {
          status: 'pending',
          requestedPct: 25,
          grantedPct: null,
          decisionDueAt: '2026-10-21T10:00:00.000Z',
        },
        flags: { applied: true, cameraOff: true, micMonitoringOff: false },
      }),
    );
    await pick(c, said('need.no_camera'));
    await pick(c, more(25));
    await press(c, said('start.button'));
    await waitFor(() => h1Text(c) === said('extra.title'), 'the waiting screen');
    expect(c.textContent).toContain('You asked for 25 % extra time.');
    expect(net.paths()).not.toContain('POST /v1/session/start');
  });

  // RE6-2: the login told 25 %, the employer lowered it to what the database then fixed with the request.
  it.each([
    [
      10,
      'Without an answer by then, your test gets 10 % extra time.',
      'Start now with 10 % extra time',
    ],
    [0, 'Without an answer by then, no extra time is added.', 'Start now without extra time'],
  ])(
    'the waiting screen promises the maximum fixed with the request (%i %%), not the one of the login',
    async (extraTimeAutoMaxPct, due, now) => {
      const c = await toRules(() =>
        json(200, {
          extraTime: { ...WAITING, requestedPct: 25 },
          flags: NO_FLAGS,
          extraTimeAutoMaxPct,
        }),
      );
      await pick(c, more(25));
      await press(c, CONTINUE);
      await waitFor(() => h1Text(c) === said('extra.title'), 'the waiting screen');
      expect(c.textContent).toContain(due);
      expect(buttons(c.querySelector('main') as Element)).toEqual([now]);
      expect(c.textContent?.match(/\d+ %/g)?.filter((pct) => pct === '25 %')).toHaveLength(1); // what was asked
    },
  );

  it('full screen that this very press asked for is left when the candidate then waits (RE6-2)', async () => {
    const left = vi.fn(async () => undefined);
    Object.assign(document, { exitFullscreen: left });
    const show = (element: Element | null) =>
      Object.defineProperty(document, 'fullscreenElement', { value: element, configurable: true });
    asked.mockImplementationOnce(async () => void show(document.documentElement));
    const c = await toRules(() => json(200, { extraTime: WAITING, flags: CAMERA_OFF }));
    await pick(c, said('need.no_camera'));
    await pick(c, more(25));
    await press(c, said('start.button'));
    await waitFor(() => h1Text(c) === said('extra.title'), 'the waiting screen');
    expect([asked.mock.calls.length, left.mock.calls.length]).toEqual([1, 1]);
    await app?.unmount();
    // Of a press that did not ask for it nothing is taken back.
    show(document.documentElement);
    const other = await toRules(() => json(200, { extraTime: WAITING, flags: CAMERA_OFF }));
    await pick(other, said('need.no_camera'));
    await pick(other, more(50));
    await press(other, 'Ask the employer');
    await waitFor(() => h1Text(other) === said('extra.title'), 'the waiting screen');
    expect(left).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(document, 'exitFullscreen');
  });

  // RE6-3: the employer raised the maximum meanwhile, or said yes while the first answer was lost.
  it.each(['auto_approved', 'approved'] as const)(
    '"Ask the employer" never starts the test, though the answer (%s) is there at once',
    async (status) => {
      const c = await toRules(() =>
        json(200, {
          extraTime: { ...WAITING, requestedPct: 50, status, grantedPct: 50 },
          flags: CAMERA_OFF,
          extraTimeAutoMaxPct: 25,
        }),
      );
      await pick(c, said('need.no_camera'));
      await pick(c, more(50));
      const ask = buttonByText(c, 'Ask the employer') as HTMLElement;
      ask.focus();
      await click(ask);
      await waitFor(() => c.querySelector('fieldset') === null, 'the rules without a declaration');
      await settle(20);
      expect(net.paths()).not.toContain('POST /v1/session/start');
      expect(asked).not.toHaveBeenCalled();
      expect(h1Text(c)).toBe(said('rules.title'));
      expect(c.textContent).toContain('Your test has 50 % extra time.');
      // The button that was pressed is gone, and the screen says something new: the focus starts at its top.
      expect(document.activeElement).toBe(c.querySelector('h1'));
      expect(buttons(c.querySelector('main') as Element)).toEqual([said('start.button')]);
      await press(c, said('start.button'));
      expect(asked).toHaveBeenCalledTimes(1);
      await waitFor(() => net.paths().includes('POST /v1/session/start'), 'the start');
    },
  );

  // RE6-7: the employer lowered the maximum after the login, so the button promised more than the database grants.
  it.each([
    ['less than it said', 10, false],
    ['what it said', 25, true],
  ] as const)(
    '"Start now with 25 %%" starts the test only when the answer grants %s',
    async (_name, grantedPct, starts) => {
      const left = vi.fn(async () => undefined);
      Object.assign(document, { exitFullscreen: left });
      asked.mockImplementationOnce(
        async () =>
          void Object.defineProperty(document, 'fullscreenElement', {
            value: document.documentElement,
            configurable: true,
          }),
      );
      const c = await toRules(() =>
        json(200, {
          extraTime: { ...WAITING, requestedPct: 50, status: 'auto_approved', grantedPct },
          flags: CAMERA_OFF,
          extraTimeAutoMaxPct: grantedPct,
        }),
      );
      await pick(c, said('need.no_camera'));
      await pick(c, more(50));
      await click(buttonByText(c, said('extra.startNow').replace('{pct}', '25')) as HTMLElement);
      if (starts) {
        await waitFor(() => net.paths().includes('POST /v1/session/start'), 'the start');
        return;
      }
      await waitFor(() => c.querySelector('fieldset') === null, 'the rules without a declaration');
      await settle(20);
      expect(net.paths()).not.toContain('POST /v1/session/start');
      expect(left).toHaveBeenCalledTimes(1); // full screen: this press started nothing
      Reflect.deleteProperty(document, 'exitFullscreen');
      expect(c.textContent).toContain('Your test has 10 % extra time.');
      await press(c, said('start.button'));
      await waitFor(() => net.paths().includes('POST /v1/session/start'), 'the start');
    },
  );

  // AT-M3b-14, from the tick itself: no screen of the way asks for the camera, and the photo counts as declined (W0-19).
  it('the tick alone leads past the photo to the start, and no camera is asked for', async () => {
    const camera = fakeCamera();
    const flags = { applied: true, cameraOff: true, micMonitoringOff: false };
    const c = await toRules((req) =>
      json(200, {
        extraTime: null,
        flags: (req.body as AccommodationsReq).kinds.includes('no_camera') ? flags : NO_FLAGS,
      }),
    );
    await pick(c, said('need.no_camera'));
    await press(c, said('start.button'));
    await waitFor(() => net.paths().includes('POST /v1/session/start'), 'the start');
    expect(net.calls.at(-1)?.body).toMatchObject({ photo: { skippedReason: 'declined' } });
    // The start did not arrive: the same screen, with "Start test" and without the declaration.
    await waitFor(() => c.querySelector('main [role="alert"]'), 'the problem');
    expect(c.querySelector('fieldset')).toBeNull();
    await click(await waitForButton(c, said('start.button')));
    expect(net.paths().filter((path) => path === 'POST /v1/lobby/accommodations')).toHaveLength(1);
    expect(net.paths().filter((path) => path === 'POST /v1/session/start')).toHaveLength(2);
    expect(net.paths()).not.toContain('PUT /v1/lobby/photo');
    expect(camera.getUserMedia).not.toHaveBeenCalled();
  });
});
