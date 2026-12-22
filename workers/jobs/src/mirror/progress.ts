// Progress stage (spec m3a §3.7, A-14; DB-5, DB-6, DB2-4; E16, E17), as trace_worker in the one transaction the
// consumer opens. Neutral code (rule 1): it writes the public session facts and the outage rows, knows no score or
// band, and never starts a quality or integrity stage (the consumer runs this stage alone).
//
// Order: message checks -> lock the invitation FOR UPDATE (D1 order, so it serialises with the final mirror and with
// another progress mirror of the same session) -> invitation `submitted`: a late progress, acknowledged as a no-op
// (E17, DB2-4) -> M3b: a closed invitation whose candidate withdrew (below) -> revoked/expired/blocked_age refused (`mirror_dead_invitation`, retried, then the DLQ); only
// `otp_verified` (the start mirror may land before api records the start, E16) and `started` go on -> the session
// id, consent and both adult answers as the final mirror checks them -> the sessions row: INSERT ... ON CONFLICT (id)
// DO NOTHING; else the stored row must be this invitation's with the message's pins, start, receipt and policy
// (`progress_session_mismatch`), then the UPDATE with a higher mirror_seq that never leaves a final state. Zero rows
// (a lower seq, a lost race, a final row) is acknowledged as a no-op, never a guard error, and writes nothing more;
// otherwise the outages go into session_disconnects after the row.
//
// M3b (specs/m3b-candidate-experience.md §3.4, §3.6, SR2-3, W0-20): the row takes the extra time, the accommodation flag and
// the device summary. A `suspend` or `tail` message also brings the served rows, the recordings and the start photo (W1-9),
// because no final message may ever come: rows that are there stay, missing ones are added. For a candidate who withdrew while their
// invitation is withdrawn, expired or revoked, a running session's message is a no-op, like one of a submitted invitation
// (its last message brings the row); a suspended session has ended, so it is stored for the deletion to find its audio.
//
// Every error leaves as a constant code (`progress_failed` for a driver or database error, its SQLSTATE kept). Logs
// are the consumer's: ids and the error class only.
import type { SessionProgressMessage } from '@trace/shared/contracts/candidate';
import type { SqlTx } from '@trace/shared/jobs';
import type { Logger } from '@trace/shared/log';
import { MIRROR_LAYOUT_CODES, checkServedLayout } from '../quality/layout.js';
import { servedOf, sessionItemsV2 } from './draws.js';
import { PROGRESS_FALLBACK, constantError, isClosed, isDead } from './handler.js';
import { voiceMedia } from './voice.js';
import {
  addItemsV2,
  authorityColumns,
  consentExists,
  insertDisconnects,
  insertReportedPhoto,
  insertSession,
  insertVoice,
  loadLayout,
  lockInvitation,
  m3bColumns,
  outagesValid,
  readSession,
  samePins,
  updateSession,
  withdrawalRequested,
  type SessionInsert,
} from './writes.js';

export interface ProgressDeps {
  tx: SqlTx;
  log?: Logger | undefined;
}

/** What a progress message did: stored the row, moved it forward, or nothing (acknowledged). */
export type ProgressOutcome = 'inserted' | 'updated' | 'noop';

const fail = (code: string): never => {
  throw new Error(code);
};

/** The invitation states a session can be running in. */
const RUNNING = new Set(['otp_verified', 'started']);

