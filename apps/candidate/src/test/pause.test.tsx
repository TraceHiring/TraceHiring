// @vitest-environment happy-dom
// The outage pause on the open page (specs/m3a-session-authority.md A-6, §7, W2-6, W2-8, W2-10, W2-11, W2-15;
// AT-M3a-01, AT-M3a-31; E1, E2, E5, E9, E28), on a fake clock against a small SessionDO: when the item goes and comes
// back, the order attach, carry, attach, unlock, typing on afterwards on the same page, and what must not happen
// meanwhile (no auto-submit of a credited session, no section closing, no answer lost or applied twice).
import type { ClientEventV3, Receipt } from '@trace/shared/contracts/candidate';
import { act, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Recover, StreamTail } from '../buffer/types';
import { buttonByText, click, mount, typeInto, type Mounted } from '../dom.test-helpers';
import {
  createFakeSession,
  type FakeSession,
  type FakeSessionOptions,
} from '../fake-session.test-helpers';
import {
  mcqSection,
  RECEIPT,
  SECTION_ID,
  SESSION_ID,
  SESSION_TOKEN,
  writtenSection,
} from '../fixtures.test-helpers';
import { createSessionBuffers } from '../session-buffers';
import {
  fakeDevice,
  fakeRecover,
  type FakeDevice,
  testDefaults,
} from '../session-fakes.test-helpers';
import { lostOf, saveSession } from '../session-store';
import { Test, type TestEnd } from './Test';
import { testCopy } from './copy';
import { say } from '../i18n/define';

const SEC = 1_000;
const MIN = 60 * SEC;
/** Each test starts a day after the one before: clock.ts keeps the last time it read, which must never be ahead. */
let startsAt = Date.now();

let app: Mounted | undefined;
let edge: FakeSession;
let device: FakeDevice;
let c: HTMLElement;
let openedMono: number;
let receipts: Receipt[];
let ends: TestEnd[];
let suspended: number;
/** Unsaved changes each end of the screen reported. */
let lost: number[];

/** Moves both clocks and runs what is due. */
const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const start = async (options: FakeSessionOptions = {}, recover: Recover = fakeRecover) => {
  edge = createFakeSession(options);
  openedMono = performance.now();
  // One element for good: an inline one would open another set of buffers at every render.
  const buffers = createSessionBuffers(device.openBuffer, edge.api);
  app = await mount(
    <StrictMode>
      <Test
        {...testDefaults()}
        api={edge.api}
        sessionToken={SESSION_TOKEN}
        view={edge.view()}
        offsetMs={0}
        buffers={buffers}
        sentAtMono={openedMono}
        recover={recover}
        onReceipt={(r, refused) => {
          receipts.push(r);
          lost.push(refused);
        }}
        onSuspended={(refused) => {
          suspended += 1;
          lost.push(refused);
        }}
        onEnd={(why) => ends.push(why)}
      />
    </StrictMode>,
  );
  c = app.container;
  await tick(0);
};

/** The machine sleeps: the wall clock moves on, performance.now() does not, and no timer runs. */
const sleepFor = (ms: number) => vi.setSystemTime(Date.now() + ms);

const box = () => c.querySelector('textarea');
const radios = () => c.querySelectorAll('input[type="radio"]');
const press = async (label: string) => {
  const b = buttonByText(c, label);
  if (b === undefined || b.disabled) throw new Error(`no enabled button "${label}"`);
  await click(b);
};
const choose = async (id: string) => {
  const option = c.querySelector<HTMLInputElement>(`input[value="${id}"]`);
  if (option === null) throw new Error(`no option ${id}`);
  await click(option);
};
const type = async (value: string) => {
  const field = box();
  if (field === null) throw new Error('no textarea');
  await typeInto(field, value);
};
const toWritten = async () => {
  await press(testCopy['test.next'].en);
  await tick(10);
  expect(box()).not.toBeNull();
};
/** The recovery fake, with `count` changes of this device that the edge did not take. */
const losing =
  (count: () => number): Recover =>
  async (deps) => {
    const out = await fakeRecover(deps);
    return out.kind === 'end' ? out : { ...out, refused: count() };
  };
const says = (line: string) =>
  [...c.querySelectorAll('[role="status"]')].some((el) => el.textContent === line);
const status = () => c.querySelector('[role="status"]')?.textContent;
const clock = () => c.querySelector('[data-testid="timer"]')?.textContent;
/** The `t` of the newest acknowledged event: what A-6 counts from. */
const tMaxAcked = () => Math.max(...[...edge.streams.values()].map((s) => s.tLast ?? 0));
/** Runs until `ms` after the newest acknowledged event. */
const untilAfterAck = (ms: number) => tick(openedMono + tMaxAcked() + ms - performance.now());
const paste = (text: string) =>
  act(async () => {
    const e = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'clipboardData', { value: { getData: () => text } });
    document.body.dispatchEvent(e);
  });
/** The routes from the first attach on, without item reads. */
const fromAttach = () => {
  const routes = edge.routes().filter((r) => r !== 'item');
  // A carry of several batches counts once.
  return routes.slice(routes.indexOf('attach')).filter((r, k, all) => r !== all[k - 1]);
};

