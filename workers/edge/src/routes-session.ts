// Session routes (specs/d1-demo-slice.md §4.1 step 7-8, §4.2, §4.4; L-12, L-17, RT-11, RT-12).
//
// `session/start` (lobby token): the nonce and the 6/min limit in InviteOtpDO, then api `sessionGrant` (api re-checks
// the step order and mints the session token), InviteOtpDO `closePhotos` (no photo upload after this, SEC-1), the
// start photo read from the lobby's working key and verified byte for byte, then `SessionDO.start` (the DO stamps
// `started_at` from its own clock and stores the photo once), then the verified bytes pinned to the canonical
// `start_photo.jpg` (only if they are the photo the DO stored), then api `sessionStarted` with claim-derived ids and
// the DO's `startedAt` (api sets `started` and the set-once `started_at`). A failed DO start or pin changes nothing in
// Postgres; a retry re-grants and the DO answers its stored `startedAt`. Only when all of that succeeded is the lobby
// nonce cleared, the working copy removed and the session token returned. A finished session answers its receipt.
//
// M2 (specs/m2-scheduling-invites.md R5-63, R5-66 c, AT-M2-10): the path stays D1's for every invitation. Before the
// grant the edge peeks the invitation's SessionDO (read only) and passes `sessionLive`; a drive row's first-start grant
// carries `sw { nb, na }`, which `SessionDO.start` re-checks by its own clock only when it creates the session (409
// `outside_start_window`). Before `closePhotos` such a start asks the object's read-only `canStart` (build-notes "B4
// first reviews" b), so a start the object refuses for its window never closes the photo step (no reopen path exists,
// SEC-1 set-once). The start makes no OTP issue or verify and no messagingSend call.
//
// `attach`, `items/:pos`, `events`, `submit` (session token): verified at the edge, then the invitation's SessionDO
// (the id from verified claims only) checks the token's nonce. Ids in the URL, query or body are never used.
//
// M3a (specs/m3a-session-authority.md §3, §6.1): `start` passes the operator amnesty (`RELOGIN_AMNESTY_UNTIL`, per
// request) and the grant's `iat`; a suspended session's start answers the suspended member (the tail grant inside its
// tail window) and still calls `sessionStarted` (W1-5); start and attach return the buffer key beside the view; an
// events batch may carry an older stream's tail (`origin`, A-13); `POST /v1/session/buffer-key` escrows the browser's
// buffer key (A-12). The buffer key, nonces and answer text are never logged.
import {
  BufferKeyReq,
  BufferKeyRes,
  EventBatchAck,
  EventBatchReqV3,
  ItemGetQuery,
  Receipt,
  ServedItem,
  ServedItemV3,
  SessionAttachRes,
  SessionAttachResV2,
  SessionStartReq,
  SessionStartResM3b,
  SessionViewV3,
  SubmitReq,
  type CandidateTokenClaims,
  type SuspendedSessionViewV3,
} from '@trace/shared/contracts/candidate';
import {
  DEVICE_CHECK_UNKNOWN,
  NO_ACCOMMODATION,
  WithdrawReq,
  WithdrawRes,
} from '@trace/shared/contracts/m3b';
import type { Hono } from 'hono';
import { z } from 'zod';
import {
  bearer,
  capBody,
  EVENTS_BODY_LIMIT,
  fail,
  failOutOfOrder,
  failStreamClosed,
  handle,
  LOBBY_BODY_LIMIT,
  PHOTO_BODY_LIMIT,
  readJson,
  sendJson,
  type EdgeContext,
  type EdgeEnv,
} from './http.js';
import { sha256HexBytes } from './encoding.js';
import { flagsInForce } from './lobby-core.js';
import {
  lobbyAuth,
  lobbyRpc,
  loggerFor,
  nowSec,
  otpCall,
  otpFor,
  rpc,
  sessionFor,
  sessionLive,
  type RouteDeps,
} from './route-support.js';
import { mountItemMediaRoute } from './item-media.js';
import type { PhotoRef, Refusal, SessionApi, SessionAuth, ViewV3 } from './session-core.js';
import { verifyCandidateToken } from './token.js';

