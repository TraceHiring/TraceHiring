// Withdrawn stage (specs/m3b-candidate-experience.md §3.6, W0-10, W0-24; AT-M3b-23), as trace_worker in the one transaction
// the consumer opens: the last message of a session its candidate withdrew from during the test. Neutral code (rules 1, 2):
// it knows no score or band, and the message can start no quality or integrity stage by its kind.
//
// Order: message checks -> lock the invitation FOR UPDATE (as every mirror and every withdrawal does) -> the session id,
// consent and both adult answers -> the served layout against the pinned version -> the sessions row, inserted as withdrawn
// or moved there from in_progress -> its outages, items, recordings, start photo, diary and nudges -> the withdrawal
// request (the database derives its stage, `in_test`, from the row) -> the `withdrawn` consent -> the invitation, unless it
// is already closed. Everything commits together, so a stored withdrawn row means that a redelivery has nothing to do. There
// is no answer, report or result. Every error leaves as a constant code, and the message is retried, then dead-lettered:
// never acknowledged without its withdrawal.
import type { SessionWithdrawnMessage } from '@trace/shared/contracts/candidate';
import type { SqlTx } from '@trace/shared/jobs';
import { MIRROR_LAYOUT_CODES, checkServedLayout } from '../quality/layout.js';
import { servedOf, sessionItemsV2 } from './draws.js';
import { startPhotoKeyOf } from './evidence.js';
import { WITHDRAWN_FALLBACK, constantError, isClosed } from './handler.js';
import { voiceMedia } from './voice.js';
import {
  authorityColumns,
  consentExists,
  insertDisconnects,
  insertMedia,
  insertNotes,
  insertSession,
  insertVoice,
  loadLayout,
  lockInvitation,
  m3bColumns,
  nudgesValid,
  outagesValid,
  readSession,
  recordWithdrawal,
  samePins,
  updateSession,
  upsertItems,
  upsertItemsV2,
  withdrawInvitation,
  type SessionInsert,
} from './writes.js';

const fail = (code: string): never => {
  throw new Error(code);
};

/** The invitation states a session can have run in; `submitted` never closes one by a withdrawal in the test. */
const RAN = new Set(['otp_verified', 'started']);

const runWithdrawnUnsafe = async (message: SessionWithdrawnMessage, tx: SqlTx): Promise<void> => {
  const { orgId, sessionId, invitationId } = message;
  if (
    message.authority.suspendedAt !== null ||
    Date.parse(message.withdrawnAt) < Date.parse(message.startedAt) ||
    !outagesValid(message.authority.outages) ||
    !nudgesValid(message.nudges ?? [])
  ) {
    return fail('withdrawn_bad_message');
  }
  const served = servedOf('withdrawn', message);
  const items = served === null ? [] : sessionItemsV2(served);
  const recordings = voiceMedia(message, message.voice ?? [], served, items);

  const invitation = await lockInvitation(tx, orgId, invitationId);
  if (invitation === null) return fail('mirror_invitation_missing');
  if (invitation.status === 'blocked_age') return fail('mirror_dead_invitation');
  const closed = isClosed(invitation.status);
  if (!closed && invitation.status !== 'submitted' && !RAN.has(invitation.status)) {
    return fail('withdrawn_invitation_not_running');
  }
  if (invitation.session_id !== sessionId) return fail('mirror_session_mismatch');
  if (
    !(await consentExists(tx, orgId, message.consentId, invitationId, message.rulesetVersionId))
  ) {
    return fail('mirror_consent_missing');
  }
  if (invitation.adult_self_declared !== true || invitation.adult_confirmed_by_inviter === false) {
    return fail('mirror_not_adult');
  }

  const row: SessionInsert = {
    sessionId,
    testVersionId: message.testVersionId,
    rulesetVersionId: message.rulesetVersionId,
    invitationId,
    consentId: message.consentId,
    state: 'withdrawn',
    startedAt: message.startedAt,
    deadlineAt: message.deadlineAt,
    submittedAt: null,
    withdrawnAt: message.withdrawnAt,
    mirrorSeq: message.mirrorSeq,
    receiptRef: message.receiptRef,
    authority: authorityColumns(message.authority, message.authority),
    m3b: m3bColumns(message),
  };
  const stored = await readSession(tx, orgId, sessionId);
  if (stored !== null) {
    if (stored.invitation_id !== invitationId || !samePins(stored, row)) {
      return fail('withdrawn_session_mismatch');
    }
    if (stored.state === 'withdrawn') return; // redelivered: the first one committed everything
  }
  if (served !== null) {
    const layout = await loadLayout(tx, orgId, message.testVersionId);
    checkServedLayout(layout.sections, layout.inline, served, MIRROR_LAYOUT_CODES);
  }

  // Only a running session is withdrawn from (§3.6): one that has ended keeps its state, and this message is not its last.
  const written =
    stored === null
      ? await insertSession(tx, orgId, row)
      : await updateSession(tx, orgId, row, 'final');
  if (!written) return fail('withdrawn_session_closed');
  await insertDisconnects(tx, orgId, sessionId, message.authority.outages);
  const sessionItem =
    served === null
      ? await upsertItems(
          tx,
          orgId,
          sessionId,
          message.served.map((s) => ({
            item_version_id: s.itemVersionId,
            position: s.position,
            served_at: s.servedAt,
            nonce_sha256: s.nonceSha256 ?? null,
          })),
        )
      : await upsertItemsV2(tx, orgId, sessionId, items);
  // The photo as the edge recorded it at its upload. This stage reads no R2; the row only says that a photo exists, for the
  // candidate's own list and the deletion. Another key than the session's own is never recorded.
  const { photo } = message;
  if (photo !== null && photo.key === startPhotoKeyOf(orgId, sessionId)) {
    await insertMedia(tx, orgId, sessionId, photo);
  }
  await insertVoice(tx, orgId, sessionId, sessionItem, recordings);
  await insertNotes(tx, orgId, sessionId, message);
  await recordWithdrawal(tx, orgId, invitationId, message.withdrawnAt);
  if (!closed) await withdrawInvitation(tx, orgId, invitationId);
};

export const runWithdrawn = async (
  message: SessionWithdrawnMessage,
  deps: { tx: SqlTx },
): Promise<void> => {
  try {
    await runWithdrawnUnsafe(message, deps.tx);
  } catch (err) {
    throw constantError(err, WITHDRAWN_FALLBACK);
  }
};
