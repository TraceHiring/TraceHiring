// The set-up, the cron driver and the database reads of AT-M2-01 (e2e/tests/m2-bulk-2000.spec.ts; specs/
// m2-scheduling-invites.md AT-M2-01, R5-10, R5-20, R5-28; M2 BUILD 4 lead decisions L5, L7). Local stack only
// (scripts/e2e-local.mjs --test-scheduled). Everything here is synthetic: the run tag is random hex, the names are
// letters, the addresses are `@loadsim.test` (the load-sim provider accepts nothing else and sends nothing).
//
// Api calls follow support/m1-api.ts (Bearer aal2 token re-read from the signed-in page; failures carry the step, the
// HTTP status and the constant error code only). Database reads go through support/db.ts `readDb` (docker psql as
// postgres inside a read-only transaction that is rolled back; uuids only as variables; SQLSTATE only on failure), so
// no row value reaches a log: the reads below return counts and epoch milliseconds only.
import type { APIRequestContext, Page } from '@playwright/test';
import { jsonOf } from './http.js';
import { addPoolItems, bankKey, seedBank, type M1Api } from './m1-api.js';
import { readDb } from './db.js';
import type { Rest } from './recruiter-ui.js';

const orgUrl = (c: M1Api, path: string): string => `${c.api}/v1/orgs/${c.orgId}${path}`;
const bearer = async (c: M1Api) => ({ Authorization: `Bearer ${await c.jwt()}` });

// ---- the published pool-drawn test (R5-10: the drive's version draws from a pool >= 10x the draw) ----------------

/** Items seeded into the pool; the one section draws POOL_DRAW of them (12 >= 10 x 1, private.assert_drive_pool_ratio). */
export const POOL_ITEMS = 12;
export const POOL_DRAW = 1;
const SKILL = 'verbal';

/**
 * The Open book preset (integrity_presets v1 of m1-settings-v1, seeded in supabase/migrations/
 * 20261023020000_m1_tests.sql; the same table as apps/recruiter/src/settings/integrity-model.ts). e2e imports nothing
 * from @trace/shared and packages/shared exports no preset table, so scripts/test/e2e-m2-bulk.test.mjs pins this to the
 * seed; the api compares it with the catalog (sameValues) and answers 400 bad_request on a drift.
 */
export const OPEN_BOOK_SETTINGS: Readonly<Record<string, string>> = Object.freeze({
  calibration_warmup: 'on',
  typing_provenance: 'on',
  burst_after_tab: 'off',
  fullscreen_tab_focus: 'off',
  single_screen: 'off',
  camera_face_presence: 'off',
  mic_speech_presence: 'off',
  explain_probe: 'off',
  question_copy: 'off',
  paste_written: 'allowed_logged',
  integrity_review_scope: 'shortlist_only',
  accommodations: 'on',
  id_verification: 'off',
});

export interface PublishedPoolTest {
  testId: string;
  versionId: string;
  poolId: string;
}

/**
 * Seeds POOL_ITEMS approved synthetic MCQ items (support/m1-api.ts `seedBank`), puts them in a new pool, creates a test
 * whose one section draws POOL_DRAW from that pool (`PUT …/tests/:id/draft`, SaveTestDraftRequest), saves the Open book
 * integrity preset (`PUT …/tests/:id/integrity`, IntegritySettingsRequest: a draft without settings is refused at
 * publish as draft_incomplete) and publishes it (`POST …/tests/:id/publish`). The publish freezes the pool snapshot the
 * drive's pool check counts.
 */
