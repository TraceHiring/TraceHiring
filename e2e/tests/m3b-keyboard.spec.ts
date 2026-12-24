// The whole way with the keyboard alone (specs/m3b-candidate-experience.md AT-M3b-07, B-33, the keyboard map of §4.6) in a real
// Chromium against the local stack: from the link to the status page, with an accommodation, extra time, a spoken answer, the
// notes, the diary, help and the withdrawal dialog (in Hindi). At every stop of the focus: it can be seen, nothing lies over it,
// and it goes down the page. After every key that changes the page the focus is somewhere on it. What is wrong is collected
// over the whole way, so one run names all of it.
// Skipped unless E2E_LOCAL=1. Synthetic data only; no failure message holds a token, link or code.
import { randomBytes } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { sleep } from '../support/http.js';
import { M3aRun } from '../support/m3a.js';
import { publishSpoken, type SpokenShape } from '../support/m3b.js';
import { dialogOf, SCREEN_COPY } from '../support/m3b-screens.js';
import { STANDARD, voiceItem } from '../support/m3b-voice.js';
import { inLanguage, SAY } from '../support/m3b-walk.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');

const RUN = randomBytes(4).toString('hex');
const SHAPE: SpokenShape = {
  ...{ mcq: 1, written: 1, voice: 1, durationMinutes: 30 },
  ...{ prepSeconds: 120, maxAnswerSeconds: 200, settings: STANDARD },
};
/** More stops than any screen has: the focus does not get to where it should, or it is caught. */
const STOPS_MAX = 60;

interface Stop {
  /** What has the focus, in a few words. */
  what: string;
  /** It is the page itself: the focus is nowhere. */
  nowhere: boolean;
  problems: string[];
  /** On the page, not in the window. */
  top: number;
  bottom: number;
}

/** What has the focus now, and what is wrong with it. */
const stopNow = (page: Page): Promise<Stop> =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (el === null || el === document.body || el === document.documentElement)
      return { what: 'nothing', nowhere: true, problems: [], top: 0, bottom: 0 };
    const name = el.getAttribute('aria-label') ?? (el as HTMLElement).innerText;
    const labels = [...((el as HTMLInputElement).labels ?? [])].map((l) => l.innerText).join(' ');
    const what = `${el.tagName.toLowerCase()} "${(name || labels).trim().slice(0, 60)}"`;
    const problems: string[] = [];
    const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(el);
    const outlined = outlineStyle !== 'none' && Number.parseFloat(outlineWidth) >= 1;
    if (!outlined && boxShadow === 'none') problems.push('the focus cannot be seen');
    const box = el.getClientRects()[0];
    if (box === undefined || box.width < 1 || box.height < 1) problems.push('it has no size');
    else {
      const over = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (over === null) problems.push('its middle is outside the window');
      else if (!el.contains(over)) problems.push(`${over.tagName.toLowerCase()} lies over it`);
    }
    return {
      ...{ what, nowhere: false, problems },
      top: (box?.top ?? 0) + scrollY,
      bottom: (box?.bottom ?? 0) + scrollY,
    };
  });

