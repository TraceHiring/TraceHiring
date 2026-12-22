// @vitest-environment happy-dom
// W2-17 (CLAUDE.md rule 5; specs/m3a-session-authority.md §1.8): a link never opens another link's session. The hash of
// the link is stored with the session; a page opened with another link (or with a session of unknown link) forgets the
// stored session and starts from the link; a link that arrives in an open page leaves the address bar at once and is
// handled the same way in every step. The device's store is never deleted by it. Synthetic data only.
import { act, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { linkHashOf, readBoot, type Boot } from './boot';
import { COPY } from './copy';
import {
  click,
  deferred,
  fakeCamera,
  fakeCanvasAndVideo,
  h1Text,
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
  SESSION_TOKEN,
} from './fixtures.test-helpers';
import { dropConsent, isProof, type ConsentProof } from './media/consent';
import { fakeDeps, fakeDevice, type FakeDevice } from './session-fakes.test-helpers';
import { saveSession, SESSION_KEY } from './session-store';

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

/** Opens the page as a browser does: the fragment is in the address bar, then main.tsx reads it. */
const open = async (
  fragment: string | null,
  next = 'start',
  extra: Parameters<typeof mockFetch>[0] = {},
) => {
  history.replaceState(null, '', fragment === null ? '/i' : `/i#${fragment}`);
  const boot: Boot = { ...readBoot(), origin: ORIGIN };
  expect(location.hash).toBe('');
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
      }),
    'GET /v1/lobby/notice': () => json(200, NOTICE),
    'POST /v1/lobby/age': () => json(403, { error: 'not_eligible' }),
    ...extra,
  });
  app = await mount(
    <StrictMode>
      <App boot={boot} deps={fakeDeps(device)} />
    </StrictMode>,
  );
  return app.container;
};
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
    () => h1Text(c) === COPY.otp.title && c.textContent?.includes(COPY.otp.intro(title, undefined)),
    `the flow of "${title}"`,
  );
const toRules = async (c: HTMLElement) => {
  await click(await waitForButton(c, COPY.otp.send));
  const code = await waitFor(
    () => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
    'code',
  );
  await typeInto(code, '123456');
  await click(await waitForButton(c, COPY.otp.verify));
};
const pressStart = async (c: HTMLElement) => {
  await waitFor(() => h1Text(c) === COPY.rules.title, 'rules');
  await click(
    await waitFor(() => c.querySelector<HTMLInputElement>('input[type="checkbox"]'), 'box'),
  );
  await click(await waitForButton(c, COPY.rules.start));
};
const attaches = () => net.paths().filter((p) => p === 'POST /v1/session/attach').length;
const resolved = () =>
  net.calls
    .filter((k) => k.path === '/v1/invite/resolve')
    .map((k) => (k.body as { token: string }).token);

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  sessionStorage.clear();
  device = fakeDevice();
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
      await store(LINK_TOKEN);
      await make(state);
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
    await waitFor(() => c.textContent?.includes(COPY.unavailable.invalid), 'the invalid screen');
    await settle(50);
    expect(net.calls).toEqual([]);
    expect(raw()).toBeNull();
    await app?.unmount();
    const again = await open(null);
    await waitFor(() => again.textContent?.includes(COPY.unavailable.noLink), 'the no-link screen');
    expect(net.calls).toEqual([]);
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

