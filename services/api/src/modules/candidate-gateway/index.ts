// The candidate gateway's public entry (specs/m3a-session-authority.md A-16, A-17, §4.4, §6.2, §1.8 W1-4; ADR-030
// amendment 2): the lobby's age, notice and consent steps, run as trace_candidate through the gateway's own login. The
// only file of the module other api files may import (packages/config/eslint/boundaries.js). Each export takes the env,
// the raw lobby token and the step's own input, and nothing else: the runtime (the clock that judges the token's expiry,
// the opener, the id source) is always DEFAULT_RUNTIME, so no caller can pass a past `now` and have an expired token
// accepted. The steps themselves, and why, are in ./steps.ts. No method can reject a candidate on integrity (rule 2);
// the age answer is the under-18 block (rule 9).
import type {
  AgeDeclareRpcOut,
  ConsentRecordRpcOut,
  NoticeGetRpcOut,
} from '@trace/shared/contracts/candidate';
import { DEFAULT_RUNTIME } from './db.js';
import * as steps from './steps.js';
import type { GatewayEnv } from './steps.js';

/** The age answer (rule 9, D1-13): set once; `false` blocks the invitation in the same statement. */
export const ageDeclare = (
  env: GatewayEnv,
  lobbyToken: string,
  adult: boolean,
): Promise<AgeDeclareRpcOut> => steps.ageDeclare(env, lobbyToken, adult, DEFAULT_RUNTIME);

/** The pinned notice of the invitation's test version, for a self-declared adult on a live link. */
export const noticeGet = (env: GatewayEnv, lobbyToken: string): Promise<NoticeGetRpcOut> =>
  steps.noticeGet(env, lobbyToken, DEFAULT_RUNTIME);

/** The consent to the notice the candidate was shown (same version and hash), once; it mints the session id. */
export const consentRecord = (
  env: GatewayEnv,
  lobbyToken: string,
  shown: { noticeVersionId: string; renderedSha256: string },
): Promise<ConsentRecordRpcOut> => steps.consentRecord(env, lobbyToken, shown, DEFAULT_RUNTIME);
