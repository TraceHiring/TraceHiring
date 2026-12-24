// What leaves CI of a local E2E run (D1-SEC-3 (d), A-D1-14): scripts/e2e-local.mjs --ci copies its reports to CHECKED_DIR,
// and the job uploads that folder only (scripts/check-workflows.mjs pins it). A file is copied when this module read it and
// found none of the run's secret values in it. A crash, a file that cannot be read and a file that begins like a packing
// this module cannot open (UNREADABLE) all mean "not uploaded". The price: a run that GitHub kills (the time limit of the
// job, a cancelled run) leaves no artifact.
//
// Looked at: the bytes of every file whatever its type, its path, and what is inside a zip (the html report keeps its data
// as a base64 zip in index.html; a trace is a zip). A value is found
//  - as it is; a hex value in either case, a base64 value also in the alphabet of URLs;
//  - with its special characters escaped the way JSON, a URL or HTML does it, at any depth;
//  - in base64, in base64 of base64, and in hex;
//  - each of these also cut by terminal colours or line breaks, and in UTF-16.
// NOT looked at: what a video or a picture shows (they are copied and counted); a value that is cut short or changed in any
// other way (encrypted, reversed, three times base64); data that is packed inside a file which does not begin like a packed
// one (a PDF, a font), or in a packing without a mark (brotli); and values that are not in the list (here: a session token,
// a TOTP secret, a candidate link).
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';

/** The only folder a local-stack job uploads. */
export const CHECKED_DIR = 'e2e/checked-reports';
/** What e2e/playwright.config.ts writes: the html report, and the results with the run's own logs and records. */
export const REPORT_DIRS = Object.freeze(['e2e/playwright-report', 'e2e/test-results']);
/** The page of the html report; its data must be readable, or the check would see nothing of it. */
const REPORT_PAGE = 'e2e/playwright-report/index.html';
/** Files that show something no search of their bytes can see. */
const MEDIA = /\.(?:webm|mp4|png|jpe?g|gif|webp)$/i;
/** A shorter value would be found in ordinary text; no secret of a run is that short. */
const MIN_LENGTH = 8;
/** A trace in a report in an artifact is 3; more is refused. */
const MAX_DEPTH = 4;
/** One unpacked entry; a string cannot be much longer than this either. */
const MAX_ENTRY_BYTES = 500 * 1024 * 1024;

/** A colour code of a terminal, as it is or escaped in JSON: an assertion's message marks single characters with them. */
const COLOUR = new RegExp(String.raw`(?:\x1b|\\+u001[bB]|\\+x1[bB])\[[0-9;]*m`, 'g');
const HTML_NAMES = { '"': 'quot', '&': 'amp', '<': 'lt', '>': 'gt', "'": 'apos' };

/** The two characters in which base64 for URLs differs. */
const URL_TWIN = { '+': '-', '/': '_' };

/** A pattern for one character of a value, plain or escaped (JSON, URL, HTML). A letter or digit is never escaped. */
function anyForm(c) {
  if (/[A-Za-z0-9]/.test(c)) return c;
  const code = c.charCodeAt(0);
  const hex = code
    .toString(16)
    .padStart(2, '0')
    .replace(/[a-f]/g, (x) => `[${x}${x.toUpperCase()}]`);
  const named = Object.hasOwn(HTML_NAMES, c) ? `|&(?:amp;)*${HTML_NAMES[c]};` : '';
  const twin = Object.hasOwn(URL_TWIN, c) ? `|${URL_TWIN[c]}` : '';
  const plain = c.replace(/[\\^$.*+?()[\]{}|/-]/, '\\$&');
  return String.raw`(?:\\*${plain}|\\+u00${hex}|%(?:25)*${hex}|&(?:amp;)*#(?:0*${code}|[xX]0*${hex});${named}${twin})`;
}

const patternOf = (text) => [...text].map(anyForm).join('');
/** The same for text in hex, which has no case. */
const hexPattern = (hex) => hex.replace(/[a-f]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);

