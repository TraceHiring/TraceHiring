// @vitest-environment happy-dom
// The notice and the consent (specs/m3b-candidate-experience.md §4.2, B-3, B-4, E22, E25, RE-SPEC-7): the cards hold every character of the
// server's text, the full notice opens in place, one box, and what goes back is the server's own id, hash and language. A
// change of language reads the notice again and empties the box. A text of version 1 is shown whole.
import { renderNoticeV2 } from '@trace/shared/notice-v2';
import type { NoticeRes } from '@trace/shared/contracts/candidate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiFailure, CandidateApi } from '../api';
import { act } from 'react';
import { buttonByText, deferred, h1Text, settle } from '../dom.test-helpers';
import { LOBBY_TOKEN, NOTICE, NOTICE_ID } from '../fixtures.test-helpers';
import type { Language } from '../i18n/define';
import { refusalOf } from '../refusal';
import { ConsentStep } from '../steps/ConsentStep';
import {
  describedBy,
  englishIn,
  errorAtButtons,
  pressFocused as click,
  show,
  unnamed,
  type Screen,
} from '../steps/screens.test-helpers';
import { lobbyCopy } from './copy';

const said = (key: keyof typeof lobbyCopy, language: Language = 'en') => lobbyCopy[key][language];

const TEMPLATE = {
  en: `Before you start: exactly what is recorded

{{fiduciaryName}} uses Trace for this test.

[[record]] We record
- your answers
{{recordedSignals}}
{{notedSignals}}

[[never]] We never
- guess your emotions

[[access]] Who sees it, and for how long
- The hiring team of {{fiduciaryName}}.
- Photos are deleted 30 days after the decision.

[[rights]] Your rights
- You can withdraw at any time with the Withdraw button.

[[full]] Full notice
Who is responsible: {{fiduciaryName}}.
Complaints: write to {{grievanceContact}}.`,
  hi: `शुरू करने से पहले: ठीक-ठीक क्या रिकॉर्ड होता है

{{fiduciaryName}} इस टेस्ट के लिए Trace का उपयोग करता है।

[[record]] हम क्या रिकॉर्ड करते हैं
- आपके उत्तर
{{recordedSignals}}
{{notedSignals}}

[[never]] हम कभी नहीं करते
- आपकी भावनाओं का अनुमान लगाना

[[access]] इसे कौन देखता है, और कितने समय तक
- {{fiduciaryName}} की भर्ती टीम।

[[rights]] आपके अधिकार
- आप किसी भी समय अपनी सहमति वापस ले सकते हैं।

[[full]] पूरी सूचना
कौन ज़िम्मेदार है: {{fiduciaryName}}।
शिकायतें: {{grievanceContact}} पर लिखें।`,
};
const notice = (language: Language, over: Partial<NoticeRes> = {}): NoticeRes => ({
  noticeVersionId: NOTICE_ID,
  language,
  bodyText: renderNoticeV2({
    language,
    template: TEMPLATE[language],
    fiduciaryName: 'सिंथेटिक 1',
    grievanceContact: 'grievance@example.test',
    captured: ['paste', 'tab_hidden'],
    signalSettings: { paste: { enabled: false } },
  }),
  renderedSha256: (language === 'en' ? 'a' : 'b').repeat(64),
  ...over,
});
type NoticeAnswer = Awaited<ReturnType<CandidateApi['notice']>>;
const ok = (value: NoticeRes): NoticeAnswer => ({ ok: true, value });
const no = (code: ApiFailure['code'], status: number): ApiFailure => ({ ok: false, code, status });

let screen: Screen | undefined;
const read = vi.fn<CandidateApi['notice']>();
const consent = vi.fn<CandidateApi['consent']>();
const onConsented = vi.fn();
const moved = vi.fn();

const open = async (language: Language = 'en') => {
  screen = await show(
    <ConsentStep
      api={{ notice: read, consent } as unknown as CandidateApi}
      lobbyToken={LOBBY_TOKEN}
      onConsented={onConsented}
      refuse={(f) => {
        const out = refusalOf(f);
        if ('problem' in out) return out.problem;
        moved(out.go);
        return null;
      }}
    />,
    language,
  );
  await settle();
  return screen.container;
};
const shown = (c: Element) => c.querySelector('[data-testid="notice-text"]');
const box = (c: Element) => c.querySelector('input[type="checkbox"]') as HTMLInputElement;
const agree = (c: Element, language: Language = 'en') =>
  click(buttonByText(c, said('consent.agree', language)) as HTMLElement);
