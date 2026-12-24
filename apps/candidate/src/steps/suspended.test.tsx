// @vitest-environment happy-dom
// The suspended session (specs/m3a-session-authority.md A-4, §7, W2-5, W2-12; E3, E19, E20; rules 1 and 2): the text of
// the "on hold" screen and no outcome words, the tail of an earlier page carried first through a reload and through a
// login with a tail grant, no token after the window, and the stored session never overwritten by a suspended view.
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { Boot } from '../boot';
import {
  click,
  deferred,
  h1Text,
  mockFetch,
  mount,
  typeInto,
  waitFor,
  waitForButton,
  type Mounted,
} from '../dom.test-helpers';
import {
  createFakeSession,
  routesOf,
  TAIL_TOKEN,
  type FakeSession,
} from '../fake-session.test-helpers';
import { initialState, reducer } from '../flow';
import {
  json,
  LINK_TOKEN,
  LOBBY_TOKEN,
  nonceOf,
  SESSION_ID,
  SESSION_TOKEN,
  viewAt,
} from '../fixtures.test-helpers';
import { fakeDeps, fakeDevice, type FakeDevice } from '../session-fakes.test-helpers';
import { saveSession, SESSION_KEY } from '../session-store';
import { statusCopy } from '../status/copy';
import { commonCopy } from '../i18n/common';
import { lobbyCopy } from '../lobby/copy';

const ORIGIN = 'https://trace-edge-staging.example-sub.workers.dev';
const T0 = Date.parse('2026-10-19T10:00:00.000Z');
const MIN = 60_000;

let app: Mounted | undefined;
let device: FakeDevice;
let edge: FakeSession;

/** The streams' first events: a heartbeat, then an edit typed in the first minute of the outage. */
const TAIL: ClientEventV3[] = [
  { seq: 1, t: 1_000, kind: 'heartbeat' },
  { seq: 2, t: 30_000, kind: 'answer.text', item: 2, p: 0, d: 0, i: 'before', n: nonceOf(2) },
];

const boot = (over: Partial<Boot> = {}): Boot => ({
  linkToken: LINK_TOKEN,
  badLink: false,
  stored: null,
  origin: ORIGIN,
  ...over,
});
const stored = { sessionToken: SESSION_TOKEN, streamId: 'x', view: viewAt(T0) };
/** A reload: the tab holds a session, and the address no link (W2-17). */
const reload = (): Boot => {
  saveSession(stored);
  return boot({ linkToken: null, stored });
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: T0 });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  sessionStorage.clear();
  device = fakeDevice();
  edge = createFakeSession();
  await edge.api.item(SESSION_TOKEN, 2);
  const [stream] = [...edge.streams.keys()];
  await device
    .openBuffer({ api: edge.api, sessionToken: SESSION_TOKEN, sessionId: SESSION_ID })
    .sync({ streamId: stream ?? '', events: TAIL });
  device.log.length = 0;
  edge.calls.length = 0;
});
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const run = async (b: Boot) => {
  const net = mockFetch({
    ...routesOf(edge),
    'POST /v1/invite/resolve': () => json(200, { state: 'started' }),
    'POST /v1/otp/request': () =>
      json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
    'POST /v1/otp/verify': () =>
      json(200, {
        lobbyToken: LOBBY_TOKEN,
        expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
        next: 'start',
      }),
  });
  app = await mount(<App boot={b} deps={fakeDeps(device)} />);
  return { net, container: app.container };
};
const onHold = (c: HTMLElement) =>
  waitFor(() => h1Text(c) === statusCopy['hold.title'].en, 'the on hold screen');
/** The link, the code and the rules; ends with "Start test" pressed. */
const login = async (c: HTMLElement) => {
  await click(await waitForButton(c, lobbyCopy['otp.send'].en));
  const code = await waitFor(
    () => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
    'code',
  );
  await typeInto(code, '123456');
  await click(await waitForButton(c, commonCopy['common.continue'].en));
  await waitFor(() => h1Text(c) === lobbyCopy['rules.title'].en, 'rules');
  await click(
    await waitFor(() => c.querySelector<HTMLInputElement>('input[type="checkbox"]'), 'box'),
  );
  await click(await waitForButton(c, lobbyCopy['start.button'].en));
};

