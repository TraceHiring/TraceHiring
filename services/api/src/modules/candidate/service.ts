// The CandidateRpc logic (spec §4.1 step order and invitation states, §4.2 methods, §4.3 tokens, §10-DB). Inputs
// arrive already zod-parsed by the entrypoint. Every method after lobbyMint re-verifies the raw lobby token here
// (signature, typ, lifetime, exp, iat), then reads the invitation the claims name and checks that its candidate is
// the token's. Ids come from verified claims or from the edge's claim-derived arguments, never from candidate input.
// All database work goes through CandidateStore, i.e. as trace_api with trace.api_org_id set (store.ts, api-db.ts).
//
// M2 (specs/m2-scheduling-invites.md §6.5, §6.6, M2-9, M2-10, M2-11, R5-19, R5-22, R5-23, R5-47, R5-53, R5-63, R5-64,
// R5-66; build-notes "B4 first reviews" a, e, 2026-11-28 h, SEC-B6-1). D1 rows (no drive) keep every D1 rule. A drive
// row adds, by private.invitation_window and the api clock (schedule.ts):
// - inviteResolve answers `schedule` (null once started or while the edge reports a live DO session, `sessionLive`).
// - messagingSend and lobbyMint refuse purpose `lobby` outside the lobby window (`lobby_closed`) for a row not yet
//   started; a started row may log in until `session_grant_exp`; a live DO session skips the window (a resume).
//   messagingSend decrypts the recipient in memory and sends the OTP through Messaging v2 (otp-mail.ts), outside any
//   transaction (DB-B2-4).
// - lobbyMint caps a not-started row's lobby token at min(iat + 5,460 s, na + 60 s); D1 rows and resumes keep 1,800 s.
// - sessionGrant refuses a first start outside [nb, na] (`outside_start_window`), returns `sw` on a first start only,
//   and moves `session_grant_exp` to the session token's exp in the same transaction (never for `submitted`).
// - The portal (portalMint, portalSlots, portalReschedule) and the manage pre-check (portalCheck) answer only while a
//   self-reschedule is possible: never after a start, a revoke, a used reschedule, while a DO session is live, or
//   while a session grant is live (session id and now ≤ session_grant_exp, R4-4, DB-B2-3).
// No method can reject a candidate (rule 2); availability is a boolean, never a count (E25, rule 5).
//
// M3b (specs/m3b-candidate-experience.md §3.5, §3.6, §7.2): the declaration is encrypted here and stored by the gateway;
// lobbyMint adds what the lobby screens need; sessionGrant counts the decided extra time and refuses a first start while a
// request is pending; the portal purpose `status`; the move of a decided extra-time request.
//
// M3a (specs/m3a-session-authority.md A-16, A-17, A-18, AT-M3a-20): the lobby's age, notice and consent steps run on the
// candidate gateway (modules/candidate-gateway, as trace_candidate); the consent mints the session id and a drive row's
// `session_grant_exp` in the database (private.consent_mints_session). This service no longer writes the age answer,
// a consent or the session id (store.test.ts pins it), though trace_api keeps those grants until M3b.
import type {
  CandidateErrorCode,
  CandidateTokenClaims,
  InviteResolveRpcIn,
  InviteResolveRpcOut,
  LobbyMintRpcIn,
  LobbyMintRpcOut,
  LobbyNext,
  MessagingSendRpcIn,
  MessagingSendRpcOut,
  OtpVerifyPortalRes,
  PhotoPermitRpcIn,
  PhotoPermitRpcOut,
  PortalPurpose,
  PortalRescheduleRes,
  PortalSlotsRes,
  SessionGrantRpcIn,
  SessionGrantRpcOut,
  SessionStartedRpcIn,
  SessionStartedRpcOut,
} from '@trace/shared/contracts/candidate';
import { encryptField } from '@trace/pii-crypto';
import {
  accommodationFlags,
  encodeDeclaration,
  type AccommodationDeclareGatewayIn,
  type AccommodationsReq,
  type AccommodationsRes,
  type ExtraTimeState,
} from '@trace/shared/contracts/m3b';
import type { KeyManager } from '@trace/vendors';
import { writeKeys } from '../candidates/org-keys.js';
import type { OutboxWriter } from '../outbox/outbox-writer.js';
import { randomBase64Url, sha256Hex } from './encoding.js';
import { fail, FailAfterCommit, retryDeadlock } from './errors.js';
import { OTP_COPY, type OtpMailer } from './otp-mail.js';
import {
  BEFORE_START,
  driveLobbyExp,
  extraTimeMove,
  inStartWindow,
  lobbyOpen,
  rescheduleRefusal,
  scheduleFor,
} from './schedule.js';
import {
  GuardRefusal,
  type CandidateStore,
  type InvitationRow,
  type InvitationStatus,
  type InvitationWindow,
  type OrgStore,
} from './store.js';
import {
  LOBBY_TTL_SECONDS,
  PORTAL_TTL_SECONDS,
  SESSION_TTL_CAP_SECONDS,
  signCandidateToken,
  verifyCandidateToken,
  type CandidateTokenTyp,
  type SigningKey,
  type VerifyKeys,
} from './token.js';

