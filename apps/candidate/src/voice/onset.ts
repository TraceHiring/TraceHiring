// Time to first speech (specs/m3b-candidate-experience.md B-16; plan §6), worked out on the device and reported as context
// only. A plain level threshold: it says when a sound began, never who spoke, how, or in what mood (rule 7). The sound is
// held in memory only until the first word is found or the recording ends.

const WINDOW_MS = 30;
const STEP_MS = 10;
/** The room before anyone speaks. */
const FLOOR_MS = 300;
const ABOVE_FLOOR_DB = 12;
const SUSTAINED_MS = 150;
/** Digital silence has no level at all; a real room is never quieter than this. */
const QUIETEST = 10 ** (-60 / 20);
/** Enough for speech, and small in memory: a decoder converts to this rate by itself. */
const DECODE_RATE = 16_000;
/** The recording never waits longer than this for its decoding. */
export const ONSET_WAIT_MS = 1_500;

const levelOf = (samples: Float32Array, from: number, to: number): number => {
  let sum = 0;
  for (let i = from; i < to; i += 1) sum += (samples[i] ?? 0) ** 2;
  return Math.sqrt(sum / Math.max(1, to - from));
};

/** Milliseconds from the start to the first sound that stands 12 dB above the room for 150 ms; null when there is none. */
export const onsetOf = (samples: Float32Array, rate: number): number | null => {
  const size = Math.round((rate * WINDOW_MS) / 1000);
  const step = Math.round((rate * STEP_MS) / 1000);
  const floorEnd = Math.min(samples.length, Math.round((rate * FLOOR_MS) / 1000));
  const threshold = Math.max(QUIETEST, levelOf(samples, 0, floorEnd)) * 10 ** (ABOVE_FLOOR_DB / 20);
  const needed = Math.ceil((SUSTAINED_MS - WINDOW_MS) / STEP_MS) + 1;
  let run = 0;
  for (let at = 0; at + size <= samples.length; at += step) {
    run = levelOf(samples, at, at + size) >= threshold ? run + 1 : 0;
    if (run === needed) return Math.round(((at - (needed - 1) * step) / rate) * 1000);
  }
  return null;
};

/** The first channel of a recording, or null when this browser cannot decode it. */
const decode = async (sound: Blob): Promise<{ samples: Float32Array; rate: number } | null> => {
  try {
    const context = new OfflineAudioContext(1, 1, DECODE_RATE);
    const decoded = await context.decodeAudioData(await sound.arrayBuffer());
    return { samples: decoded.getChannelData(0), rate: decoded.sampleRate };
  } catch {
    return null;
  }
};

export interface Onset {
  /** The next piece of the recording, in order. */
  add(piece: Blob): void;
  /** Null: silence, or a type this browser does not decode, or not in time. Nothing is held afterwards. */
  result(): Promise<number | null>;
}

/** Looks after the 1st, 2nd, 4th, 8th … piece, so most recordings are let go after their first seconds. */
export const createOnset = (): Onset => {
  let pieces: Blob[] = [];
  let count = 0;
  let found: number | null = null;
  let over = false;
  let looking: Promise<void> = Promise.resolve();
  const look = async () => {
    if (found !== null || over) return;
    const sound = await decode(new Blob(pieces));
    if (sound !== null) found = onsetOf(sound.samples, sound.rate);
    if (found !== null) pieces = [];
  };
  return {
    add(piece) {
      if (found !== null || over) return;
      pieces.push(piece);
      count += 1;
      if (Number.isInteger(Math.log2(count))) looking = looking.then(look);
    },
    async result() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ONSET_WAIT_MS);
      });
      await Promise.race([looking.then(look), limit]);
      clearTimeout(timer);
      over = true;
      pieces = [];
      return found;
    },
  };
};
