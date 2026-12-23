// @vitest-environment happy-dom
// AT-M3b-33 (B-25, Q49, WCAG 3.2.6): the help panel has the same parts in the same order on every step and in both languages: the
// questions, the contacts, the withdrawal, the way out. The employer's contacts come after the code; WhatsApp opens with the number and
// nothing else in the address; Trace's own line only once its address is configured. Escape closes it.
import { CONNECTIVITY_POLICY_V1 as POLICY } from '@trace/shared/connectivity-policy';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buttonByText, click } from '../dom.test-helpers';
import { SUPPORT } from '../fixtures.test-helpers';
import type { StepName } from '../flow';
import { commonCopy } from '../i18n/common';
import type { Language } from '../i18n/define';
import { englishIn, OUTCOME, show, unnamed, type Screen } from '../steps/screens.test-helpers';
import { helpCopy } from './copy';
import HelpPanel, { type HelpPanelProps } from './HelpPanel';

const config = vi.hoisted(() => ({ address: null as string | null }));
vi.mock('../config', () => ({
  EDGE_ORIGIN: null,
  get TRACE_SUPPORT() {
    return config.address;
  },
}));

const STEPS: HelpPanelProps['where'][] = [
  ...([
    'resolving',
    'unavailable',
    'otp',
    'schedule',
    'manage',
    'rescheduled',
    'age',
    'blocked',
    'consent',
    'deviceCheck',
    'rules',
    'extraTime',
    'photo',
    'test',
    'suspended',
    'submitted',
    'status',
    'withdrawn',
    'error',
  ] satisfies StepName[]),
  'practice',
];
let screen: Screen | undefined;
const onClose = vi.fn();
const openDialog = vi.fn();

const open = async (over: Partial<HelpPanelProps> = {}, language: Language = 'en') => {
  screen = await show(
    <HelpPanel
      where="test"
      support={SUPPORT}
      withdraw={{ from: 'here', open: openDialog }}
      onClose={onClose}
      {...over}
    />,
    language,
  );
  return screen.container;
};
const press = (key: string, target: EventTarget = document.body) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });

beforeEach(() => {
  config.address = null;
  onClose.mockReset();
  openDialog.mockReset();
});
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
});

