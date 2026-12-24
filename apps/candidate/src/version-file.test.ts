// AT-22-local (spec m0-foundations §9.3, §9.4, §13): the build emits dist/version.json as
// { app, version }, and it parses as AppVersionFile. The version is VITE_APP_VERSION when that is a
// commit SHA, else "dev". Both the plugin (hook level) and a real build are checked.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppVersionFile, Version } from '@trace/shared/contracts';
import { build } from 'vite';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { versionFilePlugin } from '../vite.config';
import { IN_A_TEST } from './parts';

const APP = 'candidate';
const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Values a CI variable might hold: valid SHAs, "dev", and things that must fall back to "dev". */
const VALUES: (string | undefined)[] = [
  undefined,
  '',
  'dev',
  'DEV',
  'abcdef1',
  'abcdef',
  'ABCDEF1',
  '0123456789abcdef0123456789abcdef01234567',
  '0123456789abcdef0123456789abcdef012345678',
  'abcdef1\n',
  ' abcdef1',
  'abcdeg1',
  'v1.2.3',
  '0.0.0',
];
const expected = (value: string | undefined): string =>
  Version.safeParse(value).success ? (value as string) : 'dev';

/** Runs the plugin's hooks the way Rollup does, and returns the asset it emitted. */
function emitted(env: Record<string, unknown>): { fileName: string; source: string }[] {
  const plugin = versionFilePlugin(APP);
  const assets: { fileName: string; source: string }[] = [];
  const configResolved = plugin.configResolved as (config: { env: unknown }) => void;
  const generateBundle = plugin.generateBundle as (this: {
    emitFile(file: { type: string; fileName: string; source: string }): void;
  }) => void;
  configResolved({ env });
  generateBundle.call({ emitFile: (file) => assets.push(file) });
  return assets;
}

describe(`${APP} version.json plugin`, () => {
  it('emits exactly one asset, dist/version.json', () => {
    const assets = emitted({});
    expect(assets.map((a) => a.fileName)).toEqual(['version.json']);
  });

  it.each(VALUES.map((v) => [JSON.stringify(v), v] as const))(
    'VITE_APP_VERSION=%s gives a valid AppVersionFile',
    (_name, value) => {
      const [asset] = emitted(value === undefined ? {} : { VITE_APP_VERSION: value });
      const parsed: unknown = JSON.parse(asset?.source ?? '');
      const file = AppVersionFile.parse(parsed);
      expect(file).toEqual({ app: APP, version: expected(value) });
    },
  );

  it('ignores a non-string value and any other variable', () => {
    for (const env of [
      { VITE_APP_VERSION: 123 },
      { VITE_APP_VERSION: null },
      { APP_VERSION: 'abcdef1' },
    ]) {
      const [asset] = emitted(env);
      expect(AppVersionFile.parse(JSON.parse(asset?.source ?? ''))).toEqual({
        app: APP,
        version: 'dev',
      });
    }
  });

  it('writes nothing but the two fields and ends with a newline', () => {
    const [asset] = emitted({ VITE_APP_VERSION: 'abcdef1' });
    expect(asset?.source).toBe(`{"app":"${APP}","version":"abcdef1"}\n`);
  });
});

/** One built file: its name, whether it is JS or an asset, and its text. */
interface BuiltFile {
  fileName: string;
  type: 'chunk' | 'asset';
  text: string;
  /** Of a chunk: the app's own files in it (`src/…`), and the chunks that load with it. */
  modules: string[];
  imports: string[];
}