beforeEach(() => {
  startsAt += 24 * 60 * MIN;
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
    now: startsAt,
  });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  sessionStorage.clear();
  device = fakeDevice();
  receipts = [];
  ends = [];
  suspended = 0;
  lost = [];
});
afterEach(async () => {
  await app?.unmount();
  app = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the pause', () => {
  it('takes the item away 120 s after the newest acknowledged event, not 1 s before', async () => {
    await start();
    await toWritten();
    await type('typed online');
    await tick(3 * SEC);
    edge.net.up = false;
    await type('typed online, then offline');
    await untilAfterAck(119 * SEC);
    expect(box()?.value).toBe('typed online, then offline');
    expect(box()?.disabled).toBe(false);
    expect(status()).toBe(testCopy['test.offline'].en);
    await untilAfterAck(120 * SEC + 1);
    expect(box()).toBeNull();
    expect(c.textContent).not.toContain('Describe a queue');
    // Polite, word for word (§7).
    expect(status()).toBe(
      'Connection lost. Your time is paused. Your answers are saved on this device.',
    );
    expect(c.querySelector('[role="status"]')?.getAttribute('aria-live')).toBe('polite');
    // Navigation and submit are off too.
    const nav = [...c.querySelectorAll<HTMLButtonElement>('nav button')];
    expect(nav.map((b) => b.disabled)).toEqual([true, true]);
    for (const label of [
      testCopy['test.previous'].en,
      testCopy['test.next'].en,
      testCopy['test.submit'].en,
    ])
      expect(buttonByText(c, label)?.disabled, label).toBe(true);
  });

  it('a short outage (90 s) pauses nothing, credits nothing and keeps the stream (E1)', async () => {
    await start();
    await toWritten();
    await tick(3 * SEC);
    edge.net.up = false;
    await type('offline words');
    await tick(90 * SEC);
    edge.net.up = true;
    await tick(15 * SEC);
    expect(edge.texts.get(2)).toBe('offline words');
    expect(box()?.value).toBe('offline words');
    expect(edge.routes()).not.toContain('attach');
    expect(edge.creditedSeconds()).toBe(0);
  });

  it('a reload is warned about from the outage to its end, and never while the line is up (M3A-REV-21)', async () => {
    const asks = () => {
      const event = new Event('beforeunload', { cancelable: true });
      globalThis.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await start();
    await toWritten();
    await tick(3 * SEC);
    expect(asks()).toBe(false);
    edge.net.up = false;
    await type('offline words');
    await tick(20 * SEC);
    expect(asks()).toBe(true);
    await untilAfterAck(125 * SEC); // paused
    expect(asks()).toBe(true);
    edge.net.up = true;
    await tick(30 * SEC);
    expect(asks()).toBe(false);
  });

  // The edge counts the outage from the last request that it got (A-1), and says nothing of one that is shorter than 120 s.
  it('a question that was read after the last event counts: the pause begins when the edge’s does', async () => {
    await start();
    await tick(8 * SEC);
    const readAt = performance.now();
    await toWritten();
    edge.net.up = false;
    expect(readAt).toBeGreaterThan(openedMono + tMaxAcked() + 5 * SEC);
    await untilAfterAck(123 * SEC);
    expect(box()).not.toBeNull();
    await tick(readAt + 120.5 * SEC - performance.now());
    expect(box()).toBeNull();
    edge.net.up = true;
    await tick(15 * SEC);
    expect(edge.creditedSeconds()).toBeGreaterThanOrEqual(120);
    expect(box()).not.toBeNull();
  });

  it('but only for 10 s: later edits could be refused as made during the pause (A-7)', async () => {
    await start();
    await tick(3 * SEC);
    edge.api.events = async () => ({ ok: false, code: 'network', status: 0 });
    await tick(30 * SEC);
    await toWritten(); // the edge answers this one
    await untilAfterAck(129 * SEC);
    expect(box()).not.toBeNull();
    await untilAfterAck(130.5 * SEC);
    expect(box()).toBeNull();
  });

  it('while paused the clock stands and says nothing, for as long as it takes', async () => {
    await start({ durationMs: 12 * MIN });
    await tick(3 * SEC);
    edge.net.up = false;
    await untilAfterAck(121 * SEC);
    const stands = clock();
    await tick(8 * MIN);
    expect(clock()).toBe(stands);
    expect(c.querySelector('[data-testid="timer"] + [aria-live]')?.textContent).toBe('');
    await tick(8 * MIN); // past the deadline it had
    expect(clock()).toBe(stands);
    expect(status()).toContain(testCopy['test.paused'].en);
    expect(edge.routes()).not.toContain('submit');
  });

  it('there is none when it would begin after the deadline: the time runs out and the test submits (E5)', async () => {
    await start({ durationMs: 5 * MIN });
    await toWritten();
    await tick(4 * MIN);
    edge.net.up = false;
    await type('last words');
    await tick(MIN + SEC);
    expect(status()).toBe(testCopy['test.timeUp'].en);
    // Also once the 120 s are over: the pause would have begun after the deadline.
    await tick(3 * MIN);
    expect(box()).not.toBeNull();
    expect(status()).toBe(testCopy['test.timeUp'].en);
    expect(edge.routes()).not.toContain('attach');
    expect(edge.routes()).not.toContain('submit');
  });

  it('a key pressed after the pause was due is not taken, even if the timer is late', async () => {
    await start();
    await toWritten();
    await tick(3 * SEC);
    edge.net.up = false;
    await type('in time');
    // The timers are throttled (a background tab): only the clock moves.
    const real = performance.now.bind(performance);
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => real() + 5 * MIN);
    await type('in time, too late');
    expect(box()).toBeNull();
    spy.mockRestore();
    expect(JSON.stringify(device.events(SESSION_ID))).toContain('in time');
    expect(JSON.stringify(device.events(SESSION_ID))).not.toContain('too late');
  });

  it.each([
    ['waiting', true],
    ['off', true],
    ['full', true],
    ['saving', false],
  ] as const)(
    'W2-10: with the device %s it promises only what is true',
    async (state, keepOpen) => {
      await start();
      await tick(3 * SEC);
      await act(async () => device.setStatus(state));
      if (state === 'waiting') expect(c.textContent).not.toContain(testCopy['test.keepOpen'].en);
      edge.net.up = false;
      await tick(30 * SEC);
      expect(c.textContent?.includes(testCopy['test.keepOpen'].en)).toBe(keepOpen);
      await untilAfterAck(121 * SEC);
      expect(c.textContent).toContain(testCopy['test.paused'].en);
      expect(c.textContent?.includes(testCopy['test.keepOpen'].en)).toBe(keepOpen);
      expect(c.textContent?.includes(testCopy['test.savedHere'].en)).toBe(!keepOpen);
    },
  );
});

describe('W2-19: honest wording', () => {
  /** An outage of `ms` that the edge gives back. */
  const outage = async (ms: number) => {
    edge.net.up = false;
    await tick(ms);
    edge.net.up = true;
    await tick(20 * SEC);
    expect(status()).toMatch(/^Your time was paused for|^Back online/);
  };

  it('"your time is paused" goes once the outage has outlasted the credit', async () => {
    await start({ durationMs: 90 * MIN });
    await tick(3 * SEC);
    await outage(20 * MIN);
    const left = 30 * 60 - edge.creditedSeconds();
    expect(left).toBeGreaterThan(8 * 60);
    edge.net.up = false;
    await untilAfterAck(left * SEC - 5 * SEC);
    expect(status()).toBe(`${testCopy['test.paused'].en} ${testCopy['test.savedHere'].en}`);
    await tick(10 * SEC);
    expect(status()).toBe('Connection lost. Your answers are saved on this device.');
    await act(async () => device.setStatus('off'));
    expect(status()).toBe('Connection lost.');
  });

  it('it is never shown when no resume is left', async () => {
    await start({ durationMs: 90 * MIN });
    await tick(3 * SEC);
    for (let k = 0; k < 3; k += 1) await outage(4 * MIN);
    edge.net.up = false;
    await untilAfterAck(121 * SEC);
    expect(box() ?? radios().length).toBe(0);
    expect(status()).toBe(`${testCopy['test.connectionLost'].en} ${testCopy['test.savedHere'].en}`);
  });

  it('the credit an ack reports counts, not only the one of the view', async () => {
    await start({ durationMs: 90 * MIN });
    const { events } = edge.api;
    edge.api.events = async (...args) => {
      const res = await events(...args);
      if (!res.ok) return res;
      const connectivity = { creditedSeconds: 1_790, creditedResumes: 1 };
      return { ok: true, value: { ...res.value, connectivity } };
    };
    await tick(3 * SEC);
    edge.net.up = false;
    await untilAfterAck(121 * SEC);
    expect(status()).toBe(`${testCopy['test.connectionLost'].en} ${testCopy['test.savedHere'].en}`);
  });

  it.each(['waiting', 'off', 'full', 'saving'] as const)(
    'offline before the pause, with the device %s',
    async (state) => {
      await start();
      await tick(3 * SEC);
      await act(async () => device.setStatus(state));
      edge.net.up = false;
      await tick(30 * SEC);
      const kept = state === 'saving';
      expect(status()).toBe(
        kept ? testCopy['test.offline'].en : testCopy['test.offlineNotSaving'].en,
      );
      // The same promise in the submit's own error.
      await press(testCopy['test.submit'].en);
      await press(testCopy['test.confirm'].en);
      await tick(15 * SEC);
      const alert = c.querySelector('[role="alert"]')?.textContent ?? '';
      expect(alert).toContain('is not submitted yet');
      expect(alert.includes('kept on this device')).toBe(kept);
    },
  );
});

