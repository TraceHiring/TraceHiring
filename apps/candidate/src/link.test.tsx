// @vitest-environment happy-dom
// W2-17 (CLAUDE.md rule 5; specs/m3a-session-authority.md §1.8): a link never opens another link's session. The hash of
// the link is stored with the session; a page opened with another link (or with a session of unknown link) forgets the
// stored session and starts from the link; a link that arrives in an open page leaves the address bar at once and is
// handled the same way in every step. The device's store is never deleted by it. Synthetic data only.
import { act, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { linkHashOf, readBoot, type Boot } from './boot';
import {
  click,
  deferred,
  fakeCamera,
  fakeCanvasAndVideo,
  h1Text,
  loadedBy,
  mockFetch,
  mount,
  settle,
  sha256HexOf,
  typeInto,
  waitFor,
  waitForButton,
  type Mounted,
} from './dom.test-helpers';
import { createFakeSession, routesOf, type FakeSession } from './fake-session.test-helpers';
import {
  json,
  LINK_TOKEN,
  LOBBY_TOKEN,
  NOTICE,
  SESSION_ID,
  lobbyContext,
  SESSION_TOKEN,
} from './fixtures.test-helpers';
import { deviceCheckCopy } from './device-check/copy';
import { dropConsent, isProof, type ConsentProof } from './media/consent';
import { driveResolve, scheduled } from './schedule/fixtures.test-helpers';
import { fakeDeps, fakeDevice, type FakeDevice } from './session-fakes.test-helpers';
import type { SessionDeps } from './session-deps';
import { saveSession, seenLately, SESSION_KEY } from './session-store';
import { lobbyCopy } from './lobby/copy';
import { statusCopy } from './status/copy';
import { commonCopy } from './i18n/common';
import { scheduleCopy } from './schedule/copy';
import { testCopy } from './test/copy';
import { say } from './i18n/define';

/** Every consent proof the page makes, in order. */
const made = vi.hoisted(() => [] as (object | null)[]);
vi.mock('./media/consent', async (original) => {
  const real = await original<typeof import('./media/consent')>();
  return {
    ...real,
    proofFromLobby: (next: Parameters<typeof real.proofFromLobby>[0]) => {
      const proof = real.proofFromLobby(next);
      made.push(proof);
      return proof;
    },
  };
});

const ORIGIN = 'https://trace-edge-staging.example-sub.workers.dev';
const OTHER_LINK = 'C'.repeat(43);
const TITLE = 'Synthetic aptitude test';
const OTHER_TITLE = 'Another synthetic test';

let app: Mounted | undefined;
let device: FakeDevice;
/** In the place of the fake recovery, if set. */
let recovery: SessionDeps['recover'] | undefined;
let edge: FakeSession;
let net: ReturnType<typeof mockFetch>;

/** Puts a session of this tab into its storage, as the page of `link` left it (null: a page from before W2-17). */
const store = async (link: string | null) =>
  saveSession({
    sessionToken: SESSION_TOKEN,
    streamId: 'x',
    view: createFakeSession().view(),
    ...(link === null ? {} : { linkHash: await linkHashOf(link) }),
  });
const raw = () => sessionStorage.getItem(SESSION_KEY);

/** Opens the page as a browser does: the address is in the address bar, then main.tsx reads it. */
const openAt = async (
  address: string,
  next = 'start',
  extra: Parameters<typeof mockFetch>[0] = {},
) => {
  history.replaceState(null, '', address);
  const boot: Boot = { ...readBoot(), origin: ORIGIN };
  expect(location.href).toBe(`${location.origin}/i`);
  net = mockFetch({
    ...routesOf(edge),
    'POST /v1/invite/resolve': (req) =>
      json(200, {
        state: 'sent',
        title: (req.body as { token: string }).token === OTHER_LINK ? OTHER_TITLE : TITLE,
      }),
    'POST /v1/otp/request': () =>
      json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
    'POST /v1/otp/verify': () =>
      json(200, {
        lobbyToken: LOBBY_TOKEN,
        expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
        next,
        lobby: lobbyContext({ accommodationsDeclared: next === 'photo' }),
      }),
    'GET /v1/lobby/notice': () => json(200, NOTICE),
    'POST /v1/lobby/age': () => json(403, { error: 'not_eligible' }),
    ...extra,
  });
  app = await mount(
    <StrictMode>
      <App boot={boot} deps={{ ...fakeDeps(device), ...(recovery && { recover: recovery }) }} />
    </StrictMode>,
  );
  return app.container;
};
/** The same with a link's fragment, or without a link. */
const open = (fragment: string | null, ...rest: [string?, Parameters<typeof mockFetch>[0]?]) =>
  openAt(fragment === null ? '/i' : `/i#${fragment}`, ...rest);
/** Someone opens a link in this very tab: the browser changes the fragment and tells the page. */
const arrive = (fragment: string) =>
  act(async () => {
    const before = location.hash;
    location.hash = fragment;
    if (before !== location.hash) window.dispatchEvent(new Event('hashchange'));
    expect(location.hash).toBe(''); // out of the address bar before anything else happens
  });
const inTest = (c: HTMLElement) => waitFor(() => h1Text(c) === TITLE, 'the test');
/** The start screen of a link's own flow. */
const startsWith = (c: HTMLElement, title: string) =>
  waitFor(
    () =>
      h1Text(c) === lobbyCopy['otp.title'].en &&
      c.textContent?.includes(say(lobbyCopy['otp.invitedTo'], 'en', { title })),
    `the flow of "${title}"`,
  );
const toRules = async (c: HTMLElement) => {
  await click(await waitForButton(c, lobbyCopy['otp.send'].en));
  const code = await waitFor(
    () => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
    'code',
  );
  await typeInto(code, '123456');
  await click(await waitForButton(c, commonCopy['common.continue'].en));
};
const pressStart = async (c: HTMLElement) => {
  await waitFor(() => h1Text(c) === lobbyCopy['rules.title'].en, 'rules');
  await click(
    await waitFor(() => c.querySelector<HTMLInputElement>('input[type="checkbox"]'), 'box'),
  );
  await click(await waitForButton(c, lobbyCopy['start.button'].en));
};
const attaches = () => net.paths().filter((p) => p === 'POST /v1/session/attach').length;
const resolved = () =>
  net.calls
    .filter((k) => k.path === '/v1/invite/resolve')
    .map((k) => (k.body as { token: string }).token);

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  loadedBy('reload'); // the load that may go on with the stored session, so nothing below passes for want of it
  sessionStorage.clear();
  device = fakeDevice();
  recovery = undefined;
  edge = createFakeSession();
});
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  history.replaceState(null, '', '/');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type State = 'live' | 'submitted' | 'on hold';
/** Brings the edge's session into a state. */
const make = async (state: State) => {
  if (state === 'on hold') {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 31 * 60_000 });
  } else if (state === 'submitted') {
    const [stream] = [...edge.streams.keys()];
    await edge.api.submit(SESSION_TOKEN, { streamId: stream ?? '', finalSeq: 0 });
  }
};

