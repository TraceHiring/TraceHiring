// What the screen tests of stream D6 share (specs/m3b-candidate-experience.md B-5, B-32, B-33): one screen in one language, the
// switch while it is open, and the three checks that every screen gets in both languages.
import { act, useState, type ReactNode } from 'react';
import { click, mount, type Mounted } from '../dom.test-helpers';
import type { Language } from '../i18n/define';
import { LanguageContext } from '../i18n/language';

export interface Screen extends Mounted {
  speak(language: Language): Promise<void>;
}

/** A screen as it stands in the app: inside the language of the page, which `speak` changes while the screen stays. */
export const show = async (node: ReactNode, language: Language = 'en'): Promise<Screen> => {
  let choose: (language: Language) => void = () => undefined;
  function Page() {
    const [now, setNow] = useState(language);
    choose = setNow;
    return <LanguageContext value={{ language: now, choose: setNow }}>{node}</LanguageContext>;
  }
  const mounted = await mount(<Page />);
  return { ...mounted, speak: (next) => act(async () => choose(next)) };
};

/**
 * A press as a person makes it: the button has the focus. A bare `click()` leaves the focus where it was, so that no check after it
 * could notice a screen that lost it.
 */
export const pressFocused = async (el: HTMLElement): Promise<void> => {
  el.focus();
  await click(el);
};
/** What a browser does to a button that has the focus while it is switched off (HTML, "focus fixup"); happy-dom does not. */
export const focusFixup = (): void => {
  if (document.activeElement?.matches(':disabled') !== true) return;
  const other = document.createElement('button');
  document.body.append(other);
  other.focus();
  other.remove();
};

/** Names and marks that stay as they are in a Hindi text (docs/progress/m3b-wave3-briefs/common.md). */
const NAMES = /\bTrace\b|\bWhatsApp\b|\bEnglish\b|\bIST\b|\bTR-[0-9A-Z]{8}\b|\S+@\S+/g;
/** Every Latin word a person sees or hears here, but for names, what the test names, and what is marked as English. */
export const englishIn = (root: Element, ...names: string[]): string[] => {
  const said: string[] = [];
  const walk = (el: Element) => {
    if (el.getAttribute('lang') === 'en' || el.hasAttribute('hidden')) return;
    for (const name of ['aria-label', 'title', 'alt', 'placeholder'])
      said.push(el.getAttribute(name) ?? '');
    for (const node of el.childNodes) {
      if (node.nodeType === 3) said.push(node.textContent ?? '');
      else if (node.nodeType === 1) walk(node as Element);
    }
  };
  walk(root);
  const text = names.reduce((s, name) => s.replaceAll(name, ''), said.join(' '));
  return text.replace(NAMES, '').match(/[A-Za-z]{2,}/g) ?? [];
};

/** The controls without a name for a screen reader. */
export const unnamed = (root: Element): string[] =>
  [...root.querySelectorAll('button, a, input')]
    .filter((el) => {
      const label = el.id === '' ? null : root.querySelector(`label[for="${el.id}"]`);
      const name = el.getAttribute('aria-label') ?? label?.textContent ?? el.textContent;
      return (name ?? '').trim() === '';
    })
    .map((el) => el.outerHTML);

/** Rules 1, 2 and 7: no result, no outcome, no blame. For the app's own words, not for the notice of the server. */
export const OUTCOME =
  /\bscores?\b|\bresults?\b|\bpass(?:ed)?\b|\bfail|reject|integrity|\bflag|suspicio|cheat|\bbands?\b|\brank|shortlist|selected|नतीज|परिणाम|स्कोर|उत्तीर्ण|असफल|अस्वीकृ|चयन|संदिग्ध/i;

/** The texts that a field points to, in the order it names them. */
export const describedBy = (root: Element, field: Element | null | undefined): string =>
  (field?.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => (id === '' ? '' : (root.querySelector(`#${CSS.escape(id)}`)?.textContent ?? '')))
    .join(' ')
    .trim();

/** The error a person sees where they pressed: it stands right above the buttons of the step. */
export const errorAtButtons = (root: Element, button: Element | null | undefined): string => {
  const above = button?.parentElement?.previousElementSibling;
  if (above === null || above === undefined || !root.contains(above)) return '';
  const error = above.matches('[role="alert"]') ? above : above.querySelector('[role="alert"]');
  return error?.textContent ?? '';
};
