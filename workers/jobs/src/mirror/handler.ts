// Mirror stage (spec d1 §5.1 row `mirror`, §3.4 mirror_session semantics, §10-DB; L-6, L-12, L-35, R-14), as
// trace_worker in the one transaction the consumer opens and commits. Neutral code (rule 1): it writes public session
// facts only and knows no score or band.
//
// Order: message checks -> lock the invitation -> `session_mirror` key present: done (duplicate; spec F5, before any
// R2 read, so a redelivery after success never depends on R2) -> a stored sessions row the final can never land over
// (M3a, below) -> invitation revoked/expired/blocked_age:
// `mirror_dead_invitation` (retried, then the DLQ for an operator look) -> the invitation's session id must be the
// message's -> the consent row must exist for the message's consentId, invitation and ruleset -> both adult answers
// (rule 9) -> package v2: the served layout against the pinned version (R5-62 b, below) -> hash-check final.json
// and the start photo (R2) -> sessions, session_items, responses, media_objects (verified photo only), reports,
// invitation `submitted`, key.
//
// Package v2 (spec m1 R5-19, R5-42, R5-47, R5-59 a): the session_items rows are built by ./draws.ts before anything is
// read (one per drawn pool item at its draw position, served facts merged; inline rows as D1) and inserted in one
// statement; answers still map to items only through served[] (position -> item), so an answer at a position with
// no served row is `mirror_final_invalid` (retry, then the DLQ). Before anything is written (and after the key, so a
// re-delivery of a mirrored session still returns there), the served slots and the pool section list are checked
// against the pinned version's layout, read with the M1-i column grants (@trace/shared/session-layout: a pure check with no
// score or key, the one implementation the quality stage repeats): a served row at another item's slot, or a pool
// section missing from poolSectionIds, is `mirror_bad_served_position` / `mirror_bad_draws` (retry, then the DLQ),
// and nothing is stored. Two different bodies for one session can therefore never be scored from the first body's
// mapping (R5-62 b).
//
// M3a (spec m3a §3.7; DB-5, DB-6, AT-M3a-11): a progress mirror may have stored the sessions row first, so the row is
// inserted or moved forward from in_progress by the higher seq (./writes.ts upsertSession), never left as it was. Right
// after the key check, before any R2 read, a stored row of another session (`mirror_session_mismatch`), a suspended
// row or an in_progress row at this seq or above (`mirror_session_not_final`) are refused (a final row goes on: a
// replay whose key was lost). The authority block's counters go on the row, its outages into session_disconnects after
// the row, and each served item carries its nonce hash.
//
// M3b (specs/m3b-candidate-experience.md §3.4, §3.6, W0-10, W0-20, W0-24): the row also takes the extra time, the
// accommodation flag and the device summary; retakes, recordings, diary entries and nudges get their rows. A withdrawal
// after the end (`withdrawnAfterEndAt`, or a request already here) is recorded in this transaction, after the session row,
// so no stage can start a result in between. An ended session of an expired, revoked or withdrawn invitation is stored when
// its candidate withdrew (its row is how the deletion finds its files), by a request that is here or by this message's own
// time, which becomes the request (W1-11; the database checks for it at the commit). The invitation keeps its status. Once a
// withdrawal stands no answer is copied; the report row is written in every case, so the rows of an ended session do not
// depend on which came first (W1-12).
//
// The job writes the rows itself rather than through private.mirror_session because the carried C1b binding needs
// a photo the head check refused to be dropped while the message still names it, and mirror_session refuses a
// message with neither a photo nor a skip reason (see docs/reviews/D1-r2-writer-report.md).
import { isStorableText, type SessionMirrorMessage } from '@trace/shared/contracts/candidate';
import { jobKey, type EvidenceReader, type SqlTx } from '@trace/shared/jobs';
import type { Logger } from '@trace/shared/log';
import { sessionItemsV2 } from './draws.js';
import { voiceMedia } from './voice.js';
import { readFinalAnswers, sha256Hex, verifiedPhoto } from './evidence.js';
import { MIRROR_LAYOUT_CODES, checkServedLayout } from '@trace/shared/session-layout';
import {
  authorityColumns,
  consentExists,
  insertDisconnects,
  insertKey,
  insertMedia,
  insertNotes,
  insertReport,
  insertResponses,
  insertVoice,
  isFinalState,
  keyExists,
  loadLayout,
  lockInvitation,
  m3bColumns,
  nudgesValid,
  outagesValid,
  readSession,
  recordWithdrawal,
  samePins,
  submitInvitation,
  upsertItems,
  upsertItemsV2,
  upsertSession,
  withdrawalRequested,
  type ResponseInsert,
  type SessionInsert,
} from './writes.js';

