// Playwright config for the D1 end-to-end slice (specs/d1-demo-slice.md §7.2, §7.3, D1-17). Chromium only, a fake
// camera. Six projects, chosen by the run:
//  - `local` (E2E_LOCAL=1, scripts/e2e-local.mjs): every spec but the m3a-*.spec.ts ones, one at a time, then
//    `local-m3a`: the m3a-*, m3b-*, m4-* and m5-*.spec.ts ones that are neither chaos nor a measurement, up to five files at the
//    same time (they mostly wait for real time to pass: a 5-minute deadline, a suspension). Both inside 25 minutes;
//  - `m3a-chaos` (E2E_LOCAL=1 and E2E_M3A_CHAOS=1, scripts/e2e-local.mjs --pg-fault-proxy; M3a A-25): only those, with
//    a JSON report that script reads, so a run in which no chaos spec ran cannot pass;
//  - `measure` (E2E_LOCAL=1 and E2E_MEASURE=1; M4 and M5): the three specs that measure a time, one after the other on a quiet
//    machine, and never in another run;
//  - `phone` (E2E_LOCAL=1 and E2E_PHONE=1, scripts/e2e-local.mjs --phone; M3b DC-M3b-3): the folder `phone` only, where a
//    person takes a test on a real phone; no browser of this computer opens;
//  - `staging` (E2E_STAGING=1): tests/d1-slice.spec.ts only, with no trace ever kept (no secret in an artifact).
// Record mode (E2E_RECORD=1, §7.3): headed, `slowMo` 250, 1280x720, video on; the slice adds captions and pauses.
// Nothing here reads a secret; the base URL comes from the environment with a local default.
import { defineConfig, devices, type PlaywrightTestProject } from '@playwright/test';
import { fakeSpeechFile } from './support/fake-speech.js';

/** Recruiter app origin: `E2E_RECRUITER_URL`, else the local `vite preview` port pinned in apps/recruiter (F9). */
const baseURL = process.env['E2E_RECRUITER_URL'] ?? 'http://localhost:5174';
const STAGING = process.env['E2E_STAGING'] === '1';
const RECORD = process.env['E2E_RECORD'] === '1';
if (STAGING && process.env['E2E_LOCAL'] === '1') {
  throw new Error('set E2E_LOCAL=1 or E2E_STAGING=1, not both');
}
const CHAOS = process.env['E2E_M3A_CHAOS'] === '1';
if (CHAOS && process.env['E2E_LOCAL'] !== '1') {
  throw new Error('E2E_M3A_CHAOS=1 needs E2E_LOCAL=1');
}
const PHONE = process.env['E2E_PHONE'] === '1';
if (PHONE && process.env['E2E_LOCAL'] !== '1') {
  throw new Error('E2E_PHONE=1 needs E2E_LOCAL=1');
}
const MEASURE = process.env['E2E_MEASURE'] === '1';
if (MEASURE && process.env['E2E_LOCAL'] !== '1') {
  throw new Error('E2E_MEASURE=1 needs E2E_LOCAL=1');
}
if ([CHAOS, PHONE, MEASURE].filter(Boolean).length > 1) {
  throw new Error('set one of E2E_M3A_CHAOS, E2E_PHONE and E2E_MEASURE');
}
const CHAOS_REPORT =
  process.env['E2E_M3A_CHAOS_TRY'] === '1'
    ? './test-results/m3a-chaos-try.json'
    : './test-results/m3a-chaos.json';
/** The specs that run in real time for 20 minutes or more (specs/m3a-session-authority.md A-25). */
const CHAOS_SPECS = /m3a-chaos-[^/\\]*\.spec\.ts$/;
/** The specs that measure a time (AT-M4-11, AT-M4-35, AT-M5-01): nothing else may run beside them. */
const MEASURE_SPECS = /(?:m4-capture-latency|m4-band-latency|m5-fast-score)\.spec\.ts$/;
/** The other specs of M3a to M5: each file has its own recruiter, test and candidates, so files can run side by side. */
const M3A_SPECS =
  /(?:m3a-(?!chaos-)|m3b-|m4-(?!capture-latency\.|band-latency\.)|m5-(?!fast-score\.))[^/\\]*\.spec\.ts$/;