describe('the parts of the panel', () => {
  it.each(['en', 'hi'] as const)('are the same on every step, in %s', async (language) => {
    config.address = 'support@example.test';
    const seen = new Set<string>();
    for (const where of STEPS) {
      const c = await open({ where }, language);
      seen.add(c.innerHTML.replace(/_r_\w+_|«\w+»/g, ''));
      await screen?.unmount();
    }
    screen = undefined;
    expect(seen.size).toBe(1);
  });

  // The step changes nothing; what changes are the contacts, the withdrawal and Trace's own line (D6-SPEC-10).
  it.each(['en', 'hi'] as const)(
    'stand in the same order whatever is there of them, in %s',
    async (language) => {
      const words = (key: keyof typeof helpCopy) => helpCopy[key][language].split('{')[0] ?? '';
      const ORDER = [
        words('help.questions'),
        words('help.connection.q'),
        words('help.contact'),
        words('help.noContact'),
        words('help.employer'),
        words('help.email'),
        words('help.whatsapp'),
        words('help.trace'),
        words('withdraw.any'),
        words('withdraw.open'),
        words('withdraw.byLink'),
      ];
      const seen = new Set<string>();
      for (const support of [SUPPORT, { ...SUPPORT, whatsapp: null }, null])
        for (const withdraw of [
          { from: 'here', open: openDialog },
          { from: 'link' },
          null,
        ] as const)
          for (const address of ['support@example.test', null]) {
            config.address = address;
            const c = await open({ support, withdraw }, language);
            // The parts that are there, by the place of each in the page.
            const parts = [...c.querySelectorAll('h3, summary, p, a, button')].map((el) =>
              ORDER.findIndex((part) => el.textContent?.startsWith(part)),
            );
            const known = parts.filter((k) => k >= 0);
            expect(known).toEqual([...known].sort((a, b) => a - b));
            for (const [key, there] of [
              ['help.noContact', support === null],
              ['help.employer', support !== null],
              ['help.trace', address !== null],
              ['withdraw.any', withdraw !== null],
              ['withdraw.open', withdraw?.from === 'here'],
              ['withdraw.byLink', withdraw?.from === 'link'],
            ] as const)
              expect([key, known.includes(ORDER.indexOf(words(key)))]).toEqual([key, there]);
            // The way out is the last thing, always.
            const all = [...c.querySelectorAll('button, a, summary')];
            expect(all.at(-1)?.textContent).toBe(commonCopy['common.close'][language]);
            seen.add(known.join());
            await screen?.unmount();
          }
      screen = undefined;
      expect(seen.size).toBe(18);
    },
  );

  it.each(['en', 'hi'] as const)(
    'are named, in order, and hold no word of an outcome, in %s',
    async (language) => {
      config.address = 'support@example.test';
      const c = await open({}, language);
      expect([...c.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(
        (['help.questions', 'help.contact', 'withdraw.section'] as const).map(
          (key) => helpCopy[key][language],
        ),
      );
      expect(c.querySelectorAll('details')).toHaveLength(5);
      for (const entry of c.querySelectorAll('details'))
        expect(entry.querySelector('summary')?.textContent).toMatch(/\?$/);
      expect(document.activeElement).toBe(c.querySelector('h2'));
      expect(unnamed(c)).toEqual([]);
      expect(c.textContent).not.toMatch(OUTCOME);
      if (language === 'hi') expect(englishIn(c)).toEqual([]);
    },
  );

  it.each(['en', 'hi'] as const)(
    'state the pause with the numbers of its policy, in %s',
    async (language) => {
      expect(helpCopy['help.connection.a'][language].match(/\d+/g)?.map(Number)).toEqual([
        POLICY.pauseAfterSeconds / 60,
        POLICY.resumesMax,
        POLICY.creditMaxSeconds / 60,
      ]);
    },
  );
});

describe('the contacts', () => {
  const link = (c: Element, start: string) =>
    [...c.querySelectorAll('a')].find((a) => a.getAttribute('href')?.startsWith(start));

  it('of the employer: a mail and a chat with the number and nothing else, in a new tab', async () => {
    const c = await open();
    expect(link(c, 'mailto:')?.getAttribute('href')).toBe('mailto:help@example.test');
    const chat = link(c, 'https:');
    expect(chat?.getAttribute('href')).toBe('https://wa.me/919800000000');
    expect(chat?.target).toBe('_blank');
    expect(chat?.rel).toBe('noopener noreferrer');
    expect(chat?.textContent).toContain('+919800000000');
    expect(chat?.textContent).toContain('opens in a new tab');
  });

  it('an address is data: no part of it adds a field to the mail', async () => {
    const c = await open({
      support: { email: 'a?bcc=b@example.test&body=x, c d%', whatsapp: null },
    });
    const mail = link(c, 'mailto:');
    expect(mail?.getAttribute('href')).toBe(
      'mailto:a%3Fbcc%3Db@example.test%26body%3Dx%2C%20c%20d%25',
    );
    expect(mail?.textContent).toContain('a?bcc=b@example.test&body=x, c d%');
    expect(link(c, 'https:')).toBeUndefined();
  });

  it.each([null, { email: null, whatsapp: null }])(
    'not known (%o): whom to ask instead, and no link',
    async (support) => {
      const c = await open({ support });
      expect(c.querySelectorAll('a')).toHaveLength(0);
      expect(c.textContent).toContain(helpCopy['help.noContact'].en);
    },
  );

  it('Trace’s own line is there only once its address is configured, also before the code (F-M3b-7)', async () => {
    let c = await open({ support: null });
    expect(c.textContent).not.toContain('write to Trace');
    await screen?.unmount();
    config.address = 'support@example.test';
    c = await open({ support: null });
    expect(c.textContent).toContain('write to Trace: support@example.test');
    expect(link(c, 'mailto:')?.getAttribute('href')).toBe('mailto:support@example.test');
  });
});

describe('the withdrawal', () => {
  it('opens the dialog from here, and says that closing the page is none', async () => {
    const c = await open();
    expect(c.textContent).toContain('Closing this page does not withdraw you.');
    await click(buttonByText(c, helpCopy['withdraw.open'].en) as HTMLElement);
    expect(openDialog).toHaveBeenCalledTimes(1);
  });
  it('leads to the link where the page has none, and is absent where it is not offered', async () => {
    let c = await open({ withdraw: { from: 'link' } });
    expect(c.textContent).toContain(helpCopy['withdraw.byLink'].en);
    expect(buttonByText(c, helpCopy['withdraw.open'].en)).toBeUndefined();
    await screen?.unmount();
    c = await open({ withdraw: null });
    expect(c.textContent).not.toMatch(/withdraw/i);
  });
});

describe('the way out', () => {
  it('is the button and Escape, also when the focus is back in the page', async () => {
    const c = await open();
    await click(buttonByText(c, 'Close') as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
    await press('Escape', c.querySelector('h2') as Element);
    expect(onClose).toHaveBeenCalledTimes(2);
    await press('Escape');
    expect(onClose).toHaveBeenCalledTimes(3);
    await press('Enter');
    expect(onClose).toHaveBeenCalledTimes(3);
    await screen?.unmount();
    screen = undefined;
    await press('Escape');
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(openDialog).not.toHaveBeenCalled();
  });
});
