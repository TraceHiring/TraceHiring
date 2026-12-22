// The candidate's own writes for the real-database fixtures (B-30, DB-12; the twin of the pgTAP helper): since M3b
// trace_api may not write the age answer, the consent or the session id, so a fixture writes them as the candidate
// gateway does, as trace_candidate under the claims of that invitation, and the consent mints the session id.
import type { SqlTx } from '@trace/shared/jobs';
import { sqlTxOf, type Harness } from './harness.js';

export interface CandidateStart {
  org: string;
  invitation: string;
  consent: string;
  testVersion: string;
  ruleset: string;
  notice: string;
  renderedSha256: string;
  /** The DO's start time; null stops at `otp_verified` with the session id minted. */
  startedAt: string | null;
}

/**
 * Runs fn as trace_candidate on the operator connection. No login role holds trace_candidate (MT-14, MT-16), so the
 * operator grants itself SET on it and revokes it again in the same transaction: nothing is ever visible outside it.
 */
const asCandidate = async (
  h: Harness,
  invitation: string,
  fn: (tx: SqlTx) => Promise<void>,
): Promise<void> => {
  await h.admin.begin(async (t) => {
    const tx = sqlTxOf(t);
    await tx.query('grant trace_candidate to current_user with inherit false, set true');
    await tx.query(
      "select set_config('request.jwt.claims', jsonb_build_object('sub', i.candidate_id, 'org_id', i.org_id, " +
        "'invitation_id', i.id, 'candidate_id', i.candidate_id, 'typ', 'lobby')::text, true) " +
        'from public.invitations as i where i.id = $1::uuid',
      [invitation],
    );
    await tx.query('set local role trace_candidate');
    await fn(tx);
    await tx.query('set local role none');
    await tx.query('revoke trace_candidate from current_user granted by current_user');
  });
};

/** Brings a `created` invitation to `started` on the real roles; returns the session id the consent minted. */
export const startAsCandidate = async (h: Harness, s: CandidateStart): Promise<string> => {
  await h.stage('trace_api', s.org, async (tx) => {
    for (const status of ['sent', 'otp_verified']) {
      await tx.query(
        'update public.invitations set status = $2::public.invitation_status where id = $1::uuid',
        [s.invitation, status],
      );
    }
  });
  await asCandidate(h, s.invitation, async (tx) => {
    await tx.query('update public.invitations set adult_self_declared = true where id = $1::uuid', [
      s.invitation,
    ]);
    await tx.query(
      'insert into public.consents (id, org_id, invitation_id, test_version_id, ruleset_version_id, notice_version_id, ' +
        "rendered_sha256, language, event) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7, 'en', 'granted')",
      [s.consent, s.org, s.invitation, s.testVersion, s.ruleset, s.notice, s.renderedSha256],
    );
  });
  const rows = await h.admin.unsafe<{ session: string | null }[]>(
    'select session_id::text as session from public.invitations where id = $1::uuid',
    [s.invitation],
  );
  const session = rows[0]?.session ?? null;
  if (session === null) throw new Error('db-test: the consent minted no session id');
  if (s.startedAt !== null) {
    const startedAt = s.startedAt;
    await h.stage('trace_api', s.org, async (tx) => {
      await tx.query(
        "update public.invitations set status = 'started', started_at = $2::timestamptz where id = $1::uuid",
        [s.invitation, startedAt],
      );
    });
  }
  return session;
};
