// The candidate step machine (specs/d1-demo-slice.md §4.1 step order, §4.7): a pure reducer, no router. Steps:
// resolving, unavailable, otp, age, blocked, consent, deviceCheck, rules, extraTime, photo, test, submitted, error. The link
// and lobby tokens live in this state (memory only). The order is a convenience: the edge and api re-check every step.
// M2 (specs/m2-scheduling-invites.md §6.5, §6.6, R5-23, R5-64 b; lead decisions g, h): a drive invitation's
// `schedule` is read only after the invitation `state` (blocked_age stays terminal, rule 9; a started row is never
// shown a phase). `wait_lobby`, `window_missed` and `reschedule_offer` show the `schedule` step, `lobby_open` the OTP
// step (D1's path), `closed` the "ended" screen; a null schedule is D1's path unchanged. `manage` is the
// "Can't make this time?" self-reschedule (every phase but `closed`), `rescheduled` its final screen.
// M3a (specs/m3a-session-authority.md §7): `suspended` is where a start, a reload or the test itself ends when the
// session waits for the recruiter; `resolving` with `restoring` carries what an earlier page kept on this device.
// M3b (specs/m3b-candidate-experience.md §3.1, B-29, B-43): the device check, the rules with the declaration and a waiting
// extra-time request come before the photo; `status` is the status page with its own code, and `withdrawn` the end the
// candidate chose. The practice test lies over a step (`practice`), so leaving it goes back to exactly that step.
import type {
  AccommodationsRes,
  CandidateSchedule,
  DeviceCheckSummary,
  ExtraTimeState,
  InviteResolveRes,
  LobbyContext,
  LobbyNext,
  Receipt,
  SessionStartReq,
  SupportContact,
} from '@trace/shared/contracts/candidate';
import type { AnyView } from './api';
import type { Boot } from './boot';
import { cameraAllowed } from './media/accommodations';

export type PhotoChoice = SessionStartReq['photo'];

export type UnavailableWhy = 'no_link' | 'invalid' | 'expired' | 'revoked' | 'closed' | 'config';

export type ErrorWhy = 'superseded' | 'invalid' | 'network' | 'step' | 'generic' | 'rate_limited';

export type Step =
  /** `restoring` (M3a W2-8): answers an earlier page kept on this device are being sent first. */
  | { name: 'resolving'; restoring?: boolean }
  | { name: 'unavailable'; why: UnavailableWhy }
  | { name: 'otp'; title?: string; durationMinutes?: number }
  /**
   * M2: a drive invitation before the lobby opens, or after its start window without a start. `loggedInBefore`: somebody entered a
   * code for it, so there may be a consent to withdraw (the candidate moved to a later time, M3b B-11).
   */
  | { name: 'schedule'; title?: string; durationMinutes?: number; loggedInBefore?: boolean }
  /** M2: the self-reschedule (manage OTP, portal token, slots). The portal token lives in that screen only. */
  | { name: 'manage' }
  /** M2: the reschedule went through; the new invitation email carries the new link. */
  | { name: 'rescheduled'; slotStartsAt: string }
  | { name: 'age' }
  | { name: 'blocked' }
  | { name: 'consent' }
  | { name: 'deviceCheck' }
  /**
   * `declare`: the rules, the accommodations and the extra time, answered once. Else the rules and "Start test" with no photo
   * step: a test that is already running (`next: 'start'`), or a candidate whose accommodation switched the camera off.
   */
  | { name: 'rules'; declare: boolean }
  /** An extra-time request that the employer has not answered yet (B-11). */
  | { name: 'extraTime'; extraTime: ExtraTimeState }
  /** The start photo, and with it "Start test". */
  | { name: 'photo' }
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
  /**
   * The status page (B-29): its own code, then the facts. The portal token lives in that screen only. `withdraw`: the
   * candidate came to withdraw. `back`: the screen it was opened from; null when the link led here. `visit`: a new one starts with
   * a new code.
   */
  | { name: 'status'; withdraw: boolean; back: Step | null; visit: number }
  /** The candidate withdrew (B-27). `pending`: recorded, and completed shortly. */
  | { name: 'withdrawn'; pending: boolean }
  /** `waitSeconds`: with `rate_limited`, how long "Try again" stays disabled (the edge's Retry-After). */
  | { name: 'error'; why: ErrorWhy; retry: boolean; waitSeconds?: number };

