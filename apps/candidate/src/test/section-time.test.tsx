// @vitest-environment happy-dom
// M3B-REV-6 (spec §4.6, B-33): a timed section locks at its own deadline, so its time is said aloud like the whole test's, at the
// same moments and in words that name the section. Politely, once each, and never a time that is not true.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mcqSection, STREAM_ID_2, viewV3At, writtenSection } from '../fixtures.test-helpers';
import { testCopy } from './copy';
import { createScreen, fakeClock, type Screen } from './screen.test-helpers';

const SEC = 1_000;
let screen: Screen;
beforeEach(() => {
  fakeClock();
  screen = createScreen();
});
afterEach(async () => {
  await screen.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const region = () => screen.c.querySelector('[data-testid="section-time-said"]');
/** Everything the section's region says until the time is over, a quarter of a second at a time. */
const saidFor = async (ms: number) => {
  const said: [string, string][] = [];
  for (let gone = 0; gone < ms; gone += 250) {
    const words = region()?.textContent ?? 'no region';
    if (words !== (said.at(-1)?.[0] ?? ''))
      said.push([
        words,
        screen.c.querySelector('[data-testid="section-timer"]')?.textContent ?? '',
      ]);
    await screen.tick(250);
  }
  return said;
};
const inSec = (s: number) => new Date(Date.now() + s * SEC).toISOString();
const say = (key: keyof typeof testCopy, language: 'en' | 'hi' = 'en') => testCopy[key][language];

it.each(['en', 'hi'] as const)(
  'says in %s at 5 and 1 minutes and 30 seconds that this section ends; not "10 minutes" where it never had them',
  async (language) => {
    const sections = [
      mcqSection({ position: 1, deadlineAt: inSec(400) }),
      writtenSection({ position: 2, state: 'not_entered' }),
    ];
    await screen.open(viewV3At(Date.now(), { sections }), {}, language);
    expect(region()?.getAttribute('aria-live')).toBe('polite');
    expect(await saidFor(399 * SEC)).toEqual([
      [say('test.announce.section.fiveMinutes', language), '05:00'],
      [say('test.announce.section.oneMinute', language), '01:00'],
      [say('test.announce.section.thirtySeconds', language), '00:30'],
    ]);
  },
);

it('the next section begins in silence, and with its own time', async () => {
  const first = { deadlineAt: inSec(40) };
  await screen.open(
    viewV3At(Date.now(), {
      sections: [
        mcqSection({ position: 1, ...first }),
        writtenSection({ position: 2, state: 'not_entered' }),
      ],
    }),
  );
  await screen.tick(12 * SEC);
  expect(region()?.textContent).toBe(say('test.announce.section.thirtySeconds'));
  screen.next = viewV3At(Date.now(), {
    streamId: STREAM_ID_2,
    sections: [
      mcqSection({ position: 1, ...first, state: 'closed' }),
      writtenSection({ position: 2, deadlineAt: inSec(28 + 700) }),
    ],
  });
  await screen.tick(30 * SEC);
  expect(screen.c.querySelector('[data-testid="section-timer"]')?.textContent).toBe('11:38');
  expect(region()?.textContent).toBe('');
  await screen.tick(98 * SEC);
  expect(region()?.textContent).toBe(say('test.announce.section.tenMinutes'));
});

it('a section that ends with the test is left to the test’s own timer: nothing is said twice', async () => {
  const deadlineAt = inSec(120);
  const durationMs = 120 * SEC;
  await screen.open(
    viewV3At(Date.now(), { durationMs, sections: [mcqSection({ position: 1, deadlineAt })] }),
  );
  await screen.tick(70 * SEC);
  expect(screen.c.textContent).toContain(say('test.announce.oneMinute'));
  expect(region()?.textContent).toBe('');
});
