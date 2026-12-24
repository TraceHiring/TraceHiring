// No camera and no microphone before a consent record exists (specs/m3b-candidate-experience.md AT-M3b-02, B-22, Q36), seen from
// inside a real Chromium: every way to a device is watched over every document of the page. And the other end of it: every
// track is off when the candidate withdraws or another device takes the test over (the receipt and the hold screen are in
// m3b-voice-upload.spec.ts and m3b-voice-hold.spec.ts).
// Skipped unless E2E_LOCAL=1. Synthetic data only; no failure message holds a token, link or code.
import { randomBytes } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { cameraRecord } from '../support/candidate-ui.js';
import { readDb } from '../support/db.js';
import { env, sleep } from '../support/http.js';
import { M3A_COPY, M3aRun } from '../support/m3a.js';
import { publishSpoken, type SpokenShape } from '../support/m3b.js';
import { dialogOf, SCREEN_COPY } from '../support/m3b-screens.js';
import {
  beginRecording,
  expectAllTracksOff,
  recordUntil,
  runDeviceCheck,
  STANDARD,
  storedKeys,
  takenPieces,
  VOICE_COPY,
  watchDevices,
  watchVoice,
  withdrawHere,
} from '../support/m3b-voice.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');
test.describe.configure({ mode: 'serial' });

const RUN = randomBytes(4).toString('hex');
const SHAPE: SpokenShape = {
  ...{ mcq: 0, written: 0, voice: 1, durationMinutes: 30 },
  ...{ prepSeconds: 30, maxAnswerSeconds: 200, settings: STANDARD },
};
let run: M3aRun;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3B_CONSENT_GATE', `E2E M3b gate ${RUN}`, SHAPE, publishSpoken(SHAPE));
});
test.afterAll(() => run?.close());

/** The granted consents of an invitation: the hash of the text that was agreed to. */
const consentsOf = (invitationId: string): string[] =>
  readDb(
    `select rendered_sha256 from public.consents where invitation_id = :'inv' and event = 'granted';`,
    { inv: invitationId },
    'reading the consent',
  );
/** Runs `use` on a page in a browser context of its own, another device to the app. */
const onDevice = async (browser: Browser, use: (page: Page) => Promise<void>): Promise<void> => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  try {
    await use(await context.newPage());
  } finally {
    await context.close();
  }
};

test('from the link to the consent nothing asks for a device, practice included', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const invitation = await run.invite(`first-${RUN}`);
  const calls = await watchDevices(page);
  const ui = await run.candidate(page);
  await ui.openLink(invitation.token, run.test.name);

  await ui.button('Try a practice test').click();
  await expect(page.getByLabel('5:30 in the evening')).toBeVisible();
  await ui.button('Next question').click();
  await page.getByLabel('Your answer').fill('I look at a map first.');
  await ui.button('Next question').click();
  await ui.button(VOICE_COPY.ready).click();
  await expect(page.getByText(/^In the test, the recording would start now\./)).toBeVisible();
  await ui.button('Back').click();

  await run.codeOnly(ui, invitation);
  const notice = await ui.declareAdult();
  expect(calls).toEqual([]);
  expect(consentsOf(invitation.invitationId)).toEqual([]);
  await ui.consent(notice);
  // The record is there while nothing has been asked for yet.
  expect(consentsOf(invitation.invitationId)).toEqual([notice.renderedSha256]);
  expect(calls).toEqual([]);

  await runDeviceCheck(ui);
  await ui.button('Play it back').click();
  await expect.poll(() => calls.some((c) => c.what === 'AudioContext')).toBe(true);
  const answeredAt = ui.net.state.consentResponseAt;
  if (answeredAt === null) throw new Error('no answer to the consent');
  expect(Math.min(...calls.map((c) => c.at))).toBeGreaterThanOrEqual(answeredAt);
  const kinds = (await cameraRecord(page)).tracks.map((t) => t.kind);
  expect(kinds.sort()).toEqual(['audio', 'video']);
  await ui.button('Continue').click();
  await expect(ui.heading('Test rules')).toBeVisible();
  await expectAllTracksOff(page);

  // The watch sees each of the ways (the app does not take these two today).
  await page.evaluate(async () => {
    await navigator.mediaDevices.enumerateDevices();
    await navigator.permissions.query({ name: 'microphone' });
  });
  const seen = new Set(calls.map((c) => c.what));
  expect([...seen].sort()).toEqual([
    'AudioContext',
    'MediaRecorder',
    'OfflineAudioContext',
    'enumerateDevices',
    'getUserMedia',
    'isTypeSupported',
    'query',
  ]);
});