describe('keyboard focus around the pause', () => {
  const heading = () => c.querySelector('h2');
  const cut = async () => {
    await tick(3 * SEC);
    edge.net.up = false;
    await untilAfterAck(121 * SEC);
  };
  const back = async () => {
    edge.net.up = true;
    await tick(20 * SEC);
  };

  it('goes from the answer to the question heading, and back to the same place in the answer', async () => {
    await start();
    await toWritten();
    await type('some words');
    box()?.focus();
    box()?.setSelectionRange(4, 6);
    await cut();
    expect(box()).toBeNull();
    expect(document.activeElement).toBe(heading());
    await back();
    expect(box()).not.toBeNull();
    expect(document.activeElement).toBe(box());
    expect([box()?.selectionStart, box()?.selectionEnd]).toEqual([4, 6]);
  });

  it('goes back to the same choice', async () => {
    await start();
    const option = () => c.querySelector<HTMLInputElement>('input[value="b"]');
    option()?.focus();
    await cut();
    expect(document.activeElement).toBe(heading());
    await back();
    expect(document.activeElement).toBe(option());
  });

  it('is left alone when it was elsewhere, before or meanwhile', async () => {
    await start();
    await toWritten();
    const h1 = c.querySelector('h1');
    h1?.focus();
    await cut();
    expect(document.activeElement).toBe(h1);
    await back();
    expect(document.activeElement).toBe(h1);
    box()?.focus();
    await cut();
    expect(document.activeElement).toBe(heading());
    h1?.focus(); // the candidate goes to read the clock
    await back();
    expect(document.activeElement).toBe(h1);
  });
});

