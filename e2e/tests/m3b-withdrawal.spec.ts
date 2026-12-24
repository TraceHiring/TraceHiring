// A candidate withdraws only by the explicit action (specs/m3b-candidate-experience.md AT-M3b-04, B-27, §3.6, E17 to E20), in a real
// Chromium against the local stack. Five candidates go side by side: one before the test, one in it, one while a spoken answer is
// uploaded, one whose network goes right after the start, one after the test. They close the tab, reload, lose the network and
// have the tab crash, and the consent stands; then the dialog, left and confirmed. What holds is read from the database: the
// invitation, the session, the consent rows and the request.
// On hold: m3b-voice-hold.spec.ts reaches that state after more than six minutes.
// Skipped unless E2E_LOCAL=1. Synthetic data only; no failure message holds a token, link or code.
import { randomBytes } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { sleep } from '../support/http.js';
import {
  M3A_COPY,
  M3aRun,
  POLICY,
  setNetwork,
  typeAnswer,
  waitSessionRow,
} from '../support/m3a.js';
import { expectAnswerShown, waitChoiceAcked, waitTextAcked } from '../support/m3a-devices.js';
import {
  closeHelp,
  closeTab,
  confirmWithdrawal,
  consentState,
  crashTab,
  dialogOf,
  expectWithdrawalOffered,
  factsOn,
  failNextWithdrawal,
  leaveDialog,
  onOwnDevice,
  openDialog,
  openLinkTo,
  SCREEN_COPY,
  sideBySide,
  standing,
  submittedRow,
  waitConsentState,
  withdrawalsSent,
  withdrawnAt,
} from '../support/m3b-screens.js';
import { publishSpoken, type SpokenShape } from '../support/m3b.js';
import {
  beginRecording,
  expectAllTracksOff,
  expectSaved,
  holdPieces,
  openStatus,
  recordUntil,
  STANDARD,
  stopRecording,
  storedKeys,
  takenPieces,
  VOICE_COPY,
  voiceItem,
  watchVoice,
} from '../support/m3b-voice.js';
import { MCQ_OPTIONS } from '../support/recruiter.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');

const RUN = randomBytes(4).toString('hex');
const OTP_HEADING = 'Confirm it is you';
let run: M3aRun;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3B_WITHDRAWAL', `E2E M3b withdrawal ${RUN}`, {
    mcq: 1,
    written: 1,
    durationMinutes: 30,
  });
});
test.afterAll(() => run?.close());

/** The edge sends a new code at the earliest 30 s after the last one, and three in ten minutes. */
const waitForNextCode = (lastCodeAt: number) =>
  sleep(Math.max(0, lastCodeAt + 31_000 - Date.now()));

/** Before the test: after the consent, on the device check and on the screen of a waiting extra-time request. */
const beforeTheTest = async (context: BrowserContext): Promise<void> => {
  const invitation = await run.invite(`lobby-${RUN}`);
  const consented = standing('otp_verified', null);
  const nothingChanged = () => expect(consentState(invitation.invitationId)).toEqual(consented);
  const first = await run.candidate(await context.newPage());
  await first.openLink(invitation.token, run.test.name);
  // Nothing to withdraw before the consent, so nothing is offered (RE-SEC-3).
  await expectWithdrawalOffered(first, false);
  await closeHelp(first);
  await run.codeOnly(first, invitation);
  let codeAt = Date.now();
  await expectWithdrawalOffered(first, false);
  await closeHelp(first);
  const notice = await first.declareAdult();
  await expectWithdrawalOffered(first, false);
  await closeHelp(first);
  await first.consent(notice);
  nothingChanged();
  await expectWithdrawalOffered(first, true);
  await closeHelp(first);

  await test.step('a reload and a closed tab on the device check', async () => {
    await first.page.reload();
    await expect(first.heading(SCREEN_COPY.noLinkTitle)).toBeVisible();
    nothingChanged();
    await openLinkTo(first, invitation.token, OTP_HEADING);
    await waitForNextCode(codeAt);
    await run.sendCode(first, invitation);
    codeAt = Date.now();
    await first.checkDevice();
    await first.page.getByLabel('I have read the rules').check();
    await first.page.getByRole('radio', { name: '50 % extra time', exact: true }).check();
    await first.button('Ask the employer').click();
    await expect(first.heading(SCREEN_COPY.extraTitle)).toBeVisible();
    await setNetwork(first.page, false);
    await closeTab(first.page);
    await context.setOffline(false);
    nothingChanged();
  });

  const second = await run.candidate(await context.newPage());
  await openLinkTo(second, invitation.token, OTP_HEADING);
  await waitForNextCode(codeAt);
  await run.sendCode(second, invitation);
  await expect(second.heading(SCREEN_COPY.extraTitle)).toBeVisible();
  nothingChanged();

  await test.step('the dialog, left and confirmed without a network', async () => {
    await expectWithdrawalOffered(second, true);
    await leaveDialog(second);
    nothingChanged();
    // E17: tapped offline, it is asked for again while the dialog stays open.
    await openDialog(second);
    await setNetwork(second.page, false);
    await confirmWithdrawal(second);
    await expect(dialogOf(second.page).getByText(SCREEN_COPY.unconfirmed)).toBeVisible();
    nothingChanged();
    await setNetwork(second.page, true);
    await expect(second.heading(SCREEN_COPY.withdrawnTitle)).toBeVisible({ timeout: 45_000 });
    await expect(second.page.getByText(SCREEN_COPY.withdrawn, { exact: true })).toBeVisible();
    // The page says that it is recorded, so it is there now.
    expect(consentState(invitation.invitationId)).toEqual(withdrawnAt('lobby', 'withdrawn', null));
  });
  expect(first.net.state.start).toBeNull();
  expect(withdrawalsSent(first)).toEqual([]);
};