const runProgressUnsafe = async (
  message: SessionProgressMessage,
  deps: ProgressDeps,
): Promise<ProgressOutcome> => {
  const { tx } = deps;
  const orgId = message.orgId;
  // A suspended state comes with its suspension time and nothing else does (the sessions CHECK says the same; a
  // constant code here instead of a 23514 on every redelivery).
  if (
    (message.state === 'suspended_awaiting_reschedule') !==
    (message.authority.suspendedAt !== null)
  ) {
    return fail('progress_bad_message');
  }
  // Every outage must hold the session_disconnects CHECKs (writes.ts outagesValid), before anything is written.
  if (!outagesValid(message.authority.outages)) return fail('progress_bad_message');
  const suspended = message.state === 'suspended_awaiting_reschedule';
  const served = suspended ? servedOf('progress', message) : null;
  const items = served === null ? [] : sessionItemsV2(served);
  const recordings = suspended ? voiceMedia(message, message.voice ?? [], served, items) : [];

  const invitation = await lockInvitation(tx, orgId, message.invitationId);
  if (invitation === null) return fail('mirror_invitation_missing');
  if (invitation.status === 'submitted') return 'noop'; // the final mirror has landed (E17, DB2-4)
  const closed = isClosed(invitation.status);
  const requested = closed && (await withdrawalRequested(tx, orgId, message.invitationId));
  if (closed && !suspended && (requested || invitation.status === 'withdrawn')) return 'noop';
  if (isDead(invitation.status, requested)) return fail('mirror_dead_invitation');
  if (!closed && !RUNNING.has(invitation.status)) return fail('progress_invitation_not_running');
  if (invitation.session_id !== message.sessionId) return fail('mirror_session_mismatch');
  if (
    !(await consentExists(
      tx,
      orgId,
      message.consentId,
      message.invitationId,
      message.rulesetVersionId,
    ))
  ) {
    return fail('mirror_consent_missing');
  }
  if (invitation.adult_self_declared !== true || invitation.adult_confirmed_by_inviter === false) {
    return fail('mirror_not_adult');
  }

  const row: SessionInsert = {
    sessionId: message.sessionId,
    testVersionId: message.testVersionId,
    rulesetVersionId: message.rulesetVersionId,
    invitationId: message.invitationId,
    consentId: message.consentId,
    state: message.state,
    startedAt: message.startedAt,
    deadlineAt: message.deadlineAt,
    submittedAt: null,
    withdrawnAt: null,
    mirrorSeq: message.mirrorSeq,
    receiptRef: message.receiptRef,
    authority: authorityColumns(message.authority, message.authority),
    m3b: m3bColumns(message),
  };
  if (served !== null) {
    // The served places against the pinned version, before anything is written, as the final mirror checks them.
    const layout = await loadLayout(tx, orgId, message.testVersionId);
    checkServedLayout(layout.sections, layout.inline, served, MIRROR_LAYOUT_CODES);
  }
  let outcome: ProgressOutcome = 'inserted';
  if (!(await insertSession(tx, orgId, row))) {
    // A row with this id exists: it must be this invitation's session with the message's pins, start, receipt and
    // policy, checked before the update (which never sets them) as well as for a no-op.
    const stored = await readSession(tx, orgId, message.sessionId);
    if (stored === null) return fail('mirror_session_not_stored');
    if (stored.invitation_id !== message.invitationId) return fail('mirror_session_mismatch');
    if (!samePins(stored, row)) return fail('progress_session_mismatch');
    if (!(await updateSession(tx, orgId, row, 'progress'))) return 'noop';
    outcome = 'updated';
  }
  await insertDisconnects(tx, orgId, message.sessionId, message.authority.outages);
  if (served !== null) {
    const sessionItem = await addItemsV2(tx, orgId, message.sessionId, items);
    await insertVoice(tx, orgId, message.sessionId, sessionItem, recordings, deps.log);
  }
  if (suspended) await insertReportedPhoto(tx, orgId, message.sessionId, message.photo, deps.log);
  return outcome;
};

/** The stage entry point (the consumer injects `deps.tx`, one transaction as trace_worker). */
export const runProgress = async (
  message: SessionProgressMessage,
  deps: ProgressDeps,
): Promise<ProgressOutcome> => {
  try {
    return await runProgressUnsafe(message, deps);
  } catch (err) {
    throw constantError(err, PROGRESS_FALLBACK);
  }
};
