// A spoken answer over an outage longer than two minutes (specs/m3b-candidate-experience.md B-17 d, B-20, B-21, W1-13; M3a A-2 to
// A-6): the pause ends the recording and the microphone, what was said arrives, and the offer of one new question stays until
// it is taken. Then the same with no resume left: the test goes on hold in the middle of a recording, the rest is still
// sent, and the status page lists everything that is stored (AT-M3b-20, the case on hold).
// Three real outages of two minutes: a test goes on hold after three resumes. One of them is a new login, no more: the edge
// sends three codes in ten minutes, and the status page needs the last.
// Skipped unless E2E_LOCAL=1. Synthetic data only; no failure message holds a token, link or code.
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  OUTCOME_WORDS,
  visibleText,
  waitUntil,
  type CandidateUi,
} from '../support/candidate-ui.js';
import { sleep } from '../support/http.js';
import { M3A_COPY, M3aRun, POLICY, setNetwork, waitSessionRow } from '../support/m3a.js';
import { publishSpoken, type SpokenShape } from '../support/m3b.js';
import {
  answerBySpeaking,
  beginRecording,
  expectAllTracksOff,
  expectInventory,
  expectSaved,
  expectStoredWhole,
  openStatus,
  prompt,
  recordUntil,
  STANDARD,
  takenPieces,
  VOICE_COPY,
  voiceItem,
  waitVoiceRows,
  watchVoice,
  type VoiceWatch,
} from '../support/m3b-voice.js';
import { holdChecks } from '../support/m3b-walk.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');

const RUN = randomBytes(4).toString('hex');
/** The longest answer there is, so that the outage and not the clock ends the recording. */
const SHAPE: SpokenShape = {
  ...{ mcq: 0, written: 0, voice: 2, durationMinutes: 60 },
  ...{ prepSeconds: 120, maxAnswerSeconds: 300, settings: STANDARD },
};
let run: M3aRun;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3B_VOICE_HOLD', `E2E M3b hold ${RUN}`, SHAPE, publishSpoken(SHAPE));
});
test.afterAll(() => run?.close());

/** Over the limit for the edge too: it counts from the last thing it heard, which is before the network went. */
const AWAY_MS = (POLICY.pauseAfterSeconds + 5) * 1_000;
/** A session on hold sends the database at most one message a minute (M3a A-14), so the last recording may wait for the next. */
const ROWS_WITHIN_MS = 120_000;

/** The network goes, the page pauses the test and hides the question, and then the network is back. Returns when. */
const outage = async (ui: CandidateUi, line: string): Promise<number> => {
  const awayFrom = await setNetwork(ui.page, false);
  await expect(ui.page.getByText(line)).toBeVisible({
    timeout: (POLICY.pauseAfterSeconds + 15) * 1_000,
  });
  await expect(voiceItem(ui.page)).toHaveCount(0);
  await expectAllTracksOff(ui.page);
  await sleep(Math.max(0, awayFrom + AWAY_MS - Date.now()));
  return setNetwork(ui.page, true);
};

/**
 * The same with the shortest outage there is (A-1, A-6): the last that the edge answered is a piece of the recording, well after
 * the last event, and the network is back a second after the page paused. The page has to count from that piece, as the edge
 * does: else it ends the recording in an outage of which the edge knows nothing.
 */
const shortestOutage = async (ui: CandidateUi, watch: VoiceWatch): Promise<void> => {
  const last = () => ({
    pieceAt: Math.max(0, ...watch.pieces.map((p) => (p.status === 200 ? (p.answeredAt ?? 0) : 0))),
    eventsAt: ui.net.batches.at(-1)?.at ?? 0,
  });
  await waitUntil('a piece well after the last event', 60_000, () => {
    const { pieceAt, eventsAt } = last();
    return pieceAt - eventsAt > 2_500 && Date.now() - pieceAt < 1_000;
  });
  await setNetwork(ui.page, false);
  const { pieceAt, eventsAt } = last();
  await expect(ui.page.getByText(M3A_COPY.paused)).toBeVisible({
    timeout: (POLICY.pauseAfterSeconds + 15) * 1_000,
  });
  const pausedAt = Date.now();
  expect(pieceAt - eventsAt).toBeGreaterThan(2_500);
  expect(pausedAt - pieceAt).toBeGreaterThan(POLICY.pauseAfterSeconds * 1_000 - 1_000);
  await expect(voiceItem(ui.page)).toHaveCount(0);
  await expectAllTracksOff(ui.page);
  await sleep(Math.max(0, pausedAt + 1_000 - Date.now()));
  await setNetwork(ui.page, true);
};

