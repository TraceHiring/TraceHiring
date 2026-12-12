// SQL of the mirror stage (spec d1 §5.1 row `mirror`, §3.2, §3.4, §10-DB), run as trace_worker inside the one
// transaction the consumer opens. Only public session rows: sessions, session_items, responses, media_objects, one
// reports row (both card ids null), invitation -> submitted after the sessions row exists, and the session_mirror
// key. No consent, signal or result is written. Constant SQL, bound parameters, jsonb as `$n::text::jsonb` (a text
// parameter: postgres.js would otherwise JSON-encode a string bound to an inferred jsonb parameter a second time).
//
// The invitation row is locked first (FOR UPDATE), as private.mirror_session does, so two connections mirroring the
// same message serialise: the second waits, then (READ COMMITTED) finds the committed key and stops. A replay therefore
// never reaches these inserts: the key check under the invitation lock returns first, and the whole stage is one
// transaction, so no row exists without its key. The D1 inserts keep ON CONFLICT DO NOTHING followed by a re-read as
// defence in depth. Package v2 session_items are different: in Postgres the session_items guard (BEFORE INSERT) runs
// before ON CONFLICT is resolved, so a replayed pool row of a full draw raises 42501 ("the section's draw is full")
// rather than being skipped; a partial replay fails at the guard and nothing commits.
//
// M3a (spec m3a §3.7, §4.2, DB-5, DB-6, DB2-4): a progress mirror may have stored the sessions row before the final
// arrives, so the row is written conditionally by both: INSERT ... ON CONFLICT (id) DO NOTHING, else an UPDATE that
// carries a higher mirror_seq and names the states it may leave (progress: any state but a final one, a suspended row
// only to suspended; final: only in_progress). Zero rows updated is a lower seq, a lost race or a final row: the caller decides what that means.
// connectivity_policy is set once on INSERT and never updated (sessions_guard refuses a change). Each outage of the
// authority block becomes one session_disconnects row (seq = index + 1; seconds computed here as the CHECK's floor;
// workspace, test and label copied or defaulted by the database), ON CONFLICT DO NOTHING.
import type { SessionAuthorityMirror } from '@trace/shared/contracts/candidate';
import type { SqlTx } from '@trace/shared/jobs';
import type { SessionItemInsert } from './draws.js';
import type { LayoutItem, LayoutSection } from '../quality/layout.js';

// The columns a later mirror moves (never the pins, the start, the receipt or connectivity_policy: sessions_guard
// refuses a change). $6 is the message's mirror_seq: the row moves only forward.
const UPDATE_SESSION =
  'update public.sessions set state = $3, submit_kind = $4, submitted_at = $5::text::timestamptz, ' +
  'mirror_seq = $6::int, server_deadline_at = $7::text::timestamptz, credited_seconds = $8::int, ' +
  'credited_resumes = $9::int, stream_count = $10::int, outage_count = $11::int, outage_seconds_total = $12::int, ' +
  'chain_head = $13, chain_length = $14::int, last_event_seq = $15::bigint, ' +
  'suspended_at = $16::text::timestamptz, relogin_count = $17::int, outages_near_threshold = $18::int, ' +
  'paused_edit_refusals = $19::int, nonce_mismatches = $20::int, clock_regressions = $21::int ' +
  'where org_id = $1::uuid and id = $2::uuid and mirror_seq < $6::int';

