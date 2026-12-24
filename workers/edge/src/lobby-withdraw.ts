// A withdrawal asked for outside the test (specs/m3b-candidate-experience.md §3.6, SR3-6, SR3-7, L8, W0-14, W1-18): from the
// lobby, or from the status page. The invitation's object writes it down and then does every step itself, now or by its alarm
// (lobby-core.ts), so nothing is lost when this request dies. The session object says what exists, never Postgres.
import type { CandidateTokenClaims } from '@trace/shared/contracts/candidate';
import type { WithdrawRes } from '@trace/shared/contracts/m3b';
import { fail, type EdgeContext } from './http.js';
import { otpCall, otpFor } from './route-support.js';

/** `token`: the verified lobby or portal token of `claims`. The body's literal confirmation is the route's to check. */
export const withdrawInvitation = async (
  c: EdgeContext,
  claims: CandidateTokenClaims,
  token: string,
): Promise<WithdrawRes> => {
  const answer = await otpCall(() => otpFor(c, claims.invitation_id).withdraw(token));
  if ('error' in answer) return fail(answer.error);
  return { state: 'withdrawn', pending: answer.pending };
};
