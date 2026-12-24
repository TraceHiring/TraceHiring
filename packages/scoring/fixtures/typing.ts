// Typing texts with counts worked out by hand (specs/m5-scoring.md §4.6). Synthetic. The Hindi text has no conjunct with a virama: whether
// such a cluster is one unit depends on the Unicode version of the runtime, so no expected number may rest on it.
import type { TypingBenchmark, TypingResult } from '@trace/shared/contracts/m5';

export interface TypingCase {
  name: string;
  passage: string;
  typed: string;
  activeMs: number;
  benchmark: TypingBenchmark;
  expected: Pick<TypingResult, 'correct' | 'wrong' | 'missing' | 'extra' | 'score'>;
}

/** 200 characters, all ASCII. */
export const ENGLISH_PASSAGE =
  'The parcel left our shop on Monday and will reach you on Friday. Please keep the box, because our driver ' +
  'takes it back for free. If you are not at home, he leaves a card with the number that you call.';
/** 56 graphemes, none with a virama. */
export const HINDI_PASSAGE =
  'मेरा घर नदी के पास है और मेरे भाई का घर शहर के बीच में है। हम रोज़ मिलते हैं।';

const benchmark = { floorWpm: 15, targetWpm: 35, minAccuracyPermille: 900 };
const first = (n: number): string => ENGLISH_PASSAGE.slice(0, n);
/** Every sixth character replaced by one that is not in the text. */
const everySixthWrong = (text: string): string =>
  [...text].map((c, i) => (i % 6 === 5 ? '#' : c)).join('');

export const TYPING_CASES: readonly TypingCase[] = [
  {
    name: 'worked example 1: 100 of 100 right in a minute, 20 words a minute',
    passage: ENGLISH_PASSAGE,
    typed: first(100),
    activeMs: 60_000,
    benchmark,
    expected: { correct: 100, wrong: 0, missing: 0, extra: 0, score: 25 },
  },
  {
    name: 'worked example 2: 150 right, 30 wrong in a minute',
    passage: ENGLISH_PASSAGE,
    typed: everySixthWrong(first(180)),
    activeMs: 60_000,
    benchmark,
    expected: { correct: 150, wrong: 30, missing: 0, extra: 0, score: 69 },
  },
  {
    name: 'nothing typed',
    passage: ENGLISH_PASSAGE,
    typed: '',
    activeMs: 60_000,
    benchmark,
    expected: { correct: 0, wrong: 0, missing: 0, extra: 0, score: 0 },
  },
  {
    name: 'the whole text at 40 words a minute: full points, and no more than that',
    passage: ENGLISH_PASSAGE,
    typed: ENGLISH_PASSAGE,
    activeMs: 60_000,
    benchmark,
    expected: { correct: 200, wrong: 0, missing: 0, extra: 0, score: 100 },
  },
  {
    // 175 right in 60 s = 35 words a minute, accuracy 175 / 200 = 875 per thousand: 100 x 0.875 / 0.9 = 97.2.
    name: 'the whole text and 25 characters after its end: they are extra',
    passage: first(175),
    typed: first(175) + '#'.repeat(25),
    activeMs: 60_000,
    benchmark,
    expected: { correct: 175, wrong: 0, missing: 0, extra: 25, score: 97 },
  },
  {
    // Ten characters skipped in the middle: 90 right = 18 words a minute, accuracy 90 / 100, just enough.
    name: 'a skipped piece is missing, and what follows is right again',
    passage: ENGLISH_PASSAGE,
    typed: first(40) + ENGLISH_PASSAGE.slice(50, 100),
    activeMs: 60_000,
    benchmark,
    expected: { correct: 90, wrong: 0, missing: 10, extra: 0, score: 15 },
  },
  {
    // One wrong vowel sign makes one syllable wrong, not half of one: 55 right = 11 words a minute.
    name: 'Hindi counts by syllable',
    passage: HINDI_PASSAGE,
    typed: HINDI_PASSAGE.replace('मेरा', 'मेरी'),
    activeMs: 60_000,
    benchmark: { floorWpm: 5, targetWpm: 15, minAccuracyPermille: 900 },
    expected: { correct: 55, wrong: 1, missing: 0, extra: 0, score: 60 },
  },
  {
    // The clock starts at 30 s: 50 right count as 20 words a minute, not as 60.
    name: 'ten seconds count as thirty',
    passage: ENGLISH_PASSAGE,
    typed: first(50),
    activeMs: 10_000,
    benchmark,
    expected: { correct: 50, wrong: 0, missing: 0, extra: 0, score: 25 },
  },
];
