// The candidate step machine (specs/m3b-candidate-experience.md §3.1, B-29, B-43; AT-M3b-37; M2 and M3a rules before it): a pure
// reducer. Which screen a link, a login, an answer and a refusal lead to, and what is offered where.
import type { ExtraTimeState, LobbyContext } from '@trace/shared/contracts/candidate';
import { describe, expect, it } from 'vitest';
import type { Boot } from './boot';
import {
  initialState,
  offersStatus,
  reducer,
  withdrawalPath,
  type Action,
  type FlowState,
  type StepName,
} from './flow';
import {
  lobbyContext,
  NO_FLAGS,
  RECEIPT,
  SUPPORT,
  viewAt,
  viewV3At,
} from './fixtures.test-helpers';
import { scheduled } from './schedule/fixtures.test-helpers';

const boot = (over: Partial<Boot> = {}): Boot => ({
  linkToken: null,
  badLink: false,
  stored: null,
  origin: 'https://edge.example.test',
  ...over,
});
const start = initialState(boot({ linkToken: 'A'.repeat(43) }));
const run = (...actions: Action[]): FlowState => actions.reduce(reducer, start);
/** The OTP step: a lobby token is taken only there (B6-3). */
const OTP: Action = { type: 'resolved', res: { state: 'sent', title: 'T', durationMinutes: 30 } };
const login = (next: 'age' | 'consent' | 'deviceCheck' | 'photo' | 'start', lobby?: LobbyContext) =>
  [OTP, { type: 'lobby', lobbyToken: 'a.b.c', next, lobby }] satisfies Action[];
const DEVICE = {
  policyId: 'dev-v1',
  tier: 2,
  inputMethod: 'keyboard',
  browser: { family: 'chrome', major: 140 },
  cameraAvailable: true,
  micAvailable: true,
  network: 'ok',
} as const;
const CHECKED: Action = { type: 'deviceChecked', device: DEVICE };
const declared = (over: Partial<Extract<Action, { type: 'declared' }>> = {}): Action => ({
  type: 'declared',
  extraTime: null,
  flags: NO_FLAGS,
  ...over,
});
const PENDING: ExtraTimeState = {
  status: 'pending',
  requestedPct: 50,
  grantedPct: null,
  decisionDueAt: '2026-10-21T10:00:00.000Z',
};
const NO_CAMERA = { applied: true, cameraOff: true, micMonitoringOff: false };
const live = (view = viewAt(Date.now())): Action => ({
  type: 'session',
  sessionToken: 's.s.s',
  view,
  offsetMs: 0,
  sentAtMono: 0,
});
const RECEIVED: Action = { type: 'receipt', receipt: RECEIPT };
const resolved = (state: string) => run({ type: 'resolved', res: { state } as never });

