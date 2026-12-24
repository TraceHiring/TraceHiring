// The candidate gateway's steps (specs/m3a-session-authority.md A-16, A-17, §4.4, §6.2, §1.8 W1-4; ADR-030 amendment
// 2): the lobby's age, notice and consent steps, run as trace_candidate through the gateway's own login. Internal to
// the module: index.ts is the public entry and always passes DEFAULT_RUNTIME, so no caller outside the gateway can set
// the clock that judges a token's expiry, the opener or the id source; only the gateway's own tests pass a runtime
// (packages/config/eslint/boundaries.js lets other api files import index.ts only). Its exports each take the raw
// token and verify it here with api's verifier (`lobby`; the withdrawal also `portal`, the status `portal` only), so the
// only claims that reach the database are a VerifiedClaims; the transaction helper is not exported. One call is one transaction:
// `begin; set local role trace_candidate; select set_config('request.jwt.claims', $1, true); <statements>; commit`,
// the claims GUC holding exactly { sub, org_id, invitation_id, candidate_id, typ } in that order (never the nonce,
// iat or exp). Behaviour and error codes are D1's (modules/candidate/service.ts) with three M3a changes: the database
// decides (policies, guards, consent_mints_session mints the session id); a dead link is refused without writing
// `expired` (the next trace_api path writes it); a guard's refusal (42501, `TRACE_GUARD:`) answers `link_expired` past
// `expires_at`, else `step_required` before `otp_verified`, else `closed` (W1-4). No method can reject a candidate on
// integrity (rule 2); the age answer is the under-18 block (rule 9).
//
// M3b (specs/m3b-candidate-experience.md §3.6, §7.2, B-3, B-10, B-11, B-29, W0-24, W0-27): the notice in the version and
// language the test pins; the declaration, which arrives as a ciphertext (this role never sees a key or a kind); the
// extra-time request; the withdrawal, whose stage the database derives; the status page's facts.
import { captureSignalsFor } from '@trace/shared';
import { canonicalNoticeText, noticeSha256 } from '@trace/shared/canonical-notice';
import type {
  AgeDeclareRpcOut,
  ConsentRecordRpcOut,
  LobbyMintRpcOut,
  NoticeGetRpcOut,
} from '@trace/shared/contracts/candidate';
import type {
  AccommodationDeclareGatewayIn,
  ExtraTimePct,
  ExtraTimeStartNowRes,
  ExtraTimeState,
  Language,
  PortalStatusRes,
} from '@trace/shared/contracts/m3b';
import { CAPTURED_SIGNALS_V1, renderNoticeV2 } from '@trace/shared/notice-v2';
import { fail, retryDeadlock } from '../candidate/errors.js';
import {
  parsePublicJwks,
  verifyCandidateToken,
  type CandidateTokenTyp,
  type VerifiedClaims,
  type VerifyKeys,
} from '../candidate/token.js';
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
  | 'blocked_age'
  | 'withdrawn';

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

/** The candidate's own extra-time request, as both readers return it; all null without one. */
interface ExtraTimeColumns {
  extra_time_status: ExtraTimeState['status'] | null;
  extra_time_requested_pct: ExtraTimePct | null;
  extra_time_granted_pct: number | null;
  extra_time_decision_due_at: string | null;
}

/** private.cand_lobby(): zero rows unless the claims' own invitation has a version and a notice. */
interface LobbyRow extends ExtraTimeColumns {
  test_version_id: string;
  ruleset_version_id: string | null;
  notice_version_id: string;
  notice_body_template: string;
  consent_id: string | null;
  notice_version: number;
  /** The Hindi row of the same notice version; null for v1. */
  notice_hi_id: string | null;
  notice_hi_body_template: string | null;
  org_policies_version: number;
  fiduciary_legal_name: string;
  grievance_contact: string | null;
  support_email: string | null;
  support_whatsapp: string | null;
  signal_settings: Record<string, unknown> | null;
  extra_time_auto_max_pct: number;
  accommodations_declared: boolean;
  /** The frozen settings and their catalog; both null for a D1 test. */
  settings: Parameters<typeof captureSignalsFor>[0] | null;
  settings_catalog_version: string | null;
  has_voice_section: boolean;
}

