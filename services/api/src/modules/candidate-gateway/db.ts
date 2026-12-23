// The candidate gateway's one database login (specs/m3a-session-authority.md A-16, §4.4 (d); ADR-030 amendment 2):
// candidate_gateway_login, through the API_CANDIDATE_DB Hyperdrive binding on staging or API_CANDIDATE_DB_URL on the
// local stack. This is the only file that reads either name, and it reads nothing else of the env. It opens one
// connection per call and runs one transaction; which statements run in it is steps.ts's (constant SQL from sql.ts,
// trace/gateway-constant-sql). As openApiDb (modules/candidate/api-db.ts): plain TCP to Hyperdrive or the local stack,
// one capped socket, `prepare: false` (DC-M3a-1: the claims are a bound parameter of an unnamed statement).
import {
  cappedSocketOption,
  pgConnectionString,
  type ConnectFn,
} from '@trace/workers-http/pg-socket';
import { connect as cfConnect } from 'cloudflare:sockets';
import postgres from 'postgres';

/** What the gateway reads to reach its login, and nothing more. */
export type CandidateDbEnv = Pick<Env, 'API_CANDIDATE_DB' | 'API_CANDIDATE_DB_URL'>;

/** A bound value: ids and texts, the age answer, a percentage and a key version. */
export type GatewayParam = string | boolean | number;

/** One open transaction of the gateway login. */
export interface GatewayTx {
  /** The rows, and how many the statement read or wrote (`count`): a guard that turns an insert into a no-op makes it 0. */
  query<R extends object>(text: string, params?: readonly GatewayParam[]): Promise<Rows<R>>;
}
export type Rows<R> = R[] & { readonly count: number };

export interface CandidateDbHandle {
  /** Runs `fn` inside BEGIN … COMMIT; a throw rolls back and is rethrown. */
  begin<T>(fn: (tx: GatewayTx) => Promise<T>): Promise<T>;
  /** Closes the connection; call it in `finally`. */
  close(): Promise<void>;
}

/**
 * Opens the gateway login's connection, or null when neither the binding nor an allowed local URL is there (the caller
 * answers 503 `unavailable`). Nothing connects until the first statement.
 */
export const openCandidateDb = (
  env: CandidateDbEnv,
  connect: ConnectFn = cfConnect,
): CandidateDbHandle | null => {
  const target = pgConnectionString(env.API_CANDIDATE_DB, env.API_CANDIDATE_DB_URL);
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
  return {
    begin: async <T>(fn: (tx: GatewayTx) => Promise<T>): Promise<T> =>
      (await sql.begin((t) =>
        fn({
          query: async <R extends object>(
            text: string,
            params: readonly GatewayParam[] = [],
          ): Promise<Rows<R>> => (await t.unsafe(text, [...params])) as unknown as Rows<R>,
        }),
      )) as T,
    close: async () => {
      try {
        await sql.end({ timeout: 1 });
      } catch {
        // Closing never decides an answer.
      }
    },
  };
};

/** What a gateway call takes besides the env: the opener and the clocks. Tests replace them; production never does. */
export interface GatewayRuntime {
  open: (env: CandidateDbEnv) => CandidateDbHandle | null;
  /** Epoch milliseconds. */
  now: () => number;
  newId: () => string;
}

export const DEFAULT_RUNTIME: GatewayRuntime = Object.freeze({
  open: (env: CandidateDbEnv) => openCandidateDb(env),
  now: () => Date.now(),
  newId: () => crypto.randomUUID(),
});
