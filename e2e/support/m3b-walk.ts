// The screens of a candidate in both languages (specs/m3b-candidate-experience.md B-5, B-33, §4.6, §4.7): the words that show which
// screen this is, a scan of the screen as it stands in Hindi and in English, and what is left of the other language on it.
// Local stack only, synthetic data only; no message here holds a token, a link or a code.
import { expect, type Locator, type Page } from '@playwright/test';
import type { CandidateUi } from './candidate-ui.js';
import { axeFindings } from './m3b.js';
import {
  confirmWithdrawal,
  consentState,
  openDialog,
  SCREEN_COPY,
  standing,
  waitConsentState,
  withdrawnAt,
} from './m3b-screens.js';

export type Language = 'en' | 'hi';
/** The same words in both languages, typed by hand from the copy.ts files of apps/candidate/src. */
export type Words = Readonly<Record<Language, string | RegExp>>;
const w = (en: string, hi: string) => ({ en, hi });

/** What the walk presses and fills in. */
export const SAY = {
  help: w('Help', 'सहायता'),
  close: w('Close', 'बंद करें'),
  back: w('Back', 'वापस'),
  continue: w('Continue', 'आगे बढ़ें'),
  again: w('Try again', 'फिर से कोशिश करें'),
  checkAgain: w('Check again', 'फिर से देखें'),
  moveTime: w('Can’t make this time?', 'इस समय टेस्ट नहीं दे सकते?'),
  confirmTime: w('Confirm new time', 'नए समय की पुष्टि करें'),
  practice: w('Try a practice test', 'अभ्यास टेस्ट आज़माएँ'),
  next: w('Next question', 'अगला प्रश्न'),
  sendCode: w('Email me a code', 'मुझे कोड ईमेल करें'),
  code: w('6-digit code', '6 अंकों का कोड'),
  yes: w('Yes', 'हाँ'),
  no: w('No', 'नहीं'),
  readFull: w('Read the full notice', 'पूरी सूचना पढ़ें'),
  agree: w(
    'I have read this notice and agree',
    'मैंने यह सूचना पढ़ ली है और मैं सहमति देता/देती हूँ',
  ),
  agreeAndGo: w('Agree and continue', 'सहमति दें और आगे बढ़ें'),
  startCheck: w('Start the check', 'जाँच शुरू करें'),
  rulesRead: w('I have read the rules', 'मैंने नियम पढ़ लिए हैं'),
  halfMore: w('50 % extra time', '50 % अतिरिक्त समय'),
  noExtra: w('No extra time', 'अतिरिक्त समय नहीं चाहिए'),
  ask: w('Ask the employer', 'नियोक्ता से पूछें'),
  cameraOn: w('Turn on camera', 'कैमरा चालू करें'),
  takePhoto: w('Take photo', 'फ़ोटो लें'),
  usePhoto: w('Use this photo', 'यह फ़ोटो इस्तेमाल करें'),
  noPhoto: w('Continue without a photo', 'बिना फ़ोटो के आगे बढ़ें'),
  start: w('Start test', 'टेस्ट शुरू करें'),
  answer: w('Your answer', 'आपका उत्तर'),
  ready: w('I’m ready', 'मैं तैयार हूँ'),
  stop: w('Stop and save', 'रोकें और सहेजें'),
  keepRecording: w('Keep recording', 'रिकॉर्डिंग जारी रखें'),
  cannotSpeak: w('I can’t answer by voice', 'मैं बोलकर उत्तर नहीं दे सकता/सकती'),
  goBack: w('Go back', 'वापस जाएँ'),
  notes: w('Notes', 'नोट्स'),
  closeNotes: w('Close notes', 'नोट्स बंद करें'),
  diary: w('Something happened?', 'कुछ हुआ?'),
  steppedAway: w('I had to step away', 'मुझे उठकर जाना पड़ा'),
  withdraw: w('Withdraw from this test', 'इस टेस्ट के लिए सहमति वापस लें'),
  cancel: w('Cancel', 'रहने दें'),
  understood: w('I understand', 'मैं यह समझता/समझती हूँ'),
  confirmWithdraw: w('Withdraw', 'सहमति वापस लें'),
  stay: w('Go on like this', 'ऐसे ही जारी रखें'),
  finish: w('Finish this section', 'यह भाग समाप्त करें'),
  finishYes: w('Yes, finish this section', 'हाँ, यह भाग समाप्त करें'),
  finishNo: w('Stay in this section', 'इसी भाग में रहें'),
  submit: w('Submit test', 'टेस्ट जमा करें'),
  submitYes: w('Yes, submit now', 'हाँ, अभी जमा करें'),
  keepWorking: w('Keep working', 'टेस्ट जारी रखें'),
  status: w('Check your status or withdraw', 'अपनी स्थिति देखें या सहमति वापस लें'),
} as const satisfies Record<string, Words>;

