// The candidate gateway's steps (specs/m3a-session-authority.md A-16, A-17, §4.4, §6.2, §1.8 W1-4; ADR-030 amendment
// 2): the lobby's age, notice and consent steps, run as trace_candidate through the gateway's own login. Internal to
// the module: index.ts is the public entry and always passes DEFAULT_RUNTIME, so no caller outside the gateway can set
// the clock that judges a token's expiry, the opener or the id source; only the gateway's own tests pass a runtime
// (packages/config/eslint/boundaries.js lets other api files import index.ts only). Its three exports
// each take the raw lobby token and verify it here with api's verifier (`lobby`), so the only claims that reach the
// database are a VerifiedClaims; the transaction helper is not exported. One call is one transaction:
// `begin; set local role trace_candidate; select set_config('request.jwt.claims', $1, true); <statements>; commit`,
// the claims GUC holding exactly { sub, org_id, invitation_id, candidate_id, typ } in that order (never the nonce,
// iat or exp). Behaviour and error codes are D1's (modules/candidate/service.ts) with three M3a changes: the database
// decides (policies, guards, consent_mints_session mints the session id); a dead link is refused without writing
// `expired` (the next trace_api path writes it); a guard's refusal (42501, `TRACE_GUARD:`) answers `link_expired` past
// `expires_at`, else `step_required` before `otp_verified`, else `closed` (W1-4). No method can reject a candidate on
// integrity (rule 2); the age answer is the under-18 block (rule 9).
import { canonicalNoticeText, noticeSha256 } from '@trace/shared/canonical-notice';
import type {
  AgeDeclareRpcOut,
  ConsentRecordRpcOut,
  NoticeGetRpcOut,
} from '@trace/shared/contracts/candidate';
import { fail } from '../candidate/errors.js';
import { parsePublicJwks, verifyCandidateToken, type VerifiedClaims } from '../candidate/token.js';
import { DEFAULT_RUNTIME, type CandidateDbEnv, type GatewayRuntime, type GatewayTx } from './db.js';
import { SQL } from './sql.js';

/** What the gateway reads from the Worker env: its own login and the public verify keys. */
export type GatewayEnv = CandidateDbEnv & Pick<Env, 'CANDIDATE_TOKEN_PUBLIC_JWK'>;

type Status =
  | 'created'
  | 'sent'
  | 'otp_verified'
  | 'started'
  | 'submitted'
  | 'expired'
  | 'revoked'
  | 'blocked_age';

/** The candidate's own invitation row (SQL.invitation; trace_candidate's column grant). */
interface OwnInvitation {
  id: string;
  org_id: string;
  candidate_id: string;
  status: Status;
  adult_confirmed_by_inviter: boolean | null;
  adult_self_declared: boolean | null;
  session_id: string | null;
  test_version_id: string;
  expires_at: string;
  drive_id: string | null;
}

/** private.cand_lobby(): zero rows unless the claims' own invitation has a version and a notice. */
interface LobbyRow {
  test_version_id: string;
  ruleset_version_id: string | null;
  notice_version_id: string;
  notice_body_template: string;
  consent_id: string | null;
}

const isStarted = (s: Status) => s === 'started' || s === 'submitted';

/** A terminal status the candidate cannot get past, as its constant code (D1's refuseTerminal). */
const refuseTerminal = (inv: OwnInvitation): void => {
  if (inv.status === 'blocked_age' || inv.adult_confirmed_by_inviter === false)
    fail('not_eligible');
  if (inv.status === 'revoked') fail('link_revoked');
  if (inv.status === 'expired') fail('link_expired');
};

/** The claims GUC: the five ids, in this order, and nothing else (SEC-4). */
const claimsJson = (c: VerifiedClaims): string =>
  JSON.stringify({
    sub: c.sub,
    org_id: c.org_id,
    invitation_id: c.invitation_id,
    candidate_id: c.candidate_id,
    typ: c.typ,
  });

const sqlstate = (err: unknown): string | null => {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : null;
};

interface Call {
  tx: GatewayTx;
  claims: VerifiedClaims;
  inv: OwnInvitation;
  rt: GatewayRuntime;
}