describe('after the pause', () => {
  it('20 min offline: attach, carry, attach, then the item is back and typing goes on (AT-M3a-01)', async () => {
    await start();
    await toWritten();
    await type('one');
    await tick(3 * SEC);
    edge.net.up = false;
    await type('one two');
    await tick(60 * SEC);
    await type('one two three');
    await tick(19 * MIN);
    expect(box()).toBeNull();
    const shown: boolean[] = [];
    edge.net.before = (route) => {
      if (route === 'attach' || route === 'carry') shown.push(box() !== null);
    };
    edge.net.up = true;
    await tick(15 * SEC);
    expect(fromAttach().slice(0, 3)).toEqual(['attach', 'carry', 'attach']);
    // Locked until the last of them.
    expect(shown).toContain(false);
    expect(shown).not.toContain(true);
    expect(edge.creditedSeconds()).toBeGreaterThanOrEqual(20 * 60);
    expect(box()?.value).toBe('one two three');
    expect(status()).toBe('Your time was paused for 20 min');
    expect(c.textContent).not.toContain(testCopy['test.notRestored'].en);
    expect(edge.texts.get(2)).toBe('one two three');
    await type('one two three four');
    await tick(3 * SEC);
    expect(edge.texts.get(2)).toBe('one two three four');
    expect(receipts).toEqual([]);
    expect(ends).toEqual([]);
  });

  it('the clock then shows the time that was left when the connection was lost', async () => {
    await start({ durationMs: 10 * MIN });
    await tick(4 * MIN);
    edge.net.up = false;
    await tick(15 * MIN);
    edge.net.up = true;
    await tick(12 * SEC);
    expect(clock()).toMatch(/^0(?:6:0|5:5)/);
    expect(receipts).toEqual([]);
  });

  it('a stream_closed without a pause here (the machine slept) goes the same way, no word lost', async () => {
    await start();
    await toWritten();
    await type('before sleep');
    sleepFor(10 * MIN);
    await tick(5 * SEC);
    expect(fromAttach().slice(0, 3)).toEqual(['attach', 'carry', 'attach']);
    expect(edge.texts.get(2)).toBe('before sleep');
    expect(box()?.value).toBe('before sleep');
    expect(status()).toBe('Your time was paused for 10 min');
  });

  it('a device that stores nothing: what this page still holds in memory is carried', async () => {
    device.setStatus('off');
    await start();
    await toWritten();
    await tick(3 * SEC);
    edge.net.up = false;
    await type('only in memory');
    await tick(5 * MIN);
    expect(device.events(SESSION_ID)).toEqual([]);
    edge.net.up = true;
    await tick(15 * SEC);
    expect(edge.texts.get(2)).toBe('only in memory');
    expect(box()?.value).toBe('only in memory');
  });

  it('a session whose time was given back is not submitted, though its clock had run out here', async () => {
    await start({ durationMs: 5 * MIN });
    await tick(MIN);
    sleepFor(10 * MIN); // the clock is at zero when the machine wakes
    await tick(11 * SEC);
    expect(edge.creditedSeconds()).toBeGreaterThanOrEqual(590);
    expect(edge.state()).toBe('in_progress');
    expect(receipts).toEqual([]);
    expect(radios()).toHaveLength(2);
    expect(status()).not.toBe(testCopy['test.timeUp'].en);
    expect(buttonByText(c, testCopy['test.submit'].en)?.disabled).toBe(false);
    // When the credited time is over it does submit.
    await tick(5 * MIN);
    expect(receipts).toEqual([RECEIPT]);
  });

  // A device that was started with a wrong clock and then gets the time from the network: no time has passed.
  describe('the clock of the device changes during the test', () => {
    const setClock = (ms: number) => {
      edge.device.aheadMs += ms;
      vi.setSystemTime(Date.now() + ms);
    };
    const runs = () => {
      expect(edge.state()).toBe('in_progress');
      expect(receipts).toEqual([]);
      expect(status()).not.toBe(testCopy['test.timeUp'].en);
    };

    it('an hour forward: nothing is submitted, the timer is the server’s, and the test ends when it is over', async () => {
      await start();
      await tick(MIN);
      setClock(60 * MIN);
      await tick(10 * SEC);
      runs();
      expect(clock()).toMatch(/^28:/);
      await choose('a');
      await tick(28 * MIN);
      runs();
      expect(edge.choices.get(1)).toBe('a');
      await tick(MIN);
      expect(receipts).toEqual([RECEIPT]);
    });

    it('an hour forward while an answer is on its way: the same', async () => {
      await start();
      await tick(MIN);
      const { events } = edge.api;
      edge.api.events = async (token, batch) => {
        await new Promise((r) => setTimeout(r, 2 * SEC));
        const res = await events(token, batch);
        await new Promise((r) => setTimeout(r, 2 * SEC));
        return res;
      };
      await choose('a');
      await tick(4 * SEC); // the batch left and is not answered yet
      expect(edge.choices.get(1)).toBe('a');
      setClock(60 * MIN);
      await tick(20 * SEC);
      runs();
      expect(clock()).toMatch(/^28:/);
    });

    it('an hour forward while offline: nothing is submitted when the connection is back', async () => {
      await start();
      await tick(MIN);
      edge.net.up = false;
      setClock(60 * MIN);
      await tick(30 * SEC);
      edge.net.up = true;
      await tick(20 * SEC);
      runs();
      expect((radios()[0] as HTMLInputElement).disabled).toBe(false);
    });

    // Between two answers the time goes on by a clock that nobody can set (SPEC-B-2).
    it.each([
      ['an hour forward', 60],
      ['an hour back', -60],
    ])(
      '%s without a connection: the timer goes on as before, and nothing is locked',
      async (_name, minutes) => {
        await start();
        await toWritten();
        await tick(MIN);
        edge.net.up = false;
        const before = clock();
        setClock(minutes * MIN);
        await tick(1);
        expect(clock()).toBe(before);
        await tick(20 * SEC);
        runs();
        expect(clock()).toMatch(/^28:/);
        expect(box()?.disabled).toBe(false);
        // It asks once for the change of the clock, not again and again.
        expect(edge.routes().filter((r) => r === 'events').length).toBeLessThan(45);
      },
    );

    // SPEC-B-3: how long an answer travelled is told by the same clock.
    it.each([60, -60])(
      'by %i minutes while an answer travels, then nothing more comes: no shift',
      async (minutes) => {
        await start();
        await tick(MIN);
        const { events } = edge.api;
        let last = false;
        edge.api.events = async (token, batch) => {
          if (last) return { ok: false, code: 'network', status: 0 };
          await new Promise((r) => setTimeout(r, 2 * SEC));
          const res = await events(token, batch);
          await new Promise((r) => setTimeout(r, 2 * SEC));
          return res;
        };
        await choose('a');
        await tick(4 * SEC);
        setClock(minutes * MIN);
        await tick(1_500);
        last = true;
        await tick(10 * SEC);
        runs();
        expect(clock()).toMatch(/^28:4/);
      },
    );

    it('the device sleeps for a minute and its own clock stood still: the page asks at once', async () => {
      await start();
      await tick(MIN + 3 * SEC);
      const asked = () => edge.routes().filter((r) => r === 'events').length;
      const before = asked();
      sleepFor(MIN); // no timer ran, and the edge's time went on
      await tick(1_500);
      expect(asked()).toBeGreaterThan(before);
      expect(clock()).toMatch(/^27:5/);
      runs();
      const after = asked();
      await tick(3 * SEC);
      expect(asked() - after).toBeLessThanOrEqual(1); // told once, it is right again
    });

    it('an hour back: the timer is the server’s again with its next answer', async () => {
      await start();
      await tick(MIN);
      setClock(-60 * MIN);
      await tick(20 * SEC);
      runs();
      expect(clock()).toMatch(/^28:/);
    });
  });

  it('answers lost on the way back (E9, E28): nothing is applied twice', async () => {
    await start();
    await toWritten();
    await tick(3 * SEC);
    edge.net.loseAnswers = true;
    await type('ab');
    await tick(3 * SEC);
    await type('abcd');
    await tick(125 * SEC);
    expect(box()).toBeNull();
    edge.net.loseAnswers = false;
    await tick(15 * SEC);
    expect(edge.texts.get(2)).toBe('abcd');
    expect(box()?.value).toBe('abcd');
    // The edge heard from the page all along: no credit, and the page does not claim any.
    expect(edge.creditedSeconds()).toBe(0);
    expect(status()).toBe(testCopy['test.backOnline'].en);
  });

  it('another outage in the middle of the carry: the page stays locked, then goes on with everything', async () => {
    await start();
    await toWritten();
    await tick(3 * SEC);
    edge.net.up = false;
    for (let k = 1; k <= 150; k += 1) await type('x'.repeat(k));
    await tick(5 * MIN);
    let carries = 0;
    edge.net.before = (route) => {
      if (route === 'carry' && (carries += 1) === 2) edge.net.up = false;
    };
    edge.net.up = true;
    await tick(15 * SEC);
    expect(edge.net.up).toBe(false);
    expect(box()).toBeNull();
    await tick(4 * MIN);
    expect(box()).toBeNull();
    edge.net.up = true;
    await tick(30 * SEC);
    expect(edge.texts.get(2)).toBe('x'.repeat(150));
    expect(box()?.value).toBe('x'.repeat(150));
  });

  it('W2-15: says so when some of the latest changes are not in the answers', async () => {
    let refused = 2;
    await start({}, async (deps) => {
      const out = await fakeRecover(deps);
      return out.kind === 'live' ? { ...out, refused } : out;
    });
    await tick(3 * SEC);
    expect(c.textContent).not.toContain(testCopy['test.notRestored'].en);
    sleepFor(5 * MIN);
    await tick(15 * SEC);
    const line = [...c.querySelectorAll('[role="status"]')].find(
      (el) => el.textContent === testCopy['test.notRestored'].en,
    );
    expect(line?.getAttribute('aria-live')).toBe('polite');
    expect(testCopy['test.notRestored'].en).toBe(
      'Some of your latest changes could not be restored. Please check your answers.',
    );
    // W2-16.4: a later recovery that loses nothing does not take it back; the receipt still counts the first loss.
    refused = 0;
    sleepFor(5 * MIN);
    await tick(15 * SEC);
    expect(line?.textContent).toBe(testCopy['test.notRestored'].en);
    refused = 1;
    sleepFor(5 * MIN);
    await tick(15 * SEC);
    sleepFor(60 * MIN); // the time runs out
    await tick(20 * SEC);
    expect(lost.at(-1)).toBe(3);
  });

  it('W2-16.4: the notice goes, and the count starts again, once the candidate has confirmed a submit', async () => {
    await start({}, async (deps) => {
      const out = await fakeRecover(deps);
      return out.kind === 'live' ? { ...out, refused: 2 } : out;
    });
    await tick(3 * SEC);
    sleepFor(5 * MIN);
    await tick(15 * SEC);
    expect(c.textContent).toContain(testCopy['test.notRestored'].en);
    await press(testCopy['test.submit'].en);
    await press(testCopy['test.confirm'].en);
    await tick(5 * SEC);
    expect(lost).toEqual([0]);
  });

  it('counts every round of one recovery', async () => {
    let round = 0;
    await start({}, async (deps) => {
      round += 1;
      if (round === 1) return { kind: 'end', why: 'network', refused: 2 };
      const out = await fakeRecover(deps);
      return out.kind === 'live' ? { ...out, refused: 0 } : out;
    });
    await tick(3 * SEC);
    sleepFor(5 * MIN);
    await tick(30 * SEC);
    expect(round).toBe(2);
    expect(c.textContent).toContain(testCopy['test.notRestored'].en);
  });

  it('recovery that gives up for the network starts again by itself after 10 s', async () => {
    const at: number[] = [];
    await start({}, async (deps) => {
      at.push(performance.now());
      return at.length === 1 ? { kind: 'end', why: 'network', refused: 0 } : fakeRecover(deps);
    });
    await toWritten();
    await type('kept');
    sleepFor(5 * MIN);
    await tick(20 * SEC);
    expect(at).toHaveLength(2);
    expect((at[1] ?? 0) - (at[0] ?? 0)).toBe(10 * SEC);
    expect(box()?.value).toBe('kept');
    expect(ends).toEqual([]);
  });

  it('a page superseded meanwhile stops, sends nothing more and deletes nothing', async () => {
    await start();
    await toWritten();
    await tick(3 * SEC);
    edge.net.up = false;
    await type('mine');
    await tick(5 * MIN);
    edge.supersede();
    edge.net.up = true;
    await tick(15 * SEC);
    expect(ends).toEqual(['superseded']);
    const calls = edge.calls.length;
    await tick(MIN);
    expect(edge.calls).toHaveLength(calls);
    expect(device.log.filter((l) => /^(?:drop|wipe)/.test(l))).toEqual([]);
    expect(JSON.stringify(device.events(SESSION_ID))).toContain('mine');
  });

  it('too long an outage: the tail is carried, then the screen hands over to "on hold"', async () => {
    await start({ durationMs: 60 * MIN });
    await toWritten();
    await tick(3 * SEC);
    edge.net.up = false;
    await type('kept anyway');
    await tick(33 * MIN);
    edge.net.up = true;
    await tick(15 * SEC);
    expect(suspended).toBe(1);
    expect(edge.state()).toBe('suspended_awaiting_reschedule');
    expect(edge.texts.get(2)).toBe('kept anyway');
    expect(edge.routes()).not.toContain('submit');
    expect(ends).toEqual([]);
    const calls = edge.calls.length;
    await tick(MIN);
    expect(edge.calls).toHaveLength(calls);
  });
});

