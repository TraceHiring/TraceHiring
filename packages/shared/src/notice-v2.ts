// Renderer `notice-v2` of the candidate notice (specs/m3b-candidate-experience.md B-3, B-31, W0-8, AT-M3b-12, AT-M3b-38).
// Pure and deterministic: the same template, org policy version and frozen signal settings give the same bytes, so any
// stored `consents.rendered_sha256` can be rebuilt later. The server renders, the app shows exactly this text (cut into
// cards by splitNotice), and the hash covers all of it. Texts here are part of the renderer's version: a change of a
// line, or of CAPTURED_SIGNALS_V1, is a new renderer (M4: `notice-v3`), never an edit.
import { canonicalNoticeText } from './canonical-notice.js';
import type { CatalogSignal } from './signal-catalog.js';

export const NOTICE_RENDERER_V2 = 'notice-v2';
export type NoticeLanguage = 'en' | 'hi';

/** The events today's app records on every test, whatever the test's settings are (apps/candidate/src/test/signals.ts). */
export const CAPTURED_SIGNALS_V1: readonly CatalogSignal[] = Object.freeze([
  'paste',
  'drop',
  'untrusted_input',
  'tab_hidden',
  'fullscreen_exit',
]);

/** One line for each group of events a candidate would call one thing. Hindi: draft, review pending (F-M3b-6). */
const GROUPS: readonly Readonly<{
  signals: readonly CatalogSignal[];
  text: Readonly<Record<NoticeLanguage, string>>;
}>[] = Object.freeze([
  {
    signals: ['paste', 'drop'],
    text: {
      en: 'when you paste or drop text into the test, and how long the text is',
      hi: 'आप टेस्ट में कब टेक्स्ट पेस्ट करते या खींचकर डालते हैं, और वह टेक्स्ट कितना लंबा है',
    },
  },
  {
    signals: ['tab_hidden'],
    text: {
      en: 'when you leave the test tab, and for how long',
      hi: 'आप टेस्ट का टैब कब छोड़ते हैं, और कितनी देर के लिए',
    },
  },
  {
    signals: ['fullscreen_exit'],
    text: {
      en: 'when you leave full screen during the test',
      hi: 'टेस्ट के दौरान आप फ़ुल स्क्रीन से कब बाहर निकलते हैं',
    },
  },
  {
    signals: ['untrusted_input'],
    text: {
      en: 'when text is entered by a program and not by you',
      hi: 'जब टेक्स्ट आपने नहीं, किसी प्रोग्राम ने डाला हो',
    },
  },
]);

const NOTED: Readonly<Record<NoticeLanguage, string>> = Object.freeze({
  en: 'noted, but not used to check this test:',
  hi: 'दर्ज होता है, पर इस टेस्ट की जाँच में इसका उपयोग नहीं होता:',
});

export interface NoticeV2Input {
  language: NoticeLanguage;
  template: string;
  /** From `org_policy_versions` at the version the consent records. */
  fiduciaryName: string;
  grievanceContact: string;
  /** `ruleset_versions.signal_settings` of the frozen test version. */
  signalSettings: Readonly<Record<string, unknown>>;
}

const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u;
/** An org value stands in the text as typed: one line, and nothing a template or a section marker is made of. */
const field = (value: string): string => {
  if (
    value.trim() === '' ||
    CONTROL.test(value) ||
    ['{{', '}}', '[[', ']]'].some((mark) => value.includes(mark))
  ) {
    throw new Error('notice field refused');
  }
  return value;
};

/** On unless the frozen settings say off; anything unreadable counts as on, so the notice never under-states. */
const isOn = (settings: Readonly<Record<string, unknown>>, signal: CatalogSignal): boolean => {
  const entry = settings[signal];
  return !(
    typeof entry === 'object' &&
    entry !== null &&
    'enabled' in entry &&
    entry.enabled === false
  );
};

/** A template line that is only `{{name}}` goes away when its value is empty. */
const dropEmptyLines = (template: string, values: Readonly<Record<string, string>>) => {
  const used = { ...values };
  const kept = template.split(/\r\n?|\n/).filter((line) => {
    const name = /^\{\{([a-zA-Z][a-zA-Z0-9]*)\}\}[ \t]*$/.exec(line)?.[1];
    if (name === undefined || used[name] !== '') return true;
    delete used[name];
    return false;
  });
  return { template: kept.join('\n'), values: used };
};

/**
 * The whole notice as shown and hashed. Every recorded event is named: under "We record" when its setting is on, and as
 * noted but not used when the test switched it off, because the app records it either way (W0-8, Q-M1-2).
 */
export function renderNoticeV2(input: NoticeV2Input): string {
  const lines = { on: [] as string[], off: [] as string[] };
  for (const group of GROUPS) {
    const on = group.signals.some((s) => isOn(input.signalSettings, s));
    lines[on ? 'on' : 'off'].push(
      on
        ? `- ${group.text[input.language]}`
        : `- ${NOTED[input.language]} ${group.text[input.language]}`,
    );
  }
  const { template, values } = dropEmptyLines(input.template, {
    fiduciaryName: field(input.fiduciaryName),
    grievanceContact: field(input.grievanceContact),
    recordedSignals: lines.on.join('\n'),
    notedSignals: lines.off.join('\n'),
  });
  return canonicalNoticeText(template, values);
}

export const NOTICE_SECTIONS = ['record', 'never', 'access', 'rights', 'full'] as const;
export type NoticeSectionKey = (typeof NOTICE_SECTIONS)[number];
export interface NoticeParts {
  title: string;
  intro: string;
  sections: { key: NoticeSectionKey; title: string; lines: string[] }[];
}

/** Cuts a rendered v2 text into its cards. Throws unless it has a title, an intro and every section once, in order. */
export function splitNotice(text: string): NoticeParts {
  const head: string[] = [];
  const sections: NoticeParts['sections'] = [];
  for (const line of text.split('\n')) {
    const marker = /^\[\[([a-z]+)\]\] (.+)$/.exec(line);
    const current = sections.at(-1);
    if (marker?.[2] !== undefined) {
      sections.push({ key: marker[1] as NoticeSectionKey, title: marker[2], lines: [] });
    } else if (line !== '') (current?.lines ?? head).push(line);
  }
  const [title, ...intro] = head;
  if (
    title === undefined ||
    intro.length === 0 ||
    sections.map((s) => s.key).join() !== NOTICE_SECTIONS.join() ||
    sections.some((s) => s.lines.length === 0)
  ) {
    throw new Error('not a notice-v2 text');
  }
  return { title, intro: intro.join('\n'), sections };
}