export type StepName = Step['name'];

export interface FlowState {
  step: Step;
  lobbyToken: string | null;
  /** M2: the drive invitation's schedule from resolve, kept through the lobby steps (absent for D1 rows). */
  schedule?: CandidateSchedule;
  /** M3b B-43: what the last login said, kept up to date by the declaration. Null before a login and after the lobby. */
  lobby: LobbyContext | null;
  /** M3b B-36: what the device check found; null when none ran on this page. */
  device: DeviceCheckSummary | null;
  /** M3b W0-21: the employer's contact for the help panel, once a code was entered. It stays to the last screen. */
  support: SupportContact | null;
  /** M3b B-2: the practice test lies over the step. */
  practice: boolean;
}

export type Action =
  | { type: 'resolving' }
  | { type: 'restoring' }
  | { type: 'suspended'; refused?: number }
  | { type: 'resolved'; res: InviteResolveRes }
  | { type: 'lobby'; lobbyToken: string; next: LobbyNext; lobby?: LobbyContext | undefined }
  | { type: 'adult' }
  | { type: 'blocked' }
  | { type: 'consented' }
  | { type: 'deviceChecked'; device: DeviceCheckSummary }
  /** The answer to the declaration. */
  | ({ type: 'declared' } & AccommodationsRes)
  /** The candidate took the automatic extra time instead of waiting. */
  | { type: 'extraTime'; extraTime: ExtraTimeState }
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
  /** `withdraw`: from any step that offers a withdrawal, when its own token no longer does it. */
  | { type: 'status'; withdraw?: boolean }
  /** Out of the status page, to the screen it was opened from. */
  | { type: 'statusLeft' }
  | { type: 'support'; support: SupportContact }
  | { type: 'withdrawn'; pending: boolean }
  | { type: 'practice'; open: boolean }
  | { type: 'unavailable'; why: UnavailableWhy }
  | { type: 'error'; why: ErrorWhy; retry?: boolean; waitSeconds?: number };

/**
 * The photo choice of a start without a photo step: on a resume through a new login the SessionDO stored the photo at
 * creation and ignores this (§4.5); a candidate whose accommodation switched the camera off declined it, and nothing else is
 * said (W0-19).
 */
export const NO_PHOTO: PhotoChoice = { skippedReason: 'declined' };

/** A step without a lobby: nothing of one candidate's login is kept. */
const outside = (step: Step, support: SupportContact | null = null): FlowState => ({
  step,
  lobbyToken: null,
  lobby: null,
  device: null,
  support,
  practice: false,
});

export const initialState = (boot: Boot): FlowState => {
  if (boot.origin === null) return outside({ name: 'unavailable', why: 'config' });
  // W2-17: a damaged link opens nothing, not even a stored session.
  if (boot.badLink) return outside({ name: 'unavailable', why: 'invalid' });
  if (boot.stored !== null || boot.linkToken !== null) return outside({ name: 'resolving' });
  return outside({ name: 'unavailable', why: 'no_link' });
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
      return {
        name: 'schedule',
        ...intro(res),
        ...(res.state === 'otp_verified' ? { loggedInBefore: true } : {}),
      };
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
    // B-29: a test that is over is answered by the status page, after its own code. A `started` one keeps the lobby code: its
    // start answers the test, the receipt with what is left to upload, or the hold screen.
    case 'submitted':
    case 'withdrawn':
      return { name: 'status', withdraw: false, back: null, visit: 0 };
    // Whether a consent exists is not said here (W0-27), so these screens offer the status page and it words a refusal.
    case 'expired':
      return { name: 'unavailable', why: 'expired' };
    case 'revoked':
      return { name: 'unavailable', why: 'revoked' };
    case 'blocked_age':
      return { name: 'blocked' };
  }
};

