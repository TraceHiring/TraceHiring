#!/usr/bin/env node
// M0b review M0B-DB-5 (specs/m0b-tenancy.md §3.5, §10 C1): two connections demote the two owners of one
// org at the same time. The lock-first guard makes the second wait on the first's orgs row lock; when the
// first commits, the second must be refused, so the org keeps exactly one owner. Run once under READ
// COMMITTED (what PostgREST and psql use). Under REPEATABLE READ the second transaction's snapshot
// predates the first commit, so the deferred last-owner check alone would not see it and both committed;
// memberships_isolation_guard now refuses any owner change outside READ COMMITTED, and the REPEATABLE READ
// scenario checks that a single demotion is refused up front and both owners stay.
// Run by scripts/test-rls.mjs after pgTAP on the freshly reset local stack, as the operator (postgres)
// inside the local stack's Postgres container. Each scenario creates its own org with two fixed-shape
// synthetic users (random ids), so a re-run never collides. Output: one line per scenario, OK or the
// failed step; never SQL text, server output, a URL or an id.
// M2 (AT-M2-08): two bookings on the last seat of a one-seat slot; the second waits and is refused as full.
// M2 (DC-M2-4): two messaging-worker claims at once; the second skips the rows the first holds, without waiting.
// M2 (R2-22, M2-REV-8): a phone duplicate across two concurrent uploads (the second waits on the drive's tests row
// lock, invitation_seq, which serializes before the phone advisory lock, and is held as phone_shared) and opposite
// reschedules A->B and B->A, both blocked behind a holder's row locks on the slots and released together, repeated
// (no deadlock).
// M3a (A-18, DB-10): two consents of one invitation at once (a double click); the second waits and changes nothing.
// M3b (AT-M3b-39): the ends of one extra-time request, a withdrawal against the session row, the final mirror and the scoring
// worker, and two reminder runs.
// Rows are committed and left behind until the next db reset: per run a running count-1 drafting job with
// one in_review AI draft, a cancelled import job, and a seat drive with one invitation and its planned messages,
// each in its own org-conc-* org; the two R2-22 scenarios add two more orgs (seat drives with open uploads, one held
// error row, two candidates with invitations) and every run leaves due invite messages that the global
// claim_due_messages(now(), 1000) of a later run takes. Nothing later in
// scripts/test-rls.mjs reads them; a future sweep over running drafting jobs across orgs must skip
// org-conc-* orgs (database review Info 5).
import { readFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { isEntryPoint } from './lib/cli.mjs';
import { LOCAL_DB_CONTAINER, isUuid } from './ops/lib.mjs';
import { scenarios as m4Scenarios } from './races/m4.mjs';
import { scenarios as m5Scenarios } from './races/m5.mjs';

const TAG = 'test-concurrency-local';
const WAIT_MS = 10_000;
const POLL_MS = 100;
export const LEVELS = Object.freeze(['read committed', 'repeatable read']);
// The worker scenario connects as the local stack's superuser only to SET ROLE to the authoring worker (as the real
// jobs_authoring_login does; the local postgres is not a member, and a committed grant would leak into the catalog
// checks run after this script). After SET ROLE the session has only the worker's privileges, and
// private.is_operator() is false (session_user is not postgres).
export const WORKER_USER = 'supabase_admin';

const LOCAL_TARGET = Object.freeze({ container: LOCAL_DB_CONTAINER, database: 'postgres' });
/**
 * The server the races run on: the local stack, or a throwaway one of docs/progress/m3b-wave0-drafts/scratch.mjs with
 *   TRACE_RACE_DB=m3b_<name>/work node scripts/test-concurrency-local.mjs --scratch
 * Only such a server can be named, never in CI, and only with the flag: test-rls.mjs passes none, so a variable left in the
 * shell fails the gate instead of quietly moving it to another database.
 */
export function targetOf(env, argv) {
  const named = env.TRACE_RACE_DB ?? '';
  const flag = argv.includes('--scratch');
  if (named === '' && !flag) return LOCAL_TARGET;
  if (env.CI) throw new Error('a scratch server is refused in CI');
  if (!flag) throw new Error('TRACE_RACE_DB is set: unset it, or pass --scratch');
  const m = /^(m3b_[a-z][a-z0-9]{0,15})\/([a-z][a-z0-9_]{0,30})$/.exec(named);
  if (m === null) throw new Error('--scratch needs TRACE_RACE_DB=m3b_<name>/<database>');
  return Object.freeze({ container: m[1], database: m[2] });
}
let target = LOCAL_TARGET;

const uuid = (v) => {
  if (!isUuid(v)) throw new Error('not a uuid');
  return `'${v}'`;
};
const level = (v) => {
  if (!LEVELS.includes(v)) throw new Error('unknown isolation level');
  return v;
};

/** Setup: two synthetic users and an org they both own (operator path). Values are validated ids. */
export function setupSql({ ownerA, ownerB, suffix }) {
  if (!/^[0-9a-f]{8}$/.test(suffix)) throw new Error('bad suffix');
  return [
    'insert into auth.users (id, aud, role, email) values',
    `  (${uuid(ownerA)}, 'authenticated', 'authenticated', 'p-conc-a-${suffix}@example.test'),`,
    `  (${uuid(ownerB)}, 'authenticated', 'authenticated', 'p-conc-b-${suffix}@example.test');`,
    `select private.create_org('Org Conc', 'org-conc-${suffix}', 'customer', ${uuid(ownerA)},`,
    `  'Persona Conc A', ${uuid(randomUUID())}, p_grievance_contact => 'grievance@example.test') as org_id \\gset`,
    `select private.add_member(:'org_id', ${uuid(ownerB)}, '{org_owner,admin}', 'Persona Conc B',`,
    `  ${uuid(randomUUID())}) is not null;`,
    "select 'ORG ' || :'org_id';",
  ].join('\n');
}

/** One demotion: the owner keeps admin only. The second statement is the progress marker. */
export function demoteSql({ isolation, orgId, userId, marker }) {
  return [
    `begin isolation level ${level(isolation)};`,
    `update public.memberships set roles = '{admin}' where org_id = ${uuid(orgId)} and user_id = ${uuid(userId)};`,
    `\\echo ${marker}`,
  ].join('\n');
}

export const waitingSql = (userId) =>
  `select count(*) from pg_stat_activity where wait_event_type = 'Lock' and query like '%${isUuid(userId) ? userId : 'x'}%';`;

export const ownersSql = (orgId) =>
  `select count(*) from public.memberships where org_id = ${uuid(orgId)} and status = 'active' and 'org_owner' = any (roles);`;

/**
 * The verdict outside READ COMMITTED: the guard refuses the first owner change up front
 * (memberships_isolation_guard), so both owners stay.
 */
export function upFrontVerdict({ refused, owners }) {
  if (!refused) return 'an owner change outside READ COMMITTED was not refused';
  if (owners !== 2) return `the org has ${owners} active owners, not 2`;
  return null;
}

/**
 * The verdict under READ COMMITTED: the first transaction committed, the second was refused with an
 * error, and exactly one owner is left.
 */
export function verdict({ firstErrored, secondErrored, owners }) {
  if (firstErrored) return 'the first demotion failed';
  if (!secondErrored) return 'the second demotion was not refused';
  if (owners !== 1) return `the org has ${owners} active owners, not 1`;
  return null;
}

// M1 (specs/m1-test-authoring.md R5-51 b; M1-c database review H1 and M1): two more two-connection scenarios, each in
// its own synthetic org. H1: a cancel waits for a running import batch (the batch holds the job row FOR SHARE) and
// then counts that batch's rows. M1: two deliveries of a count-1 drafting job take turns on the job row (FOR NO KEY
// UPDATE), so the second sees the first's draft and is refused; the job never holds more drafts than its count.
const MARKER = /^[A-Z_]+$/;
const marker = (v) => {
  if (!MARKER.test(v)) throw new Error('bad marker');
  return v;
};
const suffixOf = (v) => {
  if (!/^[0-9a-f]{8}$/.test(v)) throw new Error('bad suffix');
  return v;
};
const IMPORT_ERROR_ROW = (rowNo) => {
  if (!Number.isInteger(rowNo) || rowNo < 2 || rowNo > 2001) throw new Error('bad row number');
  return `'[{"rowNo": ${rowNo}, "errors": [{"field": "stem", "code": "missing_field"}]}]'`;
};

/** The caller is the org owner (aal2), for the rest of the transaction. */
const asOwnerSql = (owner) =>
  [
    "select set_config('role', 'authenticated', true) is not null,",
    `  set_config('request.jwt.claims', '{"sub": "${uuid(owner).slice(1, -1)}", "aal": "aal2", "amr": [{"method": "otp", "timestamp": 1760000000}, {"method": "totp", "timestamp": 1760000100}], "role": "authenticated"}', true) is not null;`,
  ].join('\n');

/** The caller is the authoring worker bound to the org, for the rest of the transaction. */
const asAuthoringWorkerSql = (orgSql) =>
  `select set_config('role', 'trace_authoring_worker', true) is not null, set_config('trace.job_org_id', ${orgSql}, true) is not null;`;

/** Shared setup: one synthetic owner and an org (operator path); sets psql variables org_id and ws_id. */
function orgSetupSql({ owner, suffix, kind }) {
  if (!/^[a-z]+$/.test(kind)) throw new Error('bad kind');
  return [
    'insert into auth.users (id, aud, role, email) values',
    `  (${uuid(owner)}, 'authenticated', 'authenticated', 'p-conc-${kind}-${suffixOf(suffix)}@example.test');`,
    `select private.create_org('Org Conc ${kind}', 'org-conc-${kind}-${suffix}', 'customer', ${uuid(owner)},`,
    `  'Persona Conc ${kind}', ${uuid(randomUUID())}, p_grievance_contact => 'grievance@example.test') as org_id \\gset`,
    "select w.id as ws_id from public.workspaces as w where w.org_id = :'org_id' and w.is_default \\gset",
  ].join('\n');
}

/** H1 setup: an xlsx import job whose first batch (one error row) is committed, so the job is validating. */
export function importSetupSql({ owner, suffix }) {
  return [
    orgSetupSql({ owner, suffix, kind: 'imp' }),
    'insert into public.import_jobs (org_id, workspace_id, source_kind, template_version, created_by)',
    `  values (:'org_id', :'ws_id', 'xlsx', 'trace-items-v1', ${uuid(owner)}) returning id as job_id \\gset`,
    'begin;',
    asOwnerSql(owner),
    `select public.import_item_batch(:'job_id', ${IMPORT_ERROR_ROW(2)}) is not null;`,
    'commit;',
    "select 'JOB ' || :'job_id';",
  ].join('\n');
}

/** H1 connection A: a second batch (one error row), left open after the marker. */
export function importBatchSql({ owner, jobId, rowNo, marker: m }) {
  return [
    'begin isolation level read committed;',
    asOwnerSql(owner),
    `select public.import_item_batch(${uuid(jobId)}, ${IMPORT_ERROR_ROW(rowNo)}) is not null;`,
    `\\echo ${marker(m)}`,
  ].join('\n');
}

/** H1 connection B: the owner cancels the job. */
export function cancelSql({ owner, jobId, marker: m }) {
  return [
    'begin isolation level read committed;',
    asOwnerSql(owner),
    `update public.import_jobs set status = 'cancelled' where id = ${uuid(jobId)};`,
    `\\echo ${marker(m)}`,
  ].join('\n');
}

/** status|rows_error|stored error rows, read as the operator. */
export const importCountsSql = (jobId) =>
  [
    "select j.status || '|' || j.rows_error || '|' ||",
    '  (select count(distinct e.row_no) from public.import_row_errors as e where e.import_job_id = j.id)',
    `from public.import_jobs as j where j.id = ${uuid(jobId)};`,
  ].join('\n');

/** H1 verdict: the cancel waited for the batch, both committed, and the job counts both batches' rows. */
export function cancelVerdict({ waited, batchErrored, cancelErrored, counts }) {
  if (batchErrored) return 'the batch failed';
  if (!waited) return 'the cancel did not wait for the running batch';
  if (cancelErrored) return 'the cancel failed';
  const [status, rowsError, stored] = String(counts).split('|');
  if (status !== 'cancelled') return `the job is ${status}, not cancelled`;
  if (rowsError !== stored)
    return `the job counts ${rowsError} error rows but ${stored} are stored`;
  if (stored !== '2') return `${stored} error rows are stored, not 2`;
  return null;
}

/**
 * R5-71 setup (M1-p reviews: database Medium 1, security Low 1): a draft test version with no section yet whose
 * ruleset has the Standard settings (paste_written allowed_logged), on the operator path.
 */
export function pasteSetupSql({ owner, suffix }) {
  return [
    orgSetupSql({ owner, suffix, kind: 'paste' }),
    "insert into public.tests (org_id, workspace_id, name) values (:'org_id', :'ws_id', '[synthetic] Conc paste')",
    '  returning id as test_id \\gset',
    'insert into public.test_versions (org_id, test_id, total_time_seconds, quality_cutoff)',
    "  values (:'org_id', :'test_id', 1800, 40) returning id as version_id, ruleset_version_id as ruleset_id \\gset",
    "update public.ruleset_versions set preset_key = 'standard', settings = (select p.preset_values",
    "  from public.integrity_presets as p where p.preset_key = 'standard' and p.version = 1) where id = :'ruleset_id';",
    "select 'VER ' || :'version_id';",
    "select 'RS ' || :'ruleset_id';",
  ].join('\n');
}

/** R5-71 connection A: the owner stores Strict settings (paste_written blocked) in one write, left open. */
export function pasteSettingsSql({ owner, rulesetId, marker: m }) {
  return [
    'begin isolation level read committed;',
    "select p.preset_values::text as strict from public.integrity_presets as p where p.preset_key = 'strict'",
    '  and p.version = 1 \\gset',
    asOwnerSql(owner),
    "update public.ruleset_versions set preset_key = 'strict', settings = :'strict'::jsonb",
    `  where id = ${uuid(rulesetId)};`,
    `\\echo ${marker(m)}`,
  ].join('\n');
}

/** R5-71 connection B: the owner saves the draft with one written section naming no paste rule. */
export function pasteDraftSaveSql({ owner, versionId, marker: m }) {
  return [
    'begin isolation level read committed;',
    asOwnerSql(owner),
    `select public.save_test_draft(${uuid(versionId)}, '{"name": "[synthetic] Conc paste", "totalTimeSeconds": 1800,`,
    `  "qualityCutoff": 40, "sections": [{"name": "Essay", "format": "written", "weight": 100, "items": []}]}') is not null;`,
    `\\echo ${marker(m)}`,
  ].join('\n');
}

/** The written sections' paste rules of the version, read as the operator. */
export const pasteRulesSql = (versionId) =>
  "select coalesce(string_agg(coalesce(s.paste_rule, 'null'), ','), '') from public.sections as s" +
  ` where s.test_version_id = ${uuid(versionId)} and s.format = 'written';`;

/** R5-71 verdict: the save waited for the settings write, both committed, and the section took the new setting. */
export function pasteVerdict({ waited, settingsErrored, saveErrored, rules }) {
  if (settingsErrored) return 'the settings write failed';
  if (!waited) return 'the draft save did not wait for the settings write';
  if (saveErrored) return 'the draft save failed';
  if (rules !== 'blocked') return `the written section's paste rule is stale (${rules})`;
  return null;
}

/** M1 setup, operator part: an org and a queued count-1 drafting job. */
export function draftSetupSql({ owner, suffix }) {
  return [
    orgSetupSql({ owner, suffix, kind: 'draft' }),
    'insert into public.ai_draft_jobs (org_id, workspace_id, requested_by, format, skill_key, difficulty, count,',
    '    topic_sha256, provider, model_id, prompt_version)',
    `  values (:'org_id', :'ws_id', ${uuid(owner)}, 'mcq', 'verbal', 0.50, 1, repeat('e', 64), 'mock',`,
    "    'mock-drafter-v1', 'draft-v1') returning id as job_id \\gset",
    "select 'ORG ' || :'org_id';",
    "select 'WS ' || :'ws_id';",
    "select 'JOB ' || :'job_id';",
  ].join('\n');
}

/**
 * M1 setup, worker part (run as WORKER_USER, which may SET ROLE to the worker as the real login does): the
 * authoring worker moves the job to running and writes two items.
 */
export function draftWorkerSetupSql({ orgId, wsId, jobId }) {
  const item = `insert into public.items (org_id, workspace_id, format, skill_key) values (${uuid(orgId)}, ${uuid(wsId)}, 'mcq', 'verbal')`;
  return [
    'begin;',
    asAuthoringWorkerSql(uuid(orgId)),
    `update public.ai_draft_jobs set status = 'running' where id = ${uuid(jobId)};`,
    `${item} returning id as item_a \\gset`,
    `${item} returning id as item_b \\gset`,
    'commit;',
    "select 'ITEMA ' || :'item_a';",
    "select 'ITEMB ' || :'item_b';",
  ].join('\n');
}

/** M1: one delivery (a draft version of its own item, with its own content hash), left open after the marker. */
export function draftInsertSql({ orgId, jobId, itemId, shaChar, marker: m }) {
  if (!/^[0-9a-f]$/.test(shaChar)) throw new Error('bad hash character');
  return [
    'begin isolation level read committed;',
    asAuthoringWorkerSql(uuid(orgId)),
    'insert into public.item_versions (org_id, item_id, format, stem, options, skill_key, difficulty, ai_draft_job_id,',
    '    content_sha256)',
    `  values (${uuid(orgId)}, ${uuid(itemId)}, 'mcq', '[synthetic] Concurrent draft',`,
    `    '[{"id": "o1", "text": "One"}, {"id": "o2", "text": "Two"}]', 'verbal', 0.50, ${uuid(jobId)}, repeat('${shaChar}', 64));`,
    `\\echo ${marker(m)}`,
  ].join('\n');
}

/** status|stored drafts of the job, read as the operator. */
export const draftsSql = (jobId) =>
  [
    "select j.status || '|' || (select count(*) from public.item_versions as v where v.ai_draft_job_id = j.id)",
    `from public.ai_draft_jobs as j where j.id = ${uuid(jobId)};`,
  ].join('\n');

/**
 * M1 verdict: the second delivery waited, was refused after the first committed, one draft is stored, and the job
 * is still running (the refusal message is shared with "job not running", so a job that ended early would hide a
 * missing cap; database review L3).
 */
export function draftVerdict({ waited, firstErrored, secondErrored, state }) {
  if (firstErrored) return 'the first delivery failed';
  if (!waited) return 'the second delivery did not wait for the first';
  if (!secondErrored) return 'the second delivery was not refused';
  const [status, drafts] = String(state).split('|');
  if (status !== 'running') return `the job is ${status}, not running`;
  if (drafts !== '1') return `the job has ${drafts} drafts, not 1`;
  return null;
}

// M2 (specs/m2-scheduling-invites.md AT-M2-08, I-M2-3, R2-15): two connections book the last seat of a one-seat slot
// at once. The first holds its row locks open; the second must wait and, once the first commits, be refused with
// "slot full", so the slot never holds more bookings than seats. The setup builds what a scheduled-mode drive needs
// on the operator path (a published version drawing 1 item from a 10-item pool, R5-10), as the pgTAP preamble does.

/** M2 setup, operator part: the org, a 10x pool version, a scheduled drive with a one-seat slot, two candidates. */
export function seatSetupSql({ owner, suffix }) {
  const ct = (s) => `'v1.1.${Buffer.from(s).toString('base64url')}'`;
  const cand = (k) => [
    'insert into public.candidates (org_id, workspace_id, full_name_ct, key_version, contact_fingerprint)',
    `  values (:'org_id', :'ws_id', ${ct(`n-${k}`)}, 1, encode(sha256(convert_to('e-${k}-' || :'org_id', 'UTF8')), 'hex'))`,
    `  returning id as cand_${k} \\gset`,
    'insert into public.candidate_contacts (org_id, candidate_id, workspace_id, email_ct, email_bidx, email_hint,',
    '    key_version)',
    `  values (:'org_id', :'cand_${k}', :'ws_id', ${ct(`e-${k}`)},`,
    `    encode(sha256(convert_to('e-${k}-' || :'org_id', 'UTF8')), 'hex'), 'c•••@example.test', 1);`,
  ];
  return [
    orgSetupSql({ owner, suffix, kind: 'seat' }),
    'insert into public.items (org_id, workspace_id, format, skill_key, created_by)',
    `  select :'org_id', :'ws_id', 'mcq', 'verbal', ${uuid(owner)} from generate_series(1, 10);`,
    'insert into public.item_versions (org_id, item_id, format, stem, options, skill_key, difficulty, content_sha256,',
    '    created_by)',
    '  select i.org_id, i.id, \'mcq\', \'[synthetic] Seat item\', \'[{"id": "o1", "text": "One"}, {"id": "o2", "text": "Two"}]\',',
    `    'verbal', 0.50, repeat('c', 64), ${uuid(owner)} from public.items as i where i.org_id = :'org_id';`,
    'insert into public.item_answer_keys (org_id, item_version_id, format, key)',
    "  select v.org_id, v.id, 'mcq', '{\"option_id\": \"o1\"}' from public.item_versions as v where v.org_id = :'org_id';",
    "update public.item_versions set status = 'in_review' where org_id = :'org_id';",
    `update public.item_versions set status = 'approved', approved_by = ${uuid(owner)} where org_id = :'org_id';`,
    "insert into public.pools (org_id, workspace_id, name, format) values (:'org_id', :'ws_id', 'Seat pool', 'mcq')",
    '  returning id as pool_id \\gset',
    'insert into public.pool_items (org_id, pool_id, item_version_id)',
    "  select v.org_id, :'pool_id', v.id from public.item_versions as v where v.org_id = :'org_id';",
    "insert into public.tests (org_id, workspace_id, name) values (:'org_id', :'ws_id', 'Seat test') returning id as test_id \\gset",
    'insert into public.test_versions (org_id, test_id, total_time_seconds, quality_cutoff)',
    "  values (:'org_id', :'test_id', 1800, 40) returning id as tv_id \\gset",
    'insert into public.sections (org_id, test_version_id, position, name, format, weight, pool_id, draw_count, navigation)',
    "  values (:'org_id', :'tv_id', 1, 'Seat section', 'mcq', 100, :'pool_id', 1, 'free') returning id as sec_id \\gset",
    "update public.ruleset_versions as r set preset_key = 'standard', settings = (select p.preset_values",
    "  from public.integrity_presets as p where p.preset_key = 'standard' and p.version = 1)",
    "  where r.id = (select v.ruleset_version_id from public.test_versions as v where v.id = :'tv_id');",
    "update public.test_versions set status = 'published', content_sha256 = repeat('b', 64), snapshot_digest = (",
    "  select encode(sha256(convert_to(string_agg(:'sec_id' || ':' || pi.item_version_id::text, E'\\n'",
    "    order by :'sec_id' || ':' || pi.item_version_id::text collate \"C\"), 'UTF8')), 'hex')",
    "  from public.pool_items as pi where pi.pool_id = :'pool_id') where id = :'tv_id';",
    'insert into public.drives (org_id, test_id, default_test_version_id, name, mode, status, opens_at, deadline_at)',
    "  values (:'org_id', :'test_id', :'tv_id', 'Seat drive', 'scheduled', 'draft', now() - interval '1 day',",
    "    now() + interval '30 days') returning id as drive_id \\gset",
    "insert into public.slots (org_id, drive_id, starts_at, capacity) values (:'org_id', :'drive_id', now() + interval '2 days', 1)",
    '  returning id as slot_id \\gset',
    "update public.drives set status = 'scheduled' where id = :'drive_id';",
    ...cand('a'),
    ...cand('b'),
    "select 'ORG ' || :'org_id';",
    "select 'DRIVE ' || :'drive_id';",
    "select 'SLOT ' || :'slot_id';",
    "select 'CANDA ' || :'cand_a';",
    "select 'CANDB ' || :'cand_b';",
  ].join('\n');
}

/** M2: one booking (a drive invitation on the slot) by the org owner, left open after the marker. */
export function bookSql({ owner, orgId, driveId, slotId, candidateId, marker: m }) {
  return [
    'begin isolation level read committed;',
    asOwnerSql(owner),
    'insert into public.invitations (org_id, test_id, test_version_id, drive_id, slot_id, candidate_ref_id,',
    '    link_token_hash, adult_confirmed_by_inviter, expires_at)',
    `  select d.org_id, d.test_id, d.default_test_version_id, d.id, ${uuid(slotId)}, ${uuid(candidateId)},`,
    `    encode(sha256(convert_to(${uuid(candidateId)}, 'UTF8')), 'hex'), true, now() + interval '1 day'`,
    `  from public.drives as d where d.org_id = ${uuid(orgId)} and d.id = ${uuid(driveId)};`,
    `\\echo ${marker(m)}`,
  ].join('\n');
}

// M2 DC-M2-4 (specs/m2-scheduling-invites.md §8, R5-9; ADR-031 amendment 1): two cron claims at once. The first
// holds its claim open; the second, run meanwhile under a statement timeout, must take none of the org's due rows and
// must not wait (FOR UPDATE SKIP LOCKED), so overlapping ticks never double-send. Each claim is one transaction of
// simple-protocol statements (psql sends no prepared statement), the shape postgres.js uses with prepare: false through
// Hyperdrive. It connects as WORKER_USER only to SET ROLE to trace_messaging_worker (as jobs_messaging_login does).

/** M2 claim: one committed booking on the seat drive, so the planner leaves the org one due invite message. */
export function claimBookSql(ids) {
  return [bookSql({ ...ids, marker: 'BOOKED' }), 'commit;'].join('\n');
}

/** The first claim, as the messaging worker, left open after the marker; prints HELD <rows of the org>. */
export function claimHoldSql({ orgId, marker: m }) {
  return [
    'begin isolation level read committed;',
    'set local role trace_messaging_worker;',
    "select 'HELD ' || count(*) from private.claim_due_messages(now(), 1000) as c",
    `  where c.org_id = ${uuid(orgId)};`,
    `\\echo ${marker(m)}`,
  ].join('\n');
}

/** The second claim while the first holds: a wait would hit the statement timeout. Prints PROBE <rows>. */
export function claimProbeSql({ orgId }) {
  return [
    "set statement_timeout = '5s';",
    'begin isolation level read committed;',
    'set local role trace_messaging_worker;',
    "select 'PROBE ' || count(*) from private.claim_due_messages(now(), 1000) as c",
    `  where c.org_id = ${uuid(orgId)};`,
    'commit;',
  ].join('\n');
}

/** due planned|queued|distinct claim ids of the org's messages, read as the operator. */
export const claimStateSql = (orgId) =>
  [
    "select count(*) filter (where m.status = 'planned' and m.scheduled_for <= now()) || '|' ||",
    "  count(*) filter (where m.status = 'queued') || '|' || count(distinct m.claim_id)",
    `from public.outbound_messages as m where m.org_id = ${uuid(orgId)};`,
  ].join('\n');

/** DC-M2-4 verdict: the first claim took every due row, the second none and did not wait; one claim id per row. */
export function claimVerdict({ dueBefore, held, probe, probeErrored, state }) {
  if (!(Number(dueBefore) >= 1)) return 'the booking planned no due message';
  if (probeErrored) return 'the second claim waited or failed';
  if (String(held) !== String(dueBefore))
    return `the first claim took ${held} of ${dueBefore} due messages`;
  if (String(probe) !== '0') return `the second claim took ${probe} messages the first held`;
  const [due, queued, claims] = String(state).split('|');
  if (due !== '0' || queued !== String(held) || claims !== String(held))
    return `after both claims: due ${due}, queued ${queued}, claim ids ${claims}`;
  return null;
}

/** booked|live invitations of the slot, read as the operator. */
export const seatsSql = (slotId) =>
  [
    "select s.booked || '|' || (select count(*) from public.invitations as i where i.slot_id = s.id",
    "  and i.status not in ('revoked', 'expired', 'blocked_age'))",
    `from public.slots as s where s.id = ${uuid(slotId)};`,
  ].join('\n');

/** M2 verdict: the second booking waited and was refused as full; the slot holds exactly one booking. */
export function seatVerdict({ waited, firstErrored, secondRefusedFull, seats }) {
  if (firstErrored) return 'the first booking failed';
  if (!waited) return 'the second booking did not wait for the first';
  if (!secondRefusedFull) return 'the second booking was not refused as full';
  const [booked, invitations] = String(seats).split('|');
  if (booked !== '1' || invitations !== '1')
    return `the slot has booked ${booked}, invitations ${invitations}, not 1 and 1`;
  return null;
}

// M2 R2-22 (specs/m2-scheduling-invites.md R2-22, AT-M2-03; M2-REV-8): two more two-connection scenarios.
// (1) A phone duplicate across two concurrent uploads: both rows carry the same phone and different emails. The first
// ingest holds the drive's tests row (invitations_label bumps invitation_seq, m2_drives.sql:771-774, before the
// drive+phone advisory lock at :834) until it commits; the second waits on that row, then sees the first's invitation
// and is held as phone_shared (no confirmation), so exactly one of the two is invited (the R2-22 outcome). The wait is
// on the tests row, not on the advisory lock; either serializes the pair.
// (2) Opposite reschedules A->B and B->A: a third session holds FOR NO KEY UPDATE on both slots, the two moves start
// and both block on a slot lock (waiting is checked in pg_stat_activity), then the holder commits; repeated
// RACE_ROUNDS times (A and B swap back each round). On the old guard each move gets the FK's FOR KEY SHARE on its
// own target slot (compatible with NO KEY UPDATE) and then blocks on the id-ordered FOR UPDATE of invitations_book,
// so the release deadlocks (40P01) every round; with the slots locked in id order before the FK check both wait on
// the first slot and run in turn. Any deadlock or error fails the scenario. The moves are raw SQL: no retry on 40P01
// (an app-level retry would sit in the API client) can hide a deadlock here.

/** The api-side blind index and fingerprint: a stable synthetic sha256 hex per key and run. */
const blind = (k, suffix) =>
  createHash('sha256')
    .update(`${k}-${suffixOf(suffix)}`)
    .digest('hex');

/** One pre-encrypted upload row as the api sends it (synthetic values; the shapes the CHECKs require). */
export function ingestRowJson({ suffix, person, phone, rowNo = 1 }) {
  if (!/^[a-z0-9]{1,8}$/.test(person) || !/^[a-z0-9]{1,8}$/.test(phone)) throw new Error('bad key');
  if (!Number.isInteger(rowNo) || rowNo < 1 || rowNo > 200) throw new Error('bad row number');
  const ct = (s) => `v1.1.${Buffer.from(s).toString('base64url')}`;
  return JSON.stringify({
    rowNo,
    fullNameCt: ct(`n-${person}`),
    fingerprint: blind(`e-${person}`, suffix),
    keyVersion: 1,
    emailCt: ct(`e-${person}`),
    emailBidx: blind(`e-${person}`, suffix),
    emailHint: 'c•••@example.test',
    phoneCt: ct(`p-${phone}`),
    phoneBidx: blind(`p-${phone}`, suffix),
    phoneHint: '••••1234',
    adult: true,
    language: 'en',
    linkTokenHash: blind(`l-${person}-${rowNo}`, suffix),
    confirmPhoneDuplicate: false,
  });
}

/** Phone setup, operator part: the seat drive with room for both rows, and two open uploads on it. */
export function dupSetupSql({ owner, suffix }) {
  return [
    seatSetupSql({ owner, suffix }),
    "update public.slots set capacity = 5 where id = :'slot_id';",
    'insert into public.invite_uploads (org_id, drive_id, file_sha256, rows_total)',
    "  values (:'org_id', :'drive_id', repeat('a', 64), 1) returning id as up_a \\gset",
    'insert into public.invite_uploads (org_id, drive_id, file_sha256, rows_total)',
    "  values (:'org_id', :'drive_id', repeat('b', 64), 1) returning id as up_b \\gset",
    "select 'UPA ' || :'up_a';",
    "select 'UPB ' || :'up_b';",
  ].join('\n');
}

/** One upload's ingest by the org owner, left open after the marker; prints RES<tag> <reason or invited>|<held>. */
export function ingestSql({ owner, uploadId, rowJson, tag, marker: m }) {
  if (!/^[AB]$/.test(tag)) throw new Error('bad tag');
  if (/'/.test(rowJson)) throw new Error('bad row');
  return [
    'begin isolation level read committed;',
    asOwnerSql(owner),
    `select 'RES${tag} ' || coalesce(e ->> 'reason', 'invited') || '|' || coalesce(e ->> 'held', 'false')`,
    `  from jsonb_array_elements(public.ingest_invite_batch(${uuid(uploadId)}, '[${rowJson}]'::jsonb)) as e;`,
    `\\echo ${marker(m)}`,
  ].join('\n');
}

/** invitations|held error rows of the drive, read as the operator. */
export const dupStateSql = (driveId) =>
  [
    "select (select count(*) from public.invitations as i where i.phone_bidx is not null and i.status <> 'revoked'",
    `  and i.drive_id = ${uuid(driveId)}) || '|' ||`,
    '  (select count(*) from public.invite_upload_errors as e join public.invite_uploads as u',
    `    on u.org_id = e.org_id and u.id = e.upload_id where u.drive_id = ${uuid(driveId)} and e.held);`,
  ].join('\n');

/**
 * R2-22 verdict (phone): the second ingest waited for the first's lock on the drive's tests row, neither errored, the first was
 * invited, the second was held as phone_shared, and the drive holds one live invitation for the phone and one held row.
 */
export function dupVerdict({ waited, firstErrored, secondErrored, first, second, state }) {
  if (firstErrored) return 'the first upload failed';
  if (!waited) return 'the second upload did not wait for the first';
  if (secondErrored) return 'the second upload failed';
  if (first !== 'invited|false') return `the first upload row was ${first}, not invited`;
  if (second !== 'phone_shared|true')
    return `the second upload row was ${second}, not held as phone_shared`;
  const [invitations, held] = String(state).split('|');
  if (invitations !== '1' || held !== '1')
    return `the drive has ${invitations} live phone invitations and ${held} held rows, not 1 and 1`;
  return null;
}

/** Reschedule setup, operator part: two slots of two seats, one invitation on each (the seat drive's candidates). */
export function swapSetupSql({ owner, suffix }) {
  return [
    seatSetupSql({ owner, suffix }),
    "update public.slots set capacity = 2 where id = :'slot_id';",
    'insert into public.slots (org_id, drive_id, starts_at, capacity)',
    "  values (:'org_id', :'drive_id', now() + interval '3 days', 2) returning id as slot2_id \\gset",
    'insert into public.invitations (org_id, test_id, test_version_id, drive_id, slot_id, candidate_ref_id,',
    '    link_token_hash, adult_confirmed_by_inviter, expires_at)',
    "  select d.org_id, d.test_id, d.default_test_version_id, d.id, :'slot_id', :'cand_a',",
    "    encode(sha256(convert_to(:'cand_a', 'UTF8')), 'hex'), true, now() + interval '1 day'",
    "  from public.drives as d where d.id = :'drive_id' returning id as inv_a \\gset",
    'insert into public.invitations (org_id, test_id, test_version_id, drive_id, slot_id, candidate_ref_id,',
    '    link_token_hash, adult_confirmed_by_inviter, expires_at)',
    "  select d.org_id, d.test_id, d.default_test_version_id, d.id, :'slot2_id', :'cand_b',",
    "    encode(sha256(convert_to(:'cand_b', 'UTF8')), 'hex'), true, now() + interval '1 day'",
    "  from public.drives as d where d.id = :'drive_id' returning id as inv_b \\gset",
    "select 'ORG ' || :'org_id';",
    "select 'SLOT1 ' || :'slot_id';",
    "select 'SLOT2 ' || :'slot2_id';",
    "select 'INVA ' || :'inv_a';",
    "select 'INVB ' || :'inv_b';",
  ].join('\n');
}

export const RACE_ROUNDS = 5;

/** The holder: a third session takes FOR NO KEY UPDATE on both slots (id order) and keeps the transaction open. */
export const holdSlotsSql = ({ slot1, slot2, marker: m }) =>
  [
    'begin;',
    `select id from public.slots where id in (${uuid(slot1)}, ${uuid(slot2)}) order by id for no key update;`,
    `\\echo ${marker(m)}`,
  ].join('\n');
export const releaseHoldSql = () => 'commit;';
/**
 * How many moves are blocked on a row lock inside reschedule_invitation (both must be, before the holder releases).
 * Old guard: blocked on the id-ordered FOR UPDATE after the FK key-share; fixed guard: blocked on the first slot's
 * FOR UPDATE before the FK check. Either way the wait is a tuple or transactionid lock.
 */
export const movesWaitingSql = () =>
  "select count(*) from pg_stat_activity where wait_event_type = 'Lock' and wait_event in ('transactionid', 'tuple') and query like 'select public.reschedule_invitation(%';";

/** One staff move (reschedule_invitation) by the org owner, then committed. */
export function raceMoveSql({ owner, invitationId, toSlotId, marker: m }) {
  return [
    'begin isolation level read committed;',
    asOwnerSql(owner),
    `select public.reschedule_invitation(${uuid(invitationId)}, ${uuid(toSlotId)}) is not null;`,
    'commit;',
    `\\echo ${marker(m)}`,
  ].join('\n');
}

/** booked(slot1)|booked(slot2)|A on slot2|B on slot1|reschedule events of both, read as the operator. */
export const swapStateSql = ({ slot1, slot2, invA, invB }) =>
  [
    `select (select booked from public.slots where id = ${uuid(slot1)}) || '|' ||`,
    `  (select booked from public.slots where id = ${uuid(slot2)}) || '|' ||`,
    `  (select count(*) from public.invitations where id = ${uuid(invA)} and slot_id = ${uuid(slot2)}) || '|' ||`,
    `  (select count(*) from public.invitations where id = ${uuid(invB)} and slot_id = ${uuid(slot1)}) || '|' ||`,
    `  (select count(*) from public.reschedule_events where invitation_id in (${uuid(invA)}, ${uuid(invB)}));`,
  ].join('\n');

/**
 * R2-22 verdict (opposite reschedules, blocked then released together, RACE_ROUNDS times): no round deadlocked (40P01), no other
 * error, every round ran, each invitation ended on the other slot (an odd number of swaps), each slot still holds one
 * seat, and two reschedule events were written per round.
 */
export function swapVerdict({ rounds, deadlocks, errored, state }) {
  if (deadlocks > 0)
    return `${deadlocks} deadlock(s) in ${rounds} round(s) of opposite reschedules (40P01)`;
  if (errored) return `a reschedule failed in round ${rounds}`;
  if (rounds !== RACE_ROUNDS) return `only ${rounds} of ${RACE_ROUNDS} rounds ran`;
  const [booked1, booked2, aMoved, bMoved, events] = String(state).split('|');
  const swapped = rounds % 2 === 1 ? '1' : '0';
  if (aMoved !== swapped || bMoved !== swapped)
    return `the invitations are not where ${rounds} swaps leave them (${aMoved}, ${bMoved})`;
  if (booked1 !== '1' || booked2 !== '1')
    return `the slots hold ${booked1} and ${booked2} seats, not 1 and 1`;
  if (events !== String(2 * rounds))
    return `${events} reschedule events were written, not ${2 * rounds}`;
  return null;
}

const psql = (user) => {
  if (user !== 'postgres' && user !== WORKER_USER) throw new Error('unknown database user');
  return [
    'exec',
    '-i',
    target.container,
    'psql',
    '-U',
    user,
    '-d',
    target.database,
    '-X',
    '-q',
    '-At',
  ];
};

function runOnce(sql, user = 'postgres') {
  const r = spawnSync('docker', [...psql(user), '-v', 'ON_ERROR_STOP=1'], {
    input: sql,
    encoding: 'utf8',
  });
  return { status: r.status, out: (r.stdout || '').trim() };
}

/** An interactive psql session in the container; output is collected, never printed. */
function openSession(user = 'postgres') {
  const child = spawn('docker', [...psql(user), '-v', 'ON_ERROR_STOP=0'], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const s = { out: '', err: '', child };
  child.stdout.on('data', (d) => (s.out += d));
  child.stderr.on('data', (d) => (s.err += d));
  s.send = (sql) => child.stdin.write(`${sql}\n`);
  s.close = () =>
    new Promise((resolve) => {
      child.on('close', resolve);
      child.stdin.end();
    });
  return s;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A wall-clock deadline: each check may itself take a docker exec (database review Info 4).
async function until(check) {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    if (check()) return true;
    await sleep(POLL_MS);
  }
  return false;
}

async function scenario(isolation) {
  const ownerA = randomUUID();
  const ownerB = randomUUID();
  const setup = runOnce(setupSql({ ownerA, ownerB, suffix: randomBytes(4).toString('hex') }));
  const orgId = (setup.out.match(/^ORG (\S+)$/m) || [])[1];
  if (setup.status !== 0 || !isUuid(orgId ?? '')) return 'setup failed';

  if (isolation !== 'read committed') {
    const solo = openSession();
    try {
      solo.send(demoteSql({ isolation, orgId, userId: ownerA, marker: 'A_UPDATED' }));
      solo.send('commit;\n\\echo A_DONE');
      if (!(await until(() => solo.out.includes('A_DONE')))) return 'the demotion did not finish';
    } finally {
      await solo.close();
    }
    return upFrontVerdict({
      refused: /READ COMMITTED only/.test(solo.err),
      owners: Number(runOnce(ownersSql(orgId)).out),
    });
  }
  const a = openSession();
  const b = openSession();
  try {
    a.send(demoteSql({ isolation, orgId, userId: ownerA, marker: 'A_UPDATED' }));
    if (!(await until(() => a.out.includes('A_UPDATED')))) return 'the first demotion did not run';
    b.send(demoteSql({ isolation, orgId, userId: ownerB, marker: 'B_UPDATED' }));
    b.send('commit;\n\\echo B_DONE');
    const waited = await until(() => runOnce(waitingSql(ownerB)).out === '1');
    if (!waited) return 'the second demotion did not wait for the first';
    a.send('commit;\n\\echo A_DONE');
    if (!(await until(() => a.out.includes('A_DONE')))) return 'the first commit did not finish';
    if (!(await until(() => b.out.includes('B_DONE'))))
      return 'the second transaction did not finish';
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
  const owners = Number(runOnce(ownersSql(orgId)).out);
  return verdict({ firstErrored: /ERROR/.test(a.err), secondErrored: /ERROR/.test(b.err), owners });
}

/**
 * Two connections hold A open after its marker; B is sent with its commit and must wait on a row lock (seen by
 * waitKey in pg_stat_activity) until A commits. Returns null when it ran, else the failed step.
 */
async function race({ aSql, aMarker, bSql, waitKey, user = 'postgres' }) {
  const a = openSession(user);
  const b = openSession(user);
  const result = { waited: false };
  try {
    a.send(aSql);
    if (!(await until(() => a.out.includes(aMarker) || /ERROR/.test(a.err))))
      return { problem: 'A did not run' };
    b.send(bSql);
    b.send('commit;\n\\echo B_DONE');
    result.waited = await until(() => runOnce(waitingSql(waitKey), user).out === '1');
    a.send('commit;\n\\echo A_DONE');
    if (!(await until(() => a.out.includes('A_DONE'))))
      return { problem: 'the first commit did not finish' };
    if (!(await until(() => b.out.includes('B_DONE'))))
      return { problem: 'the second transaction did not finish' };
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
  return { ...result, aErr: a.err, bErr: b.err, aOut: a.out, bOut: b.out };
}

async function importCancelScenario() {
  const owner = randomUUID();
  const setup = runOnce(importSetupSql({ owner, suffix: randomBytes(4).toString('hex') }));
  const jobId = (setup.out.match(/^JOB (\S+)$/m) || [])[1];
  if (setup.status !== 0 || !isUuid(jobId ?? '')) return 'setup failed';
  const r = await race({
    aSql: importBatchSql({ owner, jobId, rowNo: 3, marker: 'A_BATCHED' }),
    aMarker: 'A_BATCHED',
    bSql: cancelSql({ owner, jobId, marker: 'B_CANCELLED' }),
    waitKey: jobId,
  });
  if (r.problem) return r.problem;
  return cancelVerdict({
    waited: r.waited,
    batchErrored: /ERROR/.test(r.aErr),
    cancelErrored: /ERROR/.test(r.bErr),
    counts: runOnce(importCountsSql(jobId)).out,
  });
}

async function draftCapScenario() {
  const owner = randomUUID();
  const setup = runOnce(draftSetupSql({ owner, suffix: randomBytes(4).toString('hex') }));
  const pick = (out, k) => (out.match(new RegExp(`^${k} (\\S+)$`, 'm')) || [])[1] ?? '';
  const [orgId, wsId, jobId] = ['ORG', 'WS', 'JOB'].map((k) => pick(setup.out, k));
  if (setup.status !== 0 || ![orgId, wsId, jobId].every(isUuid)) return 'setup failed';
  const worker = runOnce(draftWorkerSetupSql({ orgId, wsId, jobId }), WORKER_USER);
  const [itemA, itemB] = ['ITEMA', 'ITEMB'].map((k) => pick(worker.out, k));
  if (worker.status !== 0 || ![itemA, itemB].every(isUuid)) return 'worker setup failed';
  const r = await race({
    user: WORKER_USER,
    aSql: draftInsertSql({ orgId, jobId, itemId: itemA, shaChar: 'c', marker: 'A_DRAFTED' }),
    aMarker: 'A_DRAFTED',
    bSql: draftInsertSql({ orgId, jobId, itemId: itemB, shaChar: 'd', marker: 'B_DRAFTED' }),
    waitKey: itemB,
  });
  if (r.problem) return r.problem;
  return draftVerdict({
    waited: r.waited,
    firstErrored: /ERROR/.test(r.aErr),
    secondErrored: /an AI draft needs its running drafting job/.test(r.bErr),
    state: runOnce(draftsSql(jobId)).out,
  });
}

async function pasteScenario() {
  const owner = randomUUID();
  const setup = runOnce(pasteSetupSql({ owner, suffix: randomBytes(4).toString('hex') }));
  const pick = (k) => (setup.out.match(new RegExp(`^${k} (\\S+)$`, 'm')) || [])[1] ?? '';
  const [versionId, rulesetId] = ['VER', 'RS'].map(pick);
  if (setup.status !== 0 || ![versionId, rulesetId].every(isUuid)) return 'setup failed';
  const r = await race({
    aSql: pasteSettingsSql({ owner, rulesetId, marker: 'A_SETTINGS' }),
    aMarker: 'A_SETTINGS',
    bSql: pasteDraftSaveSql({ owner, versionId, marker: 'B_SAVED' }),
    waitKey: versionId,
  });
  if (r.problem) return r.problem;
  return pasteVerdict({
    waited: r.waited,
    settingsErrored: /ERROR/.test(r.aErr),
    saveErrored: /ERROR/.test(r.bErr),
    rules: runOnce(pasteRulesSql(versionId)).out,
  });
}

export const M1_SCENARIOS = Object.freeze([
  {
    name: 'draft save during a settings write',
    run: pasteScenario,
    ok: 'the save waited and took the new paste rule',
  },
  {
    name: 'import cancel during a batch',
    run: importCancelScenario,
    ok: 'the cancel waited and counted the batch',
  },
  {
    name: 'count-1 drafting job',
    run: draftCapScenario,
    ok: 'the second delivery waited and was refused',
  },
]);

async function seatScenario() {
  const owner = randomUUID();
  const setup = runOnce(seatSetupSql({ owner, suffix: randomBytes(4).toString('hex') }));
  const pick = (k) => (setup.out.match(new RegExp(`^${k} (\\S+)$`, 'm')) || [])[1] ?? '';
  const [orgId, driveId, slotId, candA, candB] = ['ORG', 'DRIVE', 'SLOT', 'CANDA', 'CANDB'].map(
    pick,
  );
  if (setup.status !== 0 || ![orgId, driveId, slotId, candA, candB].every(isUuid))
    return 'setup failed';
  const ids = { owner, orgId, driveId, slotId };
  const r = await race({
    aSql: bookSql({ ...ids, candidateId: candA, marker: 'A_BOOKED' }),
    aMarker: 'A_BOOKED',
    bSql: bookSql({ ...ids, candidateId: candB, marker: 'B_BOOKED' }),
    waitKey: candB,
  });
  if (r.problem) return r.problem;
  return seatVerdict({
    waited: r.waited,
    firstErrored: /ERROR/.test(r.aErr),
    secondRefusedFull: /TRACE_GUARD: slot full/.test(r.bErr),
    seats: runOnce(seatsSql(slotId)).out,
  });
}

async function claimScenario() {
  const owner = randomUUID();
  const setup = runOnce(seatSetupSql({ owner, suffix: randomBytes(4).toString('hex') }));
  const pick = (k) => (setup.out.match(new RegExp(`^${k} (\\S+)$`, 'm')) || [])[1] ?? '';
  const [orgId, driveId, slotId, candA] = ['ORG', 'DRIVE', 'SLOT', 'CANDA'].map(pick);
  if (setup.status !== 0 || ![orgId, driveId, slotId, candA].every(isUuid)) return 'setup failed';
  const booked = runOnce(claimBookSql({ owner, orgId, driveId, slotId, candidateId: candA }));
  if (booked.status !== 0) return 'the booking failed';
  const dueBefore = runOnce(claimStateSql(orgId)).out.split('|')[0];
  const a = openSession(WORKER_USER);
  try {
    a.send(claimHoldSql({ orgId, marker: 'A_CLAIMED' }));
    if (!(await until(() => a.out.includes('A_CLAIMED') || /ERROR/.test(a.err))))
      return 'the first claim did not run';
    if (/ERROR/.test(a.err)) return 'the first claim failed';
    const b = runOnce(claimProbeSql({ orgId }), WORKER_USER);
    a.send('commit;\n\\echo A_DONE');
    if (!(await until(() => a.out.includes('A_DONE')))) return 'the first commit did not finish';
    const held = (a.out.match(/^HELD (\d+)$/m) || [])[1];
    const probe = (b.out.match(/^PROBE (\d+)$/m) || [])[1];
    return claimVerdict({
      dueBefore,
      held,
      probe,
      probeErrored: b.status !== 0 || probe === undefined,
      state: runOnce(claimStateSql(orgId)).out,
    });
  } finally {
    await a.close();
  }
}

async function phoneDuplicateScenario() {
  const owner = randomUUID();
  const suffix = randomBytes(4).toString('hex');
  const setup = runOnce(dupSetupSql({ owner, suffix }));
  const pick = (k) => (setup.out.match(new RegExp(`^${k} (\\S+)$`, 'm')) || [])[1] ?? '';
  const [orgId, driveId, upA, upB] = ['ORG', 'DRIVE', 'UPA', 'UPB'].map(pick);
  if (setup.status !== 0 || ![orgId, driveId, upA, upB].every(isUuid)) return 'setup failed';
  const r = await race({
    aSql: ingestSql({
      owner,
      uploadId: upA,
      rowJson: ingestRowJson({ suffix, person: 'p1', phone: 'ph1' }),
      tag: 'A',
      marker: 'A_INGESTED',
    }),
    aMarker: 'A_INGESTED',
    bSql: ingestSql({
      owner,
      uploadId: upB,
      rowJson: ingestRowJson({ suffix, person: 'p2', phone: 'ph1' }),
      tag: 'B',
      marker: 'B_INGESTED',
    }),
    waitKey: upB,
  });
  if (r.problem) return r.problem;
  const res = (out, tag) => (out.match(new RegExp(`^RES${tag} (\\S+)$`, 'm')) || [])[1] ?? 'none';
  return dupVerdict({
    waited: r.waited,
    firstErrored: /ERROR/.test(r.aErr),
    secondErrored: /ERROR/.test(r.bErr),
    first: res(r.aOut, 'A'),
    second: res(r.bOut, 'B'),
    state: runOnce(dupStateSql(driveId)).out,
  });
}

async function oppositeRescheduleScenario() {
  const owner = randomUUID();
  const setup = runOnce(swapSetupSql({ owner, suffix: randomBytes(4).toString('hex') }));
  const pick = (k) => (setup.out.match(new RegExp(`^${k} (\\S+)$`, 'm')) || [])[1] ?? '';
  const [slot1, slot2, invA, invB] = ['SLOT1', 'SLOT2', 'INVA', 'INVB'].map(pick);
  if (setup.status !== 0 || ![slot1, slot2, invA, invB].every(isUuid)) return 'setup failed';
  // Each round: C locks both slots FOR NO KEY UPDATE, A (slot 1 -> 2) and B (slot 2 -> 1) start and both block,
  // C commits; the next round swaps them back. A and B stay open between rounds.
  const a = openSession();
  const b = openSession();
  const c = openSession();
  const count = (s, m) => (s.out.match(new RegExp(`^${m}$`, 'gm')) || []).length;
  let rounds = 0;
  let deadlocks = 0;
  let errored = false;
  try {
    for (let i = 0; i < RACE_ROUNDS && !errored; i += 1) {
      c.send(holdSlotsSql({ slot1, slot2, marker: 'C_HELD' }));
      if (!(await until(() => count(c, 'C_HELD') === i + 1)))
        return 'the slot locks were not taken';
      const [toA, toB] = i % 2 === 0 ? [slot2, slot1] : [slot1, slot2];
      a.send(raceMoveSql({ owner, invitationId: invA, toSlotId: toA, marker: 'A_DONE' }));
      b.send(raceMoveSql({ owner, invitationId: invB, toSlotId: toB, marker: 'B_DONE' }));
      if (!(await until(() => runOnce(movesWaitingSql()).out === '2')))
        return 'both moves did not block on the held slots';
      c.send(releaseHoldSql());
      if (!(await until(() => count(a, 'A_DONE') === i + 1 && count(b, 'B_DONE') === i + 1)))
        return 'a move did not finish';
      rounds = i + 1;
      deadlocks = (`${a.err}${b.err}`.match(/deadlock detected/g) || []).length;
      errored = /ERROR/.test(`${a.err}${b.err}`);
    }
  } finally {
    await Promise.all([a.close(), b.close(), c.close()]);
  }
  return swapVerdict({
    rounds,
    deadlocks,
    errored: errored && deadlocks === 0,
    state: runOnce(swapStateSql({ slot1, slot2, invA, invB })).out,
  });
}

export const M2_SCENARIOS = Object.freeze([
  {
    name: 'last seat of a slot',
    run: seatScenario,
    ok: 'the second booking waited and was refused as full',
  },
  {
    name: 'two messaging claims at once',
    run: claimScenario,
    ok: 'the second claim skipped the held rows without waiting',
  },
  {
    name: 'phone duplicate across two uploads',
    run: phoneDuplicateScenario,
    ok: 'the second upload waited and was held as phone_shared',
  },
  {
    name: 'opposite reschedules at once',
    run: oppositeRescheduleScenario,
    ok: 'the moves started together, no deadlock, both slots swapped each round',
  },
]);

// M3a (specs/m3a-session-authority.md A-18, DB-10, section 12): two consents of one invitation at once, as the candidate
// gateway sends them (role trace_candidate under a lobby token). consents_guard locks the invitation FOR UPDATE,
// because the minting trigger sets a key column of that row later in the same statement. The window between the two is made wide: a
// third session holds the test version's row, so the first insert stops in its foreign key check, after the guard and
// before the trigger. The second starts then. With the right lock it waits in its guard, and once the first has committed
// it finds the consent and changes nothing. With FOR SHARE it gets past its guard and waits on the first's unique key,
// while the first's trigger waits for its share lock: a deadlock (40P01), every time.

/** Consent setup, operator part: the seat drive with one invitation of its first candidate. */
export function consentSetupSql({ owner, suffix }) {
  return [
    seatSetupSql({ owner, suffix }),
    'insert into public.invitations (org_id, test_id, test_version_id, drive_id, slot_id, candidate_ref_id,',
    '    link_token_hash, adult_confirmed_by_inviter, expires_at)',
    "  select d.org_id, d.test_id, d.default_test_version_id, d.id, :'slot_id', :'cand_a',",
    "    encode(sha256(convert_to(:'cand_a', 'UTF8')), 'hex'), true, now() + interval '1 day'",
    "  from public.drives as d where d.id = :'drive_id' returning id as inv_id, candidate_id as inv_cand \\gset",
    "select v.ruleset_version_id as rs_id, v.notice_version_id as nv_id from public.test_versions as v where v.id = :'tv_id' \\gset",
    "select 'INV ' || :'inv_id';",
    "select 'CAND ' || :'inv_cand';",
    "select 'VER ' || :'tv_id';",
    "select 'RS ' || :'rs_id';",
    "select 'NV ' || :'nv_id';",
  ].join('\n');
}

/** Before the consent: the api records the one-time code, then the candidate answers 18+ under a lobby token. */
export function consentReadySql({ orgId, invitationId, candidateId }) {
  const where = `where org_id = ${uuid(orgId)} and id = ${uuid(invitationId)};`;
  return [
    'begin;',
    'set local role trace_api;',
    `select set_config('trace.api_org_id', ${uuid(orgId)}, true) is not null;`,
    `update public.invitations set status = 'sent' ${where}`,
    `update public.invitations set status = 'otp_verified' ${where}`,
    'commit;',
    'begin;',
    asCandidateSql({ orgId, invitationId, candidateId, typ: 'lobby' }),
    `update public.invitations set adult_self_declared = true ${where}`,
    'commit;',
  ].join('\n');
}

/** The holder: a third session locks the version row the first insert's foreign key check needs. */
export const consentHoldSql = ({ versionId, marker: m }) =>
  [
    'begin;',
    `select id from public.test_versions where id = ${uuid(versionId)} for update;`,
    `\\echo ${marker(m)}`,
  ].join('\n');

/** One consent as the candidate gateway records it, then committed. */
export function consentInsertSql({
  orgId,
  invitationId,
  candidateId,
  versionId,
  rulesetId,
  noticeId,
  marker: m,
}) {
  return [
    'begin isolation level read committed;',
    asCandidateSql({ orgId, invitationId, candidateId, typ: 'lobby' }),
    'insert into public.consents (id, org_id, invitation_id, test_version_id, ruleset_version_id, notice_version_id,',
    '    rendered_sha256, language, event)',
    `  values (gen_random_uuid(), ${uuid(orgId)}, ${uuid(invitationId)}, ${uuid(versionId)}, ${uuid(rulesetId)}, ${uuid(noticeId)},`,
    "    repeat('d', 64), 'en', 'granted') on conflict (org_id, invitation_id, event) do nothing;",
    'commit;',
    `\\echo ${marker(m)}`,
  ].join('\n');
}

/** How many consents of the invitation are blocked on a lock. */
export const consentsWaitingSql = (invitationId) =>
  `select count(*) from pg_stat_activity where wait_event_type = 'Lock' and query like 'insert into public.consents %${uuid(invitationId).slice(1, -1)}%';`;

/** consents|minted session ids|consent.granted audit rows of the invitation, read as the operator. */
export const consentStateSql = (invitationId) =>
  [
    `select (select count(*) from public.consents where invitation_id = ${uuid(invitationId)}) || '|' ||`,
    `  (select count(session_id) from public.invitations where id = ${uuid(invitationId)}) || '|' ||`,
    "  (select count(*) from public.audit_log where action = 'consent.granted'",
    `    and details ->> 'invitation_id' = ${uuid(invitationId)});`,
  ].join('\n');

/** M3a verdict: the second consent waited, neither failed, and one of everything is stored. */
export function consentVerdict({ waited, deadlocks, errored, state }) {
  if (!waited) return 'the second consent did not wait for the first';
  if (deadlocks > 0) return 'the two consents deadlocked';
  if (errored) return 'a consent failed';
  if (state !== '1|1|1')
    return `consents, session ids and audit rows are ${state}, not one of each`;
  return null;
}

async function consentScenario() {
  const owner = randomUUID();
  const setup = runOnce(consentSetupSql({ owner, suffix: randomBytes(4).toString('hex') }));
  const pick = (k) => (setup.out.match(new RegExp(`^${k} (\\S+)$`, 'm')) || [])[1] ?? '';
  const [orgId, invitationId, candidateId, versionId, rulesetId, noticeId] = [
    'ORG',
    'INV',
    'CAND',
    'VER',
    'RS',
    'NV',
  ].map(pick);
  const ids = { orgId, invitationId, candidateId, versionId, rulesetId, noticeId };
  if (setup.status !== 0 || !Object.values(ids).every(isUuid)) return 'setup failed';
  if (runOnce(consentReadySql(ids), WORKER_USER).status !== 0) return 'the api setup failed';
  // WORKER_USER connects only to SET ROLE (to trace_candidate, and as the holder): postgres may not.
  const [a, b, c] = [WORKER_USER, WORKER_USER, WORKER_USER].map(openSession);
  const waiting = (n) =>
    until(() => runOnce(consentsWaitingSql(invitationId), WORKER_USER).out === String(n));
  let waited = false;
  try {
    c.send(consentHoldSql({ versionId, marker: 'C_HELD' }));
    if (!(await until(() => c.out.includes('C_HELD')))) return 'the version lock was not taken';
    a.send(consentInsertSql({ ...ids, marker: 'A_DONE' }));
    if (!(await waiting(1))) return 'the first consent did not reach its foreign key check';
    b.send(consentInsertSql({ ...ids, marker: 'B_DONE' }));
    waited = await waiting(2);
    c.send('commit;');
    if (!(await until(() => a.out.includes('A_DONE') && b.out.includes('B_DONE'))))
      return 'a consent did not finish';
  } finally {
    await Promise.all([a.close(), b.close(), c.close()]);
  }
  return consentVerdict({
    waited,
    deadlocks: (`${a.err}${b.err}`.match(/deadlock detected/g) || []).length,
    errored: /ERROR/.test(`${a.err}${b.err}${c.err}`),
    state: runOnce(consentStateSql(invitationId)).out,
  });
}

export const M3A_SCENARIOS = Object.freeze([
  {
    name: 'two consents at once',
    run: consentScenario,
    ok: 'the second consent waited and changed nothing',
  },
]);

// M3b (specs/m3b-candidate-experience.md AT-M3b-39, B-11, 3.6, W0-4, W0-24): the pairs that can meet on one invitation, each
// as its real caller sends it (WORKER_USER connects only to SET ROLE). The first transaction is held open; the second must
// be seen waiting on its lock, or, where the function skips locked rows, must come back at once with nothing. Every scenario
// builds its own org-conc-seat-* org with one consented invitation. What stays behind until the next reset is closed work: a
// decided request, a withdrawn or submitted session, and one session left in progress.

const bare = (v) => uuid(v).slice(1, -1);
const TYPS = Object.freeze(['lobby', 'portal']);
const JOB_ROLES = Object.freeze(['trace_worker', 'trace_quality_worker', 'trace_integrity_worker']);

/** The caller is the invitation's candidate under a lobby or portal token, for the rest of the transaction. */
export function asCandidateSql({ orgId, invitationId, candidateId, typ }) {
  if (!TYPS.includes(typ)) throw new Error('unknown token type');
  return [
    'set local role trace_candidate;',
    `select set_config('request.jwt.claims', '{"sub": "${bare(candidateId)}", "org_id": "${bare(orgId)}", "invitation_id": "${bare(invitationId)}", "candidate_id": "${bare(candidateId)}", "typ": "${typ}"}', true) is not null;`,
  ].join('\n');
}

/** The caller is a jobs worker bound to the org, for the rest of the transaction. */
export function asJobSql({ role, orgId }) {
  if (!JOB_ROLES.includes(role)) throw new Error('unknown job role');
  return [
    `set local role ${role};`,
    `select set_config('trace.job_org_id', ${uuid(orgId)}, true) is not null;`,
  ].join('\n');
}

const BEGIN = 'begin isolation level read committed;';
const held = (lines, m) => [BEGIN, ...lines, `\\echo ${marker(m)}`].join('\n');

/** The candidate asks the employer for 50 percent (above the automatic 25), committed. */
export const askSql = (ids) =>
  [
    BEGIN,
    asCandidateSql({ ...ids, typ: 'lobby' }),
    'insert into public.extra_time_requests (org_id, invitation_id, requested_pct, choice)',
    `  values (${uuid(ids.orgId)}, ${uuid(ids.invitationId)}, 50, 'ask');`,
    'commit;',
  ].join('\n');

/** The request was made that many hours ago. The guard sets now(), so the operator turns it off for this one statement. */
export function agedSql({ invitationId, hours }) {
  if (!Number.isInteger(hours) || hours < 1 || hours > 72) throw new Error('bad age');
  return [
    'begin;',
    'alter table public.extra_time_requests disable trigger extra_time_requests_guard;',
    `update public.extra_time_requests set requested_at = requested_at - interval '${hours} hours',`,
    `  decision_due_at = decision_due_at - interval '${hours} hours' where invitation_id = ${uuid(invitationId)};`,
    'alter table public.extra_time_requests enable always trigger extra_time_requests_guard;',
    'commit;',
  ].join('\n');
}

const decideSql = ({ invitationId, set }) =>
  `with d as (update public.extra_time_requests set ${set} where invitation_id = ${uuid(invitationId)} and status = 'pending' returning id) select 'ROWS ' || count(*) from d;`;

/** The three ways a pending request ends, each left open after the marker; prints ROWS <changed rows>. */
export const DECISIONS = Object.freeze({
  approval: {
    sql: ({ marker: m, ...ids }) =>
      held([asOwnerSql(ids.owner), decideSql({ ...ids, set: "status = 'approved'" })], m),
    state: 'approved|50|member|true|1|1',
  },
  job: {
    sql: ({ marker: m, ...ids }) =>
      held(
        [
          asJobSql({ role: 'trace_worker', orgId: ids.orgId }),
          "set local statement_timeout = '5s';",
          `select 'ROWS ' || count(*) from private.extra_time_sla(500) as s where s.org_id = ${uuid(ids.orgId)};`,
        ],
        m,
      ),
    state: 'expired|25|sla|false|1|1',
  },
  'start now': {
    sql: ({ marker: m, ...ids }) =>
      held(
        [
          asCandidateSql({ ...ids, typ: 'lobby' }),
          decideSql({ ...ids, set: "choice = 'start_now'" }),
        ],
        m,
      ),
    state: 'auto_approved|25|policy|false|0|1',
  },
});

/** status|granted percent|decided by|a member's id is there|messages planned|decisions audited, read as the operator. */
export const decisionStateSql = (invitationId) =>
  [
    "select concat_ws('|', r.status, coalesce(r.granted_pct::text, '-'), coalesce(r.decided_by_kind, '-'),",
    '  (r.decided_by is not null)::text, (select count(*) from public.outbound_messages as m',
    "    where m.invitation_id = r.invitation_id and m.purpose = 'extra_time'),",
    "  (select count(*) from public.audit_log as l where l.object_id = r.id and l.action = 'extra_time.decided'))",
    `from public.extra_time_requests as r where r.invitation_id = ${uuid(invitationId)};`,
  ].join('\n');

/** B-11 verdict: the first decided, the second changed nothing (it waited, or skipped the locked row), and the row is whole. */
export function decisionVerdict({
  first,
  second,
  waited,
  deadlocks,
  errored,
  firstRows,
  secondRows,
  state,
}) {
  if (deadlocks > 0) return 'the two decisions deadlocked';
  if (errored) return 'a decision failed';
  if (String(firstRows) !== '1') return 'the first decision changed nothing';
  if (second === 'job' && waited)
    return 'the job waited for a locked request instead of leaving it';
  if (second !== 'job' && !waited) return 'the second decision did not wait for the first';
  if (String(secondRows) !== '0') return 'the second decision won too';
  const [, granted, , member] = String(state).split('|');
  if (Number(granted) > 25 && member !== 'true')
    return 'more than the automatic amount was granted without a member';
  if (state !== DECISIONS[first].state) return `the request ended as ${state}`;
  return null;
}

const SESSION_STATES = Object.freeze({
  in_progress: "'in_progress', null, null",
  submitted: "'submitted', 'candidate', now() - interval '1 hour'",
});

/** The mirror's insert of the invitation's session row, as trace_worker. */
export function sessionInsertSql({ state, ...ids }) {
  if (!Object.hasOwn(SESSION_STATES, state)) throw new Error('unknown session state');
  return [
    `insert into public.sessions (invitation_id, org_id, id, test_version_id, ruleset_version_id, consent_id, state, submit_kind,`,
    '    submitted_at, adult_confirmed_at_start, started_at, server_deadline_at, mirror_seq, receipt_ref)',
    `  select ${uuid(ids.invitationId)}, c.org_id, ${uuid(ids.sessionId)}, c.test_version_id, c.ruleset_version_id, c.id, ${SESSION_STATES[state]},`,
    "    true, now() - interval '100 minutes', now() - interval '70 minutes', 1,",
    `    'RC${bare(ids.sessionId).slice(0, 8).toUpperCase()}'`,
    `  from public.consents as c where c.invitation_id = ${uuid(ids.invitationId)} and c.event = 'granted';`,
  ].join('\n');
}

/** The withdrawal's two rows in their order (W0-24: the request first), as the candidate or as the mirror. */
const withdrawalRowsSql = ({ orgId, invitationId }) =>
  [
    'insert into public.withdrawal_requests (org_id, invitation_id)',
    `  values (${uuid(orgId)}, ${uuid(invitationId)}) on conflict (org_id, invitation_id) do nothing;`,
    'insert into public.consents (org_id, invitation_id, event)',
    `  values (${uuid(orgId)}, ${uuid(invitationId)}, 'withdrawn') on conflict (org_id, invitation_id, event) do nothing;`,
  ].join('\n');

/** A withdrawal as the candidate gateway records it, left open after the marker. */
export const withdrawSql = ({ typ, marker: m, ...ids }) =>
  held([asCandidateSql({ ...ids, typ }), withdrawalRowsSql(ids)], m);

/** The api's own statement (services/api store.ts), so that a changed lock fails here. */
const LOCKED_INVITATION = JSON.parse(
  readFileSync(
    new URL('../services/api/src/modules/candidate/sql-statements.snapshot.json', import.meta.url),
    'utf8',
  ),
).statements['SQL.lockedInvitation'];

/** The first reads of sessionGrant: the invitation under its lock, then what forbids a start (D2-DB-1). */
export const grantSql = ({ orgId, invitationId, marker: m }) =>
  held(
    [
      'set local role trace_api;',
      `select set_config('trace.api_org_id', ${uuid(orgId)}, true) is not null;`,
      `prepare grant_read(uuid, uuid) as ${LOCKED_INVITATION};`,
      `execute grant_read(${uuid(orgId)}, ${uuid(invitationId)});`,
      'do $grant$ begin',
      `  if exists (select 1 from public.consents where invitation_id = ${uuid(invitationId)} and event = 'withdrawn') then`,
      "    raise exception 'TRACE_GUARD: the grant sees the withdrawal';",
      '  end if;',
      `  if exists (select 1 from public.extra_time_requests where invitation_id = ${uuid(invitationId)} and status = 'pending') then`,
      "    raise exception 'TRACE_GUARD: the grant sees the request';",
      '  end if;',
      'end $grant$;',
    ],
    m,
  );

/** The candidate's request, left open after the marker. */
export const askHeldSql = ({ marker: m, ...ids }) =>
  held(
    [
      asCandidateSql({ ...ids, typ: 'lobby' }),
      'insert into public.extra_time_requests (org_id, invitation_id, requested_pct, choice)',
      `  values (${uuid(ids.orgId)}, ${uuid(ids.invitationId)}, 50, 'ask');`,
    ],
    m,
  );

/** A session that starts to be mirrored, left open after the marker. */
export const startMirrorSql = ({ marker: m, ...ids }) =>
  held(
    [
      asJobSql({ role: 'trace_worker', orgId: ids.orgId }),
      sessionInsertSql({ ...ids, state: 'in_progress' }),
    ],
    m,
  );

/** The final mirror of a session whose candidate withdrew after the end, left open after the marker. */
export const finalMirrorSql = ({ submits, marker: m, ...ids }) =>
  held(
    [
      asJobSql({ role: 'trace_worker', orgId: ids.orgId }),
      sessionInsertSql({ ...ids, state: 'submitted' }),
      withdrawalRowsSql(ids),
      ...(submits
        ? [
            `update public.invitations set status = 'submitted' where id = ${uuid(ids.invitationId)};`,
          ]
        : []),
    ],
    m,
  );

/** invitation status|session states|request stages|the request names the session|withdrawn consents, as the operator. */
export const withdrawalStateSql = (invitationId) =>
  [
    "select concat_ws('|', i.status,",
    "  coalesce((select string_agg(s.state, ',') from public.sessions as s where s.invitation_id = i.id), '-'),",
    "  coalesce((select string_agg(w.stage, ',') from public.withdrawal_requests as w where w.invitation_id = i.id), '-'),",
    '  (select count(*) from public.withdrawal_requests as w where w.invitation_id = i.id and w.session_id = i.session_id),',
    "  (select count(*) from public.consents as c where c.invitation_id = i.id and c.event = 'withdrawn'))",
    `from public.invitations as i where i.id = ${uuid(invitationId)};`,
  ].join('\n');

/** The verdict of an ordered pair: the second waited, nothing deadlocked, the refusal is the expected one, the state too. */
export function pairVerdict({ waited, firstErr, secondErr, refusal, state, expected }) {
  if (/deadlock detected/.test(`${firstErr}${secondErr}`)) return 'the two transactions deadlocked';
  if (/ERROR/.test(firstErr)) return 'the first transaction failed';
  if (!waited) return 'the second transaction did not wait for the first';
  if (refusal === null && /ERROR/.test(secondErr)) return 'the second transaction failed';
  if (refusal !== null && !secondErr.includes(`TRACE_GUARD: ${refusal}`))
    return 'the second transaction was not refused as expected';
  if (state !== expected) return `the rows ended as ${state}`;
  return null;
}

/** One served item of the submitted session, so a grader run has something to name; prints ITEM <id>. */
export const servedItemSql = (ids) =>
  [
    `select s.id as sec_id, min(pi.item_version_id::text) as ver_id from public.sections as s join public.pool_items as pi on pi.pool_id = s.pool_id where s.test_version_id = ${uuid(ids.versionId)} group by s.id \\gset`,
    BEGIN,
    asJobSql({ role: 'trace_worker', orgId: ids.orgId }),
    sessionInsertSql({ ...ids, state: 'submitted' }),
    'insert into public.session_items (org_id, session_id, section_id, item_version_id, position, served_at)',
    `  values (${uuid(ids.orgId)}, ${uuid(ids.sessionId)}, :'sec_id', :'ver_id', 1, now() - interval '99 minutes') returning id as item_id \\gset`,
    'commit;',
    "select 'ITEM ' || :'item_id';",
  ].join('\n');

/** The two writes of the scoring worker. Each names the session first, so a waiting one is found by it. */
export const SCORING_WRITES = Object.freeze({
  'grader run': {
    sql: (ids) =>
      [
        'insert into quality.grader_runs (session_id, org_id, session_item_id, grader_kind, model_id, adapter_version, raw_score, computed_at)',
        `  values (${uuid(ids.sessionId)}, ${uuid(ids.orgId)}, ${uuid(ids.itemId)}, 'mcq_key', 'mcq-key', 'v1', 1, now());`,
      ].join('\n'),
    refusal: 'a withdrawn candidate is not graded',
  },
  score: {
    sql: (ids) =>
      [
        'insert into quality.scores (session_id, org_id, test_version_id, score, section_scores, quality_cutoff, meets_cutoff,',
        '    scoring_version, rubric_set_sha256, grader_model_id, grader_adapter_version, computed_at)',
        `  values (${uuid(ids.sessionId)}, ${uuid(ids.orgId)}, ${uuid(ids.versionId)}, 80, '[]', 40, true, 'conc-v1', repeat('d', 64),`,
        "    'mcq-key', 'v1', now());",
      ].join('\n'),
    refusal: 'a withdrawn candidate is not scored',
  },
});

/** One write as the scoring worker. The control is rolled back; the raced one is left open after the marker. */
export function scoringSql({ write, control, marker: m, ...ids }) {
  if (!Object.hasOwn(SCORING_WRITES, write)) throw new Error('unknown write');
  const body = [
    asJobSql({ role: 'trace_quality_worker', orgId: ids.orgId }),
    SCORING_WRITES[write].sql(ids),
  ];
  return control ? [BEGIN, ...body, 'rollback;'].join('\n') : held(body, m);
}

/** grader runs|scores of the session, read as the operator. */
export const scoredSql = (sessionId) =>
  `select (select count(*) from quality.grader_runs where session_id = ${uuid(sessionId)}) || '|' || (select count(*) from quality.scores where session_id = ${uuid(sessionId)});`;

/**
 * A card that waits for its quality card, which is there now (M3B-REV-7): the band was stored first. All committed. The result names the
 * rule table and the floor of the session's own ruleset.
 */
export function waitingCardSql(ids) {
  const own = `org_id = ${uuid(ids.orgId)} and session_id = ${uuid(ids.sessionId)}`;
  return [
    BEGIN,
    asJobSql({ role: 'trace_integrity_worker', orgId: ids.orgId }),
    'insert into integrity.results (org_id, session_id, ruleset_version_id, band_rule_version_id, engine_version, band, evidence_strength,',
    '    coverage_permille, coverage_floor_permille, photo_missing, input_hash, computed_at)',
    '  select r.org_id, ' +
      uuid(ids.sessionId) +
      ", r.id, b.id, 'conc-v1', 'clear', 1, 1000, b.coverage_floor_permille, false, repeat('e', 64), now()",
    '  from public.ruleset_versions as r join integrity.band_rule_versions as b on b.id = r.band_rule_version_id',
    `  where r.id = ${uuid(ids.rulesetId)};`,
    'insert into public.integrity_cards (org_id, session_id, integrity_result_id, review_state, photo_missing)',
    `  select org_id, session_id, id, 'awaiting_quality', false from integrity.results where ${own};`,
    'commit;',
    BEGIN,
    asJobSql({ role: 'trace_quality_worker', orgId: ids.orgId }),
    SCORING_WRITES.score.sql(ids),
    'insert into public.quality_cards (org_id, session_id, quality_score_id)',
    `  select org_id, session_id, id from quality.scores where ${own};`,
    'commit;',
  ].join('\n');
}

/** The integrity worker finishes the card. The control is rolled back; the raced one is left open after the marker. */
export function finishCardSql({ orgId, sessionId, control, marker: m }) {
  const body = [
    asJobSql({ role: 'trace_integrity_worker', orgId }),
    `update public.integrity_cards set review_state = 'reviewed' where session_id = ${uuid(sessionId)};`,
  ];
  return control ? [BEGIN, ...body, 'rollback;'].join('\n') : held(body, m);
}

/** The state of the session's card, read as the operator. */
export const cardStateSql = (sessionId) =>
  `select review_state from public.integrity_cards where session_id = ${uuid(sessionId)};`;

/** Two more people who may decide, and a confirmed address for all three (operator path). */
export function remindersSetupSql({ orgId, owner, admin, recruiter, suffix }) {
  return [
    'insert into auth.users (id, aud, role, email) values',
    `  (${uuid(admin)}, 'authenticated', 'authenticated', 'p-conc-adm-${suffixOf(suffix)}@example.test'),`,
    `  (${uuid(recruiter)}, 'authenticated', 'authenticated', 'p-conc-rec-${suffix}@example.test');`,
    `select private.add_member(${uuid(orgId)}, ${uuid(admin)}, '{admin}', 'Persona Conc Admin', ${uuid(randomUUID())}) is not null;`,
    `select private.add_member(${uuid(orgId)}, ${uuid(recruiter)}, '{recruiter}', 'Persona Conc Recruiter', ${uuid(randomUUID())}) is not null;`,
    `update auth.users set email_confirmed_at = now() where id in (${uuid(owner)}, ${uuid(admin)}, ${uuid(recruiter)});`,
  ].join('\n');
}

/** One reminder run, left open after the marker; prints ROWS <rows of the org>. A wait would hit the statement timeout. */
export const reminderRunSql = ({ orgId, marker: m }) =>
  held(
    [
      asJobSql({ role: 'trace_worker', orgId }),
      "set local statement_timeout = '5s';",
      `select 'ROWS ' || count(*) from private.extra_time_reminders(500) as r where r.org_id = ${uuid(orgId)};`,
    ],
    m,
  );

/** The leases of the org's unsent reminders have run out (operator path). */
export const leasesOverSql = (orgId) =>
  `update private.extra_time_reminder_sends set available_at = now() where org_id = ${uuid(orgId)} and sent_at is null;`;

/** rows|people|claims that differ|lowest and highest attempts of the org's reminders, read as the operator. */
export const remindersStateSql = (orgId) =>
  [
    "select concat_ws('|', count(*), count(distinct s.user_id), count(distinct s.claim_id), min(s.attempts), max(s.attempts))",
    `from private.extra_time_reminder_sends as s where s.org_id = ${uuid(orgId)};`,
  ].join('\n');

/** W0-4 verdict of one round: the first run took all three rows, the second none, then and after the commit. */
export function remindersVerdict({ round, first, during, after, errored, state }) {
  if (errored) return `round ${round}: a run waited or failed`;
  if (String(first) !== '3') return `round ${round}: the first run took ${first} of 3 reminders`;
  if (String(during) !== '0' || String(after) !== '0')
    return `round ${round}: the second run took ${during} and then ${after} reminders the first holds`;
  if (state !== `3|3|3|${round}|${round}`) return `round ${round}: the outbox reads ${state}`;
  return null;
}

/** A fresh org with one consented drive invitation: its ids, or null. */
function consented() {
  const owner = randomUUID();
  const suffix = randomBytes(4).toString('hex');
  const setup = runOnce(consentSetupSql({ owner, suffix }));
  const pick = (out, k) => (out.match(new RegExp(`^${k} (\\S+)$`, 'm')) || [])[1] ?? '';
  const [orgId, invitationId, candidateId, versionId, rulesetId, noticeId] = [
    'ORG',
    'INV',
    'CAND',
    'VER',
    'RS',
    'NV',
  ].map((k) => pick(setup.out, k));
  const ids = { owner, orgId, invitationId, candidateId, versionId, rulesetId, noticeId };
  if (setup.status !== 0 || !Object.values(ids).every(isUuid)) return null;
  if (runOnce(consentReadySql(ids), WORKER_USER).status !== 0) return null;
  if (runOnce(consentInsertSql({ ...ids, marker: 'DONE' }), WORKER_USER).status !== 0) return null;
  const sessionId = runOnce(
    `select session_id from public.invitations where id = ${uuid(invitationId)};`,
  ).out;
  return isUuid(sessionId) ? { ...ids, sessionId, suffix } : null;
}

const rowsOf = (out) => (out.match(/^ROWS (\d+)$/m) || [])[1];

/** Holds A open while B runs to its end by itself (B never waits). */
async function heldWhile({ aSql, aMarker, bSql }) {
  const a = openSession(WORKER_USER);
  try {
    a.send(aSql);
    if (!(await until(() => a.out.includes(aMarker) || /ERROR/.test(a.err)))) return null;
    const b = runOnce(`${bSql}\ncommit;`, WORKER_USER);
    a.send('commit;\n\\echo A_DONE');
    if (!(await until(() => a.out.includes('A_DONE')))) return null;
    return { aErr: a.err, aOut: a.out, bOut: b.out, bErr: b.status === 0 ? '' : 'ERROR' };
  } finally {
    await a.close();
  }
}

async function decisionScenario(first, second) {
  const ids = consented();
  if (ids === null) return 'setup failed';
  if (runOnce(askSql(ids), WORKER_USER).status !== 0) return 'the request failed';
  if (runOnce(agedSql({ ...ids, hours: 48 })).status !== 0) return 'the request was not aged';
  const aSql = DECISIONS[first].sql({ ...ids, marker: 'A_DECIDED' });
  const bSql = DECISIONS[second].sql({ ...ids, marker: 'B_DECIDED' });
  const r =
    second === 'job'
      ? await heldWhile({ aSql, aMarker: 'A_DECIDED', bSql })
      : await race({
          aSql,
          aMarker: 'A_DECIDED',
          bSql,
          waitKey: ids.invitationId,
          user: WORKER_USER,
        });
  if (r === null) return 'a decision did not finish';
  if (r.problem) return r.problem;
  const errs = `${r.aErr}${r.bErr}`;
  return decisionVerdict({
    first,
    second,
    waited: r.waited === true,
    deadlocks: (errs.match(/deadlock detected/g) || []).length,
    errored: /ERROR/.test(errs),
    firstRows: rowsOf(r.aOut),
    secondRows: rowsOf(r.bOut),
    state: runOnce(decisionStateSql(ids.invitationId)).out,
  });
}

const PAIRS = Object.freeze([
  ['approval', 'job'],
  ['job', 'approval'],
  ['approval', 'start now'],
  ['start now', 'approval'],
  ['job', 'start now'],
  ['start now', 'job'],
]);

/** The api records the start (sessionStarted), which can also be lost (spec 3.6). */
export const startedSql = ({ orgId, invitationId }) =>
  [
    'begin;',
    'set local role trace_api;',
    `select set_config('trace.api_org_id', ${uuid(orgId)}, true) is not null;`,
    "update public.invitations set status = 'started', started_at = now() - interval '100 minutes'",
    `  where org_id = ${uuid(orgId)} and id = ${uuid(invitationId)};`,
    'commit;',
  ].join('\n');

/** The withdrawal pairs: who goes first, what the second is told, and what is stored in the end. */
export const WITHDRAWAL_PAIRS = Object.freeze({
  'lobby withdrawal, then session row': {
    started: false,
    first: (ids) => withdrawSql({ ...ids, typ: 'lobby' }),
    second: (ids) => startMirrorSql(ids),
    refusal: 'a withdrawn invitation takes no other session',
    expected: 'withdrawn|-|lobby|1|1',
    ok: 'the session row waited and was refused',
  },
  'session row, then lobby withdrawal': {
    started: false,
    first: (ids) => startMirrorSql(ids),
    second: (ids) => withdrawSql({ ...ids, typ: 'lobby' }),
    refusal: 'no withdrawal at this stage',
    expected: 'otp_verified|in_progress|-|0|0',
    ok: 'the withdrawal waited and was refused: the test had started',
  },
  'lobby withdrawal, then session grant': {
    started: false,
    first: (ids) => withdrawSql({ ...ids, typ: 'lobby' }),
    second: (ids) => grantSql(ids),
    refusal: 'the grant sees the withdrawal',
    expected: 'withdrawn|-|lobby|1|1',
    ok: 'the grant waited and saw the withdrawal',
  },
  'extra-time request, then session grant': {
    started: false,
    first: (ids) => askHeldSql(ids),
    second: (ids) => grantSql(ids),
    refusal: 'the grant sees the request',
    expected: 'otp_verified|-|-|0|0',
    ok: 'the grant waited and saw the request',
  },
  'portal withdrawal, then final mirror': {
    started: true,
    first: (ids) => withdrawSql({ ...ids, typ: 'portal' }),
    second: (ids) => finalMirrorSql({ ...ids, submits: true }),
    refusal: null,
    expected: 'submitted|submitted|after_end|1|1',
    ok: 'the mirror waited; one request, one consent, one session',
  },
  'final mirror, then portal withdrawal': {
    started: true,
    first: (ids) => finalMirrorSql({ ...ids, submits: true }),
    second: (ids) => withdrawSql({ ...ids, typ: 'portal' }),
    refusal: null,
    expected: 'submitted|submitted|after_end|1|1',
    ok: 'the withdrawal waited and found itself recorded',
  },
  'portal withdrawal with the start lost, then final mirror': {
    started: false,
    first: (ids) => withdrawSql({ ...ids, typ: 'portal' }),
    second: (ids) => finalMirrorSql({ ...ids, submits: false }),
    refusal: null,
    expected: 'withdrawn|submitted|after_end|1|1',
    ok: 'the session row was stored and corrected the stage',
  },
});

async function withdrawalScenario(pair) {
  const p = WITHDRAWAL_PAIRS[pair];
  const ids = consented();
  if (ids === null) return 'setup failed';
  if (p.started && runOnce(startedSql(ids), WORKER_USER).status !== 0) return 'the start failed';
  const r = await race({
    aSql: p.first({ ...ids, marker: 'A_WROTE' }),
    aMarker: 'A_WROTE',
    bSql: p.second({ ...ids, marker: 'B_WROTE' }),
    waitKey: ids.invitationId,
    user: WORKER_USER,
  });
  if (r.problem) return r.problem;
  return pairVerdict({
    waited: r.waited,
    firstErr: r.aErr,
    secondErr: r.bErr,
    refusal: p.refusal,
    state: runOnce(withdrawalStateSql(ids.invitationId)).out,
    expected: p.expected,
  });
}

async function scoringScenario(write) {
  const base = consented();
  if (base === null) return 'setup failed';
  if (runOnce(startedSql(base), WORKER_USER).status !== 0) return 'the start failed';
  const served = runOnce(servedItemSql(base), WORKER_USER);
  const itemId = (served.out.match(/^ITEM (\S+)$/m) || [])[1] ?? '';
  if (served.status !== 0 || !isUuid(itemId)) return 'the session was not stored';
  const ids = { ...base, itemId };
  // The same write goes through while nobody withdraws, so the refusal below is the withdrawal's.
  if (runOnce(scoringSql({ ...ids, write, control: true }), WORKER_USER).status !== 0)
    return 'the write fails without a withdrawal too';
  const r = await race({
    aSql: withdrawSql({ ...ids, typ: 'portal', marker: 'A_WROTE' }),
    aMarker: 'A_WROTE',
    bSql: scoringSql({ ...ids, write, control: false, marker: 'B_WROTE' }),
    waitKey: ids.sessionId,
    user: WORKER_USER,
  });
  if (r.problem) return r.problem;
  return pairVerdict({
    waited: r.waited,
    firstErr: r.aErr,
    secondErr: r.bErr,
    refusal: SCORING_WRITES[write].refusal,
    state: runOnce(scoredSql(ids.sessionId)).out,
    expected: '0|0',
  });
}

async function cardScenario() {
  const ids = consented();
  if (ids === null) return 'setup failed';
  if (runOnce(startedSql(ids), WORKER_USER).status !== 0) return 'the start failed';
  if (runOnce(servedItemSql(ids), WORKER_USER).status !== 0) return 'the session was not stored';
  if (runOnce(waitingCardSql(ids), WORKER_USER).status !== 0) return 'no card waits';
  if (runOnce(finishCardSql({ ...ids, control: true }), WORKER_USER).status !== 0)
    return 'the card cannot be finished without a withdrawal either';
  const r = await race({
    aSql: withdrawSql({ ...ids, typ: 'portal', marker: 'A_WROTE' }),
    aMarker: 'A_WROTE',
    bSql: finishCardSql({ ...ids, control: false, marker: 'B_WROTE' }),
    waitKey: ids.sessionId,
    user: WORKER_USER,
  });
  if (r.problem) return r.problem;
  return pairVerdict({
    waited: r.waited,
    firstErr: r.aErr,
    secondErr: r.bErr,
    refusal: 'a withdrawn candidate gets no integrity card',
    state: runOnce(cardStateSql(ids.sessionId)).out,
    expected: 'awaiting_quality',
  });
}

/** Round 1: both runs meet the new request. Round 2: both meet rows whose lease has run out. */
async function remindersScenario() {
  const ids = consented();
  if (ids === null) return 'setup failed';
  const people = { admin: randomUUID(), recruiter: randomUUID() };
  if (runOnce(remindersSetupSql({ ...ids, ...people })).status !== 0) return 'setup failed';
  if (runOnce(askSql(ids), WORKER_USER).status !== 0) return 'the request failed';
  if (runOnce(agedSql({ ...ids, hours: 25 })).status !== 0) return 'the request was not aged';
  for (const round of [1, 2]) {
    if (round === 2 && runOnce(leasesOverSql(ids.orgId)).status !== 0)
      return 'the leases still run';
    const bSql = reminderRunSql({ ...ids, marker: 'B_RAN' });
    const r = await heldWhile({
      aSql: reminderRunSql({ ...ids, marker: 'A_RAN' }),
      aMarker: 'A_RAN',
      bSql,
    });
    if (r === null) return 'a run did not finish';
    const after = runOnce(`${bSql}\ncommit;`, WORKER_USER);
    const problem = remindersVerdict({
      round,
      first: rowsOf(r.aOut),
      during: rowsOf(r.bOut),
      after: rowsOf(after.out),
      errored: /ERROR/.test(`${r.aErr}${r.bErr}`) || after.status !== 0,
      state: runOnce(remindersStateSql(ids.orgId)).out,
    });
    if (problem !== null) return problem;
  }
  // Nothing open stays behind: the owner decides, which also closes the reminders at the next run.
  const closed = runOnce(
    `${DECISIONS.approval.sql({ ...ids, marker: 'CLOSED' })}\ncommit;`,
    WORKER_USER,
  );
  return closed.status === 0 ? null : 'the request was not closed';
}

export const M3B_SCENARIOS = Object.freeze([
  ...PAIRS.map(([first, second]) => ({
    name: `extra time: ${first}, then ${second}`,
    run: () => decisionScenario(first, second),
    ok:
      second === 'job'
        ? 'the job left the locked request alone; only the first decided'
        : 'the second waited and changed nothing',
  })),
  ...Object.entries(WITHDRAWAL_PAIRS).map(([name, p]) => ({
    name,
    run: () => withdrawalScenario(name),
    ok: p.ok,
  })),
  ...Object.keys(SCORING_WRITES).map((write) => ({
    name: `withdrawal, then ${write}`,
    run: () => scoringScenario(write),
    ok: 'the write waited and was refused',
  })),
  {
    name: 'withdrawal, then the end of a waiting card',
    run: cardScenario,
    ok: 'the card waited, was refused and stays as it was',
  },
  {
    name: 'two reminder runs at once',
    run: remindersScenario,
    ok: 'each person was claimed once, for a new request and after a lease',
  },
]);

/** What a milestone's race file is given (scripts/races/): the sessions, the waits and the roles of the scenarios above. */
export const RACE_HELPERS = Object.freeze({
  ...{ runOnce, openSession, until, race, heldWhile },
  ...{ uuid, marker, suffixOf, asOwnerSql, asJobSql, WORKER_USER },
});
export const M4_SCENARIOS = Object.freeze(m4Scenarios(RACE_HELPERS));
export const M5_SCENARIOS = Object.freeze(m5Scenarios(RACE_HELPERS));

export async function main({
  out = process.stdout,
  env = process.env,
  argv = process.argv.slice(2),
} = {}) {
  try {
    target = targetOf(env, argv);
  } catch (e) {
    out.write(`${TAG}: ${e.message}\n`);
    return 1;
  }
  if (target.container !== LOCAL_DB_CONTAINER)
    out.write(`${TAG}: scratch server ${target.container}/${target.database}\n`);
  let failed = false;
  const report = (name, problem, ok) => {
    failed ||= problem !== null;
    out.write(`${TAG}: ${name}: ${problem === null ? `OK (${ok})` : `FAILED: ${problem}`}\n`);
  };
  for (const isolation of LEVELS) {
    let problem;
    try {
      problem = await scenario(isolation);
    } catch {
      problem = 'could not run';
    }
    report(
      isolation,
      problem,
      isolation === 'read committed'
        ? 'the second demotion was refused'
        : 'refused up front, both owners stay',
    );
  }
  for (const s of [
    ...[...M1_SCENARIOS, ...M2_SCENARIOS, ...M3A_SCENARIOS, ...M3B_SCENARIOS],
    ...[...M4_SCENARIOS, ...M5_SCENARIOS],
  ]) {
    let problem;
    try {
      problem = await s.run();
    } catch {
      problem = 'could not run';
    }
    report(s.name, problem, s.ok);
  }
  return failed ? 1 : 0;
}

if (isEntryPoint(import.meta.url)) {
  main().then((code) => {
    process.exitCode = code;
  });
}