export const SQL = {
  lockInvitation:
    'select status::text as status, session_id::text as session_id, adult_confirmed_by_inviter, ' +
    'adult_self_declared from public.invitations where org_id = $1::uuid and id = $2::uuid for update',
  keyExists:
    "select 1 as one from public.idempotency_keys where org_id = $1::uuid and scope = 'session_mirror' and key = $2",
  consent:
    'select 1 as one from public.consents where org_id = $1::uuid and id = $2::uuid and invitation_id = $3::uuid ' +
    'and ruleset_version_id = $4::uuid',
  // Migration M1-i (spec m1 R5-62 b): the pinned version's layout, column-level grants only (no names, stems,
  // options, keys or weights), bound to the job org. Sections in `position` order with their draw count; the items
  // placed inline in a section of the version.
  layoutSections:
    'select id::text as id, draw_count::int as draw_count from public.sections ' +
    'where org_id = $1::uuid and test_version_id = $2::uuid order by position',
  layoutItems:
    'select id::text as id, section_id::text as section_id from public.item_versions ' +
    'where org_id = $1::uuid and test_version_id = $2::uuid and section_id is not null',
  insertSession:
    'insert into public.sessions (id, org_id, test_version_id, ruleset_version_id, invitation_id, consent_id, state, ' +
    'submit_kind, adult_confirmed_at_start, started_at, server_deadline_at, submitted_at, mirror_seq, receipt_ref, ' +
    'connectivity_policy, credited_seconds, credited_resumes, stream_count, outage_count, outage_seconds_total, ' +
    'chain_head, chain_length, last_event_seq, suspended_at, relogin_count, outages_near_threshold, ' +
    'paused_edit_refusals, nonce_mismatches, clock_regressions) ' +
    'values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7, $8, true, $9::text::timestamptz, ' +
    '$10::text::timestamptz, $11::text::timestamptz, $12::int, $13, $14, $15::int, $16::int, $17::int, $18::int, ' +
    '$19::int, $20, $21::int, $22::bigint, $23::text::timestamptz, $24::int, $25::int, $26::int, $27::int, $28::int) ' +
    'on conflict (id) do nothing returning id::text as id',
  // A suspended row moves only to suspended (a tail mirror); a higher-seq in_progress message updates zero rows (a
  // no-op) instead of tripping the guard's "a suspended session stays suspended" (42501). $3 is the new state.
  updateSessionProgress:
    UPDATE_SESSION +
    " and state not in ('submitted', 'auto_submitted') " +
    "and (state <> 'suspended_awaiting_reschedule' or $3::text = 'suspended_awaiting_reschedule') " +
    'returning id::text as id',
  updateSessionFinal: UPDATE_SESSION + " and state = 'in_progress' returning id::text as id",
  // The pins, start, receipt and policy too: sessions_guard never changes them, so a stored row that differs from the
  // message is another session's history (started_ms: epoch milliseconds, exact for a millisecond timestamp).
  session:
    'select id::text as id, invitation_id::text as invitation_id, mirror_seq::int as mirror_seq, state, ' +
    'test_version_id::text as test_version_id, ruleset_version_id::text as ruleset_version_id, ' +
    'consent_id::text as consent_id, (extract(epoch from started_at) * 1000)::float8 as started_ms, receipt_ref, ' +
    'connectivity_policy from public.sessions where org_id = $1::uuid and id = $2::uuid',
  // M3a DB-6: the outages of the authority block; the guard copies workspace_id and test_id, label is its default.
  insertDisconnects:
    'insert into public.session_disconnects (org_id, session_id, seq, started_at, ended_at, seconds, credited, ' +
    'ended_by) select $1::uuid, $2::uuid, x.seq, x.started_at, x.ended_at, ' +
    'floor(extract(epoch from x.ended_at - x.started_at))::int, x.credited, x.ended_by ' +
    'from jsonb_to_recordset($3::text::jsonb) as x(seq int, started_at timestamptz, ended_at timestamptz, ' +
    'credited boolean, ended_by text) on conflict do nothing',
  insertItems:
    'insert into public.session_items (org_id, session_id, item_version_id, position, served_at, nonce_sha256) ' +
    'select $1::uuid, $2::uuid, x.item_version_id, x.position, x.served_at, x.nonce_sha256 ' +
    'from jsonb_to_recordset($3::text::jsonb) ' +
    'as x(item_version_id uuid, position int, served_at timestamptz, nonce_sha256 text) on conflict do nothing',
  items:
    'select id::text as id, item_version_id::text as item_version_id, position::int as position ' +
    'from public.session_items where org_id = $1::uuid and session_id = $2::uuid',
  // Package v2 (spec m1 R5-19, R5-39 a, R5-42): the section, variant, option order and draw seed hash are written; a
  // drawn item never served has served_at null. One statement per session, so every row is inserted exactly once. A
  // replay never gets here (the key check under the invitation lock returns first); ON CONFLICT DO NOTHING does not
  // make a replay pass, since the guard refuses a pool row of a full draw (42501) before the conflict is seen.
  insertItemsV2:
    'insert into public.session_items (org_id, session_id, section_id, item_version_id, position, served_at, ' +
    'item_variant_id, option_order, draw_seed_sha256, nonce_sha256) select $1::uuid, $2::uuid, x.section_id, ' +
    'x.item_version_id, x.position, x.served_at, x.item_variant_id, x.option_order, x.draw_seed_sha256, ' +
    'x.nonce_sha256 from jsonb_to_recordset($3::text::jsonb) as x(section_id uuid, item_version_id uuid, ' +
    'position int, served_at timestamptz, item_variant_id uuid, option_order jsonb, draw_seed_sha256 text, ' +
    'nonce_sha256 text) on conflict do nothing',
  itemsV2:
    'select id::text as id, item_version_id::text as item_version_id, section_id::text as section_id, ' +
    'position::int as position, (served_at is not null) as served ' +
    'from public.session_items where org_id = $1::uuid and session_id = $2::uuid',
  insertResponses:
    'insert into public.responses (org_id, session_id, session_item_id, answer_kind, final_text, final_choice, ' +
    'answer_sha256, final_seq, submitted_at) select $1::uuid, $2::uuid, x.session_item_id, x.answer_kind, ' +
    'x.final_text, x.final_choice, x.answer_sha256, x.final_seq, $3::text::timestamptz from jsonb_to_recordset($4::text::jsonb) ' +
    'as x(session_item_id uuid, answer_kind text, final_text text, final_choice text, answer_sha256 text, ' +
    'final_seq int) on conflict do nothing',
  insertMedia:
    'insert into public.media_objects (org_id, session_id, kind, r2_key, sha256, bytes, mime, blurred_on_device) ' +
    "values ($1::uuid, $2::uuid, 'start_photo', $3, $4, $5::int, 'image/jpeg', true) on conflict do nothing",
  insertReport:
    'insert into public.reports (org_id, session_id) values ($1::uuid, $2::uuid) on conflict do nothing',
  submitInvitation:
    "update public.invitations set status = 'submitted' where org_id = $1::uuid and id = $2::uuid " +
    "and status <> 'submitted'",
  insertKey:
    'insert into public.idempotency_keys (org_id, scope, key, result_ref, expires_at) ' +
    "values ($1::uuid, 'session_mirror', $2, $3, $4::text::timestamptz + interval '90 days') on conflict do nothing",
} as const;