export interface MirrorDeps {
  tx: SqlTx;
  evidence: EvidenceReader;
  log?: Logger | undefined;
}

const fail = (code: string): never => {
  throw new Error(code);
};

/**
 * Whether no mirror may write a session for this invitation (the sessions guard refuses it too): always for a blocked one,
 * and for a closed one unless its candidate has withdrawn (M3b W0-24, W1-11).
 */
export const isDead = (status: string, withdrawn: boolean): boolean =>
  status === 'blocked_age' || (isClosed(status) && !withdrawn);
/** An invitation that is over without a submitted session: its status is never changed again. */
const CLOSED = new Set(['revoked', 'expired', 'withdrawn']);
export const isClosed = (status: string): boolean => CLOSED.has(status);

const attemptOf = (served: SessionMirrorMessage['served'][number]): number =>
  'attempt' in served ? (served.attempt ?? 1) : 1;

/** final.json's answers as response rows (hash-checked, served positions only, storable text only). */
const readAnswers = async (
  evidence: EvidenceReader,
  message: SessionMirrorMessage,
): Promise<{ itemVersionId: string; row: Omit<ResponseInsert, 'session_item_id'> }[]> => {
  const final = await readFinalAnswers(evidence, message);
  // A retake shares its position with its first attempt; both are recordings, which have no answer in this file.
  const itemAt = new Map(
    message.served
      .filter((s) => attemptOf(s) === 1)
      .map((s) => [s.position, s.itemVersionId] as const),
  );
  // M4: an edge of before it sends none, and then the column stays empty.
  const times = new Map(
    message.v === 2
      ? message.served.filter((s) => attemptOf(s) === 1).map((s) => [s.position, s.activeMs])
      : [],
  );
  const activeOf = (position: number): { active_ms?: number } => {
    const ms = times.get(position);
    return ms === undefined ? {} : { active_ms: ms };
  };
  const answers: { itemVersionId: string; row: Omit<ResponseInsert, 'session_item_id'> }[] = [];
  for (const a of final.answers) {
    const itemVersionId = itemAt.get(a.position);
    if (itemVersionId === undefined) return fail('mirror_final_invalid');
    if (a.kind === 'text') {
      // Security review #2 (defence in depth; the contract refuses it too): text Postgres cannot store would fail
      // every redelivery with a database error, so it is a malformed file here, before any write.
      if (!isStorableText(a.text)) return fail('mirror_final_invalid');
      if ((await sha256Hex(a.text)) !== a.sha256) return fail('mirror_final_invalid');
      answers.push({
        itemVersionId,
        row: {
          answer_kind: 'text',
          final_text: a.text,
          final_choice: null,
          answer_sha256: a.sha256,
          final_seq: a.finalSeq,
          ...activeOf(a.position),
        },
      });
    } else {
      if ((await sha256Hex(a.choice ?? '')) !== a.sha256) return fail('mirror_final_invalid');
      // A cleared choice is no answer (responses has no "choice = null" row).
      if (a.choice === null) continue;
      answers.push({
        itemVersionId,
        row: {
          answer_kind: 'choice',
          final_text: null,
          final_choice: a.choice,
          answer_sha256: a.sha256,
          final_seq: a.finalSeq,
          ...activeOf(a.position),
        },
      });
    }
  }

  return answers;
};