describe('W2-17: a page opened with a link', { timeout: 20_000 }, () => {
  it.each<State>(['live', 'submitted', 'on hold'])(
    'another link in a tab with a %s session: the session is forgotten, the link decides',
    async (state) => {
      // Stored after the clock was moved, so it is a page of a moment ago and the comparison of the links decides (W2L-1).
      await make(state);
      await store(LINK_TOKEN);
      expect(seenLately()).toBe(true);
      const c = await open(OTHER_LINK);
      await startsWith(c, OTHER_TITLE);
      expect(raw()).toBeNull();
      expect(attaches()).toBe(0);
      expect(resolved()).toEqual([OTHER_LINK]);
      expect(device.log).not.toContain('wipe');
    },
  );

  it('the same link keeps the session: it goes on where it was', async () => {
    await store(LINK_TOKEN);
    const c = await open(LINK_TOKEN);
    await inTest(c);
    expect(resolved()).toEqual([]);
    expect(attaches()).toBe(1);
    expect(JSON.parse(raw() ?? '{}')).toMatchObject({ linkHash: await linkHashOf(LINK_TOKEN) });
  });

  it('a session stored before the hash existed is not opened by a link', async () => {
    await store(null);
    const c = await open(LINK_TOKEN);
    await startsWith(c, TITLE);
    expect(raw()).toBeNull();
    expect(edge.calls).toEqual([]);
  });

  it.each([
    ['with its hash', LINK_TOKEN],
    ['from before the hash existed', null],
  ])('without a link (a plain reload) the stored session %s is used', async (_what, link) => {
    await store(link);
    const c = await open(null);
    await inTest(c);
    expect(attaches()).toBe(1);
    expect(JSON.parse(raw() ?? '{}').linkHash).toBe(
      link === null ? undefined : await linkHashOf(link),
    );
  });

  // Security re-review: whose damaged link it was is unknown, and the reload after it has no link at all.
  it('a damaged link opens no session either and says so; nor does the reload after it', async () => {
    await store(LINK_TOKEN);
    const c = await open(OTHER_LINK.slice(1));
    await waitFor(
      () => c.textContent?.includes(lobbyCopy['unavailable.invalid'].en),
      'the invalid screen',
    );
    await settle(50);
    expect(net.calls).toEqual([]);
    expect(raw()).toBeNull();
    await app?.unmount();
    const again = await open(null);
    await waitFor(
      () => again.textContent?.includes(lobbyCopy['unavailable.no_link'].en),
      'the no-link screen',
    );
    expect(net.calls).toEqual([]);
  });

  // FX-1: only the app's own page with a well-formed link, or with nothing at all, is no damaged link.
  it.each([
    ['an empty fragment', '/i#'],
    ['a query and no link', '/i?from=mail'],
    ['an empty query', '/i?'],
    ['another path', '/'],
    ['a path that goes on', '/i/'],
    ['another path with a link', `/x#${LINK_TOKEN}`],
    ['the link in the path', `/i%23${OTHER_LINK}`],
    ['the link in the query', `/i?${OTHER_LINK}`],
    ['more than a link', `/i#${LINK_TOKEN}?from=mail`],
  ])('FX-1: an address with %s opens no session, nor does the reload', async (_what, address) => {
    await store(LINK_TOKEN);
    const c = await openAt(address); // and leaves the address bar
    await waitFor(
      () => c.textContent?.includes(lobbyCopy['unavailable.invalid'].en),
      'the invalid screen',
    );
    await settle(50);
    expect(net.calls).toEqual([]);
    expect(raw()).toBeNull();
    await app?.unmount();
    const again = await open(null);
    await waitFor(
      () => again.textContent?.includes(lobbyCopy['unavailable.no_link'].en),
      'the no-link screen',
    );
    expect(net.calls).toEqual([]);
    expect(device.log).not.toContain('wipe');
  });

  it('FX-1: the session is forgotten with the address, before anything is shown', async () => {
    await store(LINK_TOKEN);
    history.replaceState(null, '', '/i#');
    expect(readBoot()).toMatchObject({ badLink: true, stored: null });
    expect(raw()).toBeNull(); // a reload from here on finds a bare page and nothing stored
  });

  it('FX-1: a query beside a well-formed link changes nothing: the link opens, its session too', async () => {
    const c = await openAt(`/i?from=mail#${LINK_TOKEN}`);
    await startsWith(c, TITLE);
    expect(resolved()).toEqual([LINK_TOKEN]);
    await app?.unmount();
    await store(LINK_TOKEN);
    await inTest(await openAt(`/i?from=mail#${LINK_TOKEN}`));
    expect(resolved()).toEqual([]);
    await app?.unmount();
    // The query is gone with the link, so the reload after it is a plain one.
    await inTest(await openAt(location.pathname + location.search + location.hash));
    await app?.unmount();
    await startsWith(await openAt(`/i?from=mail#${OTHER_LINK}`), OTHER_TITLE);
    expect(raw()).toBeNull();
  });

  // Security re-review: the browser may bring a whole page back from memory, with its candidate's answers and token.
  it('a page the browser restores from memory shows nothing, sends nothing and loads again', async () => {
    await store(LINK_TOKEN);
    const c = await open(null);
    await inTest(c);
    const reload = vi.spyOn(location, 'reload').mockImplementation(() => undefined);
    const show = (persisted: boolean) =>
      act(async () => {
        const event = Object.assign(new Event('pageshow'), { persisted });
        window.dispatchEvent(event);
      });
    await show(false); // the first load of every page
    expect(reload).not.toHaveBeenCalled();
    expect(h1Text(c)).toBe(TITLE);
    await show(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(c.textContent).toBe('');
    const sent = net.calls.length;
    await settle(2_500);
    expect(net.calls).toHaveLength(sent);
    // The browser calls that load a reload: the session of the tab, if it is still there, goes on.
    await app?.unmount();
    loadedBy('reload');
    await inTest(await open(null));
  });

  it('a start stores the SHA-256 of its link, never the link; a reload with that link finds the session', async () => {
    const c = await open(LINK_TOKEN);
    await toRules(c);
    await pressStart(c);
    await inTest(c);
    const hash = await sha256HexOf(new TextEncoder().encode(LINK_TOKEN));
    expect(JSON.parse(raw() ?? '{}').linkHash).toBe(hash);
    expect(Object.entries(sessionStorage).flat().join(' ')).not.toContain(LINK_TOKEN);
    await app?.unmount();
    const again = await open(LINK_TOKEN);
    await inTest(again);
    expect(resolved()).toEqual([]);
  });
});

describe('FX-1, F-M3a-8: a page opened with nothing in its address', { timeout: 20_000 }, () => {
  const asksForLink = (c: HTMLElement) =>
    waitFor(
      () => c.textContent?.includes(lobbyCopy['unavailable.no_link'].en),
      'the no-link screen',
    );

  it.each(['reload', 'back_forward'] as const)(
    'goes on with the session of its tab when the browser says "%s"',
    async (type) => {
      await store(LINK_TOKEN);
      loadedBy(type);
      await inTest(await open(null));
      expect(attaches()).toBe(1);
    },
  );

  it.each(['navigate', 'prerender', undefined] as const)(
    'opens nothing when it says "%s", nor does the reload after it; the device keeps its store',
    async (type) => {
      await store(LINK_TOKEN);
      loadedBy(type);
      const c = await open(null);
      await asksForLink(c);
      expect(raw()).toBeNull();
      await app?.unmount();
      loadedBy('reload');
      await asksForLink(await open(null));
      expect(net.calls).toEqual([]);
      expect(device.log.filter((l) => /^(?:wipe|drop)/.test(l))).toEqual([]);
    },
  );

  it('opens nothing in a browser that cannot be asked', async () => {
    await store(LINK_TOKEN);
    vi.spyOn(performance, 'getEntriesByType').mockImplementation(() => {
      throw new TypeError('not there');
    });
    await asksForLink(await open(null));
    expect(raw()).toBeNull();
  });

  it('a link keeps its own rule, however the page was loaded', async () => {
    await store(LINK_TOKEN);
    loadedBy('navigate');
    await inTest(await open(LINK_TOKEN));
    expect(resolved()).toEqual([]);
  });

  it('is asked once: a page that restored its session tries again by itself and goes on', async () => {
    await store(LINK_TOKEN);
    edge.net.up = false;
    const c = await open(null);
    const again = await waitForButton(c, commonCopy['common.retry'].en);
    loadedBy('navigate');
    edge.net.up = true;
    await click(again);
    await inTest(c);
    expect(raw()).not.toBeNull();
  });

  it('a page that started its session itself goes on after a network error', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    loadedBy('navigate');
    const { recover } = fakeDeps(device);
    let gaveUp = false;
    recovery = async (d) => {
      if (gaveUp) return recover(d);
      gaveUp = true;
      return { kind: 'end', why: 'network', refused: 0 };
    };
    const c = await open(null);
    await asksForLink(c);
    await arrive(LINK_TOKEN);
    await startsWith(c, TITLE);
    await toRules(c);
    await pressStart(c);
    await waitFor(() => gaveUp, 'the network error');
    expect(raw()).not.toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await inTest(c);
  });
});

