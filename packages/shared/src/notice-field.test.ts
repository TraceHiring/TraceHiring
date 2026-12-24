// An org's own words in the candidate notice (specs/m3b-candidate-experience.md B-31; Wave 1 security review of D2, M2).
import { describe, expect, it } from 'vitest';
import { fitsNotice } from './notice-field.js';

describe('fitsNotice', () => {
  it.each([
    'Acme Hiring Pvt. Ltd.',
    '24x7',
    'Société Générale & Co',
    'अतुल्य लिमिटेड',
    'क्\u200Dष Acme',
    'தமிழ் நிறுவனம்',
    'Acme \u2605',
  ])('takes %s', (value) => {
    expect(fitsNotice(value)).toBe(true);
  });
  it.each([
    ['nothing', ' '],
    ['a filler that looks like nothing', '\u3164'],
    ['a word joiner', '\u2060'],
    ['a soft hyphen in a name', 'Ac\u00ADme'],
    ['an empty braille cell', '\u2800'],
    ['a lone joiner', '\u200C'],
    ['signs only', '***'],
    ['a tag character', 'Acme\u{E0041}'],
    ['a direction mark', 'Acme\u202E'],
    ['a second line', 'Acme\nNothing is recorded'],
    ['stacked marks', 'Acme' + '\u0301'.repeat(6)],
    ['marks stacked over joiners', 'Acme' + '\u0301\u200D'.repeat(3)],
    ['a placeholder', '{{fiduciaryName}}'],
    ['a section marker', '[[full]]'],
  ])('refuses %s', (_name, value) => {
    expect(fitsNotice(value)).toBe(false);
  });
});
