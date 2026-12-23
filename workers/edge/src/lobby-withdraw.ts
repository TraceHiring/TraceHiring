// A withdrawal asked for outside the test (specs/m3b-candidate-experience.md §3.6, SR3-6, SR3-7, L8, W0-14): from the lobby, or
// from the status page. The session object says what exists, never Postgres. Without a session it first marks that none may
// start; the invitation's object then stores the withdrawal and hands it to api, now or by its alarm. After the end the
// session object closes what is still open, and only then api is asked. A running test is withdrawn from with its own token.
import type { CandidateTokenClaims } from '@trace/shared/contracts/candidate';
import type { WithdrawRes } from '@trace/shared/contracts/m3b';
import { randomBase64Url } from './encoding.js';
import { fail, isEdgeError, type EdgeContext } from './http.js';
import { otpCall, otpFor, rpc, sessionFor, type RouteDeps } from './route-support.js';

/** `token`: the verified lobby or portal token of `claims`. The body's literal confirmation is the route's to check. */
export const withdrawInvitation = async (
  c: EdgeContext,
  deps: RouteDeps,
  claims: CandidateTokenClaims,
  token: string,
): Promise<WithdrawRes> => {
  const invitationId = claims.invitation_id;
  const session = sessionFor(c, invitationId);
  const found = await otpCall(() => session.withdrawBeforeStart());
  if (found.session === 'in_progress') return fail('conflict');
  if (found.session === 'none') {
    const { pending } = await otpCall(() => otpFor(c, invitationId).withdraw(token));
    return { state: 'withdrawn', pending };
  }
  const ended = await otpCall(() => session.withdrawAfterEnd());
  if (!ended.ok) return fail(ended.error);
  // Withdrawn from during the test: its last message records that, in its own stage. Asked now, api would record another one.
  if (ended.duringTest && ended.mirrorFollows) return { state: 'withdrawn', pending: true };
  try {
    let portalToken = token;
    if (claims.typ !== 'portal') {
      // The database refuses `after_end` under a lobby token.
      const nonce = randomBase64Url(24);
      const orgId = claims.org_id;
      const mint = { invitationId, orgId, nonce, purpose: 'status' as const };
      ({ portalToken } = await rpc(c, deps, 'portalMint', mint));
    }
    await rpc(c, deps, 'consentWithdraw', { token: portalToken, confirm: 'withdraw' });
  } catch (err) {
    // An earlier request got through and its answer was lost.
    if (isEdgeError(err) && err.code === 'withdrawn') return { state: 'withdrawn', pending: false };
    // The session's last message still carries it; without one the page has to try again.
    if (!isEdgeError(err) || !ended.mirrorFollows) throw err;
    return { state: 'withdrawn', pending: true };
  }
  return { state: 'withdrawn', pending: false };
};