/** private.cand_status(): zero rows for a blocked invitation, or one without a granted consent. */
interface StatusRow extends ExtraTimeColumns {
  test_title: string;
  invitation_status: Status;
  consent_language: Language;
  session_state: string | null;
  submitted_at: string | null;
  receipt_ref: string | null;
  report_release_due_at: string | null;
  withdrawal_status: 'recorded' | 'processing' | 'done' | null;
  withdrawal_requested_at: string | null;
  start_photo_stored: boolean;
  voice_answers: NonNullable<PortalStatusRes['media']>['voiceAnswers'];
  support_email: string | null;
  support_whatsapp: string | null;
}

const isStarted = (s: Status) => s === 'started' || s === 'submitted';

/** A terminal status the candidate cannot get past, as its constant code (D1's refuseTerminal). */
const refuseTerminal = (inv: OwnInvitation): void => {
  if (inv.status === 'blocked_age' || inv.adult_confirmed_by_inviter === false)
    fail('not_eligible');
  if (inv.status === 'revoked') fail('link_revoked');
  if (inv.status === 'expired') fail('link_expired');
  if (inv.status === 'withdrawn') fail('withdrawn');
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

/** The claims of a token of one of `typs`; a token of another type is as invalid as a forged one. */
const verifiedClaims = async (
  token: string,
  keys: VerifyKeys,
  typs: readonly CandidateTokenTyp[],
  nowSec: number,
): Promise<VerifiedClaims> => {
  for (const typ of typs) {
    try {
      return await verifyCandidateToken(token, keys, typ, nowSec);
    } catch (err) {
      // The expiry is judged last, so only a genuine token of this type gets here.
      if (err instanceof Error && err.message === 'token_expired') return fail('token_expired');
    }
  }
  return fail('token_invalid');
};

/**
 * Verifies the raw token, opens the gateway login and runs `fn` in one trace_candidate transaction, after reading
 * the claims' own invitation (none, or another candidate's: `token_invalid`). Not exported: nothing outside this file
 * can hand the transaction claims it did not verify here.
 */
const withCandidate = async <T>(
  env: GatewayEnv,
  token: string,
  rt: GatewayRuntime,
  fn: (call: Call) => Promise<T>,
  typs: readonly CandidateTokenTyp[] = ['lobby'],
): Promise<T> => {
  const publicJwk = env.CANDIDATE_TOKEN_PUBLIC_JWK;
  if (publicJwk === undefined || publicJwk === '') return fail('unavailable');
  const keys = await parsePublicJwks(publicJwk).catch(() => fail('unavailable'));
  const claims = await verifiedClaims(token, keys, typs, Math.floor(rt.now() / 1000));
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

/** What a session of this test stores: the package's `captureSignals` come from the same function (W0-8). */
const capturedBy = (lobby: LobbyRow) =>
  lobby.settings === null
    ? CAPTURED_SIGNALS_V1
    : captureSignalsFor(lobby.settings, lobby.settings_catalog_version ?? '');

/**
 * The pinned notice as shown and hashed. Version 1 has no values and is English only, whatever language was asked for.
 * Version 2 names the employer and what this test records, and needs a grievance contact (B-31). A template that cannot be
 * filled fails closed (canonical-notice).
 */
const render = async (lobby: LobbyRow, language: Language): Promise<NoticeGetRpcOut> => {
  const v1 = lobby.notice_version === 1;
  const hindi = !v1 && language === 'hi';
  const noticeVersionId = hindi ? lobby.notice_hi_id : lobby.notice_version_id;
  const template = hindi ? lobby.notice_hi_body_template : lobby.notice_body_template;
  if (noticeVersionId === null || template === null) return fail('unavailable');
  const grievanceContact = v1 ? '' : (lobby.grievance_contact ?? fail('notice_unavailable'));
  const shownIn: Language = hindi ? 'hi' : 'en';
  let bodyText: string;
  try {
    bodyText = v1
      ? canonicalNoticeText(template, {})
      : renderNoticeV2({
          language: shownIn,
          template,
          fiduciaryName: lobby.fiduciary_legal_name,
          grievanceContact,
          captured: capturedBy(lobby),
          signalSettings: lobby.signal_settings ?? {},
        });
  } catch {
    return fail('unavailable');
  }
  return {
    noticeVersionId,
    language: shownIn,
    bodyText,
    renderedSha256: await noticeSha256(bodyText),
  };
};

const extraTimeOf = (row: ExtraTimeColumns): ExtraTimeState | null =>
  row.extra_time_status === null || row.extra_time_requested_pct === null
    ? null
    : {
        status: row.extra_time_status,
        requestedPct: row.extra_time_requested_pct,
        grantedPct: row.extra_time_granted_pct,
        decisionDueAt: row.extra_time_decision_due_at,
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
  language: Language = 'en',
): Promise<NoticeGetRpcOut> =>
  withCandidate(env, lobbyToken, { ...DEFAULT_RUNTIME, ...runtime }, async ({ tx, inv, rt }) => {
    refuseTerminal(inv);
    if (pastExpiry(inv, rt.now())) return fail('link_expired');
    requireAdult(inv);
    const lobby = await lobbyOf(tx);
    if (lobby.ruleset_version_id === null) return fail('unavailable');
    return render(lobby, language);
  });

/** The notice as the candidate saw it: the consent is given to exactly this text. */
export interface ShownNotice {
  noticeVersionId: string;
  renderedSha256: string;
  /** Absent: English. */
  language?: Language | undefined;
}

/**
 * The consent to the notice the candidate was shown (same version, language and hash), once; the database mints the
 * session id with it (A-18). A replay is a no-op that answers `ok` once the session id exists; a second consent to another
 * text is `conflict`.
 */
export const consentRecord = (
  env: GatewayEnv,
  lobbyToken: string,
  shown: ShownNotice,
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
        const language = shown.language ?? 'en';
        const r = await render(lobby, language);
        if (shown.noticeVersionId !== r.noticeVersionId || language !== r.language) {
          return fail('bad_request');
        }
        // The employer's details changed since the candidate read it: the page reads the notice again.
        if (shown.renderedSha256 !== r.renderedSha256) return fail('conflict');
        const ruleset = lobby.ruleset_version_id ?? fail('unavailable');
        try {
          await tx.query(SQL.insertConsent, [
            rt.newId(),
            claims.org_id,
            claims.invitation_id,
            lobby.test_version_id,
            ruleset,
            r.noticeVersionId,
            r.renderedSha256,
            r.language,
          ]);
        } catch (err) {
          return refusedWrite(err, inv, rt.now());
        }
        // The guard recorded the policy version that is current now and holds it until this commits. An edit between the
        // render and the insert would name a version this text was not made from (SEC-8): nothing is kept, the candidate
        // reads the notice again.
        const { org_policies_version } = await lobbyOf(tx);
        if (org_policies_version !== lobby.org_policies_version) return fail('conflict');
      }
      // The stored consent, of now or of before, names what the candidate agreed to. One given to another text is not this
      // one again (D2-SEC-5).
      const [given] = await tx.query<{ notice_version_id: string; rendered_sha256: string }>(
        SQL.consentGiven,
        [claims.org_id, claims.invitation_id],
      );
      if (given === undefined) return fail('unavailable');
      if (
        given.notice_version_id !== shown.noticeVersionId ||
        given.rendered_sha256 !== shown.renderedSha256
      ) {
        return fail('conflict');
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

// ---- M3b ------------------------------------------------------------------------------------------------------------

/** On only when the frozen settings say so: a D1 test has none, and the microphone is not opened on a guess. */
const micMonitored = (settings: LobbyRow['settings']): boolean =>
  settings?.mic_speech_presence === 'on';

/**
 * What the lobby screens need after an OTP (B-43, W1-5): which probes the device check runs, the automatic extra time, the
 * candidate's own request and the employer's help contact. The flags are the edge's.
 */
export const lobbyContext = (
  env: GatewayEnv,
  lobbyToken: string,
  runtime: Partial<GatewayRuntime> = {},
): Promise<NonNullable<LobbyMintRpcOut['lobby']>> =>
  withCandidate(env, lobbyToken, { ...DEFAULT_RUNTIME, ...runtime }, async ({ tx }) => {
    const lobby = await lobbyOf(tx);
    return {
      uses: {
        voice: lobby.has_voice_section,
        microphone: lobby.has_voice_section || micMonitored(lobby.settings),
      },
      extraTimeAutoMaxPct: lobby.extra_time_auto_max_pct,
      accommodationsDeclared: lobby.accommodations_declared,
      extraTime: extraTimeOf(lobby),
      support: { email: lobby.support_email, whatsapp: lobby.support_whatsapp },
    };
  });

/** What a declaration left stored. */
export interface Declared {
  extraTime: ExtraTimeState | null;
  /** With a request: the automatic maximum the database fixed with it, which the policy may have left since (RE6-2). */
  extraTimeAutoMaxPct?: number;
  /** This declaration was stored before. */
  replayed: boolean;
}

/** Read after the writes: with a request the reader answers the request's own maximum (migration 20261223100000). */
const declaredOf = (stored: LobbyRow, replayed: boolean): Declared => {
  const extraTime = extraTimeOf(stored);
  if (extraTime === null) return { extraTime, replayed };
  return { extraTime, extraTimeAutoMaxPct: stored.extra_time_auto_max_pct, replayed };
};

/**
 * The declaration and, with it, the extra-time request (B-10, B-11), in one transaction. The same `declarationId` again
 * changes nothing and answers what is stored and `replayed`: this role cannot read the stored kinds, so nobody may take the
 * replay's for them (D2-SEC-3). Another id is `conflict`. Up to the policy's maximum the request is granted
 * at once; above it the candidate chose to ask the employer or to start now.
 */
export const accommodationDeclare = (
  env: GatewayEnv,
  input: AccommodationDeclareGatewayIn,
  runtime: Partial<GatewayRuntime> = {},
): Promise<Declared> =>
  withCandidate(
    env,
    input.lobbyToken,
    { ...DEFAULT_RUNTIME, ...runtime },
    async ({ tx, claims, inv, rt }) => {
      refuseTerminal(inv);
      const before = await lobbyOf(tx);
      if (before.consent_id === null) return fail('step_required');
      const ask = input.extraTime;
      try {
        const { count } = await tx.query(SQL.declareAccommodation, [
          rt.newId(),
          claims.org_id,
          claims.invitation_id,
          input.payloadCt,
          input.keyVersion,
          input.declarationId,
        ]);
        // The insert waited for the invitation's lock, so of the same declaration sent twice at once one is the replay.
        const replayed = count === 0;
        const stored = await lobbyOf(tx);
        if (replayed || ask === null) return declaredOf(stored, replayed);
        await tx.query(SQL.requestExtraTime, [
          rt.newId(),
          claims.org_id,
          claims.invitation_id,
          ask.pct,
          ask.pct <= stored.extra_time_auto_max_pct ? 'auto' : ask.choice,
        ]);
      } catch (err) {
        if (sqlstate(err) === '23505') return fail('conflict');
        return refusedWrite(err, inv, rt.now());
      }
      return declaredOf(await lobbyOf(tx), false);
    },
  );

/**
 * A waiting candidate takes the automatic amount (W0-12). A request that is decided already, by the employer, by the clock
 * or by an earlier tap, answers what was decided; without a request there is nothing to change (`conflict`).
 */
export const extraTimeStartNow = (
  env: GatewayEnv,
  lobbyToken: string,
  runtime: Partial<GatewayRuntime> = {},
): Promise<ExtraTimeStartNowRes> =>
  withCandidate(
    env,
    lobbyToken,
    { ...DEFAULT_RUNTIME, ...runtime },
    async ({ tx, claims, inv, rt }) => {
      refuseTerminal(inv);
      const before = extraTimeOf(await lobbyOf(tx)) ?? fail('conflict');
      if (before.status !== 'pending') return { extraTime: before };
      try {
        await tx.query(SQL.startNow, [claims.org_id, claims.invitation_id]);
      } catch (err) {
        return refusedWrite(err, inv, rt.now());
      }
      return { extraTime: extraTimeOf(await lobbyOf(tx)) ?? fail('unavailable') };
    },
  );

/** The two answers of the withdrawal guard that no repetition changes, as their constant codes. */
const refusedWithdrawal = (err: unknown): never => {
  const message = (err as { message?: unknown } | null)?.message;
  // A running test is withdrawn in the session; one that is over needs a portal token.
  if (message === 'TRACE_GUARD: no withdrawal at this stage') return fail('conflict');
  if (message === 'TRACE_GUARD: a withdrawal needs a granted consent') return fail('step_required');
  throw err;
};

/**
 * The candidate's withdrawal (B-27, §3.6): the request first, then the consent (W0-24), in one transaction. The database
 * derives the stage and closes the invitation; a repeated call changes nothing. No expiry or window ends this right. A
 * staff slot edit locks the slot first and this the invitation, so a broken deadlock is tried once more.
 */
export const consentWithdraw = (
  env: GatewayEnv,
  token: string,
  runtime: Partial<GatewayRuntime> = {},
): Promise<{ state: 'withdrawn' }> =>
  retryDeadlock(() =>
    withCandidate(
      env,
      token,
      { ...DEFAULT_RUNTIME, ...runtime },
      async ({ tx, claims, inv, rt }) => {
        if (inv.status === 'blocked_age') return fail('not_eligible');
        const ids = [claims.org_id, claims.invitation_id] as const;
        try {
          await tx.query(SQL.requestWithdrawal, [rt.newId(), ...ids]);
          await tx.query(SQL.withdrawConsent, [rt.newId(), ...ids]);
        } catch (err) {
          return refusedWithdrawal(err);
        }
        return { state: 'withdrawn' as const };
      },
      ['lobby', 'portal'],
    ),
  );

/** The plain word for where the test stands. After a withdrawal nothing is waited for, unless the test was handed in. */
const progressOf = (row: StatusRow, dead: boolean): PortalStatusRes['progress'] => {
  const s = row.session_state;
  if (s === 'submitted' || s === 'auto_submitted') return 'submitted';
  if (s === 'withdrawn' || row.invitation_status === 'withdrawn') return 'withdrawn';
  if (row.withdrawal_status !== null) return 'withdrawn';
  if (s === 'suspended_awaiting_reschedule') return 'on_hold';
  if (row.invitation_status === 'submitted') return 'submitted';
  if (s !== null || row.invitation_status === 'started') return 'in_progress';
  return dead || row.invitation_status === 'expired' || row.invitation_status === 'revoked'
    ? 'closed'
    : 'not_started';
};

/** The status page (B-29): the candidate's own facts, with no score, band, flag, person or outcome (rules 1, 2, 5). */
export const statusGet = (
  env: GatewayEnv,
  portalToken: string,
  runtime: Partial<GatewayRuntime> = {},
): Promise<PortalStatusRes> =>
  withCandidate(
    env,
    portalToken,
    { ...DEFAULT_RUNTIME, ...runtime },
    async ({ tx, inv, rt }) => {
      if (inv.status === 'blocked_age') return fail('not_eligible');
      const [row] = await tx.query<StatusRow>(SQL.status);
      if (row === undefined) return fail('step_required');
      return {
        title: row.test_title,
        progress: progressOf(row, pastExpiry(inv, rt.now())),
        consentLanguage: row.consent_language,
        submittedAt: row.submitted_at,
        receiptRef: row.receipt_ref,
        reportDueAt: row.report_release_due_at,
        extraTime: extraTimeOf(row),
        support: { email: row.support_email, whatsapp: row.support_whatsapp },
        withdrawal:
          row.withdrawal_status === null || row.withdrawal_requested_at === null
            ? null
            : { status: row.withdrawal_status, requestedAt: row.withdrawal_requested_at },
        media: { startPhoto: row.start_photo_stored, voiceAnswers: row.voice_answers },
      };
    },
    ['portal'],
  );
