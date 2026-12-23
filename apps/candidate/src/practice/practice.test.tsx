// @vitest-environment happy-dom
// AT-M3b-10 (B-2, Q36, Q51, Q52): the practice test shows the real components, lists live what a real test would note, and counts,
// sends and stores nothing. No camera and no microphone, whatever is pressed. The file is the one that is served.
import { act, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import file from '../../public/practice/practice-v1.json';
import { buttonByText, click, h1Text, mount, typeInto, type Mounted } from '../dom.test-helpers';
import { commonCopy } from '../i18n/common';
import type { Language } from '../i18n/define';
import { LanguageContext } from '../i18n/language';
import { testCopy } from '../test/copy';
import { voiceCopy } from '../voice/copy';
import { fakeMicrophone, type FakeMicrophone } from '../voice/fake-recorder.test-helpers';
import { practiceCopy } from './copy';
import Practice from './Practice';
import { questionsOf } from './questions';

let app: Mounted | undefined;
let mic: FakeMicrophone;
let left: number;
let startsAt = Date.now();
const fetched = vi.fn();
const stored = vi.fn();
const c = () => app?.container as HTMLElement;
const tick = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const press = async (label: string) => {
  const button = buttonByText(c(), label);
  if (button === undefined || button.disabled) throw new Error(`no button "${label}"`);
  await click(button);
  await tick();
};
const next = () => press(practiceCopy['practice.next'].en);
const show = async (load: () => Promise<unknown> = async () => file, language: Language = 'en') => {
  app = await mount(
    <StrictMode>
      <LanguageContext value={{ language, choose: () => undefined }}>
        <Practice load={load} onLeave={() => (left += 1)} />
      </LanguageContext>
    </StrictMode>,
  );
  await tick();
};
const log = () => [...c().querySelectorAll('[role="log"] li')].map((li) => li.textContent);

beforeEach(() => {
  startsAt += 86_400_000;
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
    now: startsAt,
  });
  mic = fakeMicrophone();
  left = 0;
  vi.stubGlobal('fetch', fetched);
  vi.stubGlobal('indexedDB', { open: stored });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(stored);
});
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  // In no test of this file, whatever it did.
  expect(mic.getUserMedia).not.toHaveBeenCalled();
  expect(mic.recorders).toHaveLength(0);
  expect(fetched).not.toHaveBeenCalled();
  expect(stored).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the three questions', () => {
  it('are answered with the controls of the real test, and an answer stays while the page is open', async () => {
    await show();
    expect(h1Text(c())).toBe('Practice test');
    expect(c().textContent).toContain('Practice: nothing is saved or sent.');
    // One answer to choose.
    const options = () => [
      ...c().querySelectorAll<HTMLInputElement>('fieldset input[type="radio"]'),
    ];
    expect(options()).toHaveLength(3);
    await click(options()[1] as HTMLElement);
    expect(options()[1]?.checked).toBe(true);
    expect(buttonByText(c(), testCopy['test.clearChoice'].en)?.disabled).toBe(false);
    // One to write.
    await next();
    const box = c().querySelector('textarea') as HTMLTextAreaElement;
    await typeInto(box, 'By bus');
    expect(c().textContent).toContain('6 of 500 characters');
    // One to speak, with its real countdown.
    await next();
    expect(c().querySelector('[data-testid="voice-clock"]')?.textContent).toBe('Get ready: 0:20');
    expect(c().textContent).toContain(voiceCopy['voice.practice.note'].en);
    expect(buttonByText(c(), practiceCopy['practice.next'].en)?.disabled).toBe(true);
    await press(practiceCopy['practice.previous'].en);
    expect(c().querySelector('textarea')?.value).toBe('By bus');
  });

  it('the spoken one opens no microphone: not at zero, not on "I’m ready"', async () => {
    await show();
    await next();
    await next();
    await tick(20_000);
    expect(c().textContent).toContain('In the test, the recording would start now.');
    await press(voiceCopy['voice.practice.again'].en);
    expect(c().querySelector('[data-testid="voice-clock"]')?.textContent).toBe('Get ready: 0:20');
    await press(voiceCopy['voice.prep.ready'].en);
    expect(c().textContent).toContain('In the test, the recording would start now.');
  });
});