describe('signals raised while no stream is open (C4b security 3)', () => {
  /** The signals the edge has, each once: by the stream and `seq` they count under. */
  const signalsKept = () => {
    const seen = new Map<string, Extract<ClientEventV3, { kind: 'signal' }>>();
    for (const { streamId, events } of edge.calls)
      for (const e of events ?? [])
        if (e.kind === 'signal' && e.seq <= hw(streamId)) seen.set(`${streamId}|${e.seq}`, e);
    return [...seen.values()];
  };
  /** The lengths of the pastes among them. */
  const kept = () => signalsKept().flatMap((e) => (e.sig === 'paste' ? [e.len] : []));
  const hw = (streamId: string | undefined) => edge.streams.get(streamId ?? '')?.hw ?? 0;
  /** Holds the n-th request of a route until released. */
  const holdRequest = (route: 'attach' | 'events', n: number) => {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let count = 0;
    const real = edge.api[route] as (...args: unknown[]) => Promise<unknown>;
    (edge.api as unknown as Record<string, unknown>)[route] = async (...args: unknown[]) => {
      const answer = await real(...args);
      if ((count += 1) === n) await gate;
      return answer;
    };
    return () => release();
  };

  it('a section is finished, the line drops at the attach, a paste, back after 35 min: it is delivered', async () => {
    await start({
      durationMs: 60 * MIN,
      sections: [{ section: mcqSection() }, { section: writtenSection() }],
    });
    await tick(3 * SEC);
    edge.net.before = (route) => {
      if (route === 'attach') edge.net.up = false;
    };
    await press(testCopy['test.finishSection'].en);
    await press(testCopy['test.finishConfirm'].en);
    await tick(SEC);
    expect(edge.net.up).toBe(false);
    await paste('sixteen letters.');
    // A power cut now would not lose it either.
    expect(JSON.stringify(device.events(SESSION_ID))).toContain('"paste"');
    edge.net.before = undefined;
    await tick(35 * MIN);
    edge.net.up = true;
    await tick(15 * SEC);
    expect(suspended).toBe(1);
    expect(kept()).toEqual([16]);
  });

  it.each([
    ['before its attach is answered', 'attach'],
    ['while the tail is on its way', 'events'],
  ] as const)(
    'a paste while recovery runs, %s, then suspended: it is delivered',
    async (_l, route) => {
      await start({ durationMs: 60 * MIN });
      await tick(3 * SEC);
      edge.net.up = false;
      await tick(33 * MIN);
      let release = () => undefined as void;
      edge.net.before = (r) => {
        // The first request that gets through finds the session suspended; recovery starts with it.
        if (r === 'events') edge.net.before = undefined;
      };
      release = holdRequest(route, route === 'attach' ? 1 : 2);
      edge.net.up = true;
      await tick(15 * SEC);
      expect(suspended).toBe(0);
      expect(status()).toBe(testCopy['test.reconnecting'].en);
      await paste('late');
      expect(JSON.stringify(device.events(SESSION_ID))).toContain('"paste"');
      release();
      await tick(15 * SEC);
      expect(suspended).toBe(1);
      expect(kept()).toEqual([4]);
    },
  );

  it('a paste while recovery runs on a running session goes first on the next stream, once, with its own t', async () => {
    await start();
    await toWritten();
    await tick(3 * SEC);
    edge.net.up = false;
    await type('kept');
    await tick(5 * MIN);
    const release = holdRequest('attach', 2);
    edge.net.up = true;
    await tick(15 * SEC);
    expect(status()).toBe(testCopy['test.reconnecting'].en);
    const raised = Math.round(performance.now() - openedMono);
    await paste('late');
    await tick(20 * SEC);
    release();
    await tick(5 * SEC);
    expect(box()?.value).toBe('kept');
    expect(kept()).toEqual([4]);
    const [last, ...older] = [...edge.streams.keys()].reverse();
    const first = edge.calls.find((k) => k.streamId === last)?.events?.[0];
    expect(first).toMatchObject({ kind: 'signal', sig: 'paste' });
    expect(Math.abs((first?.t ?? 0) - raised)).toBeLessThan(50);
    // Its copy under the old stream has left the device, or the next page would carry it again.
    const streams = [...(device.stores.get(SESSION_ID)?.keys() ?? [])];
    expect(streams.filter((id) => older.includes(id))).toEqual([]);
  });

  it('recovery is given the tail as it is when it reads it, open windows of untrusted input included', async () => {
    let memory: readonly StreamTail[] = [];
    await start({}, async (deps) => {
      memory = deps.memory;
      return new Promise(() => undefined); // still running
    });
    const kinds = () => memory[0]?.events.flatMap((e) => (e.kind === 'signal' ? [e.sig] : []));
    await toWritten();
    await tick(3 * SEC);
    await type('a');
    await type('ab');
    sleepFor(5 * MIN);
    await tick(3 * SEC);
    expect(kinds()).toEqual(['untrusted_input', 'untrusted_input']);
    await paste('late');
    expect(kinds()).toEqual(['untrusted_input', 'untrusted_input', 'paste']);
  });

  it('an open window of untrusted input is closed into the tail before it is carried', async () => {
    await start({ durationMs: 60 * MIN });
    await toWritten();
    await tick(3 * SEC);
    // Typing here is synthetic, so each edit is an untrusted input event; the second one is only counted.
    await type('a');
    await type('ab');
    sleepFor(40 * MIN);
    await tick(3 * SEC);
    expect(suspended).toBe(1);
    const counts = signalsKept().flatMap((e) => (e.sig === 'untrusted_input' ? [e.count] : []));
    expect(counts).toEqual([1, 1]);
  });
});

