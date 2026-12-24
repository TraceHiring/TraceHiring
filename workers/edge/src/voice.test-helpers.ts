// Synthetic recordings for the voice tests: containers with the right boxes and times, and no sound in them. `webm`, `ogg` and
// `mp4` build a whole file; `cut` splits one into chunks as MediaRecorder's timeslice does.
const flat = (...parts: (number | readonly number[] | Uint8Array)[]): number[] =>
  parts.flatMap((p) => (typeof p === 'number' ? [p] : [...p]));
const be = (value: number, length: number): number[] =>
  Array.from({ length }, (_, i) => Math.floor(value / 256 ** (length - 1 - i)) % 256);
const le = (value: number, length: number): number[] => be(value, length).reverse();
const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
/** Deterministic filler: no two recordings of different `seed` share a chunk. */
const filler = (length: number, seed: number): number[] =>
  Array.from({ length }, (_, i) => (i * 31 + seed * 17 + (i >> 8)) & 0xff);

const el = (id: number[], body: number[]): number[] =>
  flat(id, 0x40 | (body.length >> 8), body.length & 0xff, body);
const UNKNOWN = [0x01, ...Array.from({ length: 7 }, () => 0xff)];

/** `seconds` of a live WebM: one block per 100 ms, a cluster per second, sizes unknown as Chrome writes them. */
export const webm = (seconds: number, seed = 1, blockBytes = 40): Uint8Array => {
  const out = flat(
    el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], ascii('webm'))),
    [0x18, 0x53, 0x80, 0x67],
    UNKNOWN,
    el([0x15, 0x49, 0xa9, 0x66], el([0x2a, 0xd7, 0xb1], be(1_000_000, 3))),
  );
  for (let s = 0; s < seconds; s += 1) {
    out.push(0x1f, 0x43, 0xb6, 0x75, ...UNKNOWN, ...el([0xe7], be(s * 1000, 4)));
    for (let k = 0; k < 10; k += 1) {
      out.push(
        ...el([0xa3], flat(0x81, be(k * 100, 2), 0x80, filler(blockBytes, seed + s * 10 + k))),
      );
    }
  }
  return new Uint8Array(out);
};

/** `seconds` of Ogg Opus: a head page with 312 samples to skip, then a page a second. */
export const ogg = (seconds: number, seed = 1): Uint8Array => {
  const page = (granule: number, body: number[]) =>
    flat(ascii('OggS'), 0, 0, le(granule, 8), le(7, 4), le(0, 4), le(0, 4), 1, body.length, body);
  const out = page(0, flat(ascii('OpusHead'), 1, 1, le(312, 2), le(48_000, 4), 0, 0, 0));
  for (let s = 1; s <= seconds; s += 1) out.push(...page(s * 48_000 + 312, filler(200, seed + s)));
  return new Uint8Array(out);
};

/** `seconds` of fragmented MP4 at 44,100 Hz: a fragment a second, its samples' durations given one by one or by default. */
export const mp4 = (seconds: number, seed = 1, own = true): Uint8Array => {
  const box = (type: string, ...body: (number | readonly number[])[]) => {
    const inner = flat(...body);
    return flat(be(inner.length + 8, 4), ascii(type), inner);
  };
  const mdhd = box('mdhd', be(0, 4), be(0, 8), be(44_100, 4), be(0, 8));
  const trex = box('trex', be(0, 4), be(1, 4), be(1, 4), be(4_410, 4), be(0, 8));
  const out = flat(
    box('ftyp', ascii('iso5'), be(0, 4)),
    box('moov', box('trak', box('mdia', mdhd)), box('mvex', trex)),
  );
  for (let s = 0; s < seconds; s += 1) {
    const samples = Array.from({ length: 10 }, () => be(4_410, 4)).flat();
    const trun = own
      ? box('trun', [0, 0, 0x01, 0x01], be(10, 4), be(0, 4), samples)
      : box('trun', be(0, 4), be(10, 4));
    const tfdt = box('tfdt', [1, 0, 0, 0], be(s * 44_100, 8));
    out.push(...box('moof', box('traf', box('tfhd', be(0, 4), be(1, 4)), tfdt, trun)));
    out.push(...box('mdat', filler(120, seed + s)));
  }
  return new Uint8Array(out);
};

/** The recording in `n` chunks. */
export const cut = (bytes: Uint8Array, n: number): Uint8Array[] => {
  const size = Math.ceil(bytes.length / n);
  return Array.from({ length: n }, (_, i) => bytes.slice(i * size, (i + 1) * size));
};