describe('W2-17: a link that arrives in an open page', { timeout: 20_000 }, () => {
  const steps: Record<string, { stored: boolean; until: (c: HTMLElement) => Promise<unknown> }> = {
    code: { stored: false, until: (c) => startsWith(c, TITLE) },
    age: {
      stored: false,
      until: async (c) => {
        await toRules(c);
        await waitFor(() => h1Text(c) === lobbyCopy['age.title'].en, 'age');
      },
    },
    consent: {
      stored: false,
      until: async (c) => {
        await toRules(c);
        await waitFor(() => h1Text(c) === lobbyCopy['consent.title'].en, 'consent');
      },
    },
    photo: {
      stored: false,
      until: async (c) => {
        await toRules(c);
        await waitFor(() => h1Text(c) === lobbyCopy['photo.title'].en, 'photo');
      },
    },
    rules: {
      stored: false,
      until: async (c) => {
        await toRules(c);
        await waitFor(() => h1Text(c) === lobbyCopy['rules.title'].en, 'rules');
      },
    },
    test: { stored: true, until: inTest },
    receipt: {
      stored: true,
      until: async (c) => {
        await inTest(c);
        await click(await waitForButton(c, testCopy['test.submit'].en));
        await click(await waitForButton(c, testCopy['test.confirm'].en));
        await waitFor(() => h1Text(c) === statusCopy['receipt.title'].en, 'receipt', 6_000);
      },
    },
    superseded: {
      stored: true,
      until: async (c) => {
        await inTest(c);
        edge.supersede();
        await waitFor(
          () => c.textContent?.includes(lobbyCopy['error.superseded'].en),
          'the error',
          6_000,
        );
      },
    },
  };

  /** FX-4: in the others a damaged link ends the flow (below). */
  const keepsOnDamaged = ['test', 'receipt', 'superseded'];

  it.each(Object.keys(steps))('in the step "%s": the same link changes nothing', async (name) => {
    const step = steps[name];
    if (step === undefined) throw new Error(name);
    if (step.stored) await store(LINK_TOKEN);
    const c = await open(LINK_TOKEN, name === 'rules' ? 'start' : name);
    await step.until(c);
    const [heading, asked, attached] = [c.querySelector('h1'), resolved().length, attaches()];
    await arrive(LINK_TOKEN);
    if (keepsOnDamaged.includes(name)) await arrive('not-a-link');
    await settle(50);
    expect(c.querySelector('h1')).toBe(heading);
    expect(resolved()).toHaveLength(asked);
    expect(attaches()).toBe(attached);
  });

  it.each(Object.keys(steps))(
    'in the step "%s": another link starts its own flow',
    async (name) => {
      const step = steps[name];
      if (step === undefined) throw new Error(name);
      if (step.stored) await store(LINK_TOKEN);
      const c = await open(LINK_TOKEN, name === 'rules' ? 'start' : name);
      await step.until(c);
      await arrive(OTHER_LINK);
      await startsWith(c, OTHER_TITLE);
      expect(raw()).toBeNull();
      expect(resolved().at(-1)).toBe(OTHER_LINK);
      expect(c.textContent).not.toContain(TITLE);
    },
  );

  it('on the "on hold" screen another link starts its own flow', async () => {
    await make('on hold');
    await store(LINK_TOKEN); // M3b W1-8: the page itself was open until a moment ago
    const c = await open(LINK_TOKEN);
    await waitFor(() => h1Text(c) === statusCopy['hold.title'].en, 'on hold');
    await arrive(OTHER_LINK);
    await startsWith(c, OTHER_TITLE);
    expect(raw()).toBeNull();
  });

  it('mid-test it stops the old page (nothing more is sent) and keeps what the device holds', async () => {
    await store(LINK_TOKEN);
    const c = await open(LINK_TOKEN);
    await inTest(c);
    await click(await waitForButton(c, testCopy['test.next'].en));
    const box = await waitFor(() => c.querySelector('textarea'), 'textarea');
    edge.net.up = false;
    await typeInto(box, 'typed before the other link');
    await arrive(OTHER_LINK);
    await startsWith(c, OTHER_TITLE);
    edge.net.up = true;
    const calls = edge.calls.length;
    await settle(4_500); // two batch intervals
    expect(edge.calls).toHaveLength(calls);
    expect(device.log.at(-1)).toBe('close');
    expect(device.log.filter((l) => /^(?:wipe|drop)/.test(l))).toEqual([]);
    expect(JSON.stringify(device.events(SESSION_ID))).toContain('typed before the other link');
  });

  it('in a page reloaded without a link, the link of its session changes nothing and another one does', async () => {
    await store(LINK_TOKEN);
    const c = await open(null);
    await inTest(c);
    const heading = c.querySelector('h1');
    await arrive(LINK_TOKEN);
    await settle(50);
    expect(c.querySelector('h1')).toBe(heading);
    await arrive(OTHER_LINK);
    await startsWith(c, OTHER_TITLE);
    expect(raw()).toBeNull();
  });

  it('a start still under way for the old link stores nothing once another link has come', async () => {
    const held = deferred<void>();
    const { start } = edge.api;
    edge.api.start = async (token, body) => {
      const answer = await start(token, body);
      await held.promise;
      return answer;
    };
    const c = await open(LINK_TOKEN);
    await toRules(c);
    await pressStart(c);
    await arrive(OTHER_LINK);
    await startsWith(c, OTHER_TITLE);
    held.resolve();
    await settle(50);
    expect(raw()).toBeNull();
    expect(h1Text(c)).toBe(lobbyCopy['otp.title'].en);
  });

  it('the same link opened again starts over on a screen that says to open it, also after a damaged one', async () => {
    const c = await open(LINK_TOKEN.slice(1));
    await waitFor(
      () => c.textContent?.includes(lobbyCopy['unavailable.invalid'].en),
      'the invalid screen',
    );
    await arrive(LINK_TOKEN);
    await startsWith(c, TITLE);
    await app?.unmount();

    // "Start again from your link": the api refused the step.
    const refused = { 'POST /v1/lobby/age': () => json(403, { error: 'step_required' }) };
    const dead = await open(LINK_TOKEN, 'age', refused);
    await toRules(dead);
    await click(await waitForButton(dead, lobbyCopy['age.yes'].en));
    await waitFor(() => dead.textContent?.includes(lobbyCopy['error.step'].en), 'the step error');
    await arrive(LINK_TOKEN);
    await startsWith(dead, TITLE);
  });

  it('a blocked candidate stays blocked with the same link (rule 9)', async () => {
    const c = await open(LINK_TOKEN, 'age');
    await toRules(c);
    await click(await waitForButton(c, lobbyCopy['age.no'].en));
    await click(await waitForButton(c, lobbyCopy['age.yes'].en));
    await waitFor(() => h1Text(c) === lobbyCopy['age.blocked.title'].en, 'blocked');
    await arrive(LINK_TOKEN);
    await settle(50);
    expect(h1Text(c)).toBe(lobbyCopy['age.blocked.title'].en);
  });
});