/** The base64 text that `value` gives inside a longer text: it depends on where in a group of three bytes it begins. */
function base64Forms(value) {
  return [0, 1, 2].map((shift) => {
    const bytes = Buffer.concat([Buffer.alloc(shift), Buffer.from(value)]);
    // The characters that also hold bits of what stands before or behind the value are left out.
    const from = Math.ceil((shift * 8) / 6);
    return bytes.toString('base64').slice(from, Math.floor((bytes.length * 8) / 6));
  });
}

/** One pattern for every form of a value that the header names. */
function valuePattern(value) {
  const once = base64Forms(value);
  // The second time the two alphabets give different bytes.
  const inner = new Set(
    once.flatMap((text) => [text, text.replaceAll('+', '-').replaceAll('/', '_')]),
  );
  return [
    /^[0-9a-f]+$/i.test(value) ? hexPattern(value) : patternOf(value),
    hexPattern(Buffer.from(value).toString('hex')),
    ...once.map(patternOf),
    ...[...inner].flatMap(base64Forms).map(patternOf),
  ].join('|');
}

/** Line breaks, as they are or escaped in JSON, other white space, and the zero bytes of UTF-16. */
const BREAKS = new RegExp(String.raw`[\0\s]+|\\+[rn]`, 'g');

/**
 * A function that returns the names of the secrets (`{ name, value }`) that a text holds. An error names the secret only.
 * @returns {(text: string) => Set<string>}
 */
export function secretFinder(secrets) {
  const patterns = secrets.map(({ name, value }) => {
    if (typeof value !== 'string' || value.length < MIN_LENGTH) {
      throw new Error(`the value of ${name} is missing or too short to look for`);
    }
    return { name, re: new RegExp(valuePattern(value)) };
  });
  return (text) => {
    const clear = text.replace(COLOUR, '');
    const joined = clear.replace(BREAKS, '');
    return new Set(
      patterns.filter(({ re }) => re.test(clear) || re.test(joined)).map(({ name }) => name),
    );
  };
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;

/** Where the end record of a zip begins: it closes the file, with a comment of the length it names. -1: not a zip. */
function endRecord(b) {
  for (let at = b.length - 22; at >= Math.max(0, b.length - 22 - 0xffff); at -= 1) {
    if (b.readUInt32LE(at) === END && at + 22 + b.readUInt16LE(at + 20) === b.length) return at;
  }
  return -1;
}
/** A file that begins like a zip, or ends like one behind something else. */
const isZip = (b) => (b.length >= 4 && b.readUInt32LE(0) === LOCAL) || endRecord(b) >= 0;

/** How the packings begin that this module cannot open: such a file is never copied. */
const UNREADABLE = [
  '1f8b', // gzip
  '1f9d', // compress
  '1fa0',
  '7801', // zlib
  '785e',
  '789c',
  '78da',
  '28b52ffd', // zstd
  '04224d18', // lz4
  'fd377a585a00', // xz
  '425a68', // bzip2
  '377abcaf271c', // 7z
  '526172211a07', // rar
  '4d534346', // cab
].map((hex) => Buffer.from(hex, 'hex'));
const isUnreadable = (b) =>
  UNREADABLE.some((start) => b.subarray(0, start.length).equals(start)) ||
  b.toString('latin1', 257, 262) === 'ustar'; // tar

/** The entries of a zip, unpacked. Throws on everything it does not know: encryption, another packing, zip64, damage. */
function unzip(b) {
  const end = endRecord(b);
  if (end < 0) throw new Error('a zip without its directory');
  const count = b.readUInt16LE(end + 10);
  const entries = [];
  let at = b.readUInt32LE(end + 16);
  for (let i = 0; i < count; i += 1) {
    const method = b.readUInt16LE(at + 10);
    const encrypted = (b.readUInt16LE(at + 8) & 1) === 1;
    const local = b.readUInt32LE(at + 42);
    if (b.readUInt32LE(at) !== CENTRAL || b.readUInt32LE(local) !== LOCAL) {
      throw new Error('a damaged zip');
    }
    if (encrypted || (method !== 0 && method !== 8)) throw new Error('an unknown kind of zip');
    const packed = b.readUInt32LE(at + 20);
    const size = b.readUInt32LE(at + 24);
    const nameEnd = at + 46 + b.readUInt16LE(at + 28);
    const from = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const raw = b.subarray(from, from + packed);
    const data = method === 8 ? inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES }) : raw;
    if (data.length !== size) throw new Error('a damaged zip');
    entries.push({ name: b.toString('latin1', at + 46, nameEnd), data });
    at = nameEnd + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return entries;
}

