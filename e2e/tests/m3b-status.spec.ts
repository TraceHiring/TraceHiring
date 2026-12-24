// The status page (specs/m3b-candidate-experience.md B-29, §4.5, W0-27; AT-M3b-37's part in a browser) in a real Chromium against
// the local stack: every fact after a submit as the database has it, the same while a spoken answer is still on its way, a login
// that another device replaced, and the links that have no status to show. With spoken answers and on hold:
// m3b-voice-upload.spec.ts and m3b-voice-hold.spec.ts. A withdrawal from here: m3b-withdrawal.spec.ts.
// Not here: a revoked link whose candidate had agreed (W0-27). The test's own route revokes only before the first login; proofs:
// workers/edge/src/routes-invite.status.test.ts and rls_m3b_withdrawal.
// Skipped unless E2E_LOCAL=1. Synthetic data only; no failure message holds a token, link or code.
import { randomBytes } from 'node:crypto';
import { expect, test, type BrowserContext } from '@playwright/test';
import { OUTCOME_WORDS, visibleText } from '../support/candidate-ui.js';
import { jsonOf, sleep } from '../support/http.js';
import { M3aRun, sessionRow } from '../support/m3a.js';
import { publishSpoken, type SpokenShape } from '../support/m3b.js';
import {
  closeHelp,
  confirmWithdrawal,
  consentState,
  dialogOf,
  expectWithdrawalOffered,
  factsOn,
  indiaTime,
  onOwnDevice,
  openDialog,
  openLinkTo,
  SCREEN_COPY,
  sideBySide,
  standing,
  submittedRow,
} from '../support/m3b-screens.js';
import {
  beginRecording,
  expectInventory,
  holdPieces,
  openStatus,
  recordUntil,
  STANDARD,
  stopRecording,
  VOICE_COPY,
  voiceItem,
  waitVoiceRows,
} from '../support/m3b-voice.js';
import { MCQ_OPTIONS } from '../support/recruiter.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');

const RUN = randomBytes(4).toString('hex');
let run: M3aRun;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3B_STATUS', `E2E M3b status ${RUN}`, {
    mcq: 1,
    written: 1,
    durationMinutes: 30,
  });
});
test.afterAll(() => run?.close());

/** The edge sends a new code at the earliest 30 s after the last one, and three in ten minutes. */
const waitForNextCode = (lastCodeAt: number) =>
  sleep(Math.max(0, lastCodeAt + 31_000 - Date.now()));

