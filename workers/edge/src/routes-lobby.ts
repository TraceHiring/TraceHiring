// Lobby routes (specs/d1-demo-slice.md §4.1 steps 3-4, §4.2): Bearer `lobby` token, then the nonce and the
// 10/min-per-invitation limit in InviteOtpDO, then api with the raw token (api re-verifies it and re-checks the step
// order: age before consent). An under-18 answer is 403 `not_eligible` and nothing else is created (rule 9).
//
// M3b (specs/m3b-candidate-experience.md §7.1, B-6, B-10, B-11, W0-12, W0-22): the notice in the candidate's language; the
// network check; the declaration, whose three flags (never the kinds) go to the invitation's lobby record as a proposal
// before api stores it and are confirmed by its answer; and the switch of a waiting extra-time request to the automatic
// amount. Nothing about the declaration is logged.
import { AgeDeclareReq, ConsentReq, NoticeRes, OkRes } from '@trace/shared/contracts/candidate';
import {
  accommodationFlags,
  AccommodationsReq,
  AccommodationsRes,
  ExtraTimeStartNowRes,
  Language,
  WithdrawReq,
  WithdrawRes,
} from '@trace/shared/contracts/m3b';
import { NO_STORE } from '@trace/workers-http';
import type { Hono } from 'hono';
import { isTransient } from './lobby-core.js';
import { withdrawInvitation } from './lobby-withdraw.js';
import {
  capBody,
  fail,
  handle,
  isEdgeError,
  LOBBY_BODY_LIMIT,
  NETCHECK_LIMIT,
  readJson,
  sendJson,
  type EdgeEnv,
} from './http.js';
import { lobbyAuth, lobbyRpc, otpCall, otpFor, refuse, type RouteDeps } from './route-support.js';

export const mountLobbyRoutes = (app: Hono<EdgeEnv>, deps: RouteDeps): void => {
  app.post(
    '/v1/lobby/age',
    capBody(LOBBY_BODY_LIMIT),
    handle(async (c) => {
      const { lobbyToken, claims } = await lobbyAuth(c, deps, 'age');
      const { adult } = await readJson(c, AgeDeclareReq);
      const out = await lobbyRpc(c, deps, claims.invitation_id, 'ageDeclare', {
        lobbyToken,
        adult,
      });
      if (out.blocked) return fail('not_eligible');
      return sendJson(c, OkRes, { ok: true });
    }),
  );

  app.get(
    '/v1/lobby/notice',
    handle(async (c) => {
      const { lobbyToken, claims } = await lobbyAuth(c, deps, 'notice');
      const asked = c.req.query('language');
      const language = Language.optional().safeParse(asked);
      if (!language.success) return fail('bad_request');
      const notice = await lobbyRpc(c, deps, claims.invitation_id, 'noticeGet', {
        lobbyToken,
        ...(language.data === undefined ? {} : { language: language.data }),
      });
      return sendJson(c, NoticeRes, notice);
    }),
  );

  app.post(
    '/v1/lobby/consent',
    capBody(LOBBY_BODY_LIMIT),
    handle(async (c) => {
      const { lobbyToken, claims } = await lobbyAuth(c, deps, 'consent');
      const body = await readJson(c, ConsentReq);
      await lobbyRpc(c, deps, claims.invitation_id, 'consentRecord', { lobbyToken, ...body });
      return sendJson(c, OkRes, { ok: true });
    }),
  );

  // B-6: one timed round trip of 64 KiB each way. The body is read and thrown away; the answer is zeros.
  app.post(
    '/v1/lobby/netcheck',
    capBody(NETCHECK_LIMIT),
    handle(async (c) => {
      const { claims } = await lobbyAuth(c, deps, 'netcheck');
      const gate = await otpCall(() => otpFor(c, claims.invitation_id).netcheck());
      if (!gate.ok) return refuse(gate);
      await c.req.arrayBuffer();
      return new Response(new Uint8Array(NETCHECK_LIMIT), {
        headers: { 'content-type': 'application/octet-stream', ...NO_STORE },
      });
    }),
  );

  app.post(
    '/v1/lobby/accommodations',
    capBody(LOBBY_BODY_LIMIT),
    handle(async (c) => {
      const { lobbyToken, claims } = await lobbyAuth(c, deps, 'accommodations');
      const body = await readJson(c, AccommodationsReq);
      const otp = otpFor(c, claims.invitation_id);
      const flags = accommodationFlags(body.kinds);
      if (!(await otpCall(() => otp.proposeDeclaration(body.declarationId, flags)))) {
        return fail('withdrawn');
      }
      let stored;
      try {
        stored = await lobbyRpc(c, deps, claims.invitation_id, 'accommodationDeclare', {
          lobbyToken,
          ...body,
        });
      } catch (err) {
        // Refused for good. After a transient failure api may hold it, so the proposal stays (W0-22).
        if (isEdgeError(err) && !isTransient(err.code)) {
          try {
            await otp.dropProposal(body.declarationId);
          } catch {
            // A best effort: api's answer matters more. What stays switches more off, never less, until the next request.
          }
        }
        throw err;
      }
      // Always this Worker's own record: api answers a replay without knowing the kinds, so its flags prove nothing.
      const flagsKept = await otpCall(() => otp.confirmDeclaration(body.declarationId));
      // Let go meanwhile: the test has started, or the candidate withdrew. The lobby is over for this page.
      if (flagsKept === null) return fail('closed');
      return sendJson(c, AccommodationsRes, { extraTime: stored.extraTime, flags: flagsKept });
    }),
  );

  app.post(
    '/v1/lobby/withdraw',
    capBody(LOBBY_BODY_LIMIT),
    handle(async (c) => {
      const { lobbyToken, claims } = await lobbyAuth(c, deps, 'withdraw');
      await readJson(c, WithdrawReq);
      return sendJson(c, WithdrawRes, await withdrawInvitation(c, claims, lobbyToken));
    }),
  );

  app.post(
    '/v1/lobby/extra-time/start-now',
    capBody(LOBBY_BODY_LIMIT),
    handle(async (c) => {
      const { lobbyToken, claims } = await lobbyAuth(c, deps, 'extra_time');
      const { extraTime } = await lobbyRpc(c, deps, claims.invitation_id, 'extraTimeStartNow', {
        lobbyToken,
      });
      return sendJson(c, ExtraTimeStartNowRes, { extraTime });
    }),
  );
};