/** The zips a text carries as `data:application/zip;base64,…`. */
const packedZips = (text) =>
  [...text.matchAll(/data:application\/zip;base64,([A-Za-z0-9+/]+={0,2})/g)].map((m) =>
    Buffer.from(m[1], 'base64'),
  );

/** The names of the secrets that these bytes hold, also inside a zip in them. Throws when a part cannot be read. */
export function secretsIn(bytes, find, depth = 0) {
  if (depth > MAX_DEPTH) throw new Error('packed too deep');
  if (isUnreadable(bytes)) throw new Error('an unknown packing');
  const text = bytes.toString('latin1');
  const found = find(text);
  const inner = packedZips(text);
  // What says that it is a zip must open as one.
  if (inner.some((z) => !isZip(z))) throw new Error('a damaged zip');
  if (isZip(bytes)) {
    for (const { name, data } of unzip(bytes)) {
      for (const secret of find(name)) found.add(secret);
      inner.push(data);
    }
  }
  for (const part of inner) for (const name of secretsIn(part, find, depth + 1)) found.add(name);
  return found;
}

/** Does the page of the html report carry its data the way this module reads it? */
const hasReportData = (bytes) =>
  packedZips(bytes.toString('latin1')).some((z) => unzip(z).some((e) => e.name === 'report.json'));

/** The files under `rel` (a file or a folder), as paths from `root`; a link or the like is returned as well. */
function filesUnder(root, rel) {
  const abs = path.join(root, ...rel.split('/'));
  if (!existsSync(abs)) return [];
  if (!lstatSync(abs).isDirectory()) return [rel];
  return readdirSync(abs).flatMap((name) => filesUnder(root, `${rel}/${name}`));
}

/**
 * Copies each file under `from` (paths from `root`, below e2e/) to CHECKED_DIR, unless it holds a value of `secrets` or
 * cannot be checked. The bytes that were checked are the bytes that are written. `problems` says what stayed out: a path
 * and the name of a secret, never a value. `unseen` counts the videos and pictures among the copies.
 * @param {{ root: string, from: readonly string[], secrets: { name: string, value: string }[] }} options
 * @returns {{ problems: string[], unseen: number }}
 */
export function publishReports({ root, from, secrets }) {
  const find = secretFinder(secrets);
  const problems = [];
  let unseen = 0;
  for (const top of from) {
    for (const rel of filesUnder(root, top)) {
      const inName = [...find(rel)];
      if (inName.length > 0) {
        problems.push(
          `a file under ${top} has the value of ${inName.join(', ')} in its name: not uploaded`,
        );
        continue;
      }
      try {
        const abs = path.join(root, ...rel.split('/'));
        if (!lstatSync(abs).isFile()) throw new Error('not a file');
        const bytes = readFileSync(abs);
        const found = [...secretsIn(bytes, find)];
        if (found.length > 0) {
          problems.push(`${rel} holds the value of ${found.join(', ')}: not uploaded`);
          continue;
        }
        if (rel === REPORT_PAGE && !hasReportData(bytes)) throw new Error('no report data');
        const copy = path.join(root, ...CHECKED_DIR.split('/'), ...rel.split('/').slice(1));
        mkdirSync(path.dirname(copy), { recursive: true });
        writeFileSync(copy, bytes);
        if (MEDIA.test(rel)) unseen += 1;
      } catch {
        // The error can quote what it read, so it is not repeated.
        problems.push(`${rel} could not be checked: not uploaded`);
      }
    }
  }
  return { problems, unseen };
}
