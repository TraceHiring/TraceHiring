// The other forms a recording's container may take (specs/m3b-candidate-experience.md B-19): boxes with a 64-bit size or none,
// times of either width, a fragment's own default duration, optional fields before the ones that are read, a file cut off in
// the middle of a block. A length read from the wrong place would call an honest answer over-long. ISO/IEC 14496-12 §8.8.
// Found by the coverage list (M3A-REV-10). Synthetic containers only.
import { describe, expect, it } from 'vitest';
import { durationOf } from './session-voice-duration.js';
import { ogg, webm } from './voice.test-helpers.js';

type Bytes = readonly number[];
const be = (value: number, length: number): number[] =>
  Array.from({ length }, (_, i) => Math.floor(value / 256 ** (length - 1 - i)) % 256);
const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
/** `size`: how the box says how long it is. `large`: in 64 bits; `open`: it does not (0: up to the end of what holds it). */
const box = (type: string, body: Bytes, size: 'short' | 'large' | 'open' = 'short'): number[] => {
  if (size === 'large') return [...be(1, 4), ...ascii(type), ...be(body.length + 16, 8), ...body];
  return [...be(size === 'open' ? 0 : body.length + 8, 4), ...ascii(type), ...body];
};
const SCALE = 1_000;
/** A header box's version and flags. */
const head = (version: number, flags: number): number[] => [version, ...be(flags, 3)];

interface Forms {
  size?: 'large' | 'open';
  /** The media header's version: 1 has 64-bit times before the scale. */
  mdhd?: 0 | 1;
  /** The movie's default duration of a sample; null: no such box. */
  trex?: number | null;
  tfdt?: 0 | 1;
  /** The fragment header: its flags and the fields they promise. */
  tfhd?: [flags: number, fields: Bytes] | null;
  /** The sample run: its flags, the fields before the rows, and the rows. */
  trun?: [flags: number, before: Bytes, rows: Bytes];
}
/** Two fragments of 5 samples each, at a scale of 1,000 a second. */
const mp4 = ({ size, mdhd = 0, trex = 100, tfdt = 1, tfhd = [0, []], trun }: Forms = {}) => {
  const [runFlags, before, rows] = trun ?? [0, [], []];
  const times = mdhd === 1 ? be(0, 16) : be(0, 8);
  const media = box(
    'mdia',
    box('mdhd', [...head(mdhd, 0), ...times, ...be(SCALE, 4), ...be(0, 8)]),
  );
  const usual = [...head(0, 0), ...be(1, 4), ...be(1, 4), ...be(trex ?? 0, 4), ...be(0, 8)];
  const out = [
    ...box('ftyp', [...ascii('iso5'), ...be(0, 4)]),
    ...box('moov', [
      ...box('trak', media),
      ...(trex === null ? [] : box('mvex', box('trex', usual))),
    ]),
  ];
  for (const start of [0, 500]) {
    const base = [...head(tfdt, 0), ...be(start, tfdt === 1 ? 8 : 4)];
    const track = [
      ...(tfhd === null ? [] : box('tfhd', [...head(0, tfhd[0]), ...be(1, 4), ...tfhd[1]])),
      ...box('tfdt', base),
      ...box('trun', [...head(0, runFlags), ...be(5, 4), ...before, ...rows]),
    ];
    const last = start > 0;
    out.push(...box('moof', box('traf', track), size === 'open' && !last ? 'short' : size));
    if (!last || size !== 'open')
      out.push(...box('mdat', be(0, 40), size === 'open' ? 'short' : size));
  }
  return new Uint8Array(out);
};
const lengthOf = (forms: Forms) => durationOf('audio/mp4', mp4(forms));
const five = (row: Bytes): number[] => Array.from({ length: 5 }, () => row).flat();

