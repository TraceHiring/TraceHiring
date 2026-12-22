// AT-M2-01 (exit gate, ABH-13, MEASURE; specs/m2-scheduling-invites.md AT-M2-01, R2-6, R4-7, R5-10, R5-20, R5-28;
// M2 BUILD 4 lead decisions L5, L6, L7): a generated 2,000-row CSV is uploaded through the recruiter UI to a scheduled
// drive whose default version draws from a pool >= 10x the draw; the spec drives the jobs cron itself and passes only
// when 2,000 invitations exist and ALL 2,000 `invite` messages are `delivered` within 600 s of the first rows batch,
// each visible on the drive's paged invitation list. Figures go to `<output dir>/m2-at01.json` (support/m1-pace.ts
// recordMeasurement) and to test annotations, for spec §8 and DC-M2-3 (L8).
//
// Stack: scripts/e2e-local.mjs --test-scheduled (the dispatch-only CI job e2e-m2-bulk). The jobs Worker runs the
// load-sim provider with transient failures only (L2, L3: MESSAGING_EMAIL_PROVIDER=loadsim,
// MESSAGING_LOADSIM_PROFILE=transient_only), the Queue runs inside `wrangler dev`, and the cron is this spec POSTing
// E2E_JOBS_SCHEDULED_URL (DC-M2-6) at t0 + 60 s, t0 + 120 s, ... (the worst phase a real every-minute cron can have).
//
// Definitions (t0 = wall-clock time of the browser's first `POST …/uploads/:uploadId/rows`, seen by page.on('request')):
//   elapsed_ms      max(outbound_messages.delivered_at) over the drive's `invite` messages, minus t0. delivered_at is
//                   the load-sim delivery event's time (record_message_event). The gate: elapsed_ms <= 600000.
//   observed_ms     when this spec's polling (every 5 s) first saw 2,000 delivered, minus t0 (an upper bound).
//   upload_ms       t0 until the upload screen says "Upload finished." (all batches sent and the upload completed).
//   ticks           cron POSTs sent; tick_errors those not answered 2xx with handler outcome `ok` (a missing outcome
//                   is an error, SPEC-H-1); tick_outcomes the handler outcome (or HTTP status) of each, comma-separated.
//   Clocks          elapsed_ms is host against host: t0 is the browser's request and delivered_at the load-sim event's
//                   own time, both on the host. Claim (audit occurred_at) and send (sent_at) times are the database's
//                   now(), the container's clock: db_clock_offset_ms (database minus host, mean of a clock_timestamp()
//                   read just before the upload starts and one at the end; db_clock_drift_ms the end read minus the
//                   first) moves them onto the host clock before first_claim_ms, last_sent_ms, delivered_per_s
//                   (delivered / (last delivery - first claim)) and claims_per_tick are computed (DB-H-4, SPEC-H-5).
//   claims_per_tick rows claimed per tick: audit_log `message.queued` rows of the drive's invite messages (written by
//                   the outbound_messages_audit trigger inside the claim transaction, so they share its now()), grouped
//                   by occurred_at (= one claim transaction) and given to the last tick sent at or before it.
//   reclaim_count   invite messages claimed more than once (R4-7): more than one `message.queued` audit row, or a
//                   queued_at that differs from the first one's occurred_at. claim_due_messages sets queued_at = now()
//                   on every claim, but a reclaim (queued -> queued) changes no status and so writes no audit row; the
//                   moved queued_at is what shows it. Expected 0, and structurally so (reclaim_count_note): a reclaim
//                   needs a row still queued 15 min after its claim, longer than the run.
//   duplicate_send_count  sends beyond one per message (R4-7): for each invite message, delivery rows in
//                   message_events beyond the first, plus message_events_unmatched rows of provider `loadsim` for this
//                   org received since the drive was created. record_send applies and deletes an early event of the
//                   provider message id it stores (set once), so after every message is delivered a remaining unmatched
//                   event belongs to a second provider message: a second send. Expected 0.
//   retries         sum(attempts - 1) over the delivered invite messages (record_send and record_send_failure each add
//                   one attempt; transient load-sim failures only, so every retry is transient).
//   queue_ops_estimate  DC-M2-3: writes (one enqueue per claim: claimed messages + reclaim_count) + reads (one consumer
//                   delivery per attempt: queue_reads = sum(attempts)) + deletes (one ack per delivered message). A
//                   lower bound (queue_ops_note): a db_error retry before the send, an in-flight retry (the same
//                   claim already being handled) and a rate deferral each use a Queue delivery without an attempt, so
//                   none is in the database. queue_ops_expected is the spec's estimate (about 2,000 x 3, §8 DC-M2-3),
//                   not Cloudflare's plan allowance.
//   unaudited_claims  invite messages with no `message.queued` audit row (expected 0).
//   still_queued    the drive's outbound messages still `queued` at the end; still_queued_after_failure those with an
//                   attempt recorded (a retry that never landed), still_queued_past_lease those claimed more than 12 min
//                   ago (a delivery now acks `messaging.claim_expiring` without a send; the jobs log in
//                   e2e/test-results/stack-logs has the line), still_queued_codes their last_error_code counts.
//   local_max_concurrency_enforced  false: miniflare's Queue broker has no max_concurrency option (DB-H-3), so the
//                   local run does not prove the "max_concurrency": 1 of workers/jobs/wrangler.jsonc.
//
// Set-up (not timed): the M2_BULK recruiter signs in through the app's own screens (L6; support/recruiter-ui.ts), then
// the api builds a published test whose one section draws 1 item from a 12-item pool (support/m2-bulk.ts) and a
// scheduled drive (opens now, 7 days, 4 slots of 600 seats an hour apart three days ahead, then publish). The CSV has
// 500 rows per slot, names of letters, `@loadsim.test` addresses unique to the run, 18_or_older `yes`, no phone. It is
// written into this test's output dir (git-ignored) and deleted at the end; m2-at01.json is kept.
//
// Labels used (apps/recruiter/src/drives):
//   DriveDetails.tsx:138          link "Invite candidates"
//   upload/UploadView.tsx:373     heading (2) "Invite candidates";  :193 field "Invite file (CSV)"
//   upload/UploadView.tsx:234-237 "Rows in file: n", "Ready to send: n";  :252 button "Start upload"
//   upload/UploadView.tsx:269     "Invited: n";  :302 status "Upload finished." (no held rows: the screen completes by
//                                 itself);  :326 button "Finish upload" (phase `ready`, held rows only; support/m2-bulk.ts
//                                 finishUpload clicks it only if it appears)
//   upload/UploadView.tsx:310     alert (a failure)
//
// Skipped unless E2E_TEST_SCHEDULED=1 (only `scripts/e2e-local.mjs --test-scheduled` sets it, with
// E2E_JOBS_SCHEDULED_URL; L5). Synthetic data only; nothing printed holds a secret, an address or a name.
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { env, requireLocalHosts, sleep } from '../support/http.js';
import {
  createScheduledDrive,
  driveProgress,
  endState,
  finishUpload,
  inviteCsv,
  listInvitations,
  publishPoolTest,
  readDbClockOffset,
  runFacts,
  runMeasurement,
  tick,
  type DriveProgress,
  type EndState,
  type RunFacts,
  type TickResult,
} from '../support/m2-bulk.js';
import { recordMeasurement } from '../support/m1-pace.js';
import { m1Api, m1User, readM1Env } from '../support/m1-ui.js';
import { restClient, seedSession, signInThroughUi } from '../support/recruiter-ui.js';

