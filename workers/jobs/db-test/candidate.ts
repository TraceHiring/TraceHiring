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
  /**
   * M3b: asks for this much extra time at the rules step. The org's policy approves up to 25 percent at once; for more,
   * `approver` (a member who may decide) says yes.
   */
  extraTimePct?: number;
  approver?: string;
}

/**
 * Runs fn as trace_candidate on the operator connection. No login role holds trace_candidate (MT-14, MT-16), so the
 * operator grants itself SET on it and revokes it again in the same transaction: nothing is ever visible outside it.
 */
export const asCandidate = async (
  h: Harness,
  invitation: string,
  fn: (tx: SqlTx) => Promise<void>,
  typ: 'lobby' | 'portal' = 'lobby',
): Promise<void> => {
  await h.admin.begin(async (t) => {
    const tx = sqlTxOf(t);
    await tx.query('grant trace_candidate to current_user with inherit false, set true');
    await tx.query(
      "select set_config('request.jwt.claims', jsonb_build_object('sub', i.candidate_id, 'org_id', i.org_id, " +
        "'invitation_id', i.id, 'candidate_id', i.candidate_id, 'typ', $2::text)::text, true) " +
        'from public.invitations as i where i.id = $1::uuid',
      [invitation, typ],
    );
    await tx.query('set local role trace_candidate');
    await fn(tx);
    await tx.query('set local role none');
    await tx.query('revoke trace_candidate from current_user granted by current_user');
  });
};

/** A member approves the pending request of an invitation, as PostgREST runs it for the recruiter app. */
const approveExtraTime = async (h: Harness, invitation: string, member: string): Promise<void> => {
  await h.admin.begin(async (t) => {
    await t.unsafe("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: member, role: 'authenticated', aal: 'aal2' }),
    ]);
    await t.unsafe('set local role authenticated');
    const rows = await t.unsafe(
      "update public.extra_time_requests set status = 'approved' where invitation_id = $1::uuid returning id",
      [invitation],
    );
    if (rows.length !== 1) throw new Error('db-test: the request was not approved');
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
  const { extraTimePct } = s;
  if (extraTimePct !== undefined) {
    await asCandidate(h, s.invitation, async (tx) => {
      await tx.query(
        'insert into public.extra_time_requests (org_id, invitation_id, requested_pct, choice) ' +
          'values ($1::uuid, $2::uuid, $3::int, $4)',
        [s.org, s.invitation, extraTimePct, extraTimePct > 25 ? 'ask' : 'auto'],
      );
    });
    if (s.approver !== undefined) await approveExtraTime(h, s.invitation, s.approver);
  }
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

/** The candidate withdraws as the gateway writes it (§3.6): the request, then the consent, under the token's claims. */
export const withdrawAsCandidate = (
  h: Harness,
  org: string,
  invitation: string,
  typ: 'lobby' | 'portal',
): Promise<void> =>
  asCandidate(
    h,
    invitation,
    async (tx) => {
      await tx.query(
        'insert into public.withdrawal_requests (org_id, invitation_id) values ($1::uuid, $2::uuid)',
        [org, invitation],
      );
      await tx.query(
        "insert into public.consents (org_id, invitation_id, event) values ($1::uuid, $2::uuid, 'withdrawn')",
        [org, invitation],
      );
    },
    typ,
  );

/**
 * Sets an invitation expired or revoked on the operator path. The api does both only for a drive row whose grant is over,
 * which takes hours of real time, so the guard is off for this one statement, inside its own transaction.
 */
export const closeInvitation = async (
  h: Harness,
  invitation: string,
  status: 'expired' | 'revoked',
): Promise<void> => {
  await h.admin.begin(async (t) => {
    await t.unsafe("set local lock_timeout = '5s'");
    await t.unsafe('alter table public.invitations disable trigger invitations_guard');
    await t.unsafe(
      'update public.invitations set status = $2::text::public.invitation_status where id = $1::uuid',
      [invitation, status],
    );
    await t.unsafe('alter table public.invitations enable always trigger invitations_guard');
  });
};