const alert = (c: Element) => c.querySelector('[role="alert"]')?.textContent ?? '';
/** What a person sees and a screen reader reads: without what is hidden. */
const seen = (root: Element): string => {
  const copy = root.cloneNode(true) as Element;
  for (const el of copy.querySelectorAll('[hidden], [aria-hidden="true"]')) el.remove();
  return copy.textContent ?? '';
};

beforeEach(() => {
  for (const fn of [read, consent, onConsented, moved]) fn.mockReset();
  read.mockImplementation(async (_token, language) => ok(notice(language ?? 'en')));
  consent.mockResolvedValue({ ok: true, value: { ok: true } });
});
afterEach(async () => {
  await screen?.unmount();
  screen = undefined;
});

describe.each(['en', 'hi'] as const)('the notice in %s', (language) => {
  it('stands in cards that hold every character of the server’s text, and show no marker of it', async () => {
    const c = await open(language);
    const text = notice(language).bodyText;
    expect(read).toHaveBeenCalledWith(LOBBY_TOKEN, language);
    expect(shown(c)?.textContent).toBe(text);
    expect(shown(c)?.getAttribute('lang')).toBe(language);
    expect(seen(c)).not.toMatch(/\[\[|\]\]|\n/);
    const titles = [...c.querySelectorAll('h2')].map((h) => h.textContent);
    expect(titles).toEqual(
      [...text.matchAll(/^\[\[[a-z]+\]\] (.+)$/gm)].map((m) => m[1]), // record, never, access, rights, full
    );
    // Each list line is an entry of its own, without its dash.
    const lines = [...text.matchAll(/^- (.+)$/gm)].map((m) => m[1]);
    expect([...c.querySelectorAll('li')].map((li) => seen(li))).toEqual(lines);
    // The title of the notice is the title of the screen, once.
    expect(h1Text(c)).toBe(text.split('\n')[0]);
    expect(seen(c).split(h1Text(c) ?? '-')).toHaveLength(2);
    expect(unnamed(c)).toEqual([]);
    if (language === 'hi') expect(englishIn(shown(c)?.parentElement as Element)).toEqual([]);
  });

  it('opens the full notice in place', async () => {
    const c = await open(language);
    const button = c.querySelector('button[aria-expanded]') as HTMLButtonElement;
    const full = () =>
      c.querySelector(`#${CSS.escape(button.getAttribute('aria-controls') ?? '')}`);
    expect(button.getAttribute('aria-label')).toBe(said('consent.readFull', language));
    // What is read out holds what is written on it (WCAG 2.5.3).
    expect(button.getAttribute('aria-label')?.toLowerCase()).toContain(
      button.textContent?.toLowerCase(),
    );
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(full()?.hasAttribute('hidden')).toBe(true);
    expect(seen(c)).not.toContain('grievance@example.test');
    await click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(seen(c)).toContain('grievance@example.test');
    expect(shown(c)?.textContent).toBe(notice(language).bodyText);
    await click(button);
    expect(full()?.hasAttribute('hidden')).toBe(true);
  });

  // D6-SEC-4: what the candidate agrees to is what they can read. The title stands in the heading of the screen, and in the
  // notice itself where the two differ.
  it('shows every word of it once the full notice is open, in its order', async () => {
    const words = (text: string) =>
      text
        .split('\n')
        .map((line) => line.replace(/^(?:\[\[[a-z]+\]\]|-) /, ''))
        .join('');
    const c = await open(language);
    await click(c.querySelector('button[aria-expanded]') as HTMLElement);
    expect((h1Text(c) ?? '') + seen(shown(c) as Element)).toBe(words(notice(language).bodyText));
    await screen?.unmount();

    const [, ...rest] = notice(language).bodyText.split('\n');
    const bodyText = ['Synthetic 2', ...rest].join('\n');
    read.mockResolvedValue(ok(notice(language, { bodyText })));
    const other = await open(language);
    await click(other.querySelector('button[aria-expanded]') as HTMLElement);
    expect(seen(shown(other) as Element)).toBe(words(bodyText));
    expect(shown(other)?.textContent).toBe(bodyText);
  });

  it('sends back the server’s id, hash and language after one tick', async () => {
    const c = await open(language);
    expect(c.querySelectorAll('input')).toHaveLength(1);
    expect(box(c).checked).toBe(false);
    await click(box(c));
    await agree(c, language);
    expect(consent.mock.calls).toEqual([
      [
        LOBBY_TOKEN,
        {
          language,
          noticeVersionId: NOTICE_ID,
          renderedSha256: notice(language).renderedSha256,
          accepted: true,
        },
      ],
    ]);
    expect(onConsented).toHaveBeenCalledWith({ ok: true, value: { ok: true } });
  });
});

