import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PHRASES_V1 } from './phrases-v1.js';
import { wordsOf } from './words.js';

describe('wordsOf (A4-32)', () => {
  it.each([
    ['English', "I'm sorry, we'll refund Rs. 500.", 8],
    ['Hindi, with vowel signs and a nukta', 'मुझे खेद है, हम पैसे वापस कर देंगे।', 8],
    ['Hinglish', 'Aapka order kal tak aa jayega!', 6],
    ['digits, Hindi digits too', 'order 4512 और १२३', 4],
    ['nothing but signs', ' ... — ! ', 0],
    ['nothing', '', 0],
  ])('%s', (_name, text, count) => {
    expect(wordsOf(text)).toHaveLength(count);
  });
  it('the same word typed on two keyboards is one word', () => {
    expect(wordsOf('ज़रूर')).toEqual(wordsOf('ज़रूर'));
    expect(wordsOf('क्\u200dया')).toEqual(wordsOf('क्या'));
    expect(wordsOf('REFUND')).toEqual(['refund']);
  });
  it('property: joining the words with spaces gives the same words', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (text) => {
        const words = wordsOf(text);
        expect(wordsOf(words.join(' '))).toEqual(words);
      }),
      { numRuns: 500, seed: 32 },
    );
  });
});

describe('PHRASES_V1 (M4-24)', () => {
  it('is a list a person can read: 150 short phrases, none twice', () => {
    expect(PHRASES_V1).toHaveLength(150);
    const spelled = PHRASES_V1.map((p) => wordsOf(p).join(' '));
    expect(spelled.filter((p, i) => spelled.indexOf(p) !== i)).toEqual([]);
    for (const p of PHRASES_V1) {
      const n = wordsOf(p).length;
      expect(n >= 3 && n <= 14, p).toBe(true);
    }
  });
  it('names nobody: no address, number or company', () => {
    expect(PHRASES_V1.filter((p) => /[@0-9]|www|http/.test(p))).toEqual([]);
  });
});
