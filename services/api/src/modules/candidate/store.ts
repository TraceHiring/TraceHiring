// The candidate path's reads and writes as trace_api (spec §3.3 trace_api column, §3.4, §4.1). Each statement is
// constant text with bound parameters and names the org itself (`org_id = $1`) on top of RLS (`api_org_id()`),
// except `testTitle`: `private.api_test_title` is bound only by `api_org_id()`, so it must run inside `inOrg` (an
// unset binding returns no title; M1-l).
// Status moves are conditional updates, so a lost race changes nothing; the invitations guard trigger is the
// database's own check of every move (L-1, L-12, L-17, L-31, L-32).
//
// M2 (specs/m2-scheduling-invites.md R5-47, R5-63, R5-66 a, b, d; §3.3): the window, recipient, portal-slot and
// self-reschedule reads go through the trace_api DEFINER functions, each bound to private.api_org_id(), so every one
// of them runs inside `withOrg` only. A drive row has no contact_email (null, R5-17); its recipient is the ciphertext
// of private.invitation_recipient_ct, decrypted in api memory only. A guard refusal of private.self_reschedule leaves
// this file as a GuardRefusal carrying the constant guard text (never logged or returned; service.ts maps it).
//
// M3a (A-17, AT-M3a-20): the age answer, the consent and the session id are written by the candidate gateway as
// trace_candidate (modules/candidate-gateway); this store has no statement for them (store.test.ts).
import type { ExtraTimePct, ExtraTimeStatus, SupportContact } from '@trace/shared/contracts/m3b';
import { sqlOrgKeys } from '../candidates/org-keys.js';
import type { ApiDb, SqlTx } from './api-db.js';

export type InvitationStatus =
  | 'created'
  | 'sent'
  | 'otp_verified'
  | 'started'
  | 'submitted'
  | 'expired'
  | 'revoked'
  | 'blocked_age'
  | 'withdrawn';

export interface ResolvedInvitation {
  orgId: string;
  id: string;
  status: InvitationStatus;
  candidateId: string;
  sessionId: string | null;
  testVersionId: string;
  expiresAt: string;
  /** M2: the drive, or null for a D1 row. */
  driveId: string | null;
}

export interface InvitationRow {
  id: string;
  orgId: string;
  status: InvitationStatus;
  candidateId: string;
  sessionId: string | null;
  startedAt: string | null;
  testVersionId: string;
  candidateLabel: string;
  /** D1 rows only (`@example.test`); null for a drive row (R5-17). */
  contactEmail: string | null;
  adultConfirmedByInviter: boolean | null;
  adultSelfDeclared: boolean | null;
  expiresAt: string;
  /** M2: the drive, or null for a D1 row. */
  driveId: string | null;
  /** M2 (R5-5, R5-66 a): the longest a grant of this row can live; null until the session id is set. */
  sessionGrantExp: string | null;
}

/** private.invitation_window (R5-66 d, Wave 2 lead part): a drive row's window and reschedule facts, ISO strings. */
export interface InvitationWindow {
  mode: 'open_window' | 'scheduled';
  /** Start window from (scheduled: slot start; open window: opens_at). */
  nb: string;
  /** Start window until (scheduled: slot start + window; open window: drive end). */
  na: string;
  lobbyOpensAt: string;
  driveEnd: string;
  driveStatus: 'draft' | 'scheduled' | 'closed' | 'cancelled';
  deadlineAt: string;
  selfRescheduleAllowed: boolean;
  selfReschedulesUsed: number;
}

/** A drive row's recipient ciphertext (private.invitation_recipient_ct, R5-47). */
export interface RecipientCiphertext {
  emailCt: string;
  keyVersion: number;
}

/** One stored org key (public.org_keys). */
export interface StoredOrgKey {
  purpose: 'contacts' | 'bidx';
  keyVersion: number;
  kmsKeyRef: string;
  wrappedDek: string;
}

/** One slot the portal may offer (private.portal_slots): availability only, never a count (E25, rule 5). */
export interface PortalSlotRow {
  slotId: string;
  startsAt: string;
  available: boolean;
}

/** A `TRACE_GUARD:` refusal of a trace_api DEFINER function: the guard text after the prefix, never shown. */
export class GuardRefusal extends Error {
  readonly guard: string;
  constructor(guard: string) {
    super('guard_refusal');
    this.name = 'GuardRefusal';
    this.guard = guard;
  }
}

export interface TestVersionRow {
  id: string;
  status: 'draft' | 'published' | 'retired';
  totalTimeSeconds: number;
  rulesetVersionId: string | null;
  noticeVersionId: string | null;
  contentSha256: string | null;
}

