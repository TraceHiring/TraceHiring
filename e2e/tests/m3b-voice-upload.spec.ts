// Spoken answers in a real Chromium against the local stack (specs/m3b-candidate-experience.md B-15 to B-21, §4.4): from "I'm
// ready" to the recording in the bucket and its row in the database (AT-M3b-20), also when the page is reloaded or no sound
// arrives (B-17, W1-19), and how long the upload takes at 512 kbit/s (AT-M3b-01; numbers in
// test-results/m3b-voice-upload.json). The outage longer than two minutes and the test on hold need a file of their own.
// The fake microphone plays a file with the loudness steps of speech (support/fake-speech.ts).
// Skipped unless E2E_LOCAL=1. Synthetic data only; no failure message holds a token, link or code.
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { OUTCOME_WORDS, visibleText } from '../support/candidate-ui.js';
import { M3aRun, expectChain, waitSessionRow } from '../support/m3a.js';
import { publishSpoken, type SpokenShape } from '../support/m3b.js';
import {
  answerBySpeaking,
  beginRecording,
  expectAllTracksOff,
  expectInventory,
  expectSaved,
  expectStoredWhole,
  holdPieces,
  measureUpload,
  openStatus,
  prompt,
  recordUntil,
  slowUpload,
  STANDARD,
  stopRecording,
  storedKeys,
  takenPieces,
  UPLOAD_BYTES_PER_SECOND,
  VOICE_COPY,
  voiceItem,
  waitVoiceRows,
  watchVoice,
  type VoiceWatch,
} from '../support/m3b-voice.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');
test.describe.configure({ mode: 'serial' });

const RUN = randomBytes(4).toString('hex');
const SHAPE: SpokenShape = {
  ...{ mcq: 0, written: 0, voice: 2, durationMinutes: 30 },
  ...{ prepSeconds: 30, maxAnswerSeconds: 100, settings: STANDARD },
};
let run: M3aRun;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3B_VOICE_UPLOAD', `E2E M3b voice ${RUN}`, SHAPE, publishSpoken(SHAPE));
});
test.afterAll(() => run?.close());

/** A candidate of their own at the first spoken question. */
const atFirstQuestion = async (page: Page, who: string) => {
  const invitation = await run.invite(`${who}-${RUN}`);
  const ui = await run.candidate(page);
  const watch = watchVoice(page);
  const { sessionToken, view } = await run.enter(ui, invitation);
  const ids = { orgId: run.ctx.orgId, sessionId: view.sessionId };
  return { invitation, ui, watch, sessionToken, ids };
};
/** When a recording was whole, by the clock of the session's object: from the chain, which is written at the very end. */
const completeAt = async (sessionId: string, position: number, attempt = 1): Promise<number> => {
  const line = (await run.chain(sessionId, 60_000)).find(
    ({ kind, data }) =>
      kind === 'voice_complete' && data?.['position'] === position && data['attempt'] === attempt,
  );
  if (line === undefined) throw new Error('the recording was never complete');
  return Date.parse(line.at);
};
const attemptNow = (watch: VoiceWatch, position: number, attempt: number) =>
  watch.views.at(-1)?.find((a) => a.position === position && a.attempt === attempt);
/** Reads of this question that ask for the retake. */
const retakesAsked = (urls: readonly { path: string; url: string }[], position: number): number =>
  urls.filter(
    (r) => r.path === `/v1/session/items/${position}` && new URL(r.url).searchParams.has('retake'),
  ).length;