// M3b B-22 with W2-17: the consent of the candidate before says nothing about the next one (rules 5 and 8, Q36).
describe('a second candidate in the same open page: the camera', { timeout: 20_000 }, () => {
  /** Link, code, then the step the server names. */
  const login = async (c: HTMLElement) => {
    await click(await waitForButton(c, lobbyCopy['otp.send'].en));
    const code = await waitFor(
      () => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
      'code',
    );
    await typeInto(code, '123456');
    await click(await waitForButton(c, commonCopy['common.continue'].en));
  };
  beforeEach(() => {
    made.length = 0;
    fakeCanvasAndVideo();
  });
  afterEach(() => dropConsent());

  it.each([
    ['open', false],
    ['still being asked for', true],
  ])(
    'the first one’s camera, %s, goes off with their proof, and the next one starts without',
    async (_n, hold) => {
      const camera = fakeCamera(undefined, { hold });
      let next = 'photo';
      const c = await open(LINK_TOKEN, 'photo', {
        'POST /v1/otp/verify': () =>
          json(200, {
            lobbyToken: LOBBY_TOKEN,
            expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
            next,
            lobby: lobbyContext({ accommodationsDeclared: next === 'photo' }),
          }),
      });
      await login(c);
      await click(await waitForButton(c, lobbyCopy['photo.start'].en));
      await waitFor(() => camera.getUserMedia.mock.calls.length === 1, 'the camera prompt');
      const [first] = made as [ConsentProof];
      expect(isProof(first)).toBe(true);

      next = 'consent';
      await arrive(OTHER_LINK);
      camera.release(0);
      await startsWith(c, OTHER_TITLE);
      await waitFor(() => camera.tracks[0]?.stop.mock.calls.length, 'the camera is off');
      expect(isProof(first)).toBe(false);

      await login(c);
      await waitFor(() => h1Text(c) === lobbyCopy['consent.title'].en, 'the notice');
      await settle(50);
      expect(made).toEqual([first, null]);
      expect(camera.getUserMedia).toHaveBeenCalledTimes(1);
    },
  );

  it('a damaged link ends the flow, and the camera and the proof with it', async () => {
    const camera = fakeCamera();
    const c = await open(LINK_TOKEN, 'photo');
    await login(c);
    await click(await waitForButton(c, lobbyCopy['photo.start'].en));
    await waitFor(() => camera.getUserMedia.mock.calls.length === 1, 'the camera');
    const [first] = made as [ConsentProof];
    await arrive(OTHER_LINK.slice(1));
    await waitFor(
      () => c.textContent?.includes(lobbyCopy['unavailable.invalid'].en),
      'the invalid screen',
    );
    await waitFor(() => camera.tracks[0]?.stop.mock.calls.length, 'the camera is off');
    expect(isProof(first)).toBe(false);
  });
});

