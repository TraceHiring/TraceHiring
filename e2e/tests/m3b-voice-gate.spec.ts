// How long a spoken answer takes to the edge at 512 kbit/s (specs/m3b-candidate-experience.md AT-M3b-01, plan §12), in a real
// Chromium against the local stack. The numbers go to test-results/m3b-voice-upload.json.
// Skipped unless E2E_LOCAL=1. Synthetic data only; no failure message holds a token, link or code.
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { M3aRun } from '../support/m3a.js';
import { publishSpoken, type SpokenShape } from '../support/m3b.js';
import {
  attemptNow,
  beginRecording,
  completeAt,
  expectSaved,
  expectStoredWhole,
  measureUpload,
  recordUntil,
  slowUpload,
  STANDARD,
  stopRecording,
  takenPieces,
  UPLOAD_BYTES_PER_SECOND,
  VOICE_COPY,
  voiceItem,
  waitVoiceRows,
  watchVoice,
} from '../support/m3b-voice.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');

const RUN = randomBytes(4).toString('hex');
/** A little longer than what is spoken, so that "Stop and save" ends it and not the limit. */
const SHAPE: SpokenShape = {
  ...{ mcq: 0, written: 0, voice: 1, durationMinutes: 30 },
  ...{ prepSeconds: 30, maxAnswerSeconds: 100, settings: STANDARD },
};
let run: M3aRun;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3B_VOICE_GATE', `E2E M3b gate ${RUN}`, SHAPE, publishSpoken(SHAPE));
});
test.afterAll(() => run?.close());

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
      const invitation = await run.invite(`gate-${name.toLowerCase()}-${RUN}`);
      const ui = await run.candidate(page);
      const watch = watchVoice(page);
      const { sessionToken, view } = await run.enter(ui, invitation);
      const ids = { orgId: run.ctx.orgId, sessionId: view.sessionId };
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
      const wholeAt = await completeAt(run, ids.sessionId, 1);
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