export interface CandidateDeps {
  store: CandidateStore;
  /** The signing key from CANDIDATE_TOKEN_PRIVATE_JWK (its own kid). */
  signer: () => Promise<SigningKey>;
  /** The verify keys from CANDIDATE_TOKEN_PUBLIC_JWK. */
  verifyKeys: () => Promise<VerifyKeys>;
  outbox: OutboxWriter;
  /** M2: a drive row's OTP email (absent: a drive row's send is `unavailable`). */
  mailer?: OtpMailer | null;
  /** M3b B-10: unwraps the org's contacts key for the declaration (null: `unavailable`, never plain text). */
  keyManager: () => KeyManager | null;
  /** M3b: the two steps of the candidate gateway this service composes with its own (candidate-rpc.ts binds the env). */
  gateway: {
    lobbyContext(lobbyToken: string): Promise<NonNullable<LobbyMintRpcOut['lobby']>>;
    accommodationDeclare(
      input: AccommodationDeclareGatewayIn,
    ): Promise<{ extraTime: ExtraTimeState | null }>;
  };
  /** Epoch milliseconds. */
  now: () => number;
  newId: () => string;
  newNonce: () => string;
}

/** The SEC-B6-1 manage pre-check input (the portalMint input without its nonce; candidate-rpc.ts types it). */
export interface PortalCheckIn {
  invitationId: string;
  orgId: string;
  sessionLive?: boolean | undefined;
  /** Absent: `manage`. */
  purpose?: PortalPurpose | undefined;
}

const isStarted = (s: InvitationStatus) => s === 'started' || s === 'submitted';
const sec = (ms: number) => Math.floor(ms / 1000);
const isoSec = (s: number) => new Date(s * 1000).toISOString();

export const DEFAULT_NONCE = (): string => randomBase64Url(24);

/** A terminal status the candidate cannot get past, as its constant code. */
const refuseTerminal = (inv: InvitationRow): void => {
  if (inv.status === 'blocked_age' || inv.adultConfirmedByInviter === false) fail('not_eligible');
  if (inv.status === 'revoked') fail('link_revoked');
  if (inv.status === 'expired') fail('link_expired');
  if (inv.status === 'withdrawn') fail('withdrawn');
};

/** private.self_reschedule's guard texts (constant, matched in full; never shown) and the candidate code of each. */
const RESCHEDULE_GUARDS: Readonly<Record<string, CandidateErrorCode>> = {
  reschedule_used: 'reschedule_used',
  too_late_to_reschedule: 'too_late_to_reschedule',
  'self-reschedule is off for this drive': 'too_late_to_reschedule',
  'invitation not found': 'too_late_to_reschedule',
  // DB-B2-3 lead ask: the guard's trace_api slot branch refuses a live session grant (R4-4) with this text.
  'a live session grant blocks this change': 'too_late_to_reschedule',
  'slot full': 'slot_full',
  'slot not open': 'bad_request',
  'slot not in drive': 'bad_request',
  // M3b, private.reschedule_for_extra_time.
  'no decided extra-time request': 'too_late_to_reschedule',
  'the drive is not scheduled': 'too_late_to_reschedule',
};

