import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  captureSignalsFor,
  SETTING_CAPTURE_SIGNALS,
  type IntegritySettingValues,
} from './candidate-summary.js';
import { noticeSha256 } from './canonical-notice.js';
import { INTEGRITY_CATALOG_VERSION } from './contracts-m1.js';
import {
  CAPTURED_SIGNALS_V1,
  NOTICE_SECTIONS,
  renderNoticeV2,
  splitNotice,
  type NoticeLanguage,
  type NoticeV2Input,
} from './notice-v2.js';
import { SIGNAL_CATALOG } from './signal-catalog.js';

const DRAFTS = '../../../docs/progress/m3b-wave0-drafts/notice/';
const template = (language: NoticeLanguage) =>
  readFileSync(new URL(`${DRAFTS}candidate-notice-v2.${language}.txt`, import.meta.url), 'utf8');
const LANGUAGES = ['en', 'hi'] as const;
type Settings = Record<string, { enabled: boolean }>;
const settings = (off: readonly string[] = []): Settings =>
  Object.fromEntries(CAPTURED_SIGNALS_V1.map((s) => [s, { enabled: !off.includes(s) }]));
const input = (language: NoticeLanguage, over: Partial<NoticeV2Input> = {}): NoticeV2Input => ({
  language,
  template: template(language),
  fiduciaryName: 'Example Hiring Pvt Ltd',
  grievanceContact: 'grievance@example.test',
  captured: CAPTURED_SIGNALS_V1,
  signalSettings: settings(),
  ...over,
});
const LINE = {
  paste: { en: 'when you paste or drop text', hi: 'टेक्स्ट पेस्ट करते' },
  drop: { en: 'when you paste or drop text', hi: 'टेक्स्ट पेस्ट करते' },
  tab_hidden: { en: 'when you leave the test tab', hi: 'टेस्ट का टैब कब छोड़ते' },
  fullscreen_exit: { en: 'when you leave full screen', hi: 'फ़ुल स्क्रीन से कब बाहर' },
  untrusted_input: { en: 'entered by a program', hi: 'किसी प्रोग्राम ने डाला' },
} as const;
const NOTED = { en: 'noted, but not used', hi: 'इसका उपयोग नहीं होता' } as const;

