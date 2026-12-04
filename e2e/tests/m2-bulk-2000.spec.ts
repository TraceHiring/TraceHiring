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
//   ticks           cron POSTs sent; tick_errors those not answered 2xx; tick_outcomes the handler outcome (or HTTP
//                   status) of each, comma-separated.
//   claims_per_tick rows claimed per tick: audit_log `message.queued` rows of the drive's invite messages (written by
//                   the outbound_messages_audit trigger inside the claim transaction, so they share its now()), grouped
//                   by occurred_at (= one claim transaction) and given to the last tick sent at or before it.
//   reclaim_count   invite messages claimed more than once (R4-7): more than one `message.queued` audit row, or a
//                   queued_at that differs from the first one's occurred_at. claim_due_messages sets queued_at = now()
//                   on every claim, but a reclaim (queued -> queued) changes no status and so writes no audit row; the
//                   moved queued_at is what shows it. Expected 0.
//   duplicate_send_count  sends beyond one per message (R4-7): for each invite message, delivery rows in
//                   message_events beyond the first, plus message_events_unmatched rows of provider `loadsim` for this
//                   org received since the drive was created. record_send applies and deletes an early event of the
//                   provider message id it stores (set once), so after every message is delivered a remaining unmatched
//                   event belongs to a second provider message: a second send. Expected 0.
//   retries         sum(attempts - 1) over the delivered invite messages (record_send and record_send_failure each add
//                   one attempt; transient load-sim failures only, so every retry is transient).
//   queue_ops_estimate  DC-M2-3: writes (one enqueue per claim: claimed messages + reclaim_count) + reads (one consumer
//                   delivery per attempt: sum(attempts)) + deletes (one ack per delivered message). A lower bound: a
//                   send deferred by the per-isolate rate limiter is retried through the Queue without an attempt, so
//                   it is not in the database. queue_ops_plan is the plan allowance, 3 per message.
//   unaudited_claims  invite messages with no `message.queued` audit row (expected 0).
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
//   upload/UploadView.tsx:269     "Invited: n";  :326 button "Finish upload";  :302 status "Upload finished."
//   upload/UploadView.tsx:306     alert (a failure)
//
// Skipped unless E2E_TEST_SCHEDULED=1 (only `scripts/e2e-local.mjs --test-scheduled` sets it, with
// E2E_JOBS_SCHEDULED_URL; L5). Synthetic data only; nothing printed holds a secret, an address or a name.
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { env, requireLocalHosts, sleep } from '../support/http.js';
import {
  claimsPerTick,
  createScheduledDrive,
  driveProgress,
  inviteCsv,
  listInvitations,
  publishPoolTest,
  runFacts,
  tick,
  type DriveProgress,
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
/** Plan allowance for DC-M2-3: write, read and delete per message. */
const QUEUE_OPS_PER_MESSAGE_PLAN = 3;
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
      await page.getByRole('button', { name: 'Finish upload', exact: true }).click();
      const done = page.getByText('Upload finished.', { exact: true });
      await expect(done.or(failure)).toBeVisible({ timeout: 120_000 });
      await expect(done).toBeVisible({ timeout: 1_000 });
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
    try {
      facts = runFacts(values.orgId, drive.driveId);
    } catch {
      facts = null; // the measurement below still records what the spec saw
    }
    const f = facts;
    const at = (ms: number): number => (ms > 0 && clock.t0 > 0 ? ms - clock.t0 : 0);
    const writes = f === null ? 0 : f.claimed + f.reclaimCount;
    const reads = f?.attempts ?? 0;
    const deletes = f?.delivered ?? 0;
    const spanMs = f === null ? 0 : f.lastDeliveredMs - f.firstClaimMs;
    recordMeasurement(testInfo, 'm2-at01', {
      elapsed_ms:
        f !== null && f.delivered === ROWS ? at(f.lastDeliveredMs) : Date.now() - clock.t0,
      observed_ms: clock.observedMs,
      upload_ms: clock.uploadMs,
      limit_ms: LIMIT_MS,
      rows: ROWS,
      invitations: progress.invitations,
      delivered: f?.delivered ?? progress.delivered,
      lost: progress.lost,
      ticks: ticks.length,
      tick_errors: ticks.filter((t) => !t.ok).length,
      tick_outcomes: ticks.map((t) => t.outcome ?? String(t.status)).join(','),
      claims_per_tick: claimsPerTick(ticks, f?.claimTransactions ?? []).join(','),
      claim_transactions: f?.claimTransactions.length ?? 0,
      first_claim_ms: at(f?.firstClaimMs ?? 0),
      last_sent_ms: at(f?.lastSentMs ?? 0),
      delivered_per_s:
        f !== null && spanMs > 0 ? Math.round((f.delivered / spanMs) * 100_000) / 100 : 0,
      reclaim_count: f?.reclaimCount ?? -1,
      duplicate_send_count: f === null ? -1 : f.duplicateDeliveryEvents + f.unmatchedEvents,
      duplicate_delivery_events: f?.duplicateDeliveryEvents ?? -1,
      unmatched_events: f?.unmatchedEvents ?? -1,
      unaudited_claims: f?.unaudited ?? -1,
      retries: f?.retries ?? -1,
      attempts: reads,
      queue_writes: writes,
      queue_reads: reads,
      queue_deletes: deletes,
      queue_ops_estimate: writes + reads + deletes,
      queue_ops_per_message: Math.round(((writes + reads + deletes) / ROWS) * 100) / 100,
      queue_ops_plan: ROWS * QUEUE_OPS_PER_MESSAGE_PLAN,
      finished,
    });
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
