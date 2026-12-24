// CandidateRpc: the named WorkerEntrypoint the edge reaches over its `API` service binding (spec §4.2; DC-D3: RPC
// methods are not reachable over the public URL). Every method zod-validates its input, runs the service with deps
// built from this Worker's env (each binding guarded: a missing one is `unavailable`, never `!`), validates its own
// output against the contract (so no extra key such as a contact address can leave), and turns any failure into one
// constant candidate error code (security review bindings F6, F7). Helpers are #private.
//
// M2 (R5-23): the portal methods and the SEC-B6-1 manage pre-check `portalCheck` come from CandidateRpcSchemas (merged
// at the Wave 2 merge; portalCheck takes the portalMint input without its nonce). A drive row's OTP email decrypts its recipient with KeyManager (KEY_MANAGER_PROVIDER; staging fails
// closed with `kms` and no ARN) and sends through Messaging v2 (MESSAGING_EMAIL_PROVIDER).
//
// M3a (specs/m3a-session-authority.md A-17, A-21 (a), §6.3, SEC2-6): each method runs on its ROUTE. The four link
// methods open the separate link login (API_LINK_DB) under a per-isolate in-flight cap of 8; the three lobby steps run
// on the candidate gateway (modules/candidate-gateway, trace_candidate) without opening API_DB; the rest stay on API_DB.
//
// M3b (specs/m3b-candidate-experience.md §7.2): the extra-time switch, the withdrawal and the status page run on the gateway
// too. The declaration runs on `main`: this Worker's service reads the org's key as trace_api and encrypts, and the gateway
// gets the ciphertext, never the key or a kind. lobbyMint asks the gateway for the lobby's context after its own commit.
import { resolveVersion } from '@trace/shared';
import { CandidateRpcSchemas } from '@trace/shared/contracts/candidate';
import { createLogger, type Logger } from '@trace/shared/log';
import { WorkerEntrypoint } from 'cloudflare:workers';
import { z } from 'zod';
import { keyManagerFromEnv } from '../candidates/org-keys.js';
import { messagingFromEnv } from '../messages/messaging-env.js';
import { createDemoOutbox, outboxNamespace } from '../outbox/outbox-writer.js';
import * as candidateGateway from '../candidate-gateway/index.js';
import { openApiDb, type ApiDbEnv, type ApiDbHandle } from './api-db.js';
import { CandidateRpcError, fail } from './errors.js';
import { createOtpMailer } from './otp-mail.js';
import { createCandidateService, DEFAULT_NONCE, type CandidateDeps } from './service.js';
import { createSqlCandidateStore } from './store.js';
import { importSigningKey, parsePublicJwks } from './token.js';

/**
 * Every method this entrypoint serves: D1's, the M2 portal methods and the SEC-B6-1 pre-check, all from the one shared
 * registry since the Wave 2 merge (CandidateRpcSchemas includes PortalRpcSchemas and portalCheck).
 */
export const ApiRpcSchemas = CandidateRpcSchemas;

type Schemas = typeof ApiRpcSchemas;
export type CandidateMethod = keyof Schemas;
type In<M extends CandidateMethod> = z.infer<Schemas[M]['in']>;
type Out<M extends CandidateMethod> = z.infer<Schemas[M]['out']>;

const SQLSTATE = /^[0-9A-Z]{5}$/;

/**
 * M3a (A-17, A-21 (a), §6.3): where each method runs. `link`: the link-path RPCs on their own login (api_link_login,
 * API_LINK_DB), so a flood of link calls cannot take the connections the rest use; `gateway`: the lobby steps on the
 * candidate gateway (trace_candidate), which opens no trace_api connection; `main`: trace_api on API_DB. `satisfies`
 * makes a method without a route, or a route for no method, a type error.
 */
