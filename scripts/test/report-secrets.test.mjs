// The check of the reports that leave CI (D1-SEC-3 (d), A-D1-14): only a file that was read and found clean is copied to
// the folder that the job uploads. Every secret is made here at run time. The html report is a real one, written by the
// installed Playwright, so an upgrade that packs its data another way fails here.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { deflateRawSync, deflateSync, gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  CHECKED_DIR,
  REPORT_DIRS,
  publishReports,
  secretFinder,
  secretsIn,
} from '../lib/report-secrets.mjs';
import { cleanupTempDirs, makeTempDir, writeFiles } from './fixtures/checks/temp-repo.mjs';
import { playwrightProject } from './fixtures/playwright-run.mjs';

afterEach(cleanupTempDirs);

const HEX = randomBytes(24).toString('hex');
/** Base64 with every special character it can have, so that each escape has something to do. */
const KEK = `${randomBytes(12).toString('base64')}+/${randomBytes(13).toString('base64')}`;
const JWK = JSON.stringify({ kty: 'EC', d: randomBytes(32).toString('base64url') });
const SECRETS = [
  { name: 'LOGIN', value: HEX },
  { name: 'KEK', value: KEK },
  { name: 'JWK', value: JWK },
];
const find = secretFinder(SECRETS);
const names = (content) => [...secretsIn(Buffer.from(content), find)].sort();

/** A zip with these entries, as a zip program writes it. */
function zip(entries, { method = 8, flags = 0 } = {}) {
  const parts = [];
  const directory = [];
  let at = 0;
  for (const [name, content] of Object.entries(entries)) {
    const raw = Buffer.from(content);
    const data = method === 8 ? deflateRawSync(raw) : raw;
    const file = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(file.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(file.length, 28);
    central.writeUInt32LE(at, 42);
    parts.push(local, file, data);
    directory.push(central, file);
    at += 30 + file.length + data.length;
  }
  const size = directory.reduce((sum, b) => sum + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...directory, end]);
}
const html = (data) =>
  `<html><template id="playwrightReportBase64">data:application/zip;base64,${data.toString('base64')}</template></html>`;