/** A keyboard and nothing else, with what it found. */
const keyboardOn = (page: Page) => {
  const found: string[] = [];
  let where = '';
  const note = (stop: Stop) => {
    for (const problem of stop.problems) found.push(`${where}: ${stop.what}: ${problem}`);
  };
  /** The key does its work, and the focus is on something soon after: a button waits for its answer without the focus. */
  const press = async (key: string): Promise<void> => {
    const { what } = await stopNow(page);
    await page.keyboard.press(key);
    const somewhere = expect.poll(async () => (await stopNow(page)).nowhere, { timeout: 5_000 });
    await somewhere
      .toBe(false)
      .catch(() => found.push(`${where}: ${key} on ${what}: the focus is gone`));
  };
  const go = async (to: Locator, key: 'Tab' | 'Shift+Tab'): Promise<void> => {
    await expect(to).toBeVisible();
    let before = await stopNow(page);
    for (let n = 0; n < STOPS_MAX; n += 1) {
      await page.keyboard.press(key);
      const stop = await stopNow(page);
      if (!stop.nowhere) {
        note(stop);
        const jumps = key === 'Tab' ? stop.bottom <= before.top : stop.top >= before.bottom;
        if (jumps && !before.nowhere)
          found.push(`${where}: ${key} goes from ${before.what} against the order to ${stop.what}`);
      }
      if (await to.evaluate((el) => el === document.activeElement)) return;
      before = stop;
    }
    throw new Error(`${where}: ${STOPS_MAX} times ${key} did not reach it`);
  };
  return {
    found,
    /** Names the screen for what is found from here on. */
    at(screen: string) {
      where = screen;
    },
    press,
    to: (to: Locator) => go(to, 'Tab'),
    backTo: (to: Locator) => go(to, 'Shift+Tab'),
    async toAndPress(to: Locator, key: 'Enter' | 'Space' = 'Enter') {
      await go(to, 'Tab');
      await press(key);
    },
    /** The focus was put here by the page itself. */
    async isOn(what: Locator) {
      await expect(what).toBeFocused();
      if (await what.evaluate((el) => el.matches('button, input, textarea, a')))
        note(await stopNow(page));
    },
  };
};

/** Key by key, but not through Playwright's keyboard: its steps would name the keys of a code in the report (SEC-W5-4). */
const typeCode = async (page: Page, code: string): Promise<void> => {
  const cdp = await page.context().newCDPSession(page);
  for (const digit of code) {
    const key = { key: digit, code: `Digit${digit}`, windowsVirtualKeyCode: digit.charCodeAt(0) };
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: digit, ...key });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
  }
  await cdp.detach();
};

let run: M3aRun;
test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3B_KEYBOARD', `E2E M3b keys ${RUN}`, SHAPE, publishSpoken(SHAPE));
});
test.afterAll(() => run?.close());