/**
 * Verifies the raw lobby token, opens the gateway login and runs `fn` in one trace_candidate transaction, after reading
 * the claims' own invitation (none, or another candidate's: `token_invalid`). Not exported: nothing outside this file
 * can hand the transaction claims it did not verify here.
 */
const withCandidate = async <T>(
  env: GatewayEnv,
  lobbyToken: string,
  rt: GatewayRuntime,
  fn: (call: Call) => Promise<T>,
): Promise<T> => {
  const publicJwk = env.CANDIDATE_TOKEN_PUBLIC_JWK;
  if (publicJwk === undefined || publicJwk === '') return fail('unavailable');
  const keys = await parsePublicJwks(publicJwk).catch(() => fail('unavailable'));
  const claims = await verifyCandidateToken(
    lobbyToken,
    keys,
    'lobby',
    Math.floor(rt.now() / 1000),
  ).catch((err: unknown) =>
    fail(
      err instanceof Error && err.message === 'token_expired' ? 'token_expired' : 'token_invalid',
    ),
  );
  const handle = rt.open(env);
  if (handle === null) return fail('unavailable');
  try {
    return await handle.begin(async (tx) => {
      await tx.query(SQL.setRole);
      await tx.query(SQL.setClaims, [claimsJson(claims)]);
      const rows = await tx.query<OwnInvitation>(SQL.invitation, [
        claims.org_id,
        claims.invitation_id,
      ]);
      const inv = rows[0];
      if (
        inv === undefined ||
        inv.candidate_id !== claims.candidate_id ||
        inv.org_id !== claims.org_id
      ) {
        return fail('token_invalid');
      }
      return fn({ tx, claims, inv, rt });
    });
  } finally {
    await handle.close();
  }
};

/** A dead link before the start: refused, and nothing is written (§6.2; the next trace_api path writes `expired`). */
const pastExpiry = (inv: OwnInvitation, nowMs: number) =>
  !isStarted(inv.status) && nowMs >= Date.parse(inv.expires_at);

/** The guards' refusals: `raise exception 'TRACE_GUARD: …' using errcode = '42501'`. */
const GUARD_PREFIX = 'TRACE_GUARD:';
/** A data fault the guard raises with 42501 (a drive row without a slot): not the candidate's to fix. */
const NO_START_WINDOW = 'TRACE_GUARD: the invitation has no start window';

/**
 * A guard's refusal of a candidate write. A 42501 without the guard prefix is grant or policy drift ("permission
 * denied for table …", "new row violates row-level security policy …"), and "no start window" is a data fault: both
 * are failures to log, not answers.
 */
const isGuardRefusal = (err: unknown): boolean => {
  if (sqlstate(err) !== '42501') return false;
  const message = (err as { message?: unknown }).message;
  return (
    typeof message === 'string' && message.startsWith(GUARD_PREFIX) && message !== NO_START_WINDOW
  );
};

/**
 * A guard refusal of a write, as W1-4's code; anything else is rethrown (`unavailable` upstream, logged by runMethod
 * with its SQLSTATE only).
 */
const refusedWrite = (err: unknown, inv: OwnInvitation, nowMs: number): never => {
  if (!isGuardRefusal(err)) throw err;
  if (nowMs >= Date.parse(inv.expires_at)) return fail('link_expired');
  if (inv.status !== 'otp_verified') return fail('step_required');
  return fail('closed');
};

const lobbyOf = async (tx: GatewayTx): Promise<LobbyRow> => {
  const rows = await tx.query<LobbyRow>(SQL.lobby);
  return rows[0] ?? fail('unavailable');
};

/** The pinned notice, rendered as D1 does; a template that needs values fails closed (canonical-notice). */
const render = async (lobby: LobbyRow) => {
  let bodyText: string;
  try {
    bodyText = canonicalNoticeText(lobby.notice_body_template, {});
  } catch {
    return fail('unavailable');
  }
  return { bodyText, renderedSha256: await noticeSha256(bodyText) };
};

/** Age before consent (D1-13, rule 9): the notice and consent need a self-declared adult. */
const requireAdult = (inv: OwnInvitation): void => {
  if (inv.adult_self_declared !== true) fail('step_required');
};