export interface InvitationLock {
  status: string;
  session_id: string | null;
  adult_confirmed_by_inviter: boolean | null;
  adult_self_declared: boolean | null;
}

export type SessionState =
  'in_progress' | 'submitted' | 'auto_submitted' | 'suspended_awaiting_reschedule';

/** The session-authority columns of a sessions row (spec m3a §4.2); the five context counters are rule 3 context. */
export interface AuthorityColumns {
  connectivityPolicy: string;
  creditedSeconds: number;
  creditedResumes: number;
  streamCount: number;
  outageCount: number;
  outageSecondsTotal: number;
  chainHead: string | null;
  chainLength: number;
  lastEventSeq: number;
  suspendedAt: string | null;
  reloginCount: number;
  outagesNearThreshold: number;
  pausedEditRefusals: number;
  nonceMismatches: number;
  clockRegressions: number;
}

/** The policy a pre-M3a message (no authority block) was run under: conn-v1, the only one. */
const LEGACY_POLICY = 'conn-v1';

/**
 * The columns of an authority block. A pre-M3a final message has none (OPEN-M3a-3): it reads as zero counters with
 * the message's own stream count and last event seq, no chain and no suspension.
 */
export const authorityColumns = (
  authority: SessionAuthorityMirror | undefined,
  legacy: { streamCount: number; lastEventSeq: number },
): AuthorityColumns =>
  authority === undefined
    ? {
        connectivityPolicy: LEGACY_POLICY,
        creditedSeconds: 0,
        creditedResumes: 0,
        streamCount: legacy.streamCount,
        outageCount: 0,
        outageSecondsTotal: 0,
        chainHead: null,
        chainLength: 0,
        lastEventSeq: legacy.lastEventSeq,
        suspendedAt: null,
        reloginCount: 0,
        outagesNearThreshold: 0,
        pausedEditRefusals: 0,
        nonceMismatches: 0,
        clockRegressions: 0,
      }
    : {
        connectivityPolicy: authority.policyId,
        creditedSeconds: authority.creditedSeconds,
        creditedResumes: authority.creditedResumes,
        streamCount: authority.streamCount,
        outageCount: authority.outageCount,
        outageSecondsTotal: authority.outageSecondsSum,
        chainHead: authority.chainHead,
        chainLength: authority.chainLength,
        lastEventSeq: authority.lastEventSeq,
        suspendedAt: authority.suspendedAt,
        reloginCount: authority.reloginCount,
        outagesNearThreshold: authority.outagesNearThreshold,
        pausedEditRefusals: authority.pausedEditRefusals,
        nonceMismatches: authority.nonceMismatches,
        clockRegressions: authority.clockRegressions,
      };