const VIEWPORT = { width: 1280, height: 720 };
/** A synthetic camera feed and microphone, and no permission prompt (candidate start photo, RT-9). */
const FAKE_MEDIA = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];
if (STAGING) {
  // SEC-W5-1: Playwright 1.63 writes an aria snapshot of the first open page into error-context.md when a test
  // fails (ArtifactsRecorder._takePageSnapshot, on context close and at test end); the snapshot holds input values.
  // This variable is the only switch for that path. Set here, before any worker starts, so CI needs no extra env.
  // A failed locator assertion carries its own snapshot regardless: the slice's sign-in rethrows every failure as a
  // fresh constant error, so that snapshot never reaches a report (support/recruiter-ui.ts).
  process.env['PLAYWRIGHT_NO_COPY_PROMPT'] = '1';
}

const local: PlaywrightTestProject = {
  name: 'local',
  testIgnore: [CHAOS_SPECS, M3A_SPECS, MEASURE_SPECS],
  // One serial spec runs the whole slice (D1-17), and some specs measure time.
  workers: 1,
  use: {
    ...devices['Desktop Chrome'],
    // Traces record filled values and network bodies (passwords, TOTP codes, tokens), so they are off unless a
    // local run asks for them (d1 bindings security review F8).
    trace: process.env['E2E_TRACE'] === '1' ? 'retain-on-failure' : 'off',
  },
};

const localM3a: PlaywrightTestProject = {
  name: 'local-m3a',
  testMatch: M3A_SPECS,
  dependencies: ['local'],
  // Five browsers at once on a small CI runner: a screen may take longer than the 5 s default.
  expect: { timeout: 15_000 },
  workers: 5,
  // M3b: spoken answers are recorded from a file with the loudness steps of speech (DC-M3b-2).
  use: {
    ...local.use,
    launchOptions: {
      args: [...FAKE_MEDIA, `--use-file-for-fake-audio-capture=${fakeSpeechFile()}`],
    },
  },
};

const chaos: PlaywrightTestProject = {
  name: 'm3a-chaos',
  testMatch: CHAOS_SPECS,
  workers: 1,
  expect: { timeout: 15_000 },
  ...(local.use === undefined ? {} : { use: local.use }),
};

const measure: PlaywrightTestProject = {
  name: 'measure',
  testMatch: MEASURE_SPECS,
  workers: 1,
  ...(localM3a.use === undefined ? {} : { use: localM3a.use }),
};

const phone: PlaywrightTestProject = {
  name: 'phone',
  testDir: './phone',
  use: { trace: 'off', video: 'off' },
};

const staging: PlaywrightTestProject = {
  name: 'staging',
  testMatch: /d1-slice\.spec\.ts$/,
  // A candidate request from the CI runner to the Mumbai database takes 5-9 s (run 39762460219), so an assertion
  // waits as long as the candidate app's own request timeout (apps/candidate/src/api.ts) instead of the 5 s default.
  expect: { timeout: 30_000 },
  use: {
    ...devices['Desktop Chrome'],
    // A staging run never keeps or uploads a trace, whatever E2E_TRACE says.
    trace: 'off',
    permissions: ['camera', 'clipboard-read', 'clipboard-write'],
    // SEC-W5-1: a stuck action or navigation throws within 20 s, so the sign-in helper's `finally` closes its
    // context long before the test timeout (an explicit assertion timeout in the spec still wins).
    actionTimeout: 20_000,
    navigationTimeout: 20_000,
  },
};

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  // The tests of one file always run in order; only the local-m3a project runs files side by side.
  fullyParallel: false,
  workers: STAGING || CHAOS || RECORD || PHONE || MEASURE ? 1 : 5,
  forbidOnly: process.env['CI'] !== undefined,
  retries: 0,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: './playwright-report' }],
    // scripts/e2e-local.mjs CHAOS_REPORT, or CHAOS_TRY_REPORT for a local try.
    ...(CHAOS ? [['json', { outputFile: CHAOS_REPORT }] as const] : []),
  ],
  use: {
    baseURL,
    video: RECORD ? { mode: 'on', size: VIEWPORT } : 'on',
    viewport: VIEWPORT,
    headless: !RECORD,
    launchOptions: {
      args: FAKE_MEDIA,
      ...(RECORD ? { slowMo: 250 } : {}),
    },
  },
  projects: STAGING
    ? [staging]
    : CHAOS
      ? [chaos]
      : PHONE
        ? [phone]
        : MEASURE
          ? [measure]
          : [local, localM3a],
});