describe('fragmented MP4: 1,000 ms, whatever its form', () => {
  it.each<[string, Forms]>([
    ['the plain one', {}],
    ['64-bit box sizes', { size: 'large' }],
    ['a last box without a size', { size: 'open' }],
    ['a media header with 64-bit times', { mdhd: 1 }],
    ['fragment times of 32 bits', { tfdt: 0 }],
    ['no fragment header', { tfhd: null }],
    ['a fragment’s own default', { trex: 7, tfhd: [0x8, be(100, 4)] }],
    ['… after its base offset', { trex: 7, tfhd: [0x9, [...be(9, 8), ...be(100, 4)]] }],
    ['… after its sample description', { trex: 7, tfhd: [0xa, [...be(9, 4), ...be(100, 4)]] }],
    [
      '… after both, in a movie without a default',
      { trex: null, tfhd: [0xb, [...be(9, 12), ...be(100, 4)]] },
    ],
    ['durations one by one', { trex: 7, trun: [0x100, [], five(be(100, 4))] }],
    ['… after the data offset', { trex: 7, trun: [0x101, be(9, 4), five(be(100, 4))] }],
    ['… after the first sample’s flags', { trex: 7, trun: [0x104, be(9, 4), five(be(100, 4))] }],
    [
      '… each with its size, flags and time offset',
      { trex: 7, trun: [0xf05, be(9, 8), five([...be(100, 4), ...be(9, 12)])] },
    ],
  ])('%s', (_form, forms) => {
    expect(lengthOf(forms)).toBe(1_000);
  });

  it('a fragment’s default that is cut off, or no default at all, adds nothing', () => {
    // Only the start of the last fragment is known then.
    expect(lengthOf({ trex: null })).toBe(500);
    const whole = mp4({ trex: 0, tfhd: null });
    expect(durationOf('audio/mp4', whole)).toBe(500);
  });

  it('a fragment whose time is cut off is not counted', () => {
    const whole = mp4();
    // Without the sound after it (48 bytes), its samples (16) and the last 6 bytes of its time.
    const at = whole.length - 48 - 16 - 6;
    expect(durationOf('audio/mp4', whole.slice(0, at))).toBe(500);
  });
});

describe('WebM', () => {
  it('cut off inside the head of a block: the blocks before it count', () => {
    const whole = webm(2);
    // The last block: its id, two bytes of size, then the track, two bytes of time, flags and 40 bytes of sound.
    const last = whole.length - 44;
    expect(durationOf('audio/webm;codecs=opus', whole)).toBe(2_000);
    expect(durationOf('audio/webm;codecs=opus', whole.slice(0, last + 1))).toBe(1_900);
  });
});

describe('a file that was cut off, at every byte', () => {
  const files: [string, Parameters<typeof durationOf>[0], Uint8Array][] = [
    ['WebM', 'audio/webm;codecs=opus', webm(2)],
    ['Ogg', 'audio/ogg;codecs=opus', ogg(2)],
    ['MP4', 'audio/mp4', mp4()],
    ['MP4 with 64-bit sizes', 'audio/mp4', mp4({ size: 'large', tfhd: [0x8, be(100, 4)] })],
    [
      'MP4 with its durations one by one',
      'audio/mp4',
      mp4({ trun: [0x100, [], five(be(100, 4))] }),
    ],
  ];
  it.each(files)(
    '%s: never longer than the whole, and never shorter for one byte more',
    (_n, mime, whole) => {
      const full = durationOf(mime, whole);
      expect(full).toBeGreaterThanOrEqual(1_000);
      let before = -1;
      for (let end = 0; end <= whole.length; end += 1) {
        const ms = durationOf(mime, whole.slice(0, end)) ?? -1;
        expect(ms, `cut at ${String(end)}`).toBeGreaterThanOrEqual(before);
        before = ms;
      }
      expect(before).toBe(full);
    },
  );

  it('a movie without its media header tells no time', () => {
    const track = [...box('tfdt', [...head(1, 0), ...be(0, 8)]), ...box('trun', be(0, 8))];
    const file = [
      ...box('ftyp', [...ascii('iso5'), ...be(0, 4)]),
      ...box('moov', box('trak', box('mdia', []))),
      ...box('moof', box('traf', track)),
    ];
    expect(durationOf('audio/mp4', new Uint8Array(file))).toBeNull();
  });
});
