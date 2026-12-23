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
  /**
   * What the lobby steps need (private.cand_lobby, DEFINER, lobby tokens only): the pinned notice in both languages and
   * what it is rendered from, whether a consent and a declaration exist, the extra-time request and the help contact.
   */
  lobby:
    'select test_version_id, ruleset_version_id, notice_version_id, notice_body_template, consent_id, notice_version, notice_hi_id, notice_hi_body_template, org_policies_version, fiduciary_legal_name, grievance_contact, support_email, support_whatsapp, signal_settings, extra_time_auto_max_pct, accommodations_declared, extra_time_status, extra_time_requested_pct, extra_time_granted_pct, to_char(extra_time_decision_due_at at time zone \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\') as extra_time_decision_due_at, settings, settings_catalog_version, has_voice_section from private.cand_lobby()',
  /** The set-once age answer (rule 9): the guard moves a minor to blocked_age in the same statement. */
  declareAge:
    'update public.invitations set adult_self_declared = $3::boolean where org_id = $1 and id = $2 and adult_self_declared is null returning status::text as status',
  /**
   * The consent; the guard copies workspace and test, and consent_mints_session (AFTER INSERT) mints the session id
   * and the drive grant in this statement (A-18). A replay is a no-op (the guard, and `on conflict do nothing`).
   */
  insertConsent:
    "insert into public.consents (id, org_id, invitation_id, test_version_id, ruleset_version_id, notice_version_id, rendered_sha256, language, event) values ($1, $2, $3, $4, $5, $6, $7, $8, 'granted') on conflict (org_id, invitation_id, event) do nothing",
  /** What the stored consent was given to: a replay is one only for the same text (D2-SEC-5). */
  consentGiven:
    "select notice_version_id, rendered_sha256 from public.consents where org_id = $1 and invitation_id = $2 and event = 'granted'",
  /**
   * The declaration (B-10): a ciphertext and its key version. The same `declaration_id` again is a no-op of the guard;
   * another one meets the unique constraint (23505). trace_candidate cannot read the row back.
   */
  declareAccommodation:
    'insert into public.accommodations (id, org_id, invitation_id, payload_ct, key_version, declaration_id) values ($1, $2, $3, $4, $5, $6)',
  /** The extra-time request (B-11): the guard decides the status and the granted amount from the org's policy. */
  requestExtraTime:
    'insert into public.extra_time_requests (id, org_id, invitation_id, requested_pct, choice) values ($1, $2, $3, $4, $5)',
  /** A pending candidate takes the automatic amount instead of waiting (W0-12). */
  startNow:
    "update public.extra_time_requests set choice = 'start_now' where org_id = $1 and invitation_id = $2 and status = 'pending'",
  /** The withdrawal, first the request (W0-24): the guard derives the stage from the rows; a repeated one is a no-op. */
  requestWithdrawal:
    'insert into public.withdrawal_requests (id, org_id, invitation_id) values ($1, $2, $3)',
  /** Then the consent: the guard copies everything else from the granted one; a repeated one is a no-op. */
  withdrawConsent:
    "insert into public.consents (id, org_id, invitation_id, event) values ($1, $2, $3, 'withdrawn')",
  /** The status page's facts (private.cand_status, DEFINER, portal tokens only; B-29). */
  status:
    'select test_title, invitation_status::text as invitation_status, consent_language, session_state, to_char(submitted_at at time zone \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\') as submitted_at, receipt_ref, to_char(report_release_due_at at time zone \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\') as report_release_due_at, extra_time_status, extra_time_requested_pct, extra_time_granted_pct, to_char(extra_time_decision_due_at at time zone \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\') as extra_time_decision_due_at, withdrawal_status, to_char(withdrawal_requested_at at time zone \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\') as withdrawal_requested_at, start_photo_stored, voice_answers, support_email, support_whatsapp from private.cand_status()',
});
