// Real-database fixtures for the messaging stages (spec m2 §6.3, R5-9, R5-45; Wave 2 lead decision e). The shared
// harness has no trace_messaging_worker login, so this file creates one temporary login of its own with the same
// naming scheme (jobs_dbtest_<tag>_messaging_worker, so dropStaleLogins removes a crashed run's leftover) holding only
// that role `with inherit false, set true`, as the production messaging login does.
//
// Every stage call here runs in a transaction that is ROLLED BACK: the claim functions are cross-org (R5-45), so a
// committed claim, close or purge would change other orgs' rows in the shared local database. A rolled-back
// transaction still runs the real functions, grants, RLS and guards, and leaves nothing behind. Synthetic data only;
// no SQL text, id or value is ever printed.
import { randomBytes } from 'node:crypto';
import type postgres from 'postgres';
import type { SqlTx } from '@trace/shared/jobs';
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