describe('FX-4: a damaged link that arrives in an open page', { timeout: 20_000 }, () => {
  const lobby = async (c: HTMLElement, title: string) => {
    await toRules(c);
    await waitFor(() => h1Text(c) === title, title);
  };
  const drive = {
    'POST /v1/invite/resolve': (req: { body: unknown }) =>
      json(
        200,
        (req.body as { token: string }).token === OTHER_LINK
          ? { state: 'sent', title: OTHER_TITLE }
          : driveResolve(scheduled('wait_lobby')),
      ),
  };
  const before: Record<
    string,
    { next?: string; extra?: Parameters<typeof mockFetch>[0]; to(c: HTMLElement): Promise<unknown> }
  > = {
    code: { to: (c) => startsWith(c, TITLE) },
    age: { next: 'age', to: (c) => lobby(c, lobbyCopy['age.title'].en) },
    consent: { next: 'consent', to: (c) => lobby(c, lobbyCopy['consent.title'].en) },
    'device check': {
      next: 'deviceCheck',
      to: (c) => lobby(c, deviceCheckCopy['device.title'].en),
    },
    photo: { next: 'photo', to: (c) => lobby(c, lobbyCopy['photo.title'].en) },
    rules: { to: (c) => lobby(c, lobbyCopy['rules.title'].en) },
    schedule: {
      extra: drive,
      to: (c) => waitForButton(c, scheduleCopy['manage.entry'].en),
    },
    'change of the time': {
      extra: drive,
      to: async (c) => {
        await click(await waitForButton(c, scheduleCopy['manage.entry'].en));
        await waitFor(
          () => h1Text(c) === scheduleCopy['manage.title'].en,
          'the change of the time',
        );
      },
    },
    'error with "Try again"': {
      extra: { 'POST /v1/invite/resolve': () => json(503, { error: 'unavailable' }) },
      to: (c) => waitForButton(c, commonCopy['common.retry'].en),
    },
  };
  const refused = (c: HTMLElement) =>
    waitFor(
      () => c.textContent?.includes(lobbyCopy['unavailable.invalid'].en),
      'the invalid screen',
    );

  it.each(Object.keys(before))(
    'in the step "%s": it says so, and nothing of the open flow goes on',
    async (name) => {
      const step = before[name];
      if (step === undefined) throw new Error(name);
      const c = await open(LINK_TOKEN, step.next, step.extra);
      await step.to(c);
      const sent = net.calls.length;
      await arrive(OTHER_LINK.slice(1));
      await refused(c);
      await settle(50);
      expect(h1Text(c)).toBe(lobbyCopy['unavailable.title'].en);
      expect(c.querySelectorAll('main button, main input')).toHaveLength(0);
      expect(net.calls).toHaveLength(sent);
      expect(raw()).toBeNull();
    },
  );

  it('an empty fragment is one too; after it any whole link starts its own flow', async () => {
    const c = await open(LINK_TOKEN);
    await lobby(c, lobbyCopy['rules.title'].en);
    await act(async () => {
      history.replaceState(null, '', '/i#');
      window.dispatchEvent(new Event('hashchange'));
    });
    await refused(c);
    expect(location.href).toBe(`${location.origin}/i`);
    await arrive(OTHER_LINK);
    await startsWith(c, OTHER_TITLE);
    await arrive('not-a-link');
    await refused(c);
    await arrive(LINK_TOKEN);
    await startsWith(c, TITLE);
  });

  it('a start still under way stores nothing and opens nothing once it is answered', async () => {
    const held = deferred<void>();
    const { start } = edge.api;
    edge.api.start = async (token, body) => {
      const answer = await start(token, body);
      await held.promise;
      return answer;
    };
    const c = await open(LINK_TOKEN);
    await toRules(c);
    await pressStart(c);
    await arrive(OTHER_LINK.slice(1));
    await refused(c);
    held.resolve();
    await settle(50);
    expect(h1Text(c)).toBe(lobbyCopy['unavailable.title'].en);
    expect(raw()).toBeNull();
    expect(attaches()).toBe(0);
  });

  it('a code still being checked opens no lobby', async () => {
    const held = deferred<void>();
    const c = await open(LINK_TOKEN, 'start', {
      'POST /v1/otp/verify': async () => {
        await held.promise;
        return json(200, {
          lobbyToken: LOBBY_TOKEN,
          expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
          next: 'start',
        });
      },
    });
    await toRules(c);
    await arrive('not-a-link');
    await refused(c);
    held.resolve();
    await settle(50);
    expect(h1Text(c)).toBe(lobbyCopy['unavailable.title'].en);
  });

  /** Holds the attach of a stored session until released. */
  const holdAttach = () => {
    const held = deferred<void>();
    const { attach } = edge.api;
    edge.api.attach = async (token) => {
      await held.promise;
      return attach(token);
    };
    return () => held.resolve();
  };

  it('while a stored test is on its way back it changes nothing: the test opens', async () => {
    await store(LINK_TOKEN);
    const release = holdAttach();
    const c = await open(LINK_TOKEN);
    await waitFor(attaches, 'the attach');
    await arrive('not-a-link');
    await settle(50);
    expect(h1Text(c)).toBe(lobbyCopy['resolving.title'].en);
    release();
    await inTest(c);
    expect(attaches()).toBe(1);
    expect(raw()).not.toBeNull();
  });

  it('when that session turns out to be over for this page, it does count: no code step opens', async () => {
    await store(LINK_TOKEN);
    edge.supersede();
    const held = deferred<void>();
    const c = await open(LINK_TOKEN, 'start', {
      'POST /v1/session/attach': async () => {
        await held.promise;
        return json(401, { error: 'token_expired' });
      },
    });
    await waitFor(attaches, 'the attach');
    await arrive('not-a-link');
    held.resolve();
    await refused(c);
    await settle(50);
    expect(h1Text(c)).toBe(lobbyCopy['unavailable.title'].en);
    expect(raw()).toBeNull();
  });

  describe('on the error screen of a stored session that cannot be reached', () => {
    /** Attaches wait for `release`; then the line decides. */
    const slowAttach = () => {
      const held = deferred<void>();
      const { attach } = edge.api;
      edge.api.attach = async (token) => {
        await held.promise;
        return attach(token);
      };
      return () => held.resolve();
    };
    const onError = async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
      await store(LINK_TOKEN);
      edge.net.up = false;
      const c = await open(null);
      await waitForButton(c, commonCopy['common.retry'].en);
      return c;
    };
    const over = async (c: HTMLElement) => {
      await refused(c);
      expect(raw()).toBeNull();
      const sent = attaches();
      await act(() => vi.advanceTimersByTimeAsync(25_000)); // two of the page's own retries
      expect(attaches()).toBe(sent);
      expect(h1Text(c)).toBe(lobbyCopy['unavailable.title'].en);
      expect(device.log.filter((l) => /^(?:wipe|drop)/.test(l))).toEqual([]);
    };

    it('it says so, and the page tries that session no more', async () => {
      const c = await onError();
      edge.net.up = true;
      await arrive('not-a-link');
      await over(c);
    });

    it('also while the page tries again by itself behind that screen', async () => {
      const c = await onError();
      const release = slowAttach();
      edge.net.up = true;
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(attaches()).toBe(2);
      expect(c.textContent).toContain(commonCopy['common.problem.network'].en);
      await arrive('not-a-link');
      release();
      await over(c);
    });

    it('and when it came just before that screen', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
      await store(LINK_TOKEN);
      const release = slowAttach();
      edge.net.up = false;
      const c = await open(null);
      await waitFor(attaches, 'the attach');
      await arrive('not-a-link');
      expect(h1Text(c)).toBe(lobbyCopy['resolving.title'].en);
      release();
      await over(c);
    });

    it('after "Try again" the session is on its way back again: it changes nothing', async () => {
      const c = await onError();
      const release = slowAttach();
      edge.net.up = true;
      await click(await waitForButton(c, commonCopy['common.retry'].en));
      await arrive('not-a-link');
      expect(h1Text(c)).toBe(lobbyCopy['resolving.title'].en);
      release();
      await inTest(c);
      expect(raw()).not.toBeNull();
    });
  });

  it('while a retry of its own already carries answers, it changes nothing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    await store(LINK_TOKEN);
    const held = deferred<void>();
    const { recover } = fakeDeps(device);
    recovery = async (d) => {
      d.onCarrying?.();
      await held.promise;
      return recover(d);
    };
    edge.net.up = false;
    const c = await open(null);
    await waitForButton(c, commonCopy['common.retry'].en);
    edge.net.up = true;
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await waitFor(() => c.textContent?.includes(lobbyCopy['resolving.restoring'].en), 'the carry');
    await arrive('not-a-link');
    held.resolve();
    await inTest(c);
  });

  it('while a session that has just started is on its way to the screen it changes nothing', async () => {
    const held = deferred<void>();
    const { recover } = fakeDeps(device);
    let opening = false;
    recovery = async (d) => {
      opening = true;
      await held.promise;
      return recover(d);
    };
    const c = await open(LINK_TOKEN);
    await toRules(c);
    await pressStart(c);
    await waitFor(() => opening, 'the start to be answered');
    expect(h1Text(c)).toBe(lobbyCopy['rules.title'].en); // the screen before the test is still up, but its session runs
    await arrive('not-a-link');
    await settle(50);
    held.resolve();
    await inTest(c);
    expect(raw()).not.toBeNull();
  });

  it('one that came while the test was opening means nothing any more once the test is open', async () => {
    await store(LINK_TOKEN);
    const release = holdAttach();
    const c = await open(LINK_TOKEN);
    await waitFor(attaches, 'the attach');
    await arrive('not-a-link');
    release();
    await inTest(c);
    await arrive('not-a-link');
    await settle(50);
    expect(h1Text(c)).toBe(TITLE);
    await click(await waitForButton(c, testCopy['test.next'].en));
    await waitFor(() => c.querySelector('textarea'), 'the test goes on');
  });

  it('on the "on hold" screen it changes nothing', async () => {
    await make('on hold');
    await store(LINK_TOKEN); // M3b W1-8: the page itself was open until a moment ago
    const c = await open(LINK_TOKEN);
    await waitFor(() => h1Text(c) === statusCopy['hold.title'].en, 'on hold');
    const heading = c.querySelector('h1');
    await arrive('not-a-link');
    await settle(50);
    expect(c.querySelector('h1')).toBe(heading);
  });

  it('a blocked candidate stays blocked (rule 9)', async () => {
    const c = await open(LINK_TOKEN, 'age');
    await toRules(c);
    await click(await waitForButton(c, lobbyCopy['age.no'].en));
    await click(await waitForButton(c, lobbyCopy['age.yes'].en));
    await waitFor(() => h1Text(c) === lobbyCopy['age.blocked.title'].en, 'blocked');
    await arrive('not-a-link');
    await settle(50);
    expect(h1Text(c)).toBe(lobbyCopy['age.blocked.title'].en);
  });
});
