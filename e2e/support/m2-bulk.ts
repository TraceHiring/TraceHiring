// The set-up, the cron driver and the database reads of AT-M2-01 (e2e/tests/m2-bulk-2000.spec.ts; specs/
// m2-scheduling-invites.md AT-M2-01, R5-10, R5-20, R5-28; M2 BUILD 4 lead decisions L5, L7). Local stack only
// (scripts/e2e-local.mjs --test-scheduled). Everything here is synthetic: the run tag is random hex, the names are
// letters, the addresses are `@loadsim.test` (the load-sim provider accepts nothing else and sends nothing).
//
// Api calls follow support/m1-api.ts (Bearer aal2 token re-read from the signed-in page; failures carry the step, the
// HTTP status and the constant error code only). Database reads go through support/db.ts `readDb` (docker psql as
// postgres inside a read-only transaction that is rolled back; uuids only as variables; SQLSTATE only on failure), so
// no row value reaches a log: the reads below return counts and epoch milliseconds only.
import type { APIRequestContext } from '@playwright/test';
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

export interface PublishedPoolTest {
  testId: string;
  versionId: string;
  poolId: string;
}

/**
 * Seeds POOL_ITEMS approved synthetic MCQ items (support/m1-api.ts `seedBank`), puts them in a new pool, creates a test
 * whose one section draws POOL_DRAW from that pool (`PUT …/tests/:id/draft`, SaveTestDraftRequest) and publishes it
 * (`POST …/tests/:id/publish`). The publish freezes the pool snapshot the drive's pool check counts.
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
  /** True when the explorer answered 2xx; false otherwise (the status alone is kept). */
  ok: boolean;
  status: number;
  /** The handler outcome when the explorer reports one (`ok`, `exception`, ...); null when it does not. */
  outcome: string | null;
}

const OUTCOME = /^[a-z_]{1,32}$/;

/**
 * One cron tick: POST E2E_JOBS_SCHEDULED_URL with `{"cron":"* * * * *"}` (DC-M2-6: wrangler's local explorer runs the
 * jobs Worker's scheduled handler inside the multi-config session). The body is read only for a short `outcome` word.
 */
export const tick = async (request: APIRequestContext, url: string): Promise<TickResult> => {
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
  return { atMs, ok: res.ok(), status: res.status(), outcome };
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
 * Claimed rows per tick: each claim transaction belongs to the last tick sent at or before it (2 s of slack for the
 * container clock). Returns one count per tick, in tick order.
 */
export const claimsPerTick = (
  ticks: readonly { atMs: number }[],
  claims: readonly { atMs: number; count: number }[],
): number[] => {
  const out = ticks.map(() => 0);
  for (const claim of claims) {
    let owner = -1;
    ticks.forEach((t, i) => {
      if (t.atMs - 2_000 <= claim.atMs) owner = i;
    });
    if (owner >= 0) out[owner] = (out[owner] ?? 0) + claim.count;
  }
  return out;
};