describe('the order of the steps (B-1, §3.1)', () => {
  it('link → code → age → consent → device check → rules → photo → test → receipt', () => {
    const lobby = lobbyContext();
    const walk: Action[] = [
      ...login('age', lobby),
      { type: 'adult' },
      { type: 'consented' },
      CHECKED,
      declared(),
      live(),
      RECEIVED,
    ];
    const names = walk.map((_a, i) => run(...walk.slice(0, i + 1)).step.name);
    expect(names).toEqual([
      'otp',
      'age',
      'consent',
      'deviceCheck',
      'rules',
      'photo',
      'test',
      'submitted',
    ]);
    expect(run(...walk.slice(0, 5)).step).toEqual({ name: 'rules', declare: true });
    // What the device check found goes with the start; nothing of the lobby outlives it.
    expect(run(...walk.slice(0, 6)).device).toEqual(DEVICE);
    expect(run(...walk.slice(0, 7))).toMatchObject({ lobbyToken: null, lobby: null, device: null });
  });

  it('a login goes to the step the server names (B-43)', () => {
    const at = (next: Parameters<typeof login>[0], lobby = lobbyContext()) =>
      run(...login(next, lobby)).step;
    expect(at('age')).toEqual({ name: 'age' });
    expect(at('consent')).toEqual({ name: 'consent' });
    expect(at('deviceCheck')).toEqual({ name: 'deviceCheck' });
    expect(at('photo', lobbyContext({ accommodationsDeclared: true }))).toEqual({ name: 'photo' });
    // The test runs already, or is over: the start answers which (B-29).
    expect(at('start')).toEqual({ name: 'rules', declare: false });
  });

  it('an unanswered extra-time request waits, also after a reload, until it is answered or taken', () => {
    const asked = run(
      ...login('deviceCheck', lobbyContext()),
      CHECKED,
      declared({ extraTime: PENDING }),
    );
    expect(asked.step).toEqual({ name: 'extraTime', extraTime: PENDING });
    const back = run(
      ...login('photo', lobbyContext({ accommodationsDeclared: true, extraTime: PENDING })),
    );
    expect(back.step).toEqual(asked.step);
    const granted: ExtraTimeState = { ...PENDING, status: 'auto_approved', grantedPct: 25 };
    const taken = reducer(back, { type: 'extraTime', extraTime: granted });
    expect([taken.step, taken.lobby?.extraTime]).toEqual([{ name: 'photo' }, granted]);
  });

  it('the maximum fixed with a request holds from its answer on; an answer that names none changes nothing', () => {
    const asked = (over: object) =>
      run(
        ...login('deviceCheck', lobbyContext({ extraTimeAutoMaxPct: 25 })),
        CHECKED,
        declared({ extraTime: PENDING, ...over }),
      ).lobby?.extraTimeAutoMaxPct;
    expect([asked({ extraTimeAutoMaxPct: 10 }), asked({ extraTimeAutoMaxPct: 0 })]).toEqual([
      10, 0,
    ]);
    expect(asked({})).toBe(25);
  });

  it('no photo step once the camera is switched off, or when nobody here knows whether it is (W2-8)', () => {
    const noPhoto = { name: 'rules', declare: false };
    expect(
      run(...login('deviceCheck', lobbyContext()), CHECKED, declared({ flags: NO_CAMERA })).step,
    ).toEqual(noPhoto);
    const known = { accommodationsDeclared: true };
    expect(run(...login('photo', lobbyContext({ ...known, flags: NO_CAMERA }))).step).toEqual(
      noPhoto,
    );
    expect(run(...login('photo', lobbyContext({ ...known, flags: null }))).step).toEqual(noPhoto);
    expect(run(...login('photo')).step).toEqual(noPhoto);
  });

  it('a late answer moves nothing: a login off the code step (B6-3), a check or a declaration off its own', () => {
    expect(run(...login('age').slice(1))).toBe(start);
    const age = run(...login('age'));
    expect(reducer(age, { type: 'lobby', lobbyToken: 'd.e.f', next: 'start' })).toBe(age);
    expect(reducer(age, CHECKED)).toBe(age);
    expect(reducer(age, declared())).toBe(age);
  });

  it('a session view that carries a receipt shows the receipt', () => {
    expect(run(live(viewAt(Date.now(), { receipt: RECEIPT }))).step).toEqual({
      name: 'submitted',
      receipt: RECEIPT,
    });
  });
});