/** After the declaration (§3.1): a request the employer has not answered, else the photo, else the start without one. */
const afterDeclaration = (lobby: LobbyContext | null): Step => {
  const extraTime = lobby?.extraTime ?? null;
  if (extraTime?.status === 'pending') return { name: 'extraTime', extraTime };
  return cameraAllowed(lobby) ? { name: 'photo' } : { name: 'rules', declare: false };
};

const afterLogin = (next: LobbyNext, lobby: LobbyContext | null): Step => {
  switch (next) {
    case 'age':
      return { name: 'age' };
    case 'consent':
      return { name: 'consent' };
    case 'deviceCheck':
      return { name: 'deviceCheck' };
    case 'photo':
      return afterDeclaration(lobby);
    case 'start':
      return { name: 'rules', declare: false };
  }
};

/**
 * The screens that offer the status page (B-29, W0-27): the end of a test, and a link that is over, where a consent may exist and
 * nothing here can say so. Not a link that leads nowhere.
 */
export const offersStatus = ({ step, schedule }: Pick<FlowState, 'step' | 'schedule'>): boolean => {
  switch (step.name) {
    case 'submitted':
    case 'suspended':
    case 'withdrawn':
      return true;
    case 'unavailable':
      return step.why === 'expired' || step.why === 'revoked' || step.why === 'closed';
    case 'schedule':
      return (
        step.loggedInBefore === true ||
        schedule?.phase === 'window_missed' ||
        schedule?.phase === 'reschedule_offer'
      );
    default:
      return false;
  }
};
/** Before a code only: the practice test is for whoever holds the link, also under 18 (Q37). */
const LEADS_TO_PRACTICE: readonly StepName[] = ['otp', 'schedule', 'blocked'];

/**
 * How a withdrawal is sent from this step (B-27, §3.6): with the session's or the lobby's own token, or through the status page
 * and its code once the test is over. Null: not offered here. It is offered only after the consent (RE-SEC-3); on the
 * status page that screen's own login decides.
 */
export const withdrawalPath = ({
  step,
  lobbyToken,
}: FlowState): 'session' | 'lobby' | 'status' | null => {
  switch (step.name) {
    case 'test':
      return 'session';
    case 'consent':
    case 'deviceCheck':
    case 'rules':
    case 'extraTime':
    case 'photo':
      return lobbyToken === null ? null : 'lobby';
    case 'submitted':
    case 'suspended':
    case 'blocked':
      return 'status';
    default:
      return null;
  }
};

const unsavedOf = ({ refused = 0 }: { refused?: number }): { unsaved?: boolean } =>
  refused > 0 ? { unsaved: true } : {};