test('two spoken answers are recorded, saved, and kept as they were recorded', async ({ page }) => {
  test.setTimeout(180_000);
  const invitation = await run.invite(`spoken-${RUN}`);
  const ui = await run.candidate(page);
  const watch = watchVoice(page);
  const start = await run.enter(ui, invitation);
  const ids = { orgId: run.ctx.orgId, sessionId: start.view.sessionId };

  await answerBySpeaking(ui, 7);
  await expectAllTracksOff(page);
  await ui.button('Next question').click();
  await expect(ui.question(2, run.items)).toBeVisible();
  await answerBySpeaking(ui, 3);
  await expectAllTracksOff(page);
  await ui.submit();
  await expect(page.getByText(VOICE_COPY.uploadDone, { exact: true })).toBeVisible();

  const row = await waitSessionRow(
    ids.sessionId,
    'submitted',
    60_000,
    (r) => r.state === 'submitted',
  );
  const rows = await waitVoiceRows(ids.sessionId, 2);
  expect(rows.map((r) => [r.position, r.attempt])).toEqual([
    [1, 1],
    [2, 1],
  ]);
  for (const [k, seconds] of [7, 3].entries()) {
    const stored = rows[k];
    if (stored === undefined) throw new Error('a recording has no row');
    const pieces = takenPieces(watch, k + 1);
    // One piece for every 5 s that began.
    expect(pieces).toHaveLength(Math.ceil(seconds / 5));
    await expectStoredWhole(ids, stored, pieces);
    expect(stored.duration_ms).toBeGreaterThan(seconds * 1_000 - 500);
    expect(stored.duration_ms).toBeLessThan((seconds + 4) * 1_000);
  }

  const chain = await run.chain(ids.sessionId);
  expectChain(ids.sessionId, chain, row.chain_head);
  const complete = chain.filter((line) => line.kind === 'voice_complete').map((line) => line.data);
  expect(complete).toMatchObject(
    rows.map(({ position, bytes }) => ({ position, attempt: 1, bytes })),
  );
  // Nothing is left of the pieces.
  await expect
    .poll(() => storedKeys(`voice-parts/${ids.orgId}/${ids.sessionId}/`), { timeout: 30_000 })
    .toEqual([]);
});

test('without a sound for 20 s the edge offers one new question, and only the button takes it (B-17, W1-19)', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { ui, watch, ids } = await atFirstQuestion(page, 'no-sound');
  const first = await prompt(page);
  const letGo = await holdPieces(page, 1, 1);
  await beginRecording(ui);
  await recordUntil(ui, 6);
  await stopRecording(ui);
  const again = ui.button(VOICE_COPY.again);
  // 20 s in contact, told with a heartbeat (one every 10 s).
  await expect(again).toBeVisible({ timeout: 60_000 });
  await expect(voiceItem(page).getByText(VOICE_COPY.slowOffer)).toBeVisible();

  // A reload takes nothing and asks for nothing: the same question, the same offer.
  await page.reload();
  await expect(again).toBeVisible({ timeout: 30_000 });
  expect(await prompt(page)).toBe(first);
  expect(retakesAsked(ui.net.seen, 1)).toBe(0);

  await again.click();
  await expect(ui.button(VOICE_COPY.ready)).toBeVisible();
  const second = await prompt(page);
  expect(second).not.toBe(first);
  await expect(ui.question(1, run.items)).toBeVisible();
  expect(retakesAsked(ui.net.seen, 1)).toBe(1);
  await answerBySpeaking(ui, 3);
  await page.reload();
  await expectSaved(ui);
  expect(await prompt(page)).toBe(second);
  await expect(again).toHaveCount(0);

  // The first recording arrives after all: both are kept, each whole (W1-20).
  await letGo();
  await expect.poll(() => attemptNow(watch, 1, 1)?.state, { timeout: 60_000 }).toBe('complete');
  await ui.submit();
  const rows = await waitVoiceRows(ids.sessionId, 2);
  expect(rows.map((r) => [r.position, r.attempt, r.retake_reason])).toEqual([
    [1, 1, null],
    [1, 2, 'no_audio'],
  ]);
  expect(new Set(rows.map((r) => r.item_version_id)).size).toBe(2);
  for (const row of rows)
    await expectStoredWhole(ids, row, takenPieces(watch, row.position, row.attempt));
});