export const ROUTE = {
  inviteResolve: 'link',
  messagingSend: 'link',
  lobbyMint: 'link',
  portalMint: 'link',
  ageDeclare: 'gateway',
  noticeGet: 'gateway',
  consentRecord: 'gateway',
  photoPermit: 'main',
  sessionGrant: 'main',
  sessionStarted: 'main',
  portalSlots: 'main',
  portalReschedule: 'main',
  portalCheck: 'main',
  // M3b B-10: the service encrypts the kinds (trace_api reads the org's key), then hands the gateway the ciphertext.
  accommodationDeclare: 'main',
  extraTimeStartNow: 'gateway',
  consentWithdraw: 'gateway',
  statusGet: 'gateway',
} as const satisfies Record<CandidateMethod, 'link' | 'gateway' | 'main'>;

type Route = (typeof ROUTE)[CandidateMethod];
type MethodsOn<R extends Route> = {
  [M in CandidateMethod]: (typeof ROUTE)[M] extends R ? M : never;
}[CandidateMethod];
/** The methods the candidate service answers (on `main` or `link`). */
export type ServiceMethod = MethodsOn<'main' | 'link'>;
export type GatewayMethod = MethodsOn<'gateway'>;

/**
 * The service as a record of exactly its methods: assigning createCandidateService to it is a type error when a method
 * is missing or takes another input, so no call can reach a handler that is not there (it used to be cast).
 */
type ServiceHandlers = { [M in ServiceMethod]: (input: In<M>) => Promise<Out<M>> };
/** The candidate gateway's three steps, bound to this Worker's env. */
export type GatewayHandlers = { [M in GatewayMethod]: (input: In<M>) => Promise<Out<M>> };

/** The per-isolate cap on link calls in flight (A-21 (a)): a cheap first stop, not a database guard. */
export const LINK_IN_FLIGHT_MAX = 8;
/**
 * How long a link call holds its slot at most. A slot older than this is dropped: when the runtime cancels a request (a
 * client disconnect) its awaited promise never settles and its `finally` never runs, so without the bound eight such
 * calls would hold the cap for the isolate's life. The cap is therefore soft: nothing stops a live call after 30 s, so
 * calls slower than that no longer count (the connection limit, not this cap, protects the database).
 */
export const LINK_CALL_MAX_MS = 30_000;

/** Runs a link call under the in-flight cap, or answers `unavailable` past it. */
export type LinkCap = <T>(run: () => Promise<T>) => Promise<T>;

/**
 * An in-flight cap whose slots expire after LINK_CALL_MAX_MS on `now` (epoch ms). The call past the cap answers
 * `unavailable` before any database open. It logs nothing (an allow-listed event would be a lead change,
 * log-hygiene.test.ts); AT-M3a-27 measures the 503s. Exported for the tests (their clock).
 */
export const createLinkCap = (now: () => number): LinkCap => {
  const started = new Map<symbol, number>();
  return async <T>(run: () => Promise<T>): Promise<T> => {
    const at = now();
    for (const [slot, since] of started) if (at - since > LINK_CALL_MAX_MS) started.delete(slot);
    if (started.size >= LINK_IN_FLIGHT_MAX) throw new Error('unavailable');
    const slot = Symbol('link-call');
    started.set(slot, at);
    try {
      return await run();
    } finally {
      started.delete(slot);
    }
  };
};

/** This isolate's cap: one per isolate, shared by every route object. */
const ISOLATE_LINK_CAP = createLinkCap(() => Date.now());

/** What a method needs for one call; `close` runs in `finally`. */
export interface CandidateCall {
  deps: CandidateDeps;
  close(): Promise<void>;
}

/** The three ways a method runs; `main` and `link` open their connection only when called. */
export interface CandidateRoutes {
  main: () => CandidateCall;
  link: () => CandidateCall;
  gateway: GatewayHandlers;
}

