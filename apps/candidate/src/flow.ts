// The candidate step machine (specs/d1-demo-slice.md §4.1 step order, §4.7): a pure reducer, no router. Steps:
// resolving, unavailable, otp, age, blocked, consent, photo, rules, test, submitted, error. The link and lobby tokens
// live in this state (memory only). The order is a convenience: the edge and api re-check every step.
// M2 (specs/m2-scheduling-invites.md §6.5, §6.6, R5-23, R5-64 b; lead decisions g, h): a drive invitation's
// `schedule` is read only after the invitation `state` (blocked_age stays terminal, rule 9; a started row is never
// shown a phase). `wait_lobby`, `window_missed` and `reschedule_offer` show the `schedule` step, `lobby_open` the OTP
// step (D1's path), `closed` the "ended" screen; a null schedule is D1's path unchanged. `manage` is the
// "Can't make this time?" self-reschedule (every phase but `closed`), `rescheduled` its final screen.
// M3a (specs/m3a-session-authority.md §7): `suspended` is where a start, a reload or the test itself ends when the
// session waits for the recruiter; `resolving` with `restoring` carries what an earlier page kept on this device.
import type {
  CandidateSchedule,
  InviteResolveRes,
  LobbyNext,
  Receipt,
  SessionStartReq,
} from '@trace/shared/contracts/candidate';
import type { AnyView } from './api';
import type { Boot } from './boot';

export type PhotoChoice = SessionStartReq['photo'];

export type UnavailableWhy =
  'no_link' | 'invalid' | 'expired' | 'revoked' | 'submitted' | 'closed' | 'config';

export type ErrorWhy = 'superseded' | 'invalid' | 'network' | 'step' | 'generic' | 'rate_limited';

export type Step =
  /** `restoring` (M3a W2-8): answers an earlier page kept on this device are being sent first. */
  | { name: 'resolving'; restoring?: boolean }
  | { name: 'unavailable'; why: UnavailableWhy }
  | { name: 'otp'; title?: string; durationMinutes?: number }
  /** M2: a drive invitation before the lobby opens, or after its start window without a start. */
  | { name: 'schedule'; title?: string; durationMinutes?: number }
  /** M2: the self-reschedule (manage OTP, portal token, slots). The portal token lives in that screen only. */
  | { name: 'manage' }
  /** M2: the reschedule went through; the new invitation email carries the new link. */
  | { name: 'rescheduled'; slotStartsAt: string }
  | { name: 'age' }
  | { name: 'blocked' }
  | { name: 'consent' }
  | { name: 'photo' }
  | { name: 'rules'; photo: PhotoChoice }
  /** `sentAtMono`: performance.now() when the view's start or attach was sent (W2-11). */
  | {
      name: 'test';
      sessionToken: string;
      view: AnyView;
      offsetMs: number;
      sentAtMono: number;
      /** M3a: answer edits this device held that are not in the view. */
      refused: number;
    }
  /**
   * M3a (§7): the session waits for the recruiter. Nothing about an outcome (rule 2). `unsaved`, here and on the
   * receipt: some of the latest changes on this device could not be delivered (W2-16).
   */
  | { name: 'suspended'; unsaved?: boolean }
  | { name: 'submitted'; receipt: Receipt; unsaved?: boolean }
  /** `waitSeconds`: with `rate_limited`, how long "Try again" stays disabled (the edge's Retry-After). */
  | { name: 'error'; why: ErrorWhy; retry: boolean; waitSeconds?: number };

export type StepName = Step['name'];

export interface FlowState {
  step: Step;
  lobbyToken: string | null;
  /** M2: the drive invitation's schedule from resolve, kept through the lobby steps (absent for D1 rows). */
  schedule?: CandidateSchedule;
}

export type Action =
  | { type: 'resolving' }
  | { type: 'restoring' }
  | { type: 'suspended'; refused?: number }
  | { type: 'resolved'; res: InviteResolveRes }
  | { type: 'lobby'; lobbyToken: string; next: LobbyNext }
  | { type: 'adult' }
  | { type: 'blocked' }
  | { type: 'consented' }
  | { type: 'photo'; photo: PhotoChoice }
  | {
      type: 'session';
      sessionToken: string;
      view: AnyView;
      offsetMs: number;
      sentAtMono: number;
      refused?: number;
    }
  | { type: 'receipt'; receipt: Receipt; refused?: number }
  | { type: 'manage' }
  | { type: 'rescheduled'; slotStartsAt: string }
  | { type: 'unavailable'; why: UnavailableWhy }
  | { type: 'error'; why: ErrorWhy; retry?: boolean; waitSeconds?: number };

/**
 * The photo choice sent on a resume through a new login (`next: 'start'`, the session already began and this tab has
 * no stored session): the SessionDO stores the photo once, at creation, and ignores this on a resume (§4.5).
 */
export const RESUME_PHOTO: PhotoChoice = { skippedReason: 'declined' };

export const initialState = (boot: Boot): FlowState => {
  const lobbyToken = null;
  if (boot.origin === null) return { step: { name: 'unavailable', why: 'config' }, lobbyToken };
  // W2-17: a damaged link opens nothing, not even a stored session.
  if (boot.badLink) return { step: { name: 'unavailable', why: 'invalid' }, lobbyToken };
  if (boot.stored !== null || boot.linkToken !== null)
    return { step: { name: 'resolving' }, lobbyToken };
  return { step: { name: 'unavailable', why: 'no_link' }, lobbyToken };
};

