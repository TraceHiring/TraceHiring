// @vitest-environment happy-dom
// AT-M3b-24, B-5, B-12: the test screen in Hindi has no English word left but the questions, which keep their own language; a
// change of language changes what is already on the screen; and the extra time stands in the timer.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { click } from '../dom.test-helpers';
import {
  mcqSection,
  viewAt,
  viewV3At,
  voiceSection,
  writtenSection,
} from '../fixtures.test-helpers';
import { fakeMicrophone } from '../voice/fake-recorder.test-helpers';
import { testCopy } from './copy';
import { createScreen, fakeClock, type Screen } from './screen.test-helpers';

let screen: Screen;
beforeEach(() => {
  fakeClock();
  fakeMicrophone();
  screen = createScreen();
});
afterEach(async () => {
  await screen.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** What is written in Latin letters outside the test's own words (its title, its sections, its questions). */
const latin = () => {
  const own =
    /Synthetic (?:sectioned|aptitude) test|Section (?:one|two|three)|Synthetic \w+ question \d|Option (?:alpha|beta|gamma)/g;
  return (screen.c.textContent ?? '').replace(own, '').match(/[A-Za-z]{2,}/g) ?? [];
};
const hi = (key: keyof typeof testCopy) => testCopy[key].hi;

it('every state of the screen in Hindi', async () => {
  const sections = [mcqSection(), writtenSection({ pasteRule: 'allowed_logged' }), voiceSection()];
  const view = { ...viewV3At(Date.now(), { sections }), extraTimeSeconds: 480 };
  await screen.open(view, {}, 'hi');
  expect(screen.c.textContent).toContain('समय');
  expect(latin()).toEqual([]);
  for (const key of ['test.notes.open', 'test.diary.open', 'test.finishSection'] as const)
    await screen.press(hi(key));
  expect(latin()).toEqual([]);
  await screen.press(hi('test.diary.stepped_away'));
  await screen.press(hi('test.finishCancel'));
  expect(latin()).toEqual([]);
  // The written and the spoken question.
  for (const label of ['3', '5']) {
    const button = [...screen.c.querySelectorAll<HTMLButtonElement>('nav button')].find(
      (b) => b.querySelector('[aria-hidden]')?.textContent === label,
    );
    await click(button as HTMLElement);
    await screen.tick();
    expect(latin()).toEqual([]);
  }
  await screen.press(hi('test.submit'));
  expect(latin()).toEqual([]);
  screen.up = false;
  await screen.press(hi('test.confirm'));
  await screen.tick(3_000);
  expect(screen.c.textContent).toContain(hi('test.submitOffline'));
  expect(latin()).toEqual([]);
  await screen.tick(130_000);
  expect(screen.c.textContent).toContain(hi('test.paused'));
  expect(latin()).toEqual([]);
});

it('a change of language changes the lines that are already there', async () => {
  await screen.open(viewAt(Date.now()));
  await screen.tick(3_000);
  screen.up = false;
  await screen.tick(12_000);
  const status = () => screen.c.querySelector('[role="status"]')?.textContent;
  expect(status()).toBe(testCopy['test.offline'].en);
  await screen.change({}, 'hi');
  expect(status()).toBe(testCopy['test.offline'].hi);
});

it('the question and its options carry the language they are written in', async () => {
  await screen.open({ ...viewAt(Date.now()), language: 'en' }, {}, 'hi');
  const spoken = [...screen.c.querySelectorAll('[lang]')].map((el) => el.textContent);
  expect(spoken).toHaveLength(4); // the prompt and its three options
  await screen.close();
  await screen.open(viewAt(Date.now()));
  expect(screen.c.querySelectorAll('[lang]')).toHaveLength(0); // nobody knows: left out
});

it('extra time stands beside the time that is left; without any, nothing does (B-12)', async () => {
  await screen.open({ ...viewAt(Date.now()), extraTimeSeconds: 480 });
  expect(screen.c.textContent).toContain('Your test time includes 8 minutes of extra time.');
  await screen.close();
  await screen.open({ ...viewAt(Date.now()), extraTimeSeconds: 0 });
  expect(screen.c.textContent).not.toContain('extra time');
});
