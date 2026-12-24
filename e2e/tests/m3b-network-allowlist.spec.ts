// What leaves the device in a whole test with the camera and the microphone on (specs/m3b-candidate-experience.md AT-M3b-25; rule 8):
// every request of the page is looked at, its address and its body. Only the start photo and the pieces of a recorded
// answer carry media, and a piece only after the edge acknowledged the start of its recording and within the bounds of B-19.
// The device check, the practice answer in it and every screen between them send none.
// Skipped unless E2E_LOCAL=1. Synthetic data only; no failure message holds a token, link, code or body.
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Seen } from '../support/candidate-ui.js';
import { env } from '../support/http.js';
import { M3aRun, typeAnswer } from '../support/m3a.js';
import { publishSpoken, type SpokenShape } from '../support/m3b.js';
import {
  answerBySpeaking,
  beginRecording,
  expectAllTracksOff,
  recordUntil,
  runDeviceCheck,
  sha256Of,
  stopRecording,
  STRICT,
  VOICE_COPY,
  voiceItem,
  watchVoice,
} from '../support/m3b-voice.js';

test.skip(process.env['E2E_LOCAL'] !== '1', 'set E2E_LOCAL=1 (scripts/e2e-local.mjs) to run');

const RUN = randomBytes(4).toString('hex');
/** The strictest preset: whatever a test can switch on, it has. */
const SHAPE: SpokenShape = {
  ...{ mcq: 1, written: 1, voice: 2, durationMinutes: 30 },
  ...{ prepSeconds: 30, maxAnswerSeconds: 60, settings: STRICT },
};
let run: M3aRun;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  run = await M3aRun.open('M3B_ALLOWLIST', `E2E M3b allow ${RUN}`, SHAPE, publishSpoken(SHAPE));
});
test.afterAll(() => run?.close());

/** VOICE_POLICY_V1 (packages/shared/src/voice-policy.ts), typed by hand. */
const PIECE_MAX_BYTES = 262_144;
const PIECES_MAX = Math.ceil(SHAPE.maxAnswerSeconds / 5) + 2;
const PIECE = /^\/v1\/session\/voice\/\d+\/\d+\/\d+$/;

/** Every request that carries JSON, and nothing else may. */
const JSON_PATHS = [
  '/v1/invite/resolve',
  '/v1/otp/request',
  '/v1/otp/verify',
  '/v1/lobby/age',
  '/v1/lobby/consent',
  '/v1/lobby/accommodations',
  '/v1/session/start',
  '/v1/session/buffer-key',
  '/v1/session/events',
  '/v1/session/submit',
];

/** Every read of the edge there is on this way, whole: an address can carry something out as well as a body (M3B-REV-25). */
const READS = [/^\/v1\/lobby\/notice$/, /^\/v1\/session\/items\/\d{1,3}$/];
/** What may stand behind the question mark, and what it may say. */
const QUERY: Record<string, RegExp> = {
  language: /^(en|hi)$/,
  afterSeq: /^\d{1,15}$/,
  retake: /^1$/,
};

/**
 * Whether a JSON value could hold a file at any depth: text longer than any id, hash, key or nonce without a space in it (base64, a
 * `data:` address), or more numbers side by side than any event has fields.
 */
const holdsAFile = (value: unknown): boolean => {
  if (typeof value === 'string') return /\S{100,}/.test(value);
  if (typeof value !== 'object' || value === null) return false;
  const inside = Object.values(value) as unknown[];
  return inside.filter((v) => typeof v === 'number').length > 32 || inside.some(holdsAFile);
};

/** What a request sends, in one word; an unknown one is named by its method and path, so the list says what it was. */
const kindOf = (r: Seen): string => {
  const what = `${r.method} ${r.path}`;
  const app = new URL(env('E2E_CANDIDATE_URL')).origin;
  const edge = new URL(env('E2E_EDGE_URL')).origin;
  if (r.origin === app) {
    return r.method === 'GET' && r.body === null && new URL(r.url).search === ''
      ? 'the app'
      : `to the app: ${what}`;
  }
  if (r.origin !== edge) return `elsewhere: ${what}`;
  const query = [...new URL(r.url).searchParams];
  if (query.some(([name, value]) => QUERY[name]?.test(value) !== true)) return `query: ${what}`;
  if (r.method === 'GET')
    return r.body === null && READS.some((read) => read.test(r.path)) ? 'a read' : what;
  if (r.body === null) return `a body nobody could look at: ${what}`;
  if (r.method === 'PUT' && r.path === '/v1/lobby/photo') return 'the photo';
  if (r.method === 'PUT' && PIECE.test(r.path)) return 'a piece';
  if (r.method !== 'POST') return what;
  if (r.path === '/v1/lobby/netcheck')
    return r.body.length === 65_536 && r.body.every((b) => b === 0)
      ? 'zeros'
      : `not zeros: ${what}`;
  if (!JSON_PATHS.includes(r.path) || !r.contentType.startsWith('application/json')) return what;
  let sent: unknown;
  try {
    sent = JSON.parse(r.body.toString('utf8'));
  } catch {
    return `no JSON: ${what}`;
  }
  return holdsAFile(sent) ? `like a file: ${what}` : 'json';
};

