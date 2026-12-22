// A drive invitation against its slot or window (specs/m2-scheduling-invites.md §6.5, §6.6, M2-9, M2-10, M2-11,
// R5-23, R5-51, R5-53, R5-63, R5-64 b, R5-66 a, c; build-notes 2026-10-31 "B4 first reviews" e, 2026-11-28 h). Pure
// functions of private.invitation_window's row, the invitation status and the api clock (E13: never a client clock).
//
// - Lobby window (`phase === 'lobby_open'`) is exactly [lobby_opens_at, na]: scheduled [starts_at − lobby minutes,
//   starts_at + window minutes]; open window [opens_at, drive end]. Before it `wait_lobby`; after `na` without a start
//   `reschedule_offer` (self-reschedule allowed and unused) else `window_missed`; a closed or cancelled drive, or a time
//   past the drive end, is `closed`.
// - Start window [nb, na] (inclusive), checked by sessionGrant on a first start.
// - A schedule exists only before the start (created | sent | otp_verified) and only when no DO session is live.
// - Self-reschedule (M2-11, E10, E11): drive allows it, unused, no live session grant (R4-4, DB-B2-3), and now ≤ slot
//   start − 2 h or the window has passed.
import type { CandidateErrorCode, CandidateSchedule } from '@trace/shared/contracts/candidate';
import type { ExtraTimeRow, InvitationStatus, InvitationWindow } from './store.js';

export const BEFORE_START: readonly InvitationStatus[] = ['created', 'sent', 'otp_verified'];
/** R5-63: a drive row's lobby token lives at most this long (lobby ≤ 60 min early + window ≤ 30 min + 60 s). */
export const DRIVE_LOBBY_CAP_SECONDS = 5460;
/** R5-63: and never past `na + 60 s`. */
export const NA_GRACE_SECONDS = 60;
/** M2-11: a self-reschedule needs at least this long before the current slot (unless its window was missed). */
export const RESCHEDULE_LEAD_MS = 2 * 3600 * 1000;

type Phase = CandidateSchedule['phase'];

const at = (iso: string): number => Date.parse(iso);

/** The phase at `now` (epoch ms) for a drive row before its start. */
export const phaseAt = (w: InvitationWindow, now: number): Phase => {
  if (w.driveStatus === 'closed' || w.driveStatus === 'cancelled' || w.driveStatus === 'draft') {
    return 'closed';
  }
  if (now > at(w.driveEnd)) return 'closed';
  if (now < at(w.lobbyOpensAt)) return 'wait_lobby';
  if (now <= at(w.na)) return 'lobby_open';
  return w.selfRescheduleAllowed && w.selfReschedulesUsed === 0
    ? 'reschedule_offer'
    : 'window_missed';
};

/**
 * The `schedule` of inviteResolve for a drive row (R5-23, R5-64 b, decision h): null once started or while a DO
 * session is live (R5-66 c), else the phase and the times; `deadlineAt` = drives.deadline_at, `startWindowEndsAt` = na.
 */
export const scheduleFor = (
  w: InvitationWindow,
  status: InvitationStatus,
  now: number,
  sessionLive: boolean,
): CandidateSchedule | null => {
  if (sessionLive || !BEFORE_START.includes(status)) return null;
  return {
    mode: w.mode,
    phase: phaseAt(w, now),
    ...(w.mode === 'scheduled' ? { slotStartsAt: w.nb } : {}),
    lobbyOpensAt: w.lobbyOpensAt,
    startWindowEndsAt: w.na,
    deadlineAt: w.deadlineAt,
  };
};

/** Whether `now` is inside the lobby window of a not-started drive row (R5-19, R5-53). */
export const lobbyOpen = (w: InvitationWindow, now: number): boolean =>
  phaseAt(w, now) === 'lobby_open';

/** Whether `now` is inside the start window [nb, na] of a drive that still runs (R5-63). */
export const inStartWindow = (w: InvitationWindow, now: number): boolean =>
  w.driveStatus === 'scheduled' && now >= at(w.nb) && now <= at(w.na);

/** A drive row's lobby token `exp` (seconds) before its start: min(iat + 5,460, na + 60) (R5-63, AT-M2-25). */
export const driveLobbyExp = (w: InvitationWindow, iat: number): number =>
  Math.min(iat + DRIVE_LOBBY_CAP_SECONDS, Math.floor(at(w.na) / 1000) + NA_GRACE_SECONDS);

// M3a (A-18): `session_grant_exp` at consent is the database's (private.consent_grant_exp, minted with the session id
// by private.consent_mints_session), no longer computed here.

/** The invitation facts the reschedule rule reads (InvitationRow's subset). */
export interface RescheduleRow {
  status: InvitationStatus;
  sessionId: string | null;
  sessionGrantExp: string | null;
}

/**
 * Whether a session grant of this row is still live (R4-4, DB-B2-3): a session id and `now ≤ session_grant_exp`; a
 * session id with no expiry counts as live, as the guard's `v_live_grant` does. A grant minted just before `na` holds a
 * valid session token for the current slot for up to 3 h, even before the SessionDO exists (peek: not live).
 */
export const liveGrant = (inv: RescheduleRow, now: number): boolean =>
  inv.sessionId !== null && (inv.sessionGrantExp === null || now <= at(inv.sessionGrantExp));

/**
 * Why a self-reschedule is not possible now, or null when it is (M2-11, E10, E11; SEC-B6-1; DB-B2-3). The order follows
 * private.self_reschedule: a live session, a live session grant or a start first, then the drive switch, then the one
 * use, then the 2 h rule. A drive that does not offer self-reschedule (switched off, open window, closed or cancelled)
 * answers `too_late_to_reschedule`, the contract's only other reschedule code.
 */
export const rescheduleRefusal = (
  w: InvitationWindow | null,
  inv: RescheduleRow,
  now: number,
  sessionLive: boolean,
): CandidateErrorCode | null => {
  if (sessionLive || !BEFORE_START.includes(inv.status) || liveGrant(inv, now)) {
    return 'too_late_to_reschedule';
  }
  if (w === null || w.mode !== 'scheduled' || w.driveStatus !== 'scheduled') {
    return 'too_late_to_reschedule';
  }
  if (!w.selfRescheduleAllowed) return 'too_late_to_reschedule';
  if (w.selfReschedulesUsed >= 1) return 'reschedule_used';
  if (now <= at(w.nb) - RESCHEDULE_LEAD_MS || now > at(w.na)) return null;
  return 'too_late_to_reschedule';
};

/**
 * M3b (B-11, E14): whether the portal offers the move that a decided extra-time request gives, once, besides the
 * self-reschedule: the decision may come after the slot, so neither the drive's switch, the 2 h rule nor the grant minted for
 * the old slot stands in its way. Whether it was used already only the database knows (`reschedule_used`).
 */
export const extraTimeMove = (
  w: InvitationWindow | null,
  inv: { status: InvitationStatus },
  request: ExtraTimeRow | null,
  sessionLive: boolean,
): boolean =>
  !sessionLive &&
  inv.status === 'otp_verified' &&
  w?.mode === 'scheduled' &&
  w.driveStatus === 'scheduled' &&
  request?.choice === 'ask' &&
  request.status !== 'pending';