/** Answers a refusal of the SessionDO with its constant code (409 with `ackSeq`, 429 with `Retry-After`). */
export const refuseSession = (result: Refusal): never => {
  if (result.error === 'out_of_order') {
    return failOutOfOrder(result.ackSeq ?? 0, result.refusedSeqs);
  }
  if (result.error === 'stream_closed' && result.streamId !== undefined) {
    return failStreamClosed(result.ackSeq ?? 0, result.streamId, result.refusedSeqs);
  }
  return fail(result.error, result.retryAfterSeconds);
};

/** The attach answer of a session on a package v3, beside the contract's v1 and v2 ones. */
const SessionAttachResV3 = z.strictObject({
  view: SessionViewV3 as unknown as z.ZodType<
    z.infer<typeof SessionViewV3> | SuspendedSessionViewV3,
    ViewV3 | SuspendedSessionViewV3
  >,
  bufferKey: BufferKeyRes.shape.key.optional(),
});

/**
 * M3a A-5, A-20 (R3 SR2-5): an operator amnesty is in force while the request's time (seconds) is before
 * `RELOGIN_AMNESTY_UNTIL`. Empty, `0` or anything that is not a positive integer means off.
 */
export const amnestyAt = (until: string | undefined, nowSeconds: number): boolean => {
  if (until === undefined || !/^[0-9]{1,12}$/.test(until)) return false;
  const end = Number(until);
  return end > 0 && nowSeconds < end;
};

interface SessionRequest {
  claims: CandidateTokenClaims;
  session: SessionApi;
  auth: SessionAuth;
}

/** Bearer, the token checks of §4.3 with typ `session`, then the invitation's SessionDO from the verified claims. */
export const sessionAuth = async (c: EdgeContext, deps: RouteDeps): Promise<SessionRequest> => {
  const claims = await verifyCandidateToken(bearer(c), c.env, 'session', nowSec(deps));
  return {
    claims,
    session: sessionFor(c, claims.invitation_id),
    auth: { nonce: claims.nonce, orgId: claims.org_id },
  };
};

const POSITION = /^[1-9][0-9]{0,2}$/;

/**
 * The canonical R2 key of a session's start photo (§4.5): the key the session, the mirror, `media_objects` (its DB
 * guard) and the media link use. Only session start writes it, with bytes it verified. Ids come from api only.
 */
export const startPhotoKey = (orgId: string, sessionId: string): string =>
  `media/${orgId}/${sessionId}/start_photo.jpg`;

/** The working key the lobby upload route writes (a retake overwrites it); session start reads and then removes it. */
export const startPhotoUploadKey = (orgId: string, sessionId: string): string =>
  `media/${orgId}/${sessionId}/start_photo.upload.jpg`;

/** The start photo session start verified: its reference (canonical key) and, when read now, the bytes to pin. */
interface VerifiedPhoto {
  ref: PhotoRef;
  /** The verified bytes, or null when an earlier start already pinned them (a resume after the working copy went). */
  bytes: Uint8Array | null;
}

/**
 * Reads the working copy once and checks the bytes themselves: at most 512 000 bytes, and their sha256 equals both the
 * declared hash and the object's `customMetadata.sha256` (else 400). Missing → 403 `step_required`, unless a previous
 * start already pinned the declared photo under the canonical key. An R2 failure is 503.
 */
const verifiedPhoto = async (
  c: EdgeContext,
  orgId: string,
  sessionId: string,
  declared: string,
): Promise<VerifiedPhoto> => {
  const evidence = c.env.EVIDENCE;
  if (evidence === undefined) return fail('unavailable');
  const key = startPhotoKey(orgId, sessionId);
  let found: R2ObjectBody | null;
  let bytes: Uint8Array | null = null;
  try {
    found = await evidence.get(startPhotoUploadKey(orgId, sessionId));
    if (found !== null && found.size <= PHOTO_BODY_LIMIT) {
      bytes = new Uint8Array(await found.arrayBuffer());
    }
  } catch {
    return fail('unavailable');
  }
  if (found === null) {
    let pinned: R2Object | null;
    try {
      pinned = await evidence.head(key);
    } catch {
      return fail('unavailable');
    }
    if (pinned === null) return fail('step_required');
    if (pinned.customMetadata?.sha256 !== declared) return fail('bad_request');
    return { ref: { key, sha256: declared, bytes: pinned.size }, bytes: null };
  }
  if (bytes === null || bytes.length > PHOTO_BODY_LIMIT) return fail('bad_request');
  if (found.customMetadata?.sha256 !== declared || (await sha256HexBytes(bytes)) !== declared) {
    return fail('bad_request');
  }
  return { ref: { key, sha256: declared, bytes: bytes.length }, bytes };
};

