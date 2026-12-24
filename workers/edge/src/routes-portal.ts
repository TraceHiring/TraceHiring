// Portal routes (specs/m2-scheduling-invites.md M2-11, R5-19, R5-24, §6.6; ADR-030 amendment 1): GET /v1/portal/slots
// and POST /v1/portal/reschedule (M2, an OTP with purpose `manage`), and M3b's status and withdraw below. Only these four
// accept a Bearer `portal` token (1,800 s; `portalAuth`; every other route asks the verifier for `lobby` or `session`, so a portal
// token is `token_invalid` there, and a lobby or session token is `token_invalid` here). Each checks the portal nonce and a
// per-invitation InviteOtpDO bucket (`portal_slots`, `portal_reschedule`); the ADR-032 link limiter covers only the
// three link-token routes and is not called here. api re-verifies the raw portal token. Availability is a boolean,
// never a count (E25, rule 5): the answers are checked against the strict contract and rebuilt field by field, so
// nothing api might add can reach the candidate. Ids in the body are discarded; the invitation comes from the claims.
// A reschedule carries `sessionLive` from a read-only `SessionDO.peek()` of the claims' invitation (R5-66 c, build-notes
// "B4 first reviews" a): api refuses a self-reschedule while the object holds a session (409 `too_late_to_reschedule`).
// A failed peek fails closed (503).
//
// M3b (specs/m3b-candidate-experience.md B-29, §7.1): GET /v1/portal/status takes a `status` or a `manage` login. api's
// answer is the caller's own facts, rebuilt field by field like the slots (rules 1, 2, 5). While the session object or the
// lobby record holds a withdrawal that api does not show yet, the answer says withdrawn (rulings W2-1, W2-6). POST
// /v1/portal/withdraw takes either login and the literal confirmation; `withdrawInvitation` does every stage of §3.6.
import {
  PortalRescheduleReq,
  PortalRescheduleRes,
  PortalSlotsRes,
} from '@trace/shared/contracts/candidate';
import { PortalStatusRes, WithdrawReq, WithdrawRes } from '@trace/shared/contracts/m3b';
import type { Hono } from 'hono';
import {
  capBody,
  handle,
  LOBBY_BODY_LIMIT,
  readJson,
  sendJson,
  type EdgeContext,
  type EdgeEnv,
} from './http.js';
import { withdrawInvitation } from './lobby-withdraw.js';
import type { SessionWithdrawal } from './session-core.js';
import {
  otpCall,
  otpFor,
  portalAuth,
  rpc,
  sessionFor,
  sessionLive,
  type RouteDeps,
} from './route-support.js';

/**
 * The withdrawal this Worker's objects hold, in the status page's shape, or null. One the session object holds comes first,
 * with its own time (W2-6); then the lobby record's (W2-1), unless it still waits and a test could run: that one may be answered
 * `conflict`, and a page must not show what is then taken back.
 */
const heldWithdrawal = async (c: EdgeContext, invitationId: string, session: SessionWithdrawal) => {
  const { withdrawal } = await otpCall(() => otpFor(c, invitationId).lobbyRecord());
  const status = 'recorded' as const;
  if (session.at !== null) return { status, requestedAt: session.at };
  if (withdrawal === null) return null;
  if (withdrawal.state === 'pending' && withdrawal.marked !== true) return null;
  return { status, requestedAt: new Date(withdrawal.at).toISOString() };
};

/** api has no word of an end: it can be behind the session object. */
const maybeBehind = ({ progress }: PortalStatusRes): boolean =>
  progress === 'in_progress' || progress === 'not_started' || progress === 'closed';

/** Where the test stands, by whoever knows more. A link that ran out opens no test again, so a running one stays "closed". */
const progressNow = (
  { progress }: PortalStatusRes,
  { receipt, test }: SessionWithdrawal,
): PortalStatusRes['progress'] => {
  if (receipt !== null) return 'submitted';
  if (test === 'on_hold') return 'on_hold';
  return test === 'running' && progress === 'not_started' ? 'in_progress' : progress;
};

/** api lists something that is stored. An empty list of its own says little: it knows of a photo and an answer by the session. */
const listsSome = ({ media }: PortalStatusRes): boolean =>
  media !== null && (media.startPhoto || media.voiceAnswers.length > 0);

/** Whether api's answer about a withdrawal needs nothing more: the objects are not asked then. */
const apiKnowsAll = (out: PortalStatusRes): boolean =>
  out.withdrawal !== null &&
  (listsSome(out) || out.progress === 'submitted' || out.withdrawal.status !== 'recorded');

/**
 * What is stored, or null while nobody can say it (`copyStatus`). Of a test that never began it is the photo that waits in the
 * lobby, if there is one (`photoKept`). Once the deletion runs that is no longer known, and when it is done api's word stands.
 * After a withdrawal from a test api's empty list may only be early (the request can reach it before the session does): it
 * stands when the session object has nothing either, and no photo ever reached the lobby (CONF-1).
 */