it.each(['en', 'hi'] as const)(
  'a question carries the language it is shown in (%s), so it is read out in that language',
  async (language) => {
    await show(async () => file, language);
    const marked = () => [...c().querySelectorAll('[lang]')];
    expect(marked().map((el) => el.textContent)).toEqual([
      file.items[0]?.prompt[language],
      ...(file.items[0]?.options ?? []).map(({ label }) => label[language]),
    ]);
    expect(marked().every((el) => el.getAttribute('lang') === language)).toBe(true);
    await press(practiceCopy['practice.next'][language]);
    expect(marked().map((el) => el.textContent)).toEqual([file.items[1]?.prompt[language]]);
  },
);

describe('what the real test would note', () => {
  it('depends on the test: the panel promises of no moment that every test notes it', async () => {
    await show();
    const about = practiceCopy['practice.panel.about'];
    expect(c().textContent).toContain(about.en);
    expect(about.en).toMatch(/depends on the test/);
    expect(about.en).not.toMatch(/in a real test these moments are noted/i);
  });

  it('appears as it happens: a paste, a drop, time in another tab, full screen', async () => {
    await show();
    expect(c().textContent).toContain('Nothing noted yet.');
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { getData: () => 'some text' } });
    await act(async () => void document.body.dispatchEvent(paste));
    expect(paste.defaultPrevented).toBe(true);
    expect(log()[0]).toContain('You pasted text (9 characters).');
    // What was pasted is nowhere on the page.
    expect(c().textContent).not.toContain('some text');

    let hidden = true;
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() =>
      hidden ? 'hidden' : 'visible',
    );
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    await tick(12_000);
    hidden = false;
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    expect(log()[0]).toBe('You were away from this tab for 12 seconds.');

    let full: Element | null = document.documentElement;
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => full });
    await act(async () => void document.dispatchEvent(new Event('fullscreenchange')));
    full = null;
    await act(async () => void document.dispatchEvent(new Event('fullscreenchange')));
    Reflect.deleteProperty(document, 'fullscreenElement');
    expect(log()[0]).toBe('You left full screen.');
    expect(log()).toHaveLength(3);
    expect(c().textContent).toContain(practiceCopy['practice.panel.voice'].en);
  });
});

describe('the file', () => {
  it('that is served is one of ours, in both languages', () => {
    expect(questionsOf(file)?.map((q) => q.kind)).toEqual(['mcq', 'written', 'voice']);
  });

  it.each([
    ['nothing', null],
    ['a page instead of the file', '<!doctype html>'],
    ['no questions', { items: [] }],
    ['a question of another kind', { items: [{ kind: 'video', prompt: { en: 'a', hi: 'b' } }] }],
    ['one language only', { items: [{ kind: 'written', prompt: { en: 'a' }, maxChars: 5 }] }],
    ['times out of range', { items: [{ ...file.items[2], prepSeconds: 999 }] }],
  ])('%s: said, tried again on the button, and "Back" works', async (_name, bad) => {
    let now: unknown = bad;
    await show(async () => now);
    expect(c().querySelector('[role="alert"]')?.textContent).toContain(
      practiceCopy['practice.unavailable'].en,
    );
    now = file;
    await press(commonCopy['common.retry'].en);
    expect(c().querySelector('fieldset')).not.toBeNull();
    await press(commonCopy['common.back'].en);
    expect(left).toBe(1);
  });
});

it('in Hindi no English word is left, the questions included (AT-M3b-24)', async () => {
  await show(async () => file, 'hi');
  const latin = () => c().textContent?.match(/[A-Za-z]{2,}/g) ?? [];
  expect(latin()).toEqual([]);
  for (const label of [practiceCopy['practice.next'].hi, practiceCopy['practice.next'].hi]) {
    await press(label);
    expect(latin()).toEqual([]);
  }
  expect(c().textContent).toContain('चाय'); // the question itself
  await tick(20_000);
  expect(latin()).toEqual([]);
});
