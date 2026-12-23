// Real-database fixtures for the messaging stages (spec m2 §6.3, R5-9, R5-45; Wave 2 lead decision e). The shared
// harness has no trace_messaging_worker login, so this file creates one temporary login of its own with the same
// naming scheme (jobs_dbtest_<tag>_messaging_worker, so dropStaleLogins removes a crashed run's leftover) holding only
// that role `with inherit false, set true`, as the production messaging login does.
//
// Every stage call here runs in a transaction that is ROLLED BACK: the claim functions are cross-org (R5-45), so a
// committed claim, close or purge would change other orgs' rows in the shared local database. A rolled-back
// transaction still runs the real functions, grants, RLS and guards, and leaves nothing behind. Synthetic data only;
// no SQL text, id or value is ever printed.
import { randomBytes, randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import { encryptField } from '@trace/pii-crypto';
import type { SqlTx } from '@trace/shared/jobs';
import { DevKeyManager } from '@trace/vendors';
import type { StageDbName } from '../src/queue/stage-db.js';
import { loginTag, openOperator, roleUrl, sqlTxOf } from './harness.js';

type Sql = postgres.Sql;

/** Thrown inside a transaction to roll it back after the stage ran; never escapes rolledBack(). */
class RolledBack extends Error {
  constructor() {
    super('rolled_back');
  }
}

export interface MessagingLogin {
  /** A connection on the temporary messaging login. */
  sql: Sql;
  /** Runs fn as trace_messaging_worker with trace.job_org_id = org (null: none), then rolls everything back. */
  rolledBack<T>(org: string | null, fn: (tx: SqlTx) => Promise<T>): Promise<T>;
  /** queue/wiring.ts OpenStage over rolledBack, recording each (stage, org) it was asked for. */
  open: <T>(
    env: Env,
    stage: StageDbName,
    org: string | null,
    fn: (tx: SqlTx) => Promise<T>,
  ) => Promise<T>;
  opened: { stage: StageDbName; org: string | null }[];
  close(): Promise<void>;
}

export const openMessagingLogin = async (admin: Sql): Promise<MessagingLogin> => {
  const name = `jobs_dbtest_${loginTag()}_messaging_worker`;
  const password = randomBytes(24).toString('hex');
  // DDL takes no bind parameters; the name is hex and fixed words, the password is hex.
  await admin.unsafe(`create role ${name} login noinherit password '${password}'`);
  await admin.unsafe(`grant trace_messaging_worker to ${name} with inherit false, set true`);
  const sql = openOperator(roleUrl(name, password));
  const rolledBack = async <T>(org: string | null, fn: (tx: SqlTx) => Promise<T>): Promise<T> => {
    let out: { value: T } | null = null;
    try {
      await sql.begin(async (t) => {
        await t.unsafe('set local role trace_messaging_worker');
        await t.unsafe("select set_config('trace.job_org_id', $1, true)", [org ?? '']);
        out = { value: await fn(sqlTxOf(t)) };
        throw new RolledBack();
      });
    } catch (err) {
      if (!(err instanceof RolledBack)) throw err;
    }
    if (out === null) throw new Error('rolled_back_without_result');
    return (out as { value: T }).value;
  };
  const opened: { stage: StageDbName; org: string | null }[] = [];
  return {
    sql,
    rolledBack,
    opened,
    open: (_env, stage, org, fn) => {
      opened.push({ stage, org });
      return rolledBack(org, fn);
    },
    close: async () => {
      await sql.end({ timeout: 2 });
      await admin.unsafe(`drop role if exists ${name}`);
    },
  };
};

/** A bare synthetic org (committed; the caller removes it with cleanupOrg). */
export const seedMessagingOrg = async (admin: Sql, org: string): Promise<void> => {
  await admin.unsafe(
    "insert into public.orgs (id, kind, name, slug) values ($1, 'customer', 'Jobs messaging DB test', $2)",
    [org, `jobs-dbtest-${randomBytes(6).toString('hex')}`],
  );
  // Notice version 2 needs it (M3b B-31).
  await admin.unsafe(
    "update public.org_policies set grievance_contact = 'grievance@example.test' where org_id = $1",
    [org],
  );
};

/**
 * DB-B3-5: one drive invitation with its planned messages, built on the operator path inside the caller's transaction
 * from `fx.*` settings (org, owner, the contacts ciphertexts and the org's contacts key): a synthetic owner, the default
 * workspace, ten approved MCQ bank items in a pool (the drive 10x minimum, R5-10), a published test version drawing one
 * item, a scheduled drive with one slot 48 h ahead, a candidate and its contact, the org_keys row, and the invitation
 * (its insert trigger plans the invite and the reminders). The new invitation id is left in `fx.invitation`. One DO
 * statement, no bind parameters (the values come from set_config); checked as rolled-back psql before it was written.
 */
export const CLAIMED_FIXTURE_SQL = `
do $fx$
declare
  v_org uuid := current_setting('fx.org')::uuid;
  v_owner uuid := current_setting('fx.owner')::uuid;
  v_ws uuid;
  v_pool uuid := gen_random_uuid();
  v_item uuid;
  v_ver uuid;
  v_test uuid;
  v_tv uuid;
  v_drive uuid;
  v_slot uuid;
  v_cand uuid;
  v_inv uuid;
begin
  insert into auth.users (id, aud, role, email)
    values (v_owner, 'authenticated', 'authenticated', 'jobs-dbtest-' || v_owner::text || '@example.test');
  insert into public.workspaces (org_id, name, kind, is_default)
    values (v_org, 'Default', 'default', true) returning id into v_ws;
  insert into public.memberships (org_id, user_id, roles, workspace_id, display_name, status)
    values (v_org, v_owner, '{org_owner,admin}', null, 'Jobs Dbtest Owner', 'active');
  insert into public.pools (id, org_id, workspace_id, name, format) values (v_pool, v_org, v_ws, 'Pool', 'mcq');
  for n in 1..10 loop
    insert into public.items (org_id, workspace_id, format, skill_key, created_by)
      values (v_org, v_ws, 'mcq', 'verbal', v_owner) returning id into v_item;
    insert into public.item_versions (org_id, item_id, format, stem, options, skill_key, difficulty, content_sha256,
        created_by)
      values (v_org, v_item, 'mcq', '[synthetic] Jobs messaging item ' || n,
        '[{"id": "o1", "text": "One"}, {"id": "o2", "text": "Two"}]', 'verbal', 0.50, repeat('c', 64), v_owner)
      returning id into v_ver;
    insert into public.item_answer_keys (org_id, item_version_id, format, key)
      values (v_org, v_ver, 'mcq', '{"option_id": "o1"}');
    update public.item_versions set status = 'in_review' where id = v_ver;
    update public.item_versions set status = 'approved', approved_by = v_owner where id = v_ver;
    insert into public.pool_items (org_id, pool_id, item_version_id) values (v_org, v_pool, v_ver);
  end loop;
  insert into public.tests (org_id, workspace_id, name) values (v_org, v_ws, 'Synthetic Aptitude')
    returning id into v_test;
  insert into public.test_versions (org_id, test_id, total_time_seconds, quality_cutoff)
    values (v_org, v_test, 1800, 40) returning id into v_tv;
  insert into public.sections (org_id, test_version_id, position, name, format, weight, pool_id, draw_count,
      navigation)
    values (v_org, v_tv, 1, 'Section 1', 'mcq', 100, v_pool, 1, 'free');
  update public.ruleset_versions as r set preset_key = 'standard',
    settings = (select p.preset_values from public.integrity_presets as p where p.preset_key = 'standard' and p.version = 1)
  where r.id = (select v.ruleset_version_id from public.test_versions as v where v.id = v_tv);
  update public.test_versions set status = 'published', content_sha256 = repeat('b', 64),
    snapshot_digest = (
      select encode(sha256(convert_to(coalesce(string_agg(x.l, E'\\n' order by x.l collate "C"), ''), 'UTF8')), 'hex')
      from (
        select s.id::text || ':' || i.id::text as l
        from public.sections as s
        join public.pool_items as pi on pi.org_id = s.org_id and pi.pool_id = s.pool_id
        join public.item_versions as i on i.org_id = pi.org_id and i.id = pi.item_version_id and i.status = 'approved'
        where s.test_version_id = v_tv
      ) as x)
  where id = v_tv;
  insert into public.drives (org_id, test_id, default_test_version_id, name, mode, status, opens_at, deadline_at)
    values (v_org, v_test, v_tv, 'Drive', 'scheduled', 'draft', now() - interval '1 day', now() + interval '30 days')
    returning id into v_drive;
  insert into public.slots (org_id, drive_id, starts_at, capacity)
    values (v_org, v_drive, now() + interval '48 hours', 5) returning id into v_slot;
  update public.drives set status = 'scheduled' where id = v_drive;
  insert into public.candidates (org_id, workspace_id, full_name_ct, key_version, contact_fingerprint)
    values (v_org, v_ws, current_setting('fx.name_ct'), current_setting('fx.key_version')::int,
      encode(sha256(convert_to('fp-' || v_owner::text, 'UTF8')), 'hex'))
    returning id into v_cand;
  insert into public.candidate_contacts (org_id, candidate_id, workspace_id, email_ct, email_bidx, email_hint,
      key_version)
    values (v_org, v_cand, v_ws, current_setting('fx.email_ct'),
      encode(sha256(convert_to('bidx-' || v_owner::text, 'UTF8')), 'hex'), 'z•••@loadsim.test',
      current_setting('fx.key_version')::int);
  insert into public.org_keys (org_id, purpose, key_version, kms_key_ref, wrapped_dek)
    values (v_org, 'contacts', current_setting('fx.key_version')::int, current_setting('fx.kms_key_ref'),
      current_setting('fx.wrapped_dek'));
  insert into public.invitations (org_id, test_id, test_version_id, drive_id, slot_id, candidate_ref_id,
      link_token_hash, adult_confirmed_by_inviter, expires_at)
    values (v_org, v_test, v_tv, v_drive, v_slot, v_cand,
      encode(sha256(convert_to('link-' || v_owner::text, 'UTF8')), 'hex'), true, now() + interval '1 day')
    returning id into v_inv;
  perform set_config('fx.invitation', v_inv::text, true);
end
$fx$`;

/** Synthetic candidate values for the claimed fixture, assembled at run time (never a literal address). */
export const FIXTURE_CANDIDATE = {
  fullName: ['Zorawar', 'Dbtest', 'Synthetica'].join(' '),
  email: `${['zorawar', 'dbtest'].join('.')}@${['loadsim', 'test'].join('.')}`,
};

export interface ClaimedFixture {
  /** The transaction (the caller switches roles with asWorker/asOperator). */
  tx: SqlTx;
  org: string;
  invitation: string;
  /** The planned messages of the invitation by purpose (operator read), invite first. */
  inviteId: string;
  reminderIds: string[];
  keyManager: DevKeyManager;
  /** Operator path: sets the message queued under a new claim (attempts may be raised first) and returns the claim. */
  claim(messageId: string, attempts?: number): Promise<string>;
  /** trace_messaging_worker bound to the fixture org (the production stage), until asOperator. */
  asWorker(): Promise<void>;
  asOperator(): Promise<void>;
}

/**
 * DB-B3-5: runs `fn` against a fixture org that has one claimed-able drive invitation, in ONE transaction on the
 * operator connection that is always rolled back, so nothing is committed to the shared database (no claim another
 * test or a running cron could see, nothing to clean up). The messaging role is entered with SET LOCAL ROLE after a
 * transaction-local grant (`with inherit false, set true`, as the production login holds it): its own grants, RLS and
 * guards apply from then on, as on the production login.
 */
export const withClaimedFixture = async <T>(
  admin: Sql,
  fn: (fx: ClaimedFixture) => Promise<T>,
): Promise<T> => {
  const org = randomUUID();
  const owner = randomUUID();
  const keyManager = new DevKeyManager('dev', { kek: crypto.getRandomValues(new Uint8Array(32)) });
  const dk = await keyManager.generateDataKey(org, 'contacts', { keyVersion: 1 });
  const ctx = { orgId: org, keyVersion: dk.keyVersion };
  const [nameCt, emailCt] = await Promise.all([
    encryptField(dk.plaintext, { ...ctx, field: 'full_name' }, FIXTURE_CANDIDATE.fullName),
    encryptField(dk.plaintext, { ...ctx, field: 'email' }, FIXTURE_CANDIDATE.email),
  ]);
  let out: { value: T } | null = null;
  try {
    await admin.begin(async (t) => {
      const tx = sqlTxOf(t);
      await t.unsafe(
        "insert into public.orgs (id, kind, name, slug) values ($1, 'customer', 'Jobs messaging DB test', $2)",
        [org, `jobs-dbtest-${randomBytes(6).toString('hex')}`],
      );
      // Notice version 2 needs it (M3b B-31).
      await t.unsafe(
        "update public.org_policies set grievance_contact = 'grievance@example.test' where org_id = $1",
        [org],
      );
      await t.unsafe(
        "select set_config('fx.org', $1, true), set_config('fx.owner', $2, true), " +
          "set_config('fx.name_ct', $3, true), set_config('fx.email_ct', $4, true), " +
          "set_config('fx.key_version', $5, true), set_config('fx.kms_key_ref', $6, true), " +
          "set_config('fx.wrapped_dek', $7, true)",
        [org, owner, nameCt, emailCt, String(dk.keyVersion), dk.kmsKeyRef, dk.wrapped],
      );
      await t.unsafe(CLAIMED_FIXTURE_SQL);
      const rows = (await t.unsafe(
        'select m.id::text as id, m.purpose from public.outbound_messages as m ' +
          "where m.org_id = $1 and m.invitation_id = current_setting('fx.invitation')::uuid " +
          'order by m.scheduled_for, m.id',
        [org],
      )) as unknown as { id: string; purpose: string }[];
      const invite = rows.find((r) => r.purpose === 'invite');
      if (invite === undefined) throw new Error('fixture_without_invite');
      const [inv] = (await t.unsafe(
        "select current_setting('fx.invitation') as id",
      )) as unknown as { id: string }[];
      await t.unsafe(
        "do $g$ begin execute format('grant trace_messaging_worker to %I with inherit false, set true', " +
          'current_user); end $g$',
      );
      const fx: ClaimedFixture = {
        tx,
        org,
        invitation: inv!.id,
        inviteId: invite.id,
        reminderIds: rows.filter((r) => r.purpose === 'reminder').map((r) => r.id),
        keyManager,
        claim: async (messageId, attempts) => {
          const claimId = randomUUID();
          if (attempts !== undefined) {
            await t.unsafe(
              'update public.outbound_messages set attempts = $3 where org_id = $1 and id = $2',
              [org, messageId, attempts],
            );
          }
          await t.unsafe(
            "update public.outbound_messages set status = 'queued', queued_at = now(), claim_id = $3 " +
              'where org_id = $1 and id = $2',
            [org, messageId, claimId],
          );
          return claimId;
        },
        asWorker: async () => {
          await t.unsafe('set local role trace_messaging_worker');
          await t.unsafe("select set_config('trace.job_org_id', $1, true)", [org]);
        },
        asOperator: async () => {
          await t.unsafe('reset role');
          await t.unsafe("select set_config('trace.job_org_id', '', true)");
        },
      };
      out = { value: await fn(fx) };
      throw new RolledBack();
    });
  } catch (err) {
    if (!(err instanceof RolledBack)) throw err;
  }
  if (out === null) throw new Error('rolled_back_without_result');
  return (out as { value: T }).value;
};

/** A fake MESSAGES_QUEUE that records each sendBatch. */
export const recordingQueue = (): { queue: Queue; batches: { body: unknown }[][] } => {
  const batches: { body: unknown }[][] = [];
  const queue = {
    sendBatch: (msgs: Iterable<{ body: unknown }>) => {
      batches.push([...msgs]);
      return Promise.resolve();
    },
    send: () => Promise.reject(new Error('batches only')),
  } as unknown as Queue;
  return { queue, batches };
};