const runMirrorUnsafe = async (message: SessionMirrorMessage, deps: MirrorDeps): Promise<void> => {
  const { tx, evidence } = deps;
  const orgId = message.orgId;
  const sessionId = message.sessionId;
  const key = jobKey(sessionId, 'session_mirror', message.rulesetVersionId);
  if (message.jobKey !== key) return fail('mirror_bad_message');
  // Spec F4: exactly one of photo and photoSkippedReason (private.mirror_session's rule).
  if ((message.photo === null) === (message.photoSkippedReason === null)) {
    return fail('mirror_bad_message');
  }

  // Served items: one per position, attempt and item version (a repeat is a malformed message, never a retry).
  const positions = new Set(message.served.map((s) => `${s.position}:${attemptOf(s)}`));
  const itemIds = new Set(message.served.map((s) => s.itemVersionId));
  if (positions.size !== message.served.length || itemIds.size !== message.served.length) {
    return fail('mirror_bad_message');
  }
  if (message.served.some((s) => !Number.isInteger(s.position) || s.position < 1)) {
    return fail('mirror_bad_message');
  }
  // A final is never suspended: a suspension time on it would fail the sessions CHECK on every redelivery.
  if (message.authority.suspendedAt !== null) {
    return fail('mirror_bad_message');
  }
  // Every outage must hold the session_disconnects CHECKs (writes.ts outagesValid), before anything is read.
  if (!outagesValid(message.authority.outages)) return fail('mirror_bad_message');
  if (!nudgesValid(message.nudges ?? [])) return fail('mirror_bad_message');
  const { withdrawnAfterEndAt } = message;
  if (
    withdrawnAfterEndAt !== undefined &&
    Date.parse(withdrawnAfterEndAt) < Date.parse(message.submittedAt)
  ) {
    return fail('mirror_bad_message');
  }
  // Package v2 (spec m1 R5-42): every row is built, and every invariant checked, before anything is read or written.
  const rowsV2 = message.v === 2 ? sessionItemsV2(message) : null;
  const recordings = voiceMedia(
    message,
    message.voice ?? [],
    message.v === 2 ? message : null,
    rowsV2 ?? [],
  );

  const invitation = await lockInvitation(tx, orgId, message.invitationId);
  if (invitation === null) return fail('mirror_invitation_missing');
  const row: SessionInsert = {
    sessionId,
    testVersionId: message.testVersionId,
    rulesetVersionId: message.rulesetVersionId,
    invitationId: message.invitationId,
    consentId: message.consentId,
    state: message.state,
    startedAt: message.startedAt,
    deadlineAt: message.deadlineAt,
    submittedAt: message.submittedAt,
    withdrawnAt: null,
    mirrorSeq: message.mirrorSeq,
    receiptRef: message.receiptRef,
    authority: authorityColumns(message.authority),
    m3b: m3bColumns(message),
    probeAnswered: message.probeAnswered,
  };
  if (await keyExists(tx, orgId, key)) {
    // Duplicate: the first mirror committed everything, but for a withdrawal that came between two sends of the final. The
    // key names the session only, so whose withdrawal it is comes from the stored rows (rule 5, D3-SEC-1).
    if (withdrawnAfterEndAt === undefined) return;
    const mirrored = await readSession(tx, orgId, sessionId);
    if (
      invitation.session_id !== sessionId ||
      mirrored?.invitation_id !== message.invitationId ||
      !samePins(mirrored, row)
    ) {
      return fail('mirror_session_mismatch');
    }
    await recordWithdrawal(tx, orgId, message.invitationId, withdrawnAfterEndAt);
    return;
  }
  // Fail fast, before any R2 read: a final that can never land over the stored row (another session's row; a
  // suspended row; an in_progress row this seq cannot move) is a constant code, retried and then dead-lettered. A final
  // row goes on (a replay whose key was lost).
  const stored = await readSession(tx, orgId, sessionId);
  if (stored !== null) {
    if (stored.invitation_id !== message.invitationId || !samePins(stored, row)) {
      return fail('mirror_session_mismatch');
    }
    if (!isFinalState(stored.state)) {
      if (stored.state !== 'in_progress' || stored.mirror_seq >= message.mirrorSeq) {
        return fail('mirror_session_not_final');
      }
    }
  }
  const withdrawn =
    (await withdrawalRequested(tx, orgId, message.invitationId)) ||
    withdrawnAfterEndAt !== undefined;
  if (isDead(invitation.status, withdrawn)) return fail('mirror_dead_invitation');
  if (invitation.session_id !== sessionId) return fail('mirror_session_mismatch');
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

  // Package v2 (R5-59 a, R5-62 b): the served layout against the pinned version, before anything is written.
  if (message.v === 2) {
    const layout = await loadLayout(tx, orgId, message.testVersionId);
    checkServedLayout(layout.sections, layout.inline, message, MIRROR_LAYOUT_CODES);
  }

  // Spec F5: R2 is read only now, after the key check, so a redelivery after success never depends on it.
  const answers = withdrawn ? [] : await readAnswers(evidence, message);
  const photo = await verifiedPhoto(evidence, message);

  await upsertSession(tx, orgId, row);
  // DB-6: the final carries every outage too (a progress mirror may never have landed); after the row exists.
  await insertDisconnects(tx, orgId, sessionId, message.authority.outages);
  const sessionItem =
    rowsV2 === null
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
      : await upsertItemsV2(tx, orgId, sessionId, rowsV2);
  await insertResponses(
    tx,
    orgId,
    sessionId,
    message.submittedAt,
    answers.map((a) => {
      const sessionItemId = sessionItem.get(a.itemVersionId);
      if (sessionItemId === undefined) return fail('mirror_items_not_stored');
      return { session_item_id: sessionItemId, ...a.row };
    }),
  );
  if (photo !== null) await insertMedia(tx, orgId, sessionId, photo);
  await insertVoice(tx, orgId, sessionId, sessionItem, recordings, deps.log);
  await insertNotes(tx, orgId, sessionId, message);
  await insertReport(tx, orgId, sessionId);
  if (withdrawn) {
    await recordWithdrawal(tx, orgId, message.invitationId, withdrawnAfterEndAt ?? null);
  }
  // After the sessions row exists (L-35: the invitations guard requires it for `submitted`).
  if (!isClosed(invitation.status)) await submitInvitation(tx, orgId, message.invitationId);
  await insertKey(tx, orgId, key, sessionId, message.submittedAt);
};