/** In the test, with an answer of each kind that has to be there each time the candidate comes back. */
const inTheTest = async (context: BrowserContext): Promise<void> => {
  const invitation = await run.invite(`test-${RUN}`);
  const running = standing('started', 'in_progress');
  const nothingChanged = () => expect(consentState(invitation.invitationId)).toEqual(running);
  const first = await run.candidate(await context.newPage());
  const { sessionId } = (await run.enter(first, invitation)).view;
  const firstCodeAt = Date.now();
  await waitConsentState(invitation.invitationId, running);
  await first.option(MCQ_OPTIONS[1]).check();
  await waitChoiceAcked(first, 1, 'b');
  await first.button('Next question').click();
  const text = await typeAnswer(first, 'Kept, whatever happens to the page.', 5);
  await waitTextAcked([first], 2, text);

  await test.step('a reload, then three minutes without a network', async () => {
    await first.page.reload();
    await expect(first.question(1, run.items)).toBeVisible();
    const awayFrom = await setNetwork(first.page, false);
    await expect(first.page.getByText(M3A_COPY.paused)).toBeVisible({
      timeout: (POLICY.pauseAfterSeconds + 15) * 1_000,
    });
    nothingChanged();
    await sleep(Math.max(0, awayFrom + 180_000 - Date.now()));
    await setNetwork(first.page, true);
    await expect(first.page.getByText(M3A_COPY.pausedFor)).toBeVisible({ timeout: 45_000 });
    await expect(first.option(MCQ_OPTIONS[1])).toBeChecked();
    nothingChanged();
  });

  const comeBack = async (lastCodeAt: number) => {
    const ui = await run.candidate(await context.newPage());
    await run.comeBack(ui, invitation, lastCodeAt);
    await expect(ui.question(1, run.items)).toBeVisible();
    await expect(ui.option(MCQ_OPTIONS[1])).toBeChecked();
    await ui.button('Next question').click();
    await expectAnswerShown(ui, text);
    nothingChanged();
    return ui;
  };
  const second = await test.step('the tab crashes', async () => {
    await crashTab(first.page);
    return comeBack(firstCodeAt);
  });
  const secondCodeAt = Date.now();
  await test.step('the dialog is left, and the tab is closed', async () => {
    await expectWithdrawalOffered(second, true);
    await leaveDialog(second);
    await expectAnswerShown(second, text);
    await closeTab(second.page);
  });
  const third = await comeBack(secondCodeAt);

  await test.step('a request that never arrives is not called a withdrawal', async () => {
    await expectWithdrawalOffered(third, true);
    await failNextWithdrawal(third.page, 'request');
    await openDialog(third);
    await confirmWithdrawal(third);
    const dialog = dialogOf(third.page);
    await expect(dialog.getByText(SCREEN_COPY.unconfirmed)).toBeVisible();
    await dialog.getByRole('button', { name: SCREEN_COPY.close, exact: true }).click();
    const line = third.page.getByRole('alert').filter({ hasText: SCREEN_COPY.unconfirmedLine });
    await expect(line).toBeVisible();
    // The closed dialog asks no more: the first of its tries would come after 3 s.
    await sleep(4_000);
    expect(withdrawalsSent(third)).toHaveLength(1);
    nothingChanged();
    await expectAnswerShown(third, text);
    await line.getByRole('button', { name: SCREEN_COPY.checkAgain, exact: true }).click();
    await expect(dialog).toBeVisible();
  });
  await test.step('one whose answer is lost is found again', async () => {
    await failNextWithdrawal(third.page, 'answer');
    await confirmWithdrawal(third);
    await expect(dialogOf(third.page).getByText(SCREEN_COPY.unconfirmed)).toBeVisible();
    await expect(third.heading(SCREEN_COPY.withdrawnTitle)).toBeVisible({ timeout: 30_000 });
    // Asked again by the dialog, unless the test itself heard of it first.
    expect(new Set(withdrawalsSent(third))).toEqual(new Set(['/v1/session/withdraw']));
    expect(withdrawalsSent(third).length).toBeLessThanOrEqual(3);
    await waitConsentState(
      invitation.invitationId,
      withdrawnAt('in_test', 'withdrawn', 'withdrawn'),
    );
  });
  const row = await waitSessionRow(sessionId, 'withdrawn', 30_000, (r) => r.state === 'withdrawn');
  expect(row).toMatchObject({ submitted_at: null, submit_kind: null });
  // A withdrawn test hands in no answers.
  expect(await run.evidence(sessionId, 'final.json')).toBeNull();
  for (const ui of [first, second]) expect(withdrawalsSent(ui)).toEqual([]);
};

