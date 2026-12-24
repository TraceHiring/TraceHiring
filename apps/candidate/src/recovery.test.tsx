// @vitest-environment happy-dom
// The ways into the test go through recovery (specs/m3a-session-authority.md W2-8, W2-11, W2-12, R3 SEC2-1, SEC2-2): a
// reload and a new login carry what an earlier page left before anyone types, the store goes at the receipt and when an
// attach answers a finished session, a superseded page deletes nothing, stale stores go on app load, and the buffer key
// never reaches sessionStorage, the screen or the log.
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
import { act, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Boot } from './boot';
import {
  click,
  deferred,
  h1Text,
  mockFetch,
  mount,
  settle,
  typeInto,
  waitFor,
  waitForButton,
  type Mounted,
} from './dom.test-helpers';
import { createFakeSession, routesOf, type FakeSession } from './fake-session.test-helpers';
import {
  BUFFER_KEY,
  json,
  LINK_TOKEN,
  LOBBY_TOKEN,
  nonceOf,
  SESSION_ID,
  SESSION_TOKEN,
  viewAt,
} from './fixtures.test-helpers';
import { fakeDeps, fakeDevice, type FakeDevice } from './session-fakes.test-helpers';
import { saveSession, SESSION_KEY } from './session-store';
import { statusCopy } from './status/copy';
import { commonCopy } from './i18n/common';
import { lobbyCopy } from './lobby/copy';
import { testCopy } from './test/copy';

const ORIGIN = 'https://trace-edge-staging.example-sub.workers.dev';
const TITLE = 'Synthetic aptitude test';
const TAIL: ClientEventV3[] = [
  { seq: 1, t: 1_000, kind: 'heartbeat' },
  { seq: 2, t: 3_000, kind: 'answer.text', item: 2, p: 0, d: 0, i: 'kept', n: nonceOf(2) },
];

let app: Mounted | undefined;
let device: FakeDevice;
let edge: FakeSession;
let logged: string[];

const boot = (over: Partial<Boot> = {}): Boot => ({
  linkToken: LINK_TOKEN,
  badLink: false,
  stored: null,
  origin: ORIGIN,
  ...over,
});
/** A reload: the tab holds a session, and the address no link (W2-17). */
const reload = (): Boot => {
  const stored = { sessionToken: SESSION_TOKEN, streamId: 'x', view: viewAt(Date.now()) };
  saveSession(stored);
  return boot({ linkToken: null, stored });
};

