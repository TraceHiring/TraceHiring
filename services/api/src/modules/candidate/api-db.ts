// The api's own database path (spec §3.3, §4.2, §6.2 path 2; ADR-031; security review m4 R3-2). Login role
// api_login, through the API_DB Hyperdrive binding on staging or API_DB_URL on the local stack (ADR-031 amendment 1);
// every unit of work is one transaction that first runs `set local role trace_api`, then
// sets `trace.api_org_id` (the org the api resolved from the token-hash lookup, a verified token or a checked path)
// and a server-generated `trace.request_id`, then the statements, then COMMIT. A caller gets a result only after the
// COMMIT succeeded. SQL text is constant; values are bound parameters only.
import {
  cappedSocketOption,
  localDbUrlAllowed,
  pgConnectionString,
  type ConnectFn,
  type HyperdriveLike,
} from '@trace/workers-http/pg-socket';
import { connect as cfConnect } from 'cloudflare:sockets';
import postgres from 'postgres';

export type SqlParam = string | number | boolean | null;

/** One open transaction as trace_api. */
export interface SqlTx {
  query<R extends object = Record<string, unknown>>(
    text: string,
    params?: readonly SqlParam[],
  ): Promise<R[]>;
  /**
   * Runs `fn` inside a SAVEPOINT of this transaction (postgres.js `savepoint`): a throw rolls back to the savepoint
   * only and is rethrown, so the caller may handle it and the transaction goes on (M2-REV-10). Present on the
   * transaction createApiDb opens; absent inside a savepoint (no nesting) and on test doubles that never need it.
   */
  savepoint?: <U>(fn: (tx: SqlTx) => Promise<U>) => Promise<U>;
}

/** The only way module code reaches Postgres as trace_api. */
export interface ApiDb {
  /** Runs `fn` in one transaction as trace_api with `trace.api_org_id` = `orgId` (null: unset, nothing visible). */
  withOrg<T>(orgId: string | null, fn: (tx: SqlTx) => Promise<T>): Promise<T>;
}

/** One statement on the open transaction (or savepoint): constant text, bound values. */
export type RunSql = (text: string, params: readonly SqlParam[]) => Promise<readonly object[]>;

/** Runs `fn` inside SAVEPOINT … RELEASE; a throw rolls back to the savepoint and is rethrown. */
export type SavepointRun = <U>(fn: (run: RunSql) => Promise<U>) => Promise<U>;

/** The driver surface ApiDb needs: run `cb` inside BEGIN … COMMIT, rolling back if it throws. */
export type BeginTx = <T>(cb: (run: RunSql, savepoint: SavepointRun) => Promise<T>) => Promise<T>;

export const SET_ROLE_SQL = 'set local role trace_api';
export const SET_CONTEXT_SQL =
  "select set_config('trace.api_org_id', $1, true), set_config('trace.request_id', $2, true)";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const createApiDb = (
  begin: BeginTx,
  newRequestId: () => string = () => crypto.randomUUID(),
): ApiDb => ({
  withOrg: (orgId, fn) => {
    if (orgId !== null && !UUID.test(orgId)) return Promise.reject(new Error('bad_org'));
    return begin(async (run, savepoint) => {
      await run(SET_ROLE_SQL, []);
      await run(SET_CONTEXT_SQL, [orgId ?? '', newRequestId()]);
      const queryOn =
        (r: RunSql) =>
        async <R extends object>(text: string, params: readonly SqlParam[] = []) =>
          (await r(text, params)) as R[];
      return fn({
        query: queryOn(run),
        savepoint: (inner) => savepoint((r) => inner({ query: queryOn(r) })),
      });
    });
  },
});

export interface ApiDbHandle {
  readonly db: ApiDb;
  /** Closes the connection; call it in `finally` (one connection per request, ADR-031). */
  close(): Promise<void>;
}

/** What openApiDb reads from the env: the Hyperdrive binding (staging) or the local stack's URL secret. */
export interface ApiDbEnv {
  readonly API_DB?: HyperdriveLike | undefined;
  readonly API_DB_URL?: string | undefined;
}

/**
 * Whether API_DB_URL may be used: the local stack only (ADR-031 amendment 1, d1 revision 4o). A Worker never opens
 * TLS to Postgres itself; a remote database is reached through the API_DB Hyperdrive binding, which verifies the
 * origin with the uploaded Supabase CA. The URL itself never leaves this function.
 */
export const apiDbUrlAllowed = (url: string): boolean => localDbUrlAllowed(url);

/**
 * Opens the trace_api connection, or null when neither the API_DB binding nor an allowed API_DB_URL is there (the
 * caller answers 503 `unavailable`). Plain TCP to Hyperdrive or the local stack (`ssl: false` wins over any sslmode
 * in the string), one TCP connection per handle (cappedSocket): a connect failure fails the unit of work at once
 * instead of postgres.js reconnecting until the invocation runs out of subrequests.
 */
export const openApiDb = (env: ApiDbEnv, connect: ConnectFn = cfConnect): ApiDbHandle | null => {
  const target = pgConnectionString(env.API_DB, env.API_DB_URL);
  if (target === null) return null;
  const sql = postgres(target, {
    ssl: false,
    fetch_types: false,
    max: 1,
    prepare: false,
    connect_timeout: 10,
    idle_timeout: 5,
    onnotice: () => {},
    ...cappedSocketOption(connect),
  });
  const runOn =
    (t: postgres.TransactionSql): RunSql =>
    async (text, params) =>
      (await t.unsafe(text, params as SqlParam[])) as readonly object[];
  // A savepoint is opened through postgres.js itself (not a `savepoint` statement): postgres.js records every failed
  // query of a transaction scope and rethrows it at the end, so only its own nested scope makes a handled error safe.
  const begin: BeginTx = async (cb) =>
    (await sql.begin((t) =>
      cb(
        runOn(t),
        async (fn) => (await t.savepoint((sp) => fn(runOn(sp)))) as Awaited<ReturnType<typeof fn>>,
      ),
    )) as Awaited<ReturnType<typeof cb>>;
  return {
    db: createApiDb(begin),
    close: async () => {
      try {
        await sql.end({ timeout: 1 });
      } catch {
        // Closing never decides an answer.
      }
    },
  };
};