test('an outage cuts a recording off: one new question, and on hold the rest still arrives', async ({
  page,
  browser,
}) => {
  test.setTimeout(720_000);
  const invitation = await run.invite(`hold-${RUN}`);
  const ui = await run.candidate(page);
  const watch = watchVoice(page);
  const { view } = await run.enter(ui, invitation);
  const firstCodeAt = Date.now();
  const ids = { orgId: run.ctx.orgId, sessionId: view.sessionId };

  // ---- the first resume: the outage in the middle of a recording
  const first = await prompt(page);
  await beginRecording(ui);
  await shortestOutage(ui, watch);
  await expectSaved(ui, 60_000);
  const offer = page.getByText(VOICE_COPY.interruptedOffer, { exact: true });
  await expect(offer).toBeVisible();
  await page.reload();
  await expect(offer).toBeVisible({ timeout: 30_000 });
  expect(await prompt(page)).toBe(first);
  await ui.button(VOICE_COPY.again).click();
  await expect(ui.button(VOICE_COPY.ready)).toBeVisible();
  expect(await prompt(page)).not.toBe(first);
  await answerBySpeaking(ui, 3);

  // ---- the second resume: another device
  const other = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  try {
    const second = await run.candidate(await other.newPage());
    const secondWatch = watchVoice(second.page);
    await run.comeBack(second, invitation, firstCodeAt);
    const secondCodeAt = Date.now();
    await expectSaved(second);
    await expect(page.getByText(M3A_COPY.superseded, { exact: true })).toBeVisible({
      timeout: 30_000,
    });

    // ---- the third: an outage with nothing being recorded
    await outage(second, M3A_COPY.paused);
    await expectSaved(second, 60_000);

    // ---- none is left
    await second.button('Next question').click();
    await expect(second.question(2, run.items)).toBeVisible();
    await beginRecording(second);
    await recordUntil(second, 6);
    const backAt = await outage(second, M3A_COPY.connectionLost);
    await expect(second.heading(M3A_COPY.onHold)).toBeVisible({ timeout: 60_000 });
    await expectAllTracksOff(second.page);
    // Its two screens in both languages (AT-M3b-06), and at the very end the withdrawal from there (AT-M3b-04).
    const hold = holdChecks([run.test.name]);
    await hold.scan(second, 'on hold');

    const row = await waitSessionRow(
      ids.sessionId,
      'on hold',
      60_000,
      (r) => r.state === 'suspended_awaiting_reschedule',
    );
    expect(row).toMatchObject({ credited_resumes: POLICY.resumesMax, relogin_count: 1 });
    const rows = await waitVoiceRows(ids.sessionId, 3, ROWS_WITHIN_MS);
    // Which recording came with which message: ms from the network's return to its row.
    const folder = path.resolve(import.meta.dirname, '../test-results');
    mkdirSync(folder, { recursive: true });
    const written = rows.map(({ position, attempt, created_at }) => ({
      ...{ position, attempt, rowAfterMs: Date.parse(created_at) - backAt },
    }));
    writeFileSync(
      path.join(folder, 'm3b-voice-hold.json'),
      `${JSON.stringify({ rows: written }, null, 2)}\n`,
    );
    expect(rows.map((r) => [r.position, r.attempt, r.retake_reason])).toEqual([
      [1, 1, null],
      [1, 2, 'interrupted'],
      [2, 1, null],
    ]);
    for (const stored of rows) {
      const from = stored.position === 1 ? watch : secondWatch;
      await expectStoredWhole(ids, stored, takenPieces(from, stored.position, stored.attempt));
    }
    // Both recordings that were cut off hold what was said up to the pause.
    for (const cut of [rows[0], rows[2]]) expect(cut?.duration_ms).toBeGreaterThan(100_000);

    await openStatus(run, second, invitation, secondCodeAt);
    await expect(
      second.page.getByText('Your test is on hold. The employer will contact you.', {
        exact: true,
      }),
    ).toBeVisible();
    await expectInventory(second.page, ids, rows);
    expect(await visibleText(second.page)).not.toMatch(OUTCOME_WORDS);
    await hold.scan(second, 'status page, on hold');
    await hold.withdraw(second, invitation.invitationId);
    hold.expectClean();
  } finally {
    await other.close();
  }
});