/** Validates, runs, validates the answer and maps every failure to a constant code. */
const runMethod = async <M extends CandidateMethod>(
  method: M,
  input: unknown,
  handle: (input: In<M>) => Promise<unknown>,
  log: Logger,
): Promise<Out<M>> => {
  const parsed = ApiRpcSchemas[method].in.safeParse(input);
  if (!parsed.success) throw new Error('bad_request');
  try {
    const out = ApiRpcSchemas[method].out.safeParse(await handle(parsed.data as In<M>));
    if (!out.success) return fail('unavailable');
    return out.data as Out<M>;
  } catch (err) {
    if (err instanceof CandidateRpcError) throw new Error(err.code);
    const code = (err as { code?: unknown } | null)?.code;
    log.warn('candidate_rpc.failed', {
      method,
      ...(typeof code === 'string' && SQLSTATE.test(code) ? { sqlstate: code } : {}),
    });
    throw new Error('unavailable');
  }
};

/** Runs one service method on the connection `open` gives. Exported for the tests. */
export const runCandidateMethod = <M extends ServiceMethod>(
  method: M,
  input: unknown,
  open: () => CandidateCall,
  log: Logger,
): Promise<Out<M>> =>
  runMethod(
    method,
    input,
    async (parsed) => {
      const call = open();
      try {
        const service: ServiceHandlers = createCandidateService(call.deps);
        return await service[method](parsed);
      } finally {
        await call.close();
      }
    },
    log,
  );

const isGatewayMethod = (m: CandidateMethod): m is GatewayMethod => ROUTE[m] === 'gateway';

/** Runs `method` on its route (ROUTE); a link method under `linkCap` (the isolate's). Exported for the tests. */
export const dispatchCandidateMethod = <M extends CandidateMethod>(
  method: M,
  input: unknown,
  routes: CandidateRoutes,
  log: Logger,
  linkCap: LinkCap = ISOLATE_LINK_CAP,
): Promise<Out<M>> => {
  const m: CandidateMethod = method;
  if (isGatewayMethod(m)) {
    const handler = routes.gateway[m] as (input: unknown) => Promise<unknown>;
    return runMethod(method, input, (parsed) => handler(parsed), log);
  }
  if (ROUTE[m] === 'link') {
    return linkCap(() => runCandidateMethod(m, input, routes.link, log)) as Promise<Out<M>>;
  }
  return runCandidateMethod(m, input, routes.main, log) as Promise<Out<M>>;
};

/**
 * Builds the deps from the Worker env on `handle` (default: API_DB). A missing binding fails closed with `unavailable`
 * at first use.
 */
export const depsFromEnv = (
  env: Env,
  handle: ApiDbHandle | null = openApiDb(env),
  gateway: CandidateGateway = GATEWAY,
): CandidateCall => {
  if (handle === null) return fail('unavailable');
  const privateJwk = env.CANDIDATE_TOKEN_PRIVATE_JWK;
  const publicJwk = env.CANDIDATE_TOKEN_PUBLIC_JWK;
  const outbox = createDemoOutbox(env, outboxNamespace(env));
  const deps: CandidateDeps = {
    store: createSqlCandidateStore(handle.db),
    signer: async () =>
      privateJwk === undefined || privateJwk === ''
        ? fail('unavailable')
        : importSigningKey(privateJwk).catch(() => fail('unavailable')),
    verifyKeys: async () =>
      publicJwk === undefined || publicJwk === ''
        ? fail('unavailable')
        : parsePublicJwks(publicJwk).catch(() => fail('unavailable')),
    outbox: {
      write: async (orgId, message) =>
        outbox === null ? fail('unavailable') : outbox.write(orgId, message),
    },
    mailer: createOtpMailer({
      keyManager: () => keyManagerFromEnv(env),
      messaging: messagingFromEnv(env),
    }),
    keyManager: () => keyManagerFromEnv(env),
    gateway: {
      lobbyContext: (lobbyToken) => gateway.lobbyContext(env, lobbyToken),
      accommodationDeclare: (input) => gateway.accommodationDeclare(env, input),
    },
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
    newNonce: DEFAULT_NONCE,
  };
  return { deps, close: () => handle.close() };
};