/**
 * The age answer (rule 9, D1-13): set once; `false` blocks the invitation in the same statement (the guard). A replay of
 * the same answer is idempotent; a changed one is `step_required`; `blocked_age` is sticky.
 */
export const ageDeclare = (
  env: GatewayEnv,
  lobbyToken: string,
  adult: boolean,
  runtime: Partial<GatewayRuntime> = {},
): Promise<AgeDeclareRpcOut> =>
  withCandidate(
    env,
    lobbyToken,
    { ...DEFAULT_RUNTIME, ...runtime },
    async ({ tx, claims, inv, rt }) => {
      if (inv.status === 'blocked_age') return { blocked: true };
      refuseTerminal(inv);
      if (inv.adult_self_declared !== null) {
        if (inv.adult_self_declared === adult) return { blocked: !adult };
        return fail('step_required');
      }
      if (inv.status !== 'otp_verified') return fail('step_required');
      let rows: { status: Status }[];
      try {
        rows = await tx.query<{ status: Status }>(SQL.declareAge, [
          claims.org_id,
          claims.invitation_id,
          adult,
        ]);
      } catch (err) {
        return refusedWrite(err, inv, rt.now());
      }
      const row = rows[0] ?? fail('unavailable');
      return { blocked: row.status === 'blocked_age' };
    },
  );

/** The pinned notice of the invitation's test version, for a self-declared adult on a live link. */
export const noticeGet = (
  env: GatewayEnv,
  lobbyToken: string,
  runtime: Partial<GatewayRuntime> = {},
): Promise<NoticeGetRpcOut> =>
  withCandidate(env, lobbyToken, { ...DEFAULT_RUNTIME, ...runtime }, async ({ tx, inv, rt }) => {
    refuseTerminal(inv);
    if (pastExpiry(inv, rt.now())) return fail('link_expired');
    requireAdult(inv);
    const lobby = await lobbyOf(tx);
    if (lobby.ruleset_version_id === null) return fail('unavailable');
    const r = await render(lobby);
    return {
      noticeVersionId: lobby.notice_version_id,
      language: 'en' as const,
      bodyText: r.bodyText,
      renderedSha256: r.renderedSha256,
    };
  });

/**
 * The consent to the notice the candidate was shown (same version and hash), once; the database mints the session id
 * with it (A-18). A replay is a no-op that answers `ok` once the session id exists.
 */
export const consentRecord = (
  env: GatewayEnv,
  lobbyToken: string,
  shown: { noticeVersionId: string; renderedSha256: string },
  runtime: Partial<GatewayRuntime> = {},
): Promise<ConsentRecordRpcOut> =>
  withCandidate(
    env,
    lobbyToken,
    { ...DEFAULT_RUNTIME, ...runtime },
    async ({ tx, claims, inv, rt }) => {
      refuseTerminal(inv);
      if (pastExpiry(inv, rt.now())) return fail('link_expired');
      requireAdult(inv);
      const lobby = await lobbyOf(tx);
      if (lobby.consent_id === null) {
        if (inv.status !== 'otp_verified') return fail('step_required');
        const r = await render(lobby);
        if (
          shown.noticeVersionId !== lobby.notice_version_id ||
          shown.renderedSha256 !== r.renderedSha256
        ) {
          return fail('bad_request');
        }
        const ruleset = lobby.ruleset_version_id ?? fail('unavailable');
        try {
          await tx.query(SQL.insertConsent, [
            rt.newId(),
            claims.org_id,
            claims.invitation_id,
            lobby.test_version_id,
            ruleset,
            lobby.notice_version_id,
            r.renderedSha256,
          ]);
        } catch (err) {
          return refusedWrite(err, inv, rt.now());
        }
        if ((await lobbyOf(tx)).consent_id === null) return fail('unavailable');
      }
      // R-10: the session id exists before the photo and the start; consent_mints_session wrote it in this transaction.
      if (inv.session_id === null) {
        const again = await tx.query<OwnInvitation>(SQL.invitation, [
          claims.org_id,
          claims.invitation_id,
        ]);
        if ((again[0]?.session_id ?? null) === null) return fail('unavailable');
      }
      return { ok: true as const };
    },
  );
