// The candidate gateway's public entry (specs/m3a-session-authority.md A-16, A-17, §4.4, §6.2, §1.8 W1-4; ADR-030
// amendment 2): the lobby's age, notice and consent steps, and M3b's declaration, extra time, withdrawal and status
// (specs/m3b-candidate-experience.md §7.2), run as trace_candidate through the gateway's own login. The
// only file of the module other api files may import (packages/config/eslint/boundaries.js). Each export takes the env,
// the raw lobby token and the step's own input, and nothing else: the runtime (the clock that judges the token's expiry,
// the opener, the id source) is always DEFAULT_RUNTIME, so no caller can pass a past `now` and have an expired token
// accepted. The steps themselves, and why, are in ./steps.ts. No method can reject a candidate on integrity (rule 2);
// the age answer is the under-18 block (rule 9).
import type {
  AgeDeclareRpcOut,
  ConsentRecordRpcOut,
  LobbyMintRpcOut,
  NoticeGetRpcOut,
} from '@trace/shared/contracts/candidate';
import type {
  AccommodationDeclareGatewayIn,
  ExtraTimeStartNowRes,
  ExtraTimeState,
  Language,
  PortalStatusRes,
} from '@trace/shared/contracts/m3b';
import { DEFAULT_RUNTIME } from './db.js';
import * as steps from './steps.js';
import type { GatewayEnv, ShownNotice } from './steps.js';

/** The age answer (rule 9, D1-13): set once; `false` blocks the invitation in the same statement. */
export const ageDeclare = (
  env: GatewayEnv,
  lobbyToken: string,
  adult: boolean,
): Promise<AgeDeclareRpcOut> => steps.ageDeclare(env, lobbyToken, adult, DEFAULT_RUNTIME);

/** The pinned notice of the invitation's test version in `language`, for a self-declared adult on a live link. */
export const noticeGet = (
  env: GatewayEnv,
  lobbyToken: string,
  language?: Language,
): Promise<NoticeGetRpcOut> => steps.noticeGet(env, lobbyToken, DEFAULT_RUNTIME, language);

/** The consent to the notice the candidate was shown (same version, language and hash), once; it mints the session id. */
export const consentRecord = (
  env: GatewayEnv,
  lobbyToken: string,
  shown: ShownNotice,
): Promise<ConsentRecordRpcOut> => steps.consentRecord(env, lobbyToken, shown, DEFAULT_RUNTIME);

/** What the lobby screens need after an OTP (B-43), without the edge's flags. */
export const lobbyContext = (
  env: GatewayEnv,
  lobbyToken: string,
): Promise<NonNullable<LobbyMintRpcOut['lobby']>> =>
  steps.lobbyContext(env, lobbyToken, DEFAULT_RUNTIME);

/** The encrypted declaration and the extra-time request (B-10, B-11), once. */
export const accommodationDeclare = (
  env: GatewayEnv,
  input: AccommodationDeclareGatewayIn,
): Promise<{ extraTime: ExtraTimeState | null }> =>
  steps.accommodationDeclare(env, input, DEFAULT_RUNTIME);

/** A waiting candidate takes the automatic extra time (W0-12). */
export const extraTimeStartNow = (
  env: GatewayEnv,
  lobbyToken: string,
): Promise<ExtraTimeStartNowRes> => steps.extraTimeStartNow(env, lobbyToken, DEFAULT_RUNTIME);

/** The candidate's withdrawal, with a lobby or a portal token (§3.6). */
export const consentWithdraw = (env: GatewayEnv, token: string): Promise<{ state: 'withdrawn' }> =>
  steps.consentWithdraw(env, token, DEFAULT_RUNTIME);

/** The status page's facts, with a portal token (B-29). */
export const statusGet = (env: GatewayEnv, portalToken: string): Promise<PortalStatusRes> =>
  steps.statusGet(env, portalToken, DEFAULT_RUNTIME);