test('who does not agree is asked for no device', async ({ page }) => {
  test.setTimeout(120_000);
  const invitation = await run.invite(`declined-${RUN}`);
  const calls = await watchDevices(page);
  const ui = await run.candidate(page);
  await ui.openLink(invitation.token, run.test.name);
  await run.codeOnly(ui, invitation);
  await ui.declareAdult();
  await ui.button('Agree and continue').click();
  await expect(page.getByText('Tick the box to agree before you continue.')).toBeVisible();
  await expect(ui.heading('Check your device')).toHaveCount(0);
  await page.reload();
  await expect(ui.heading('This link cannot be used')).toBeVisible();
  expect(ui.net.state.consentRequests).toBe(0);
  expect(consentsOf(invitation.invitationId)).toEqual([]);
  expect(calls).toEqual([]);
});

test('a withdrawal and another device turn the microphone off in the middle of a recording', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const withdraws = () =>
    onDevice(browser, async (page) => {
      const invitation = await run.invite(`withdraws-${RUN}`);
      const ui = await run.candidate(page);
      const watch = watchVoice(page);
      const { view } = await run.enter(ui, invitation);
      await beginRecording(ui);
      await recordUntil(ui, 6);
      await withdrawHere(ui);
      const withdrawnAt = Date.now();
      await expectAllTracksOff(page);
      // Longer than a piece takes to be made: none follows, and none is kept.
      await sleep(7_000);
      expect(watch.pieces.filter((p) => p.sentAt > withdrawnAt)).toHaveLength(0);
      const place = `${run.ctx.orgId}/${view.sessionId}`;
      await expect.poll(() => storedKeys(`voice-parts/${place}/`), { timeout: 30_000 }).toEqual([]);
      expect(await storedKeys(`media/${place}/voice/`)).toEqual([]);
    });
  const takenOver = () =>
    onDevice(browser, async (page) => {
      const invitation = await run.invite(`taken-over-${RUN}`);
      const ui = await run.candidate(page);
      const watch = watchVoice(page);
      await run.enter(ui, invitation);
      const lastCodeAt = Date.now();
      await beginRecording(ui);
      await onDevice(browser, async (other) => {
        const second = await run.candidate(other);
        await run.comeBack(second, invitation, lastCodeAt);
        const takenAt = Date.now();
        await expect(second.question(1, run.items)).toBeVisible();
        await expect(page.getByText(M3A_COPY.superseded, { exact: true })).toBeVisible({
          timeout: 30_000,
        });
        await expectAllTracksOff(page);
        // Longer than a piece takes to be made and sent: the edge takes nothing more from the first device (M3B-REV-25).
        await sleep(7_000);
        const late = takenPieces(watch, 1).filter((p) => p.sentAt > takenAt);
        expect(late).toHaveLength(0);
        // The second one shows the question without a microphone.
        expect((await cameraRecord(other)).calls).toHaveLength(0);
      });
    });
  // SR-M-1: from the first press on nothing records, whether or not anybody confirms it, until the candidate goes on by a button.
  const nobodyAnswers = () =>
    onDevice(browser, async (page) => {
      const invitation = await run.invite(`no-answer-${RUN}`);
      const ui = await run.candidate(page);
      page.on('dialog', (dialog) => void dialog.accept());
      await page.route(/\/v1\/session\/withdraw$/, (route) => route.abort('connectionfailed'));
      await run.enter(ui, invitation);
      const press = async () => {
        await dialogOf(page).getByLabel(SCREEN_COPY.understood).check();
        await dialogOf(page).getByRole('button', { name: SCREEN_COPY.confirm }).click();
        await expectAllTracksOff(page);
        await expect(dialogOf(page).getByText(SCREEN_COPY.unconfirmed)).toBeVisible();
        await dialogOf(page).getByRole('button', { name: SCREEN_COPY.close, exact: true }).click();
      };
      /** For longer than the time to prepare: no microphone is asked for and none is on. */
      const nothingRecords = async () => {
        const before = (await cameraRecord(page)).calls.length;
        await sleep((SHAPE.prepSeconds + 5) * 1_000);
        expect((await cameraRecord(page)).calls).toHaveLength(before);
        await expectAllTracksOff(page);
        await expect(ui.button(VOICE_COPY.ready)).toHaveCount(0);
      };
      await expect(ui.button(VOICE_COPY.ready)).toBeVisible();
      await ui.button(SCREEN_COPY.help).click();
      await ui.button(SCREEN_COPY.withdrawOpen).click();
      await press();
      await nothingRecords();
      await page.reload();
      await expect(page.getByText(SCREEN_COPY.unconfirmedLine).first()).toBeVisible();
      await nothingRecords();
      // The candidate goes on, and withdraws once more in the middle of the recording.
      await ui.button('Go on with the test').click();
      await beginRecording(ui);
      await recordUntil(ui, 3);
      await ui.button(SCREEN_COPY.checkAgain).click();
      await press();
    });
  await Promise.all([withdraws(), takenOver(), nobodyAnswers()]);
});

