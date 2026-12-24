// @vitest-environment happy-dom
// The candidate app with its real encrypted buffer and recovery, over a small edge (specs/m3a-session-authority.md
// AT-M3a-01, AT-M3a-31, §7, W2-8 to W2-20; E1, E2, E9, E19, E25): an outage on the open page, a page that dies, a new
// login, a session on hold, a second tab, a browser that refuses storage, and another candidate in the same tab. Only
// the network, IndexedDB (fake-indexeddb) and the clock are stand-ins. Synthetic data only.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { act, StrictMode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from './api';
import { App } from './App';
import { readBoot, type Boot } from './boot';
import { createFakeEdge, FIRST_TOKEN, type FakeEdge } from './buffer/fake-edge.test-helpers';
import { STORE_NAME } from './buffer/store';
import {
  buttonByText,
  click,
  h1Text,
  loadedBy,
  mockFetch,
  mount,
  typeInto,
  type Mounted,
  type Recorded,
  type Route,
} from './dom.test-helpers';
import { json, LINK_TOKEN, LOBBY_TOKEN, SESSION_ID, viewAt } from './fixtures.test-helpers';
import { loadAll } from './parts';
import { SESSION_DEPS } from './session-deps';
import { saveSession, SESSION_KEY } from './session-store';
import { statusCopy } from './status/copy';
import { commonCopy } from './i18n/common';
import { lobbyCopy } from './lobby/copy';
import { testCopy } from './test/copy';
// Loaded here, so the lazy chunk is there at once.
import './test/Test';

const SEC = 1_000;
const MIN = 60 * SEC;
const ORIGIN = 'https://trace-edge-staging.example-sub.workers.dev';
const OTHER_LINK = 'C'.repeat(43);
const OTHER_SESSION = '99999999-1111-4111-8111-111111111111';
/** Each test starts a day after the one before: clock.ts keeps the last time it read. */
let startsAt = Date.now();

// ---- real time under a fake clock ----------------------------------------------------------------------------------

/** Storage and WebCrypto calls under way: they take real time, so the fake clock waits for them. */
let device = { busy: 0 };
const watchDevice = (): void => {
  const mine = { busy: 0 };
  device = mine;
  for (const name of ['encrypt', 'decrypt', 'importKey', 'digest'] as const) {
    const real = crypto.subtle[name].bind(crypto.subtle) as (...args: unknown[]) => Promise<never>;
    vi.spyOn(crypto.subtle, name).mockImplementation((...args: unknown[]) => {
      mine.busy += 1;
      return real(...args).finally(() => (mine.busy -= 1));
    });
  }
  const watch = (target: object, method: string, ends: string[]) => {
    const real = Reflect.get(target, method) as (...args: unknown[]) => EventTarget;
    vi.spyOn(target as Record<string, () => unknown>, method).mockImplementation(function (
      this: unknown,
      ...args: unknown[]
    ) {
      const work = real.apply(this, args);
      mine.busy += 1;
      for (const end of ends) work.addEventListener(end, () => (mine.busy -= 1));
      return work;
    });
  };
  watch(IDBFactory.prototype, 'open', ['success', 'error']);
  watch(IDBDatabase.prototype, 'transaction', ['complete', 'abort']);
};
const idle = async (): Promise<void> => {
  do {
    for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r));
  } while (device.busy > 0);
};
/** Moves the clock on, letting storage and encryption keep up. */
const tick = (ms: number) =>
  act(async () => {
    await idle();
    for (let left = ms; left > 0; left -= 500) {
      await vi.advanceTimersByTimeAsync(Math.min(left, 500));
      await idle();
    }
  });
const until = async <T,>(probe: () => T, what: string): Promise<NonNullable<T>> => {
  for (let k = 0; k < 400; k += 1) {
    const value = probe();
    if (value !== null && value !== undefined && value !== false) return value as NonNullable<T>;
    await tick(50);
  }
  throw new Error(`never: ${what}`);
};

// ---- the edge over HTTP --------------------------------------------------------------------------------------------

/** The edge that answers, under the session id it gives out. */
let server: { edge: FakeEdge; sessionId: string };
/** Bearer tokens whose tab has no connection. */
let cutOff: Set<string>;
let calls: Recorded[];