export const publishPoolTest = async (
  c: M1Api,
  rest: Rest,
  runTag: string,
): Promise<PublishedPoolTest> => {
  const bank = await seedBank(c, rest, runTag, [
    { skill: SKILL, format: 'mcq', count: POOL_ITEMS },
  ]);
  const items = bank.get(bankKey('mcq', SKILL)) ?? [];
  if (items.length !== POOL_ITEMS) throw new Error('the set-up bank does not hold the pool items');

  const pool = await jsonOf<{ id: string }>(
    await c.request.post(orgUrl(c, '/pools'), {
      headers: await bearer(c),
      data: { name: `E2E bulk pool ${runTag}`, format: 'mcq', skillKey: SKILL },
    }),
    201,
    'creating the pool',
  );
  const filled = await addPoolItems(c, pool.id, items);
  if (filled.approvedCount < POOL_ITEMS) throw new Error('the pool does not hold the seeded items');

  const name = `E2E bulk test ${runTag}`;
  const created = await jsonOf<{ test: { id: string }; version: { id: string } }>(
    await c.request.post(orgUrl(c, '/tests'), {
      headers: await bearer(c),
      data: { name, durationMinutes: 30 },
    }),
    201,
    'creating the test',
  );
  await jsonOf<unknown>(
    await c.request.put(orgUrl(c, `/tests/${created.test.id}/draft`), {
      headers: await bearer(c),
      data: {
        name,
        durationMinutes: 30,
        qualityCutoff: 40,
        sections: [
          {
            mode: 'pool',
            format: 'mcq',
            name: 'Reasoning',
            weight: 100,
            items: [],
            poolId: pool.id,
            drawCount: POOL_DRAW,
            shuffleItems: false,
            shuffleOptions: false,
            navigation: 'free',
          },
        ],
      },
    }),
    200,
    'saving the pool-drawn draft',
  );
  await jsonOf<unknown>(
    await c.request.put(orgUrl(c, `/tests/${created.test.id}/integrity`), {
      headers: await bearer(c),
      data: { presetKey: 'open_book', values: OPEN_BOOK_SETTINGS },
    }),
    200,
    'saving the integrity settings',
  );
  await jsonOf<unknown>(
    await c.request.post(orgUrl(c, `/tests/${created.test.id}/publish`), {
      headers: await bearer(c),
      data: { testVersionId: created.version.id },
    }),
    200,
    'publishing the pool-drawn test',
  );
  return { testId: created.test.id, versionId: created.version.id, poolId: pool.id };
};

// ---- the scheduled drive ------------------------------------------------------------------------------------------

