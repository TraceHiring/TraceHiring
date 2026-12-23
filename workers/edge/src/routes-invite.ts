// Link and OTP routes (specs/d1-demo-slice.md §4.1 steps 1-2, §4.2): no Bearer, the raw link token in the body.
// `resolve` is read only and sends nothing. `otp/request` issues a code in the invitation's InviteOtpDO and hands it to
// api `messagingSend`, which resolves the address itself (the edge never sees one). `otp/verify` checks the code in
// the object, which rotates the nonce, then api mints a token on that nonce. The invitation id and org come from api's
// link-token lookup, never from the request. An inviter's under-18 answer stops the flow before any OTP exists (rule 9,
// RT-8). Each route checks the coarse link limit (OPEN-13, link-limit.ts) after the strict parse and before its first
// api call.
//
// M2 (specs/m2-scheduling-invites.md R5-19, R5-23, R5-53, R5-64, R5-66 c):
// - `resolve` copies api's `schedule` field by field (null or absent for D1 rows) and adds nothing.
// - Wherever the link is resolved (`resolve`, `otp/request`, `otp/verify`), a drive row api answers with a `schedule`
//   (not started) gets a read-only `SessionDO.peek()`; when the object holds a session, api is asked again with
//   `sessionLive: true` and that second answer is the one used (api then answers the started path, `schedule: null`,
//   build-notes "B4 first reviews" a), so a candidate whose `sessionStarted` failed is never shown `window_missed`.
//   The edge never edits api's answer itself; a failed peek fails closed (503).
// - `otp/request` takes an optional `purpose` (`lobby` when absent, so the D1 app keeps working), binds it to the
//   challenge at issue and passes it to `messagingSend` (the manage email copy). `otp/verify` mints by the purpose the
//   object stored: `lobby` → api `lobbyMint` → `OtpVerifyRes`; `manage` → api `portalMint` → `OtpVerifyPortalRes`.
// - The peek's `sessionLive` goes to `messagingSend`, `lobbyMint` and `portalMint`. When api's own phase says the
//   lobby is not open and the object holds no session, purpose `lobby` is refused (409 `lobby_closed`) before a code
//   is issued (so no send budget is used), and at verify a correct lobby code is refused and not consumed (a wrong
//   code is `otp_wrong` and counted as always, so the answer is no pending-code oracle; "B4 first reviews" c); api
//   applies the same refusal at send and at mint, and its answer wins. A started row has no `schedule` (R5-64 b): api
//   alone decides it (`session_grant_exp`, R5-53). D1 rows keep the D1 path exactly.
// - M3b (B-29): purpose `status`, the login for the status page, is asked of `portalCheck` before its issue as `manage`
//   is, mints a portal token with that purpose and, like `manage`, is not closed by the lobby window. It also works on a
//   link that expired or was revoked (W0-27); every other answer there stays `link_expired` or `link_revoked`.
// - SEC-B6-1 (stream B2, server half): before a `manage` code is issued, api `portalCheck` answers whether a
//   self-reschedule is still possible (allowed, unused, more than 2 h before the slot or after a missed window, not
//   started, no live DO session); a refusal (409 `reschedule_used` / `too_late_to_reschedule`, or a dead-link code) is
//   answered before `otp.issue`, so no challenge exists, no send budget is used and nothing is sent. The pre-check is
//   typed from PortalRpcSchemas (the portalMint input without its nonce) and checked in and out like every RPC.
import {
  InviteResolveReq,
  InviteResolveRes,
  OtpRequestReq,
  OtpRequestRes,
  OtpVerifyPortalRes,
  OtpVerifyReq,
  OtpVerifyRes,
  PortalRpcSchemas,
  type CandidateSchedule,
  type InvitationState,
  type LobbyMintRpcOut,
  type OtpPurpose,
  type LobbyContext,
  type LobbyNext,
} from '@trace/shared/contracts/candidate';
import type { Hono } from 'hono';
import { z } from 'zod';
import {
  capBody,
  errorResponse,
  fail,
  handle,
  isEdgeError,
  LOBBY_BODY_LIMIT,
  readJson,
  sendJson,
  type EdgeContext,
  type EdgeEnv,
} from './http.js';
import { createLinkCache, type LinkCacheStore } from './link-cache.js';
import { createLinkLimit } from './link-limit.js';
import { flagsInForce } from './lobby-core.js';
import type { OtpApi } from './otp-do.js';
import {
  loggerFor,
  otpCall,
  otpFor,
  refuse,
  rpc,
  sessionLive,
  type RouteDeps,
} from './route-support.js';
import { codeOf, type RpcOut } from './rpc.js';