export const createCandidateService = (deps: CandidateDeps) => {
  const nowSec = () => sec(deps.now());
  const pastExpiry = (inv: { expiresAt: string }) => deps.now() > Date.parse(inv.expiresAt);
  /** Whether SQL.markExpired is worth running: no session id, or a drive row (its grant is checked in SQL). */
  const mayExpire = (inv: { sessionId: string | null; driveId: string | null }) =>
    inv.sessionId === null || inv.driveId !== null;

  /**
   * Refuses a dead link for a new login, grant or lobby step (spec §4.1 `expired` row): a past `expires_at` before
   * the session started is `link_expired`. It is written as `expired` while no session id exists (L-32), and for a
   * drive row also with one once its grant passed and no sessions row exists (M2-REV-10: R3-3, R4-4, R5-48; the
   * statement and the guard decide, a refusal is "not expired"). A started or submitted invitation is never cut short
   * (resume and receipt). The refusal is a FailAfterCommit, so the `expired` write commits (DB review r3 m-1); a plain
   * throw would roll it back with the transaction.
   *
   * M3b (D2-SEC-1): after a withdrawal at any stage every way in but purpose `status` answers `withdrawn`, first of all: the
   * invitation of a test that had ended or was on hold keeps its status.
   */
  const refuseDeadLink = async (s: OrgStore, inv: InvitationRow): Promise<void> => {
    if (await s.withdrawn(inv.id)) fail('withdrawn');
    refuseTerminal(inv);
    if (!isStarted(inv.status) && pastExpiry(inv)) {
      if (mayExpire(inv)) await s.markExpired(inv.id);
      throw new FailAfterCommit('link_expired');
    }
  };

  /**
   * One trace_api transaction for `orgId`. A FailAfterCommit thrown inside ends the transaction normally (the writes
   * before it commit) and is raised as its constant code after COMMIT; every other throw still rolls back.
   */
  const inOrg = async <T>(orgId: string, fn: (s: OrgStore) => Promise<T>): Promise<T> => {
    const out = await deps.store.withOrg(orgId, async (s) => {
      try {
        return { ok: true as const, value: await fn(s) };
      } catch (err) {
        if (err instanceof FailAfterCommit) return { ok: false as const, code: err.code };
        throw err;
      }
    });
    return out.ok ? out.value : fail(out.code);
  };

  /**
   * Re-verifies a candidate token of `typ` and loads the invitation it names, inside one trace_api transaction; `lock`
   * holds the row until COMMIT.
   */
  const withToken = async <T>(
    token: string,
    typ: CandidateTokenTyp,
    fn: (s: OrgStore, inv: InvitationRow, claims: CandidateTokenClaims) => Promise<T>,
    lock = false,
  ): Promise<T> => {
    const claims = await verifyCandidateToken(token, await deps.verifyKeys(), typ, nowSec()).catch(
      (err: unknown) =>
        fail(
          err instanceof Error && err.message === 'token_expired'
            ? 'token_expired'
            : 'token_invalid',
        ),
    );
    return inOrg(claims.org_id, async (s) => {
      const id = claims.invitation_id;
      const inv = await (lock ? s.lockedInvitation(id) : s.invitation(id));
      if (inv === null || inv.candidateId !== claims.candidate_id || inv.orgId !== claims.org_id) {
        return fail('token_invalid');
      }
      return fn(s, inv, claims);
    });
  };

  const withLobby = <T>(
    lobbyToken: string,
    fn: (s: OrgStore, inv: InvitationRow, claims: CandidateTokenClaims) => Promise<T>,
  ): Promise<T> => withToken(lobbyToken, 'lobby', fn);

  /** Age before consent (D1-13, rule 9): every lobby step after the age step needs a self-declared adult. */
  const requireAdult = (inv: InvitationRow): void => {
    if (inv.adultSelfDeclared !== true) fail('step_required');
  };

  /** A drive row's window, read in this transaction; a drive row without one is `unavailable` (fail closed). */
  const windowOf = async (s: OrgStore, inv: InvitationRow): Promise<InvitationWindow | null> => {
    if (inv.driveId === null) return null;
    return (await s.window(inv.id)) ?? fail('unavailable');
  };

  /**
   * Purpose `lobby` for a drive row (R5-19, R5-53, R5-64 a, R5-66 c): a live DO session is a resume (no window); a
   * row not yet started needs the lobby window; a started row may log in until `session_grant_exp`.
   */
  const lobbyGate = (inv: InvitationRow, w: InvitationWindow, live: boolean): void => {
    if (live) return;
    if (BEFORE_START.includes(inv.status)) {
      if (!lobbyOpen(w, deps.now())) fail('lobby_closed');
      return;
    }
    if (
      inv.status === 'started' &&
      inv.sessionGrantExp !== null &&
      deps.now() > Date.parse(inv.sessionGrantExp)
    ) {
      fail('lobby_closed');
    }
  };

  /**
   * Refuses unless a move is possible now: the self-reschedule (M2-11, E10, E11, SEC-B6-1) or the one a decided extra-time
   * request gives (M3b B-11). Answers whether it is the latter.
   */
  const requireReschedulable = async (
    s: OrgStore,
    inv: InvitationRow,
    live: boolean,
  ): Promise<{ extra: boolean }> => {
    const w = await windowOf(s, inv);
    const extra = w !== null && extraTimeMove(w, inv, await s.extraTime(inv.id), live);
    const code = extra ? null : rescheduleRefusal(w, inv, deps.now(), live);
    return code === null ? { extra } : fail(code);
  };

  /**
   * Purpose `status` (M3b B-29, W0-27): any invitation with a granted consent, whatever became of it since (started,
   * submitted, expired, revoked, withdrawn); never a blocked one. Without a consent there is nothing to show or withdraw.
   */
  const requireConsented = async (s: OrgStore, inv: InvitationRow): Promise<void> => {
    if (inv.status === 'blocked_age') fail('not_eligible');
    if ((await s.consent(inv.id)) !== null) return;
    await refuseDeadLink(s, inv);
    fail('step_required');
  };

  /** What a portal code or token is for (SEC-B6-1, B-29); absent: `manage`. */
  const requirePortal = async (
    s: OrgStore,
    inv: InvitationRow,
    input: { purpose?: PortalPurpose | undefined; sessionLive?: boolean | undefined },
  ): Promise<void> => {
    if (input.purpose === 'status') return requireConsented(s, inv);
    await refuseDeadLink(s, inv);
    await requireReschedulable(s, inv, input.sessionLive === true);
  };

  const nextStep = async (s: OrgStore, inv: InvitationRow): Promise<LobbyNext> => {
    if (isStarted(inv.status)) return 'start';
    if (inv.adultSelfDeclared !== true) return 'age';
    return (await s.consent(inv.id)) === null ? 'consent' : 'photo';
  };

  /**
   * The extra-time move to one of the slots the portal offers (its function does not ask whether the slot is still ahead).
   * False when it was used before and the self-reschedule may still be tried.
   */
  const usedExtraTimeMove = async (
    s: OrgStore,
    inv: InvitationRow,
    toSlotId: string,
    live: boolean,
  ): Promise<boolean> => {
    if (!(await s.portalSlots(inv.id)).some((slot) => slot.slotId === toSlotId)) {
      return fail('bad_request');
    }
    try {
      await s.extraTimeReschedule(inv.id, toSlotId);
      return true;
    } catch (err) {
      if (!(err instanceof GuardRefusal) || err.guard !== 'reschedule_used') throw err;
      if (rescheduleRefusal(await windowOf(s, inv), inv, deps.now(), live) !== null) throw err;
      return false;
    }
  };

  /**
   * The org's current contacts key (M2-3), created on first use. Each read is a short transaction of its own and the
   * KeyManager runs outside any (DB-B2-4).
   */
  const contactsKeyOf = async (orgId: string) => {
    const km = deps.keyManager() ?? fail('unavailable');
    const { contactsKey, keyVersion } = await writeKeys(km, orgId, {
      orgKey: (purpose, version) => inOrg(orgId, (s) => s.orgKey(purpose, version)),
      latestOrgKey: (purpose) => inOrg(orgId, (s) => s.latestOrgKey(purpose)),
      insertOrgKey: (key) => inOrg(orgId, (s) => s.insertOrgKey(key)),
    }).catch(() => fail('unavailable'));
    return { contactsKey, keyVersion };
  };

  return {
    async inviteResolve(input: InviteResolveRpcIn): Promise<InviteResolveRpcOut> {
      const found = await deps.store.resolveByHash(await sha256Hex(input.token));
      if (found === null) return fail('invalid_link');
      let state = found.status;
      let durationMinutes: number | undefined;
      let title = null as string | null;
      let schedule: InviteResolveRpcOut['schedule'];
      await inOrg(found.orgId, async (s) => {
        if (
          BEFORE_START.includes(found.status) &&
          mayExpire(found) &&
          pastExpiry(found) &&
          (await s.markExpired(found.id))
        ) {
          state = 'expired';
        }
        if (BEFORE_START.includes(state) || state === 'started') {
          const tv = await s.testVersion(found.testVersionId);
          if (tv !== null) {
            durationMinutes = Math.min(120, Math.max(1, Math.ceil(tv.totalTimeSeconds / 60)));
            // Fix round 1 #8: the title is the test's name, read in this transaction; the package is never read.
            title = await s.testTitle(found.testVersionId);
          }
        }
        if (found.driveId !== null) {
          const w = (await s.window(found.id)) ?? fail('unavailable');
          schedule = scheduleFor(w, state, deps.now(), input.sessionLive === true);
        }
      });
      return {
        invitationId: found.id,
        orgId: found.orgId,
        candidateId: found.candidateId,
        state,
        ...(title === null ? {} : { title }),
        ...(durationMinutes === undefined ? {} : { durationMinutes }),
        ...(found.driveId === null ? {} : { schedule: schedule ?? null }),
      };
    },

    async messagingSend(input: MessagingSendRpcIn): Promise<MessagingSendRpcOut> {
      const purpose = input.purpose ?? 'lobby';
      const live = input.sessionLive === true;
      // DB-B2-4: a drive row's send runs in three steps so no pooled connection or open transaction is held across the
      // KMS unwrap and the send. (1) One short transaction reads the row, applies the gates and reads the recipient
      // ciphertext and the org key, then commits. (2) The send, outside any transaction (idempotent on the challenge
      // id, so L-1 "send first" stays safe). (3) A second short transaction moves created -> sent, a compare-and-set.
      const drive = await inOrg(input.orgId, async (s) => {
        const inv = await s.invitation(input.invitationId);
        if (inv === null) return fail('invalid_link');
        if (purpose === 'status') await requireConsented(s, inv);
        else await refuseDeadLink(s, inv);
        const w = await windowOf(s, inv);
        if (w === null) {
          // D1 rows: no slot, so no manage code (nothing to reschedule); the lobby code keeps the D1 path.
          if (purpose === 'manage') return fail('too_late_to_reschedule');
          // The api resolves the address itself; the edge never sees it (§4.2). Outbox first, then `sent` (L-1).
          await deps.outbox.write(input.orgId, {
            kind: 'otp',
            to: inv.contactEmail ?? fail('unavailable'),
            candidateLabel: inv.candidateLabel,
            bodyText: OTP_COPY[purpose].body(input.code),
            idempotencyKey: `otp:${input.idempotencyKey}`,
          });
          if (inv.status === 'created') await s.moveStatus(inv.id, ['created'], 'sent');
          return null;
        }
        if (purpose === 'lobby') lobbyGate(inv, w, live);
        else if (purpose === 'manage') await requireReschedulable(s, inv, live);
        const mailer = deps.mailer ?? fail('unavailable');
        const recipient = (await s.recipient(inv.id)) ?? fail('unavailable');
        const contactsKey =
          (await s.orgKey('contacts', recipient.keyVersion)) ?? fail('unavailable');
        return { inv, mailer, recipient, contactsKey };
      });
      if (drive === null) return { ok: true };
      await drive.mailer.send({
        orgId: input.orgId,
        candidateLabel: drive.inv.candidateLabel,
        purpose,
        code: input.code,
        idempotencyKey: input.idempotencyKey,
        recipient: drive.recipient,
        contactsKey: drive.contactsKey,
      });
      if (drive.inv.status === 'created') {
        await inOrg(input.orgId, (s) => s.moveStatus(drive.inv.id, ['created'], 'sent'));
      }
      return { ok: true };
    },

    async lobbyMint(input: LobbyMintRpcIn): Promise<LobbyMintRpcOut> {
      const live = input.sessionLive === true;
      const minted = await inOrg(input.orgId, async (s) => {
        const inv = await s.invitation(input.invitationId);
        if (inv === null) return fail('invalid_link');
        await refuseDeadLink(s, inv);
        const w = await windowOf(s, inv);
        if (w !== null) lobbyGate(inv, w, live);
        // First verify moves created/sent to otp_verified; later logins (resume) leave the state alone (§4.1).
        let current = inv;
        if (inv.status === 'created' || inv.status === 'sent') {
          if (await s.moveStatus(inv.id, ['created', 'sent'], 'otp_verified')) {
            current = { ...inv, status: 'otp_verified' };
          } else {
            // The conditional UPDATE moved nothing: the row changed since the read (an org revoke won the race,
            // DB review r3 n-2). Re-read and refuse on its stored state; no token is minted from the stale one.
            const again = (await s.invitation(inv.id)) ?? fail('invalid_link');
            refuseTerminal(again);
            current = again;
          }
        }
        const iat = nowSec();
        // R5-63, R5-66 f: a drive row before its start may carry its lobby token to the start window's end; D1 rows
        // and resumes (started, or a live DO session) keep D1's 1,800 s.
        const exp =
          w !== null && !live && BEFORE_START.includes(current.status)
            ? driveLobbyExp(w, iat)
            : iat + LOBBY_TTL_SECONDS;
        if (exp <= iat) return fail('lobby_closed');
        const lobbyToken = await signCandidateToken(await deps.signer(), {
          sub: inv.candidateId,
          candidate_id: inv.candidateId,
          invitation_id: inv.id,
          org_id: inv.orgId,
          typ: 'lobby',
          nonce: input.nonce,
          iat,
          exp,
        });
        return {
          running: live || isStarted(current.status),
          token: { lobbyToken, expiresAt: isoSec(exp), next: await nextStep(s, current) },
        };
      });
      // M3b B-43, W1-5: read by the gateway under the token just minted (trace_api sees neither the policy nor the settings).
      // A running test goes on without it: its session has pinned what it needs, so a failure of the gateway's own login must
      // not keep the candidate out (D2-DB-5).
      const { lobbyToken } = minted.token;
      const lobby = await deps.gateway.lobbyContext(lobbyToken).catch((err: unknown) => {
        if (minted.running) return undefined;
        throw err;
      });
      return { ...minted.token, ...(lobby === undefined ? {} : { lobby }) };
    },

    /**
     * M3b B-10: the only place that sees the kinds. They are encrypted here, with the org's contacts key and bound to this
     * invitation; the gateway stores the ciphertext, and the answer has the three flags. The gateway's transaction decides
     * whether the step is open.
     */
    async accommodationDeclare(
      input: AccommodationsReq & { lobbyToken: string },
    ): Promise<AccommodationsRes> {
      const { orgId, id } = await withLobby(input.lobbyToken, async (s, inv) => {
        await refuseDeadLink(s, inv);
        return inv;
      });
      const { contactsKey, keyVersion } = await contactsKeyOf(orgId);
      const payloadCt = await encryptField(
        contactsKey,
        { orgId, field: `accommodations:${id}`, keyVersion },
        encodeDeclaration(input.kinds, new Date(deps.now())),
      ).catch(() => fail('unavailable'));
      const { extraTime } = await deps.gateway.accommodationDeclare({
        lobbyToken: input.lobbyToken,
        declarationId: input.declarationId,
        payloadCt,
        keyVersion,
        extraTime: input.extraTime,
      });
      return { extraTime, flags: accommodationFlags(input.kinds) };
    },

    async photoPermit(input: PhotoPermitRpcIn): Promise<PhotoPermitRpcOut> {
      return withLobby(input.lobbyToken, async (s, inv) => {
        await refuseDeadLink(s, inv);
        requireAdult(inv);
        // The consent row exists before any photo (D1-13, Q36).
        if ((await s.consent(inv.id)) === null || inv.sessionId === null)
          return fail('step_required');
        return { orgId: inv.orgId, sessionId: inv.sessionId, locked: isStarted(inv.status) };
      });
    },

    async sessionGrant(input: SessionGrantRpcIn): Promise<SessionGrantRpcOut> {
      const live = input.sessionLive === true;
      // D2-DB-1: under the row's lock from the first read, so the grant never slips past a withdrawal, a revoke or a new
      // extra-time request.
      const grant = async (s: OrgStore, inv: InvitationRow): Promise<SessionGrantRpcOut> => {
        await refuseDeadLink(s, inv);
        requireAdult(inv);
        const consent = await s.consent(inv.id);
        if (consent === null || inv.sessionId === null) return fail('step_required');
        if (inv.status !== 'otp_verified' && !isStarted(inv.status)) return fail('step_required');
        const tv = await s.testVersion(inv.testVersionId);
        if (
          tv === null ||
          (tv.status !== 'published' && tv.status !== 'retired') ||
          tv.contentSha256 === null ||
          tv.rulesetVersionId === null
        ) {
          return fail('unavailable');
        }
        const resume = isStarted(inv.status);
        // R5-63: a drive row's first start (not a resume, no live DO session) only inside its start window.
        let sw: { nb: string; na: string } | undefined;
        if (inv.driveId !== null && !resume && !live) {
          const w = (await windowOf(s, inv)) ?? fail('unavailable');
          if (!inStartWindow(w, deps.now())) return fail('outside_start_window');
          sw = { nb: w.nb, na: w.na };
        }
        // M3b B-11, B-12: a first start waits for the decision. A running session keeps what it pinned at its start: a request
        // made since then (an old lobby tab) neither stops a resume nor adds time.
        const request = await s.extraTime(inv.id);
        if (request?.status === 'pending' && !resume && !live) return fail('conflict');
        const grantedPct = request?.grantedPct ?? 0;
        const extraTimeSeconds = Math.floor((tv.totalTimeSeconds * grantedPct) / 100);
        const nonce = deps.newNonce();
        const iat = nowSec();
        // B-14: the token outlives the last moment the session can still accept a request, the settle window included.
        const exp =
          iat + Math.min(tv.totalTimeSeconds + extraTimeSeconds + 3600, SESSION_TTL_CAP_SECONDS);
        const sessionToken = await signCandidateToken(await deps.signer(), {
          sub: inv.candidateId,
          candidate_id: inv.candidateId,
          invitation_id: inv.id,
          org_id: inv.orgId,
          typ: 'session',
          nonce,
          iat,
          exp,
        });
        // R5-66 a, b: the grant's own transaction moves a drive row's session_grant_exp to the token's exp
        // (otp_verified | started only; a submitted row re-entering start gets its receipt with no UPDATE). A grant that
        // already reaches that far stays (a short test, a second start in one second); any other row that did not move is
        // not one to answer a token for (D2-DB-1).
        if (inv.driveId !== null && inv.status !== 'submitted') {
          const reaches = Date.parse(inv.sessionGrantExp ?? '') >= exp * 1000;
          if (!reaches && !(await s.moveGrantExp(inv.id, isoSec(exp)))) return fail('unavailable');
        }
        // sessionGrant changes no status (L-12): `started` is set by sessionStarted after the DO acknowledged.
        return {
          resume,
          startedAt: resume ? inv.startedAt : null,
          durationSeconds: tv.totalTimeSeconds,
          sessionToken,
          nonce,
          packageKey: `packages/${tv.id}.json`,
          packageSha256: tv.contentSha256,
          testVersionId: tv.id,
          rulesetVersionId: tv.rulesetVersionId,
          consentId: consent.id,
          adultConfirmed: true,
          sessionId: inv.sessionId,
          grantedPct,
          extraTimeSeconds,
          support: (await s.support()) ?? fail('unavailable'),
          ...(sw === undefined ? {} : { sw }),
        };
      };
      return withToken(input.lobbyToken, 'lobby', grant, true);
    },

    async sessionStarted(input: SessionStartedRpcIn): Promise<SessionStartedRpcOut> {
      return inOrg(input.orgId, async (s) => {
        const inv = await s.invitation(input.invitationId);
        if (inv === null) return fail('invalid_link');
        if (inv.sessionId !== input.sessionId) return fail('bad_request');
        if (inv.status === 'started' && inv.startedAt !== null) return { startedAt: inv.startedAt };
        if (inv.status === 'submitted') {
          // DB review m2 m-2 (R3 decision): the mirror already stored the session (its sessions row holds the DO's
          // started_at) and `submitted` is terminal, so a late sessionStarted writes nothing and succeeds with the
          // stored value, or the DO's own value when the invitation never recorded one.
          return { startedAt: inv.startedAt ?? input.startedAt };
        }
        refuseTerminal(inv);
        if (inv.status !== 'otp_verified' || inv.adultSelfDeclared !== true)
          return fail('step_required');
        const stored = await s.markStarted(inv.id, input.sessionId, input.startedAt);
        if (stored !== null) return { startedAt: stored };
        const again = await s.invitation(inv.id);
        if (again !== null && again.status === 'started' && again.startedAt !== null) {
          return { startedAt: again.startedAt };
        }
        return fail('unavailable');
      });
    },

    // ---- M2 portal (R5-19, R5-21, R5-24, M2-11; build-notes "B4 first reviews" a, e) -------------------------------

    /** After a correct `manage` or `status` OTP: the portal token (1,800 s), on the terms of `portalCheck`. */
    async portalMint(input: {
      invitationId: string;
      orgId: string;
      nonce: string;
      sessionLive?: boolean | undefined;
      purpose?: PortalPurpose | undefined;
    }): Promise<OtpVerifyPortalRes> {
      return inOrg(input.orgId, async (s) => {
        const inv = await s.invitation(input.invitationId);
        if (inv === null) return fail('invalid_link');
        await requirePortal(s, inv, input);
        const iat = nowSec();
        const exp = iat + PORTAL_TTL_SECONDS;
        const portalToken = await signCandidateToken(await deps.signer(), {
          sub: inv.candidateId,
          candidate_id: inv.candidateId,
          invitation_id: inv.id,
          org_id: inv.orgId,
          typ: 'portal',
          nonce: input.nonce,
          iat,
          exp,
        });
        return { portalToken, expiresAt: isoSec(exp) };
      });
    },

    /** The future open slots of the drive with availability booleans only (E25, rule 5). */
    async portalSlots(input: { portalToken: string }): Promise<PortalSlotsRes> {
      return withToken(input.portalToken, 'portal', async (s, inv) => {
        await refuseDeadLink(s, inv);
        await requireReschedulable(s, inv, false);
        const slots = await s.portalSlots(inv.id);
        return {
          slots: slots.map((slot) => ({
            slotId: slot.slotId,
            startsAt: slot.startsAt,
            available: slot.available,
          })),
        };
      });
    },

    /**
     * The candidate's move: the one a decided extra-time request gives (M3b B-11, private.reschedule_for_extra_time) while it
     * is unused, else the one self-reschedule (private.self_reschedule), which the first leaves untouched. Refused while a DO
     * session is live; the slot comes from the body, the invitation only from the verified portal token (any other id is never
     * read). A broken deadlock is retried once (R5-65 e).
     */
    async portalReschedule(input: {
      portalToken: string;
      toSlotId: string;
      sessionLive?: boolean | undefined;
    }): Promise<PortalRescheduleRes> {
      return retryDeadlock(() =>
        withToken(input.portalToken, 'portal', async (s, inv) => {
          await refuseDeadLink(s, inv);
          const live = input.sessionLive === true;
          const { extra } = await requireReschedulable(s, inv, live);
          try {
            if (!extra || !(await usedExtraTimeMove(s, inv, input.toSlotId, live))) {
              await s.selfReschedule(inv.id, input.toSlotId);
            }
          } catch (err) {
            if (err instanceof GuardRefusal) {
              return fail(RESCHEDULE_GUARDS[err.guard] ?? 'unavailable');
            }
            throw err;
          }
          const moved = (await s.window(inv.id)) ?? fail('unavailable');
          return { ok: true as const, slotStartsAt: moved.nb };
        }),
      );
    },

    /**
     * SEC-B6-1 (server half): before the edge issues a `manage` code, whether a move is still possible (allowed, unused,
     * more than 2 h before the slot or after a missed window, no start, no live DO session; or the one of a decided
     * extra-time request). Before a `status` code (B-29): whether a granted consent exists.
     */
    async portalCheck(input: PortalCheckIn): Promise<{ ok: true }> {
      return inOrg(input.orgId, async (s) => {
        const inv = await s.invitation(input.invitationId);
        if (inv === null) return fail('invalid_link');
        await requirePortal(s, inv, input);
        return { ok: true as const };
      });
    },
  };
};

export type CandidateService = ReturnType<typeof createCandidateService>;
