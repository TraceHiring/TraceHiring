// @vitest-environment happy-dom
// AT-M3b-35 (B-28, specs/m3b-candidate-experience.md §4.5): the receipt says when it was saved in India time whatever the device's
// zone, the reference, what of the spoken answers still has to leave, and that the same link leads to the status. No score words. With
// it the other last screens: on hold and withdrawn. Both languages.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buttonByText, click, h1Text } from '../dom.test-helpers';
import { RECEIPT } from '../fixtures.test-helpers';
import { statusCopy } from '../status/copy';
import type { VoiceUpload } from '../voice/types';
import { englishIn, OUTCOME, show, unnamed, type Screen } from './screens.test-helpers';
import { SubmittedStep } from './SubmittedStep';
import { SuspendedStep } from './SuspendedStep';
import { WithdrawnStep } from './WithdrawnStep';

/** Rules 1 and 5, as the browser tests read the receipt (e2e/support/candidate-ui.ts, OUTCOME_WORDS). */
const OUTCOME_WORDS =
  /\b(scores?|bands?|clear|review|strong concern|integrity|quality|rank(ed|ing)?|rating|percent(age)?|pass(ed)?|fail(ed)?|shortlist(ed)?|rejected?|flags?|flagged)\b|%/i;

let screen: Screen | undefined;
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
  vi.unstubAllEnvs();
});
const plain = (root: Element) => (root.textContent ?? '').replace(/\s/g, ' ');
const receipt = async (
  over: { upload?: VoiceUpload; unsaved?: boolean; onStatus?: (() => void) | null } = {},
  language: 'en' | 'hi' = 'en',
) => {
  screen = await show(
    <SubmittedStep
      receipt={{ ...RECEIPT, submittedAt: '2026-12-12T10:42:00.000Z' }}
      upload={{ kind: 'none' }}
      onStatus={() => undefined}
      {...over}
    />,
    language,
  );
  return screen.container;
};

describe('the receipt', () => {
  it.each(['UTC', 'America/New_York', 'Asia/Tokyo'])(
    'gives the time in India on a device set to %s',
    async (zone) => {
      vi.stubEnv('TZ', zone);
      const c = await receipt();
      expect(h1Text(c)).toBe('Your test is submitted');
      expect(plain(c)).toContain('Saved at 4:12 pm IST on 12 December 2026');
      await screen?.speak('hi');
      expect(plain(c)).toContain('12 दिसंबर 2026 को शाम 4:12 बजे IST सहेजा गया');
    },
  );

  it.each(['en', 'hi'] as const)(
    'in %s has the reference and the way to the status, and no word of a result',
    async (language) => {
      const onStatus = vi.fn();
      const c = await receipt({ onStatus, unsaved: true }, language);
      expect(c.querySelector('[data-testid="receipt-ref"]')?.textContent).toBe('TR-ABCD2345');
      expect(c.textContent).toContain(statusCopy['receipt.sameLink'][language]);
      expect(c.textContent).toContain(statusCopy['receipt.unsaved'][language]);
      expect(c.textContent).not.toMatch(OUTCOME);
      expect(c.textContent).not.toMatch(OUTCOME_WORDS);
      expect(document.activeElement).toBe(c.querySelector('h1'));
      expect(unnamed(c)).toEqual([]);
      if (language === 'hi') expect(englishIn(c)).toEqual([]);
      await click(buttonByText(c, statusCopy['status.entry'][language]) as HTMLElement);
      expect(onStatus).toHaveBeenCalledTimes(1);
    },
  );

  it('without its link the page still says that the link leads to the status', async () => {
    const c = await receipt({ onStatus: null });
    expect(c.querySelector('button')).toBeNull();
    expect(c.textContent).toContain(statusCopy['receipt.sameLink'].en);
    expect(c.textContent).not.toContain(statusCopy['receipt.unsaved'].en);
  });

  it('says how far the spoken answers are, in both languages', async () => {
    const c = await receipt({ upload: { kind: 'sending', sent: 2, total: 5 } });
    const line = () => c.querySelector('[role="status"]')?.textContent;
    expect(line()).toBe(statusCopy['status.upload.sending'].en);
    // Beside the line that is read out, so that a screen reader does not hear every piece.
    expect(c.textContent).toContain('2 of 5 parts are saved.');
    await screen?.speak('hi');
    expect(c.textContent).toContain('5 में से 2 हिस्से सहेजे गए हैं।');
    expect(englishIn(c)).toEqual([]);
    await screen?.unmount();
    for (const kind of ['done', 'incomplete'] as const) {
      const done = await receipt({ upload: { kind } });
      expect(done.querySelector('[role="status"]')?.textContent).toBe(
        statusCopy[`status.upload.${kind}`].en,
      );
      await screen?.unmount();
    }
    const none = await receipt();
    expect(none.querySelector('[role="status"]')?.textContent).toBe('');
  });

  it.each([
    ['none', true],
    ['done', true],
    ['sending', false],
    ['incomplete', false],
  ] as const)(
    'says that all answers have been received only when they have: %s (M3B-REV-23)',
    async (kind, all) => {
      const upload = kind === 'sending' ? { kind, sent: 0, total: 2 } : { kind };
      const c = await receipt({ upload });
      expect(c.textContent?.includes(statusCopy['receipt.body'].en)).toBe(all);
      expect(c.textContent?.includes(statusCopy['receipt.bodyTest'].en)).toBe(!all);
    },
  );

  it('warns before the page is closed only while a spoken answer is on its way', async () => {
    const leaves = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await receipt({ upload: { kind: 'sending', sent: 0, total: 1 } });
    expect(leaves()).toBe(true);
    await screen?.unmount();
    await receipt({ upload: { kind: 'done' } });
    expect(leaves()).toBe(false);
  });
});

describe.each(['en', 'hi'] as const)('the other last screens in %s', (language) => {
  it('on hold, while a spoken answer is on its way: says so', async () => {
    const upload = { kind: 'sending', sent: 1, total: 3 } as const;
    screen = await show(<SuspendedStep upload={upload} onStatus={null} />, language);
    const c = screen.container;
    expect(c.querySelector('[role="status"]')?.textContent).toBe(
      statusCopy['status.upload.sending'][language],
    );
    if (language === 'hi') expect(englishIn(c)).toEqual([]);
  });

  it.each([
    [
      'on hold',
      <SuspendedStep key="a" unsaved upload={{ kind: 'none' }} onStatus={() => undefined} />,
      'hold.body',
    ],
    [
      'withdrawn',
      <WithdrawnStep key="b" pending={false} onStatus={() => undefined} />,
      'status.withdrawn.body',
    ],
    [
      'withdrawn, pending',
      <WithdrawnStep key="c" pending onStatus={() => undefined} />,
      'status.withdrawn.pending',
    ],
  ] as const)('%s', async (_name, node, key) => {
    screen = await show(node, language);
    const c = screen.container;
    expect(c.textContent).toContain(statusCopy[key][language]);
    expect(c.textContent).not.toMatch(OUTCOME);
    expect(unnamed(c)).toEqual([]);
    if (language === 'hi') expect(englishIn(c)).toEqual([]);
  });
});
