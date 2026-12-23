// @vitest-environment happy-dom
// The waiting screens of a drive and the change of the time in both languages (specs/m3b-candidate-experience.md B-5, B-33): no
// English word left in Hindi, times in India time with Western digits, every control named, errors linked, a double submit
// blocked. What the screens do is in schedule.test.tsx and reschedule/reschedule.test.tsx.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiFailure, CandidateApi, PortalApi } from '../api';
import { click, deferred, h1Text, settle, typeInto } from '../dom.test-helpers';
import { LINK_TOKEN } from '../fixtures.test-helpers';
import type { Language } from '../i18n/define';
import { RescheduledStep, RescheduleStep } from '../reschedule/RescheduleStep';
import {
  describedBy,
  englishIn,
  OUTCOME,
  show,
  unnamed,
  type Screen,
} from '../steps/screens.test-helpers';
import { openWindow, PORTAL_TOKEN, scheduled, SLOT_A_STARTS, SLOTS } from './fixtures.test-helpers';
import { ScheduleStep } from './ScheduleStep';
import { istClock, istDate, istTime, startWindowText } from './time';

const TITLE = 'Synthetic drive test';
const no = () => undefined;
const plain = (s: string | null) => (s ?? '').replace(/\s/g, ' ');

let screen: Screen | undefined;
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
});
const checked = (root: Element, language: Language) => {
  if (language === 'hi') expect(englishIn(root, TITLE)).toEqual([]);
  expect(root.textContent).not.toMatch(OUTCOME);
  expect(unnamed(root)).toEqual([]);
};

describe('a time in Hindi', () => {
  it('is India’s, with the part of the day and Western digits', () => {
    expect(plain(istTime(SLOT_A_STARTS, 'hi'))).toBe('1 दिसंबर 2026, सुबह 10:00 बजे IST');
    expect(plain(istTime('2026-12-01T19:00:00.000Z', 'hi'))).toBe(
      '2 दिसंबर 2026, रात 12:30 बजे IST',
    );
    expect(plain(istClock('2026-12-12T10:42:00.000Z', 'hi'))).toBe('शाम 4:12 बजे IST');
    expect(plain(istDate('2026-12-12T10:42:00.000Z', 'hi'))).toBe('12 दिसंबर 2026');
    expect(plain(istClock('2026-12-12T10:42:00.000Z', 'en'))).toBe('4:12 pm IST');
    expect(plain(istDate('2026-12-12T10:42:00.000Z', 'en'))).toBe('12 December 2026');
    expect(plain(startWindowText(scheduled('lobby_open'), 'hi'))).toBe(
      'आप यह टेस्ट 1 दिसंबर 2026, सुबह 10:00 बजे IST से 1 दिसंबर 2026, सुबह 10:15 बजे IST तक शुरू कर सकते हैं।',
    );
  });
  it('that nobody can read is shown as it came', () => {
    for (const language of ['en', 'hi'] as const) expect(istTime('soon', language)).toBe('soon');
  });
});

describe.each(['en', 'hi'] as const)('in %s', (language) => {
  it.each([
    ['waits for a slot', scheduled('wait_lobby')],
    ['waits for an open window', openWindow('wait_lobby')],
    ['missed the time', scheduled('window_missed')],
    ['may choose a new time', scheduled('reschedule_offer')],
  ])('the candidate %s', async (_name, schedule) => {
    screen = await show(
      <ScheduleStep
        schedule={schedule}
        title={TITLE}
        durationMinutes={30}
        onCheckAgain={no}
        onManage={no}
        onStatus={no}
        onPractice={no}
      />,
      language,
    );
    checked(screen.container, language);
    expect(document.activeElement).toBe(screen.container.querySelector('h1'));
  });

  it('the new time is confirmed', async () => {
    screen = await show(<RescheduledStep slotStartsAt={SLOT_A_STARTS} />, language);
    checked(screen.container, language);
    expect(screen.container.textContent).toContain(istTime(SLOT_A_STARTS, language));
  });
});

describe('the change of the time', () => {
  const refused = (code: ApiFailure['code'], status: number): ApiFailure => ({
    ok: false,
    code,
    status,
  });
  const apiWith = (over: object = {}) =>
    ({
      otpRequest: vi.fn(async () => ({
        ok: true,
        value: { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' },
      })),
      otpVerify: vi.fn(async () => ({
        ok: true,
        value: { portalToken: PORTAL_TOKEN, expiresAt: '2026-11-30T10:30:00.000Z' },
      })),
      portalSlots: vi.fn(async () => ({ ok: true, value: SLOTS })),
      portalReschedule: vi.fn(async () => refused('slot_full', 409)),
      ...over,
    }) as unknown as Pick<CandidateApi, 'otpRequest' | 'otpVerify'> & PortalApi;
  const open = async (api = apiWith(), language: Language = 'hi') => {
    screen = await show(
      <RescheduleStep
        api={api}
        linkToken={LINK_TOKEN}
        schedule={scheduled('lobby_open')}
        onBack={no}
        onDone={no}
        onBlocked={no}
        onUnavailable={no}
        onWithdrawn={no}
      />,
      language,
    );
    return screen.container;
  };
  const first = (c: Element) => c.querySelector('button') as HTMLButtonElement;

  it('leaves no English word in Hindi on any of its screens, errors included', async () => {
    const c = await open();
    checked(c, 'hi');
    await click(first(c)); // asks for the code
    checked(c, 'hi');
    const field = c.querySelector('input') as HTMLInputElement;
    await click(first(c)); // no digits yet
    checked(c, 'hi');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(describedBy(c, field)).toContain('6 अंक');
    await typeInto(field, '654321');
    await click(first(c));
    expect(h1Text(c)).toBe('नया समय चुनें');
    checked(c, 'hi');
    await click(first(c)); // confirms without a choice
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('नया समय चुनें');
    await click(c.querySelector('input:not(:disabled)') as HTMLElement);
    await click(first(c)); // the time was taken meanwhile
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('वह समय अब उपलब्ध नहीं है');
    checked(c, 'hi');
  });

  it('an error on the screen changes its language with the page', async () => {
    const c = await open(apiWith({ otpRequest: async () => refused('reschedule_used', 409) }));
    await click(first(c));
    const alert = () => c.querySelector('[role="alert"]')?.textContent;
    expect(alert()).toContain('पहले ही एक बार बदल चुके हैं');
    await screen?.speak('en');
    expect(alert()).toContain('You have already changed the time of this test once');
  });

  it('two submits at once check one code', async () => {
    const held = deferred<never>();
    const otpVerify = vi.fn(() => held.promise);
    const c = await open(apiWith({ otpVerify }));
    await click(first(c));
    await typeInto(c.querySelector('input') as HTMLInputElement, '654321');
    const form = c.querySelector('form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(otpVerify).toHaveBeenCalledTimes(1);
  });
});
