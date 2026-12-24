// What a word is (specs/m4-capture-integrity.md §4.4, ruling A4-32), exported as "@trace/shared/words": a run of letters, marks and
// digits. One function for the 40 words of the last question and the 60 of retyping and similarity. No `Intl.Segmenter`: browsers and
// workerd differ. The marks matter: without them a Hindi word would end at every vowel sign.
const WORD = /[\p{L}\p{M}\p{N}]+/gu;
/** Joiners that some Hindi keyboards put inside a word; they are never seen, so two people's same word must stay the same. */
const JOINERS = /[\u200c\u200d]/g;

/** The words of a text in order, in one spelling: composed and in lower case. */
export const wordsOf = (text: string): string[] =>
  text.replace(JOINERS, '').normalize('NFC').toLowerCase().match(WORD) ?? [];