describe('a submit the outage interrupts', () => {
  it('goes on after recovery when the candidate had confirmed it, with the tail in it', async () => {
    await start();
    await toWritten();
    await type('final words');
    sleepFor(10 * MIN);
    await press(testCopy['test.submit'].en);
    await press(testCopy['test.confirm'].en);
    await tick(5 * SEC);
    expect(fromAttach()).toEqual(['attach', 'carry', 'attach', 'events', 'submit']);
    expect(receipts).toEqual([RECEIPT]);
    expect(edge.texts.get(2)).toBe('final words');
  });

  it('a submit that itself is answered stream_closed goes on too', async () => {
    await start();
    await tick(3 * SEC);
    // Nothing is queued, so the submit is the request that ends the outage.
    sleepFor(10 * MIN);
    await press(testCopy['test.submit'].en);
    await press(testCopy['test.confirm'].en);
    await tick(5 * SEC);
    const routes = edge.routes().filter((r) => r !== 'item');
    expect(routes).toEqual(['events', 'submit', 'attach', 'events', 'submit']);
    expect(receipts).toEqual([RECEIPT]);
  });

  it('is not made when the session was suspended', async () => {
    await start({ durationMs: 60 * MIN });
    await tick(3 * SEC);
    sleepFor(40 * MIN);
    await press(testCopy['test.submit'].en);
    await press(testCopy['test.confirm'].en);
    await tick(5 * SEC);
    expect(suspended).toBe(1);
    expect(receipts).toEqual([]);
    expect(edge.routes().filter((r) => r === 'submit')).toHaveLength(1);
  });
});

describe('W2-18: a submit goes on only when nothing was lost', () => {
  it('with lost changes the candidate is back at work, told, and has to confirm again', async () => {
    let count = 1;
    await start(
      {},
      losing(() => count),
    );
    await toWritten();
    await type('final words');
    sleepFor(10 * MIN);
    await press(testCopy['test.submit'].en);
    await press(testCopy['test.confirm'].en);
    await tick(10 * SEC);
    expect(edge.routes()).not.toContain('submit');
    expect(receipts).toEqual([]);
    expect(says(testCopy['test.notRestored'].en)).toBe(true);
    expect(box()?.disabled).toBe(false);
    count = 0;
    await press(testCopy['test.submit'].en);
    await press(testCopy['test.confirm'].en);
    await tick(3 * SEC);
    expect(receipts).toEqual([RECEIPT]);
    expect(lost).toEqual([0]); // they were told before they confirmed
  });

  it('at the end of the time it goes on, and the receipt tells it', async () => {
    await start(
      { durationMs: 5 * MIN },
      losing(() => 2),
    );
    await tick(4 * MIN + 55 * SEC);
    // The line drops; the pause would begin after the deadline, so the time runs out.
    edge.net.loseAnswers = true;
    await tick(10 * SEC);
    expect(status()).toBe(testCopy['test.timeUp'].en);
    edge.streams.forEach((s) => (s.retiredAt = 0));
    edge.net.loseAnswers = false;
    await tick(20 * SEC);
    expect(receipts).toEqual([RECEIPT]);
    expect(lost).toEqual([2]);
  });

  it.each([
    ['the clock had time left', 30 * MIN],
    ['the clock ran out meanwhile', 125 * SEC],
  ])(
    'a confirmed submit whose flush hangs into the pause is not forgotten (%s)',
    async (_l, durationMs) => {
      await start({ durationMs });
      const { events } = edge.api;
      // A dead line: each request gives up after 30 s only.
      edge.api.events = async (token, batch) => {
        const res = await events(token, batch);
        if (!res.ok && res.code === 'network') await new Promise((r) => setTimeout(r, 30 * SEC));
        return res;
      };
      await tick(3 * SEC);
      edge.net.up = false;
      await untilAfterAck(115 * SEC);
      await press(testCopy['test.submit'].en);
      await press(testCopy['test.confirm'].en);
      await untilAfterAck(121 * SEC);
      expect(status()).toContain('Connection lost.');
      expect(c.querySelector('[role="alert"]')).toBeNull();
      await tick(40 * SEC); // the flush has given up by now
      expect(c.querySelector('[role="alert"]')).toBeNull();
      expect(status()).toContain('Connection lost.');
      edge.net.up = true;
      await tick(60 * SEC);
      expect(edge.creditedSeconds()).toBeGreaterThan(120);
      expect(receipts).toEqual([RECEIPT]);
    },
  );
});

