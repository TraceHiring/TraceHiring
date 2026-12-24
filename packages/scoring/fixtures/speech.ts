// Word times of synthetic speech (specs/m5-scoring.md §4.5): what a transcript would give the speaking level. No sound, no words of a
// person. Each case says how it was made, so its speed and pauses can be worked out without the code under test.

export interface SpeechCase {
  name: string;
  words: readonly { startMs: number; endMs: number; confPermille: number }[];
  /** From the first word's start to the last word's end. */
  spanMs: number;
  /** All silence between two words. */
  silenceMs: number;
  wordCount: number;
}

/** `count` words of `wordMs` with `gapMs` between them, and `pauseMs` instead after every `runLength`-th word. */
const speech = (
  name: string,
  count: number,
  wordMs: number,
  gapMs: number,
  runLength: number,
  pauseMs: number,
): SpeechCase => {
  const words: { startMs: number; endMs: number; confPermille: number }[] = [];
  let at = 0;
  let silenceMs = 0;
  for (let i = 0; i < count; i += 1) {
    words.push({ startMs: at, endMs: at + wordMs, confPermille: 900 });
    const gap = (i + 1) % runLength === 0 ? pauseMs : gapMs;
    if (i < count - 1) silenceMs += gap;
    at += wordMs + gap;
  }
  return { name, words, spanMs: count * wordMs + silenceMs, silenceMs, wordCount: count };
};

export const SPEECH_CASES: readonly SpeechCase[] = [
  // 150 words in 59.3 s: about 152 words a minute, few pauses, runs of 15 words.
  speech('fluent', 150, 340, 30, 15, 450),
  // 80 words in 63.8 s: about 75 a minute, a pause after every fifth word.
  speech('slow with many pauses', 80, 450, 200, 5, 1000),
  // 40 words in 69.5 s: single words between long pauses.
  speech('word by word', 40, 500, 1270, 1, 1270),
  // 60 words in 24.3 s: below the 30 s that a level needs, however fluent.
  speech('fluent and too short', 60, 350, 45, 15, 250),
];
