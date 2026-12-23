// The practice test in a real Chromium (specs/m3b-candidate-experience.md AT-M3b-10, B-2, §4.3): before any code it shows the three
// kinds of question, asks nobody but the app's own origin for files, keeps nothing on the device and opens no camera and no
// microphone. It is there for somebody under 18 as well (Q37).
// Skipped unless E2E_LOCAL=1. Synthetic data only; no failure message holds a token, link or code.
import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { CandidateUi } from '../support/candidate-ui.js';
import { env } from '../support/http.js';
import { M3aRun } from '../support/m3a.js';
import { VOICE_COPY, voiceItem, watchDevices } from '../support/m3b-voice.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');
test.describe.configure({ mode: 'serial' });
// Words from elsewhere come over the clipboard, which a page may fill only when it is allowed to. The list names all that is
// allowed, so the camera of the start photo is in it: nothing in practice asks for one (`watchDevices`).
test.use({ permissions: ['camera', 'clipboard-read', 'clipboard-write'] });

const RUN = randomBytes(4).toString('hex');
let run: M3aRun;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3B_PRACTICE', `E2E M3b practice ${RUN}`, {
    ...{ mcq: 1, written: 1, durationMinutes: 30 },
  });
});
test.afterAll(() => run?.close());

/** Everything this origin keeps in the browser: names and sizes, never a value. */
const kept = (page: Page) =>
  page.evaluate(async () => ({
    local: Object.keys(localStorage).sort(),
    session: Object.keys(sessionStorage).sort(),
    databases: (await indexedDB.databases()).map((d) => d.name).sort(),
    caches: await caches.keys(),
    cookies: document.cookie.length,
  }));

/** Every question of the practice test, with the moments that a test would note. */
const practise = async (ui: CandidateUi): Promise<void> => {
  const { page } = ui;
  await ui.button('Try a practice test').click();
  await expect(ui.heading('Practice test')).toBeVisible();
  const at = (n: number) =>
    page.getByRole('heading', { level: 2, name: `Practice question ${n} of 3`, exact: true });
  await expect(at(1)).toBeVisible();
  await expect(
    page.getByText('Practice: nothing is saved or sent.', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Nothing noted yet.', { exact: true })).toBeVisible();
  const choice = ui.option('5:30 in the evening');
  await choice.check();
  await expect(choice).toBeChecked();

  await ui.button('Next question').click();
  await expect(at(2)).toBeVisible();
  const box = page.getByLabel('Your answer');
  await box.pressSequentially('I ask on the way.');
  // Their own words, copied here: no moment that a test notes (plan §6). Then words from elsewhere.
  await box.press('Control+A');
  await box.press('Control+C');
  await box.press('End');
  await box.press('Control+V');
  await page.evaluate(() => navigator.clipboard.writeText('Words from elsewhere'));
  await box.press('Control+V');
  await expect(page.getByRole('log').getByRole('listitem')).toHaveText([
    /^You pasted text \(20 characters\)\./,
  ]);
  await expect(box).toHaveValue('I ask on the way.');

  await ui.button('Next question').click();
  await expect(at(3)).toBeVisible();
  await expect(voiceItem(page)).toHaveAttribute('data-phase', 'prep');
  await expect(page.getByText(/^Get ready: 0:\d\d$/)).toBeVisible();
  await expect(page.getByText(/^In this practice the microphone stays off\./)).toBeVisible();
  await ui.button(VOICE_COPY.ready).click();
  await expect(page.getByText(/^In the test, the recording would start now\./)).toBeVisible();
};

/** `visit` made no request but for the app's own files, stored nothing and touched no device. */
const expectNothingLeft = async (
  ui: CandidateUi,
  calls: readonly unknown[],
  visit: () => Promise<void>,
): Promise<void> => {
  const before = await kept(ui.page);
  const from = ui.net.seen.length;
  await visit();
  const app = new URL(env('E2E_CANDIDATE_URL')).origin;
  const asked = ui.net.seen.slice(from);
  const other = asked.filter(
    (r) =>
      r.origin !== app ||
      r.method !== 'GET' ||
      r.body !== null ||
      new URL(r.url).search !== '' ||
      !/^\/(practice\/practice-v1\.json|assets\/[\w.-]+)$/.test(r.path),
  );
  expect(other.map((r) => `${r.method} ${r.path}`)).toEqual([]);
  // The watch works: the questions came over the network.
  expect(asked.map((r) => r.path)).toContain('/practice/practice-v1.json');
  expect(ui.net.sockets).toEqual([]);
  expect(await kept(ui.page)).toEqual(before);
  expect(calls).toEqual([]);
};

test('practice before the code sends nothing, keeps nothing and opens no device', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const invitation = await run.invite(`practice-${RUN}`);
  const calls = await watchDevices(page);
  const ui = await run.candidate(page);
  await ui.openLink(invitation.token, run.test.name);
  await expectNothingLeft(ui, calls, async () => {
    await practise(ui);
    await ui.button('Back').click();
    await expect(ui.heading('Confirm it is you')).toBeVisible();
  });
  // Nothing of it counts: the first visit goes on as ever, to a test without an answer in it.
  await run.enterFromCode(ui, invitation);
  await expect(ui.option('The correct option')).not.toBeChecked();
  await ui.button('Next question').click();
  await expect(page.getByLabel('Your answer')).toHaveValue('');
});

test('somebody under 18 can still practise, with the same nothing (Q37)', async ({ page }) => {
  test.setTimeout(120_000);
  const invitation = await run.invite(`minor-${RUN}`);
  const calls = await watchDevices(page);
  const ui = await run.candidate(page);
  await ui.openLink(invitation.token, run.test.name);
  await run.codeOnly(ui, invitation);
  await ui.declareMinor();
  await expectNothingLeft(ui, calls, async () => {
    await practise(ui);
    await ui.button('Back').click();
    await expect(ui.heading('You can’t take this test')).toBeVisible();
  });
});