describe('the consent', () => {
  it('needs the tick: nothing is sent without it, and the box says why', async () => {
    const c = await open();
    await agree(c);
    expect(consent).not.toHaveBeenCalled();
    expect(box(c).getAttribute('aria-invalid')).toBe('true');
    expect(describedBy(c, box(c))).toContain(said('consent.mustAgree'));
    // At the button: the notice is long, and its top is out of sight.
    const button = buttonByText(c, said('consent.agree'));
    expect(errorAtButtons(c, button)).toContain(said('consent.mustAgree'));
    await click(box(c));
    expect(box(c).getAttribute('aria-invalid')).toBe('false');
    expect(alert(c)).toBe('');
  });

  it('a change of language reads the notice again and empties the box', async () => {
    const c = await open();
    await click(box(c));
    const held = deferred<NoticeAnswer>();
    read.mockReturnValueOnce(held.promise);
    await screen?.speak('hi');
    // Meanwhile nothing can be agreed to: the English text is gone and the Hindi one is not here.
    expect(shown(c)).toBeNull();
    expect(buttonByText(c, said('consent.agree', 'hi'))).toBeUndefined();
    await act(async () => held.resolve(ok(notice('hi'))));
    expect(shown(c)?.textContent).toBe(notice('hi').bodyText);
    expect(box(c).checked).toBe(false);
    // Back again: read again, and not ticked.
    await click(box(c));
    await screen?.speak('en');
    await settle();
    expect(read.mock.calls.map((call) => call[1])).toEqual(['en', 'hi', 'en']);
    expect(box(c).checked).toBe(false);
  });

  it('an answer for the language before does not show over the new one', async () => {
    const first = deferred<NoticeAnswer>();
    read.mockReturnValueOnce(first.promise);
    const c = await open();
    await screen?.speak('hi');
    await settle();
    await act(async () => first.resolve(ok(notice('en'))));
    expect(shown(c)?.textContent).toBe(notice('hi').bodyText);
  });

  it('a notice that changed is said, read and ticked again (409)', async () => {
    consent.mockResolvedValueOnce(no('conflict', 409));
    const c = await open();
    await click(box(c));
    await agree(c);
    await settle();
    expect(alert(c)).toContain(said('consent.changed'));
    // This one stands above the notice, which is to be read again.
    expect(errorAtButtons(c, buttonByText(c, said('consent.agree')))).toBe('');
    // The button went with the text: whoever cannot see the page starts again at its top (D6-SPEC-6).
    expect(document.activeElement).toBe(c.querySelector('h1'));
    expect(read).toHaveBeenCalledTimes(2);
    expect(box(c).checked).toBe(false);
    await screen?.speak('hi');
    await settle();
    expect(alert(c)).toContain(said('consent.changed', 'hi'));
    await click(box(c));
    await agree(c, 'hi');
    expect(onConsented).toHaveBeenCalledTimes(1);
  });

  it('an agreement that did not arrive is said at the button, not above the notice', async () => {
    consent.mockResolvedValueOnce(no('network', 0));
    const c = await open();
    await click(box(c));
    await agree(c);
    expect(errorAtButtons(c, buttonByText(c, said('consent.agree')))).toContain(
      'We could not reach',
    );
    expect(c.querySelectorAll('[role="alert"]')).toHaveLength(1);
  });

  it('blank lines anywhere, the end included, and a line that comes twice are kept', async () => {
    const text = `${notice('en').bodyText.replace('- your answers', '- your answers\n\n- your answers')}\n\n`;
    read.mockResolvedValue(ok(notice('en', { bodyText: text })));
    const c = await open();
    expect(shown(c)?.textContent).toBe(text);
    expect(c.querySelectorAll('h2')).toHaveLength(5);
  });

  it('two presses at once agree once', async () => {
    consent.mockReturnValue(deferred<never>().promise);
    const c = await open();
    await click(box(c));
    const button = buttonByText(c, said('consent.agree')) as HTMLElement;
    await act(async () => {
      button.click();
      button.click();
    });
    expect(consent).toHaveBeenCalledTimes(1);
  });

  it('without the employer’s details there is nothing to agree to (E25), in both languages', async () => {
    read.mockResolvedValue(no('notice_unavailable', 409));
    const c = await open();
    expect(alert(c)).toContain('This test isn’t ready yet. Please contact the employer.');
    expect(box(c)).toBeNull();
    expect(buttonByText(c, said('consent.agree'))).toBeUndefined();
    await screen?.speak('hi');
    await settle();
    expect(alert(c)).toContain('यह टेस्ट अभी तैयार नहीं है');
    expect(englishIn(c)).toEqual([]);
  });

  it('a notice that did not load can be asked for again', async () => {
    read.mockResolvedValueOnce(no('network', 0));
    const c = await open();
    expect(alert(c)).toContain('We could not reach the test service');
    await click(buttonByText(c, 'Try again') as HTMLElement);
    await settle();
    expect(document.activeElement).toBe(c.querySelector('h1'));
    expect(alert(c)).toBe('');
    expect(shown(c)?.textContent).toBe(notice('en').bodyText);
  });

  it('a refusal that leads elsewhere shows nothing here', async () => {
    read.mockResolvedValueOnce(no('withdrawn', 409));
    let c = await open();
    expect(moved).toHaveBeenCalledWith({ type: 'withdrawn', pending: false });
    expect(alert(c)).toBe('');
    await screen?.unmount();
    consent.mockResolvedValue(no('withdrawn', 409));
    c = await open();
    await click(box(c));
    await agree(c);
    expect(moved).toHaveBeenCalledTimes(2);
    expect(alert(c)).toBe('');
    expect(onConsented).not.toHaveBeenCalled();
  });

  it('a new try takes the old problem away before its answer comes', async () => {
    consent.mockResolvedValueOnce(no('network', 0));
    const c = await open();
    await click(box(c));
    await agree(c);
    expect(alert(c)).toContain('We could not reach the test service');
    consent.mockResolvedValueOnce(no('conflict', 409));
    await agree(c);
    await settle();
    expect(alert(c)).toContain(said('consent.changed'));
    consent.mockReturnValue(deferred<never>().promise);
    await click(box(c));
    await agree(c);
    expect(alert(c)).toBe('');
    await screen?.unmount();
    consent.mockReset().mockResolvedValueOnce(no('network', 0));
    const again = await open();
    await click(box(again));
    await agree(again);
    expect(alert(again)).not.toBe('');
    consent.mockReturnValue(deferred<never>().promise);
    await agree(again);
    expect(alert(again)).toBe('');
  });
});

describe('a notice of version 1', () => {
  it('has no cards: the whole English text is shown, also on a Hindi page, and agreed to as English', async () => {
    read.mockResolvedValue(ok(NOTICE));
    const c = await open('hi');
    expect(shown(c)?.textContent).toBe(NOTICE.bodyText);
    expect(shown(c)?.getAttribute('lang')).toBe('en');
    expect(shown(c)?.querySelector('[hidden]')).toBeNull();
    expect(c.querySelector('button[aria-expanded]')).toBeNull();
    await click(box(c));
    await agree(c, 'hi');
    expect(consent.mock.calls[0]?.[1]).toMatchObject({
      language: 'en',
      renderedSha256: NOTICE.renderedSha256,
    });
  });
});
