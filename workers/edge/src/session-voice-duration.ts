// How long a recording is, read from its container (specs/m3b-candidate-experience.md B-17 b, B-19): the first bytes of each
// accepted type, and the time its packets cover. Nothing is decoded. The bytes are the candidate's, so every read is bounded,
// a cut-off file is read as far as it goes, and what cannot be read is null (`durationUnverified`), never an error. Pure.
import type { VoiceMime } from '@trace/shared/voice-policy';

type Container = 'webm' | 'ogg' | 'mp4';
const containerOf = (mime: VoiceMime): Container =>
  mime.startsWith('audio/webm') ? 'webm' : mime.startsWith('audio/ogg') ? 'ogg' : 'mp4';

const SIGNATURE: Readonly<Record<Container, { at: number; bytes: readonly number[] }>> = {
  webm: { at: 0, bytes: [0x1a, 0x45, 0xdf, 0xa3] },
  ogg: { at: 0, bytes: [0x4f, 0x67, 0x67, 0x53] }, // OggS
  mp4: { at: 4, bytes: [0x66, 0x74, 0x79, 0x70] }, // ftyp
};
/** Whether a first chunk begins as its declared type does. */
export const hasSignature = (mime: VoiceMime, chunk: Uint8Array): boolean => {
  const { at, bytes } = SIGNATURE[containerOf(mime)];
  return bytes.every((byte, i) => chunk[at + i] === byte);
};

/** An unsigned big-endian number of up to 7 bytes, or null past the end. */
const uint = (b: Uint8Array, at: number, length: number): number | null => {
  if (at + length > b.length || length > 7) return null;
  let value = 0;
  for (let i = 0; i < length; i += 1) value = value * 256 + (b[at + i] ?? 0);
  return value;
};

// ---- WebM (EBML): cluster times plus each block's own -----------------------------------------------------------------

const EBML = {
  segment: 0x18538067,
  info: 0x1549a966,
  cluster: 0x1f43b675,
  blockGroup: 0xa0,
  timecodeScale: 0x2ad7b1,
  timecode: 0xe7,
  simpleBlock: 0xa3,
  block: 0xa1,
} as const;
const OPENED: ReadonlySet<number> = new Set([
  EBML.segment,
  EBML.info,
  EBML.cluster,
  EBML.blockGroup,
]);

/** The length of the variable-size number at `at`, or 0. */
const vintLength = (b: Uint8Array, at: number): number => {
  const first = b[at] ?? 0;
  for (let n = 1; n <= 8; n += 1) if ((first & (0x100 >> n)) !== 0) return n;
  return 0;
};

const webmMs = (b: Uint8Array): number | null => {
  let scale = 1_000_000;
  let cluster = 0;
  let first: number | null = null;
  let last = 0;
  let step = 0;
  let at = 0;
  while (at < b.length) {
    const idLength = vintLength(b, at);
    const id = idLength === 0 || idLength > 4 ? null : uint(b, at, idLength);
    const sizeAt = at + idLength;
    const sizeLength = vintLength(b, sizeAt);
    if (id === null || sizeLength === 0) break;
    // An element that is opened is simply read on into, so an unknown size (a live recording's) needs no care.
    at = sizeAt + sizeLength;
    if (OPENED.has(id)) continue;
    const raw = uint(b, sizeAt, Math.min(sizeLength, 7));
    if (raw === null || sizeLength > 7) break;
    const size = raw - (0x80 >> (sizeLength - 1)) * 256 ** (sizeLength - 1);
    if (id === EBML.timecodeScale) scale = uint(b, at, size) ?? scale;
    if (id === EBML.timecode) cluster = uint(b, at, size) ?? cluster;
    if (id === EBML.simpleBlock || id === EBML.block) {
      const relative = uint(b, at + vintLength(b, at), 2);
      if (relative !== null) {
        const time = cluster + (relative >= 0x8000 ? relative - 0x10000 : relative);
        if (first === null) first = time;
        else if (time > last) step = time - last;
        last = Math.max(last, time);
      }
    }
    at += size;
  }
  // The last packet lasts about as long as the one before it.
  return first === null ? null : ((last - first + step) * scale) / 1_000_000;
};

// ---- Ogg Opus: the last page's granule position, at 48 kHz --------------------------------------------------------------