/** SEC-B6-1: the manage pre-check input, the portalMint input without its nonce (shared PortalRpcSchemas.portalCheck). */
const PortalCheckIn = PortalRpcSchemas.portalCheck.in;

/**
 * Calls api `portalCheck` over the `API` binding, zod-checked both ways as the RPC client does (rpc.ts): a missing
 * binding or method, or an answer that does not fit, is `unavailable`; a thrown constant code is answered as is.
 */
const portalCheck = async (
  c: EdgeContext,
  deps: RouteDeps,
  input: z.input<typeof PortalCheckIn>,
): Promise<void> => {
  const parsed = PortalCheckIn.safeParse(input);
  if (!parsed.success) return fail('bad_request');
  const api = c.env.API as unknown as { portalCheck?: unknown } | undefined | null;
  const method = api?.portalCheck;
  if (typeof method !== 'function') return fail('unavailable');
  let answer: unknown;
  try {
    answer = await (method as (i: unknown) => Promise<unknown>).call(api, parsed.data);
  } catch (err) {
    const code = codeOf(err);
    if (code === 'unavailable') {
      loggerFor(c, deps).warn('candidate_rpc.unavailable', { method: 'portalCheck' });
    }
    return fail(code);
  }
  if (!PortalRpcSchemas.portalCheck.out.safeParse(answer).success) return fail('unavailable');
};

/** States in which no code may be sent or verified: the link is dead or the candidate is not eligible. */
const refuseState = (state: InvitationState): void => {
  if (state === 'blocked_age') fail('not_eligible');
  const over = linkOver(state);
  if (over !== null) fail(over);
};

/** The answer of a link that ran out or was revoked. Only purpose `status` still passes it (W0-27, §3.6). */
const linkOver = (state: InvitationState): 'link_expired' | 'link_revoked' | null => {
  if (state === 'expired') return 'link_expired';
  return state === 'revoked' ? 'link_revoked' : null;
};

type Resolved = RpcOut<'inviteResolve'>;

/** api's answer for a link and, for a drive row before its start, the SessionDO peek that shaped it. */
interface Lookup {
  found: Resolved;
  /** Absent when api answered no schedule (a D1 row, or a started or finished drive row): nothing was peeked. */
  sessionLive?: boolean;
}

/**
 * Resolves a link (R5-66 c, build-notes "B4 first reviews" a): a drive row api answers with a schedule gets a
 * read-only peek of its SessionDO; a live session makes the edge ask api again with `sessionLive: true` and use that
 * answer as is. A failed peek is `unavailable` (fail closed). The second answer must name the same invitation.
 */
const resolveAndPeek = async (
  c: EdgeContext,
  deps: RouteDeps,
  token: string,
  onFirstInvalid?: () => Promise<void>,
): Promise<Lookup> => {
  let first: Resolved;
  try {
    first = await rpc(c, deps, 'inviteResolve', { token });
  } catch (err) {
    if (onFirstInvalid !== undefined && isEdgeError(err) && err.code === 'invalid_link') {
      await onFirstInvalid();
    }
    throw err;
  }
  if (first.schedule === undefined || first.schedule === null) return { found: first };
  const live = await sessionLive(c, first.invitationId);
  if (!live) return { found: first, sessionLive: false };
  const again = await rpc(c, deps, 'inviteResolve', { token, sessionLive: true });
  if (again.invitationId !== first.invitationId || again.orgId !== first.orgId) {
    return fail('unavailable');
  }
  return { found: again, sessionLive: true };
};

/**
 * Every link route resolves through this. A revoked or blocked invitation has no use left for the declared flags, so they
 * go (D1-SEC-6). Those of an expired one stay, as they do on every route (W2-9). Here that only saves a second rule: a stored
 * `expired` is final, and a longer drive moves live invitations only. It matters where a lobby step answers `link_expired` by
 * the clock alone (route-support.ts). M7 deletes the lobby record.
 */
const lookUp: typeof resolveAndPeek = async (c, deps, token, onFirstInvalid) => {
  const lookup = await resolveAndPeek(c, deps, token, onFirstInvalid);
  const { state, invitationId } = lookup.found;
  if (state === 'revoked' || state === 'blocked_age') {
    try {
      await otpFor(c, invitationId).clearFlags();
    } catch {
      // A best effort: the link's own answer matters more, and the next call on this link tries again.
    }
  }
  return lookup;
};