test('who comes back is asked for a device only after the edge has said that the consent is there', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const returning = () =>
    onDevice(browser, async (page) => {
      const invitation = await run.invite(`returning-${RUN}`);
      const calls = await watchDevices(page);
      const ui = await run.candidate(page);
      await ui.openLink(invitation.token, run.test.name);
      await run.codeOnly(ui, invitation);
      const lastCodeAt = Date.now();
      await ui.consent(await ui.declareAdult());
      await page.reload();
      await expect(ui.heading('This link cannot be used')).toBeVisible();
      await ui.openLink(invitation.token, run.test.name);
      await sleep(Math.max(0, lastCodeAt + 31_000 - Date.now()));
      const lobby = page.waitForResponse(
        (r) => new URL(r.url()).pathname === '/v1/otp/verify' && r.request().method() === 'POST',
      );
      void lobby.catch(() => undefined);
      await run.sendCode(ui, invitation);
      expect((await lobby).status()).toBe(200);
      const toldAt = Date.now();
      expect(calls).toEqual([]);
      await expect(ui.heading('Check your device')).toBeVisible();
      expect(calls).toEqual([]);
      await runDeviceCheck(ui);
      expect(Math.min(...calls.map((c) => c.at))).toBeGreaterThanOrEqual(toldAt);
    });
  const withdrawn = () =>
    onDevice(browser, async (page) => {
      const invitation = await run.invite(`withdrawn-${RUN}`);
      const calls = await watchDevices(page);
      const ui = await run.candidate(page);
      await ui.openLink(invitation.token, run.test.name);
      await run.codeOnly(ui, invitation);
      const lastCodeAt = Date.now();
      await ui.consent(await ui.declareAdult());
      await runDeviceCheck(ui);
      // With the camera's picture on the screen.
      await withdrawHere(ui);
      await expectAllTracksOff(page);
      const before = calls.length;

      await onDevice(browser, async (other) => {
        const otherCalls = await watchDevices(other);
        const later = await run.candidate(other);
        await other.goto(new URL('/i', env('E2E_CANDIDATE_URL')).href);
        await expect(later.heading('This link cannot be used')).toBeVisible();
        await other.evaluate((token) => {
          location.hash = token;
        }, invitation.token);
        await expect(later.heading('Your test status')).toBeVisible();
        await sleep(Math.max(0, lastCodeAt + 31_000 - Date.now()));
        await run.sendCode(later, invitation);
        await expect(
          other.getByText('You withdrew from this test.', { exact: true }),
        ).toBeVisible();
        expect(otherCalls).toEqual([]);
      });
      expect(calls).toHaveLength(before);
    });
  await Promise.all([returning(), withdrawn()]);
});