/** After the submit: from the receipt, and then with the link and a code from the status page. */
const afterTheTest = async (context: BrowserContext): Promise<void> => {
  const invitation = await run.invite(`receipt-${RUN}`);
  const over = standing('submitted', 'submitted');
  const nothingChanged = () => expect(consentState(invitation.invitationId)).toEqual(over);
  const first = await run.candidate(await context.newPage());
  const { sessionId } = (await run.enter(first, invitation)).view;
  let codeAt = Date.now();
  await first.answer([MCQ_OPTIONS[0]], 'A queue with a retry.', run.items);
  const reference = await first.submit();
  await submittedRow(sessionId);
  await waitConsentState(invitation.invitationId, over);
  await first.page.reload();
  await expect(first.page.getByTestId('receipt-ref')).toHaveText(reference);
  // The page has forgotten its link by now, and says where a withdrawal is.
  await expectWithdrawalOffered(first, false);
  await expect(first.page.getByText(SCREEN_COPY.withdrawByLink, { exact: true })).toBeVisible();
  await closeTab(first.page);
  nothingChanged();

  const second = await run.candidate(await context.newPage());
  await openLinkTo(second, invitation.token, SCREEN_COPY.statusTitle);
  await waitForNextCode(codeAt);
  await run.sendCode(second, invitation);
  codeAt = Date.now();
  await expect(second.button(SCREEN_COPY.withdrawOpen)).toBeVisible();
  const before = await factsOn(second.page);
  expect(before.map(([name]) => name)).toContain('Your report');
  await leaveDialog(second);
  nothingChanged();
  await openDialog(second);
  await confirmWithdrawal(second);
  await expect(second.heading(SCREEN_COPY.withdrawnTitle)).toBeVisible({ timeout: 30_000 });
  expect(withdrawalsSent(second)).toEqual(['/v1/portal/withdraw']);
  // The state of a finished session is not an outcome: it stays (§3.6, E19).
  await waitConsentState(
    invitation.invitationId,
    withdrawnAt('after_end', 'submitted', 'submitted'),
  );

  await second.button(SCREEN_COPY.statusCheck).click();
  await expect(second.heading(SCREEN_COPY.statusTitle)).toBeVisible();
  await waitForNextCode(codeAt);
  await run.sendCode(second, invitation);
  await expect(
    second.page.getByText('You withdrew from this test.', { exact: true }),
  ).toBeVisible();
  await expect(second.button(SCREEN_COPY.withdrawOpen)).toHaveCount(0);
  const after = await factsOn(second.page);
  // The rest stays as it was, but no report is promised beside a withdrawal (W2-6).
  const others = (facts: [string, string][]) =>
    facts.filter(([name]) => !['Where it stands', 'Your withdrawal', 'Your report'].includes(name));
  expect(others(after)).toEqual(others(before));
  expect(after.map(([name]) => name)).not.toContain('Your report');
  expect(after.find(([name]) => name === 'Your withdrawal')?.[1]).toMatch(
    /^You withdrew at this time: .+ IST\. It is recorded\. Your answers and recordings are deleted within 30 days of it\.$/,
  );
};