/** Every fact after a submit, with extra time within the automatic amount; then the same on another device. */
const afterASubmit = async (context: BrowserContext, other: BrowserContext): Promise<void> => {
  const invitation = await run.invite(`submitted-${RUN}`);
  const ui = await run.candidate(await context.newPage());
  const { page } = ui;
  await ui.openLink(invitation.token, run.test.name);
  await run.codeOnly(ui, invitation);
  let codeAt = Date.now();
  await ui.consent(await ui.declareAdult());
  await ui.checkDevice();
  await page.getByRole('radio', { name: '25 % extra time', exact: true }).check();
  await ui.acceptRules();
  await ui.takePhoto();
  await expect(page.getByText(SCREEN_COPY.extraAdded, { exact: true })).toBeVisible();
  const { sessionId, startedAt, deadlineAt } = (await ui.startTest(run.items)).view;
  expect(Date.parse(deadlineAt) - Date.parse(startedAt)).toBe(30 * 60_000 * 1.25);
  await ui.answer([MCQ_OPTIONS[0]], 'A queue with a retry.', run.items);
  const reference = await ui.submit();
  const row = await submittedRow(sessionId);
  const saved = await indiaTime(page, row.submittedAt);
  const report = await indiaTime(page, row.reportDueAt);
  const facts: [string, string][] = [
    ['Test', run.test.name],
    ['Where it stands', 'Your test is submitted. Your answers have been received.'],
    ['Submitted', `Saved at ${saved.clock} on ${saved.date}`],
    ['Reference', reference],
    ['Your report', `Your report will be ready by ${report.date}.`],
    ['Extra time', '25 % extra time is added to your test.'],
    ['Language of your consent', 'English'],
    ['What is stored', 'Your start photo No spoken answer'],
  ];
  expect(reference).toBe(`TR-${row.receiptRef}`);
  // The receipt says the same time.
  expect((await visibleText(page)).replace(/\s+/g, ' ')).toContain(facts[2]?.[1]);

  await test.step('from the receipt, with a code of its own', async () => {
    await ui.button(SCREEN_COPY.statusEntry).click();
    await expect(ui.heading(SCREEN_COPY.statusTitle)).toBeFocused();
    await expect(page.getByText(SCREEN_COPY.statusCode)).toBeVisible();
    // The code comes first: nothing of the candidate is shown, and nothing can be withdrawn yet.
    await expect(page.getByRole('term')).toHaveCount(0);
    await expect(ui.button(SCREEN_COPY.withdrawOpen)).toHaveCount(0);
    await waitForNextCode(codeAt);
    await run.sendCode(ui, invitation);
    codeAt = Date.now();
    await expect(ui.button(SCREEN_COPY.withdrawOpen)).toBeVisible();
    expect(await factsOn(page)).toEqual(facts);
    // Nothing about an outcome (rules 1 and 5). The one percentage is the extra time.
    const words = (await visibleText(page)).replace('25 % extra time', '');
    expect(words).not.toMatch(OUTCOME_WORDS);
    // The login of this page is kept nowhere (M2 R5-19).
    const kept = () =>
      page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)]);
    expect((await kept()).filter((key) => /portal|status/i.test(key))).toEqual([]);
    expect(await page.evaluate(() => location.pathname + location.search + location.hash)).toBe(
      '/i',
    );
  });

  await test.step('the link on another device, and the older login is over', async () => {
    const second = await run.candidate(await other.newPage());
    await openLinkTo(second, invitation.token, SCREEN_COPY.statusTitle);
    // The link led here, so there is no way back.
    await expect(second.button(SCREEN_COPY.back)).toHaveCount(0);
    await waitForNextCode(codeAt);
    await run.sendCode(second, invitation);
    await expect(second.button(SCREEN_COPY.withdrawOpen)).toBeVisible();
    expect(await factsOn(second.page)).toEqual(facts);

    await openDialog(ui);
    await confirmWithdrawal(ui);
    const dialog = dialogOf(page);
    await expect(dialog.getByText(SCREEN_COPY.newCode, { exact: true })).toBeVisible();
    expect(consentState(invitation.invitationId)).toEqual(standing('submitted', 'submitted'));
    await dialog.getByRole('button', { name: SCREEN_COPY.continue, exact: true }).click();
    await expect(page.getByText(SCREEN_COPY.statusCodeToWithdraw)).toBeVisible();
    await expect(page.getByRole('term')).toHaveCount(0);
    await ui.button(SCREEN_COPY.back).click();
    await expect(page.getByTestId('receipt-ref')).toHaveText(reference);

    // A reload keeps nothing of it.
    await second.page.reload();
    await expect(second.heading(SCREEN_COPY.noLinkTitle)).toBeVisible();
    await expect(second.page.getByRole('term')).toHaveCount(0);
  });
};

/** A link taken back before the candidate agreed to anything: the page says that there is nothing, and not why. */
const takenBack = async (context: BrowserContext): Promise<void> => {
  const invitation = await run.invite(`revoked-${RUN}`);
  const page = await context.newPage();
  const ui = await run.candidate(page);
  const { api, orgId, jwt } = run.ctx;
  const base = `${api}/v1/orgs/${orgId}/tests/${run.test.testId}/invitations`;
  await jsonOf<unknown>(
    await context.request.post(`${base}/${invitation.invitationId}/revoke`, {
      headers: { Authorization: `Bearer ${jwt}` },
    }),
    200,
    'revoking the invitation',
  );
  await openLinkTo(ui, invitation.token, SCREEN_COPY.noLinkTitle);
  await expect(page.getByText(SCREEN_COPY.revoked, { exact: true })).toBeVisible();
  await expectWithdrawalOffered(ui, false);
  await closeHelp(ui);
  await ui.button(SCREEN_COPY.statusEntry).click();
  await expect(page.getByText(SCREEN_COPY.statusCode)).toBeVisible();
  await ui.button('Email me a code').click();
  await expect(page.getByText(SCREEN_COPY.statusNothing, { exact: true })).toBeVisible();
  await expect(page.getByRole('term')).toHaveCount(0);
  await ui.button(SCREEN_COPY.back).click();
  await expect(page.getByText(SCREEN_COPY.revoked, { exact: true })).toBeVisible();
};