/** Writes the verified bytes to the canonical key. Every writer writes identical bytes, so a repeat is harmless. */
const pinPhoto = async (c: EdgeContext, ref: PhotoRef, bytes: Uint8Array): Promise<void> => {
  const evidence = c.env.EVIDENCE;
  if (evidence === undefined) return fail('unavailable');
  try {
    await evidence.put(ref.key, bytes, {
      httpMetadata: { contentType: 'image/jpeg' },
      customMetadata: { sha256: ref.sha256, blurred: '1' },
    });
  } catch {
    return fail('unavailable');
  }
};

/** Removes the working copy once the session holds its photo (one copy of the face photo, rule 8). Best effort. */
const dropWorkingPhoto = async (c: EdgeContext, orgId: string, sessionId: string) => {
  try {
    await c.env.EVIDENCE?.delete(startPhotoUploadKey(orgId, sessionId));
  } catch {
    // An orphan working copy lives under the session's media prefix and goes with it.
  }
};

export const mountSessionRoutes = (app: Hono<EdgeEnv>, deps: RouteDeps): void => {
  app.post(
    '/v1/session/start',
    capBody(LOBBY_BODY_LIMIT),
    handle(async (c) => {
      const { lobbyToken, claims } = await lobbyAuth(c, deps, 'start');
      const body = await readJson(c, SessionStartReq);
      const otp = otpFor(c, claims.invitation_id);
      // M3b B-10, B-9: the declared flags, never from the client. With the camera off no photo is taken over, also one that
      // was uploaded before the declaration (its working copy goes below).
      const declared = flagsInForce(await otpCall(() => otp.lobbyRecord()));
      const flags = declared ?? NO_ACCOMMODATION;
      const choice = flags.cameraOff ? { skippedReason: 'declined' as const } : body.photo;
      // M2 R5-66 c: a session the object already holds makes this a resume for a drive row (api skips the window).
      const live = await sessionLive(c, claims.invitation_id);
      const grant = await lobbyRpc(c, deps, claims.invitation_id, 'sessionGrant', {
        lobbyToken,
        rulesAcknowledged: true,
        photo: choice,
        sessionLive: live,
      });
      // The token api minted must be a session token of this invitation carrying the grant's nonce.
      let granted: CandidateTokenClaims;
      try {
        granted = await verifyCandidateToken(grant.sessionToken, c.env, 'session', nowSec(deps));
      } catch {
        return fail('unavailable');
      }
      if (
        granted.invitation_id !== claims.invitation_id ||
        granted.org_id !== claims.org_id ||
        granted.candidate_id !== claims.candidate_id ||
        granted.nonce !== grant.nonce
      ) {
        return fail('unavailable');
      }
      const session = sessionFor(c, claims.invitation_id);
      const sw = grant.sw ?? null;
      // Build-notes "B4 first reviews" b: a drive row's first start asks the object's read-only window check before
      // the photo step closes, so a start the object refuses for its window (a clock edge api let through) leaves the
      // step open for an in-window retry. `start` below keeps the authoritative check. D1 rows and resumes carry no
      // `sw` and skip it. A failed check fails closed (503) before anything is closed.
      if (sw !== null) {
        const ok = await otpCall(() => session.canStart({ sw, grantStartedAt: grant.startedAt }));
        if (ok !== true) return fail('outside_start_window');
      }
      // Close the photo step for good before the photo is read (C1a SEC-1): no upload can take a slot after this, so
      // the photo checked below is the session's. Only after a granted start (a refused grant must not lock uploads),
      // and on the skip path too. Set-once, so a retried start closes again harmlessly. If the close fails the start
      // fails closed (503, no SessionDO start) and the lobby token stays alive for a retry.
      await otpCall(() => otp.closePhotos());
      const photo =
        'sha256' in choice
          ? await verifiedPhoto(c, claims.org_id, grant.sessionId, choice.sha256)
          : null;
      const started = await otpCall(() =>
        session.start({
          sessionId: grant.sessionId,
          orgId: claims.org_id,
          invitationId: claims.invitation_id,
          testVersionId: grant.testVersionId,
          rulesetVersionId: grant.rulesetVersionId,
          consentId: grant.consentId,
          durationSeconds: grant.durationSeconds,
          grantStartedAt: grant.startedAt,
          packageKey: grant.packageKey,
          packageSha256: grant.packageSha256,
          nonce: grant.nonce,
          adultConfirmed: grant.adultConfirmed,
          photo: photo?.ref ?? null,
          photoSkippedReason: 'skippedReason' in choice ? choice.skippedReason : null,
          // M2 R5-63: a drive row's first-start window; the object re-checks it only when it creates the session.
          sw,
          amnesty: amnestyAt(c.env.RELOGIN_AMNESTY_UNTIL, nowSec(deps)),
          grantIat: granted.iat,
          extras: {
            // B-12: from the decided request in the database, never from the client.
            grantedPct: grant.grantedPct ?? 0,
            extraTimeSeconds: grant.extraTimeSeconds ?? 0,
            flags,
            device: body.device ?? DEVICE_CHECK_UNKNOWN,
            support: { email: null, whatsapp: null },
          },
        }),
      );
      if (!started.ok) {
        if (started.pkg !== undefined) {
          loggerFor(c, deps).error('session.package_invalid', {
            sessionId: grant.sessionId,
            pkg: started.pkg,
          });
        }
        return refuseSession(started);
      }
      if (started.kind === 'withdrawn') {
        // W0-10: its state and nothing else. No start to report, and no working photo is kept.
        await dropWorkingPhoto(c, claims.org_id, grant.sessionId);
        return sendJson(c, SessionStartResM3b, { state: 'withdrawn' });
      }
      // The session holds them now (B-10).
      if (declared !== null) await otpCall(() => otp.clearFlags());
      // Pin the canonical photo only with the bytes whose hash the SessionDO stored (set once, at creation). A resume
      // that declares another photo (one that landed on the working key after the first start) writes nothing: the
      // session keeps its stored photo, which the first start pinned before it could answer a token. A failed pin is
      // 503 before sessionStarted; the retry resumes the DO and repeats the put.
      const verifiedBytes = photo?.bytes ?? null;
      if (photo !== null && verifiedBytes !== null && started.photoSha256 === photo.ref.sha256) {
        await pinPhoto(c, photo.ref, verifiedBytes);
      }
      await rpc(c, deps, 'sessionStarted', {
        invitationId: claims.invitation_id,
        orgId: claims.org_id,
        sessionId: grant.sessionId,
        startedAt: started.startedAt,
      });
      await otpCall(() => otp.clearLobbyNonce());
      // The working copy is never the session's photo once start succeeded: pinned, superseded by the stored photo, or
      // uploaded and then declined on the skip path (rule 8: no face photo kept after declining; re-review note 1).
      await dropWorkingPhoto(c, claims.org_id, grant.sessionId);
      const expiresAt = new Date(granted.exp * 1000).toISOString();
      if (started.kind === 'submitted') {
        return sendJson(c, SessionStartResM3b, {
          state: 'submitted',
          sessionId: started.sessionId,
          receipt: started.receipt,
          // M3b B-20: recordings may still arrive; this token delivers them and nothing else.
          ...(started.settle === null
            ? {}
            : { settle: { sessionToken: grant.sessionToken, expiresAt, ...started.settle } }),
        });
      }
      if (started.kind === 'suspended') {
        // §3.3: the tail grant (this token, usable for carry and buffer-key only) inside the tail window; no view.
        return sendJson(c, SessionStartResM3b, {
          state: 'suspended_awaiting_reschedule',
          sessionId: started.sessionId,
          tail: started.tail
            ? {
                sessionToken: grant.sessionToken,
                expiresAt,
                ...(started.bufferKey === undefined ? {} : { bufferKey: started.bufferKey }),
              }
            : null,
        });
      }
      return sendJson(c, SessionStartResM3b, {
        sessionToken: grant.sessionToken,
        expiresAt,
        view: started.view,
        ...(started.bufferKey === undefined ? {} : { bufferKey: started.bufferKey }),
      });
    }),
  );

  app.post(
    '/v1/session/attach',
    capBody(LOBBY_BODY_LIMIT),
    handle(async (c) => {
      const { session, auth } = await sessionAuth(c, deps);
      const out = await otpCall(() => session.attach(auth));
      if (!out.ok) return refuseSession(out);
      const view = out.view;
      const key = out.bufferKey === undefined ? {} : { bufferKey: out.bufferKey };
      if ('v' in view) {
        return view.v === 3
          ? sendJson(c, SessionAttachResV3, { view, ...key })
          : sendJson(c, SessionAttachResV2, { view, ...key });
      }
      return sendJson(c, SessionAttachRes, { view, ...key });
    }),
  );

  app.get(
    '/v1/session/items/:pos',
    handle(async (c) => {
      const { session, auth } = await sessionAuth(c, deps);
      const raw = c.req.param('pos') ?? '';
      if (!POSITION.test(raw)) return fail('bad_request');
      // R5-45: `afterSeq` (digits only) is the only query key read; v1 sessions never need it.
      const afterRaw = c.req.query('afterSeq');
      const query = ItemGetQuery.safeParse(afterRaw === undefined ? {} : { afterSeq: afterRaw });
      if (!query.success) return fail('bad_request');
      const afterSeq = query.data.afterSeq;
      const out = await otpCall(() => session.item(auth, Number(raw), afterSeq));
      if (!out.ok) return refuseSession(out);
      if ('v2' in out) return sendJson(c, ServedItemV3, out.v2);
      return sendJson(c, ServedItem, out.item);
    }),
  );

  app.post(
    '/v1/session/events',
    capBody(EVENTS_BODY_LIMIT),
    handle(async (c) => {
      const { session, auth } = await sessionAuth(c, deps);
      const batch = await readJson(c, EventBatchReqV3);
      const out = await otpCall(() => session.events(auth, batch));
      if (!out.ok) return refuseSession(out);
      return sendJson(c, EventBatchAck, {
        ackSeq: out.ackSeq,
        ackStreamId: out.ackStreamId,
        serverNow: out.serverNow,
        deadlineAt: out.deadlineAt,
        state: out.state,
        connectivity: out.connectivity,
        ...(out.refusedSeqs === undefined ? {} : { refusedSeqs: out.refusedSeqs }),
        ...(out.voice === undefined ? {} : { voice: out.voice }),
      });
    }),
  );

  app.post(
    '/v1/session/submit',
    capBody(LOBBY_BODY_LIMIT),
    handle(async (c) => {
      const { session, auth } = await sessionAuth(c, deps);
      const request = await readJson(c, SubmitReq);
      const out = await otpCall(() => session.submit(auth, request));
      if (!out.ok) return refuseSession(out);
      return sendJson(c, Receipt, out.receipt);
    }),
  );

  // M3b B-27, §3.6: the literal confirmation, then the session object alone; Postgres learns it from the last message.
  app.post(
    '/v1/session/withdraw',
    capBody(LOBBY_BODY_LIMIT),
    handle(async (c) => {
      const { session, auth } = await sessionAuth(c, deps);
      await readJson(c, WithdrawReq);
      const out = await otpCall(() => session.withdraw(auth));
      if (!out.ok) return refuseSession(out);
      return sendJson(c, WithdrawRes, { state: 'withdrawn', pending: true });
    }),
  );

  // M3a A-12, §3.6: the browser's buffer key, set once; the answer is always the stored key (never logged).
  app.post(
    '/v1/session/buffer-key',
    capBody(LOBBY_BODY_LIMIT),
    handle(async (c) => {
      const { session, auth } = await sessionAuth(c, deps);
      const body = await readJson(c, BufferKeyReq);
      const out = await otpCall(() => session.bufferKey(auth, body.key));
      if (!out.ok) return refuseSession(out);
      return sendJson(c, BufferKeyRes, { key: out.key });
    }),
  );

  // M1 R5-10, R5-56 f: item images, mounted with the session routes (the factory lives in item-media.ts).
  mountItemMediaRoute(app, (c) => sessionAuth(c, deps));
};