/** Opens a trace_api login (openApiDb; replaced in tests). */
export type OpenApiDb = (env: ApiDbEnv) => ApiDbHandle | null;

/** The candidate gateway's public steps (modules/candidate-gateway/index.ts), replaced in tests by a spy. */
export type CandidateGateway = typeof candidateGateway;
const GATEWAY: CandidateGateway = candidateGateway;

/**
 * The routes of this Worker's env (A-21 (a), SEC2-6): the link methods open api_link_login (API_LINK_DB, or its
 * loopback URL locally), the rest of the service API_DB; the gateway reads its own login itself (candidate-gateway/db.ts)
 * and is passed the whole env. The RPC inputs map to the gateway's calls here and only here (the age answer as given:
 * rule 9; the consent's shown notice version and hash exactly).
 */
export const routesFromEnv = (
  env: Env,
  openDb: OpenApiDb = openApiDb,
  gateway: CandidateGateway = GATEWAY,
): CandidateRoutes => ({
  main: () => depsFromEnv(env, openDb(env), gateway),
  link: () =>
    depsFromEnv(env, openDb({ API_DB: env.API_LINK_DB, API_DB_URL: env.API_LINK_DB_URL }), gateway),
  gateway: {
    ageDeclare: (i) => gateway.ageDeclare(env, i.lobbyToken, i.adult),
    noticeGet: (i) => gateway.noticeGet(env, i.lobbyToken, i.language),
    consentRecord: (i) =>
      gateway.consentRecord(env, i.lobbyToken, {
        noticeVersionId: i.noticeVersionId,
        renderedSha256: i.renderedSha256,
        language: i.language,
      }),
    extraTimeStartNow: (i) => gateway.extraTimeStartNow(env, i.lobbyToken),
    consentWithdraw: (i) => gateway.consentWithdraw(env, i.token),
    statusGet: (i) => gateway.statusGet(env, i.portalToken),
  },
});

const loggerFor = (env: Env): Logger => {
  let version = 'dev';
  try {
    version = resolveVersion(env.VERSION);
  } catch {
    // keep 'dev'
  }
  return createLogger({ service: 'api', version });
};

export class CandidateRpc extends WorkerEntrypoint<Env> {
  #run<M extends CandidateMethod>(method: M, input: unknown): Promise<Out<M>> {
    return dispatchCandidateMethod(method, input, routesFromEnv(this.env), loggerFor(this.env));
  }

  inviteResolve(input: unknown) {
    return this.#run('inviteResolve', input);
  }
  messagingSend(input: unknown) {
    return this.#run('messagingSend', input);
  }
  lobbyMint(input: unknown) {
    return this.#run('lobbyMint', input);
  }
  ageDeclare(input: unknown) {
    return this.#run('ageDeclare', input);
  }
  noticeGet(input: unknown) {
    return this.#run('noticeGet', input);
  }
  consentRecord(input: unknown) {
    return this.#run('consentRecord', input);
  }
  photoPermit(input: unknown) {
    return this.#run('photoPermit', input);
  }
  sessionGrant(input: unknown) {
    return this.#run('sessionGrant', input);
  }
  sessionStarted(input: unknown) {
    return this.#run('sessionStarted', input);
  }
  portalMint(input: unknown) {
    return this.#run('portalMint', input);
  }
  portalSlots(input: unknown) {
    return this.#run('portalSlots', input);
  }
  portalReschedule(input: unknown) {
    return this.#run('portalReschedule', input);
  }
  portalCheck(input: unknown) {
    return this.#run('portalCheck', input);
  }
  accommodationDeclare(input: unknown) {
    return this.#run('accommodationDeclare', input);
  }
  extraTimeStartNow(input: unknown) {
    return this.#run('extraTimeStartNow', input);
  }
  consentWithdraw(input: unknown) {
    return this.#run('consentWithdraw', input);
  }
  statusGet(input: unknown) {
    return this.#run('statusGet', input);
  }
}