test.skip(
  process.env['E2E_TEST_SCHEDULED'] !== '1',
  'set E2E_TEST_SCHEDULED=1 (node scripts/e2e-local.mjs --test-scheduled) to run AT-M2-01',
);

/** AT-M2-01: 2,000 invites delivered within 600 s of the first batch. */
const ROWS = 2_000;
const LIMIT_MS = 600_000;
const TICK_MS = 60_000;
const POLL_MS = 5_000;
/** How long past the limit the spec keeps ticking and polling, so a near miss is measured rather than cut off. */
const GRACE_MS = 120_000;
const SLOTS = 4;
const CAPACITY = 600;
/** Lower-case hex: it goes into the addresses and names of the run's objects. */
const RUN = randomBytes(4).toString('hex');
const ROWS_PATH = /^\/v1\/orgs\/[^/]+\/drives\/[^/]+\/uploads\/[^/]+\/rows$/;

test('AT-M2-01: 2,000 CSV invites are delivered within 600 s of the first batch', async ({
  browser,
  context,
  page,
  request,
}, testInfo) => {
  // The gate is elapsed_ms; the timeout only bounds set-up + upload + 600 s + grace + the final list read.
  test.setTimeout(1_500_000);
  const values = readM1Env();
  const scheduledUrl = env('E2E_JOBS_SCHEDULED_URL');
  requireLocalHosts({ E2E_JOBS_SCHEDULED_URL: scheduledUrl });
  const user = m1User(values, 'E2E_M2_BULK_EMAIL');

  // ---- sign in, the test, the drive (not timed) -------------------------------------------------------------------
  const session = await signInThroughUi(browser, values.recruiterUrl, user, 'bulk recruiter');
  await seedSession(context, values.recruiterUrl, session);
  await page.goto('/tests');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible({ timeout: 30_000 });
  const api = m1Api(values, request, page);
  const rest = restClient(request, values.supabaseUrl, values.publishableKey);
  const poolTest = await publishPoolTest(api, rest, RUN);
  const drive = await createScheduledDrive(api, poolTest, RUN, {
    slots: SLOTS,
    capacity: CAPACITY,
    expectedCandidates: ROWS,
  });

  const dir = path.join(testInfo.outputDir, 'bulk-2000');
  mkdirSync(dir, { recursive: true });
  const csvPath = path.join(dir, 'invites.csv');
  writeFileSync(csvPath, inviteCsv(RUN, ROWS, drive.slotTimes));

  const clock = { t0: 0, uploadMs: 0, observedMs: 0, done: false };
  const ticks: TickResult[] = [];
  let driverError: unknown = null;
  let progress: DriveProgress = { invitations: 0, invites: 0, delivered: 0, lost: 0 };
  let facts: RunFacts | null = null;
  let end: EndState | null = null;
  /** clock_timestamp() offsets from the host clock (DB-H-4): one just before the upload starts, one at the end. */
  const offsets: number[] = [];
  const readOffset = (): void => {
    try {
      offsets.push(readDbClockOffset());
    } catch {
      // diagnostics only: the record says db_clock_read false
    }
  };
  let finished = false;
  try {
    // ---- open the upload screen and check the file (not timed) ----------------------------------------------------
    await page.goto(`/drives/${drive.driveId}`);
    await page.getByRole('link', { name: 'Invite candidates', exact: true }).click();
    await expect(
      page.getByRole('heading', { level: 2, name: 'Invite candidates', exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Invite file (CSV)', { exact: true }).setInputFiles(csvPath);
    const failure = page.getByRole('alert');
    const ready = page.getByText(`Ready to send: ${String(ROWS)}`, { exact: true });
    await expect(ready.or(failure)).toBeVisible({ timeout: 60_000 });
    await expect(ready).toBeVisible({ timeout: 1_000 });
    await expect(page.getByText(`Rows in file: ${String(ROWS)}`, { exact: true })).toBeVisible();

    // ---- the run (timed from the first rows POST) -----------------------------------------------------------------
    readOffset();
    page.on('request', (r) => {
      if (clock.t0 !== 0 || r.method() !== 'POST') return;
      if (ROWS_PATH.test(new URL(r.url()).pathname)) clock.t0 = Date.now();
    });
    await page.getByRole('button', { name: 'Start upload', exact: true }).click();

    // The cron driver: a tick at t0 + k x 60 s until every invite is delivered or the limit plus grace has passed.
    const driver = (async () => {
      try {
        const waitUntil = Date.now() + 120_000;
        while (clock.t0 === 0 && !clock.done) {
          if (Date.now() > waitUntil) throw new Error('the upload sent no rows within 120 s');
          await sleep(100);
        }
        for (let k = 1; !clock.done; k += 1) {
          const due = clock.t0 + k * TICK_MS;
          if (due > clock.t0 + LIMIT_MS + GRACE_MS) return;
          while (Date.now() < due && !clock.done) await sleep(Math.min(500, due - Date.now()));
          if (clock.done) return;
          ticks.push(await tick(request, scheduledUrl));
        }
      } catch (error) {
        driverError = error;
      }
    })();

    try {
      const invited = page.getByText(`Invited: ${String(ROWS)}`, { exact: true });
      await expect(invited.or(failure)).toBeVisible({ timeout: 300_000 });
      await expect(invited).toBeVisible({ timeout: 1_000 });
      // Run 2: with no held rows the screen completes by itself ("Finish upload" never appears).
      await finishUpload(page, 120_000);
      clock.uploadMs = Date.now() - clock.t0;

      // Poll the database until every invite is delivered, one can no longer be, or the limit plus grace has passed.
      for (;;) {
        progress = driveProgress(drive.driveId);
        if (progress.invitations === ROWS && progress.delivered === ROWS) {
          clock.observedMs = Date.now() - clock.t0;
          finished = true;
          break;
        }
        if (progress.lost > 0 || driverError !== null) break;
        if (Date.now() > clock.t0 + LIMIT_MS + GRACE_MS) break;
        await sleep(POLL_MS);
      }
    } finally {
      clock.done = true;
      await driver;
    }
  } finally {
    readOffset();
    try {
      facts = runFacts(values.orgId, drive.driveId);
    } catch {
      facts = null; // the measurement below still records what the spec saw
    }
    try {
      end = endState(values.orgId, drive.driveId);
    } catch {
      end = null;
    }
    const first = offsets[0] ?? 0;
    const last = offsets[offsets.length - 1] ?? first;
    recordMeasurement(
      testInfo,
      'm2-at01',
      runMeasurement({
        rows: ROWS,
        limitMs: LIMIT_MS,
        t0: clock.t0,
        uploadMs: clock.uploadMs,
        observedMs: clock.observedMs,
        nowMs: Date.now(),
        progress,
        facts,
        ticks,
        dbClock: {
          offsetMs:
            offsets.length === 0
              ? 0
              : Math.round(offsets.reduce((a, b) => a + b, 0) / offsets.length),
          driftMs: last - first,
          read: offsets.length > 0,
        },
        end,
        finished,
      }),
    );
    rmSync(csvPath, { force: true });
  }

  // ---- the gate ---------------------------------------------------------------------------------------------------
  if (driverError !== null) throw driverError;
  expect(ticks.every((t) => t.ok)).toBe(true);
  expect(progress.invitations).toBe(ROWS);
  expect(progress.lost).toBe(0);
  if (facts === null) throw new Error('the run facts could not be read');
  const f: RunFacts = facts;
  expect(f.delivered).toBe(ROWS);
  expect(f.lastDeliveredMs - clock.t0).toBeLessThanOrEqual(LIMIT_MS);
  // R4-7: no message was claimed twice or sent twice.
  expect(f.unaudited).toBe(0);
  expect(f.reclaimCount).toBe(0);
  expect(f.duplicateDeliveryEvents + f.unmatchedEvents).toBe(0);

  // Each invitation is visible to the recruiter with its invite delivered (paged list, R5-31). Counts only, so a
  // failure prints no row.
  const listed = await listInvitations(api, drive.driveId);
  expect(listed.length).toBe(ROWS);
  expect(new Set(listed.map((r) => r.invitationId)).size).toBe(ROWS);
  expect(listed.filter((r) => r.delivery.invite !== 'delivered').length).toBe(0);
});