describe('where a link leads (B-29, AT-M3b-37)', () => {
  it('by the state of the invitation', () => {
    expect(resolved('created').step.name).toBe('otp');
    // A started one keeps the lobby code: a resume, the tail grant and the settle grant depend on it.
    expect(resolved('started').step.name).toBe('otp');
    for (const state of ['submitted', 'withdrawn'])
      expect(resolved(state).step).toEqual({
        name: 'status',
        withdraw: false,
        back: null,
        visit: 0,
      });
    expect(resolved('expired').step).toEqual({ name: 'unavailable', why: 'expired' });
    expect(resolved('revoked').step).toEqual({ name: 'unavailable', why: 'revoked' });
    expect(resolved('blocked_age').step).toEqual({ name: 'blocked' });
  });

  it('the status page is offered at the end of a test and on a link that is over, and nowhere else', () => {
    const missed: Action = {
      type: 'resolved',
      res: { state: 'otp_verified', schedule: scheduled('window_missed') },
    };
    const offering = [
      run(RECEIVED),
      run({ type: 'suspended' }),
      run({ type: 'withdrawn', pending: true }),
      resolved('expired'),
      resolved('revoked'),
      run({ type: 'unavailable', why: 'closed' }),
      run(missed),
      // Moved to a later time after the consent (B-11): "at any time" also means before the lobby opens.
      run({
        type: 'resolved',
        res: { state: 'otp_verified', schedule: scheduled('wait_lobby') },
      }),
    ];
    for (const state of offering) {
      expect(offersStatus(state)).toBe(true);
      const page = reducer(state, { type: 'status' });
      expect(page.step).toEqual({ name: 'status', withdraw: false, back: state.step, visit: 0 });
      expect(reducer(page, { type: 'statusLeft' }).step).toBe(state.step);
    }
    const not = [
      start,
      run(OTP),
      run(live()),
      run({ type: 'unavailable', why: 'invalid' }),
      run({ type: 'unavailable', why: 'no_link' }),
      resolved('blocked_age'),
      run({ type: 'resolved', res: { state: 'sent', schedule: scheduled('wait_lobby') } }),
    ];
    for (const state of not) {
      expect(offersStatus(state)).toBe(false);
      expect(reducer(state, { type: 'status' })).toBe(state);
    }
  });

  it('a login that ran out starts the same page again, with the way back it had', () => {
    const page = reducer(run(RECEIVED), { type: 'status' });
    const again = reducer(page, { type: 'status', withdraw: true });
    expect(again.step).toEqual({
      name: 'status',
      withdraw: true,
      back: { name: 'submitted', receipt: RECEIPT },
      visit: 1,
    });
  });

  it('there is no way back from a status page that the link itself opened', () => {
    const page = resolved('submitted');
    expect(reducer(page, { type: 'statusLeft' })).toBe(page);
  });
});

describe('withdrawing (B-27, §3.6)', () => {
  it('is offered only after the consent, with the token of the step (RE-SEC-3)', () => {
    const lobby = lobbyContext();
    const paths: [FlowState, ReturnType<typeof withdrawalPath>][] = [
      [start, null],
      [run(OTP), null],
      [run(...login('age', lobby)), null],
      [run(...login('consent', lobby)), null],
      [run(...login('deviceCheck', lobby)), 'lobby'],
      [run(...login('deviceCheck', lobby), CHECKED), 'lobby'],
      [run(...login('deviceCheck', lobby), CHECKED, declared()), 'lobby'],
      [run(...login('deviceCheck', lobby), CHECKED, declared({ extraTime: PENDING })), 'lobby'],
      [run(...login('start', lobby)), 'lobby'],
      [run(live()), 'session'],
      [run(RECEIVED), 'status'],
      [run({ type: 'suspended' }), 'status'],
      [run({ type: 'withdrawn', pending: false }), null],
      [resolved('blocked_age'), null],
      [resolved('expired'), null],
    ];
    for (const [state, path] of paths)
      expect([state.step.name, withdrawalPath(state)]).toEqual([state.step.name, path]);
  });

  it('leads to the status page and its code when the token of the step is no good any more', () => {
    const ways: [FlowState, FlowState['step'] | null][] = [
      [run(...login('deviceCheck', lobbyContext())), null],
      [run(live()), null],
      [run(RECEIVED), { name: 'submitted', receipt: RECEIPT }],
    ];
    for (const [state, back] of ways)
      expect(reducer(state, { type: 'status', withdraw: true })).toMatchObject({
        step: { name: 'status', withdraw: true, back },
        support: state.support,
      });
    expect(reducer(run(live()), { type: 'status', withdraw: true }).lobbyToken).toBeNull();
    const age = run(...login('age', lobbyContext()));
    expect(reducer(age, { type: 'status', withdraw: true })).toBe(age);
  });

  it('ends the flow: no token, no lobby, no device summary; the employer’s contact stays for the help panel', () => {
    const state = run(...login('deviceCheck', lobbyContext()), CHECKED, {
      type: 'withdrawn',
      pending: true,
    });
    expect(state).toEqual({
      step: { name: 'withdrawn', pending: true },
      lobbyToken: null,
      lobby: null,
      device: null,
      support: SUPPORT,
      practice: false,
    });
  });
});