describe('the "on hold" screen', { timeout: 20_000 }, () => {
  it('says what happened and what comes next, and nothing about a result (rules 1, 2)', async () => {
    vi.setSystemTime(T0 + 31 * MIN);
    const { container } = await run(reload());
    await onHold(container);
    const text = container.querySelector('main')?.textContent ?? '';
    expect(text).toContain(
      'Your test is on hold because the connection was lost for too long. Your answers so far are kept. The recruiter will contact you to continue.',
    );
    expect(text).not.toMatch(
      /score|result|pass|fail|reject|disqualif|integrity|flag|suspicious|cheat|band|review|violat/i,
    );
    expect(container.querySelectorAll('main button, main a, main input')).toHaveLength(0);
  });

  it('a reload carries the tail first, then shows the screen, and keeps the stored session as it was', async () => {
    vi.setSystemTime(T0 + 31 * MIN);
    const { container } = await run(reload());
    await onHold(container);
    expect(edge.state()).toBe('suspended_awaiting_reschedule');
    expect(edge.texts.get(2)).toBe('before');
    expect(edge.routes().filter((r) => r !== 'item')).toEqual(['attach', 'carry', 'attach']);
    expect(device.events(SESSION_ID)).toEqual([]);
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? '')).toEqual(stored);
  });

  it('while a tail is on its way it says so, not yet "on hold"', async () => {
    vi.setSystemTime(T0 + 31 * MIN);
    const held = deferred<void>();
    const carry = edge.api.events;
    edge.api.events = async (token, batch) => {
      await held.promise;
      return carry(token, batch);
    };
    const { container } = await run(reload());
    await waitFor(
      () => container.textContent?.includes(lobbyCopy['resolving.restoring'].en),
      'saving line',
    );
    expect(h1Text(container)).toBe(lobbyCopy['resolving.title'].en);
    held.resolve();
    await onHold(container);
  });

  it('a login with a tail grant attaches with that token, carries the tail, then shows the screen', async () => {
    vi.setSystemTime(T0 + 31 * MIN);
    const { net, container } = await run(boot());
    await login(container);
    await onHold(container);
    expect(edge.routes()).toEqual(['start', 'attach', 'carry', 'attach']);
    const session = net.calls.filter((c) => /attach|events/.test(c.path));
    for (const c of session) expect(c.headers['authorization']).toBe(`Bearer ${TAIL_TOKEN}`);
    expect(edge.texts.get(2)).toBe('before');
    // The grant is for the tail only: it is not kept for a reload.
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('a login after the window: the screen at once, no token, no attach, nothing sent', async () => {
    vi.setSystemTime(T0 + 60 * MIN);
    const { container } = await run(boot());
    await login(container);
    await onHold(container);
    expect(edge.routes()).toEqual(['start']);
    expect(edge.texts.get(2)).toBeUndefined();
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    // FX-6: the edit this device still holds never arrived. It stays here, and the page says so.
    expect(container.textContent).toContain(statusCopy['receipt.unsaved'].en);
    expect(device.events(SESSION_ID)).toEqual(TAIL);
  });

  it('FX-6: a login after the window on a device with nothing kept claims no loss', async () => {
    device.stores.clear();
    vi.setSystemTime(T0 + 60 * MIN);
    const { container } = await run(boot());
    await login(container);
    await onHold(container);
    expect(container.textContent).not.toContain(statusCopy['receipt.unsaved'].en);
  });

  it('FX-6: a login on a finished session says what this device still held, then empties it', async () => {
    const [stream] = [...edge.streams.keys()];
    await edge.api.submit(SESSION_TOKEN, { streamId: stream ?? '', finalSeq: 0 });
    for (const says of [true, false]) {
      const { container } = await run(boot());
      await login(container);
      await waitFor(() => h1Text(container) === statusCopy['receipt.title'].en, 'the receipt');
      expect(container.textContent?.includes(statusCopy['receipt.unsaved'].en)).toBe(says);
      expect(device.stores.has(SESSION_ID)).toBe(false);
      expect(device.log.at(-1)).toBe('wipe');
      await app?.unmount();
    }
    app = undefined;
  });

  it('FX-6: a store that fails once is asked again before the receipt empties it', async () => {
    const [stream] = [...edge.streams.keys()];
    await edge.api.submit(SESSION_TOKEN, { streamId: stream ?? '', finalSeq: 0 });
    const { openBuffer } = device;
    let fails = 1;
    device.openBuffer = (d) => {
      const buffer = openBuffer(d);
      const lockedEdits = () => (fails-- > 0 ? Promise.resolve(null) : buffer.lockedEdits());
      return { ...buffer, lockedEdits };
    };
    const { container } = await run(boot());
    await login(container);
    await waitFor(() => h1Text(container) === statusCopy['receipt.title'].en, 'the receipt');
    expect(container.textContent).toContain(statusCopy['receipt.unsaved'].en);
    expect(device.stores.has(SESSION_ID)).toBe(false);
  });

  it('FX-6: a store that never answers holds the screen back for 10 s, no longer', async () => {
    vi.useFakeTimers({
      // The limit is measured with performance.now, so that clock moves with the timers.
      toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'],
      now: T0 + 60 * MIN,
      shouldAdvanceTime: true,
    });
    const { openBuffer } = device;
    let asked = false;
    const lockedEdits = () => {
      asked = true;
      return new Promise<never>(() => {});
    };
    device.openBuffer = (d) => ({ ...openBuffer(d), lockedEdits });
    const { container } = await run(boot());
    await login(container);
    // The 10 s run from the question to the store, which a slow machine reaches late.
    await waitFor(() => asked, 'the store asked');
    await act(() => vi.advanceTimersByTimeAsync(8_000));
    expect(h1Text(container)).toBe(lobbyCopy['rules.title'].en);
    await act(() => vi.advanceTimersByTimeAsync(2_500));
    await onHold(container);
    expect(container.textContent).not.toContain(statusCopy['receipt.unsaved'].en);
  });

  it('says so when some of the latest changes could not be saved, and only then', async () => {
    vi.setSystemTime(T0 + 31 * MIN);
    const deps = fakeDeps(device);
    const losing = (refused: number): typeof deps => ({
      ...deps,
      recover: async (d) => {
        const out = await deps.recover(d);
        return out.kind === 'suspended' ? { ...out, refused } : out;
      },
    });
    for (const refused of [2, 0]) {
      mockFetch(routesOf(edge));
      app = await mount(<App boot={reload()} deps={losing(refused)} />);
      const { container } = app;
      await onHold(container);
      expect(container.textContent?.includes(statusCopy['receipt.unsaved'].en)).toBe(refused > 0);
      expect(statusCopy['receipt.unsaved'].en).toBe(
        'Some of your latest changes may not have been saved.',
      );
      await app.unmount();
    }
    app = undefined;
  });

  it('a tail grant with nothing on this device never claims to be saving answers', async () => {
    device.stores.clear();
    vi.setSystemTime(T0 + 31 * MIN);
    const held = deferred<void>();
    const { attach } = edge.api;
    edge.api.attach = async (token) => {
      const answer = await attach(token);
      await held.promise;
      return answer;
    };
    const { container } = await run(boot());
    await login(container);
    await waitFor(() => edge.routes().includes('attach'), 'the attach');
    expect(container.textContent).not.toContain(lobbyCopy['resolving.restoring'].en);
    held.resolve();
    await onHold(container);
  });

  it('with nothing to carry it shows after one attach', async () => {
    device.stores.clear();
    vi.setSystemTime(T0 + 31 * MIN);
    const { container } = await run(reload());
    await onHold(container);
    expect(edge.routes()).toEqual(['attach']);
  });

  it('the step keeps no token', () => {
    const start = initialState(boot());
    expect(reducer({ ...start, lobbyToken: LOBBY_TOKEN }, { type: 'suspended' })).toEqual({
      lobbyToken: null,
      step: { name: 'suspended' },
      lobby: null,
      device: null,
      support: null,
      practice: false,
    });
  });
});