const storedNow = (
  out: PortalStatusRes,
  session: SessionWithdrawal | null,
  photoKept: boolean,
): PortalStatusRes['media'] => {
  if (out.media === null || out.progress === 'in_progress' || session?.mayGrow === true)
    return null;
  if (listsSome(out) && !maybeBehind(out)) return out.media;
  if (session === null) return out.withdrawal?.status === 'processing' ? null : out.media;
  if (!maybeBehind(out) && out.progress !== 'withdrawn') return out.media;
  if (session.test !== 'none') {
    const nothing = out.withdrawal !== null && session.nothingKept === true && !photoKept;
    return nothing ? out.media : null;
  }
  return listsSome(out) ? out.media : { startPhoto: photoKept, voiceAnswers: [] };
};

/**
 * api's status answer, field by field. `held`: a withdrawal of this Worker's objects that api does not show. `session`: what the
 * session object says, which stands while api can be behind it: a test's last message waits for a recording (up to 15 minutes,
 * B-20) or for a database that is away, and api may even have missed the start. Until that message nobody can say what is
 * stored, so the list is left out and never called empty.
 */
const copyStatus = (
  out: PortalStatusRes,
  held: PortalStatusRes['withdrawal'],
  session: SessionWithdrawal | null,
  stored: PortalStatusRes['media'],
): PortalStatusRes => ({
  title: out.title,
  progress:
    held !== null
      ? 'withdrawn'
      : session !== null && maybeBehind(out)
        ? progressNow(out, session)
        : out.progress,
  consentLanguage: out.consentLanguage,
  submittedAt: out.submittedAt ?? session?.receipt?.submittedAt ?? null,
  receiptRef: out.receiptRef ?? session?.receipt?.receiptRef ?? null,
  // Nothing is scored after a withdrawal: no report date stands next to one (W2-6).
  reportDueAt: held === null && out.withdrawal === null ? out.reportDueAt : null,
  extraTime:
    out.extraTime === null
      ? null
      : {
          status: out.extraTime.status,
          requestedPct: out.extraTime.requestedPct,
          grantedPct: out.extraTime.grantedPct,
          decisionDueAt: out.extraTime.decisionDueAt,
        },
  support: { email: out.support.email, whatsapp: out.support.whatsapp },
  withdrawal:
    out.withdrawal === null
      ? held
      : { status: out.withdrawal.status, requestedAt: out.withdrawal.requestedAt },
  media:
    stored === null
      ? null
      : {
          startPhoto: stored.startPhoto,
          voiceAnswers: stored.voiceAnswers.map((answer) => ({
            number: answer.number,
            attempt: answer.attempt,
            durationMs: answer.durationMs,
            complete: answer.complete,
          })),
        },
});

/** Mounts the portal routes (app.ts mounts this under /v1/*, so noStore and candidateCors() apply). */
export const mountPortalRoutes: (app: Hono<EdgeEnv>, deps: RouteDeps) => void = (app, deps) => {
  app.get(
    '/v1/portal/slots',
    handle(async (c) => {
      const { portalToken } = await portalAuth(c, deps, 'portal_slots');
      const out = await rpc(c, deps, 'portalSlots', { portalToken });
      return sendJson(c, PortalSlotsRes, {
        slots: out.slots.map((slot) => ({
          slotId: slot.slotId,
          startsAt: slot.startsAt,
          available: slot.available,
        })),
      });
    }),
  );

  app.get(
    '/v1/portal/status',
    handle(async (c) => {
      const { portalToken, claims } = await portalAuth(c, deps, 'portal_status');
      const out = await rpc(c, deps, 'statusGet', { portalToken });
      if (apiKnowsAll(out)) {
        const stored = storedNow(out, null, false);
        return sendJson(c, PortalStatusRes, copyStatus(out, null, null, stored));
      }
      const id = claims.invitation_id;
      const session = await otpCall(() => sessionFor(c, id).withdrawal());
      // api's answer about a withdrawal is final.
      const held = out.withdrawal === null ? await heldWithdrawal(c, id, session) : null;
      const nothing = out.withdrawal !== null && session.nothingKept === true;
      const asksLobby = session.test === 'none' || nothing;
      const photoKept = asksLobby && (await otpCall(async () => otpFor(c, id).photoKept()));
      const stored = storedNow(out, session, photoKept);
      return sendJson(c, PortalStatusRes, copyStatus(out, held, session, stored));
    }),
  );

  app.post(
    '/v1/portal/withdraw',
    capBody(LOBBY_BODY_LIMIT),
    handle(async (c) => {
      const { portalToken, claims } = await portalAuth(c, deps, 'portal_withdraw');
      await readJson(c, WithdrawReq);
      return sendJson(c, WithdrawRes, await withdrawInvitation(c, claims, portalToken));
    }),
  );

  app.post(
    '/v1/portal/reschedule',
    capBody(LOBBY_BODY_LIMIT),
    handle(async (c) => {
      const { portalToken, claims } = await portalAuth(c, deps, 'portal_reschedule');
      const { toSlotId } = await readJson(c, PortalRescheduleReq);
      const live = await sessionLive(c, claims.invitation_id);
      const out = await rpc(c, deps, 'portalReschedule', {
        portalToken,
        toSlotId,
        sessionLive: live,
      });
      return sendJson(c, PortalRescheduleRes, { ok: true, slotStartsAt: out.slotStartsAt });
    }),
  );
};