describe('the withdrawn screen', () => {
  it('stays, whatever answer comes late; only the status page and a contact are taken', () => {
    const over = run(...login('deviceCheck', lobbyContext()), CHECKED, {
      type: 'withdrawn',
      pending: true,
    });
    const late: Action[] = [
      declared(),
      CHECKED,
      { type: 'error', why: 'step' },
      { type: 'unavailable', why: 'closed' },
      { type: 'withdrawn', pending: false },
      { type: 'extraTime', extraTime: PENDING },
      { type: 'blocked' },
      live(),
      RECEIVED,
    ];
    for (const action of late) expect(reducer(over, action)).toBe(over);
    expect(reducer(over, { type: 'status' }).step.name).toBe('status');
  });
});

describe('the employer’s contact (W0-21)', () => {
  it('comes with the first code and stays to the last screen; a running session brings its own', () => {
    expect(run(OTP).support).toBeNull();
    expect(run(...login('age', lobbyContext())).support).toEqual(SUPPORT);
    expect(run(...login('age', lobbyContext()), live(), RECEIVED).support).toEqual(SUPPORT);
    const other = { email: null, whatsapp: '+919811111111' };
    expect(
      run(live({ ...viewV3At(Date.now()), support: other } as never), RECEIVED).support,
    ).toEqual(other);
    expect(reducer(resolved('submitted'), { type: 'support', support: SUPPORT }).support).toEqual(
      SUPPORT,
    );
    // Another link's screens know nothing of it.
    expect(
      run(...login('age', lobbyContext()), { type: 'resolved', res: { state: 'sent' } }).support,
    ).toBeNull();
  });
});

describe('under 18 (rule 9)', () => {
  const blocked = run(...login('age', lobbyContext()), { type: 'blocked' });

  it('blocked is final: no action moves past it, and nothing of the login is left', () => {
    expect(blocked).toMatchObject({ step: { name: 'blocked' }, lobbyToken: null, lobby: null });
    const others: Action[] = [
      { type: 'adult' },
      { type: 'consented' },
      { type: 'resolving' },
      { type: 'status' },
      { type: 'manage' },
      { type: 'withdrawn', pending: false },
      { type: 'error', why: 'step' },
      CHECKED,
      declared(),
      live(),
      RECEIVED,
      ...login('consent', lobbyContext()),
    ];
    for (const action of others) expect(reducer(blocked, action)).toBe(blocked);
  });

  it('the practice test stays open to them (Q37), and leads back to the same screen', () => {
    const open = reducer(blocked, { type: 'practice', open: true });
    expect([open.practice, open.step]).toEqual([true, blocked.step]);
    expect(reducer(open, { type: 'practice', open: false })).toEqual(blocked);
  });
});

describe('the practice test (B-2)', () => {
  it('lies over the code screen, and a login closes it', () => {
    const open = reducer(run(OTP), { type: 'practice', open: true });
    expect([open.practice, open.step.name]).toEqual([true, 'otp']);
    expect(reducer(open, { type: 'lobby', lobbyToken: 'a.b.c', next: 'age' }).practice).toBe(false);
  });

  it('is not offered once a step of the real test began', () => {
    const steps: FlowState[] = [
      start,
      run(...login('age', lobbyContext())),
      run(...login('consent', lobbyContext())),
      run(live()),
      run(RECEIVED),
    ];
    for (const state of steps) expect(reducer(state, { type: 'practice', open: true })).toBe(state);
  });
});

describe('the self-reschedule (M2, lead decision g; M3b B-11)', () => {
  const drive: Action = {
    type: 'resolved',
    res: { state: 'otp_verified', schedule: scheduled('lobby_open') },
  };
  it('is offered on the code screen and while an extra-time request waits', () => {
    const waiting = run(drive, {
      type: 'lobby',
      lobbyToken: 'a.b.c',
      next: 'photo',
      lobby: lobbyContext({ accommodationsDeclared: true, extraTime: PENDING }),
    });
    const names = (states: FlowState[]): StepName[] =>
      states.map((s) => reducer(s, { type: 'manage' }).step.name);
    expect(names([run(drive), waiting])).toEqual(['manage', 'manage']);
    expect(names([run(OTP), run(...login('age', lobbyContext()))])).toEqual(['otp', 'age']);
  });
});
