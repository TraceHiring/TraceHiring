// @vitest-environment happy-dom
// AT-M3b-19, the app's half (B-26, W0-25, E23, E24): the full-screen reminder. At most three, counted here also while offline, only
// on a computer, only in a test that keeps full-screen exits, and never about the page's own way out.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { viewAt } from '../fixtures.test-helpers';
import { testCopy } from './copy';
import { createScreen, fakeClock, type Screen } from './screen.test-helpers';

const en = (key: keyof typeof testCopy) => testCopy[key].en;
let screen: Screen;
let full: Element | null;
const requestFullscreen = vi.fn(async () => undefined);
const nudge = () => screen.c.querySelector('[data-testid="nudge"]');
const fullscreen = (on: boolean) =>
  act(async () => {
    full = on ? document.documentElement : null;
    document.dispatchEvent(new Event('fullscreenchange'));
  });
const exit = async () => {
  await fullscreen(true);
  await fullscreen(false);
};
const told = () =>
  screen
    .events('nudge.shown', 'nudge.corrected')
    .map((e) => `${e.kind} ${'nudgeNo' in e ? String(e.nudgeNo) : ''}`);
/** A test that keeps full-screen exits says how many reminders there were. */
const view = (nudgesShown?: number) => ({
  ...viewAt(Date.now()),
  ...(nudgesShown === undefined ? {} : { nudgesShown }),
});
let computer: boolean;

beforeEach(() => {
  fakeClock();
  screen = createScreen();
  full = document.documentElement;
  computer = true;
  requestFullscreen.mockClear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: computer && query === '(pointer: fine)',
  }));
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => full });
  Object.defineProperty(document.documentElement, 'requestFullscreen', {
    configurable: true,
    value: requestFullscreen,
  });
});
afterEach(async () => {
  await screen.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'fullscreenElement');
  Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
});

describe('the reminder', () => {
  it('comes when full screen is left, offers the way back, and goes when it is taken', async () => {
    await screen.open(view(0));
    expect(nudge()).toBeNull();
    // Polite, because nothing is wrong. A region that comes together with its words may not be read out (M3B-REV-23).
    const region = screen.c.querySelector('[role="status"][data-says="nudge"]');
    expect(region?.textContent).toBe('');
    await fullscreen(false);
    expect(nudge()?.textContent).toContain(en('test.nudge.title'));
    expect(nudge()?.parentElement).toBe(region);
    await screen.press(en('test.fullscreen'));
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    await fullscreen(true);
    expect(nudge()).toBeNull();
    await screen.tick(2_000);
    expect(screen.events('nudge.shown')).toEqual([
      { kind: 'nudge.shown', nudgeNo: 1, key: 'fullscreen_exit' },
    ]);
    expect(told()).toEqual(['nudge.shown 1', 'nudge.corrected 1']);
  });

  it('can be put aside; coming back later still counts as coming back, once', async () => {
    await screen.open(view(0));
    await fullscreen(false);
    await screen.press(en('test.nudge.stay'));
    expect(nudge()).toBeNull();
    await exit();
    await screen.tick(2_000);
    expect(told()).toEqual(['nudge.shown 1', 'nudge.corrected 1', 'nudge.shown 2']);
  });

  it('one reminder is answered once, however often the browser tells of full screen', async () => {
    await screen.open(view(3));
    await exit(); // there is no fourth reminder
    await fullscreen(true);
    await screen.close();
    screen = createScreen();
    await screen.open(view(0));
    await fullscreen(false);
    await fullscreen(true);
    await fullscreen(true);
    await screen.tick(2_000);
    expect(told()).toEqual(['nudge.shown 1', 'nudge.corrected 1']);
  });

  it('is shown three times at most, also offline (E23, E24)', async () => {
    await screen.open(view(0));
    screen.up = false;
    await fullscreen(false);
    for (let k = 0; k < 4; k += 1) await exit();
    expect(nudge()).toBeNull();
    screen.up = true;
    await screen.tick(20_000);
    expect(told().filter((t) => t.startsWith('nudge.shown'))).toEqual([
      'nudge.shown 1',
      'nudge.shown 2',
      'nudge.shown 3',
    ]);
    // The signal itself is noted as before.
    expect(screen.events('signal')).toHaveLength(5);
  });

  it('goes on counting after a reload', async () => {
    await screen.open(view(2));
    await fullscreen(false);
    await exit();
    await screen.tick(2_000);
    expect(told()).toEqual(['nudge.shown 3', 'nudge.corrected 3']);
    expect(nudge()).toBeNull();
  });
});

describe('there is none', () => {
  const none = async () => {
    expect(nudge()).toBeNull();
    await screen.tick(2_000);
    expect(told()).toEqual([]);
  };

  it('in a test that keeps no full-screen exits (W0-25)', async () => {
    await screen.open(view());
    await fullscreen(false);
    await none();
  });

  it('on a phone', async () => {
    computer = false;
    await screen.open(view(0));
    await fullscreen(false);
    await none();
  });

  it('where full screen was never on', async () => {
    full = null;
    await screen.open(view(0));
    await fullscreen(false);
    await none();
  });

  it('when the candidate submits', async () => {
    await screen.open(view(0));
    await screen.press(en('test.submit'));
    await screen.press(en('test.confirm'));
    await fullscreen(false);
    await none();
  });
});

it('is worded as help: no fault, no warning, no count', () => {
  const texts = [en('test.nudge.title'), en('test.nudge.body'), en('test.nudge.stay')].join(' ');
  expect(texts).not.toMatch(/warn|must|not allowed|violat|record|\d/i);
});