export interface SessionInsert {
  sessionId: string;
  testVersionId: string;
  rulesetVersionId: string;
  invitationId: string;
  consentId: string;
  state: SessionState;
  startedAt: string;
  deadlineAt: string;
  submittedAt: string | null;
  mirrorSeq: number;
  receiptRef: string;
  authority: AuthorityColumns;
}

export interface StoredSession {
  id: string;
  invitation_id: string;
  mirror_seq: number;
  state: string;
  test_version_id: string;
  ruleset_version_id: string;
  consent_id: string;
  started_ms: number;
  receipt_ref: string;
  connectivity_policy: string;
}

/** One outage of the authority block (its `seconds` is recomputed by the database from the two times). */
export type Outage = SessionAuthorityMirror['outages'][number];

/**
 * Whether every outage holds the session_disconnects CHECKs (spec m3a §1.8, §4.2): it ends after it starts, a credited
 * outage ended by contact, and `seconds` is the floor of its length. Checked before any write, so a malformed outage
 * is a constant code instead of a 23514 on every redelivery (the database still recomputes `seconds`).
 */
export const outagesValid = (outages: readonly Outage[]): boolean =>
  outages.every((o) => {
    const ms = Date.parse(o.to) - Date.parse(o.from);
    return (
      ms > 0 && (!o.credited || o.endedBy === 'contact') && o.seconds === Math.floor(ms / 1000)
    );
  });

export interface ServedInsert {
  item_version_id: string;
  position: number;
  served_at: string;
  nonce_sha256: string | null;
}

export interface ResponseInsert {
  session_item_id: string;
  answer_kind: 'text' | 'choice';
  final_text: string | null;
  final_choice: string | null;
  answer_sha256: string;
  final_seq: number;
}

export const lockInvitation = async (
  tx: SqlTx,
  orgId: string,
  invitationId: string,
): Promise<InvitationLock | null> =>
  (await tx.query<InvitationLock>(SQL.lockInvitation, [orgId, invitationId]))[0] ?? null;

export const keyExists = async (tx: SqlTx, orgId: string, key: string): Promise<boolean> =>
  (await tx.query(SQL.keyExists, [orgId, key])).length > 0;

export const consentExists = async (
  tx: SqlTx,
  orgId: string,
  consentId: string,
  invitationId: string,
  rulesetVersionId: string,
): Promise<boolean> =>
  (await tx.query(SQL.consent, [orgId, consentId, invitationId, rulesetVersionId])).length > 0;

/** The pinned version's layout (M1-i reads): sections in `position` order, and the inline item placements. */
export const loadLayout = async (
  tx: SqlTx,
  orgId: string,
  testVersionId: string,
): Promise<{ sections: LayoutSection[]; inline: LayoutItem[] }> => {
  const sections = await tx.query<{ id: string; draw_count: number | null }>(SQL.layoutSections, [
    orgId,
    testVersionId,
  ]);
  const inline = await tx.query<{ id: string; section_id: string }>(SQL.layoutItems, [
    orgId,
    testVersionId,
  ]);
  return {
    sections: sections.map((r) => ({ id: r.id, drawCount: r.draw_count })),
    inline: inline.map((r) => ({ itemVersionId: r.id, sectionId: r.section_id })),
  };
};

const submitKindOf = (state: SessionState): 'candidate' | 'deadline' | null =>
  state === 'submitted' ? 'candidate' : state === 'auto_submitted' ? 'deadline' : null;