export interface NoticeRow {
  id: string;
  bodyTemplate: string;
}

export interface ConsentRow {
  id: string;
}

/** M3b (B-11): the invitation's extra-time request; `grantedPct` is null while it is pending. */
export interface ExtraTimeRow {
  choice: 'auto' | 'ask' | 'start_now';
  status: ExtraTimeStatus;
  requestedPct: ExtraTimePct;
  grantedPct: number | null;
}

/** The statements available inside one trace_api transaction for one org. */
export interface OrgStore {
  invitation(id: string): Promise<InvitationRow | null>;
  /**
   * M3b (D2-DB-1): the same read under the row's lock until COMMIT, so a withdrawal, a revoke or an extra-time request is
   * either seen by what follows or waits. `no key update`, as the candidate's writes take it, never `share`: two grants at
   * once would deadlock on the upgrade.
   */
  lockedInvitation(id: string): Promise<InvitationRow | null>;
  testVersion(id: string): Promise<TestVersionRow | null>;
  /** The name of the version's test (the invite page title), or null when the org has no such version. */
  testTitle(testVersionId: string): Promise<string | null>;
  notice(id: string): Promise<NoticeRow | null>;
  consent(invitationId: string): Promise<ConsentRow | null>;
  /** M3b (D2-SEC-1): whether the candidate withdrew, at any stage; the consent follows its request in one transaction. */
  withdrawn(invitationId: string): Promise<boolean>;
  /** Moves the status to `to` if it is currently one of `from`; returns whether a row changed. */
  moveStatus(
    id: string,
    from: readonly InvitationStatus[],
    to: 'sent' | 'otp_verified',
  ): Promise<boolean>;
  /** otp_verified -> started with the DO's start time; returns the stored start time, or null if nothing moved. */
  markStarted(id: string, sessionId: string, startedAt: string): Promise<string | null>;
  /**
   * Lazy expiry before start: a row without a session id, or a drive row whose grant passed and that has no sessions
   * row (R3-3, R4-4, R5-48; D1 rows keep L-32); returns whether a row changed.
   */
  markExpired(id: string): Promise<boolean>;
  /**
   * M2 (R5-66 a, b): moves a drive row's `session_grant_exp` forward to `exp` in the grant's transaction, only for
   * `otp_verified|started` with a session id (never for `submitted`); returns whether a row changed.
   */
  moveGrantExp(id: string, exp: string): Promise<boolean>;
  /** M2: private.invitation_window, or null for a D1 row (or a row of another org). */
  window(id: string): Promise<InvitationWindow | null>;
  /** M2: private.invitation_recipient_ct, or null for a D1 row. */
  recipient(id: string): Promise<RecipientCiphertext | null>;
  /** M2: one org key by purpose and version (null when absent). */
  orgKey(purpose: 'contacts' | 'bidx', keyVersion: number): Promise<StoredOrgKey | null>;
  /** M3b B-10: the org's newest key of the purpose that is not retired (null when absent). */
  latestOrgKey(purpose: 'contacts' | 'bidx'): Promise<StoredOrgKey | null>;
  /** M3b B-10: a first key of the org, `on conflict do nothing` (M2 R2-15). */
  insertOrgKey(key: StoredOrgKey): Promise<void>;
  /** M3b B-11: the one extra-time request of the invitation, or null. */
  extraTime(invitationId: string): Promise<ExtraTimeRow | null>;
  /** M3b W0-21: the employer's help contact (null when the org has no policy row; private.seed_org makes one). */
  support(): Promise<SupportContact | null>;
  /**
   * M3b B-11: private.reschedule_for_extra_time in a savepoint, so a GuardRefusal leaves the transaction usable; anything
   * else is rethrown (40P01 included).
   */
  extraTimeReschedule(id: string, toSlotId: string): Promise<void>;
  /** M2: private.portal_slots (future open slots of the drive, other than the current one), at most 500. */
  portalSlots(id: string): Promise<PortalSlotRow[]>;
  /** M2: private.self_reschedule; throws GuardRefusal for a guard text, rethrows anything else (40P01 included). */
  selfReschedule(id: string, toSlotId: string): Promise<void>;
}

export interface CandidateStore {
  /** The cross-org token-hash lookup (org unset). */
  resolveByHash(hash: string): Promise<ResolvedInvitation | null>;
  withOrg<T>(orgId: string, fn: (store: OrgStore) => Promise<T>): Promise<T>;
}

/** The most slots one portal page lists (PortalSlotsRes `.max(500)`). */
export const PORTAL_SLOT_LIMIT = 500;