const FALLBACK = 'mirror_failed';
/** The constant errors of the lone stages (./progress.ts, ./withdrawn.ts) for a driver or database error. */
export const PROGRESS_FALLBACK = 'progress_failed';
export const WITHDRAWN_FALLBACK = 'withdrawn_failed';

const CONSTANT_CODE = /^[a-z][a-z0-9_]{2,63}$/;
const SQLSTATE = /^[0-9A-Z]{5}$/;

/**
 * Every error leaves the stage as a constant code: our own codes pass through; anything else (a driver or database
 * error, whose fields may quote row values) becomes `FALLBACK`, keeping only a well-formed SQLSTATE in `code` so a
 * caller can still tell a serialization failure (40001) from other failures.
 */
export const constantError = (err: unknown, fallback: string = FALLBACK): Error => {
  if (err instanceof Error && CONSTANT_CODE.test(err.message)) return err;
  const out = new Error(fallback);
  const code =
    typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;
  if (typeof code === 'string' && SQLSTATE.test(code)) Object.assign(out, { code });
  return out;
};

/** The stage entry point (the consumer injects `deps.tx`, one transaction as the stage's worker role). */
export const runMirror = async (message: SessionMirrorMessage, deps: MirrorDeps): Promise<void> => {
  try {
    await runMirrorUnsafe(message, deps);
  } catch (err) {
    throw constantError(err);
  }
};
