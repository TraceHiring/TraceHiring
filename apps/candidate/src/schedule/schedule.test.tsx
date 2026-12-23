// @vitest-environment happy-dom
// M2 candidate schedule screens (specs/m2-scheduling-invites.md §6.5, R5-23, R5-63, R5-64 b; lead decisions g, h;
// candidate side of AT-M2-09 and AT-M2-36, AT-M2-28's candidate regression). A fake edge (mocked fetch) answers
// resolve with each phase: the invitation `state` decides first (blocked_age stays terminal, rule 9; a started row
// is never shown a phase), `wait_lobby` shows the times and sends no code, `lobby_open` is D1's OTP step with the
// test time and "Can't make this time?", the missed phases show their screens, `closed` the ended screen with no
// manage entry, a null schedule is D1's path unchanged. 409 `lobby_closed` resolves again; 409
// `outside_start_window` keeps the candidate on the rules with the start window. No seat count anywhere (rule 5).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { Boot } from '../boot';
import { COPY } from '../copy';
import {
  buttonByText,
  deferred,
  h1Text,
  mockFetch,
  mount,
  settle,
  typeInto,
  waitFor,
  waitForButton,
  type Mounted,
} from '../dom.test-helpers';
import { initialState, reducer, type Action, type FlowState } from '../flow';
import { json, LINK_TOKEN, LOBBY_TOKEN, lobbyContext } from '../fixtures.test-helpers';
import { statusCopy } from '../status/copy';
import { driveResolve, openWindow, scheduled, SLOT_A_STARTS } from './fixtures.test-helpers';
import { pressFocused as click } from '../steps/screens.test-helpers';
import { istTime } from './time';

const ORIGIN = 'https://trace-edge-staging.example-sub.workers.dev';
const boot: Boot = { linkToken: LINK_TOKEN, badLink: false, stored: null, origin: ORIGIN };

/** Words that would tell a candidate about seats or other people (rule 5) or an outcome (rule 2). */
const COUNT_OR_OUTCOME =
  /\b\d+\s*(?:seats?|places?|spots?|left|remaining|booked|candidates?)\b|\b(?:seats?|capacity|reject(?:ed)?)\b/i;

