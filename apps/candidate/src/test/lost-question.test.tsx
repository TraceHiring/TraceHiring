// @vitest-environment happy-dom
// M3B-REV-28: the line drops after the number of a question is on the page and before the question itself. It comes by itself when the
// line is back, however long that took, and nothing then still tells the candidate to check the connection. The same for a
// picture in it. "Try again" stays for whoever does not want to wait.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mcqItemV2,
  mcqSection,
  STREAM_ID_2,
  viewV3At,
  writtenSection,
} from '../fixtures.test-helpers';
import { deferred } from '../dom.test-helpers';
import type { Language } from '../i18n/define';
import { testCopy } from './copy';
import { IMAGE_AGAIN_MS } from './ItemImages';
import { createScreen, fakeClock, refusal, type Screen } from './screen.test-helpers';

const SEC = 1_000;
const said = (key: keyof typeof testCopy, language: Language = 'en') => testCopy[key][language];
let screen: Screen;
const field = () => screen.c.querySelector('textarea');
const says = (text: string) => screen.c.textContent?.includes(text) ?? false;
const asked = () => screen.calls.filter((call) => call === 'item 2').length;
/** One choice question, then a written one, in one section each. */
const view = (over: Parameters<typeof viewV3At>[1] = {}) =>
  viewV3At(Date.now(), {
    sections: [{ ...writtenSection({ position: 1 }) }],
    ...over,
  });