/** The language switch: each language in its own words, on every page. */
const SWITCH = { en: 'English', hi: 'हिन्दी' } as const;
export const switchTo = async (page: Page, language: Language): Promise<void> => {
  const button = page.getByRole('button', { name: SWITCH[language], exact: true });
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('lang', language);
};

/** A page driven in one language. */
export const inLanguage = (page: Page, language: Language) => ({
  button: (key: keyof typeof SAY): Locator =>
    page.getByRole('button', { name: SAY[key][language], exact: true }),
  field: (key: keyof typeof SAY): Locator => page.getByLabel(SAY[key][language], { exact: true }),
  question: (n: number, of: number): Locator =>
    page.getByRole('heading', {
      ...{ level: 2, exact: true },
      name: language === 'hi' ? `प्रश्न ${n}, कुल ${of}` : `Question ${n} of ${of}`,
    }),
});

/** Names that stay as they are in both languages. */
const NAMES = ['Trace', 'WhatsApp', 'Chrome', 'Edge', 'Firefox', 'IST'];

/**
 * What of the other language can be read on the page, seen or by a screen reader: one line for each place, with its words. A text in
 * an element that names its own language is held to that one (WCAG 3.1.2). `names`: what an author or an employer wrote, which
 * no catalog translates.
 */
export const strayWords = (page: Page, names: readonly string[]): Promise<string[]> =>
  page.evaluate(
    (known) => {
      const found: string[] = [];
      const look = (el: Element, text: string, where: string) => {
        const language = el.closest('[lang]')?.getAttribute('lang');
        const own = known.reduce((rest, name) => rest.replaceAll(name, ' '), text);
        // A reference and an address are no words of a language.
        const plain = own.replace(/\bTR-[0-9A-Z]{8}\b/g, ' ').replace(/\S+@\S+/g, ' ');
        // The line at the foot of the page ends with the name of the build; the word before it is held to the language.
        const words =
          el.closest('footer') === null ? plain : plain.replace(/^(Version|संस्करण) \S+$/, '$1');
        const stray = language === 'hi' ? /[A-Za-z]{2,}/ : /[\u0900-\u097f]/;
        if (stray.test(words))
          found.push(`${language ?? 'no language'}, ${where}: ${text.trim().slice(0, 80)}`);
      };
      const all = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = all.nextNode(); node !== null; node = all.nextNode()) {
        const el = node.parentElement;
        if (el === null || el.closest('script, style, #e2e-caption') !== null) continue;
        if (!el.checkVisibility({ visibilityProperty: true })) continue;
        look(el, node.textContent ?? '', el.tagName.toLowerCase());
      }
      for (const name of ['aria-label', 'alt', 'title', 'placeholder', 'aria-description']) {
        for (const el of document.querySelectorAll(`[${name}]`)) {
          if (el.checkVisibility({ visibilityProperty: true }))
            look(el, el.getAttribute(name) ?? '', name);
        }
      }
      return found;
    },
    [...names, ...NAMES],
  );

export interface Scanner {
  /** `<screen>, <language>` of every scan, in order. */
  scanned: string[];
  /** One line for each thing that is wrong. */
  found: string[];
  /**
   * The screen in the language it is in and then in the other one, and back. `again`: brings the state back after the switch, where
   * the switch itself ends it.
   */
  scan(
    ui: CandidateUi,
    screen: string,
    again?: (language: Language) => Promise<void>,
  ): Promise<void>;
}