describe('secretsIn: where a value is found', () => {
  const inJson = (v) => JSON.stringify(v).slice(1, -1);
  const b64 = (v) => Buffer.from(v).toString('base64');
  const wrap = (text, end = '\n') => text.replace(/.{76}/g, `$&${end}`);
  it.each([
    ['plain', (v) => v],
    ['in a JSON string', inJson],
    ['in JSON inside a JSON string', (v) => inJson(inJson(v))],
    ['with \\/ for a slash', (v) => inJson(v).replaceAll('/', '\\/')],
    [
      'with \\u escapes',
      (v) => v.replace(/[^a-z0-9]/gi, (c) => `\\u00${c.charCodeAt(0).toString(16).toUpperCase()}`),
    ],
    ['in a URL', encodeURIComponent],
    ['in a URL inside a URL', (v) => encodeURIComponent(encodeURIComponent(v))],
    [
      'in a URL with small letters',
      (v) => encodeURIComponent(v).replace(/%../g, (x) => x.toLowerCase()),
    ],
    [
      'in HTML',
      (v) => v.replaceAll('"', '&quot;').replaceAll('/', '&#x2F;').replaceAll('+', '&#43;'),
    ],
    ['cut by a terminal colour', (v) => `${v.slice(0, 9)}\u001b[31m${v.slice(9)}`],
    ['cut by a colour in JSON', (v) => `${v.slice(0, 9)}\\u001b[1;31m${v.slice(9)}`],
    ['in base64', (v) => Buffer.from(v).toString('base64')],
    ['in base64, one byte later', (v) => Buffer.from(`:${v}:`).toString('base64')],
    ['in base64, two bytes later', (v) => Buffer.from(`a:${v}!`).toString('base64')],
    ['in base64url', (v) => Buffer.from(`login:${v}`).toString('base64url')],
    [
      'in base64 cut into lines',
      (v) => wrap(Buffer.from(`${'x'.repeat(50)}${v}`).toString('base64')),
    ],
    [
      'in base64 cut into lines, in a JSON string',
      (v) => inJson(wrap(Buffer.from(`${'x'.repeat(50)}${v}`).toString('base64'), '\r\n')),
    ],
    ['in base64 of base64', (v) => b64(b64(v))],
    ['in base64 of base64 with text around it', (v) => b64(`a: ${b64(`login:${v}@host`)}!`)],
    ['in base64 of base64url', (v) => b64(`ab${Buffer.from(`x${v}`).toString('base64url')}`)],
    ['in hex', (v) => Buffer.from(v).toString('hex')],
    ['in hex, upper case', (v) => Buffer.from(v).toString('hex').toUpperCase()],
    ['in UTF-16', (v) => Buffer.from(v, 'utf16le').toString('latin1')],
    [
      'in UTF-16, the other byte first',
      (v) => Buffer.from(v, 'utf16le').swap16().toString('latin1'),
    ],
  ])('%s', (_label, escaped) => {
    for (const { name, value } of SECRETS) {
      expect(names(Buffer.from(`before ${escaped(value)} after`, 'latin1')), name).toEqual([name]);
    }
  });

  it('a hex value in upper case, a base64 value in the alphabet of URLs', () => {
    expect(names(HEX.toUpperCase())).toEqual(['LOGIN']);
    expect(names(KEK.replaceAll('+', '-').replaceAll('/', '_'))).toEqual(['KEK']);
  });

  it('in a file of another type, between bytes that are no text', () => {
    expect(names(Buffer.concat([randomBytes(500), Buffer.from(HEX), randomBytes(500)]))).toEqual([
      'LOGIN',
    ]);
  });

  it('names every secret of a file, each once', () => {
    expect(names(`${KEK} ${HEX} ${HEX}`)).toEqual(['KEK', 'LOGIN']);
  });

  it.each([
    ['packed', { method: 8 }],
    ['stored', { method: 0 }],
  ])('in a zip, %s: the content or the name of an entry, and a zip inside it', (_label, how) => {
    expect(names(zip({ 'a.txt': 'x', 'b.json': JSON.stringify(KEK) }, how))).toEqual(['KEK']);
    expect(names(zip({ [`${HEX}.txt`]: 'x' }, how))).toEqual(['LOGIN']);
    expect(names(zip({ 'trace.zip': zip({ 'a.txt': HEX }, how) }, how))).toEqual(['LOGIN']);
    expect(names(html(zip({ 'report.json': inJson(JWK) }, how)))).toEqual(['JWK']);
  });

  it('nothing in ordinary text, in a part of a value or in another value of the same kind', () => {
    const text = [
      'password api_login KEY_MANAGER_DEV_KEK [REDACTED]',
      HEX.slice(0, -1),
      KEK.slice(1),
      randomBytes(24).toString('hex'),
      randomBytes(32).toString('base64'),
    ].join('\n');
    expect(names(text)).toEqual([]);
    expect(names(zip({ 'a.txt': text }))).toEqual([]);
    expect(names('')).toEqual([]);
  });

  it.each([
    ['a damaged zip', () => zip({ 'a.txt': 'x' }).subarray(0, 40)],
    ['an encrypted entry', () => zip({ 'a.txt': 'x' }, { flags: 1 })],
    ['a packing it does not know', () => zip({ 'a.txt': 'x' }, { method: 12 })],
    [
      'a zip with something in front of it',
      () => Buffer.concat([Buffer.from('x'), zip({ a: 'x' })]),
    ],
    ['a gzip file', () => gzipSync('x')],
    ['a gzip file in a zip', () => zip({ 'a.gz': gzipSync('x') })],
    ['a zlib stream', () => deflateSync('x')],
    ['a zlib stream of a low level', () => deflateSync('x', { level: 3 })],
    ...Object.entries({
      zstd: '28b52ffd',
      xz: 'fd377a585a00',
      bzip2: '425a6839',
      '7z': '377abcaf271c',
      rar: '526172211a07',
      lz4: '04224d18',
      compress: '1f9d90',
    }).map(([kind, start]) => [`a ${kind} file`, () => Buffer.from(`${start}00000000`, 'hex')]),
    [
      'a tar file',
      () => Buffer.concat([Buffer.alloc(257), Buffer.from('ustar'), Buffer.alloc(250)]),
    ],
    ['a damaged zip in a page', () => html(zip({ 'a.txt': 'x' }).subarray(0, 40))],
    [
      'zips in zips in zips without end',
      () => [1, 2, 3, 4, 5, 6].reduce((inner) => zip({ 'a.zip': inner }), Buffer.from('x')),
    ],
  ])('says that it cannot read %s, and does not call it clean', (_label, make) => {
    expect(() => secretsIn(Buffer.from(make()), find)).toThrow();
  });
});

