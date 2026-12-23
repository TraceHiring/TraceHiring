// @vitest-environment happy-dom
// Extra time that waits for the employer, and what came of it (specs/m3b-candidate-experience.md B-11, E13 to E15, F-M3b-2): silence
// never approves, the automatic amount is always there to take, a drive's candidate can move, and a link that ends before the
// answer is due says so. Both languages.
import type { ExtraTimeState } from '@trace/shared/contracts/candidate';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buttonByText, click, deferred } from '../dom.test-helpers';
import { lobbyContext } from '../fixtures.test-helpers';
import type { Language } from '../i18n/define';
import type { Problem } from '../refusal';
import { scheduleCopy } from '../schedule/copy';
import { scheduled } from '../schedule/fixtures.test-helpers';
import { istTime, startWindowText } from '../schedule/time';
import { ExtraTimeStep } from '../steps/ExtraTimeStep';
import { englishIn, OUTCOME, show, unnamed, type Screen } from '../steps/screens.test-helpers';
import { lobbyCopy } from './copy';
import { ExtraTimeNote } from './ExtraTimeNote';

const DUE = '2026-10-21T10:00:00.000Z';
const PENDING: ExtraTimeState = {
  status: 'pending',
  requestedPct: 50,
  grantedPct: null,
  decisionDueAt: DUE,
};
let screen: Screen | undefined;
const onStartNow = vi.fn<() => Promise<Problem | null>>();
const onManage = vi.fn();

const open = async (
  over: { automaticPct?: number; endsAt?: string; drive?: boolean } = {},
  language: Language = 'en',
) => {
  screen = await show(
    <ExtraTimeStep
      extraTime={PENDING}
      automaticPct={over.automaticPct ?? 25}
      endsAt={over.endsAt}
      schedule={over.drive === true ? scheduled('lobby_open') : undefined}
      onStartNow={onStartNow}
      onManage={over.drive === true ? onManage : null}
    />,
    language,
  );
  return screen.container;
};

beforeEach(() => {
  onStartNow.mockReset().mockResolvedValue(null);
  onManage.mockReset();
});
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
});

describe.each(['en', 'hi'] as const)('while the employer has not answered, in %s', (language) => {
  it('says what was asked for, until when, and what an unanswered request brings', async () => {
    const c = await open({ endsAt: '2026-10-20T10:00:00.000Z', drive: true }, language);
    const text = c.textContent ?? '';
    expect(text).toContain('50 %');
    expect(text).toContain(istTime(DUE, language));
    expect(text).toContain(lobbyCopy['extra.waiting'][language]);
    expect(text).toContain(istTime('2026-10-20T10:00:00.000Z', language));
    expect(text).toContain(lobbyCopy['extra.move'][language]);
    // When this drive's test can be started at all: the request changes nothing about it (M2 R5-63).
    expect(text).toContain(startWindowText(scheduled('lobby_open'), language));
    expect(text).not.toMatch(OUTCOME);
    expect(unnamed(c)).toEqual([]);
    expect(document.activeElement).toBe(c.querySelector('h1'));
    if (language === 'hi') expect(englishIn(c)).toEqual([]);
  });
});

describe('the waiting screen', () => {
  it('promises the automatic amount and never the one asked for (F-M3b-2)', async () => {
    for (const [automaticPct, promise, button] of [
      [10, 'your test gets 10 % extra time', 'Start now with 10 % extra time'],
      [0, 'no extra time is added', 'Start now without extra time'],
    ] as const) {
      const c = await open({ automaticPct });
      expect(c.textContent).toContain(promise);
      expect(c.textContent).not.toContain('gets 50 %');
      expect(buttonByText(c, button)).toBeDefined();
      await screen?.unmount();
    }
    screen = undefined;
  });

  it('warns only when the link ends before the answer is due (E15)', async () => {
    for (const [endsAt, warns] of [
      ['2026-10-21T09:59:59.000Z', true],
      [DUE, false],
      ['2026-10-22T10:00:00.000Z', false],
      [undefined, false],
    ] as const) {
      const c = await open(endsAt === undefined ? {} : { endsAt });
      expect([endsAt, c.textContent?.includes('works only until')]).toEqual([endsAt, warns]);
      await screen?.unmount();
    }
    screen = undefined;
  });

  it('offers a drive’s candidate another time (E14), and nobody else', async () => {
    const entry = scheduleCopy['manage.entry'].en;
    const c = await open({ drive: true });
    await click(buttonByText(c, entry) as HTMLElement);
    expect(onManage).toHaveBeenCalledTimes(1);
    await screen?.unmount();
    const other = await open();
    expect(buttonByText(other, entry)).toBeUndefined();
    expect(other.textContent).not.toContain(lobbyCopy['extra.move'].en);
  });

  it('two presses take the automatic amount once, and a problem is worded in the page’s language', async () => {
    const held = deferred<Problem | null>();
    onStartNow.mockReturnValue(held.promise);
    const c = await open();
    const button = c.querySelector('button') as HTMLButtonElement;
    await act(async () => {
      button.click();
      button.click();
    });
    expect(onStartNow).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
    await act(async () => held.resolve({ why: 'network' }));
    expect(c.querySelector('[role="alert"]')?.textContent).toContain('We could not reach');
    await screen?.speak('hi');
    expect(englishIn(c)).toEqual([]);
  });
});

describe('what came of a request, before the start', () => {
  const note = async (extraTime: ExtraTimeState | null) => {
    screen = await show(<ExtraTimeNote lobby={lobbyContext({ extraTime })} />);
    return screen.container;
  };
  it.each([
    ['approved', 50, 'Your test has 50 % extra time.'],
    ['denied', 25, 'Your test has 25 % extra time.'],
    ['expired', 0, 'No extra time is added to your test.'],
  ] as const)('%s with %i %%: only what was added is told', async (status, grantedPct, text) => {
    const c = await note({ ...PENDING, status, grantedPct });
    expect(c.textContent).toBe(text);
    await screen?.speak('hi');
    expect(englishIn(c)).toEqual([]);
  });
  it.each([null, PENDING])('nothing is told without an answer', async (extraTime) => {
    expect((await note(extraTime)).textContent).toBe('');
  });
});
