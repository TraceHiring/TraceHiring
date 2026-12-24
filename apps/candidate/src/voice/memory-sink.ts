// Where a practice recording goes (specs/m3b-candidate-experience.md B-2, B-6, SEC-13): the memory of this page, to be played
// back, and nowhere else. It stores nothing and sends nothing.
import type { VoiceProgress, VoiceSink } from './sink';

export interface MemorySink extends VoiceSink {
  /** The recording so far, or null when there is none. */
  sound(): Blob | null;
}

export const createMemorySink = (): MemorySink => {
  let pieces: Blob[] = [];
  const listeners = new Set<(progress: VoiceProgress) => void>();
  const told = () => {
    for (const listener of listeners) listener({ recorded: pieces.length, safe: pieces.length });
  };
  return {
    begin() {
      pieces = [];
      told();
    },
    chunk(_index, blob) {
      pieces.push(blob);
      told();
    },
    finish: async () => undefined,
    fail: () => undefined,
    onProgress(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      pieces = [];
      listeners.clear();
    },
    sound: () => (pieces.length === 0 ? null : new Blob(pieces, { type: pieces[0]?.type ?? '' })),
  };
};