const bearer = (req: Recorded) => (req.headers['authorization'] ?? '').replace('Bearer ', '');
const answer = <T,>(res: ApiResult<T>): Response => {
  if (!res.ok && res.code === 'network') throw new TypeError('offline');
  if (!res.ok) {
    const { code, status, retryAfterSeconds, ...rest } = res;
    const headers: Record<string, string> =
      retryAfterSeconds === undefined ? {} : { 'retry-after': String(retryAfterSeconds) };
    return json(status, { ...rest, ok: undefined, error: code }, headers);
  }
  const text = JSON.stringify(res.value).replaceAll(SESSION_ID, server.sessionId);
  return json(200, JSON.parse(text));
};
const session =
  (
    work: (edge: FakeEdge, token: string, body: unknown, req: Recorded) => Promise<unknown>,
  ): Route =>
  async (req) => {
    if (cutOff.has(bearer(req))) throw new TypeError('offline');
    return answer((await work(server.edge, bearer(req), req.body, req)) as ApiResult<unknown>);
  };
const serve = () => {
  const net = mockFetch({
    'POST /v1/invite/resolve': () => json(200, { state: 'started' }),
    'POST /v1/otp/request': () =>
      json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
    'POST /v1/otp/verify': () =>
      json(200, {
        lobbyToken: LOBBY_TOKEN,
        expiresAt: new Date(Date.now() + 30 * MIN).toISOString(),
        next: 'start',
      }),
    'POST /v1/session/start': session(async (edge) => ({ ok: true, value: edge.start() })),
    'POST /v1/session/attach': session((edge, token) => edge.api.attach(token)),
    'POST /v1/session/events': session((edge, token, body) => edge.api.events(token, body)),
    'POST /v1/session/submit': session((edge, token, body) => edge.api.submit(token, body)),
    'POST /v1/session/buffer-key': session((edge, token, body) => edge.api.bufferKey(token, body)),
    'GET /v1/session/items/:pos': session((edge, token, _body, req) =>
      edge.api.item(token, Number(req.path.split('/').at(-1))),
    ),
  });
  calls = net.calls;
};
const sentBy = (token: string) => calls.filter((k) => bearer(k) === token);

// ---- the page ------------------------------------------------------------------------------------------------------

let pages: Mounted[];

/** Loads the page as a browser does; without a link it is a reload. */
const load = async (link: string | null = null): Promise<HTMLElement> => {
  history.replaceState(null, '', link === null ? '/i' : `/i#${link}`);
  loadedBy(link === null ? 'reload' : 'navigate');
  const boot: Boot = { ...readBoot(), origin: ORIGIN };
  const page = await mount(
    <StrictMode>
      <App boot={boot} />
    </StrictMode>,
  );
  pages.push(page);
  return page.container;
};
/** The page is gone (closed, a crash): nothing of it runs on. What it stored stays. */
const die = async () => {
  await pages.pop()?.unmount();
  await tick(0);
};
const button = (c: HTMLElement, label: string) =>
  until(() => {
    const b = buttonByText(c, label);
    return b !== undefined && !b.disabled ? b : null;
  }, `the button "${label}"`);
const press = async (c: HTMLElement, label: string) => click(await button(c, label));
const box = (c: HTMLElement) => c.querySelector('textarea');
const type = async (c: HTMLElement, text: string) => {
  const field = box(c);
  if (field === null || field.disabled) throw new Error('no answer to type in');
  await typeInto(field, text);
};
const status = (c: HTMLElement) => c.querySelector('[role="status"]')?.textContent;
/** Waits for the test, then opens the written question. */
const toWritten = async (c: HTMLElement) => {
  await until(() => h1Text(c) === viewAt(0).title, 'the test');
  await press(c, testCopy['test.next'].en);
  return until(() => box(c), 'the written question');
};
const login = async (c: HTMLElement) => {
  await press(c, lobbyCopy['otp.send'].en);
  const code = await until(
    () => c.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
    'the code',
  );
  await typeInto(code, '123456');
  await press(c, commonCopy['common.continue'].en);
  await until(() => h1Text(c) === lobbyCopy['rules.title'].en, 'the rules');
  await click(c.querySelector('input[type="checkbox"]') as HTMLInputElement);
  await press(c, lobbyCopy['start.button'].en);
};
/** A first page with a running session, as a start left it. */
const firstPage = async () => {
  saveSession({ sessionToken: FIRST_TOKEN, streamId: 'x', view: viewAt(Date.now()) });
  const c = await load();
  await toWritten(c);
  await tick(3 * SEC);
  return c;
};
const submit = async (c: HTMLElement) => {
  await press(c, testCopy['test.submit'].en);
  await press(c, testCopy['test.confirm'].en);
  await until(() => h1Text(c) === statusCopy['receipt.title'].en, 'the receipt');
  await tick(0);
};