export interface ScheduledDrive {
  driveId: string;
  /** The slot start times, exactly as the CSV writes them (`YYYY-MM-DDTHH:MM:00Z`, OFFSET_TIME in drives/time.ts). */
  slotTimes: readonly string[];
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const minuteIso = (ms: number): string => `${new Date(ms).toISOString().slice(0, 16)}:00Z`;

/**
 * Creates a scheduled drive (opens now, closes in 7 days, reminders 24 h and 1 h before the slot, which are in the
 * future and so stay `planned` during the run), adds `slots` slots of `capacity` seats an hour apart starting three
 * days ahead (generator form of SlotsCreateRequest), then publishes it (the publish guard needs an open slot and the
 * 10x pool, M2-17). Order: create, slots, publish.
 */
export const createScheduledDrive = async (
  c: M1Api,
  test: PublishedPoolTest,
  runTag: string,
  {
    slots,
    capacity,
    expectedCandidates,
  }: { slots: number; capacity: number; expectedCandidates: number },
): Promise<ScheduledDrive> => {
  const now = Math.floor(Date.now() / MINUTE) * MINUTE;
  const firstStartsAt = Math.floor((now + 3 * DAY) / DAY) * DAY + 270 * MINUTE; // 04:30 UTC, three days ahead
  const drive = await jsonOf<{ id: string; status: string }>(
    await c.request.post(orgUrl(c, '/drives'), {
      headers: await bearer(c),
      data: {
        name: `E2E bulk drive ${runTag}`,
        testId: test.testId,
        defaultTestVersionId: test.versionId,
        mode: 'scheduled',
        opensAt: new Date(now).toISOString(),
        deadlineAt: new Date(now + 7 * DAY).toISOString(),
        reminderOffsetsMinutes: [1440, 60],
        selfRescheduleAllowed: true,
        labMode: false,
        expectedCandidates,
      },
    }),
    201,
    'creating the drive',
  );
  const made = await jsonOf<{ slots: { startsAt: string; capacity: number }[] }>(
    await c.request.post(orgUrl(c, `/drives/${drive.id}/slots`), {
      headers: await bearer(c),
      data: {
        generator: {
          firstStartsAt: new Date(firstStartsAt).toISOString(),
          count: slots,
          intervalMinutes: 60,
          capacity,
        },
      },
    }),
    201,
    'adding the slots',
  );
  const slotTimes = Array.from({ length: slots }, (_, i) =>
    minuteIso(firstStartsAt + i * 60 * MINUTE),
  );
  const served = made.slots.map((s) => Date.parse(s.startsAt)).sort((a, b) => a - b);
  if (
    served.length !== slots ||
    slotTimes.some((t, i) => Date.parse(t) !== served[i]) ||
    made.slots.some((s) => s.capacity !== capacity)
  ) {
    throw new Error('the drive slots differ from the ones asked for');
  }
  const published = await jsonOf<{ status: string }>(
    await c.request.post(orgUrl(c, `/drives/${drive.id}/publish`), {
      headers: await bearer(c),
      data: {},
    }),
    200,
    'publishing the drive',
  );
  if (published.status !== 'scheduled') throw new Error('the published drive is not scheduled');
  return { driveId: drive.id, slotTimes };
};

// ---- the invite file (R5-20: CSV only) ----------------------------------------------------------------------------

/** Letters only (InviteRow FULL_NAME allows no digits): index 0 -> "aaa", 1 -> "aab", ... */
const letters = (n: number): string => {
  let out = '';
  let v = n;
  for (let i = 0; i < 3; i += 1) {
    out = String.fromCharCode(97 + (v % 26)) + out;
    v = Math.floor(v / 26);
  }
  return out;
};

/**
 * The synthetic CSV: header `full_name,email,phone,18_or_older,slot_starts_at,language`, then `rows` rows, the slots
 * filled in order (`rows / slotTimes.length` each). Phone blank, 18_or_older `yes`, language `en`. Every address is
 * unique to the run (`bulk-<runTag>-<n>@loadsim.test`), so no row is `already_invited` or a duplicate.
 */
export const inviteCsv = (runTag: string, rows: number, slotTimes: readonly string[]): string => {
  if (!/^[a-z0-9]{4,16}$/.test(runTag)) throw new Error('the run tag is lower-case hex');
  const perSlot = Math.ceil(rows / slotTimes.length);
  const lines = ['full_name,email,phone,18_or_older,slot_starts_at,language'];
  for (let i = 0; i < rows; i += 1) {
    const name = `Loadsim ${letters(i).replace(/^./, (ch) => ch.toUpperCase())}`;
    const slot = slotTimes[Math.floor(i / perSlot)] ?? '';
    lines.push(`${name},bulk-${runTag}-${String(i + 1)}@loadsim.test,,yes,${slot},en`);
  }
  return `${lines.join('\r\n')}\r\n`;
};

// ---- the cron driver (DC-M2-6) ------------------------------------------------------------------------------------

export interface TickResult {
  /** Wall-clock time the POST was sent. */
  atMs: number;
  /**
   * True only when the explorer answered 2xx AND the scheduled handler reported outcome `ok` (SPEC-H-1: the explorer
   * answers 200 for a handler that threw, with outcome `exception`); a missing outcome is not ok.
   */
  ok: boolean;
  status: number;
  /** The handler outcome when the explorer reports one (`ok`, `exception`, ...); null when it does not. */
  outcome: string | null;
}

const OUTCOME = /^[a-z_]{1,32}$/;

/**
 * One cron tick: POST E2E_JOBS_SCHEDULED_URL with `{"cron":"* * * * *"}` (DC-M2-6: wrangler's local explorer runs the
 * jobs Worker's scheduled handler inside the multi-config session). The body is read only for a short `outcome` word.
 * Only `post` of the request context is used (scripts/test/e2e-m2-bulk.test.mjs drives it over a loopback server).
 */
export const tick = async (
  request: Pick<APIRequestContext, 'post'>,
  url: string,
): Promise<TickResult> => {
  const atMs = Date.now();
  const res = await request.post(url, { data: { cron: '* * * * *' }, timeout: 55_000 });
  let outcome: string | null = null;
  try {
    const body = (await res.json()) as { outcome?: unknown; result?: { outcome?: unknown } };
    const raw = body.outcome ?? body.result?.outcome;
    if (typeof raw === 'string' && OUTCOME.test(raw)) outcome = raw;
  } catch {
    // not JSON: the status decides
  }
  return { atMs, ok: res.ok() && outcome === 'ok', status: res.status(), outcome };
};

// ---- the end of the upload (apps/recruiter/src/drives/upload/UploadView.tsx) --------------------------------------

/**
 * Waits for the upload to end. With no held rows the screen completes by itself and shows status "Upload finished."
 * (UploadView.tsx:302); "Finish upload" (:326, phase `ready`) appears only when rows are held, and is clicked only
 * then. A screen alert (:310) or no "Upload finished." within `timeoutMs` after that fails. Locator calls only, so
 * scripts/test/e2e-m2-bulk.test.mjs drives it with a fake page.
 */
export const finishUpload = async (
  page: Pick<Page, 'getByText' | 'getByRole'>,
  timeoutMs: number,
): Promise<{ clickedFinish: boolean }> => {
  const done = page.getByText('Upload finished.', { exact: true });
  const finish = page.getByRole('button', { name: 'Finish upload', exact: true });
  const failure = page.getByRole('alert');
  const noFailure = async (): Promise<void> => {
    if (await failure.isVisible()) throw new Error('the upload screen shows a failure');
  };
  await done.or(finish).or(failure).first().waitFor({ state: 'visible', timeout: timeoutMs });
  await noFailure();
  let clickedFinish = false;
  if (!(await done.isVisible()) && (await finish.isVisible())) {
    await finish.click();
    clickedFinish = true;
    await done.or(failure).first().waitFor({ state: 'visible', timeout: timeoutMs });
    await noFailure();
  }
  if (!(await done.isVisible()))
    throw new Error('the upload screen did not say "Upload finished."');
  return { clickedFinish };
};

// ---- the invitation list (paged, R5-31) ---------------------------------------------------------------------------

export interface ListedInvitation {
  invitationId: string;
  delivery: { invite: string | null };
}

/** Every invitation of the drive through `GET …/drives/:id/invitations`, following nextCursor (pages of <= 200). */
export const listInvitations = async (c: M1Api, driveId: string): Promise<ListedInvitation[]> => {
  const out: ListedInvitation[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 100; page += 1) {
    const query: string = cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`;
    const body: { invitations: ListedInvitation[]; nextCursor: string | null } = await jsonOf(
      await c.request.get(orgUrl(c, `/drives/${driveId}/invitations${query}`), {
        headers: await bearer(c),
      }),
      200,
      'reading the invitation list',
    );
    out.push(...body.invitations);
    cursor = body.nextCursor;
    if (cursor === null) return out;
  }
  throw new Error('the invitation list did not end within 100 pages');
};

// ---- database reads (counts and epoch ms only) --------------------------------------------------------------------

const int = (value: string | undefined, what: string): number => {
  const n = Number(value);
  if (value === undefined || value === '' || !Number.isFinite(n))
    throw new Error(`${what}: not a number`);
  return n;
};
const cells = (lines: readonly string[], width: number, what: string): string[] => {
  const row = (lines[0] ?? '').split('|');
  if (lines.length !== 1 || row.length !== width) throw new Error(`${what}: unexpected shape`);
  return row;
};

export interface DriveProgress {
  invitations: number;
  invites: number;
  delivered: number;
  /** Invite messages in a terminal state other than delivered (failed, bounced, complained, cancelled). */
  lost: number;
}

/** The drive's invitations and the status counts of their `invite` messages. */
export const driveProgress = (driveId: string): DriveProgress => {
  const lines = readDb(
    `select (select count(*) from public.invitations as i where i.drive_id = :'drive'),
       count(*),
       count(*) filter (where m.status = 'delivered'),
       count(*) filter (where m.status in ('failed', 'bounced', 'complained', 'cancelled'))
     from public.outbound_messages as m
     where m.drive_id = :'drive' and m.purpose = 'invite';`,
    { drive: driveId },
    'reading the drive progress',
  );
  const [a, b, d, l] = cells(lines, 4, 'reading the drive progress');
  return {
    invitations: int(a, 'invitations'),
    invites: int(b, 'invites'),
    delivered: int(d, 'delivered'),
    lost: int(l, 'lost'),
  };
};

/** The figures of m2-at01.json the database holds (definitions in the spec file header). */
export interface RunFacts {
  delivered: number;
  /** max(delivered_at) of the drive's invite messages, epoch ms (0 when none). */
  lastDeliveredMs: number;
  /** The earliest `message.queued` audit row of an invite message, epoch ms (0 when none). */
  firstClaimMs: number;
  /** max(sent_at), epoch ms (0 when none). */
  lastSentMs: number;
  /** Invite messages with at least one `message.queued` audit row. */
  claimed: number;
  /** Invite messages without one (expected 0: every claim is audited). */
  unaudited: number;
  reclaimCount: number;
  duplicateDeliveryEvents: number;
  unmatchedEvents: number;
  attempts: number;
  retries: number;
  /** One `<epoch ms>:<count>` per claim transaction (the audit rows of one claim share now()), oldest first. */
  claimTransactions: { atMs: number; count: number }[];
}

const FACTS_SQL = `
with inv as (
  select m.id, m.status, m.attempts, m.queued_at, m.sent_at, m.delivered_at
  from public.outbound_messages as m
  where m.org_id = :'org' and m.drive_id = :'drive' and m.purpose = 'invite'
), q as (
  select a.object_id as id, count(*) as n, min(a.occurred_at) as first_at
  from public.audit_log as a
  where a.org_id = :'org' and a.action = 'message.queued' and a.object_table = 'outbound_messages'
    and a.object_id in (select id from inv)
  group by a.object_id
), ev as (
  select e.outbound_message_id as id, count(*) as n
  from public.message_events as e
  where e.org_id = :'org' and e.event = 'delivery' and e.outbound_message_id in (select id from inv)
  group by e.outbound_message_id
)
select
  (select count(*) from inv where status = 'delivered'),
  coalesce((select floor(extract(epoch from max(delivered_at)) * 1000)::bigint from inv), 0),
  coalesce((select floor(extract(epoch from min(first_at)) * 1000)::bigint from q), 0),
  coalesce((select floor(extract(epoch from max(sent_at)) * 1000)::bigint from inv), 0),
  (select count(*) from q),
  (select count(*) from inv left join q using (id) where q.id is null),
  (select count(*) from inv join q using (id) where q.n > 1 or inv.queued_at is distinct from q.first_at),
  (select coalesce(sum(greatest(ev.n - 1, 0)), 0) from ev),
  (select count(*) from public.message_events_unmatched as u
     where u.org_id = :'org' and u.provider = 'loadsim'
       and u.received_at >= (select d.created_at from public.drives as d where d.id = :'drive')),
  (select coalesce(sum(attempts), 0) from inv),
  (select coalesce(sum(greatest(attempts - 1, 0)), 0) from inv where status = 'delivered');
`;

const CLAIMS_SQL = `
select floor(extract(epoch from a.occurred_at) * 1000)::bigint, count(*)
from public.audit_log as a
where a.org_id = :'org' and a.action = 'message.queued' and a.object_table = 'outbound_messages'
  and a.object_id in (
    select m.id from public.outbound_messages as m
    where m.org_id = :'org' and m.drive_id = :'drive' and m.purpose = 'invite')
group by a.occurred_at
order by a.occurred_at;
`;

export const runFacts = (orgId: string, driveId: string): RunFacts => {
  const vars = { org: orgId, drive: driveId };
  const row = cells(readDb(FACTS_SQL, vars, 'reading the run facts'), 11, 'reading the run facts');
  const n = (i: number, what: string): number => int(row[i], what);
  const claimTransactions = readDb(CLAIMS_SQL, vars, 'reading the claims').map((line) => {
    const [at, count] = line.split('|');
    return { atMs: int(at, 'claim time'), count: int(count, 'claim count') };
  });
  return {
    delivered: n(0, 'delivered'),
    lastDeliveredMs: n(1, 'last delivery'),
    firstClaimMs: n(2, 'first claim'),
    lastSentMs: n(3, 'last send'),
    claimed: n(4, 'claimed'),
    unaudited: n(5, 'unaudited'),
    reclaimCount: n(6, 'reclaims'),
    duplicateDeliveryEvents: n(7, 'duplicate deliveries'),
    unmatchedEvents: n(8, 'unmatched events'),
    attempts: n(9, 'attempts'),
    retries: n(10, 'retries'),
    claimTransactions,
  };
};

/**
 * Claimed rows per tick: each claim transaction, moved from the database clock onto the host clock (`dbOffsetMs`,
 * clockOffset), belongs to the last tick sent at or before it (2 s of slack for the offset's own error). Returns one
 * count per tick, in tick order.
 */
export const claimsPerTick = (
  ticks: readonly { atMs: number }[],
  claims: readonly { atMs: number; count: number }[],
  dbOffsetMs = 0,
): number[] => {
  const out = ticks.map(() => 0);
  for (const claim of claims) {
    const atMs = claim.atMs - dbOffsetMs;
    let owner = -1;
    ticks.forEach((t, i) => {
      if (t.atMs - 2_000 <= atMs) owner = i;
    });
    if (owner >= 0) out[owner] = (out[owner] ?? 0) + claim.count;
  }
  return out;
};

// ---- the database clock (DB-H-4, SPEC-H-5) -------------------------------------------------------------------------

/**
 * The database clock minus the host clock: `dbMs` read between the host times `hostBeforeMs` and `hostAfterMs`, taken
 * at their midpoint (the error is at most half the round trip of the docker psql call).
 */
export const clockOffset = (hostBeforeMs: number, dbMs: number, hostAfterMs: number): number =>
  Math.round(dbMs - (hostBeforeMs + hostAfterMs) / 2);

/** Reads the database's clock_timestamp() (epoch ms) and returns its offset from the host clock. */
export const readDbClockOffset = (): number => {
  const before = Date.now();
  const lines = readDb(
    'select floor(extract(epoch from clock_timestamp()) * 1000)::bigint;',
    {},
    'reading the database clock',
  );
  const after = Date.now();
  const [db] = cells(lines, 1, 'reading the database clock');
  return clockOffset(before, int(db, 'database clock'), after);
};

// ---- what is left at the end (diagnostics: a lost retry shows in m2-at01.json) ------------------------------------

/** The consumer's claim lease budget (workers/jobs/src/messaging/consumer.ts LEASE_BUDGET_MS, 12 min). */
export const LEASE_BUDGET_MS = 12 * 60_000;

export interface EndState {
  /** The drive's outbound messages still `queued`. */
  stillQueued: number;
  /** Of them, those with at least one recorded attempt (a failure that was to be retried). */
  stillQueuedAfterFailure: number;
  /**
   * Of them, those claimed longer than LEASE_BUDGET_MS ago (database clock): a delivery of one now acks as
   * `messaging.claim_expiring` without a send, and the 15-minute reclaim owns it.
   */
  stillQueuedPastLease: number;
  /** `<last_error_code>:<count>` of the still-queued rows, comma-separated (constant codes only). */
  stillQueuedCodes: string;
}

const END_SQL = `
select
  count(*) filter (where m.status = 'queued'),
  count(*) filter (where m.status = 'queued' and m.attempts > 0),
  count(*) filter (where m.status = 'queued'
    and m.queued_at < clock_timestamp() - make_interval(secs => ${String(LEASE_BUDGET_MS / 1000)}))
from public.outbound_messages as m
where m.org_id = :'org' and m.drive_id = :'drive';
`;

const END_CODES_SQL = `
select coalesce(m.last_error_code, 'none'), count(*)
from public.outbound_messages as m
where m.org_id = :'org' and m.drive_id = :'drive' and m.status = 'queued'
group by 1
order by 1;
`;

const ERROR_CODE = /^[a-z_]{1,40}$/;

/** The drive's still-queued messages at the end of the run (counts and constant error codes only). */
export const endState = (orgId: string, driveId: string): EndState => {
  const vars = { org: orgId, drive: driveId };
  const [q, f, l] = cells(
    readDb(END_SQL, vars, 'reading the end state'),
    3,
    'reading the end state',
  );
  const codes = readDb(END_CODES_SQL, vars, 'reading the still-queued codes').map((line) => {
    const [code, count] = line.split('|');
    if (code === undefined || !ERROR_CODE.test(code)) {
      throw new Error('reading the still-queued codes: unexpected code');
    }
    return `${code}:${String(int(count, 'still-queued count'))}`;
  });
  return {
    stillQueued: int(q, 'still queued'),
    stillQueuedAfterFailure: int(f, 'still queued after a failure'),
    stillQueuedPastLease: int(l, 'still queued past the lease'),
    stillQueuedCodes: codes.join(','),
  };
};

// ---- the m2-at01.json record ----------------------------------------------------------------------------------------

/** DC-M2-3's estimate (spec §8: about 2,000 x 3 Queue operations per run): write, read and delete per message. */
export const QUEUE_OPS_PER_MESSAGE_EXPECTED = 3;

export interface RunMeasurementInput {
  rows: number;
  limitMs: number;
  /** Host time of the browser's first rows POST; 0 when it was never seen. */
  t0: number;
  uploadMs: number;
  observedMs: number;
  /** Host time the record is made. */
  nowMs: number;
  progress: DriveProgress;
  facts: RunFacts | null;
  ticks: readonly TickResult[];
  /**
   * The database clock minus the host clock (mean of the reads at t0 and at the end), the end read minus the t0 read,
   * and whether any read succeeded (offset 0 when none did).
   */
  dbClock: { offsetMs: number; driftMs: number; read: boolean };
  end: EndState | null;
  finished: boolean;
}

/**
 * The figures of m2-at01.json (definitions in e2e/tests/m2-bulk-2000.spec.ts). Clocks: elapsed_ms (the gate) is host
 * against host (delivered_at is the load-sim event's own time, made by the jobs Worker on the host; t0 is the
 * browser's request on the host). Claim and send times are the database's now() (the container clock); they are moved
 * onto the host clock with the measured offset before anything is computed from them. -1 marks a figure that could not
 * be read.
 */
export const runMeasurement = (
  input: RunMeasurementInput,
): Record<string, number | string | boolean> => {
  const { rows, t0, facts: f, ticks, dbClock, end } = input;
  const offset = dbClock.offsetMs;
  /** A host time as ms since t0; -1 when either is missing. */
  const sinceT0 = (hostMs: number): number => (hostMs > 0 && t0 > 0 ? hostMs - t0 : -1);
  /** A database time as ms since t0, on the host clock. */
  const dbSinceT0 = (dbMs: number): number => (dbMs > 0 ? sinceT0(dbMs - offset) : -1);
  const writes = f === null ? 0 : f.claimed + f.reclaimCount;
  const reads = f?.attempts ?? 0;
  const deletes = f?.delivered ?? 0;
  const spanMs =
    f === null || f.firstClaimMs <= 0 ? 0 : f.lastDeliveredMs - (f.firstClaimMs - offset);
  let elapsed = -1;
  if (t0 > 0) {
    elapsed = f !== null && f.delivered === rows ? f.lastDeliveredMs - t0 : input.nowMs - t0;
  }
  return {
    elapsed_ms: elapsed,
    observed_ms: input.observedMs,
    upload_ms: input.uploadMs,
    limit_ms: input.limitMs,
    rows,
    invitations: input.progress.invitations,
    delivered: f?.delivered ?? input.progress.delivered,
    lost: input.progress.lost,
    ticks: ticks.length,
    tick_errors: ticks.filter((t) => !t.ok).length,
    tick_outcomes: ticks.map((t) => t.outcome ?? String(t.status)).join(','),
    claims_per_tick: claimsPerTick(ticks, f?.claimTransactions ?? [], offset).join(','),
    claim_transactions: f?.claimTransactions.length ?? 0,
    first_claim_ms: dbSinceT0(f?.firstClaimMs ?? 0),
    last_sent_ms: dbSinceT0(f?.lastSentMs ?? 0),
    delivered_per_s:
      f !== null && spanMs > 0 ? Math.round((f.delivered / spanMs) * 100_000) / 100 : 0,
    db_clock_offset_ms: offset,
    db_clock_drift_ms: dbClock.driftMs,
    db_clock_read: dbClock.read,
    reclaim_count: f?.reclaimCount ?? -1,
    reclaim_count_note:
      'structural: a reclaim needs a queued row 15 min after its claim; the run is shorter, so 0 is expected',
    duplicate_send_count: f === null ? -1 : f.duplicateDeliveryEvents + f.unmatchedEvents,
    duplicate_delivery_events: f?.duplicateDeliveryEvents ?? -1,
    unmatched_events: f?.unmatchedEvents ?? -1,
    unaudited_claims: f?.unaudited ?? -1,
    retries: f?.retries ?? -1,
    attempts: reads,
    still_queued: end?.stillQueued ?? -1,
    still_queued_after_failure: end?.stillQueuedAfterFailure ?? -1,
    still_queued_past_lease: end?.stillQueuedPastLease ?? -1,
    still_queued_codes: end?.stillQueuedCodes ?? '',
    queue_writes: writes,
    queue_reads: reads,
    queue_deletes: deletes,
    queue_ops_estimate: writes + reads + deletes,
    queue_ops_per_message: Math.round(((writes + reads + deletes) / rows) * 100) / 100,
    queue_ops_expected: rows * QUEUE_OPS_PER_MESSAGE_EXPECTED,
    queue_ops_note:
      'lower bound: queue_reads = sum(attempts); db_error retries, in-flight retries and rate deferrals use ' +
      'Queue deliveries without an attempt; queue_ops_expected is the spec estimate, not the plan allowance',
    local_max_concurrency_enforced: false,
    local_max_concurrency_note:
      "miniflare's local Queue broker has no max_concurrency option; only Cloudflare enforces it (DB-H-3)",
    finished: input.finished,
  };
};