const SPOKEN: SpokenShape = {
  ...{ mcq: 0, written: 0, voice: 2, durationMinutes: 30 },
  ...{ prepSeconds: 30, maxAnswerSeconds: 200, settings: STANDARD },
};

/** While a spoken answer is on its way: the tab is closed, and after the submit the candidate withdraws before it has arrived. */
const duringAnUpload = async (context: BrowserContext): Promise<void> => {
  const spoken = await run.another(`E2E M3b upload ${RUN}`, SPOKEN, publishSpoken(SPOKEN));
  const invitation = await spoken.invite(`upload-${RUN}`);
  const running = standing('started', 'in_progress');
  const first = await spoken.candidate(await context.newPage());
  const { sessionId } = (await spoken.enter(first, invitation)).view;
  const firstCodeAt = Date.now();
  await waitConsentState(invitation.invitationId, running);
  const record = async (ui: typeof first) => {
    await beginRecording(ui);
    await recordUntil(ui, 6);
    await stopRecording(ui);
    await expect(voiceItem(ui.page)).toHaveAttribute('data-phase', 'ended');
  };
  await holdPieces(first.page, 1, 1);
  await record(first);
  await closeTab(first.page);
  expect(consentState(invitation.invitationId)).toEqual(running);

  // Another tab of the same device: what was recorded is still there, and arrives.
  const second = await spoken.candidate(await context.newPage());
  const watch = watchVoice(second.page);
  await spoken.comeBack(second, invitation, firstCodeAt);
  const secondCodeAt = Date.now();
  await expect(second.question(1, spoken.items)).toBeVisible();
  await expectSaved(second);
  expect(consentState(invitation.invitationId)).toEqual(running);

  await second.button('Next question').click();
  await expect(second.question(2, spoken.items)).toBeVisible();
  // The first piece arrives and the rest does not: something is there that has to go.
  const rest = /\/v1\/session\/voice\/2\/1\/[1-9]\d*$/;
  await second.page.route(rest, (route) => route.abort('connectionfailed'));
  await record(second);
  await second.submit();
  await expect(second.page.getByText(VOICE_COPY.uploadSending, { exact: true })).toBeVisible();
  const parts = `voice-parts/${spoken.ctx.orgId}/${sessionId}/`;
  await expect.poll(async () => (await storedKeys(parts)).length, { timeout: 30_000 }).toBe(1);
  await openStatus(spoken, second, invitation, secondCodeAt);
  await openDialog(second);
  await confirmWithdrawal(second);
  await expect(second.heading(SCREEN_COPY.withdrawnTitle)).toBeVisible({ timeout: 30_000 });
  await expectAllTracksOff(second.page);
  await waitConsentState(
    invitation.invitationId,
    withdrawnAt('after_end', 'submitted', 'submitted'),
  );
  // E20: what had arrived is deleted, nothing more is sent or taken, and the first answer is the only recording.
  await expect.poll(() => storedKeys(parts), { timeout: 30_000 }).toEqual([]);
  await second.page.unroute(rest);
  await sleep(5_000);
  expect(takenPieces(watch, 2).map((p) => p.chunk)).toEqual([0]);
  expect(await storedKeys(parts)).toEqual([]);
  expect(await storedKeys(`media/${spoken.ctx.orgId}/${sessionId}/voice/`)).toHaveLength(1);
};

/** The files of one part of the app, as the build names them in the page (apps/candidate/vite.config.ts). */
const filesOfPart = (page: Page, part: string): Promise<string[]> =>
  page.evaluate((name) => {
    const list = document.querySelector<HTMLMetaElement>('meta[name="trace-parts"]')?.content;
    if (list === undefined) throw new Error('the page has no list of its parts');
    return (JSON.parse(list) as Record<string, string[]>)[name] ?? [];
  }, part);
const START_WITHOUT_A_PART =
  'Your test has not started, because this page could not load everything it needs. Check your connection and press Start test again. If that does not help, open your invitation link again.';