describe('secretFinder', () => {
  it('refuses a value that is too short to look for, by its name only', () => {
    const short = randomBytes(3).toString('hex');
    let said = '';
    try {
      secretFinder([{ name: 'PIN', value: short }]);
    } catch (e) {
      said = e.message;
    }
    expect(said).toMatch(/PIN/);
    expect(said).not.toContain(short);
    expect(() => secretFinder([{ name: 'NONE', value: undefined }])).toThrow(/NONE/);
  });

  it('finds nothing when the run had not made any secret yet', () => {
    expect([...secretsIn(Buffer.from('text'), secretFinder([]))]).toEqual([]);
  });
});

describe('publishReports: what is copied', () => {
  const RESULTS = REPORT_DIRS[1];
  const publish = (root, from = REPORT_DIRS) => publishReports({ root, from, secrets: SECRETS });
  const checked = (root) => {
    const dir = path.join(root, ...CHECKED_DIR.split('/'));
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
      .sort();
  };

  it('clean reports: every file, byte for byte, in the folders the artifact always had', () => {
    const root = makeTempDir();
    const video = randomBytes(5000);
    writeFiles(root, {
      'e2e/playwright-report/index.html': html(zip({ 'report.json': '{}' })),
      [`${RESULTS}/dc-d9.json`]: '{}',
      [`${RESULTS}/a test/video.webm`]: video,
      'e2e/other/notes.txt': 'not a report',
    });
    expect(publish(root).problems).toEqual([]);
    expect(checked(root)).toEqual([
      'playwright-report/index.html',
      'test-results/a test/video.webm',
      'test-results/dc-d9.json',
    ]);
    const copy = path.join(root, ...CHECKED_DIR.split('/'), 'test-results', 'a test', 'video.webm');
    expect(readFileSync(copy).equals(video)).toBe(true);
  });

  it('counts the videos and pictures it copies: what they show was not checked', () => {
    const root = makeTempDir();
    writeFiles(root, {
      [`${RESULTS}/a/video.webm`]: 'x',
      [`${RESULTS}/a/test-failed-1.png`]: 'x',
      [`${RESULTS}/a/photo.JPG`]: 'x',
      [`${RESULTS}/b/video.webm`]: HEX,
      [`${RESULTS}/a/notes.md`]: 'x',
    });
    const { problems, unseen } = publish(root);
    expect(unseen).toBe(3);
    // Text in the file of a video is found all the same.
    expect(problems).toEqual([`${RESULTS}/b/video.webm holds the value of LOGIN: not uploaded`]);
  });

  it('a file with a secret stays out; its path and the name of the secret are told, never the value', () => {
    const root = makeTempDir();
    writeFiles(root, {
      'e2e/playwright-report/index.html': html(zip({ 'report.json': JSON.stringify({ KEK }) })),
      'e2e/playwright-report/data/1.md': `text ${encodeURIComponent(KEK)}`,
      [`${RESULTS}/a/error-context.md`]: `- textbox: ${HEX}`,
      [`${RESULTS}/a/other.md`]: 'clean',
    });
    expect(publish(root).problems.sort()).toEqual([
      'e2e/playwright-report/data/1.md holds the value of KEK: not uploaded',
      'e2e/playwright-report/index.html holds the value of KEK: not uploaded',
      `${RESULTS}/a/error-context.md holds the value of LOGIN: not uploaded`,
    ]);
    expect(checked(root)).toEqual(['test-results/a/other.md']);
  });

  it('a file with a secret in its name: neither copied nor named', () => {
    const root = makeTempDir();
    writeFiles(root, { [`${RESULTS}/${HEX}/a.txt`]: 'x' });
    expect(publish(root).problems).toEqual([
      `a file under ${RESULTS} has the value of LOGIN in its name: not uploaded`,
    ]);
    expect(checked(root)).toEqual([]);
  });

  it.each([
    ['a zip that cannot be opened', { [`${RESULTS}/trace.zip`]: zip({ a: 'x' }).subarray(0, 40) }],
    [
      'an html report without its data (a Playwright that packs it another way)',
      { 'e2e/playwright-report/index.html': '<html>report</html>' },
    ],
    [
      'an html report whose zip is not the report',
      { 'e2e/playwright-report/index.html': html(zip({ 'a.json': '{}' })) },
    ],
  ])('%s: not copied, and said', (_label, files) => {
    const root = makeTempDir();
    writeFiles(root, files);
    const [file] = Object.keys(files);
    expect(publish(root).problems).toEqual([`${file} could not be checked: not uploaded`]);
    expect(checked(root)).toEqual([]);
  });

  it('one file alone (the manifest), beside what is there already', () => {
    const root = makeTempDir();
    writeFiles(root, { [`${RESULTS}/a.txt`]: 'a' });
    publish(root);
    writeFiles(root, { [`${RESULTS}/dc-d9.json`]: '{}' });
    expect(publish(root, [`${RESULTS}/dc-d9.json`]).problems).toEqual([]);
    expect(checked(root)).toEqual(['test-results/a.txt', 'test-results/dc-d9.json']);
  });

  it('no report at all is no problem', () => {
    const root = makeTempDir();
    expect(publish(root)).toEqual({ problems: [], unseen: 0 });
    expect(checked(root)).toEqual([]);
  });
});

