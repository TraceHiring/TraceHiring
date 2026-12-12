// The candidate gateway's statements (specs/m3a-session-authority.md A-16, A-17, §4.4 (a), §6.2; SEC-4; AT-M3a-20).
// Every statement the gateway runs is a member of this frozen record of constant text; values are bound parameters
// only. trace/gateway-constant-sql refuses any other first argument to `query()` in the gateway, and sql.test.ts checks
// the record at run time. They run as trace_candidate (after `setRole`), whose policies and column grants scope every
// read and write to the invitation the claims GUC names (§4.4): the ids bound below name the same row again.
// Timestamps leave Postgres as UTC ISO strings with milliseconds and `Z`, as in modules/candidate/store.ts.
export const SQL = Object.freeze({
  /** The transaction's first statement: the gateway login holds no table grant of its own (A-16, MT-14). */
  setRole: 'set local role trace_candidate',
  /** The verified claims, as one bound JSON text, transaction-local (DC-M3a-1: bound with `prepare: false`). */
  setClaims: "select set_config('request.jwt.claims', $1, true)",
  /** The candidate's own invitation: read first, so "not yours" never looks like "no notice" (§1.8 W1-4). */
  invitation:
    'select id, org_id, candidate_id, status::text as status, adult_confirmed_by_inviter, adult_self_declared, session_id, test_version_id, to_char(expires_at at time zone \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\') as expires_at, drive_id from public.invitations where org_id = $1 and id = $2',
  /** What the notice is rendered from and whether a consent exists (private.cand_lobby, DEFINER, lobby tokens only). */
  lobby:
    'select test_version_id, ruleset_version_id, notice_version_id, notice_body_template, consent_id from private.cand_lobby()',
  /** The set-once age answer (rule 9): the guard moves a minor to blocked_age in the same statement. */
  declareAge:
    'update public.invitations set adult_self_declared = $3::boolean where org_id = $1 and id = $2 and adult_self_declared is null returning status::text as status',
  /**
   * The consent; the guard copies workspace and test, and consent_mints_session (AFTER INSERT) mints the session id
   * and the drive grant in this statement (A-18). A replay is a no-op (the guard, and `on conflict do nothing`).
   */
  insertConsent:
    "insert into public.consents (id, org_id, invitation_id, test_version_id, ruleset_version_id, notice_version_id, rendered_sha256, language, event) values ($1, $2, $3, $4, $5, $6, $7, 'en', 'granted') on conflict (org_id, invitation_id, event) do nothing",
});