const TEST_NOT_HERE =
  'We could not open your test on this page yet. Your time may be running. All answers that were saved are kept. Check your connection. This page keeps trying by itself. If your test is still not here after a minute, load this page again.';

/**
 * Everything a test needs is on the device before it starts: without help nothing starts, and with the network gone right after the
 * start there is help, the recorder and the way to withdraw. A reload that finds the files away opens the test once they are back.
 */
const withoutANetwork = async (context: BrowserContext): Promise<void> => {
  const spoken = await run.another(`E2E M3b offline ${RUN}`, SPOKEN, publishSpoken(SPOKEN));
  const invitation = await spoken.invite(`offline-${RUN}`);
  const page = await context.newPage();
  const ui = await spoken.candidate(page);
  const sent = (path: string) => ui.net.seen.filter((r) => r.path === path).length;
  await ui.openLink(invitation.token, spoken.test.name);
  const files = await filesOfPart(page, 'HelpPanel');
  expect(files.length).toBeGreaterThan(0);
  const isOne = (url: URL) => files.includes(url.pathname);
  const away: Parameters<Page['route']>[1] = (route) => route.abort('connectionfailed');
  await page.route(isOne, away);
  await spoken.codeOnly(ui, invitation);
  await ui.consent(await ui.declareAdult());
  await ui.toPhoto();
  await ui.takePhoto();
  await ui.button('Start test').click();
  await expect(page.getByText(START_WITHOUT_A_PART, { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  expect(sent('/v1/session/start')).toBe(0);
  expect(consentState(invitation.invitationId)).toEqual(standing('otp_verified', null));

  await page.unroute(isOne);
  // Proof only: the question arrives four seconds late.
  await page.route('**/v1/session/items/**', async (route) => {
    await new Promise((done) => setTimeout(done, 4_000));
    await route.continue().catch(() => undefined);
  });
  await ui.startTest(spoken.items);
  await expect(ui.button(VOICE_COPY.ready)).toBeVisible();
  await setNetwork(page, false);
  const from = ui.net.seen.length;
  await expectWithdrawalOffered(ui, true);
  await leaveDialog(ui);
  await beginRecording(ui);
  await recordUntil(ui, 3);
  await stopRecording(ui);
  await expect(voiceItem(page)).toHaveAttribute('data-phase', 'ended');
  await expect(page.getByTestId('timer')).toBeVisible();
  // No code of the app was asked for on the way.
  const asked = ui.net.seen.slice(from).map((r) => r.path);
  expect(asked.filter((path) => /\.(js|css)$/.test(path))).toEqual([]);
  await setNetwork(page, true);
  await expectSaved(ui);

  const ofTheTest = await filesOfPart(page, 'Test');
  expect(ofTheTest.length).toBeGreaterThan(0);
  const isOfTheTest = (url: URL) => ofTheTest.includes(url.pathname);
  await page.route(isOfTheTest, away);
  page.on('dialog', (dialog) => void dialog.accept());
  await page.reload();
  await expect(page.getByText(TEST_NOT_HERE, { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('timer')).toHaveCount(0);
  await page.unroute(isOfTheTest);
  // Nobody presses anything.
  await expect(ui.question(1, spoken.items)).toBeVisible({ timeout: 60_000 });
  await expectSaved(ui);
  await waitConsentState(invitation.invitationId, standing('started', 'in_progress'));

  await expectWithdrawalOffered(ui, true);
  await openDialog(ui);
  await setNetwork(page, false);
  await confirmWithdrawal(ui);
  await expect(dialogOf(page).getByText(SCREEN_COPY.unconfirmed)).toBeVisible();
  await setNetwork(page, true);
  await expect(ui.heading(SCREEN_COPY.withdrawnTitle)).toBeVisible({ timeout: 45_000 });
  await waitConsentState(invitation.invitationId, withdrawnAt('in_test', 'withdrawn', 'withdrawn'));
};

test('no closed tab, crash, reload or outage withdraws anybody, and the dialog does, before, in and after the test (AT-M3b-04)', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  await sideBySide({
    'before the test': () => onOwnDevice(browser, 'lobby', beforeTheTest),
    'in the test': () => onOwnDevice(browser, 'test', inTheTest),
    'during an upload': () => onOwnDevice(browser, 'upload', duringAnUpload),
    'without a network': () => onOwnDevice(browser, 'offline', withoutANetwork),
    'after the test': () => onOwnDevice(browser, 'receipt', afterTheTest),
  });
});
