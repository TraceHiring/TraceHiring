// AT-M3b-16: time to first speech, from fixture sound (B-16, `energy-v1`). Context only; nothing here knows who speaks.
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOnset, ONSET_WAIT_MS, onsetOf } from './onset';

setFlagsFromString('--expose-gc');
const collectGarbage = runInNewContext('gc') as () => void;

const RATE = 16_000;
/** A room with a little noise in which a tone begins at `fromMs`. The noise is the same at every run. */
const sound = (
  ms: number,
  tones: { fromMs: number; toMs?: number; level?: number }[],
  noise = 0.002,
) => {
  const out = new Float32Array((RATE * ms) / 1000);
  let seed = 7;
  for (let i = 0; i < out.length; i += 1) {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    out[i] = (seed / 1_073_741_824 - 1) * noise;
    const at = (i / RATE) * 1000;
    for (const { fromMs, toMs = ms, level = 0.2 } of tones)
      if (at >= fromMs && at < toMs) out[i] = (out[i] ?? 0) + level * Math.sin(i * 0.17);
  }
  return out;
};

describe('onsetOf', () => {
  it.each([400, 1_234, 2_990])('finds speech that begins at %i ms, within 30 ms', (fromMs) => {
    const found = onsetOf(sound(4_000, [{ fromMs }]), RATE);
    expect(Math.abs((found ?? -1_000) - fromMs)).toBeLessThanOrEqual(30);
  });

  it('is null for a quiet room, for digital silence and for nothing at all', () => {
    expect(onsetOf(sound(4_000, []), RATE)).toBeNull();
    expect(onsetOf(new Float32Array(RATE), RATE)).toBeNull();
    expect(onsetOf(new Float32Array(0), RATE)).toBeNull();
  });

  it('a click of 80 ms is no speech, and does not hide what follows', () => {
    const click = { fromMs: 600, toMs: 680 };
    expect(onsetOf(sound(2_000, [click]), RATE)).toBeNull();
    const found = onsetOf(sound(3_000, [click, { fromMs: 1_500 }]), RATE);
    expect(Math.abs((found ?? 0) - 1_500)).toBeLessThanOrEqual(30);
  });

  it('a voice less than 12 dB above a loud room is not taken for speech', () => {
    expect(onsetOf(sound(2_000, [{ fromMs: 800, level: 0.05 }], 0.1), RATE)).toBeNull();
  });
});

describe('createOnset', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  /** A decoder that knows `ms` of sound for each byte it is given. */
  const decoder = (all: Float32Array, msPerByte = 1_000) => {
    const sizes: number[] = [];
    vi.stubGlobal(
      'OfflineAudioContext',
      class {
        async decodeAudioData(bytes: ArrayBuffer) {
          sizes.push(bytes.byteLength);
          const samples = all.subarray(0, (RATE * msPerByte * bytes.byteLength) / 1000);
          return { sampleRate: RATE, getChannelData: () => samples };
        }
      },
    );
    return sizes;
  };
  const second = () => new Blob([new Uint8Array(1)]);

  it('looks at the growing recording now and then, and lets it go once the first word is found', async () => {
    const sizes = decoder(sound(20_000, [{ fromMs: 2_500 }]));
    const onset = createOnset();
    for (let k = 0; k < 12; k += 1) {
      onset.add(second());
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    expect(Math.abs(((await onset.result()) ?? 0) - 2_500)).toBeLessThanOrEqual(30);
    expect(sizes).toEqual([1, 2, 4]); // not the 8th piece, and not at the end
  });

  it('looks once more at the end, so a late word counts', async () => {
    decoder(sound(20_000, [{ fromMs: 5_300 }]));
    const onset = createOnset();
    for (let k = 0; k < 7; k += 1) onset.add(second());
    expect(Math.abs(((await onset.result()) ?? 0) - 5_300)).toBeLessThanOrEqual(30);
  });

  it.each([
    ['the first word', 2_500, false],
    ['the end of a recording without one', 90_000, true],
  ])('lets go of the sound after %s', async (_when, fromMs, ends) => {
    const sizes = decoder(sound(20_000, [{ fromMs }]));
    const onset = createOnset();
    const held = (() => {
      const pieces = Array.from({ length: 5 }, second);
      for (const piece of pieces) onset.add(piece);
      return pieces.map((piece) => new WeakRef(piece));
    })();
    if (ends) await onset.result();
    for (let k = 0; k < 20 && held.some((ref) => ref.deref() !== undefined); k += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      collectGarbage();
    }
    expect(held.filter((ref) => ref.deref() !== undefined)).toEqual([]);
    // And takes no more of it.
    const looks = sizes.length;
    onset.add(second());
    await onset.result();
    expect(sizes).toHaveLength(looks);
  });

  it('is null where the browser cannot decode, has no decoder, or takes too long', async () => {
    vi.stubGlobal(
      'OfflineAudioContext',
      class {
        decodeAudioData = () => Promise.reject(new Error('EncodingError'));
      },
    );
    const refused = createOnset();
    refused.add(second());
    expect(await refused.result()).toBeNull();
    vi.unstubAllGlobals();
    const none = createOnset();
    none.add(second());
    expect(await none.result()).toBeNull();
    vi.stubGlobal(
      'OfflineAudioContext',
      class {
        decodeAudioData = () => new Promise(() => undefined);
      },
    );
    vi.useFakeTimers();
    const slow = createOnset();
    slow.add(second());
    const result = slow.result();
    await vi.advanceTimersByTimeAsync(ONSET_WAIT_MS);
    expect(await result).toBeNull();
  });
});