/** INSERT ... ON CONFLICT (id) DO NOTHING: true when this call stored the row. */
export const insertSession = async (
  tx: SqlTx,
  orgId: string,
  s: SessionInsert,
): Promise<boolean> => {
  const a = s.authority;
  const rows = await tx.query<{ id: string }>(SQL.insertSession, [
    s.sessionId,
    orgId,
    s.testVersionId,
    s.rulesetVersionId,
    s.invitationId,
    s.consentId,
    s.state,
    submitKindOf(s.state),
    s.startedAt,
    s.deadlineAt,
    s.submittedAt,
    s.mirrorSeq,
    s.receiptRef,
    a.connectivityPolicy,
    a.creditedSeconds,
    a.creditedResumes,
    a.streamCount,
    a.outageCount,
    a.outageSecondsTotal,
    a.chainHead,
    a.chainLength,
    a.lastEventSeq,
    a.suspendedAt,
    a.reloginCount,
    a.outagesNearThreshold,
    a.pausedEditRefusals,
    a.nonceMismatches,
    a.clockRegressions,
  ]);
  return rows.length > 0;
};

/**
 * The conditional UPDATE of an existing row (higher mirror_seq only; `final` leaves only in_progress, a progress
 * mirror any state but a final one, and a suspended row only for suspended). True when it moved the row; false for a lower seq, a lost race or a row in a
 * state it may not leave.
 */
export const updateSession = async (
  tx: SqlTx,
  orgId: string,
  s: SessionInsert,
  kind: 'progress' | 'final',
): Promise<boolean> => {
  const a = s.authority;
  const rows = await tx.query<{ id: string }>(
    kind === 'final' ? SQL.updateSessionFinal : SQL.updateSessionProgress,
    [
      orgId,
      s.sessionId,
      s.state,
      submitKindOf(s.state),
      s.submittedAt,
      s.mirrorSeq,
      s.deadlineAt,
      a.creditedSeconds,
      a.creditedResumes,
      a.streamCount,
      a.outageCount,
      a.outageSecondsTotal,
      a.chainHead,
      a.chainLength,
      a.lastEventSeq,
      a.suspendedAt,
      a.reloginCount,
      a.outagesNearThreshold,
      a.pausedEditRefusals,
      a.nonceMismatches,
      a.clockRegressions,
    ],
  );
  return rows.length > 0;
};

export const readSession = async (
  tx: SqlTx,
  orgId: string,
  sessionId: string,
): Promise<StoredSession | null> =>
  (await tx.query<StoredSession>(SQL.session, [orgId, sessionId]))[0] ?? null;

/**
 * Whether a stored row carries the message's pins, start, receipt and policy (DB review: a mismatch is refused, never
 * moved forward). The invitation is compared by the callers, each with its own code.
 */
export const samePins = (row: StoredSession, s: SessionInsert): boolean =>
  row.test_version_id === s.testVersionId &&
  row.ruleset_version_id === s.rulesetVersionId &&
  row.consent_id === s.consentId &&
  Number(row.started_ms) === Date.parse(s.startedAt) &&
  row.receipt_ref === s.receiptRef &&
  row.connectivity_policy === s.authority.connectivityPolicy;

const FINAL_STATES: readonly string[] = ['submitted', 'auto_submitted'];
export const isFinalState = (state: string): boolean => FINAL_STATES.includes(state);

/**
 * The final mirror's row: inserted, or moved from in_progress by a higher seq; then the stored row must be this
 * invitation's, with the message's pins (samePins), and final (a replay whose key was lost finds its own final row and goes on; a suspended row, or one a
 * higher seq kept in_progress, is never made final here).
 */
export const upsertSession = async (tx: SqlTx, orgId: string, s: SessionInsert): Promise<void> => {
  if (!(await insertSession(tx, orgId, s))) await updateSession(tx, orgId, s, 'final');
  const row = await readSession(tx, orgId, s.sessionId);
  if (row === null) throw new Error('mirror_session_not_stored');
  if (row.invitation_id !== s.invitationId || !samePins(row, s)) {
    throw new Error('mirror_session_mismatch');
  }
  if (!isFinalState(row.state)) throw new Error('mirror_session_not_final');
};