beforeEach(async () => {
  logged = [];
  for (const level of ['log', 'info', 'warn', 'error'] as const)
    vi.spyOn(console, level).mockImplementation((...a) => void logged.push(JSON.stringify(a)));
  sessionStorage.clear();
  device = fakeDevice();
  edge = createFakeSession();
  await edge.api.item(SESSION_TOKEN, 2);
  await edge.api.bufferKey(SESSION_TOKEN, { key: BUFFER_KEY });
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
  app = await mount(
    <StrictMode>
      <App boot={b} deps={fakeDeps(device)} />
    </StrictMode>,
  );
  return { net, container: app.container };
};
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
const inTest = (c: HTMLElement) => waitFor(() => h1Text(c) === TITLE, 'the test');
const writtenAnswer = async (c: HTMLElement) => {
  await click(await waitForButton(c, testCopy['test.next'].en));
  return waitFor(() => c.querySelector('textarea'), 'textarea');
};

describe('into the test', { timeout: 20_000 }, () => {
  it('a reload carries the older stream, attaches again and shows that text; typing goes on from it', async () => {
    const { container } = await run(reload());
    await inTest(container);
    expect(edge.routes().slice(0, 3)).toEqual(['attach', 'carry', 'attach']);
    const box = await writtenAnswer(container);
    expect(box.value).toBe('kept');
    await typeInto(box, 'kept and more');
    await waitFor(() => edge.texts.get(2) === 'kept and more', 'the edit', 6_000);
  });

  it('a new login on the same device does the same, and the session is stored before anything is carried', async () => {
    let storedAtCarry: string | null = null;
    edge.net.before = (route) => {
      if (route === 'carry') storedAtCarry ??= sessionStorage.getItem(SESSION_KEY);
    };
    const { container } = await run(boot());
    await login(container);
    await inTest(container);
    expect(edge.routes().slice(0, 3)).toEqual(['start', 'carry', 'attach']);
    expect(storedAtCarry).toContain(SESSION_TOKEN);
    expect((await writtenAnswer(container)).value).toBe('kept');
  });

  it('with nothing kept there is one attach only, also under StrictMode', async () => {
    device.stores.clear();
    const { container } = await run(reload());
    await inTest(container);
    await settle(50);
    expect(edge.routes().filter((r) => r === 'attach')).toHaveLength(1);
    expect(edge.routes()).not.toContain('carry');
    expect(device.log.filter((l) => l.startsWith('stale'))).toEqual([`stale:not:${SESSION_ID}`]); // M3B-REV-21
    // The one buffer of the session: opened once, given the edge's key, never closed or wiped.
    expect(device.log.filter((l) => l === 'open')).toHaveLength(1);
    expect(device.log).toContain('key:given');
    expect(device.log).not.toContain('close');
    expect(device.log).not.toContain('wipe');
  });

  it('the buffer key reaches neither sessionStorage, nor the screen, nor the log', async () => {
    const { net, container } = await run(boot());
    await login(container);
    await inTest(container);
    const answers = await Promise.all(net.fn.mock.results.map((r) => r.value as Promise<Response>));
    expect(answers.length).toBeGreaterThan(3);
    const kept = Object.entries(sessionStorage).flat().join(' ');
    expect(kept).toContain(SESSION_TOKEN);
    expect(kept).not.toContain(BUFFER_KEY);
    expect(kept).not.toMatch(/bufferKey/);
    expect(container.innerHTML).not.toContain(BUFFER_KEY);
    expect(logged.join(' ')).not.toContain(BUFFER_KEY);
    expect(logged.join(' ')).not.toContain('kept');
  });
});

describe('what recovery could not do', { timeout: 20_000 }, () => {
  it('W2-15: the test page says when some changes of the earlier page are not in the answers', async () => {
    const deps = fakeDeps(device);
    mockFetch(routesOf(edge));
    app = await mount(
      <App
        boot={reload()}
        deps={{
          ...deps,
          recover: async (d) => {
            const out = await deps.recover(d);
            return out.kind === 'live' ? { ...out, refused: 1 } : out;
          },
        }}
      />,
    );
    const { container } = app;
    await inTest(container);
    expect(container.textContent).toContain(testCopy['test.notRestored'].en);
  });

  it('a reload that cannot reach the edge tries again by itself, and one that gives up starts over', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const tick = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    try {
      let gaveUp = 0;
      const deps = fakeDeps(device);
      const recover: typeof deps.recover = async (d) => {
        gaveUp += 1;
        return gaveUp === 1 ? { kind: 'end', why: 'network', refused: 2 } : deps.recover(d);
      };
      mockFetch(routesOf(edge));
      edge.net.up = false;
      app = await mount(<App boot={reload()} deps={{ ...deps, recover }} />);
      const { container } = app;
      await tick(0);
      expect(container.textContent).toContain(commonCopy['common.problem.network'].en);
      const tries = edge.calls.length;
      edge.net.up = true;
      await tick(9_000);
      expect(edge.calls).toHaveLength(tries);
      await tick(1_000);
      expect(edge.calls.length).toBeGreaterThan(tries);
      expect(gaveUp).toBe(1);
      await tick(10_000);
      await tick(3_000);
      expect(gaveUp).toBe(2);
      expect(edge.texts.get(2)).toBe('kept');
      expect(edge.view().state).toBe('in_progress');
    } finally {
      vi.useRealTimers();
    }
    const { container } = app as Mounted;
    await inTest(container);
    // What the first round lost is told, though the second lost nothing.
    expect(container.textContent).toContain(testCopy['test.notRestored'].en);
  });
});

describe(
  'FX-7: the number of lost edits stays with the stored session',
  { timeout: 20_000 },
  () => {
    const says = (c: HTMLElement) => c.textContent?.includes(testCopy['test.notRestored'].en);
    const stored = () =>
      JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? '{}') as { lost?: number };
    /** An earlier page left an edit the edge will refuse: it has the nonce of another position. */
    const leaveRefused = async (i: string) => {
      const stream = [...edge.streams.keys()].at(-1) ?? '';
      const events: ClientEventV3[] = [
        { seq: 1, t: 1_000, kind: 'heartbeat' },
        { seq: 2, t: 3_000, kind: 'answer.text', item: 2, p: 0, d: 0, i, n: nonceOf(1) },
      ];
      await device
        .openBuffer({ api: edge.api, sessionToken: SESSION_TOKEN, sessionId: SESSION_ID })
        .sync({ streamId: stream, events });
    };
    /** The next page of this tab: the storage is as the last one left it. */
    const next = async () => {
      await app?.unmount();
      return (await run(boot({ linkToken: null }))).container;
    };

    it('a reload says it again, losses add up, and a confirmed submit ends it', async () => {
      await leaveRefused('first loss');
      const { container } = await run(reload());
      await inTest(container);
      expect(says(container)).toBe(true);
      expect(stored().lost).toBe(1);
      expect(sessionStorage.getItem(SESSION_KEY)).not.toContain('first loss');

      const second = await next();
      await inTest(second);
      expect(says(second)).toBe(true);
      await app?.unmount();
      app = undefined;
      await leaveRefused('second loss');
      const third = await next();
      await inTest(third);
      expect(says(third)).toBe(true);
      expect(stored().lost).toBe(2);

      await click(await waitForButton(third, testCopy['test.submit'].en));
      expect(stored().lost).toBe(2); // asked, not confirmed
      await click(await waitForButton(third, testCopy['test.confirm'].en));
      await waitFor(() => h1Text(third) === statusCopy['receipt.title'].en, 'receipt', 6_000);
      expect(third.textContent).not.toContain(statusCopy['receipt.unsaved'].en);
      expect(stored().lost).toBeUndefined();
      const receipt = await next();
      await waitFor(() => h1Text(receipt) === statusCopy['receipt.title'].en, 'receipt');
      expect(receipt.textContent).not.toContain(statusCopy['receipt.unsaved'].en);
    });

    it('a session that ends without a confirmed submit says it on its last screen, also after a reload', async () => {
      await leaveRefused('lost');
      const { container } = await run(reload());
      await inTest(container);
      await app?.unmount();
      app = undefined;
      const streamId = [...edge.streams.keys()].at(-1) ?? '';
      await edge.api.submit(SESSION_TOKEN, { streamId, finalSeq: 0 }); // by the end of the time
      for (let k = 0; k < 2; k += 1) {
        const c = await next();
        await waitFor(() => h1Text(c) === statusCopy['receipt.title'].en, 'receipt');
        expect(c.textContent).toContain(statusCopy['receipt.unsaved'].en);
      }
    });
  },
);