/** A real `vite build` of this app with the repo's config; nothing is written to disk. */
async function buildApp(version: string | undefined): Promise<BuiltFile[]> {
  if (version === undefined) delete process.env['VITE_APP_VERSION'];
  else process.env['VITE_APP_VERSION'] = version;
  // Build what ships: vitest sets NODE_ENV=test, which makes Vite bundle React's development
  // build (S2 re-review S2-R1). Restored right after the build.
  const savedNodeEnv = process.env['NODE_ENV'];
  process.env['NODE_ENV'] = 'production';
  let result: Awaited<ReturnType<typeof build>>;
  try {
    result = await build({
      root: appDir,
      configFile: path.join(appDir, 'vite.config.ts'),
      logLevel: 'silent',
      build: { write: false },
    });
  } finally {
    if (savedNodeEnv === undefined) delete process.env['NODE_ENV'];
    else process.env['NODE_ENV'] = savedNodeEnv;
  }
  const outputs = Array.isArray(result)
    ? result.flatMap((r) => r.output)
    : 'output' in result
      ? result.output
      : [];
  return outputs.map((o): BuiltFile => {
    if (o.type === 'chunk') {
      const modules = o.moduleIds
        .map((id) => path.relative(appDir, id.split('?')[0] ?? id).replaceAll(path.sep, '/'))
        .filter((id) => id.startsWith('src/'));
      return { fileName: o.fileName, type: 'chunk', text: o.code, modules, imports: o.imports };
    }
    const source: string | Uint8Array = o.source;
    const text = typeof source === 'string' ? source : Buffer.from(source).toString('utf8');
    return { fileName: o.fileName, type: 'asset', text, modules: [], imports: [] };
  });
}

describe(`${APP} production build`, () => {
  const saved = process.env['VITE_APP_VERSION'];
  afterEach(() => {
    if (saved === undefined) delete process.env['VITE_APP_VERSION'];
    else process.env['VITE_APP_VERSION'] = saved;
  });

  async function builtVersionFile(version: string | undefined): Promise<unknown> {
    const asset = (await buildApp(version)).find((o) => o.fileName === 'version.json');
    expect(asset?.type).toBe('asset');
    return JSON.parse(asset?.text ?? '');
  }

  it('produces dist/version.json with the commit SHA', async () => {
    const file = AppVersionFile.parse(await builtVersionFile('abcdef0123456789'));
    expect(file).toEqual({ app: APP, version: 'abcdef0123456789' });
  }, 60_000);

  it('falls back to "dev" when the variable is unset or not a SHA', async () => {
    expect(AppVersionFile.parse(await builtVersionFile(undefined))).toEqual({
      app: APP,
      version: 'dev',
    });
    expect(AppVersionFile.parse(await builtVersionFile('not a sha'))).toEqual({
      app: APP,
      version: 'dev',
    });
  }, 60_000);
});