/** The schedule api answered, copied field by field (R5-23): only the contract's fields ever leave the edge. */
const copySchedule = (schedule: CandidateSchedule): CandidateSchedule => ({
  mode: schedule.mode,
  phase: schedule.phase,
  ...(schedule.slotStartsAt === undefined ? {} : { slotStartsAt: schedule.slotStartsAt }),
  ...(schedule.lobbyOpensAt === undefined ? {} : { lobbyOpensAt: schedule.lobbyOpensAt }),
  ...(schedule.startWindowEndsAt === undefined
    ? {}
    : { startWindowEndsAt: schedule.startWindowEndsAt }),
  ...(schedule.deadlineAt === undefined ? {} : { deadlineAt: schedule.deadlineAt }),
});

/**
 * Whether purpose `lobby` is closed at the edge (R5-19, R5-66 c): only for a drive row before its start whose object
 * holds no session, by api's own phase (anything but `lobby_open`). A row api answered without a schedule, or one
 * whose object holds a session, is left to api.
 */
const lobbyClosed = (lookup: Lookup): boolean => {
  const schedule = lookup.found.schedule;
  if (lookup.sessionLive !== false || schedule === undefined || schedule === null) return false;
  return schedule.phase !== 'lobby_open';
};

/** The peek's answer for an api call, only when a peek was made (D1 rows keep their D1 inputs exactly). */
const liveField = (lookup: Lookup): { sessionLive?: boolean } =>
  lookup.sessionLive === undefined ? {} : { sessionLive: lookup.sessionLive };

/** api reads an absent portal purpose as `manage`, so that call is what it was before `status`. */
const portalPurpose = (purpose: OtpPurpose): { purpose?: 'status' } =>
  purpose === 'status' ? { purpose } : {};

/**
 * api's lobby context with the flags of the lobby record (B-43). When api says it stored a declaration, the unanswered one
 * is confirmed (W0-22). A failed object call is `unavailable`, never "no flags": the app would open the camera again.
 */
const withFlags = async (otp: OtpApi, lobby: NonNullable<LobbyMintRpcOut['lobby']>) => ({
  ...lobby,
  flags: lobby.accommodationsDeclared
    ? await otpCall(() => otp.confirmDeclaration())
    : flagsInForce(await otpCall(() => otp.lobbyRecord())),
});

/**
 * Where a consented candidate goes when api says `photo`: it does not know of the steps in between (B-43). First the device
 * check, the rules and the declaration. Declared, and no flags left: a session has them, and api has not learned of its
 * start, so no photo step (W2-8).
 */
const beforePhoto = (lobby: LobbyContext | undefined): LobbyNext => {
  if (lobby === undefined) return 'photo';
  if (!lobby.accommodationsDeclared) return 'deviceCheck';
  return lobby.flags === null ? 'start' : 'photo';
};

export interface InviteRouteOptions {
  /** Where the invalid-link cache lives; defaults to the Cache API (`caches.default`). Tests inject a fake. */
  linkCacheStore?: () => LinkCacheStore | undefined;
}