describe('FX-8: edits the edge refuses on the live stream', () => {
  const session = () => {
    const view = edge.view();
    saveSession({ sessionToken: SESSION_TOKEN, streamId: view.streamId, view });
  };
  /** From here on the edge refuses every edit of the streams it has. */
  const refuseEdits = () => edge.streams.forEach((s) => (s.tLast = Infinity));
  const takeEdits = () => edge.streams.forEach((s) => delete s.tLast);
  const submits = () => edge.routes().filter((r) => r === 'submit').length;

  it('are told though the screen has moved on to the next section, and the stored session counts them', async () => {
    await start({
      sections: [{ section: mcqSection(), limitMs: 60 * SEC }, { section: writtenSection() }],
    });
    session();
    await tick(50 * SEC);
    edge.net.up = false;
    await choose('a');
    await tick(20 * SEC); // the section ends while the line is down, too short for a pause
    edge.net.up = true;
    await tick(20 * SEC);
    expect(edge.openSection()).toBe(1);
    expect(box()).not.toBeNull(); // the written section
    expect(edge.choices.size).toBe(0);
    expect(edge.creditedSeconds()).toBe(0);
    expect(says(testCopy['test.notRestored'].en)).toBe(true);
    expect(lostOf(SESSION_TOKEN)).toBe(1);
    await press(testCopy['test.submit'].en);
    await press(testCopy['test.confirm'].en);
    await tick(3 * SEC);
    expect(receipts).toEqual([RECEIPT]);
    expect(lost).toEqual([0]); // told before the confirmation
    expect(lostOf(SESSION_TOKEN)).toBe(0);
  });

  it('W2-18: in the answer to the last batch before a confirmed submit: back to work, told, confirm again', async () => {
    await start();
    session();
    await toWritten();
    await tick(3 * SEC);
    refuseEdits();
    await type('final words');
    await press(testCopy['test.submit'].en);
    await press(testCopy['test.confirm'].en);
    await tick(3 * SEC);
    expect(submits()).toBe(0);
    expect(says(testCopy['test.notRestored'].en)).toBe(true);
    expect(box()?.disabled).toBe(false);
    expect(box()?.value).toBe('');
    expect(c.querySelector('[role="alert"]')).toBeNull();
    expect(lostOf(SESSION_TOKEN)).toBe(1);
    takeEdits();
    await type('typed again');
    await press(testCopy['test.submit'].en);
    await press(testCopy['test.confirm'].en);
    await tick(3 * SEC);
    expect(edge.texts.get(2)).toBe('typed again');
    expect(receipts).toEqual([RECEIPT]);
    expect(lost).toEqual([0]);
  });

  it('W2-18: at the end of the time the submit goes on, and the receipt tells it', async () => {
    await start({ durationMs: MIN });
    session();
    await toWritten();
    await tick(3 * SEC);
    refuseEdits();
    await tick(56 * SEC);
    await type('last second');
    await tick(5 * SEC);
    expect(receipts).toEqual([RECEIPT]);
    expect(lost).toEqual([1]);
    expect(lostOf(SESSION_TOKEN)).toBe(1); // for a reload of the receipt
  });

  it('W2-18: a submit confirmed just before the end of the time goes on too', async () => {
    await start({ durationMs: MIN });
    await toWritten();
    await tick(3 * SEC);
    refuseEdits();
    const { events } = edge.api;
    let slow = 0;
    edge.api.events = async (token, batch) => {
      const res = await events(token, batch);
      await new Promise((r) => setTimeout(r, slow));
      return res;
    };
    await tick(53 * SEC);
    // The refusal arrives so late that no time is left by any clock: nobody could confirm again.
    slow = 8 * SEC;
    await type('last seconds');
    await press(testCopy['test.submit'].en);
    await press(testCopy['test.confirm'].en);
    await tick(20 * SEC);
    expect(receipts).toEqual([RECEIPT]);
    expect(lost).toEqual([1]);
  });

  // A slow answer moves the clock's offset back a little: the time that had run out on the screen is not over after all.
  it.each([54, 54.5, 55, 55.5].flatMap((at) => [2, 3, 4, 5, 6, 8].map((delay) => [at, delay])))(
    'W2-18: typed and submitted at %d s of 60 on a line of %d s: the test still ends by itself',
    async (at, delay) => {
      await start({ durationMs: MIN });
      session();
      await toWritten();
      await tick(3 * SEC);
      refuseEdits();
      const { events } = edge.api;
      let slow = 0;
      edge.api.events = async (token, batch) => {
        const res = await events(token, batch);
        await new Promise((r) => setTimeout(r, slow));
        return res;
      };
      await tick((at - 3) * SEC);
      slow = delay * SEC;
      await type('last seconds');
      await press(testCopy['test.submit'].en);
      await press(testCopy['test.confirm'].en);
      await tick(50 * SEC);
      expect(receipts).toEqual([RECEIPT]);
      expect(lost).toEqual([1]);
    },
  );

  it('W2-18: a loss told while the submit waits also stops the submit that recovery would go on with', async () => {
    await start();
    await toWritten();
    await tick(3 * SEC);
    refuseEdits();
    const { events } = edge.api;
    let first = true;
    edge.api.events = async (token, batch) => {
      const res = await events(token, batch);
      if (first) {
        // The next batch, with the choice, meets a stream that is over: recovery carries it, and loses nothing.
        first = false;
        takeEdits();
        edge.streams.forEach((s) => (s.retiredAt = Date.now()));
      }
      return res;
    };
    for (let k = 1; k <= 110; k += 1) await type('x'.repeat(k));
    await press(testCopy['test.previous'].en);
    await choose('a');
    await press(testCopy['test.submit'].en);
    await press(testCopy['test.confirm'].en);
    await tick(15 * SEC);
    expect(edge.routes()).toContain('carry');
    expect(edge.choices.get(1)).toBe('a');
    expect(submits()).toBe(0);
    expect(receipts).toEqual([]);
    expect(says(testCopy['test.notRestored'].en)).toBe(true);
  });
});

describe('while recovery runs', () => {
  /** Recovery that attaches, then waits before it goes on. */
  const waiting = () => {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const recover: Recover = async (deps) => {
      const first = await deps.api.attach(deps.sessionToken);
      await gate;
      if (!first.ok) throw new Error('attach');
      return fakeRecover(deps);
    };
    return { recover, release: () => release() };
  };

  it('once an attach answered, the clock runs from its deadline, and nothing expires', async () => {
    const { recover, release } = waiting();
    await start({ durationMs: 5 * MIN }, recover);
    await tick(3 * MIN);
    edge.net.up = false;
    await tick(10 * MIN);
    const stands = clock();
    edge.net.up = true;
    await tick(12 * SEC);
    expect(status()).toBe(testCopy['test.reconnecting'].en);
    // The edge gave the outage back: about 2 min were left when it began.
    const seconds = () => {
      const [m = 0, s = 0] = (clock() ?? '').split(':').map(Number);
      return m * 60 + s;
    };
    const left = seconds();
    expect(clock()).not.toBe(stands);
    expect(left).toBeGreaterThan(90);
    expect(left).toBeLessThanOrEqual(125);
    await tick(10 * SEC);
    expect(left - seconds()).toBe(10);
    await tick(3 * MIN);
    expect(clock()).toBe('00:00');
    expect(status()).toBe(testCopy['test.reconnecting'].en);
    expect(edge.routes()).not.toContain('submit');
    // Those minutes were an outage too: the edge gives them back, and the test goes on.
    release();
    await tick(10 * SEC);
    expect(radios()).toHaveLength(2);
    expect(seconds()).toBeGreaterThan(60);
    expect(edge.routes()).not.toContain('submit');
  });

  it('what could not be saved is reported when it ends on hold, and when it ends with the receipt', async () => {
    await start(
      { durationMs: 60 * MIN },
      losing(() => 3),
    );
    await tick(3 * SEC);
    sleepFor(40 * MIN);
    await tick(12 * SEC);
    expect(suspended).toBe(1);
    expect(lost).toEqual([3]);
    await app?.unmount();
    lost = [];
    await start(
      {},
      losing(() => 4),
    );
    await tick(3 * SEC);
    const stream = [...edge.streams.keys()].at(-1) ?? '';
    await edge.api.submit(SESSION_TOKEN, { streamId: stream, finalSeq: 0 }); // another device submitted
    await tick(12 * SEC);
    expect(receipts).toEqual([RECEIPT]);
    expect(lost).toEqual([4]);
  });
});