/** The list of files that partFilesPlugin writes. A `<meta>` runs nothing and loads nothing. */
const PART_FILES = /<meta name="trace-parts" content="([^"]*)">/;
/** A script tag without a src: its body is inline code, which `script-src 'self'` blocks (§10.3). */
const INLINE_SCRIPT_TAG = /<script\b(?![^>]*\ssrc\s*=)[^>]*>/i;
/** An inline stylesheet or a `style=` attribute, both blocked by `style-src 'self'`. */
const INLINE_STYLE = /<style[\s>]|\sstyle\s*=/i;
/** A font embedded in CSS as a data: URL (Vite inlines small assets) and so blocked by font-src. */
const DATA_FONT = /url\(\s*['"]?data:(?:font|application\/(?:font|x-font|vnd\.ms-fontobject))/i;
/** An absolute URL in emitted CSS: another origin for a font, image or @import. */
const ABSOLUTE_URL = /https?:\/\//i;
/**
 * Media capture and reporting names that must not reach the built candidate bundle (rule 8). Two chunks may name one thing each
 * (M3b B-22): the one with src/media/permissions.ts the devices, the one with src/voice/recorder.ts the recorder. Both are
 * found by the file they hold, never by the chunk's name; everything else stays banned in every chunk. A chunk may hold other
 * files too, so each name stands there exactly as often as its one module says it (RE7-3).
 */
const BUNDLE_FORBIDDEN =
  /getUserMedia|getDisplayMedia|mediaDevices|enumerateDevices|MediaRecorder|ImageCapture|sentry|\bcapture\s*=|setAttribute\(\s*['"]capture['"]/i;
const ALLOWED: { module: string; names: Record<string, number> }[] = [
  { module: 'src/media/permissions.ts', names: { getUserMedia: 2, mediaDevices: 1 } },
  { module: 'src/voice/recorder.ts', names: { MediaRecorder: 3 } },
];
/** What is wrong with the chunks of a build: each banned name, and each allowed one in a second place or once too often. */
const mediaProblems = (chunks: Pick<BuiltFile, 'fileName' | 'text' | 'modules'>[]): string[] =>
  chunks.flatMap(({ fileName, text, modules }) => {
    const here = ALLOWED.filter(({ module }) => modules.includes(module));
    const names = here.flatMap((allowed) => Object.entries(allowed.names));
    const rest = names.reduce((left, [name]) => left.replaceAll(name, ''), text);
    const exact = names.every(([name, times]) => text.split(name).length - 1 === times);
    return [
      ...(BUNDLE_FORBIDDEN.test(rest) || !exact ? [`${fileName}: a banned name`] : []),
      ...(AUDIO_TRUE.test(text) ? [`${fileName}: audio: true`] : []),
    ];
  });
/** Every chunk that loads together with the one that holds `module`, itself included. */
const loadedWith = (chunks: BuiltFile[], module: string): BuiltFile[] => {
  const found = new Set(chunks.filter((c) => c.modules.includes(module)));
  for (const chunk of found)
    for (const other of chunks) if (chunk.imports.includes(other.fileName)) found.add(other);
  return [...found];
};
/** A request for the microphone in minified or plain form. */
const AUDIO_TRUE = /\baudio\s*:\s*(?:true|!0|1\b)/;

describe(`${APP} built output (CSP hygiene, spec §10.3)`, () => {
  let files: BuiltFile[] = [];
  beforeAll(async () => {
    files = await buildApp(undefined);
  }, 60_000);

  const named = (pattern: RegExp): BuiltFile[] => files.filter((f) => pattern.test(f.fileName));

  it('scans the production build that ships, not the dev React build vitest would give', () => {
    // Under vitest NODE_ENV is "test", and Vite would bundle React's development build
    // (S2 re-review S2-R1). Only the development build contains this word.
    for (const chunk of files.filter((f) => f.type === 'chunk'))
      expect(chunk.text, chunk.fileName).not.toContain('development');
  });

  it('emits index.html, JS and CSS (the checks below cannot pass on an empty build)', () => {
    expect(named(/^index\.html$/)).toHaveLength(1);
    expect(files.some((f) => f.type === 'chunk')).toBe(true);
    expect(named(/\.css$/).length).toBeGreaterThan(0);
  });

  it('has no inline script, <style> or style= attribute in index.html', () => {
    const html = named(/^index\.html$/)[0]?.text ?? '';
    expect(html).toContain('<script');
    expect(html).not.toMatch(INLINE_SCRIPT_TAG);
    expect(html).not.toMatch(INLINE_STYLE);
  });

  it('has no data: font and no absolute URL in the emitted CSS', () => {
    for (const css of named(/\.css$/)) {
      expect(css.text, css.fileName).not.toMatch(DATA_FONT);
      expect(css.text, css.fileName).not.toMatch(ABSOLUTE_URL);
    }
  });

  it('contains no media capture, Sentry or capture= but the two names in their two chunks (rule 8, B-22)', () => {
    const chunks = files.filter((f) => f.type === 'chunk');
    expect(chunks.length).toBeGreaterThan(0);
    expect(mediaProblems(chunks)).toEqual([]);
  });

  it('has one chunk that opens a device and one that records, and loads neither before a screen needs it', () => {
    const chunks = files.filter((f) => f.type === 'chunk');
    const naming = (pattern: RegExp) => chunks.filter((c) => pattern.test(c.text));
    const holding = (module: string) => chunks.filter((c) => c.modules.includes(module));
    const [gate] = holding('src/media/permissions.ts');
    const [recorder] = holding('src/voice/recorder.ts');
    expect(naming(/getUserMedia|mediaDevices/)).toEqual([gate]);
    expect(naming(/MediaRecorder/)).toEqual([recorder]);
    expect(gate?.text).toMatch(/audio\s*:\s*(?:false|!1)/); // the camera, without sound
    const html = named(/^index\.html$/)[0]?.text ?? '';
    const names = (list: BuiltFile[]) => list.map((c) => c.fileName);
    const early = {
      'the first load': loadedWith(chunks, 'src/main.tsx'),
      practice: loadedWith(chunks, 'src/practice/Practice.tsx'),
    };
    for (const [where, loaded] of Object.entries(early)) {
      expect(loaded.length, where).toBeGreaterThan(0);
      for (const chunk of [gate, recorder])
        expect(names(loaded), where).not.toContain(chunk?.fileName);
    }
    // Nothing in the page loads them. Their names stand in the list of files (below), which is only read after the consent.
    const [list] = html.match(PART_FILES) ?? [];
    expect(list).toBeDefined();
    for (const chunk of [gate, recorder])
      expect(html.replace(list ?? '', '')).not.toContain(chunk?.fileName);
    // The device check may use both (B-6), the same two and no other.
    expect(names(loadedWith(chunks, 'src/device-check/DeviceCheck.tsx'))).toContain(gate?.fileName);
  });

  /** What dist/index.html says of the files of each part. */
  const partFiles = (): Record<string, string[]> => {
    const content = PART_FILES.exec(named(/^index\.html$/)[0]?.text ?? '')?.[1] ?? '';
    return JSON.parse(content.replaceAll('&quot;', '"')) as Record<string, string[]>;
  };
  /** Every file of the first load, as the page and the scripts it names ask for them. */
  const firstLoad = (): string[] => {
    const html = (named(/^index\.html$/)[0]?.text ?? '').replace(PART_FILES, '');
    return [
      ...[...html.matchAll(/(?:src|href)="\/([^"]+)"/g)].map((m) => m[1] ?? ''),
      ...loadedWith(
        files.filter((f) => f.type === 'chunk'),
        'src/main.tsx',
      ).map((c) => c.fileName),
    ];
  };

  it('names in index.html every file of every part, static imports and styles included (src/parts.ts)', () => {
    const list = partFiles();
    expect(Object.keys(list).sort()).toEqual(Object.keys(IN_A_TEST).sort());
    // Vite's own count of what an import() needs stands beside it in the script: `__vite__mapDeps([…])` over one list of files.
    const main = files.find((f) => f.modules.includes('src/main.tsx'))?.text ?? '';
    const all = JSON.parse(/__vite__mapDeps\b[^[]*(\[[^\]]*\])/.exec(main)?.[1] ?? '') as string[];
    const first = firstLoad();
    for (const [name, listed] of Object.entries(list)) {
      const call = new RegExp(`import\\([^)]*/${name}-[^)]*\\),__vite__mapDeps\\(\\[([\\d,]+)\\]`);
      const needs = (call.exec(main)?.[1] ?? '').split(',').map((k) => all[Number(k)] ?? '');
      expect(needs.length, name).toBeGreaterThan(0);
      const own = needs.filter((file) => !first.includes(file)).map((file) => `/${file}`);
      expect([...listed].sort(), name).toEqual(own.sort());
      for (const file of listed)
        expect(
          files.map((f) => `/${f.fileName}`),
          `${name}: ${file}`,
        ).toContain(file);
    }
    expect(list['HelpPanel']?.some((file) => file.endsWith('.css'))).toBe(true);
  });

  it('lets a part without a device name none of the photo, camera or recorder code (B-22)', () => {
    const chunks = files.filter((f) => f.type === 'chunk');
    const devices = chunks.filter((c) =>
      c.modules.some((m) => /^src\/(?:media\/permissions|voice\/recorder|photo\/)/.test(m)),
    );
    const names = devices.map((c) => `/${c.fileName}`);
    expect(names.length).toBeGreaterThanOrEqual(3);
    const having = Object.entries(partFiles())
      .filter(([, listed]) => listed.some((file) => names.includes(file)))
      .map(([name]) => name);
    // These three are only loaded with a consent (parts-screens.test.tsx); every other one may come before it.
    expect(having.sort()).toEqual(['DeviceCheck', 'PhotoStep', 'Test']);
  });
});

describe('built-output patterns (negative controls)', () => {
  it('INLINE_SCRIPT_TAG flags a script without src and not one with src', () => {
    for (const bad of ['<script>run()</script>', '<script type="module">run()</script>'])
      expect(INLINE_SCRIPT_TAG.test(bad), bad).toBe(true);
    for (const ok of [
      '<script type="module" crossorigin src="/assets/index-a1b2c3.js"></script>',
      '<script src="/a.js"></script>',
    ])
      expect(INLINE_SCRIPT_TAG.test(ok), ok).toBe(false);
  });

  it('INLINE_STYLE flags <style> and style=', () => {
    for (const bad of ['<style>a{}</style>', '<div style="color:red">', '<style media="x">'])
      expect(INLINE_STYLE.test(bad), bad).toBe(true);
    expect(INLINE_STYLE.test('<link rel="stylesheet" href="/assets/a.css">')).toBe(false);
  });

  it('DATA_FONT and ABSOLUTE_URL flag what the CSP forbids', () => {
    for (const bad of [
      'src:url(data:font/woff2;base64,AAAA)',
      "src: url( 'data:application/font-woff;base64,AAAA')",
      'src:url("data:application/x-font-ttf;base64,AAAA")',
    ])
      expect(DATA_FONT.test(bad), bad).toBe(true);
    expect(DATA_FONT.test('background:url(data:image/svg+xml;base64,AAAA)')).toBe(false);
    for (const bad of ['@import "https://x.test/a.css"', 'src:url(http://x.test/a.woff2)'])
      expect(ABSOLUTE_URL.test(bad), bad).toBe(true);
    expect(ABSOLUTE_URL.test('src:url(/assets/a.woff2)')).toBe(false);
  });

  it('mediaProblems flags a second recorder, a second way to a device, and both in one another’s chunk', () => {
    const record = 'typeof MediaRecorder;MediaRecorder.isTypeSupported(t);new MediaRecorder(s)';
    const asks = (what: string) =>
      `let d=navigator.mediaDevices;typeof d.getUserMedia;d.getUserMedia(${what})`;
    const openDevice = asks('{video:!0,audio:!1}');
    const chunk = (text: string, ...modules: string[]) => ({ fileName: 'x.js', text, modules });
    const gate = 'src/media/permissions.ts';
    const recorder = 'src/voice/recorder.ts';
    const onset = 'src/voice/onset.ts';
    expect(mediaProblems([chunk(openDevice, gate), chunk(record, recorder, onset)])).toEqual([]);
    for (const bad of [
      // By another file of the same chunk (RE7-3).
      chunk(`${record};new MediaRecorder(s)`, onset, recorder),
      chunk(`${openDevice};navigator.mediaDevices`, gate, 'src/photo/camera.ts'),
      chunk(record, 'src/test/Test.tsx'),
      chunk(record, 'src/device-check/recorder.ts'),
      chunk(record, gate),
      chunk(openDevice, recorder),
      chunk(openDevice, 'src/photo/camera.ts'),
      chunk(`${record};s.getDisplayMedia()`, recorder),
      chunk(`${openDevice};d.enumerateDevices()`, gate),
      chunk(asks('{audio:!0}'), gate),
    ])
      expect(mediaProblems([bad]), `${bad.modules.join()}: ${bad.text}`).toHaveLength(1);
  });

  it('BUNDLE_FORBIDDEN flags capture, Sentry and HTML Media Capture', () => {
    for (const bad of [
      'navigator.mediaDevices.getUserMedia({video:!0})',
      'new MediaRecorder(s)',
      'getDisplayMedia()',
      'import("@sentry/browser")',
      'Sentry.init({})',
      'e.capture="user"',
      'capture = "environment"',
      'navigator.mediaDevices.enumerateDevices()',
      'new ImageCapture(t)',
      'e.setAttribute("capture","user")',
    ])
      expect(BUNDLE_FORBIDDEN.test(bad), bad).toBe(true);
    for (const ok of ['onClickCapture:1', '{capture:!0}', 'const captured = 1']) {
      expect(BUNDLE_FORBIDDEN.test(ok), ok).toBe(false);
    }
  });
});
