// Plays a practice recording back to the candidate, on this device (specs/m3b-candidate-experience.md B-6, B-22). It is decoded in
// memory: the page may make no address for it (CSP), and nothing of it is kept or sent.

export interface Playback {
  /** Stops the sound. Idempotent; `onEnd` is not called for it. */
  stop(): void;
}

/** Call it inside a click, or the browser stays silent. `onEnd(false)`: this browser could not play it. */
export const playSound = (sound: Blob, onEnd: (played: boolean) => void): Playback => {
  let over = false;
  let context: AudioContext | null = null;
  const release = () => {
    over = true;
    void context?.close().catch(() => undefined);
  };
  const end = (played: boolean) => {
    if (over) return;
    release();
    onEnd(played);
  };
  const play = async (player: AudioContext) => {
    const decoded = await player.decodeAudioData(await sound.arrayBuffer());
    if (over) return;
    const source = player.createBufferSource();
    source.buffer = decoded;
    source.connect(player.destination);
    source.onended = () => end(true);
    source.start();
  };
  try {
    context = new AudioContext();
    play(context).catch(() => end(false));
  } catch {
    queueMicrotask(() => end(false));
  }
  return {
    stop() {
      if (!over) release();
    },
  };
};