const intro = (res: InviteResolveRes) => ({
  ...(res.title === undefined ? {} : { title: res.title }),
  ...(res.durationMinutes === undefined ? {} : { durationMinutes: res.durationMinutes }),
});

/** The drive schedule that applies: only before the start (R5-64 b), so `state` always decides first. */
export const scheduleOf = (res: InviteResolveRes): CandidateSchedule | undefined => {
  const pending = res.state === 'created' || res.state === 'sent' || res.state === 'otp_verified';
  return pending && res.schedule !== undefined && res.schedule !== null ? res.schedule : undefined;
};

const afterSchedule = (res: InviteResolveRes, schedule: CandidateSchedule): Step => {
  switch (schedule.phase) {
    case 'lobby_open':
      return { name: 'otp', ...intro(res) };
    case 'wait_lobby':
    case 'window_missed':
    case 'reschedule_offer':
      return { name: 'schedule', ...intro(res) };
    case 'closed':
      return { name: 'unavailable', why: 'closed' };
  }
};

const afterResolve = (res: InviteResolveRes): Step => {
  switch (res.state) {
    case 'created':
    case 'sent':
    case 'otp_verified': {
      const schedule = scheduleOf(res);
      return schedule === undefined ? { name: 'otp', ...intro(res) } : afterSchedule(res, schedule);
    }
    case 'started':
      return { name: 'otp', ...intro(res) };
    case 'submitted':
      return { name: 'unavailable', why: 'submitted' };
    case 'expired':
      return { name: 'unavailable', why: 'expired' };
    case 'revoked':
      return { name: 'unavailable', why: 'revoked' };
    case 'withdrawn': // M3b: its status page comes with stream D6; nothing can withdraw before stream D1
      return { name: 'unavailable', why: 'closed' };
    case 'blocked_age':
      return { name: 'blocked' };
  }
};

const afterLogin = (next: LobbyNext): Step => {
  switch (next) {
    case 'age':
      return { name: 'age' };
    case 'consent':
      return { name: 'consent' };
    case 'deviceCheck': // M3b: its own step comes with stream D7; no server sends it before
    case 'photo':
      return { name: 'photo' };
    case 'start':
      return { name: 'rules', photo: RESUME_PHOTO };
  }
};

const unsavedOf = ({ refused = 0 }: { refused?: number }): { unsaved?: boolean } =>
  refused > 0 ? { unsaved: true } : {};

export const reducer = (state: FlowState, action: Action): FlowState => {
  // A blocked candidate stays blocked (rule 9): no later action can move past it.
  if (state.step.name === 'blocked') return state;
  switch (action.type) {
    case 'resolving':
      return { ...state, step: { name: 'resolving' } };
    case 'restoring':
      return { ...state, step: { name: 'resolving', restoring: true } };
    case 'suspended':
      return { lobbyToken: null, step: { name: 'suspended', ...unsavedOf(action) } };
    case 'resolved': {
      const schedule = scheduleOf(action.res);
      return {
        lobbyToken: state.lobbyToken,
        step: afterResolve(action.res),
        ...(schedule === undefined ? {} : { schedule }),
      };
    }
    case 'lobby':
      // A lobby token is taken only on the OTP step that asked for it: a late answer must not pull the candidate
      // off the self-reschedule they chose meanwhile (B6-3).
      if (state.step.name !== 'otp') return state;
      return { ...state, lobbyToken: action.lobbyToken, step: afterLogin(action.next) };
    case 'manage':
      // Only a drive invitation with a schedule, never once its drive has closed (lead decision g), and only from
      // the screens that offer it.
      if (state.schedule === undefined || state.schedule.phase === 'closed') return state;
      if (state.step.name !== 'schedule' && state.step.name !== 'otp') return state;
      return { ...state, step: { name: 'manage' } };
    case 'rescheduled':
      // The old link stops working once the new invitation is sent: nothing of this one is kept.
      return { lobbyToken: null, step: { name: 'rescheduled', slotStartsAt: action.slotStartsAt } };
    case 'adult':
      return { ...state, step: { name: 'consent' } };
    case 'blocked':
      // Nothing else is created: the lobby token is dropped too.
      return { lobbyToken: null, step: { name: 'blocked' } };
    case 'consented':
      return { ...state, step: { name: 'photo' } };
    case 'photo':
      return { ...state, step: { name: 'rules', photo: action.photo } };
    case 'session':
      if (action.view.receipt !== undefined) {
        return { lobbyToken: null, step: { name: 'submitted', receipt: action.view.receipt } };
      }
      return {
        lobbyToken: null,
        step: {
          name: 'test',
          sessionToken: action.sessionToken,
          view: action.view,
          offsetMs: action.offsetMs,
          sentAtMono: action.sentAtMono,
          refused: action.refused ?? 0,
        },
      };
    case 'receipt':
      return {
        lobbyToken: null,
        step: { name: 'submitted', receipt: action.receipt, ...unsavedOf(action) },
      };
    case 'unavailable':
      return { lobbyToken: null, step: { name: 'unavailable', why: action.why } };
    case 'error':
      return {
        ...state,
        step: {
          name: 'error',
          why: action.why,
          retry: action.retry ?? false,
          ...(action.waitSeconds === undefined ? {} : { waitSeconds: action.waitSeconds }),
        },
      };
  }
};

/** `serverNow − midpoint(send, receive)` (§4.7): add to Date.now() to read the server clock. */
export const offsetOf = (serverNow: string, sentAt: number, receivedAt: number): number =>
  Math.round(Date.parse(serverNow) - (sentAt + receivedAt) / 2);