describe('renderNoticeV2 (B-3, W0-8, AT-M3b-12)', () => {
  it('covers every signal the client catalog knows', () => {
    expect([...CAPTURED_SIGNALS_V1].sort()).toEqual(Object.keys(SIGNAL_CATALOG.signals).sort());
  });

  // A change here means a new renderer version, not a new vector, once a consent has been stored (W0-2: not before Wave 1).
  it.each([
    ['en', '32425de53cd31de072bdf1fb751459c59f05e72ae8929fd6eea74723d424d7ff'],
    ['hi', '5cedb12dd888407ee1c1109bea5588959dc2bd781d56a851a24aebe56e63b00e'],
  ] as const)('%s: vector: the hash of the notice with every signal on', async (l, hash) => {
    expect(await noticeSha256(renderNoticeV2(input(l)))).toBe(hash);
  });

  // Every combination of stored and used: 3^5 (used, stored only, not stored).
  it.each(LANGUAGES)('%s: names exactly what is stored, and says what is not used', (l) => {
    for (let n = 0; n < 3 ** CAPTURED_SIGNALS_V1.length; n += 1) {
      const digit = (i: number) => Math.floor(n / 3 ** i) % 3;
      const captured = CAPTURED_SIGNALS_V1.filter((_, i) => digit(i) !== 2);
      const off = CAPTURED_SIGNALS_V1.filter((_, i) => digit(i) === 1);
      const text = renderNoticeV2(input(l, { captured, signalSettings: settings(off) }));
      for (const signal of CAPTURED_SIGNALS_V1) {
        const group = signal === 'drop' || signal === 'paste' ? ['paste', 'drop'] : [signal];
        const stored = group.filter((s) => captured.some((c) => c === s));
        const line = text.split('\n').filter((x) => x.includes(LINE[signal][l]));
        expect(line).toHaveLength(stored.length === 0 ? 0 : 1);
        if (stored.length === 0) continue;
        expect(line[0]?.includes(NOTED[l])).toBe(stored.every((s) => off.some((o) => o === s)));
      }
      expect(text).not.toMatch(/\{\{|\}\}|\n\n\n/);
    }
  });

  // Every preset as the database seeds it, and what private.derive_signal_settings makes of a setting.
  const migrations = resolve(import.meta.dirname, '../../..', 'supabase/migrations');
  const seedFile = readdirSync(migrations).filter((f) => f.endsWith('_m1_tests.sql'));
  const seed = readFileSync(resolve(migrations, seedFile[0] ?? ''), 'utf8');
  const PRESET = /\(v_lib, '(\w+)', 1, 'm1-settings-v1', '(\{[^']*\})'\)/g;
  const presets = [...seed.matchAll(PRESET)].map(
    (m) => [m[1], JSON.parse(m[2] ?? '') as IntegritySettingValues] as const,
  );
  it('knows the three seeded presets', () => {
    expect(presets.map(([name]) => name)).toEqual(['strict', 'standard', 'open_book']);
  });
  it.each(presets)(
    'preset %s: a line for each stored signal, normal iff it is used',
    (_n, values) => {
      const captured = captureSignalsFor(values, INTEGRITY_CATALOG_VERSION);
      const off = Object.entries(SETTING_CAPTURE_SIGNALS)
        .filter(([key]) => ['off', 'allowed_logged'].includes(values[key as keyof typeof values]))
        .flatMap(([, signals]) => signals);
      const text = renderNoticeV2(input('en', { captured, signalSettings: settings(off) }));
      for (const signal of CAPTURED_SIGNALS_V1) {
        const line = text.split('\n').find((x) => x.includes(LINE[signal].en));
        expect(line !== undefined).toBe(captured.includes(signal));
        if (line !== undefined) expect(line.includes(NOTED.en)).toBe(off.includes(signal));
      }
    },
  );

  it('counts a missing or unreadable setting as on', () => {
    for (const signalSettings of [{}, { paste: null, tab_hidden: 'off', drop: { enabled: 0 } }]) {
      expect(renderNoticeV2(input('en', { signalSettings }))).toBe(renderNoticeV2(input('en')));
    }
  });

  // Each signal alone: in a pair (paste and drop share a line) one readable "on" would hide what the other one does.
  it.each(CAPTURED_SIGNALS_V1)('%s alone: only "enabled: false" says that it is not used', (s) => {
    const lineOf = (signalSettings: Record<string, unknown>, l: NoticeLanguage) =>
      renderNoticeV2(input(l, { captured: [s], signalSettings }))
        .split('\n')
        .find((x) => x.includes(LINE[s][l]));
    const enabled = [true, undefined, null, 0, 1, '', 'false', 'off', Number.NaN, [], {}];
    const unreadable = [
      ...[undefined, null, false, true, 0, 1, '', 'false', 'off', [], [false], {}],
      ...[{ Enabled: false }, { enabled_: false }, { value: false }],
      ...enabled.map((value) => ({ enabled: value })),
    ];
    for (const l of LANGUAGES) {
      expect(lineOf({ [s]: { enabled: false } }, l)).toContain(NOTED[l]);
      expect(lineOf({}, l)).not.toContain(NOTED[l]);
      for (const entry of unreadable) {
        const line = lineOf({ [s]: entry }, l);
        expect(line, JSON.stringify(entry)).toBeDefined();
        expect(line, JSON.stringify(entry)).not.toContain(NOTED[l]);
      }
    }
  });

  it.each(LANGUAGES)(
    '%s: shows the responsible employer, the contact and Trace as processor',
    (l) => {
      const text = renderNoticeV2(input(l));
      expect(text).toContain('Example Hiring Pvt Ltd');
      expect(text.split('grievance@example.test').length - 1).toBe(2);
      expect(text).toMatch(l === 'en' ? /Trace processes it on its behalf/ : /डेटा प्रोसेसर/);
    },
  );

  it('refuses a field that could forge a line, a section or a placeholder', () => {
    const bad = ['', ' ', 'A\nB', 'A\rB', 'A\u2028B', 'A\u0000B', '[[never]] x', '{{x}}', 'a ]] b'];
    // Marks nobody sees that would reverse the rest of the line.
    for (const mark of '\u061c\u200b\u200e\u200f\u202a\u202e\u2066\u2069\ufeff')
      bad.push(`A${mark} Ltd`);
    for (const value of bad) {
      expect(() => renderNoticeV2(input('en', { fiduciaryName: value }))).toThrow(/field refused/);
      expect(() => renderNoticeV2(input('en', { grievanceContact: value }))).toThrow(/refused/);
    }
    // Hindi needs the two joiners.
    expect(renderNoticeV2(input('en', { fiduciaryName: 'क्\u200dष\u200c' }))).toContain(
      'क्\u200dष\u200c',
    );
  });

  it('a value is never expanded again, and is the same text in both forms of Unicode', () => {
    const nfc = renderNoticeV2(input('en', { fiduciaryName: 'Caf\u00e9 $& Ltd' }));
    expect(nfc).toContain('Caf\u00e9 $& Ltd');
    expect(renderNoticeV2(input('en', { fiduciaryName: 'Cafe\u0301 $& Ltd' }))).toBe(nfc);
  });
});