export const reducer = (state: FlowState, action: Action): FlowState => {
  if (action.type === 'practice') {
    if (action.open && !LEADS_TO_PRACTICE.includes(state.step.name)) return state;
    return { ...state, practice: action.open };
  }
  // A blocked candidate stays blocked (rule 9): no later action can move past it.
  if (state.step.name === 'blocked') return state;
  // Nor does an answer that comes late undo what the candidate has just been told: they withdrew (B-27).
  if (state.step.name === 'withdrawn' && action.type !== 'status' && action.type !== 'support')
    return state;
  const { support } = state;
  switch (action.type) {
    case 'resolving':
      return { ...state, step: { name: 'resolving' } };
    case 'restoring':
      return { ...state, step: { name: 'resolving', restoring: true } };
    case 'suspended':
      return outside({ name: 'suspended', ...unsavedOf(action) }, support);
    case 'resolved': {
      const schedule = scheduleOf(action.res);
      return {
        ...outside(afterResolve(action.res)),
        lobbyToken: state.lobbyToken,
        ...(schedule === undefined ? {} : { schedule }),
      };
    }
    case 'lobby': {
      // A lobby token is taken only on the OTP step that asked for it: a late answer must not pull the candidate
      // off the self-reschedule they chose meanwhile (B6-3).
      if (state.step.name !== 'otp') return state;
      const lobby = action.lobby ?? null;
      return {
        ...state,
        lobbyToken: action.lobbyToken,
        lobby,
        support: lobby?.support ?? null,
        practice: false,
        step: afterLogin(action.next, lobby),
      };
    }
    case 'manage':
      // Only a drive invitation with a schedule, never once its drive has closed (lead decision g), and only from
      // the screens that offer it: M3b B-11, also while an extra-time request waits.
      if (state.schedule === undefined || state.schedule.phase === 'closed') return state;
      if (!['schedule', 'otp', 'extraTime'].includes(state.step.name)) return state;
      return { ...state, step: { name: 'manage' } };
    case 'rescheduled':
      // The old link stops working once the new invitation is sent: nothing of this one is kept.
      return outside({ name: 'rescheduled', slotStartsAt: action.slotStartsAt });
    case 'adult':
      return { ...state, step: { name: 'consent' } };
    case 'blocked':
      // Nothing else is created: the lobby token is dropped too.
      return outside({ name: 'blocked' });
    case 'consented':
      return { ...state, step: { name: 'deviceCheck' } };
    case 'deviceChecked':
      if (state.step.name !== 'deviceCheck') return state;
      return { ...state, device: action.device, step: { name: 'rules', declare: true } };
    case 'declared': {
      if (state.step.name !== 'rules') return state;
      if (state.lobby === null)
        return { ...state, step: { name: 'error', why: 'step', retry: false } };
      // With the maximum fixed with the request, where the answer names one: the login's may be out of date (B-11).
      const { extraTime, flags, extraTimeAutoMaxPct = state.lobby.extraTimeAutoMaxPct } = action;
      const lobby = {
        ...state.lobby,
        ...{ accommodationsDeclared: true, extraTime, flags, extraTimeAutoMaxPct },
      };
      return { ...state, lobby, step: afterDeclaration(lobby) };
    }
    case 'extraTime': {
      if (state.lobby === null) return state;
      const lobby = { ...state.lobby, extraTime: action.extraTime };
      return { ...state, lobby, step: afterDeclaration(lobby) };
    }
    case 'session': {
      const { view } = action;
      const contact = view.support ?? support;
      if (view.receipt !== undefined) {
        return outside({ name: 'submitted', receipt: view.receipt }, contact);
      }
      return outside(
        {
          name: 'test',
          sessionToken: action.sessionToken,
          view,
          offsetMs: action.offsetMs,
          sentAtMono: action.sentAtMono,
          refused: action.refused ?? 0,
        },
        contact,
      );
    }
    case 'receipt':
      return outside({ name: 'submitted', receipt: action.receipt, ...unsavedOf(action) }, support);
    case 'status': {
      const withdraw = action.withdraw ?? false;
      if (offersStatus(state))
        return { ...state, step: { name: 'status', withdraw, back: state.step, visit: 0 } };
      // The login of the status page is over: the same page again, with a new code.
      if (state.step.name === 'status')
        return { ...state, step: { ...state.step, withdraw, visit: state.step.visit + 1 } };
      // To withdraw with a code of its own, once this step's login or its test is over. There is no way back to it.
      if (!withdraw || withdrawalPath(state) === null) return state;
      return outside({ name: 'status', withdraw, back: null, visit: 0 }, support);
    }
    case 'statusLeft':
      if (state.step.name !== 'status' || state.step.back === null) return state;
      return { ...state, step: state.step.back };
    case 'support':
      return { ...state, support: action.support };
    case 'withdrawn':
      return outside({ name: 'withdrawn', pending: action.pending }, support);
    case 'unavailable':
      return outside({ name: 'unavailable', why: action.why });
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

/** `serverNow − midpoint(send, receive)` (§4.7): add to `pageNow()` to read the server clock. */
export const offsetOf = (serverNow: string, sentAt: number, receivedAt: number): number =>
  Math.round(Date.parse(serverNow) - (sentAt + receivedAt) / 2);