const SPOKEN: SpokenShape = {
  ...{ mcq: 0, written: 0, voice: 1, durationMinutes: 30 },
  ...{ prepSeconds: 30, maxAnswerSeconds: 200, settings: STANDARD },
};

/**
 * The test is submitted and a spoken answer is still on its way (B-20): the database hears of the submit only with the last message.
 * The page tells what the receipt told, and promises the list instead of calling it empty.
 */
const whileAnAnswerIsStillSent = async (context: BrowserContext): Promise<void> => {
  const spoken = await run.another(`E2E M3b settling ${RUN}`, SPOKEN, publishSpoken(SPOKEN));
  const invitation = await spoken.invite(`settling-${RUN}`);
  const page = await context.newPage();
  const ui = await spoken.candidate(page);
  const { sessionId } = (await spoken.enter(ui, invitation)).view;
  let codeAt = Date.now();
  const letGo = await holdPieces(page, 1, 1);
  await beginRecording(ui);
  await recordUntil(ui, 6);
  await stopRecording(ui);
  await expect(voiceItem(page)).toHaveAttribute('data-phase', 'ended');
  const reference = await ui.submit();
  await expect(page.getByText(VOICE_COPY.uploadSending, { exact: true })).toBeVisible();
  const saved = await indiaTime(page, ui.net.state.receipt?.submittedAt ?? '');

  await openStatus(spoken, ui, invitation, codeAt);
  codeAt = Date.now();
  // It is that moment: the database still has the test as running.
  expect(sessionRow(sessionId)?.state).toBe('in_progress');
  /** That all answers were received is said only when nothing of them is on this device any more (M3B-REV-23). */
  const facts = (stands: string): [string, string][] => [
    ['Test', spoken.test.name],
    ['Where it stands', stands],
    ['Submitted', `Saved at ${saved.clock} on ${saved.date}`],
    ['Reference', reference],
    ['Language of your consent', 'English'],
    ['What is stored', SCREEN_COPY.storedLater],
  ];
  expect(await factsOn(page)).toEqual(facts('Your test is submitted.'));
  expect(await visibleText(page)).not.toMatch(OUTCOME_WORDS);

  // The answer arrives while the candidate is on this page, and the next visit lists it.
  await letGo();
  const rows = await waitVoiceRows(sessionId, 1);
  await ui.button(SCREEN_COPY.back).click();
  await expect(page.getByTestId('receipt-ref')).toHaveText(reference);
  await expect(page.getByText(VOICE_COPY.uploadDone, { exact: true })).toBeVisible();
  await openStatus(spoken, ui, invitation, codeAt);
  const all = facts('Your test is submitted. Your answers have been received.');
  expect((await factsOn(page)).slice(0, -1)).toEqual(all.slice(0, -1));
  await expectInventory(page, { orgId: spoken.ctx.orgId, sessionId }, rows);
};

/** Under 18 (rule 9, E21): the blocked screen again, with no status and nothing to withdraw. */
const blocked = async (context: BrowserContext): Promise<void> => {
  const invitation = await run.invite(`blocked-${RUN}`);
  const first = await run.candidate(await context.newPage());
  await first.openLink(invitation.token, run.test.name);
  await run.codeOnly(first, invitation);
  await first.declareMinor();
  const second = await run.candidate(await context.newPage());
  await openLinkTo(second, invitation.token, 'You can’t take this test');
  for (const ui of [first, second]) {
    await expect(ui.button(SCREEN_COPY.statusEntry)).toHaveCount(0);
    await expectWithdrawalOffered(ui, false);
  }
  expect(consentState(invitation.invitationId)).toEqual({
    ...{ invitation: 'blocked_age', session: null, consents: [], requests: [] },
  });
};

test('the status page shows the facts after a submit, and nothing on a link without a status (AT-M3b-37)', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  await sideBySide({
    'after a submit': () =>
      onOwnDevice(browser, 'submitted', (context) =>
        onOwnDevice(browser, 'submitted-other', (other) => afterASubmit(context, other)),
      ),
    'a link that was taken back': () => onOwnDevice(browser, 'revoked', takenBack),
    'an answer still on its way': () => onOwnDevice(browser, 'settling', whileAnAnswerIsStillSent),
    'under 18': () => onOwnDevice(browser, 'blocked', blocked),
  });
});