let app: Mounted | undefined;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const OTP_SENT = { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' };

describe('step machine: state first, then the schedule phase (R5-64 b)', () => {
  const start = initialState(boot);
  const run = (...actions: Action[]): FlowState => actions.reduce(reducer, start);
  const resolved = (res: unknown) => run({ type: 'resolved', res: res as never });

  it('routes each phase of a pending drive invitation', () => {
    for (const state of ['created', 'sent', 'otp_verified'] as const) {
      expect(resolved(driveResolve(scheduled('wait_lobby'), state)).step.name).toBe('schedule');
      expect(resolved(driveResolve(scheduled('lobby_open'), state)).step.name).toBe('otp');
      expect(resolved(driveResolve(scheduled('window_missed'), state)).step.name).toBe('schedule');
      expect(resolved(driveResolve(scheduled('reschedule_offer'), state)).step.name).toBe(
        'schedule',
      );
      expect(resolved(driveResolve(scheduled('closed'), state)).step).toEqual({
        name: 'unavailable',
        why: 'closed',
      });
    }
  });

  it('a null or absent schedule is the D1 path unchanged (lead decision h)', () => {
    for (const res of [{ state: 'sent', schedule: null }, { state: 'sent' }]) {
      const s = resolved(res);
      expect(s.step).toEqual({ name: 'otp' });
      expect(s.schedule).toBeUndefined();
    }
  });

  it('the state wins over any schedule: started, finished and blocked rows are never shown a phase', () => {
    expect(
      resolved({ ...driveResolve(scheduled('window_missed')), state: 'started' }).step,
    ).toEqual({
      name: 'otp',
      title: 'Synthetic drive test',
      durationMinutes: 30,
    });
    expect(resolved({ ...driveResolve(scheduled('lobby_open')), state: 'submitted' }).step).toEqual(
      { name: 'status', withdraw: false, back: null, visit: 0 }, // M3b B-29
    );
    const blocked = resolved({
      ...driveResolve(scheduled('reschedule_offer')),
      state: 'blocked_age',
    });
    expect(blocked).toMatchObject({ step: { name: 'blocked' }, lobbyToken: null });
    // Rule 9: blocked stays terminal, also against the M2 actions.
    for (const action of [
      { type: 'manage' },
      { type: 'resolved', res: driveResolve(scheduled('lobby_open')) },
      { type: 'rescheduled', slotStartsAt: SLOT_A_STARTS },
    ] as Action[])
      expect(reducer(blocked, action)).toBe(blocked);
  });

  it('keeps the schedule through the lobby steps and drops it with the session', () => {
    const lobby = run(
      { type: 'resolved', res: driveResolve(scheduled('lobby_open')) },
      { type: 'lobby', lobbyToken: 'a.b.c', next: 'deviceCheck', lobby: lobbyContext() },
    );
    expect(lobby.step.name).toBe('deviceCheck');
    expect(lobby.schedule?.phase).toBe('lobby_open');
    expect(reducer(lobby, { type: 'unavailable', why: 'closed' }).schedule).toBeUndefined();
  });

  it('opens the self-reschedule only for a drive invitation that is not closed', () => {
    for (const phase of [
      'wait_lobby',
      'lobby_open',
      'window_missed',
      'reschedule_offer',
    ] as const) {
      const s = run({ type: 'resolved', res: driveResolve(scheduled(phase)) }, { type: 'manage' });
      expect(s.step, phase).toEqual({ name: 'manage' });
    }
    const d1 = run({ type: 'resolved', res: { state: 'sent' } });
    expect(reducer(d1, { type: 'manage' })).toBe(d1);
    const closed = run({ type: 'resolved', res: driveResolve(scheduled('closed')) });
    expect(reducer(closed, { type: 'manage' })).toBe(closed);
    // Not from inside the lobby either: once a lobby token exists, the entry is gone.
    const inLobby = run(
      { type: 'resolved', res: driveResolve(scheduled('lobby_open')) },
      { type: 'lobby', lobbyToken: 'a.b.c', next: 'age' },
    );
    expect(reducer(inLobby, { type: 'manage' })).toBe(inLobby);
  });

  // B6-3: a lobby code verified after the candidate chose "Can't make this time?" must not pull them out of the
  // self-reschedule into the lobby; a lobby token is taken only on the OTP step.
  it('a late lobby answer does not move the candidate off the manage screen', () => {
    const manage = run(
      { type: 'resolved', res: driveResolve(scheduled('lobby_open')) },
      { type: 'manage' },
    );
    expect(manage.step).toEqual({ name: 'manage' });
    const after = reducer(manage, { type: 'lobby', lobbyToken: 'a.b.c', next: 'age' });
    expect(after).toBe(manage);
    expect(after.lobbyToken).toBeNull();
    // Nor from a schedule screen, which never asked for a lobby code.
    const waiting = run({ type: 'resolved', res: driveResolve(scheduled('wait_lobby')) });
    expect(reducer(waiting, { type: 'lobby', lobbyToken: 'a.b.c', next: 'age' })).toBe(waiting);
    // The OTP step still takes it (D1's path and the drive lobby).
    const otp = run({ type: 'resolved', res: driveResolve(scheduled('lobby_open')) });
    expect(reducer(otp, { type: 'lobby', lobbyToken: 'a.b.c', next: 'age' }).step).toEqual({
      name: 'age',
    });
  });

  it('a done reschedule forgets the link state', () => {
    const s = run(
      { type: 'resolved', res: driveResolve(scheduled('reschedule_offer')) },
      { type: 'manage' },
      { type: 'rescheduled', slotStartsAt: SLOT_A_STARTS },
    );
    expect(s).toEqual({
      step: { name: 'rescheduled', slotStartsAt: SLOT_A_STARTS },
      lobbyToken: null,
      lobby: null,
      device: null,
      support: null,
      practice: false,
    });
  });
});

describe('schedule screens against a fake edge', () => {
  it('wait_lobby: the times in IST, no code sent, "Check again" resolves again into the lobby', async () => {
    let phase: 'wait_lobby' | 'lobby_open' = 'wait_lobby';
    const edge = mockFetch({
      'POST /v1/invite/resolve': () => json(200, driveResolve(scheduled(phase))),
    });
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await waitFor(() => h1Text(container) === COPY.schedule.waitTitle, 'wait screen');
    const text = container.textContent ?? '';
    expect(text).toContain(istTime(SLOT_A_STARTS));
    expect(text).toContain(istTime(scheduled('wait_lobby').lobbyOpensAt ?? ''));
    expect(text).toContain(COPY.schedule.enterFrom);
    expect(text).toMatch(/IST/);
    expect(text).not.toMatch(COUNT_OR_OUTCOME);
    expect(container.querySelector('time')?.getAttribute('datetime')).toBe(SLOT_A_STARTS);
    expect(document.activeElement).toBe(container.querySelector('h1'));
    expect(buttonByText(container, COPY.manage.entry)).toBeDefined();
    expect(buttonByText(container, COPY.otp.send)).toBeUndefined();
    expect(edge.paths()).toEqual(['POST /v1/invite/resolve']);

    phase = 'lobby_open';
    await click(await waitForButton(container, COPY.schedule.checkAgain));
    await waitFor(() => h1Text(container) === COPY.otp.title, 'otp step');
    expect(container.textContent).toContain(COPY.schedule.otpWhen(istTime(SLOT_A_STARTS)));
    expect(buttonByText(container, COPY.manage.entry)).toBeDefined();
    expect(edge.paths()).toEqual(['POST /v1/invite/resolve', 'POST /v1/invite/resolve']);
  });

  it('open window: when it opens and the time to start by', async () => {
    const schedule = openWindow('wait_lobby');
    mockFetch({ 'POST /v1/invite/resolve': () => json(200, driveResolve(schedule)) });
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await waitFor(() => h1Text(container) === COPY.schedule.waitTitle, 'wait screen');
    const text = container.textContent ?? '';
    expect(text).toContain(COPY.schedule.startFrom);
    expect(text).toContain(COPY.schedule.startBy);
    expect(text).toContain(istTime(schedule.lobbyOpensAt ?? ''));
    expect(text).toContain(istTime(schedule.startWindowEndsAt ?? ''));
    expect(text).not.toContain(COPY.schedule.testTime);
  });

  it('wait_lobby: whoever entered a code before can reach the status page and withdraw (B-27)', async () => {
    for (const [state, offered] of [
      ['otp_verified', true],
      ['sent', false],
    ] as const) {
      mockFetch({
        'POST /v1/invite/resolve': () => json(200, driveResolve(scheduled('wait_lobby'), state)),
      });
      app = await mount(<App boot={boot} />);
      const { container } = app;
      await waitFor(() => h1Text(container) === COPY.schedule.waitTitle, 'waiting screen');
      expect(buttonByText(container, statusCopy['status.entry'].en) !== undefined).toBe(offered);
      await app.unmount();
    }
    app = undefined;
  });

  it('window_missed and reschedule_offer: each screen offers the manage entry (lead decision g)', async () => {
    mockFetch({
      'POST /v1/invite/resolve': () => json(200, driveResolve(scheduled('window_missed'))),
    });
    app = await mount(<App boot={boot} />);
    let { container } = app;
    await waitFor(() => h1Text(container) === COPY.schedule.missedTitle, 'missed screen');
    expect(container.textContent).toContain(COPY.schedule.missed);
    expect(container.textContent).not.toMatch(COUNT_OR_OUTCOME);
    expect(buttonByText(container, COPY.manage.entry)).toBeDefined();
    await app.unmount();

    mockFetch({
      'POST /v1/invite/resolve': () => json(200, driveResolve(scheduled('reschedule_offer'))),
    });
    app = await mount(<App boot={boot} />);
    container = app.container;
    await waitFor(() => h1Text(container) === COPY.schedule.missedTitle, 'offer screen');
    expect(container.textContent).toContain(COPY.schedule.offer);
    // The change of the time, and the status page for a candidate who had agreed and wants to withdraw (M3b B-29).
    expect([...container.querySelectorAll('main button')].map((b) => b.textContent)).toEqual([
      COPY.manage.entry,
      statusCopy['status.entry'].en,
    ]);
  });

  it('closed: the ended screen, no manage entry and no code', async () => {
    const edge = mockFetch({
      'POST /v1/invite/resolve': () => json(200, driveResolve(scheduled('closed'))),
    });
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await waitFor(() => h1Text(container) === COPY.unavailable.title, 'ended screen');
    expect(container.textContent).toContain(COPY.unavailable.closed);
    expect(buttonByText(container, COPY.manage.entry)).toBeUndefined();
    expect([...container.querySelectorAll('main button')].map((b) => b.textContent)).toEqual([
      statusCopy['status.entry'].en,
    ]);
    expect(edge.paths()).toEqual(['POST /v1/invite/resolve']);
  });

  it('a D1 invitation (schedule null) keeps the D1 OTP step: no test time, no manage entry', async () => {
    mockFetch({
      'POST /v1/invite/resolve': () =>
        json(200, { state: 'sent', title: 'Synthetic test', durationMinutes: 30, schedule: null }),
    });
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await waitFor(() => h1Text(container) === COPY.otp.title, 'otp step');
    expect(buttonByText(container, COPY.manage.entry)).toBeUndefined();
    expect(container.textContent).not.toMatch(/IST/);
  });

  it('a started drive row resumes through the OTP step and is never shown a phase', async () => {
    mockFetch({
      'POST /v1/invite/resolve': () =>
        json(200, { state: 'started', title: 'Synthetic drive test', schedule: null }),
    });
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await waitFor(() => h1Text(container) === COPY.otp.title, 'otp step');
    expect(buttonByText(container, COPY.manage.entry)).toBeUndefined();
  });

  it('409 lobby_closed on the code request resolves the link again and shows the current phase', async () => {
    let phase: 'lobby_open' | 'reschedule_offer' = 'lobby_open';
    const edge = mockFetch({
      'POST /v1/invite/resolve': () => json(200, driveResolve(scheduled(phase))),
      'POST /v1/otp/request': () => {
        phase = 'reschedule_offer';
        return json(409, { error: 'lobby_closed' });
      },
    });
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await click(await waitForButton(container, COPY.otp.send));
    await waitFor(() => h1Text(container) === COPY.schedule.missedTitle, 'offer screen');
    expect(edge.paths()).toEqual([
      'POST /v1/invite/resolve',
      'POST /v1/otp/request',
      'POST /v1/invite/resolve',
    ]);
    // The lobby code keeps D1's body: no purpose.
    expect(edge.calls[1]?.body).toEqual({ token: LINK_TOKEN });
  });

  // B6-3: while a lobby code is being checked, "Can't make this time?" cannot be pressed, so the answer cannot land
  // after the candidate has moved to the self-reschedule.
  it('the manage entry is disabled while a lobby code is being checked', async () => {
    const held = deferred<Response>();
    mockFetch({
      'POST /v1/invite/resolve': () => json(200, driveResolve(scheduled('lobby_open'))),
      'POST /v1/otp/request': () => json(200, OTP_SENT),
      'POST /v1/otp/verify': () => held.promise,
    });
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await click(await waitForButton(container, COPY.otp.send));
    const input = await waitFor(
      () => container.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
      'code input',
    );
    expect(buttonByText(container, COPY.manage.entry)?.disabled).toBe(false);
    await typeInto(input, '123456');
    await click(await waitForButton(container, COPY.otp.verify));
    await waitFor(() => buttonByText(container, COPY.otp.verify)?.disabled, 'verify in flight');
    const entry = buttonByText(container, COPY.manage.entry);
    expect(entry?.disabled).toBe(true);
    await click(entry as HTMLElement);
    expect(h1Text(container)).toBe(COPY.otp.title);

    held.resolve(
      json(200, { lobbyToken: LOBBY_TOKEN, expiresAt: '2026-12-01T04:46:00.000Z', next: 'age' }),
    );
    await waitFor(() => h1Text(container) === COPY.age.title, 'age step');
  });

  it('409 outside_start_window keeps the candidate on the rules and says when the test can start', async () => {
    const edge = mockFetch({
      'POST /v1/invite/resolve': () => json(200, driveResolve(scheduled('lobby_open'))),
      'POST /v1/otp/request': () => json(200, OTP_SENT),
      'POST /v1/otp/verify': () =>
        json(200, {
          lobbyToken: LOBBY_TOKEN,
          expiresAt: '2026-12-01T04:46:00.000Z',
          next: 'start',
        }),
      'POST /v1/session/start': () => json(409, { error: 'outside_start_window' }),
    });
    app = await mount(<App boot={boot} />);
    const { container } = app;
    await click(await waitForButton(container, COPY.otp.send));
    const input = await waitFor(
      () => container.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
      'code input',
    );
    await typeInto(input, '123456');
    await click(await waitForButton(container, COPY.otp.verify));
    await waitFor(() => h1Text(container) === COPY.rules.title, 'rules step');
    const startText = COPY.rules.startBetween(
      istTime(SLOT_A_STARTS),
      istTime(scheduled('lobby_open').startWindowEndsAt ?? ''),
    );
    expect(container.textContent).toContain(startText);
    await click(container.querySelector<HTMLInputElement>('input[type="checkbox"]') as HTMLElement);
    await click(await waitForButton(container, COPY.rules.start));
    await waitFor(
      () =>
        container.querySelector('[role="alert"]')?.textContent?.includes(COPY.rules.outsideWindow),
      'outside window message',
    );
    await settle(20);
    expect(h1Text(container)).toBe(COPY.rules.title);
    expect(edge.calls.at(-1)?.headers['authorization']).toBe(`Bearer ${LOBBY_TOKEN}`);
    // Pressing Start test again is allowed (the lobby token is still in memory).
    expect(buttonByText(container, COPY.rules.start)?.disabled).toBe(false);
  });
});