test('a reload while recording: what arrived is kept, and without any sound there is one new question (E7, W1-17)', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const { ui, watch, ids } = await atFirstQuestion(page, 'reload');
  const asked: string[] = [];
  page.on('dialog', (dialog) => {
    asked.push(dialog.type());
    void dialog.accept();
  });
  await beginRecording(ui);
  await recordUntil(ui, 6);
  await expect.poll(() => takenPieces(watch, 1).length).toBe(1);
  await page.reload();
  // The page warns before it goes: the recording would be cut off.
  expect(asked).toEqual(['beforeunload']);
  await expect(voiceItem(page).getByText(VOICE_COPY.cut)).toBeVisible();
  await expect(ui.button(VOICE_COPY.ready)).toHaveCount(0);
  await expectAllTracksOff(page);

  await ui.button('Next question').click();
  await expect(ui.question(2, run.items)).toBeVisible();
  const first = await prompt(page);
  await beginRecording(ui);
  await expect.poll(() => attemptNow(watch, 2, 1)?.state).toBe('open');
  await page.reload();
  expect(takenPieces(watch, 2)).toHaveLength(0);
  const again = ui.button(VOICE_COPY.again);
  await expect(again).toBeVisible({ timeout: 60_000 });
  await again.click();
  await expect(ui.button(VOICE_COPY.ready)).toBeVisible();
  expect(await prompt(page)).not.toBe(first);
  await answerBySpeaking(ui, 3);
  await ui.submit();

  const [cut, retake, ...more] = await waitVoiceRows(ids.sessionId, 2);
  if (cut === undefined || retake === undefined) throw new Error('a recording has no row');
  expect(more).toEqual([]);
  expect(cut).toMatchObject({ position: 1, attempt: 1, complete: false });
  expect(cut.sha256).toBe(takenPieces(watch, 1)[0]?.sha256);
  expect(retake).toMatchObject({ position: 2, attempt: 2, retake_reason: 'no_audio' });
  await expectStoredWhole(ids, retake, takenPieces(watch, 2, 2));
});