/** Everything the device holds of a session, in all its object stores. */
const rows = async (sessionId = SESSION_ID): Promise<object[]> => {
  await idle();
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error as DOMException);
  });
  const all: unknown[] = [];
  for (const name of db.objectStoreNames) {
    await new Promise<void>((resolve) => {
      const request = db.transaction(name).objectStore(name).getAll();
      request.onsuccess = () => {
        all.push(...(request.result as unknown[]));
        resolve();
      };
    });
  }
  db.close();
  return all.filter((r) => (r as { sessionId: string }).sessionId === sessionId) as object[];
};
/** Its sealed events. */
const records = async () => (await rows()).filter((r) => 'seq' in r);

// "Start test" waits for the code of the parts, which loads in real time, and this file's clock is not real: it ran out first when the
// load was slow. What a late part does has its own tests (parts-screens.test.tsx).
beforeAll(async () => {
  expect(await loadAll(Object.values(SESSION_DEPS.parts))).toBe(true);
});
beforeEach(() => {
  startsAt += 24 * 60 * MIN;
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
    now: startsAt,
  });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.stubGlobal('indexedDB', new IDBFactory());
  watchDevice();
  sessionStorage.clear();
  pages = [];
  cutOff = new Set();
  server = { edge: createFakeEdge(), sessionId: SESSION_ID };
  serve();
});
afterEach(async () => {
  while (pages.length > 0) await die();
  history.replaceState(null, '', '/');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the app with its real buffer and recovery', { timeout: 60_000 }, () => {
  it('(a) an outage of 20 minutes: typing goes on in the same page, nothing is lost, the time is given back', async () => {
    const { edge } = server;
    const c = await firstPage();
    const heading = c.querySelector('h1');
    await type(c, 'one');
    await tick(3 * SEC);
    const deadline = edge.deadlineAt();
    edge.offline = true;
    await type(c, 'one two');
    await tick(MIN);
    await type(c, 'one two three');
    await tick(19 * MIN);
    expect(box(c)).toBeNull();
    expect(status(c)).toBe(`${testCopy['test.paused'].en} ${testCopy['test.savedHere'].en}`);
    edge.offline = false;
    await until(() => box(c), 'the question again');
    expect(status(c)).toBe('Your time was paused for 20 min');
    expect(box(c)?.value).toBe('one two three');
    expect(c.querySelector('h1')).toBe(heading);
    await type(c, 'one two three four');
    await tick(3 * SEC);
    expect(edge.text()).toBe('one two three four');
    expect(edge.credited().creditedSeconds).toBeGreaterThanOrEqual(20 * 60);
    expect(edge.deadlineAt() - deadline).toBe(edge.credited().creditedSeconds * SEC);
    expect(c.textContent).not.toContain(testCopy['test.notRestored'].en);
  });

  it('(a2) what the open page lost in an outage is still told after a reload (FX-7)', async () => {
    const { edge } = server;
    const c = await firstPage();
    await type(c, 'kept');
    await tick(3 * SEC);
    edge.offline = true;
    await type(c, 'kept, and refused later');
    await tick(5 * MIN);
    // The edge cannot take that edit when it is carried.
    edge.onCall = (k) => {
      if (k.route !== 'events' || k.body.origin === undefined) return;
      if (k.body.events.some((e) => e.kind === 'answer.text'))
        edge.faults.push({ ok: false, code: 'bad_request', status: 400 });
    };
    edge.offline = false;
    await until(() => box(c), 'the question again');
    expect(box(c)?.value).toBe('kept');
    expect(c.textContent).toContain(testCopy['test.notRestored'].en);
    await die();
    // No edit is left on the device to tell it.
    expect((await records()).filter((r) => 'edit' in r && r.edit)).toEqual([]);
    const again = await load();
    await toWritten(again);
    expect(again.textContent).toContain(testCopy['test.notRestored'].en);
    await submit(again); // confirmed: told
    await die();
    const receipt = await load();
    await until(() => h1Text(receipt) === statusCopy['receipt.title'].en, 'the receipt');
    expect(receipt.textContent).not.toContain(statusCopy['receipt.unsaved'].en);
  });

  it('(b) the page dies with unsent edits: a reload has every word, and the receipt empties the device', async () => {
    const { edge } = server;
    const c = await firstPage();
    await type(c, 'sent');
    await tick(3 * SEC);
    edge.offline = true;
    await type(c, 'sent, and not sent');
    await tick(5 * SEC);
    await die();
    expect(edge.text()).toBe('sent');
    const kept = await records();
    expect(kept.length).toBeGreaterThan(0);
    expect(JSON.stringify(kept)).not.toContain('not sent');
    await tick(30 * SEC); // M3b W1-8: a page closed for longer asks for the code, case (c)
    edge.offline = false;
    const again = await load();
    await toWritten(again);
    expect(box(again)?.value).toBe('sent, and not sent');
    expect(edge.text()).toBe('sent, and not sent');
    expect(calls.some((k) => k.path === '/v1/invite/resolve')).toBe(false);
    await type(again, 'sent, and not sent. More');
    expect(await rows()).not.toEqual([]);
    await submit(again);
    expect(edge.text()).toBe('sent, and not sent. More');
    expect(await rows()).toEqual([]);
    expect(again.textContent).not.toContain(statusCopy['receipt.unsaved'].en);
  });

  it('(c) the same through a new login on this device', async () => {
    const { edge } = server;
    const c = await firstPage();
    edge.offline = true;
    await type(c, 'typed before the crash');
    await tick(5 * SEC);
    await die();
    sessionStorage.clear(); // the tab is gone too
    await tick(MIN);
    edge.offline = false;
    const again = await load(LINK_TOKEN);
    await login(again);
    await toWritten(again);
    expect(box(again)?.value).toBe('typed before the crash');
    await submit(again);
    expect(edge.text()).toBe('typed before the crash');
    expect(await rows()).toEqual([]);
  });

  it('(c2) five quiet minutes without a network, then a reload: the open page was seen all along, so no code (M3b W1-8)', async () => {
    const { edge } = server;
    await firstPage();
    edge.offline = true;
    await tick(5 * MIN);
    await die();
    edge.offline = false;
    await toWritten(await load());
    expect(calls.some((k) => k.path === '/v1/invite/resolve')).toBe(false);
  });

  it('(c3) closed for longer than two minutes: link and code again, and the unsent words are still on the device (M3b W1-8)', async () => {
    const { edge } = server;
    const c = await firstPage();
    edge.offline = true;
    await type(c, 'only on this device');
    await tick(5 * SEC);
    await die();
    await tick(2 * MIN + 1 * SEC);
    edge.offline = false;
    const attaches = calls.filter((k) => k.path === '/v1/session/attach').length;
    const bare = await load();
    await until(
      () => bare.textContent?.includes(lobbyCopy['unavailable.no_link'].en) === true,
      'no link',
    );
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(calls.filter((k) => k.path === '/v1/session/attach')).toHaveLength(attaches);
    expect(await records()).not.toEqual([]);
    await die();
    const again = await load(LINK_TOKEN);
    await login(again);
    await toWritten(again);
    expect(box(again)?.value).toBe('only on this device');
  });

  it('(d) an outage past the credit: on hold, with everything typed delivered', async () => {
    const { edge } = server;
    const c = await firstPage();
    edge.offline = true;
    await type(c, 'typed before the hold');
    await tick(33 * MIN);
    expect(status(c)).toBe(
      `${testCopy['test.connectionLost'].en} ${testCopy['test.savedHere'].en}`,
    );
    edge.offline = false;
    await until(() => h1Text(c) === statusCopy['hold.title'].en, 'on hold');
    expect(edge.state()).toBe('suspended_awaiting_reschedule');
    expect(edge.text()).toBe('typed before the hold');
    expect(c.textContent).not.toContain(statusCopy['receipt.unsaved'].en);
    await tick(0);
    expect(await records()).toEqual([]);
  });

  /** A page that dies with an edit the edge never got; the tab is gone too. */
  const losePower = async () => {
    const c = await firstPage();
    server.edge.offline = true;
    await type(c, 'typed before the power cut');
    await tick(5 * SEC);
    await die();
    sessionStorage.clear();
    server.edge.offline = false;
  };

  it('(d2) a new login past the tail window: on hold, and it says what this device still holds (FX-6)', async () => {
    await losePower();
    await tick(60 * MIN);
    const c = await load(LINK_TOKEN);
    await login(c);
    await until(() => h1Text(c) === statusCopy['hold.title'].en, 'on hold');
    expect(c.textContent).toContain(statusCopy['receipt.unsaved'].en);
    expect(server.edge.text()).toBe('');
    expect((await records()).length).toBeGreaterThan(0);
  });

  it('(d3) a new login on a session finished elsewhere: the receipt says so, and the device is emptied (FX-6)', async () => {
    const { edge } = server;
    await losePower();
    const streamId = edge.activeStream() ?? '';
    await edge.api.submit(FIRST_TOKEN, { streamId, finalSeq: edge.hw(streamId) });
    const c = await load(LINK_TOKEN);
    await login(c);
    await until(() => h1Text(c) === statusCopy['receipt.title'].en, 'the receipt');
    expect(c.textContent).toContain(statusCopy['receipt.unsaved'].en);
    await tick(0);
    expect(await rows()).toEqual([]);
  });

  it('(e) a second tab takes over: the first one stops and deletes nothing', async () => {
    const { edge } = server;
    const first = await firstPage();
    cutOff.add(FIRST_TOKEN);
    await type(first, 'from the first tab');
    await tick(5 * SEC);
    const second = await load(LINK_TOKEN);
    await login(second);
    await toWritten(second);
    expect(box(second)?.value).toBe('from the first tab');
    await tick(3 * SEC);
    cutOff.add(edge.token());
    await type(second, 'from the first tab, and the second');
    await tick(2 * SEC);
    const kept = await records();
    expect(kept.length).toBeGreaterThan(0);
    cutOff.delete(FIRST_TOKEN);
    await until(
      () => first.textContent?.includes(lobbyCopy['error.superseded'].en),
      'the first tab to stop',
    );
    const said = sentBy(FIRST_TOKEN).length;
    await tick(5 * SEC);
    expect(sentBy(FIRST_TOKEN)).toHaveLength(said);
    const left = JSON.stringify(await records());
    for (const record of kept) expect(left).toContain(JSON.stringify(record));
    cutOff.clear();
    await tick(12 * SEC);
    expect(edge.text()).toBe('from the first tab, and the second');
  });

  it('(f) a browser that refuses storage: all of it works, and nothing claims to be saved here', async () => {
    vi.stubGlobal('indexedDB', {
      open: () => {
        throw new DOMException('refused', 'SecurityError');
      },
    });
    const { edge } = server;
    const claims = () => /on this device/.test(document.body.textContent ?? '');
    const c = await firstPage();
    expect(c.textContent).toContain(testCopy['test.keepOpen'].en);
    edge.offline = true;
    await type(c, 'only in memory');
    await tick(20 * SEC);
    expect(status(c)).toBe(testCopy['test.offlineNotSaving'].en);
    expect(claims()).toBe(false);
    await tick(5 * MIN);
    expect(status(c)).toBe(testCopy['test.paused'].en);
    expect(c.textContent).toContain(testCopy['test.keepOpen'].en);
    expect(claims()).toBe(false);
    edge.offline = false;
    await until(() => box(c), 'the question again');
    expect(box(c)?.value).toBe('only in memory');
    await submit(c);
    expect(edge.text()).toBe('only in memory');
  });

  it('(g) another candidate in the same tab: what the first one left is neither shown nor carried (rule 5)', async () => {
    const first = server.edge;
    const c = await firstPage();
    first.offline = true;
    await type(c, 'words of the first candidate');
    await tick(5 * SEC);
    const kept = await records();
    expect(kept.length).toBeGreaterThan(0);
    server = { edge: createFakeEdge(), sessionId: OTHER_SESSION };
    const seen = calls.length;
    // They open their own link in this very tab, mid-test.
    await act(async () => {
      location.hash = OTHER_LINK;
      window.dispatchEvent(new Event('hashchange'));
    });
    expect(location.hash).toBe('');
    await login(c);
    const field = await toWritten(c);
    expect(field.value).toBe('');
    await type(c, 'my own words');
    await tick(3 * SEC);
    const { edge } = server;
    expect(edge.text()).toBe('my own words');
    expect(edge.calls.filter((k) => k.route === 'events' && k.body.origin !== undefined)).toEqual(
      [],
    );
    const after = calls.slice(seen);
    expect(after.filter((k) => bearer(k) === FIRST_TOKEN)).toEqual([]);
    expect(JSON.stringify(after.map((k) => k.body))).not.toContain('first candidate');
    expect(sessionStorage.getItem(SESSION_KEY)).not.toContain(FIRST_TOKEN);
    expect(sessionStorage.getItem(SESSION_KEY)).toContain(OTHER_SESSION);
    // The records stay sealed on the device for their own session.
    expect(await records()).toEqual(kept);
    await submit(c);
    expect(await rows(OTHER_SESSION)).toEqual([]);
    expect(await records()).toEqual(kept);
  });
});