test('only the start photo and the recorded answers carry media (rule 8)', async ({ page }) => {
  test.setTimeout(240_000);
  const invitation = await run.invite(`allow-${RUN}`);
  const ui = await run.candidate(page);
  const watch = watchVoice(page);
  /** What was sent since the last call. */
  let from = 0;
  const since = (): string[] => {
    const kinds = ui.net.seen.slice(from).map(kindOf);
    from = ui.net.seen.length;
    return [...new Set(kinds)].sort();
  };

  await ui.openLink(invitation.token, run.test.name);
  await run.codeOnly(ui, invitation);
  await ui.consent(await ui.declareAdult());
  expect(since()).toEqual(['a read', 'json', 'the app']);

  await test.step('the device check, with the camera on and a practice answer recorded', async () => {
    await runDeviceCheck(ui);
    await ui.button('Try a practice voice answer').click();
    await beginRecording(ui);
    await recordUntil(ui, 6);
    await stopRecording(ui);
    await expect(
      page.getByText('Your practice answer is recorded on this device only.', { exact: true }),
    ).toBeVisible();
    await page.getByLabel(/^Type a word here/).fill('namaste');
    await ui.checkDevice();
    await expectAllTracksOff(page);
    // The app's own files may still load; the zeros measure the connection.
    expect(since().filter((kind) => kind !== 'the app' && kind !== 'a read')).toEqual(['zeros']);
  });

  await ui.acceptRules();
  await ui.takePhoto();
  await ui.startTest(run.items);
  await ui.option('The correct option').check();
  await ui.button('Next question').click();
  await typeAnswer(ui, 'A queue with a retry and an idempotent handler.', 5);
  await ui.button('Notes').click();
  await page.getByLabel('Your notes').fill('Only for me.');
  await ui.button('Something happened?').click();
  await ui.button('I had to step away').click();
  // The answers, the notes and the diary leave as events, and nothing else does.
  await expect
    .poll(() => ui.net.seen.slice(from).filter((r) => r.path === '/v1/session/events').length, {
      timeout: 40_000,
    })
    .toBeGreaterThan(3);
  expect(watch.pieces).toHaveLength(0);

  await ui.button('Next question').click();
  await expect(ui.question(3, run.items)).toBeVisible();
  await answerBySpeaking(ui, 6);
  await ui.button('Next question').click();
  await expect(ui.question(4, run.items)).toBeVisible();
  // Submitted while it is being recorded: the rest goes after the end, from the receipt (B-20).
  await beginRecording(ui);
  await recordUntil(ui, 6);
  await expect(voiceItem(page)).toHaveAttribute('data-phase', 'recording');
  await ui.submit();
  await expect(page.getByText(VOICE_COPY.uploadDone, { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expectAllTracksOff(page);
  expect(since()).toEqual(['a piece', 'a read', 'json', 'the app', 'the photo'].sort());
  expect(ui.net.sockets).toEqual([]);

  await test.step('the photo', () => {
    const photos = ui.net.seen.filter((r) => kindOf(r) === 'the photo');
    expect(photos).toHaveLength(1);
    const body = photos[0]?.body ?? Buffer.alloc(0);
    expect(body.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(true);
    expect(body.length).toBeLessThanOrEqual(512_000);
  });

  await test.step('the pieces', () => {
    const starts = ui.net.batches.flatMap((b) =>
      (b.events as unknown as { seq: number; kind: string; item?: number; attempt?: number }[])
        .filter((e) => e.kind === 'voice.start' && !b.refusedSeqs.includes(e.seq))
        .map((e) => ({ name: `${e.item}/${e.attempt}`, at: b.at })),
    );
    expect(starts.map((s) => s.name)).toEqual(['3/1', '4/1']);
    expect(watch.pieces.length).toBeGreaterThanOrEqual(4);
    for (const p of watch.pieces) {
      const start = starts.find((s) => s.name === `${p.position}/${p.attempt}`);
      if (start === undefined) throw new Error('a piece of a recording that never began');
      expect(p.sentAt).toBeGreaterThanOrEqual(start.at);
      expect(p.mime).toBe('audio/webm;codecs=opus');
      expect(p.chunk).toBeLessThan(PIECES_MAX);
      expect(p.body.length).toBeGreaterThan(0);
      expect(p.body.length).toBeLessThanOrEqual(PIECE_MAX_BYTES);
      expect(sha256Of(p.body)).toBe(p.sha256);
    }
  });
});