describe('splitNotice', () => {
  it.each(LANGUAGES)('%s: gives back every line of the text, in five cards', (l) => {
    const text = renderNoticeV2(input(l, { signalSettings: settings(['tab_hidden']) }));
    const parts = splitNotice(text);
    expect(parts.sections.map((s) => s.key)).toEqual([...NOTICE_SECTIONS]);
    const shown = [
      parts.title,
      parts.intro,
      ...parts.sections.flatMap((s) => [`[[${s.key}]] ${s.title}`, ...s.lines]),
    ];
    expect(shown).toEqual(text.split('\n').filter((line) => line !== ''));
  });

  it('refuses the v1 notice and a text with a section missing, repeated or unknown', () => {
    const text = renderNoticeV2(input('en'));
    for (const bad of [
      'Synthetic D1 candidate notice, version 1.',
      text.replace('[[never]] We never\n', ''),
      text.replace('[[never]]', '[[record]]'),
      text.replace('[[never]]', '[[other]]'),
    ]) {
      expect(() => splitNotice(bad)).toThrow(/not a notice-v2 text/);
    }
  });
});

describe('the v2 texts', () => {
  it.each(LANGUAGES)('%s: the migration seeds this text, letter for letter', (l) => {
    const dir = resolve(import.meta.dirname, '../../..', 'supabase/migrations');
    const files = readdirSync(dir).filter((f) => f.endsWith('_m3b_candidate.sql'));
    expect(files).toHaveLength(1);
    const sql = readFileSync(resolve(dir, files[0] ?? ''), 'utf8').replaceAll('\r\n', '\n');
    const quoted = ['$notice$', template(l), '$notice$'].join('');
    expect(sql.includes(quoted)).toBe(true);
  });

  it('both languages have the same shape', () => {
    const shape = (l: NoticeLanguage) =>
      template(l)
        .split('\n')
        .map((x) => /^(\[\[[a-z]+\]\]|- |\{\{\w+\}\}$|$)/.exec(x)?.[0] ?? 'text')
        .join('|');
    expect(shape('hi')).toBe(shape('en'));
  });

  it('says what the founder decided (B-4) and nothing that is not built', () => {
    const en = template('en');
    expect(en).toContain(
      'Withdraw button. Closing this page or losing power does not withdraw you',
    );
    expect(en).toContain('create a face or voice template');
    expect(en).toContain('for 90 days at most');
    // What a candidate would not expect (security review H1).
    expect(en).toMatch(/sound check that stays on your device/);
    expect(en).toMatch(/log in to it again/);
    expect(en).toMatch(/phone number/);
    expect(en).toMatch(/how long you prepared, and how soon you began to speak/);
    expect(en).not.toMatch(/look away|gaze|closing the test|18\+/i);
    for (const l of LANGUAGES) expect(template(l)).toBe(template(l).normalize('NFC').trim());
  });
});
