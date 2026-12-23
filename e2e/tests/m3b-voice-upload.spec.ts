// Spoken answers in a real Chromium against the local stack (specs/m3b-candidate-experience.md B-15 to B-21, §4.4): from "I'm
// ready" to the recording in the bucket and its row in the database.
// The fake microphone plays a file with the loudness steps of speech (support/fake-speech.ts).
// Skipped unless E2E_LOCAL=1. Synthetic data only; no failure message holds a token, link or code.
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { M3aRun, expectChain, waitSessionRow } from '../support/m3a.js';
import { publishSpoken, type SpokenShape } from '../support/m3b.js';
import {
  answerBySpeaking,
  expectAllTracksOff,
  expectStoredWhole,
  STANDARD,
  storedKeys,
  takenPieces,
  VOICE_COPY,
  waitVoiceRows,
  watchVoice,
} from '../support/m3b-voice.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');
test.describe.configure({ mode: 'serial' });

const RUN = randomBytes(4).toString('hex');
const SHAPE: SpokenShape = {
  ...{ mcq: 0, written: 0, voice: 2, durationMinutes: 30 },
  ...{ prepSeconds: 30, maxAnswerSeconds: 90, settings: STANDARD },
};
let run: M3aRun;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3B_VOICE_UPLOAD', `E2E M3b voice ${RUN}`, SHAPE, publishSpoken(SHAPE));
});
test.afterAll(() => run?.close());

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