describe('a pause that is due although its timer is late (a throttled tab)', () => {
  const late = () => {
    const real = performance.now.bind(performance);
    vi.spyOn(performance, 'now').mockImplementation(() => real() + 5 * MIN);
  };

  it('another question is not opened', async () => {
    await start();
    await tick(3 * SEC);
    late();
    await press(testCopy['test.next'].en);
    expect(status()).toContain(testCopy['test.paused'].en);
    expect(c.querySelector('h2')?.textContent).toBe(
      say(testCopy['test.question'], 'en', { n: 1, of: 2 }),
    );
  });

  it('no item is asked for', async () => {
    await start();
    const { item } = edge.api;
    const asked = vi.fn();
    edge.api.item = async (...args) => {
      asked();
      if (asked.mock.calls.length > 1) return item(...args);
      return { ok: false, code: 'rate_limited', status: 429, retryAfterSeconds: 5 };
    };
    await press(testCopy['test.next'].en);
    expect(asked).toHaveBeenCalledTimes(1);
    await tick(3 * SEC);
    late();
    await tick(3 * SEC);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(status()).toContain(testCopy['test.paused'].en);
  });
});

describe('sections (v2)', () => {
  const timed = (limitMs: number): FakeSessionOptions => ({
    durationMs: 60 * MIN,
    sections: [
      { section: mcqSection(), limitMs },
      { section: writtenSection({ pasteRule: 'allowed_logged' }) },
    ],
  });
  /** Every event sent, with the stream it counts on. */
  const sent = () =>
    edge.calls.flatMap((k) => (k.events ?? []).map((e) => ({ ...e, stream: k.streamId })));
  const once = (events: { stream: string | undefined; seq: number }[]) =>
    new Set(events.map((e) => `${e.stream}|${e.seq}`)).size;

  it('no section closes while the test is paused; its clock goes on where it stood', async () => {
    await start(timed(5 * MIN));
    await tick(2 * MIN);
    edge.net.up = false;
    await tick(10 * MIN);
    expect(edge.routes()).not.toContain('attach');
    expect(c.textContent).not.toContain(testCopy['test.sectionClosed'].en);
    const stands = c.querySelector('[data-testid="section-timer"]')?.textContent;
    await tick(5 * SEC);
    expect(c.querySelector('[data-testid="section-timer"]')?.textContent).toBe(stands);
    edge.net.up = true;
    await tick(15 * SEC);
    expect(edge.openSection()).toBe(0);
    expect(radios()).toHaveLength(3);
    // Later it does close, and the next one opens.
    await tick(5 * MIN);
    expect(edge.openSection()).toBe(1);
    expect(box()).not.toBeNull();
  });

  it('a section whose deadline passes when the pause was due, though its timer is late, does not close', async () => {
    await start(timed(MIN));
    await tick(50 * SEC);
    edge.net.up = false; // so no answer notices the pause first
    const real = performance.now.bind(performance);
    vi.spyOn(performance, 'now').mockImplementation(() => real() + 5 * MIN);
    await tick(11 * SEC);
    expect(status()).toContain(testCopy['test.paused'].en);
    expect(c.textContent).not.toContain(testCopy['test.sectionClosed'].en);
    expect(edge.routes()).not.toContain('attach');
  });

  it('a section finished offline: the pause overtakes the transition, and the finish is carried once', async () => {
    await start(timed(30 * MIN));
    await tick(3 * SEC);
    edge.net.up = false;
    await choose('a');
    await paste('synthetic');
    await press(testCopy['test.finishSection'].en);
    await press(testCopy['test.finishConfirm'].en);
    await tick(5 * MIN);
    expect(status()).toContain(testCopy['test.paused'].en);
    edge.net.up = true;
    await tick(15 * SEC);
    expect(edge.choices.get(1)).toBe('a');
    expect(edge.openSection()).toBe(1);
    expect(box()?.disabled).toBe(false);
    // One recovery and no second transition on the new stream: two attaches in all.
    await tick(10 * SEC);
    expect(edge.routes().filter((r) => r === 'attach')).toHaveLength(2);
    expect(once(sent().filter((e) => e.kind === 'signal' && e.sig === 'paste'))).toBe(1);
    const finishes = sent().filter(
      (e) => e.kind === 'section.finish' && e.sectionId === SECTION_ID,
    );
    expect(once(finishes)).toBe(1);
    await type('section two');
    await tick(3 * SEC);
    expect(edge.texts.get(3)).toBe('section two');
  });

  it('an outage while the transition attaches: the pause shows, and the attach that gets through ends it', async () => {
    await start(timed(30 * MIN));
    await tick(3 * SEC);
    await choose('b');
    edge.net.before = (route) => {
      if (route === 'attach') edge.net.up = false;
    };
    await press(testCopy['test.finishSection'].en);
    await press(testCopy['test.finishConfirm'].en);
    await tick(4 * MIN);
    expect(status()).toContain(testCopy['test.paused'].en);
    edge.net.before = undefined;
    edge.net.up = true;
    await tick(15 * SEC);
    expect(box()?.disabled).toBe(false);
    expect(edge.choices.get(1)).toBe('b');
    expect(edge.creditedSeconds()).toBeGreaterThan(120);
    expect(status()).toMatch(/^Your time was paused for \d min$/);
  });

  it('W2-20: a transition whose attach fits no contract recovers by itself, with the finish in it', async () => {
    await start(timed(30 * MIN));
    await tick(3 * SEC);
    await choose('b');
    const { attach } = edge.api;
    let count = 0;
    edge.api.attach = async (token) => {
      count += 1;
      return count === 1 ? { ok: false, code: 'unexpected', status: 200 } : attach(token);
    };
    await press(testCopy['test.finishSection'].en);
    await press(testCopy['test.finishConfirm'].en);
    await tick(5 * SEC);
    expect(ends).toEqual([]);
    expect(count).toBe(2);
    expect(edge.openSection()).toBe(1);
    expect(edge.choices.get(1)).toBe('b');
    expect(box()?.disabled).toBe(false);
  });

  it('a transition that finds the session suspended ends on hold, not with an error', async () => {
    await start(timed(30 * MIN));
    await tick(3 * SEC);
    edge.net.before = (route) => {
      if (route === 'attach') edge.net.up = false;
    };
    await press(testCopy['test.finishSection'].en);
    await press(testCopy['test.finishConfirm'].en);
    await tick(35 * MIN);
    edge.net.before = undefined;
    edge.net.up = true;
    await tick(15 * SEC);
    expect(suspended).toBe(1);
    expect(ends).toEqual([]);
  });
});
