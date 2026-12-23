// AT-M3b-24: every candidate string in both languages (specs/m3b-candidate-experience.md B-5, B-32, §4.7).
import { describe, expect, it } from 'vitest';
import { lobbyCopy } from '../lobby/copy';
import { AREA_KEYS, CATALOG } from './catalog';
import { LANGUAGES, placeholdersOf, say, type CopyEntry } from './define';

const entries = Object.entries(CATALOG) as [string, CopyEntry][];

/** M2's guard (rules 2 and 5), and what it means in Hindi: a seat count, a number left, a rejection. */
const SEAT_OR_REJECT = {
  en: /\b(?:seats?|capacity|booked|bookings?|reject(?:s|ed|ion)?|\d+\s*(?:left|remaining))\b|\b(?:places?|spots?)\s+left\b/i,
  hi: /सीट|क्षमता|बुक|अस्वीकृत|अस्वीकार|रिजेक्ट|(?:\d+|\})\s*(?:बाकी|बाक़ी|शेष|बचे|बची)/,
};
/** No outcome, blame or never-built idea anywhere (B-32, rules 2 and 7). */
const BLAME = {
  en: /cheat|suspicio|fraud|violat|dishonest|penal|emotion|stress|personality|gaze|\bfail(?:ed|ure)?\b|\bpass(?:ed)?\b/i,
  hi: /नकल|धोखा|संदिग्ध|संदेह|शक़|शक\s|उल्लंघन|बेईमान|दंड|भावना|तनाव|व्यक्तित्व|फ़ेल|फेल|असफल|उत्तीर्ण/,
};

describe('the catalog', () => {
  it('has no key in two areas', () => {
    expect(new Set(AREA_KEYS).size).toBe(AREA_KEYS.length);
    expect([...AREA_KEYS].sort()).toEqual(Object.keys(CATALOG).sort());
  });
  it.each(entries)('%s: both languages, the same placeholders, a review state', (_key, entry) => {
    for (const language of LANGUAGES) {
      const text = entry[language];
      expect(text.trim()).toBe(text);
      expect(text).not.toBe('');
      expect(text.normalize('NFC')).toBe(text);
      expect(SEAT_OR_REJECT[language].test(text)).toBe(false);
      expect(BLAME[language].test(text)).toBe(false);
    }
    expect(placeholdersOf(entry.hi)).toEqual(placeholdersOf(entry.en));
    // `approved` comes with the reviewer's own commit (F-M3b-6), never with new copy.
    expect(entry.review).toBe('pending');
  });
  it('writes Hindi in Devanagari, except names', () => {
    const latin = entries.filter(([, e]) => !/[\u0900-\u097F]/.test(e.hi)).map(([key]) => key);
    expect(latin).toEqual(['common.language.en']);
  });
  it('the age confirmation is one question with no reason, hint or consequence (F-M3b-11)', () => {
    const q = lobbyCopy['age.confirm.question'];
    expect(q.en).toBe('You said you are under 18. Is that correct?');
    expect(q.en).not.toMatch(/if|because|only|can|allow|take/i);
    expect(q.hi).not.toMatch(/अगर|यदि|क्योंकि|केवल|अनुमति/);
  });
});

describe('the banned words (negative controls)', () => {
  it.each([
    ['hi', SEAT_OR_REJECT, ['2 सीट', 'आप अस्वीकृत हैं', '1 बाकी', '{n} शेष']],
    ['en', SEAT_OR_REJECT, ['1 left', 'rejected']],
    ['hi', BLAME, ['नकल पकड़ी गई', 'संदिग्ध गतिविधि']],
    ['en', BLAME, ['suspicious activity', 'You failed']],
  ] as const)('%s', (language, pattern, bad) => {
    for (const text of bad) expect(pattern[language].test(text), text).toBe(true);
  });
});

describe('say', () => {
  const entry: CopyEntry = { en: 'Saved at {time}, {ref}', hi: '{ref}: {time}', review: 'pending' };
  it('fills each language, and a value is never filled again', () => {
    expect(say(entry, 'en', { time: '4:12 pm', ref: '{time}' })).toBe('Saved at 4:12 pm, {time}');
    expect(say(entry, 'hi', { time: 5, ref: 'A' })).toBe('A: 5');
  });
  it('throws on a missing or an extra value', () => {
    expect(() => say(entry, 'en', { time: 'x' })).toThrow();
    expect(() => say(entry, 'en', { time: 'x', ref: 'y', more: 'z' })).toThrow();
    expect(() => say(entry, 'en')).toThrow();
  });
});
