// @vitest-environment happy-dom
// AT-M3b-13 (rule 9, F-M3b-11, specs/m3b-candidate-experience.md §4.1): one question with two equal answers and nothing selected; a
// "No" is confirmed once, on a screen with the question and the answers and nothing else; only a confirmed "No" is sent,
// and nothing is sent, stored or logged about the first one. The blocked screen is neutral and final. Both languages.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CandidateApi } from '../api';
import { buttonByText, deferred, h1Text } from '../dom.test-helpers';
import { LOBBY_TOKEN } from '../fixtures.test-helpers';
import { lobbyCopy } from '../lobby/copy';
import { refusalOf } from '../refusal';
import { AgeStep } from './AgeStep';
import { BlockedStep } from './Message';
import {
  englishIn,
  focusFixup,
  OUTCOME,
  pressFocused as click,
  show,
  unnamed,
  type Screen,
} from './screens.test-helpers';

const said = (key: keyof typeof lobbyCopy, language: 'en' | 'hi' = 'en') =>
  lobbyCopy[key][language];
/** What the screens of the question may not hint at (rule 9): what follows from an answer, or a reason for asking. */
const HINT =
  /because|only|allow|must|need|continue|cannot|can’t|take this|sorry|sure|क्योंकि|केवल|अनुमति|ज़रूरी|नहीं दे सकते|आगे/i;

let screen: Screen | undefined;
let logged: ReturnType<typeof vi.spyOn>;
const onAdult = vi.fn();
const onBlocked = vi.fn();
const age = vi.fn<CandidateApi['age']>();

const open = async (language: 'en' | 'hi' = 'en') => {
  screen = await show(
    <AgeStep
      api={{ age } as unknown as CandidateApi}
      lobbyToken={LOBBY_TOKEN}
      onAdult={onAdult}
      onBlocked={onBlocked}
      refuse={(f) => {
        const out = refusalOf(f);
        return 'problem' in out ? out.problem : null;
      }}
    />,
    language,
  );
  logged.mockClear();
  return screen.container;
};
const press = (key: 'age.yes' | 'age.no', language: 'en' | 'hi' = 'en') =>
  click(buttonByText(screen?.container as Element, said(key, language)) as HTMLElement);

beforeEach(() => {
  logged = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  sessionStorage.clear();
  localStorage.clear();
  for (const fn of [onAdult, onBlocked, age]) fn.mockReset();
  age.mockResolvedValue({ ok: true, value: { ok: true } });
});
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
  vi.restoreAllMocks();
});