/** The outages as session_disconnects rows, seq = index + 1 (spec m3a §1.8); a row already there is kept. */
export const insertDisconnects = async (
  tx: SqlTx,
  orgId: string,
  sessionId: string,
  outages: readonly Outage[],
): Promise<void> => {
  if (outages.length === 0) return;
  const rows = outages.map((o, i) => ({
    seq: i + 1,
    started_at: o.from,
    ended_at: o.to,
    credited: o.credited,
    ended_by: o.endedBy,
  }));
  await tx.query(SQL.insertDisconnects, [orgId, sessionId, JSON.stringify(rows)]);
};

/** Inserts the served items (once) and returns session_item ids by item version id. */
export const upsertItems = async (
  tx: SqlTx,
  orgId: string,
  sessionId: string,
  served: readonly ServedInsert[],
): Promise<Map<string, string>> => {
  if (served.length > 0) {
    await tx.query(SQL.insertItems, [orgId, sessionId, JSON.stringify(served)]);
  }
  const rows = await tx.query<{ id: string; item_version_id: string; position: number }>(
    SQL.items,
    [orgId, sessionId],
  );
  const byItem = new Map(rows.map((r) => [r.item_version_id, r.id]));
  for (const s of served)
    if (!byItem.has(s.item_version_id)) throw new Error('mirror_items_not_stored');
  return byItem;
};

/**
 * Package v2: inserts the session's rows (once) and returns session_item ids by item version id. The stored rows
 * must be exactly the ones built from the message (same section, position and served state), else nothing commits.
 * It runs only for a session without its mirror key (checked first, under the invitation lock), so it never re-reads
 * rows of an earlier delivery: a partial replay is refused by the guard (42501), never compared here.
 */
export const upsertItemsV2 = async (
  tx: SqlTx,
  orgId: string,
  sessionId: string,
  rows: readonly SessionItemInsert[],
): Promise<Map<string, string>> => {
  if (rows.length > 0) {
    await tx.query(SQL.insertItemsV2, [orgId, sessionId, JSON.stringify(rows)]);
  }
  const stored = await tx.query<{
    id: string;
    item_version_id: string;
    section_id: string;
    position: number;
    served: boolean;
  }>(SQL.itemsV2, [orgId, sessionId]);
  const byItem = new Map(stored.map((r) => [r.item_version_id, r]));
  if (stored.length !== rows.length) throw new Error('mirror_items_mismatch');
  for (const row of rows) {
    const s = byItem.get(row.item_version_id);
    if (s === undefined) throw new Error('mirror_items_not_stored');
    if (
      s.section_id !== row.section_id ||
      s.position !== row.position ||
      s.served !== (row.served_at !== null)
    ) {
      throw new Error('mirror_items_mismatch');
    }
  }
  return new Map(stored.map((r) => [r.item_version_id, r.id]));
};

export const insertResponses = async (
  tx: SqlTx,
  orgId: string,
  sessionId: string,
  submittedAt: string,
  responses: readonly ResponseInsert[],
): Promise<void> => {
  if (responses.length === 0) return;
  await tx.query(SQL.insertResponses, [orgId, sessionId, submittedAt, JSON.stringify(responses)]);
};

export const insertMedia = async (
  tx: SqlTx,
  orgId: string,
  sessionId: string,
  photo: { key: string; sha256: string; bytes: number },
): Promise<void> => {
  await tx.query(SQL.insertMedia, [orgId, sessionId, photo.key, photo.sha256, photo.bytes]);
};

export const insertReport = async (tx: SqlTx, orgId: string, sessionId: string): Promise<void> => {
  await tx.query(SQL.insertReport, [orgId, sessionId]);
};

export const submitInvitation = async (
  tx: SqlTx,
  orgId: string,
  invitationId: string,
): Promise<void> => {
  await tx.query(SQL.submitInvitation, [orgId, invitationId]);
};

export const insertKey = async (
  tx: SqlTx,
  orgId: string,
  key: string,
  sessionId: string,
  submittedAt: string,
): Promise<void> => {
  await tx.query(SQL.insertKey, [orgId, key, sessionId, submittedAt]);
};
