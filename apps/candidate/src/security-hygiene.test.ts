// Browser-security hygiene for the candidate app (spec m0-foundations §10.3, AT-22-local).
// The CSP is `script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'`, so the app
// may have no inline script or style, no `style=` attribute, no eval, and no external font or
// stylesheet. These tests read the app's own files (public/_headers, index.html, src/) as text.
// The exact header values stay with `scripts/check-headers.mjs`, which checks the built dist/.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const APP = 'candidate';
const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...parts: string[]): string => readFileSync(path.join(appDir, ...parts), 'utf8');

/** Production files under src/ (no tests), as [relative path, text]. */
const sources: [string, string][] = (
  readdirSync(path.join(appDir, 'src'), { recursive: true, encoding: 'utf8' }) as string[]
)
  .map((file) => file.split(path.sep).join('/'))
  .filter((file) => /\.(?:ts|tsx|css)$/.test(file) && !/\.test(?:-helpers)?\.tsx?$/.test(file))
  .map((file) => [file, read('src', file)]);

/** Inline style or script in markup or code. */
const INLINE_CODE =
  /\sstyle\s*=|<style[\s>]|dangerouslySetInnerHTML|\.innerHTML\s*=|insertAdjacentHTML|document\.write|\beval\s*\(|new\s+Function\s*\(|setAttribute\(\s*['"]style['"]|javascript:/;

/** A script tag that carries code instead of a src (the closing tag alone does not count). */
const INLINE_SCRIPT = /<script\b[^>]*>\s*(?!<\/script)\S/i;

/** A font or stylesheet fetched from another origin (CSS or markup). */
const EXTERNAL_ASSET =
  /@import|url\(\s*['"]?(?:https?:)?\/\/|(?:href|src)\s*=\s*['"]?(?:https?:)?\/\/|fonts\.googleapis|fonts\.gstatic|use\.typekit|cdnjs|jsdelivr|unpkg/i;

/** A rule in `_headers`: the unindented, non-comment lines. */
const rulesOf = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '' && !line.trim().startsWith('#') && !/^\s/.test(line))
    .map((line) => line.trim());

describe(`${APP} public/_headers`, () => {
  const text = read('public', '_headers');
  const csp = /^\s+Content-Security-Policy:\s*(.+)$/im.exec(text)?.[1] ?? '';
  const directives = new Map(
    csp
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter((d) => d[0] !== undefined && d[0] !== '')
      .map((d) => [d[0] as string, d.slice(1)] as const),
  );

  it('has exactly two rules, /* and one for the built files that sets only a short Cache-Control (src/parts.ts)', () => {
    expect(rulesOf(text)).toEqual(['/*', '/assets/*']);
    const lines = text.split(/\r?\n/);
    const assets = lines.slice(lines.indexOf('/assets/*') + 1).filter((line) => line.trim() !== '');
    expect(assets).toEqual(['  Cache-Control: public, max-age=600']);
    expect(text.match(/^\s+Cache-Control:/gim)).toHaveLength(1); // the page itself is asked for anew on every visit
  });

  it('sets the Content-Security-Policy once', () => {
    expect(text.match(/^\s+Content-Security-Policy:/gim)).toHaveLength(1);
    expect(directives.size).toBeGreaterThanOrEqual(10);
  });

  it('allows no inline script or style, eval, or wildcard source', () => {
    for (const [name, sources] of directives)
      for (const source of sources) {
        expect(source, `${name} ${source}`).not.toMatch(/unsafe-|^\*$|^https?:$|\*/);
        if (['script-src', 'style-src', 'font-src', 'default-src'].includes(name))
          expect(source, `${name} ${source}`).toMatch(/^'self'$/);
      }
  });

  it("limits connect-src to 'self' and exactly the staging edge origin (d1 §4.7, H4)", () => {
    expect(directives.get('connect-src')).toEqual([
      "'self'",
      'https://trace-edge-staging.abhayraj.workers.dev',
    ]);
    expect(text).not.toContain('TODO');
  });

  it('keeps the camera to this origin only, and no geolocation (d1 §4.7)', () => {
    const policy = /^\s+Permissions-Policy:\s*(.+)$/im.exec(text)?.[1] ?? '';
    expect(policy.trim()).toBe('camera=(self), microphone=(self), geolocation=()');
  });

  it('allows no blob: source anywhere (the photo preview is a canvas)', () => {
    for (const [name, sources] of directives)
      for (const source of sources) expect(source, `${name} ${source}`).not.toMatch(/^blob:/);
  });
});

describe(`${APP} index.html`, () => {
  const html = read('index.html');

  it('loads its one script as an external module and has no inline script', () => {
    const scripts = [...html.matchAll(/<script\b[^>]*>/gi)].map((m) => m[0]);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toMatch(/\ssrc=["']\/src\/main\.tsx["']/);
    expect(html).not.toMatch(INLINE_SCRIPT);
  });

  it('has no inline style, event-handler attribute or external asset', () => {
    expect(html).not.toMatch(INLINE_CODE);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(EXTERNAL_ASSET);
  });
});

describe(`${APP} sources`, () => {
  it('are found', () => {
    expect(sources.map(([file]) => file)).toEqual(
      expect.arrayContaining(['App.tsx', 'Shell.module.css', 'index.css', 'main.tsx']),
    );
  });

  it('have no inline style or script (no style= attribute, no eval)', () => {
    expect(sources.filter(([, code]) => INLINE_CODE.test(code)).map(([file]) => file)).toEqual([]);
  });

  it('never make a blob: URL (CSP has no blob: source; d1 §4.5)', () => {
    expect(
      sources.filter(([, code]) => /createObjectURL|['"`]blob:/.test(code)).map(([file]) => file),
    ).toEqual([]);
  });

  it('load no font or stylesheet from another origin (fonts are self-hosted in M3b)', () => {
    expect(sources.filter(([, code]) => EXTERNAL_ASSET.test(code)).map(([file]) => file)).toEqual(
      [],
    );
  });
});

// ---- The buffer key in the sources (M3a A-12) --------------------------------------------------------------------
// These are text checks: they prove that no source line does one of the things below under the names `bufferKey`,
// `answer` and `attached`. That the key really reaches no storage, screen or log is proven at run time by
// recovery.test.tsx.

const BUFFER_KEY = /bufferKey/;
const isComment = (line: string) => /^\s*(?:\/\/|\*|\/\*)/.test(line);
/** React state, a log and storage: what the key must never be handed to. */
const KEY_SINK = /useState|dispatch|set[A-Z]\w*\(|log\.|[sS]torage|saveSession|updateSession/;
/** The key under another name, where the line check above no longer sees it: `{ bufferKey: k }`, `k = x.bufferKey`. */
const KEY_ALIAS =
  /\bbufferKey\s*:\s*(?!string\b|undefined\b)[A-Za-z_$][\w$]*\s*[,}=]|\b(?!bufferKey\b)[\w$]+\s*(?::|=)\s*(?:[\w$]+\??\.)*bufferKey\b|=\s*[\w$.?]+\[['"]bufferKey['"]\]/;

const SINK_CALL =
  /(?:\buseState|\bdispatch|\bset[A-Z]\w*|\blog\.\w+|\bconsole\.\w+|\bsaveSession|\bupdateSession|\bJSON\.stringify|\.setItem)\s*\(/g;
/** A start or attach answer as a whole (it holds the key), or its key; `answer.view` and the like are fine. */
const WHOLE_ANSWER =
  /\b(?:answer|attached)\b(?!\s*\??\.\s*(?!answer\b|bufferKey\b)[\w$])(?!\s*\??\.\s*answer\s*\??\.\s*(?!bufferKey\b)[\w$])/;
/** The sink calls of a source that are given a whole answer, over as many lines as the call has. */
const answersPassedOn = (code: string): string[] => {
  const text = code
    .split('\n')
    .filter((line) => !isComment(line))
    .join('\n');
  return [...text.matchAll(SINK_CALL)].flatMap((m) => {
    let depth = 1;
    const from = m.index + m[0].length;
    let to = from;
    for (; to < text.length && depth > 0; to += 1) {
      if (text[to] === '(') depth += 1;
      else if (text[to] === ')') depth -= 1;
    }
    const call = `${m[0]}${text.slice(from, to)}`;
    return WHOLE_ANSWER.test(call) ? [call] : [];
  });
};

describe(`${APP} buffer key (M3a A-12, AT-M3a-31)`, () => {
  // voice/: the recordings are sealed with the same key (M3b B-21).
  it('is named only where it is received and handed to a store of sealed records, never by the session store', () => {
    const files = sources.filter(([, code]) => BUFFER_KEY.test(code)).map(([file]) => file);
    expect(files).toContain('api.ts');
    expect(
      files.filter(
        (f) =>
          !/^(?:api\.ts|App\.tsx|buffer\/[\w-]+\.ts|voice\/[\w-]+\.ts|test\/Test\.tsx)$/.test(f),
      ),
    ).toEqual([]);
    expect(read('src', 'session-store.ts')).toMatch(
      /JSON\.stringify\(\{ sessionToken, streamId, view, linkHash, lost, noRecording \}\)/,
    );
  });

  it('no line that names it also names React state, a log or storage, and none gives it another name', () => {
    for (const [file, code] of sources.filter(([, text]) => BUFFER_KEY.test(text)))
      for (const line of code.split('\n').filter((l) => BUFFER_KEY.test(l) && !isComment(l))) {
        expect(line, `${file}: ${line}`).not.toMatch(KEY_SINK);
        expect(line, `${file}: ${line}`).not.toMatch(KEY_ALIAS);
      }
  });

  it('no whole start or attach answer, which holds it, is an argument of React state, a log or storage', () => {
    expect(
      sources.flatMap(([file, code]) => answersPassedOn(code).map((c) => `${file}: ${c}`)),
    ).toEqual([]);
  });
});

describe('hygiene patterns (negative controls)', () => {
  it('flag the buffer key in state, a log or storage, and under another name', () => {
    for (const bad of [
      'const [k, setK] = useState(bufferKey);',
      "dispatch({ type: 'x', bufferKey });",
      'setKey(bufferKey);',
      "log.info('candidate.key', { bufferKey });",
      "sessionStorage.setItem('k', bufferKey);",
      'saveSession({ sessionToken, bufferKey });',
    ])
      expect(KEY_SINK.test(bad), bad).toBe(true);
    for (const bad of [
      'const { view, bufferKey: k } = answer;',
      'const { bufferKey: k, view } = answer;',
      'const { bufferKey: k = null } = answer;',
      'const k = bufferKey;',
      'const k = answer.bufferKey;',
      'const k = attached.answer?.bufferKey;',
      "const k = body['bufferKey'];",
      'open({ secret: bufferKey });',
    ])
      expect(KEY_ALIAS.test(bad), bad).toBe(true);
    for (const ok of [
      'const { view, bufferKey } = answer;',
      'await enter(sessionToken, { answer: { view, bufferKey }, offsetMs });',
      'bufferKey: (bearer, body) =>',
      'useKey(bufferKey: string | undefined): void;',
      'if (bufferKey === undefined) void post();',
      'else adopt(bufferKey);',
      "optionalBufferKey(v['bufferKey'])",
    ])
      expect(KEY_ALIAS.test(ok) || KEY_SINK.test(ok), ok).toBe(false);
  });

  it('flag a whole answer passed on, also over several lines, and let its parts through', () => {
    for (const bad of [
      'setLast(answer);',
      "dispatch({ type: 'session', answer });",
      'dispatch({\n  type: "session",\n  ...answer,\n});',
      'saveSession(attached);',
      'setLast(attached.answer);',
      "log.info('x', { a: attached?.answer });",
      'JSON.stringify(answer)',
      'setKey(answer.bufferKey)',
      'setKey(attached.answer.bufferKey)',
    ])
      expect(answersPassedOn(bad), bad).toHaveLength(1);
    for (const ok of [
      "dispatch({ type: 'receipt', receipt: answer.receipt });",
      'setView(attached.answer.view);',
      'updateSession(sessionToken, view);',
      "enqueue({ kind: 'answer.text' });",
      '// setLast(answer);',
      'const { view, bufferKey } = attached.answer;',
    ])
      expect(answersPassedOn(ok), ok).toEqual([]);
  });

  it('flag inline style and script', () => {
    for (const bad of [
      '<div style="color:red">',
      '<div style={{ color: "red" }}>',
      '<style>body{}</style>',
      '<div dangerouslySetInnerHTML={{ __html: x }} />',
      'el.innerHTML = x',
      'eval("1")',
      'new Function("return 1")',
      "el.setAttribute('style', 'x')",
      '<a href="javascript:void(0)">',
    ])
      expect(INLINE_CODE.test(bad), bad).toBe(true);
  });

  it('flag external fonts and stylesheets', () => {
    for (const bad of [
      '@import url("x.css");',
      'src: url(https://fonts.gstatic.com/a.woff2)',
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2">',
      '<script src="//cdn.example.test/a.js">',
      "@import 'x';",
    ])
      expect(EXTERNAL_ASSET.test(bad), bad).toBe(true);
  });

  it('flag a script tag that carries code, and not one that has a src', () => {
    expect(INLINE_SCRIPT.test('<script>run()</script>')).toBe(true);
    expect(INLINE_SCRIPT.test('<script type="module">\nrun()</script>')).toBe(true);
    expect(INLINE_SCRIPT.test('<script type="module" src="/src/main.tsx"></script>')).toBe(false);
  });

  it('let local assets through', () => {
    for (const ok of ['src: url("/fonts/a.woff2")', '<script type="module" src="/src/main.tsx">'])
      expect(EXTERNAL_ASSET.test(ok) || INLINE_CODE.test(ok), ok).toBe(false);
  });
});