describe('W2-17: a link that arrives in an open page', { timeout: 20_000 }, () => {
  const steps: Record<string, { stored: boolean; until: (c: HTMLElement) => Promise<unknown> }> = {
    code: { stored: false, until: (c) => startsWith(c, TITLE) },
    age: {
      stored: false,
      until: async (c) => {
        await toRules(c);
        await waitFor(() => h1Text(c) === COPY.age.title, 'age');
      },
    },
    consent: {
      stored: false,
      until: async (c) => {
        await toRules(c);
        await waitFor(() => h1Text(c) === COPY.consent.title, 'consent');
      },
    },
    photo: {
      stored: false,
      until: async (c) => {
        await toRules(c);
        await waitFor(() => h1Text(c) === COPY.photo.title, 'photo');
      },
    },
    rules: {
      stored: false,
      until: async (c) => {
        await toRules(c);
        await waitFor(() => h1Text(c) === COPY.rules.title, 'rules');
      },
    },
    test: { stored: true, until: inTest },
    receipt: {
      stored: true,
      until: async (c) => {
        await inTest(c);
        await click(await waitForButton(c, COPY.test.submit));
        await click(await waitForButton(c, COPY.test.confirm));
        await waitFor(() => h1Text(c) === COPY.submitted.title, 'receipt', 6_000);
      },
    },
    superseded: {
      stored: true,
      until: async (c) => {
        await inTest(c);
        edge.supersede();
        await waitFor(() => c.textContent?.includes(COPY.error.superseded), 'the error', 6_000);
      },
    },
  };

  it.each(Object.keys(steps))('in the step "%s": the same link changes nothing', async (name) => {
    const step = steps[name];
    if (step === undefined) throw new Error(name);
    if (step.stored) await store(LINK_TOKEN);
    const c = await open(LINK_TOKEN, name === 'rules' ? 'start' : name);
    await step.until(c);
    const [heading, asked, attached] = [c.querySelector('h1'), resolved().length, attaches()];
    await arrive(LINK_TOKEN);
    await arrive('not-a-link');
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
    await store(LINK_TOKEN);
    await make('on hold');
    const c = await open(LINK_TOKEN);
    await waitFor(() => h1Text(c) === COPY.suspended.title, 'on hold');
    await arrive(OTHER_LINK);
    await startsWith(c, OTHER_TITLE);
    expect(raw()).toBeNull();
  });

  it('mid-test it stops the old page (nothing more is sent) and keeps what the device holds', async () => {
    await store(LINK_TOKEN);
    const c = await open(LINK_TOKEN);
    await inTest(c);
    await click(await waitForButton(c, COPY.test.next));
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
    expect(h1Text(c)).toBe(COPY.otp.title);
  });

  it('the same link opened again starts over on a screen that says to open it, also after a damaged one', async () => {
    const c = await open(LINK_TOKEN.slice(1));
    await waitFor(() => c.textContent?.includes(COPY.unavailable.invalid), 'the invalid screen');
    await arrive(LINK_TOKEN);
    await startsWith(c, TITLE);
    await app?.unmount();

    // "Start again from your link": the api refused the step.
    const refused = { 'POST /v1/lobby/age': () => json(403, { error: 'step_required' }) };
    const dead = await open(LINK_TOKEN, 'age', refused);
    await toRules(dead);
    await click(await waitForButton(dead, COPY.age.adult));
    await waitFor(() => dead.textContent?.includes(COPY.error.step), 'the step error');
    await arrive(LINK_TOKEN);
    await startsWith(dead, TITLE);
  });

  it('a blocked candidate stays blocked with the same link (rule 9)', async () => {
    const c = await open(LINK_TOKEN, 'age');
    await toRules(c);
    await click(await waitForButton(c, COPY.age.minor));
    await waitFor(() => h1Text(c) === COPY.blocked.title, 'blocked');
    await arrive(LINK_TOKEN);
    await settle(50);
    expect(h1Text(c)).toBe(COPY.blocked.title);
  });
});

// M3b B-22 with W2-17: the consent of the candidate before says nothing about the next one (rules 5 and 8, Q36).
describe('a second candidate in the same open page: the camera', { timeout: 20_000 }, () => {
  /** Link, code, then the step the server names. */
  const login = async (c: HTMLElement) => {
    await click(await waitForButton(c, COPY.otp.send));
    const code = await waitFor(
      () => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
      'code',
    );
    await typeInto(code, '123456');
    await click(await waitForButton(c, COPY.otp.verify));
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
          }),
      });
      await login(c);
      await click(await waitForButton(c, COPY.photo.start));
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
      await waitFor(() => h1Text(c) === COPY.consent.title, 'the notice');
      await settle(50);
      expect(made).toEqual([first, null]);
      expect(camera.getUserMedia).toHaveBeenCalledTimes(1);
    },
  );
});