/** `states`: the words that only this screen has. `names`: see `strayWords`. */
export const scannerOf = (
  states: Readonly<Record<string, Words>>,
  names: readonly string[],
): Scanner => {
  const scanned: string[] = [];
  const found: string[] = [];
  const scan: Scanner['scan'] = async ({ page }, screen, again) => {
    const words = states[screen];
    if (words === undefined) throw new Error(`${screen}: not in the table of states`);
    const own = (await page.locator('html').getAttribute('lang')) as Language;
    const other: Language = own === 'hi' ? 'en' : 'hi';
    for (const language of [own, other]) {
      if (language !== own) {
        await switchTo(page, language);
        await again?.(language);
      }
      const shown = page.getByText(words[language], { exact: true }).filter({ visible: true });
      await expect(shown.first(), `${screen}, ${language}`).toBeVisible();
      scanned.push(`${screen}, ${language}`);
      // The bar with the times stays at the top of the test, over whatever is scrolled under it, and a contrast under a bar cannot be
      // worked out. At the top of the page it covers nothing.
      await page.evaluate(() => scrollTo(0, 0));
      found.push(...(await axeFindings(page, `${screen}, ${language}`)));
      found.push(...(await strayWords(page, names)).map((l) => `${screen}, ${language}: ${l}`));
      // Still the same screen after the scan.
      await expect(shown.first(), `${screen}, ${language}, after the scan`).toBeVisible();
    }
    await switchTo(page, own);
    await again?.(own);
  };
  return { scanned, found, scan };
};

/** The states that only a test on hold has. */
export const HOLD_STATES = {
  'on hold': w(
    'Your test is on hold because the connection was lost for too long. Your answers so far are kept. The recruiter will contact you to continue.',
    'आपका टेस्ट रुका हुआ है क्योंकि कनेक्शन बहुत देर तक टूटा रहा। आपके अब तक के उत्तर सुरक्षित हैं। आगे बढ़ने के लिए भर्ती टीम आपसे संपर्क करेगी।',
  ),
  'status page, on hold': w(
    'Your test is on hold. The employer will contact you.',
    'आपका टेस्ट रुका हुआ है। नियोक्ता आपसे संपर्क करेगा।',
  ),
} as const satisfies Record<string, Words>;

/**
 * For m3b-voice-hold.spec.ts, which reaches a test on hold: the two screens in both languages (AT-M3b-06), and the withdrawal from
 * there (AT-M3b-04, E20). `names`: see `strayWords`.
 *
 *   const hold = holdChecks([run.test.name]);
 *   await hold.scan(ui, 'on hold');                 // on the hold screen
 *   await hold.scan(ui, 'status page, on hold');    // on the status page, after its code
 *   await hold.withdraw(ui, invitation.invitationId); // last: from the status page
 *   hold.expectClean();
 */
export const holdChecks = (names: readonly string[]) => {
  const { scan, scanned, found } = scannerOf(HOLD_STATES, names);
  const ON_HOLD = 'suspended_awaiting_reschedule';
  return {
    scan: (ui: CandidateUi, screen: keyof typeof HOLD_STATES): Promise<void> => scan(ui, screen),
    async withdraw(ui: CandidateUi, invitationId: string): Promise<void> {
      expect(consentState(invitationId)).toEqual(standing('started', ON_HOLD));
      await openDialog(ui);
      await confirmWithdrawal(ui);
      await expect(ui.heading(SCREEN_COPY.withdrawnTitle)).toBeVisible({ timeout: 30_000 });
      // The session stays on hold: its state is not an outcome (§3.6).
      await waitConsentState(invitationId, withdrawnAt('after_end', 'started', ON_HOLD));
    },
    expectClean(): void {
      const wanted = Object.keys(HOLD_STATES).flatMap((s) => [`${s}, en`, `${s}, hi`]);
      expect([...new Set(scanned)].sort()).toEqual(wanted.sort());
      expect(found).toEqual([]);
    },
  };
};