// Timestamps leave Postgres as UTC ISO strings with milliseconds and `Z` (the candidate contracts' z.iso.datetime()).
const iso = (col: string) => `to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

const INVITATION = `select id, org_id, status::text as status, candidate_id, session_id, ${iso('started_at')} as started_at, test_version_id, candidate_label, contact_email, adult_confirmed_by_inviter, adult_self_declared, ${iso('expires_at')} as expires_at, drive_id, ${iso('session_grant_exp')} as session_grant_exp from public.invitations where org_id = $1 and id = $2`;

export const SQL = {
  resolve: `select org_id, id, status::text as status, candidate_id, session_id, test_version_id, ${iso('expires_at')} as expires_at, drive_id from private.resolve_invitation_by_hash($1)`,
  invitation: INVITATION,
  lockedInvitation: `${INVITATION} for no key update`,
  testVersion:
    'select id, status::text as status, total_time_seconds, ruleset_version_id, notice_version_id, content_sha256 from public.test_versions where org_id = $1 and id = $2',
  // Fix round 1 #8: the invite page title is the test's name, never read from the package. trace_api holds no SELECT
  // on public.tests (D1 pin); migration M1-l's definer function returns the name, bound to private.api_org_id().
  testTitle: 'select private.api_test_title($1::uuid) as name',
  notice: 'select id, body_template from public.notice_versions where org_id = $1 and id = $2',
  consent:
    "select id from public.consents where org_id = $1 and invitation_id = $2 and event = 'granted'",
  withdrawn:
    "select id from public.consents where org_id = $1 and invitation_id = $2 and event = 'withdrawn'",
  moveStatus:
    'update public.invitations set status = $3::public.invitation_status where org_id = $1 and id = $2 and status::text = any ($4::text[]) returning id',
  markStarted: `update public.invitations set status = 'started', started_at = $4::text::timestamptz where org_id = $1 and id = $2 and session_id = $3::uuid and status = 'otp_verified' returning ${iso('started_at')} as started_at`,
  // M2-REV-10 (R3-3, R4-4, R5-48): a drive row with a session id expires once its grant passed; the guard still refuses
  // it while a sessions row exists (42501, mapped to "not expired" by markExpired below). D1 rows keep L-32.
  markExpired:
    "update public.invitations set status = 'expired' where org_id = $1 and id = $2 and (session_id is null or (drive_id is not null and session_grant_exp < now())) and status in ('created', 'sent', 'otp_verified') returning id",
  moveGrantExp:
    "update public.invitations set session_grant_exp = $3::text::timestamptz where org_id = $1 and id = $2 and drive_id is not null and session_id is not null and status in ('otp_verified', 'started') and (session_grant_exp is null or session_grant_exp < $3::text::timestamptz) returning id",
  window: `select mode::text as mode, ${iso('nb')} as nb, ${iso('na')} as na, ${iso('lobby_opens_at')} as lobby_opens_at, ${iso('drive_end')} as drive_end, drive_status::text as drive_status, ${iso('deadline_at')} as deadline_at, self_reschedule_allowed, self_reschedules_used from private.invitation_window($1::uuid)`,
  recipient: 'select email_ct, key_version from private.invitation_recipient_ct($1::uuid)',
  orgKey:
    'select purpose, key_version, kms_key_ref, wrapped_dek from public.org_keys where org_id = $1 and purpose = $2 and key_version = $3',
  // DB-B2-7: the cap is in the statement (the function already orders by starts_at, id), so a drive with many future
  // slots is never read whole.
  portalSlots: `select slot_id, ${iso('starts_at')} as starts_at, available from private.portal_slots($1::uuid, $2::uuid) limit ${String(PORTAL_SLOT_LIMIT)}`,
  selfReschedule: 'select private.self_reschedule($1::uuid, $2::uuid, $3::uuid) as slot_id',
  extraTime:
    'select choice, status, requested_pct, granted_pct from public.extra_time_requests where org_id = $1 and invitation_id = $2',
  support:
    'select support_email as email, support_whatsapp as whatsapp from public.org_policies where org_id = $1',
  extraTimeReschedule:
    'select private.reschedule_for_extra_time($1::uuid, $2::uuid, $3::uuid) as slot_id',
} as const;

interface RawInvitation {
  id: string;
  org_id: string;
  status: InvitationStatus;
  candidate_id: string;
  session_id: string | null;
  started_at: string | null;
  test_version_id: string;
  candidate_label: string;
  contact_email: string | null;
  adult_confirmed_by_inviter: boolean | null;
  adult_self_declared: boolean | null;
  expires_at: string;
  drive_id: string | null;
  session_grant_exp: string | null;
}

const invitationOf = (r: RawInvitation): InvitationRow => ({
  id: r.id,
  orgId: r.org_id,
  status: r.status,
  candidateId: r.candidate_id,
  sessionId: r.session_id,
  startedAt: r.started_at,
  testVersionId: r.test_version_id,
  candidateLabel: r.candidate_label,
  contactEmail: r.contact_email,
  adultConfirmedByInviter: r.adult_confirmed_by_inviter,
  adultSelfDeclared: r.adult_self_declared,
  expiresAt: r.expires_at,
  driveId: r.drive_id,
  sessionGrantExp: r.session_grant_exp,
});

interface RawWindow {
  mode: InvitationWindow['mode'];
  nb: string | null;
  na: string | null;
  lobby_opens_at: string | null;
  drive_end: string | null;
  drive_status: InvitationWindow['driveStatus'];
  deadline_at: string;
  self_reschedule_allowed: boolean;
  self_reschedules_used: number;
}

const GUARD_PREFIX = 'TRACE_GUARD: ';
/** invitations_guard's refusal while a session grant is live (R4-4): unexpired grant or an existing sessions row. */
const LIVE_GRANT_GUARD = `${GUARD_PREFIX}a live session grant blocks this change`;

/** A postgres.js error's SQLSTATE and message, read structurally (never logged). */
export const pgError = (err: unknown): { code: string | null; message: string } => {
  const e = err as { code?: unknown; message?: unknown } | null;
  return {
    code: typeof e?.code === 'string' ? e.code : null,
    message: typeof e?.message === 'string' ? e.message : '',
  };
};

/** A text[] literal for ids and enum labels only (each matches [a-z_]+); never user text. */
const textArray = (values: readonly string[]): string => {
  for (const v of values) if (!/^[a-z_]{1,32}$/.test(v)) throw new Error('bad_array_value');
  return `{${values.join(',')}}`;
};

/** Runs a move whose refusals are guard texts: each becomes a GuardRefusal, anything else is rethrown. */
const guardedMove = async (move: () => Promise<unknown>): Promise<void> => {
  try {
    await move();
  } catch (err) {
    const { code, message } = pgError(err);
    if (code === '42501' && message.startsWith(GUARD_PREFIX)) {
      throw new GuardRefusal(message.slice(GUARD_PREFIX.length));
    }
    throw err;
  }
};

const orgStore = (tx: SqlTx, orgId: string): OrgStore => ({
  async invitation(id) {
    const [r] = await tx.query<RawInvitation>(SQL.invitation, [orgId, id]);
    return r === undefined ? null : invitationOf(r);
  },
  async lockedInvitation(id) {
    const [r] = await tx.query<RawInvitation>(SQL.lockedInvitation, [orgId, id]);
    return r === undefined ? null : invitationOf(r);
  },
  async testVersion(id) {
    const [r] = await tx.query<{
      id: string;
      status: TestVersionRow['status'];
      total_time_seconds: number;
      ruleset_version_id: string | null;
      notice_version_id: string | null;
      content_sha256: string | null;
    }>(SQL.testVersion, [orgId, id]);
    if (r === undefined) return null;
    return {
      id: r.id,
      status: r.status,
      totalTimeSeconds: Number(r.total_time_seconds),
      rulesetVersionId: r.ruleset_version_id,
      noticeVersionId: r.notice_version_id,
      contentSha256: r.content_sha256,
    };
  },
  async testTitle(testVersionId) {
    const [r] = await tx.query<{ name: string | null }>(SQL.testTitle, [testVersionId]);
    return r?.name ?? null;
  },
  async notice(id) {
    const [r] = await tx.query<{ id: string; body_template: string }>(SQL.notice, [orgId, id]);
    return r === undefined ? null : { id: r.id, bodyTemplate: r.body_template };
  },
  async consent(invitationId) {
    const [r] = await tx.query<{ id: string }>(SQL.consent, [orgId, invitationId]);
    return r === undefined ? null : { id: r.id };
  },
  async withdrawn(invitationId) {
    return (await tx.query(SQL.withdrawn, [orgId, invitationId])).length > 0;
  },
  async moveStatus(id, from, to) {
    const rows = await tx.query(SQL.moveStatus, [orgId, id, to, textArray(from)]);
    return rows.length === 1;
  },
  async markStarted(id, sessionId, startedAt) {
    const [r] = await tx.query<{ started_at: string }>(SQL.markStarted, [
      orgId,
      id,
      sessionId,
      startedAt,
    ]);
    return r === undefined ? null : r.started_at;
  },
  async markExpired(id) {
    // The guard refuses a drive row whose sessions row exists, which trace_api cannot read; that refusal means "not
    // expired". It runs in a savepoint so the refusal neither aborts the request's transaction nor becomes a 500.
    if (tx.savepoint === undefined) throw new Error('savepoint_required');
    try {
      return await tx.savepoint(
        async (sp) => (await sp.query(SQL.markExpired, [orgId, id])).length === 1,
      );
    } catch (err) {
      const { code, message } = pgError(err);
      if (code === '42501' && message === LIVE_GRANT_GUARD) return false;
      throw err;
    }
  },
  async moveGrantExp(id, exp) {
    const rows = await tx.query(SQL.moveGrantExp, [orgId, id, exp]);
    return rows.length === 1;
  },
  async window(id) {
    const [r] = await tx.query<RawWindow>(SQL.window, [id]);
    if (r === undefined || r.nb === null || r.na === null || r.lobby_opens_at === null) return null;
    if (r.drive_end === null) return null;
    return {
      mode: r.mode,
      nb: r.nb,
      na: r.na,
      lobbyOpensAt: r.lobby_opens_at,
      driveEnd: r.drive_end,
      driveStatus: r.drive_status,
      deadlineAt: r.deadline_at,
      selfRescheduleAllowed: r.self_reschedule_allowed,
      selfReschedulesUsed: Number(r.self_reschedules_used),
    };
  },
  async recipient(id) {
    const [r] = await tx.query<{ email_ct: string; key_version: number }>(SQL.recipient, [id]);
    return r === undefined ? null : { emailCt: r.email_ct, keyVersion: Number(r.key_version) };
  },
  async orgKey(purpose, keyVersion) {
    const [r] = await tx.query<{
      purpose: StoredOrgKey['purpose'];
      key_version: number;
      kms_key_ref: string;
      wrapped_dek: string;
    }>(SQL.orgKey, [orgId, purpose, keyVersion]);
    return r === undefined
      ? null
      : {
          purpose: r.purpose,
          keyVersion: Number(r.key_version),
          kmsKeyRef: r.kms_key_ref,
          wrappedDek: r.wrapped_dek,
        };
  },
  async portalSlots(id) {
    const rows = await tx.query<{ slot_id: string; starts_at: string; available: boolean }>(
      SQL.portalSlots,
      [orgId, id],
    );
    return rows.map((r) => ({ slotId: r.slot_id, startsAt: r.starts_at, available: r.available }));
  },
  selfReschedule: (id, toSlotId) =>
    guardedMove(() => tx.query(SQL.selfReschedule, [orgId, id, toSlotId])),
  latestOrgKey: (purpose) => sqlOrgKeys(tx, orgId).latestOrgKey(purpose),
  insertOrgKey: (key) => sqlOrgKeys(tx, orgId).insertOrgKey(key),
  async extraTime(invitationId) {
    const [r] = await tx.query<{
      choice: ExtraTimeRow['choice'];
      status: ExtraTimeStatus;
      requested_pct: ExtraTimePct;
      granted_pct: number | null;
    }>(SQL.extraTime, [orgId, invitationId]);
    return r === undefined
      ? null
      : {
          choice: r.choice,
          status: r.status,
          requestedPct: r.requested_pct,
          grantedPct: r.granted_pct,
        };
  },
  async support() {
    return (await tx.query<SupportContact>(SQL.support, [orgId]))[0] ?? null;
  },
  async extraTimeReschedule(id, toSlotId) {
    if (tx.savepoint === undefined) throw new Error('savepoint_required');
    const { savepoint } = tx;
    await guardedMove(() =>
      savepoint((sp) => sp.query(SQL.extraTimeReschedule, [orgId, id, toSlotId])),
    );
  },
});

export const createSqlCandidateStore = (db: ApiDb): CandidateStore => ({
  async resolveByHash(hash) {
    return db.withOrg(null, async (tx) => {
      const [r] = await tx.query<{
        org_id: string;
        id: string;
        status: InvitationStatus;
        candidate_id: string;
        session_id: string | null;
        test_version_id: string;
        expires_at: string;
        drive_id: string | null;
      }>(SQL.resolve, [hash]);
      if (r === undefined) return null;
      return {
        orgId: r.org_id,
        id: r.id,
        status: r.status,
        candidateId: r.candidate_id,
        sessionId: r.session_id,
        testVersionId: r.test_version_id,
        expiresAt: r.expires_at,
        driveId: r.drive_id,
      };
    });
  },
  withOrg: (orgId, fn) => db.withOrg(orgId, (tx) => fn(orgStore(tx, orgId))),
});