export const mountInviteRoutes = (
  app: Hono<EdgeEnv>,
  deps: RouteDeps,
  options: InviteRouteOptions = {},
): void => {
  const linkLimit = createLinkLimit(deps);
  const linkCache = createLinkCache(options.linkCacheStore);

  app.post(
    '/v1/invite/resolve',
    capBody(LOBBY_BODY_LIMIT),
    handle(async (c) => {
      const { token } = await readJson(c, InviteResolveReq);
      // A-21 b: a token api already called invalid is answered from the cache, before the limiter and api.
      if (await linkCache.hit(token)) return errorResponse('invalid_link');
      await linkLimit(c, 'resolve');
      const { found } = await lookUp(c, deps, token, () => linkCache.storeInvalid(token));
      // Only the state and display data go back: no id, org or candidate key (rule 5).
      return sendJson(c, InviteResolveRes, {
        state: found.state,
        ...(found.title === undefined ? {} : { title: found.title }),
        ...(found.durationMinutes === undefined ? {} : { durationMinutes: found.durationMinutes }),
        ...(found.schedule === undefined
          ? {}
          : { schedule: found.schedule === null ? null : copySchedule(found.schedule) }),
      });
    }),
  );

  app.post(
    '/v1/otp/request',
    capBody(LOBBY_BODY_LIMIT),
    handle(async (c) => {
      const body = await readJson(c, OtpRequestReq);
      const purpose: OtpPurpose = body.purpose ?? 'lobby';
      await linkLimit(c, 'otp_request');
      const lookup = await lookUp(c, deps, body.token);
      const found = lookup.found;
      // A link that is over still asks for a status code; api decides (it needs a consent).
      if (purpose !== 'status' || linkOver(found.state) === null) refuseState(found.state);
      if (purpose === 'lobby' && lobbyClosed(lookup)) return fail('lobby_closed');
      // A portal code only when api allows it, decided before any issue: `manage` while a self-reschedule is still
      // possible (SEC-B6-1), `status` after a consent (B-29).
      if (purpose !== 'lobby') {
        await portalCheck(c, deps, {
          invitationId: found.invitationId,
          orgId: found.orgId,
          ...liveField(lookup),
          ...portalPurpose(purpose),
        });
      }
      const otp = otpFor(c, found.invitationId);
      const issued = await otpCall(() => otp.issue(purpose));
      if (!issued.ok) return refuse(issued);
      try {
        await rpc(c, deps, 'messagingSend', {
          invitationId: found.invitationId,
          orgId: found.orgId,
          code: issued.code,
          idempotencyKey: issued.challengeId,
          purpose,
          ...liveField(lookup),
        });
      } catch (err) {
        // The code was not sent: give the send back so the candidate is not locked out of the resend budget (SR-2).
        // Only on `unavailable`; any other code keeps the send used. A failed release still answers the send's error.
        if (isEdgeError(err) && err.code === 'unavailable') {
          try {
            await otp.releaseIssue(issued.challengeId);
          } catch {
            // keep the send's answer
          }
        }
        throw err;
      }
      return sendJson(c, OtpRequestRes, {
        resendAfterSeconds: issued.resendAfterSeconds,
        expiresInSeconds: issued.expiresInSeconds,
        channel: 'email',
      });
    }),
  );

  app.post(
    '/v1/otp/verify',
    capBody(LOBBY_BODY_LIMIT),
    handle(async (c) => {
      const { token, code } = await readJson(c, OtpVerifyReq);
      await linkLimit(c, 'otp_verify');
      const lookup = await lookUp(c, deps, token);
      const found = lookup.found;
      const over = linkOver(found.state);
      if (over === null) refuseState(found.state);
      const otp = otpFor(c, found.invitationId);
      // The purpose is the one stored at issue (R5-19); with the lobby closed only a portal code may verify.
      // On a link that is over only a status code may.
      let allowed: readonly OtpPurpose[] | undefined;
      if (over !== null) allowed = ['status'];
      else if (lobbyClosed(lookup)) allowed = ['manage', 'status'];
      const verified = await otpCall(() => otp.verify(code, allowed));
      if (!verified.ok) {
        // Logged once, by the attempt that creates the lock; refusals during the lock log nothing (SR-7).
        if ('lockedNow' in verified && verified.lockedNow) {
          loggerFor(c, deps).warn('otp.locked', { invitationId: found.invitationId });
        }
        // The object cannot say whether a status code is pending without telling what else is (no oracle), so on a link
        // that is over every refusal is the link's own answer: a wrong code too, which is counted all the same.
        if (over !== null) return fail(over);
        return refuse(verified);
      }
      if (verified.purpose !== 'lobby') {
        // A manage or status code mints a portal token only, never a lobby token (AT-M2-34, B-29).
        const portal = await rpc(c, deps, 'portalMint', {
          invitationId: found.invitationId,
          orgId: found.orgId,
          nonce: verified.nonce,
          ...liveField(lookup),
          ...portalPurpose(verified.purpose),
        });
        return sendJson(c, OtpVerifyPortalRes, portal);
      }
      const minted = await rpc(c, deps, 'lobbyMint', {
        invitationId: found.invitationId,
        orgId: found.orgId,
        nonce: verified.nonce,
        ...liveField(lookup),
      });
      // api leaves `lobby` out when a started test is resumed without its second login (W2-3).
      const lobby = minted.lobby === undefined ? undefined : await withFlags(otp, minted.lobby);
      return sendJson(c, OtpVerifyRes, {
        lobbyToken: minted.lobbyToken,
        expiresAt: minted.expiresAt,
        next: minted.next === 'photo' ? beforePhoto(lobby) : minted.next,
        ...(lobby === undefined ? {} : { lobby }),
      });
    }),
  );
};