test('a reload on the receipt while the answer is still being sent: the rest arrives (AT-M3b-31, B-20)', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { ui, watch, ids } = await atFirstQuestion(page, 'receipt');
  page.on('dialog', (dialog) => void dialog.accept());
  const letGo = await holdPieces(page, 1, 1);
  await beginRecording(ui);
  await recordUntil(ui, 6);
  await stopRecording(ui);
  await expect(voiceItem(page)).toHaveAttribute('data-phase', 'ended');
  const reference = await ui.submit();
  const sending = page.getByText(VOICE_COPY.uploadSending, { exact: true });
  await expect(sending).toBeVisible();
  await expectAllTracksOff(page);

  await page.reload();
  await expect(ui.heading('Your test is submitted')).toBeVisible();
  await expect(page.getByTestId('receipt-ref')).toHaveText(reference);
  await expect(sending).toBeVisible();
  // Nothing was sent, and the last message waits for the recording.
  expect(takenPieces(watch, 1)).toHaveLength(0);
  expect(await run.evidence(ids.sessionId, 'chain.ndjson')).toBeNull();
  const letGoAt = Date.now();
  await letGo();
  await expect(page.getByText(VOICE_COPY.uploadDone, { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  const [row] = await waitVoiceRows(ids.sessionId, 1);
  if (row === undefined) throw new Error('the recording has no row');
  await expectStoredWhole(ids, row, takenPieces(watch, 1));
  expect(await completeAt(ids.sessionId, 1)).toBeGreaterThanOrEqual(letGoAt);
});

/** The gate (plan §12): a spoken answer is with the edge within two minutes of its submit. */
const GATE_MS = 120_000;
const SPOKEN_SECONDS = 90;

test('a 90 s answer is uploaded within two minutes of its submit at 512 kbit/s (AT-M3b-01)', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  /**
   * `submit`: how the answer is handed in. `online`: the pieces go while it is recorded; `offline`: the network is away until
   * "Stop and save"; `at once`: as offline, and the test itself is submitted with it. The three candidates speak at the same time.
   */
  const measure = async (name: 'A' | 'B' | 'C', submit: 'online' | 'offline' | 'at once') => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    try {
      const page = await context.newPage();
      const { ui, watch, ids, sessionToken } = await atFirstQuestion(page, `gate-${name}`);
      const network = await slowUpload(page);
      await beginRecording(ui);
      await expect.poll(() => attemptNow(watch, 1, 1)?.state).toBe('open');
      if (submit !== 'online') await network.online(false);
      await recordUntil(ui, SPOKEN_SECONDS);
      let submittedAt: number;
      if (submit === 'at once') {
        await stopRecording(ui);
        await expect(voiceItem(page)).toHaveAttribute('data-phase', 'ended');
        await ui.button('Submit test').click();
        await expect(ui.button('Yes, submit now')).toBeVisible();
        expect(takenPieces(watch, 1)).toHaveLength(0);
        await network.online(true);
        submittedAt = Date.now();
        await ui.button('Yes, submit now').click();
        await expect(ui.heading('Your test is submitted')).toBeVisible({ timeout: 30_000 });
      } else {
        submittedAt = await stopRecording(ui);
        if (submit === 'offline') {
          expect(takenPieces(watch, 1)).toHaveLength(0);
          await network.online(true);
        }
        await expectSaved(ui, GATE_MS);
        await ui.submit();
      }
      await expect(page.getByText(VOICE_COPY.uploadDone, { exact: true })).toBeVisible({
        timeout: GATE_MS,
      });

      const [row] = await waitVoiceRows(ids.sessionId, 1);
      if (row === undefined) throw new Error('the recording has no row');
      const pieces = takenPieces(watch, 1);
      await expectStoredWhole(ids, row, pieces);
      const wholeAt = await completeAt(ids.sessionId, 1);
      const receiptAt = Date.parse(ui.net.state.receipt?.submittedAt ?? '');
      // The limit was on: no piece was faster than the line. One that has no time would make the sum too small.
      const onTheLineMs = pieces.reduce((sum, p) => sum + (p.tookMs ?? 0), 0);
      return {
        result: {
          submit,
          ...{ recordedMs: row.duration_ms, bytes: row.bytes, pieces: pieces.length },
          submitToCompleteMs: wholeAt - submittedAt,
          sentBeforeSubmit: pieces.filter((p) => p.sentAt < submittedAt).length,
          completeAfterReceipt: wholeAt > receiptAt,
          onTheLineMs: Math.round(onTheLineMs),
          slowestPossibleMs: Math.round((row.bytes / UPLOAD_BYTES_PER_SECOND) * 1_000),
        },
        line: name === 'A' ? await measureUpload(page, sessionToken) : null,
      };
    } finally {
      await context.close();
    }
  };
  const [a, b, c] = await Promise.all([
    measure('A', 'online'),
    measure('B', 'offline'),
    measure('C', 'at once'),
  ]);

  const folder = path.resolve(import.meta.dirname, '../test-results');
  mkdirSync(folder, { recursive: true });
  const report = {
    ...{ gateMs: GATE_MS, uploadBytesPerSecond: UPLOAD_BYTES_PER_SECOND, line: a.line },
    cases: { A: a.result, B: b.result, C: c.result },
  };
  writeFileSync(path.join(folder, 'm3b-voice-upload.json'), `${JSON.stringify(report, null, 2)}\n`);

  for (const { result } of [a, b, c]) {
    expect(result.submitToCompleteMs).toBeGreaterThan(0);
    expect(result.submitToCompleteMs).toBeLessThan(GATE_MS);
    expect(result.recordedMs).toBeGreaterThan(SPOKEN_SECONDS * 1_000 - 1_000);
    // At the 32 kbit/s asked for this is 360 KB; far less would be no recording of speech.
    expect(result.bytes).toBeGreaterThan(250_000);
    expect(result.onTheLineMs).toBeGreaterThan(result.slowestPossibleMs * 0.8);
  }
  expect(a.result.sentBeforeSubmit).toBeGreaterThan(15);
  expect(b.result.sentBeforeSubmit).toBe(0);
  expect(c.result.sentBeforeSubmit).toBe(0);
  expect(c.result.completeAfterReceipt).toBe(true);
  // DC-M3b-1, again: 1 MiB at 64,000 B/s takes 16.4 s, within a fifth.
  expect(a.line?.ms).toBeGreaterThan(16_400 * 0.8);
  expect(a.line?.ms).toBeLessThan(16_400 * 1.2);
});

test('the status page lists the start photo and the spoken answers after the submit (AT-M3b-20)', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { invitation, ui, ids } = await atFirstQuestion(page, 'status');
  const lastCodeAt = Date.now();
  await answerBySpeaking(ui, 6);
  await ui.button('Next question').click();
  await expect(ui.question(2, run.items)).toBeVisible();
  await answerBySpeaking(ui, 3);
  await ui.submit();
  const rows = await waitVoiceRows(ids.sessionId, 2);
  await openStatus(run, ui, invitation, lastCodeAt);
  await expect(
    page.getByText('Your test is submitted. Your answers have been received.', { exact: true }),
  ).toBeVisible();
  await expectInventory(page, ids, rows);
  // Nothing about an outcome (rules 1 and 5).
  expect(await visibleText(page)).not.toMatch(OUTCOME_WORDS);
});