// Real Playwright, no browser: a spec that fails and shows secrets in every way a spec can.
describe('a real report of the installed Playwright', () => {
  let project;
  let root;
  beforeAll(() => {
    project = playwrightProject({
      'playwright.config.mjs': `export default {
        testDir: './specs', outputDir: './root/e2e/test-results',
        reporter: [['html', { open: 'never', outputFolder: './root/e2e/playwright-report' }]],
      };`,
      'specs/a.spec.mjs': `import { expect, test } from '@playwright/test';
        const { LOGIN, KEK, JWK } = process.env;
        test('a message', () => { expect({ seen: KEK }).toEqual({ seen: 'x' }); });
        test('a text attachment', async () => {
          await test.info().attach('t', { body: LOGIN, contentType: 'text/plain' });
        });
        test('a binary attachment', async () => {
          await test.info().attach('b', { body: Buffer.from(JWK), contentType: 'application/octet-stream' });
        });`,
      'specs/clean.spec.mjs': `import { test } from '@playwright/test'; test('clean', () => {});`,
    });
    root = path.join(project.dir, 'root');
  });
  afterAll(() => project.remove());

  const run = (spec) => {
    rmSync(root, { recursive: true, force: true });
    return project.run([spec], Object.fromEntries(SECRETS.map((s) => [s.name, s.value])));
  };
  const report = () => path.join(root, 'e2e', 'playwright-report', 'index.html');
  const publish = () => publishReports({ root, from: REPORT_DIRS, secrets: SECRETS }).problems;

  it('failing, with secrets: each is found, also inside the packed data of index.html', () => {
    expect(run('a.spec.mjs')).toBe(1);
    const page = readFileSync(report());
    // Nothing of it can be seen in the page itself.
    expect(find(page.toString('latin1')).size).toBe(0);
    expect([...secretsIn(page, find)].sort()).toEqual(['KEK', 'LOGIN']);
    const problems = publish().join('\n');
    expect(problems).toMatch(/playwright-report\/index\.html holds the value of LOGIN, KEK:/);
    expect(problems).toMatch(/playwright-report\/data\/\S+ holds the value of JWK:/);
    expect(problems).toMatch(/test-results\/\S+\/error-context\.md holds the value of KEK:/);
    for (const { value } of SECRETS) expect(problems).not.toContain(value);
  }, 60_000);

  it('passing, without a secret: the whole report is copied', () => {
    expect(run('clean.spec.mjs')).toBe(0);
    expect(publish()).toEqual([]);
    const copy = path.join(root, ...CHECKED_DIR.split('/'), 'playwright-report', 'index.html');
    expect(readFileSync(copy).equals(readFileSync(report()))).toBe(true);
  }, 60_000);
});