describe.each(['en', 'hi'] as const)('the age question in %s', (language) => {
  it('has two equal buttons, nothing selected, and asks for no date', async () => {
    const c = await open(language);
    const buttons = [...c.querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual([
      said('age.yes', language),
      said('age.no', language),
    ]);
    expect(buttons[0]?.className).toBe(buttons[1]?.className);
    expect(c.querySelectorAll('input, select, [aria-pressed], [aria-checked]')).toHaveLength(0);
    expect(c.textContent).toContain(said('age.question', language));
    expect(c.textContent).not.toMatch(HINT);
    expect(document.activeElement).toBe(c.querySelector('h1'));
    expect(unnamed(c)).toEqual([]);
    if (language === 'hi') expect(englishIn(c)).toEqual([]);
  });

  it('a "No" is confirmed once: the question, two equal buttons, and nothing else', async () => {
    const c = await open(language);
    await press('age.no', language);
    expect(c.textContent).toBe(
      said('age.confirm.question', language) + said('age.yes', language) + said('age.no', language),
    );
    expect(h1Text(c)).toBe(said('age.confirm.question', language));
    const buttons = [...c.querySelectorAll('button')];
    expect(buttons).toHaveLength(2);
    expect(buttons[0]?.className).toBe(buttons[1]?.className);
    expect(c.querySelectorAll('[aria-label], [title], [aria-describedby]')).toHaveLength(0);
    expect(document.activeElement).toBe(c.querySelector('h1'));
  });

  it('the blocked screen is neutral and final, and only the practice test is left', async () => {
    const onPractice = vi.fn();
    screen = await show(<BlockedStep onPractice={onPractice} />, language);
    const c = screen.container;
    expect(h1Text(c)).toBe(said('age.blocked.title', language));
    expect(c.textContent).toContain(said('age.blocked.body', language));
    expect(c.textContent).not.toMatch(OUTCOME);
    expect([...c.querySelectorAll('button, a')].map((b) => b.textContent)).toEqual([
      said('practice.entry', language),
    ]);
    await click(c.querySelector('button') as HTMLElement);
    expect(onPractice).toHaveBeenCalledTimes(1);
    if (language === 'hi') expect(englishIn(c)).toEqual([]);
  });
});

describe('what is sent', () => {
  it('nothing for a first "No": not sent, not stored, not logged', async () => {
    await open();
    await press('age.no');
    expect(age).not.toHaveBeenCalled();
    expect(onBlocked).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
    expect(sessionStorage.length + localStorage.length).toBe(0);
  });

  it('a confirmed "No", once, and the block follows', async () => {
    const held = deferred<Awaited<ReturnType<CandidateApi['age']>>>();
    age.mockReturnValue(held.promise);
    await open();
    await press('age.no');
    await press('age.yes');
    await press('age.yes');
    expect(age.mock.calls).toEqual([[LOBBY_TOKEN, false]]);
    held.resolve({ ok: false, code: 'not_eligible', status: 403 });
    await vi.waitFor(() => expect(onBlocked).toHaveBeenCalledTimes(1));
    expect(onAdult).not.toHaveBeenCalled();
  });

  it('a "No" that is not confirmed leads back to the first question, with nothing sent or selected', async () => {
    const c = await open();
    await press('age.no');
    await press('age.no');
    expect(h1Text(c)).toBe(said('age.title'));
    expect(c.textContent).toContain(said('age.question'));
    expect(document.activeElement).toBe(c.querySelector('h1'));
    expect(age).not.toHaveBeenCalled();
    // The second "No" to the question is final: nobody is asked again.
    await press('age.no');
    expect(age.mock.calls).toEqual([[LOBBY_TOKEN, false]]);
    expect(onBlocked).toHaveBeenCalledTimes(1);
  });

  it('after a "No" that was not confirmed, a "Yes" is sent like any other', async () => {
    await open();
    await press('age.no');
    await press('age.no');
    await press('age.yes');
    expect(age.mock.calls).toEqual([[LOBBY_TOKEN, true]]);
    expect(onAdult).toHaveBeenCalledTimes(1);
    expect(onBlocked).not.toHaveBeenCalled();
  });

  it('under 18 is blocked whatever the network does (RT-8)', async () => {
    age.mockResolvedValue({ ok: false, code: 'network', status: 0 });
    await open();
    await press('age.no');
    await press('age.yes');
    expect(onBlocked).toHaveBeenCalledTimes(1);
  });

  it('a button that was off while the answer was on its way has the focus again (D6-SPEC-6)', async () => {
    const held = deferred<Awaited<ReturnType<CandidateApi['age']>>>();
    age.mockReturnValue(held.promise);
    const c = await open();
    await press('age.yes');
    focusFixup();
    expect(document.activeElement).toBe(document.body);
    await act(async () => held.resolve({ ok: false, code: 'network', status: 0 }));
    expect(document.activeElement).toBe(buttonByText(c, said('age.yes')));
  });

  it('two presses of "Yes" at once send one answer', async () => {
    const c = await open();
    const yes = buttonByText(c, said('age.yes')) as HTMLElement;
    const held = deferred<Awaited<ReturnType<CandidateApi['age']>>>();
    age.mockReturnValue(held.promise);

    await act(async () => {
      yes.click();
      yes.click();
    });
    expect(age).toHaveBeenCalledTimes(1);
  });

  it('a "Yes" that did not arrive can be sent again; the problem follows the language', async () => {
    age.mockResolvedValue({ ok: false, code: 'network', status: 0 });
    const c = await open();
    await press('age.yes');
    const alert = () => c.querySelector('[role="alert"]')?.textContent ?? '';
    expect(document.activeElement).toBe(buttonByText(c, said('age.yes')));
    expect(alert()).toContain('We could not reach the test service');
    await screen?.speak('hi');
    expect(alert()).toContain('हम टेस्ट सेवा तक नहीं पहुँच सके');
    expect(englishIn(c)).toEqual([]);
    age.mockResolvedValue({ ok: true, value: { ok: true } });
    await press('age.yes', 'hi');
    expect(onAdult).toHaveBeenCalledTimes(1);
  });
});