const oggMs = (b: Uint8Array): number | null => {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let skip = 0;
  let end: number | null = null;
  let at = 0;
  while (at + 27 <= b.length && hasSignature('audio/ogg;codecs=opus', b.subarray(at))) {
    const segments = b[at + 26] ?? 0;
    const body = at + 27 + segments;
    let length = 0;
    for (let i = 0; i < segments; i += 1) length += b[at + 27 + i] ?? 0;
    // OpusHead: the samples to drop at the start.
    if (at === 0 && body + 12 <= b.length) skip = view.getUint16(body + 10, true);
    const granule = view.getBigInt64(at + 6, true);
    if (granule > 0n) end = Math.max(end ?? 0, Number(granule));
    at = body + length;
  }
  return end === null ? null : (end - skip) / 48;
};

// ---- Fragmented MP4: each fragment's start and its samples' durations -----------------------------------------------------

interface Box {
  type: string;
  from: number;
  to: number;
}
function* boxes(b: Uint8Array, from: number, to: number): Generator<Box> {
  let at = from;
  while (at + 8 <= to) {
    const short = uint(b, at, 4) ?? 0;
    const type = String.fromCharCode(...b.subarray(at + 4, at + 8));
    const large = short === 1 ? (uint(b, at + 9, 7) ?? 0) : 0;
    const size = short === 1 ? large : short === 0 ? to - at : short;
    if (size < 8) return;
    const head = short === 1 ? 16 : 8;
    yield { type, from: at + head, to: Math.min(at + size, to) };
    at += size;
  }
}
const inside = (b: Uint8Array, box: Box | undefined, type: string): Box | undefined => {
  if (box === undefined) return undefined;
  for (const child of boxes(b, box.from, box.to)) if (child.type === type) return child;
  return undefined;
};

const mp4Ms = (b: Uint8Array): number | null => {
  let scale: number | null = null;
  let usual = 0;
  let start: number | null = null;
  let end = 0;
  for (const top of boxes(b, 0, b.length)) {
    if (top.type === 'moov') {
      const media = inside(b, inside(b, top, 'trak'), 'mdia');
      const header = inside(b, media, 'mdhd');
      if (header !== undefined) scale = uint(b, header.from + (b[header.from] === 1 ? 20 : 12), 4);
      const defaults = inside(b, inside(b, top, 'mvex'), 'trex');
      if (defaults !== undefined) usual = uint(b, defaults.from + 12, 4) ?? 0;
    }
    if (top.type !== 'moof') continue;
    const track = inside(b, top, 'traf');
    const time = inside(b, track, 'tfdt');
    if (track === undefined || time === undefined) continue;
    const base = b[time.from] === 1 ? uint(b, time.from + 5, 7) : uint(b, time.from + 4, 4);
    if (base === null) continue;
    let each = usual;
    const header = inside(b, track, 'tfhd');
    if (header !== undefined) {
      const flags = uint(b, header.from + 1, 3) ?? 0;
      const at = header.from + 8 + ((flags & 0x1) !== 0 ? 8 : 0) + ((flags & 0x2) !== 0 ? 4 : 0);
      if ((flags & 0x8) !== 0) each = uint(b, at, 4) ?? each;
    }
    let length = 0;
    for (const run of boxes(b, track.from, track.to)) {
      if (run.type !== 'trun') continue;
      const flags = uint(b, run.from + 1, 3) ?? 0;
      const samples = uint(b, run.from + 4, 4) ?? 0;
      if ((flags & 0x100) === 0) {
        length += samples * each;
        continue;
      }
      let at = run.from + 8 + ((flags & 0x1) !== 0 ? 4 : 0) + ((flags & 0x4) !== 0 ? 4 : 0);
      const row = 4 * [0x100, 0x200, 0x400, 0x800].filter((bit) => (flags & bit) !== 0).length;
      for (let i = 0; i < samples && at + 4 <= run.to; i += 1, at += row) {
        length += uint(b, at, 4) ?? 0;
      }
    }
    if (start === null) start = base;
    end = Math.max(end, base + length);
  }
  if (scale === null || scale === 0 || start === null) return null;
  return ((end - start) * 1000) / scale;
};

const DAY_MS = 86_400_000;
/** The recording's length in whole ms, or null when its container does not tell. */
export const durationOf = (mime: VoiceMime, bytes: Uint8Array): number | null => {
  let ms: number | null;
  try {
    ms = { webm: webmMs, ogg: oggMs, mp4: mp4Ms }[containerOf(mime)](bytes);
  } catch {
    return null;
  }
  return ms === null || !Number.isFinite(ms) || ms < 0 || ms > DAY_MS ? null : Math.round(ms);
};