beforeEach(() => {
  fakeClock();
  screen = createScreen();
});
afterEach(async () => {
  await screen.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** At the second question, whose text did not arrive. */
const lost = async (language: Language) => {
  await screen.open(view(), {}, language);
  await screen.tick(3 * SEC);
  screen.up = false;
  await screen.press(said('test.next', language));
  await screen.tick(1 * SEC);
  expect(field()).toBeNull();
  expect(says(said('test.itemFailed', language))).toBe(true);
  expect(screen.button(said('test.retry', language))).toBeDefined();
};

describe('a question that was lost on the way', () => {
  it.each([
    ['en', 5],
    ['en', 30],
    ['hi', 60],
    ['en', 90],
  ] as const)('comes by itself after a short outage: %s, %i s', async (language, seconds) => {
    await lost(language);
    await screen.tick(seconds * SEC);
    // Offline it is asked for as rarely as everything else.
    expect(asked()).toBeLessThanOrEqual(5 + seconds / 10);
    screen.up = true;
    await screen.tick(11 * SEC);
    expect(field()).not.toBeNull();
    expect(says(said('test.itemFailed', language))).toBe(false);
    const until = asked();
    await screen.tick(60 * SEC);
    expect(asked()).toBe(until);
  });

  it.each([
    ['en', 130],
    ['hi', 600],
  ] as const)('comes by itself after a pause: %s, %i s', async (language, seconds) => {
    await lost(language);
    await screen.tick(seconds * SEC);
    screen.next = view({ streamId: STREAM_ID_2, creditedSeconds: seconds, served: [1] });
    screen.up = true;
    await screen.tick(15 * SEC);
    expect(field()).not.toBeNull();
    expect(says(said('test.itemFailed', language))).toBe(false);
  });

  it('nothing says "Back online" and "Check your connection" at the same time', async () => {
    await lost('en');
    await screen.tick(40 * SEC);
    screen.up = true;
    for (let k = 0; k < 40; k += 1) {
      await screen.tick(500);
      if (says(said('test.backOnline'))) expect(says(said('test.itemFailed'))).toBe(false);
    }
    expect(field()).not.toBeNull();
  });

  it('with the line there and an edge that cannot answer, it is asked for now and then, and the button works', async () => {
    screen.items.set(2, refusal('unavailable', 503) as never);
    await screen.open(view());
    await screen.press(said('test.next'));
    await screen.tick(60 * SEC);
    expect(asked()).toBeGreaterThan(5);
    expect(asked()).toBeLessThanOrEqual(12);
    const before = asked();
    for (let k = 0; k < 3; k += 1) await screen.press(said('test.retry'));
    expect(asked()).toBe(before + 3);
    // Presses do not add up to more tries by themselves.
    await screen.tick(60 * SEC);
    expect(asked()).toBeLessThanOrEqual(before + 3 + 12);
    screen.items.delete(2);
    await screen.tick(11 * SEC);
    expect(field()).not.toBeNull();
  });
});

it('two lost questions are not asked for twice as often, and a later loss starts again with a short wait', async () => {
  const no = refusal('unavailable', 503) as never;
  screen.items.set(1, no);
  screen.items.set(2, no);
  const free = mcqSection({ position: 1, navigation: 'free' });
  await screen.open(viewV3At(Date.now(), { sections: [free] }));
  for (const key of ['test.next', 'test.previous', 'test.next', 'test.previous'] as const) {
    await screen.tick(3 * SEC);
    await screen.press(said(key));
  }
  await screen.tick(40 * SEC); // every wait is the longest one by now
  const items = () => screen.calls.filter((call) => call.startsWith('item ')).length;
  const before = items();
  await screen.tick(60 * SEC);
  expect(items() - before).toBeLessThanOrEqual(7);
  screen.items.delete(1);
  await screen.tick(11 * SEC);
  expect(screen.c.querySelector('input[type="radio"]')).not.toBeNull();
  await screen.press(said('test.next'));
  const first = asked();
  await screen.tick(1_100);
  expect(asked()).toBe(first + 1);
});

it('a picture that was lost comes by itself too, and never twice at a time', async () => {
  const hash = 'a'.repeat(64);
  let up = false;
  const answered = deferred<undefined>();
  const media = vi.fn(async () => {
    if (!up) return refusal('network', 0);
    await answered.promise;
    return refusal('not_found' as never, 404);
  });
  const section = mcqSection({ position: 1 });
  screen.items.set(1, { ...mcqItemV2(1), media: [{ hash, alt: 'A synthetic chart' }] } as never);
  screen.media = media as never;
  await screen.open(viewV3At(Date.now(), { sections: [section] }));
  await screen.tick(8 * SEC);
  expect(says('A synthetic chart')).toBe(true);
  expect(screen.c.querySelector('[data-testid="image-retry"]')).not.toBeNull();
  const tries = media.mock.calls.length;
  up = true;
  await screen.tick(IMAGE_AGAIN_MS);
  expect(media.mock.calls.length).toBe(tries + 1);
  await screen.tick(60 * SEC); // it is on its way: nothing else asks for it
  expect(media.mock.calls.length).toBe(tries + 1);
});

it('nobody asks for the picture of a question that is not on the page any more, nor for one that was refused', async () => {
  const shown = 'a'.repeat(64);
  const hidden = 'b'.repeat(64);
  const refused = 'c'.repeat(64);
  const media = vi.fn(async (_token: string, hash: string) =>
    hash === refused ? refusal('closed', 410) : refusal('network', 0),
  );
  const pictured = (position: number, ...hashes: string[]) =>
    ({
      ...mcqItemV2(position),
      media: hashes.map((hash) => ({ hash, alt: hash.slice(0, 3) })),
    }) as never;
  screen.items.set(1, pictured(1, hidden));
  screen.items.set(2, pictured(2, shown, refused));
  screen.media = media as never;
  const section = mcqSection({ position: 1, navigation: 'free' });
  await screen.open(viewV3At(Date.now(), { sections: [section] }));
  await screen.press(said('test.next'));
  await screen.press(said('test.previous')); // both are loaded, and their pictures under way
  await screen.press(said('test.next'));
  await screen.tick(10 * SEC);
  const asks = (hash: string) => media.mock.calls.filter((call) => call[1] === hash).length;
  const [before, once] = [asks(hidden), asks(refused)];
  await screen.tick(60 * SEC);
  expect(asks(shown)).toBeGreaterThan(5);
  expect(asks(hidden)).toBe(before);
  expect(asks(refused)).toBe(once);
});