describe('the stored session at each start (C4b security 6)', { timeout: 20_000 }, () => {
  it('is read again, not remembered from the boot; the app then retries by itself as long as one is stored', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const tick = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    try {
      mockFetch(routesOf(edge));
      edge.net.up = false;
      reload(); // stored after the boot was read
      app = await mount(<App boot={boot({ linkToken: null })} deps={fakeDeps(device)} />);
      await tick(0);
      expect(app.container.textContent).toContain(commonCopy['common.problem.network'].en);
      for (const attaches of [2, 3]) {
        await tick(10_000);
        expect(edge.routes().filter((r) => r === 'attach')).toHaveLength(attaches);
      }
      // Gone from the tab: nothing to retry for.
      sessionStorage.clear();
      await tick(10_000);
      const calls = edge.calls.length;
      await tick(30_000);
      expect(edge.calls).toHaveLength(calls);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a refused token forgets its own session only, not one stored meanwhile', async () => {
    const answered = deferred<void>();
    mockFetch({
      'POST /v1/session/attach': async () => {
        await answered.promise;
        return json(401, { error: 'token_expired' });
      },
    });
    app = await mount(<App boot={reload()} deps={fakeDeps(device)} />);
    const other = 'other.session.token';
    saveSession({ sessionToken: other, streamId: 'y', view: viewAt(Date.now()) });
    answered.resolve();
    const { container } = app;
    await waitFor(() => h1Text(container) === lobbyCopy['unavailable.title'].en, 'the end');
    expect(sessionStorage.getItem(SESSION_KEY)).toContain(other);
  });
});

describe('the end of a store', { timeout: 20_000 }, () => {
  it('goes at the receipt', async () => {
    const { container } = await run(reload());
    await inTest(container);
    await click(await waitForButton(container, testCopy['test.submit'].en));
    await click(await waitForButton(container, testCopy['test.confirm'].en));
    await waitFor(() => h1Text(container) === statusCopy['receipt.title'].en, 'receipt', 6_000);
    expect(device.stores.has(SESSION_ID)).toBe(false);
    expect(device.log.at(-1)).toBe('wipe');
  });

  it('the receipt says when some of the latest changes could not be saved', async () => {
    const [stream] = [...edge.streams.keys()];
    await edge.api.submit(SESSION_TOKEN, { streamId: stream ?? '', finalSeq: 0 });
    const deps = fakeDeps(device);
    for (const refused of [1, 0]) {
      mockFetch(routesOf(edge));
      app = await mount(
        <App
          boot={reload()}
          deps={{
            ...deps,
            recover: async (d) => {
              const out = await deps.recover(d);
              return out.kind === 'receipt' ? { ...out, refused } : out;
            },
          }}
        />,
      );
      const { container } = app;
      await waitFor(() => h1Text(container) === statusCopy['receipt.title'].en, 'receipt');
      expect(container.textContent?.includes(statusCopy['receipt.unsaved'].en)).toBe(refused > 0);
      await app.unmount();
    }
    app = undefined;
  });

  it('goes when an attach answers a finished session', async () => {
    const [stream] = [...edge.streams.keys()];
    await edge.api.submit(SESSION_TOKEN, { streamId: stream ?? '', finalSeq: 0 });
    const { container } = await run(reload());
    await waitFor(() => h1Text(container) === statusCopy['receipt.title'].en, 'receipt');
    expect(device.stores.has(SESSION_ID)).toBe(false);
  });

  it('a page superseded by another window stops and deletes nothing', async () => {
    device.stores.clear();
    const { container } = await run(reload());
    await inTest(container);
    const box = await writtenAnswer(container);
    edge.supersede();
    await typeInto(box, 'last words');
    await waitFor(
      () => container.textContent?.includes(lobbyCopy['error.superseded'].en),
      'superseded',
      6_000,
    );
    await settle(50);
    expect(device.log).not.toContain('wipe');
    expect(device.log.filter((l) => l.startsWith('drop:'))).toEqual([]);
    expect(device.log.at(-1)).toBe('close');
    expect(device.events(SESSION_ID)).toContainEqual(
      expect.objectContaining({ kind: 'answer.text', i: 'last words' }),
    );
  });
});