test('the whole way needs only a keyboard, and the focus is never lost, hidden or caught (AT-M3b-07)', async ({
  page,
}) => {
  test.setTimeout(360_000);
  const invitation = await run.invite(`keys-${RUN}`);
  const ui = await run.candidate(page);
  const keys = keyboardOn(page);
  const en = inLanguage(page, 'en');
  const hi = inLanguage(page, 'hi');
  await page.addInitScript(() => {
    addEventListener(
      'pointerdown',
      () => {
        document.documentElement.dataset['e2ePointer'] = 'used';
      },
      true,
    );
  });

  const login = async (): Promise<void> => {
    const code = await run.codeFor(invitation, async () => {
      await keys.toAndPress(en.button('sendCode'));
      await keys.isOn(en.field('code'));
    });
    await expect(en.field('code')).toHaveAttribute('autocomplete', 'one-time-code');
    await typeCode(page, code);
    await keys.press('Enter');
  };

  await test.step('from the link to the consent', async () => {
    keys.at('invitation');
    await ui.openLink(invitation.token, run.test.name);
    await keys.isOn(ui.heading('Confirm it is you'));
    await login();
    keys.at('age');
    await keys.isOn(ui.heading('Your age'));
    await keys.toAndPress(en.button('yes'));
    keys.at('notice');
    await keys.isOn(ui.heading('Before you start: exactly what is recorded'));
    await keys.toAndPress(en.button('readFull'));
    await expect(page.getByText('This test is only for people aged 18 or over.')).toBeVisible();
    await keys.toAndPress(en.field('agree'), 'Space');
    await keys.toAndPress(en.button('agreeAndGo'));
  });
  const codeAt = Date.now();

  await test.step('from the consent to the start', async () => {
    keys.at('device check');
    await keys.isOn(ui.heading('Check your device'));
    await keys.toAndPress(en.button('startCheck'));
    await expect(page.getByText(/^The microphone works: we heard a sound\./)).toBeVisible({
      timeout: 30_000,
    });
    await keys.toAndPress(en.button('continue'));
    keys.at('rules');
    await keys.isOn(ui.heading('Test rules'));
    await keys.toAndPress(en.field('rulesRead'), 'Space');
    await keys.toAndPress(page.getByLabel('I use an input aid', { exact: true }), 'Space');
    await keys.to(en.field('noExtra'));
    await keys.press('ArrowDown');
    await expect(page.getByLabel('25 % extra time', { exact: true })).toBeChecked();
    await keys.toAndPress(en.button('continue'));
    keys.at('start photo');
    await keys.isOn(ui.heading('Start photo'));
    await keys.toAndPress(en.button('cameraOn'));
    await expect(en.button('takePhoto')).toBeVisible();
    await keys.toAndPress(en.button('takePhoto'));
    await expect(en.button('usePhoto')).toBeEnabled({ timeout: 30_000 });
    await keys.toAndPress(en.button('usePhoto'));
    await keys.isOn(ui.heading('Ready to start'));
    await keys.toAndPress(en.button('start'));
  });

  await test.step('the questions', async () => {
    keys.at('choice question');
    await expect(ui.question(1, run.items)).toBeVisible();
    const skip = page.getByRole('button', { name: 'Skip to the question', exact: true });
    await keys.backTo(skip);
    await keys.press('Enter');
    await keys.isOn(ui.question(1, run.items));
    await keys.toAndPress(ui.option('The correct option'), 'Space');
    await expect(ui.option('The correct option')).toBeChecked();
    await keys.press('ArrowDown');
    await expect(ui.option('A wrong option')).toBeChecked();
    await keys.backTo(en.button('finish'));
    await keys.press('Enter');
    await expect(page.getByRole('heading', { name: 'Finish this section?' })).toBeVisible();
    await keys.toAndPress(en.button('finishNo'));
    await keys.isOn(en.button('finish'));
    await keys.press('Enter');
    await keys.toAndPress(en.button('finishYes'));

    keys.at('written question');
    await keys.isOn(ui.question(2, run.items));
    await keys.backTo(skip);
    await keys.press('Enter');
    await keys.to(en.field('answer'));
    await page.keyboard.type('A queue with a retry.');
    await expect(en.field('answer')).toHaveValue('A queue with a retry.');
    // M3B-REV-5: in a small window the time stays in view while the answer is written, and what has the focus is not behind it,
    // on the way down and back up again.
    keys.at('written question, small window');
    // The test is in full screen, where Playwright cannot resize the window: only what the page sees gets smaller.
    const cdp = await page.context().newCDPSession(page);
    const small = { width: 320, height: 320, deviceScaleFactor: 1, mobile: false };
    await cdp.send('Emulation.setDeviceMetricsOverride', small);
    const timer = page.getByTestId('timer');
    await expect(timer).toBeInViewport({ ratio: 1 });
    await keys.to(en.button('submit'));
    await expect(timer).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('heading', { level: 1 })).not.toBeInViewport();
    await keys.backTo(en.button('finish'));
    await expect(timer).toBeInViewport({ ratio: 1 });
    await keys.to(en.field('answer'));
    const size = page.viewportSize() ?? { width: 1280, height: 720 };
    await cdp.send('Emulation.setDeviceMetricsOverride', { ...small, ...size });
    await cdp.detach();
    keys.at('written question');
    // Tab leaves the text and writes nothing into it.
    await keys.toAndPress(en.button('next'));
    await expect(ui.question(3, run.items)).toBeVisible();

    keys.at('spoken question');
    await keys.isOn(ui.question(3, run.items));
    await keys.toAndPress(en.button('ready'));
    await expect(voiceItem(page)).toHaveAttribute('data-phase', 'recording');
    await keys.isOn(en.button('stop'));
    // Something has to be said.
    await sleep(4_000);
    await keys.press('Enter');
    await expect(voiceItem(page).getByText('Saved', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
  });

  await test.step('the notes and the diary', async () => {
    keys.at('notes');
    await keys.toAndPress(en.button('notes'));
    await keys.isOn(en.button('closeNotes'));
    await keys.to(page.getByLabel('Your notes', { exact: true }));
    await page.keyboard.type('Only for me.');
    await keys.backTo(en.button('closeNotes'));
    await keys.press('Enter');
    await keys.isOn(en.button('notes'));
    keys.at('diary');
    await keys.toAndPress(en.button('diary'));
    await keys.toAndPress(en.button('steppedAway'));
    await keys.isOn(en.button('diary'));
  });

  await test.step('help and the withdrawal dialog, in Hindi', async () => {
    keys.at('help, in Hindi');
    await keys.backTo(page.getByRole('button', { name: 'हिन्दी', exact: true }));
    await keys.press('Enter');
    await keys.toAndPress(hi.button('help'));
    await keys.isOn(page.getByRole('heading', { level: 2, name: SAY.help.hi, exact: true }));
    await keys.press('Escape');
    await keys.isOn(hi.button('help'));
    await keys.press('Enter');
    await keys.toAndPress(hi.button('withdraw'));
    keys.at('withdrawal dialog, in Hindi');
    const dialog = page.getByRole('dialog');
    const inside = () => dialog.evaluate((el) => el.contains(document.activeElement));
    await keys.isOn(hi.button('cancel'));
    // Nothing behind it can be reached, in either direction, before and after the box is ticked.
    for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab'] as const) {
      await page.keyboard.press(key);
      expect(await inside(), key).toBe(true);
    }
    await keys.backTo(hi.field('understood'));
    await keys.press('Space');
    const stops = new Set<string>();
    for (let n = 0; n < 6; n += 1) {
      await page.keyboard.press('Tab');
      expect(await inside()).toBe(true);
      stops.add((await stopNow(page)).what);
    }
    expect(stops.size).toBe(3);
    await keys.press('Escape');
    await expect(dialog).toHaveCount(0);
    await keys.isOn(hi.button('withdraw'));
    await keys.press('Enter');
    await keys.isOn(hi.button('cancel'));
    await keys.press('Enter');
    await expect(dialog).toHaveCount(0);
    await keys.isOn(hi.button('withdraw'));
    await keys.press('Escape');
    await keys.isOn(hi.button('help'));
    keys.at('help');
    await keys.backTo(page.getByRole('button', { name: 'English', exact: true }));
    await keys.press('Enter');
  });

  await test.step('the submit and the receipt', async () => {
    keys.at('submit');
    await keys.toAndPress(en.button('submit'));
    const question = page.getByRole('heading', { name: 'Submit your test?' });
    await expect(question).toBeVisible();
    await keys.toAndPress(en.button('keepWorking'));
    await expect(question).toHaveCount(0);
    await keys.toAndPress(en.button('submit'));
    await expect(question).toBeVisible();
    await keys.toAndPress(en.button('submitYes'));
    keys.at('receipt');
    await expect(ui.heading('Your test is submitted')).toBeVisible({ timeout: 30_000 });
    await keys.isOn(ui.heading('Your test is submitted'));
    await keys.toAndPress(en.button('status'));
  });

  await test.step('the status page', async () => {
    keys.at('status page');
    await keys.isOn(ui.heading(SCREEN_COPY.statusTitle));
    await sleep(Math.max(0, codeAt + 31_000 - Date.now()));
    await login();
    await expect(page.getByRole('term').first()).toBeVisible();
    await keys.isOn(ui.heading(SCREEN_COPY.statusTitle));
    await keys.toAndPress(en.button('withdraw'));
    await expect(dialogOf(page)).toBeVisible();
    await keys.press('Escape');
    await keys.isOn(en.button('withdraw'));
    await keys.backTo(en.button('back'));
    await keys.press('Enter');
    await keys.isOn(ui.heading('Your test is submitted'));
  });

  expect(await page.evaluate(() => document.documentElement.dataset['e2ePointer'])).toBe(undefined);
  expect(keys.found).toEqual([]);
});
