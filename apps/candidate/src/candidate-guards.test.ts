// @vitest-environment happy-dom
// AT-D30 (CLAUDE.md rules 8 and 9, specs/d1-demo-slice.md §4.7, m0-foundations §1, §9.2, build-notes Q17).
// Raw-source guards read this app's own production sources as text, so a forbidden name fails here even if a build
// would tree-shake it:
//   (1) `getUserMedia`, `mediaDevices`, `navigator.permissions` and the device listing appear only in
//       src/media/permissions.ts (M3b B-22: the one gate), and only App.tsx makes a consent proof for it;
//   (2) its camera call asks for `audio: false`, its microphone call for `video: false`, and `audio: true` appears
//       nowhere; the microphone is opened by the voice recorder only;
//   no screen capture, ImageCapture or HTML Media Capture (`capture=`) anywhere; a recorder and an audio graph only in the
//       modules that M3b B-22 names; what practice and the device check can reach (SEC-13); who may send a withdrawal (B-27);
//   no error reporter, Sentry or analytics; `fetch(` only in src/api.ts;
//   imports: React, local files under src/, the logger, the token stylesheet, and the candidate contracts as a
//   top-level `import type` only (a runtime import would pull zod into the bundle, spec D3).
// A behavioural walk of the real App (happy-dom, mocked fetch, camera, canvas and media element) then checks
//   (3) the camera is never asked for before the consent call answered success, exactly once on the photo step, and
//       never on the rules or test steps; (4) every track stops as soon as the shot is taken and on unmount; plus
//   the camera-denied skip path and the under-18 path (no consent, no camera).
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import indexHtml from '../index.html?raw';
import pkg from '../package.json';
import { ITEM_IMAGE_MAX_BYTES, ITEM_IMAGE_TYPES } from './api';
import { App } from './App';
import type { Boot } from './boot';
import { deviceCheckCopy } from './device-check/copy';
import { AREAS } from './i18n/catalog';
import { commonCopy } from './i18n/common';
import { lobbyCopy } from './lobby/copy';
import { IN_A_TEST } from './parts';
import { practiceCopy } from './practice/copy';
import {
  blobControl,
  buttonByText,
  CANVAS_JPEG,
  click,
  deferred,
  fakeCamera,
  fakeCanvasAndVideo,
  h1Text,
  mockFetch,
  mount,
  nextOrder,
  settle,
  sha256HexOf,
  typeInto,
  waitFor,
  waitForButton,
  type Mounted,
} from './dom.test-helpers';
import {
  ackFields,
  json,
  LINK_TOKEN,
  LOBBY_TOKEN,
  MCQ_ITEM,
  NOTICE,
  SESSION_TOKEN,
  lobbyContext,
  NO_FLAGS,
  viewAt,
  WRITTEN_ITEM,
} from './fixtures.test-helpers';
import { SESSION_KEY } from './session-store';

const all = import.meta.glob('./**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** Production sources: everything under src/ except tests and their helpers (which name what is forbidden). */
const sources = Object.entries(all).filter(([file]) => !/\.test(?:-helpers)?\.tsx?$/.test(file));

/** The one module that may touch the camera and the microphone (§4.7 item 1; M3b B-22). */
const MEDIA_GATE = './media/permissions.ts';
/** The one module that makes a consent proof. It is in the first load, so it names no device. */
const CONSENT = './media/consent.ts';

/** The one module that may touch IndexedDB (M3a A-12, W2-2). */
const BUFFER_STORE = './buffer/store.ts';
/** Its twin for the recordings (M3b B-21, §11), under the same rules. */
const VOICE_STORE = './voice/store.ts';

/** Device access names: allowed only in MEDIA_GATE. */
const CAMERA_ACCESS =
  /getUserMedia|mediaDevices|enumerateDevices|\.\s*permissions\b|\[\s*['"`]permissions['"`]\s*\]|\{[^{}]*\bpermissions\b[^{}]*\}\s*=/;

/**
 * Media capture that is banned everywhere (rule 8): screen capture, ImageCapture, and HTML Media Capture (`capture=` /
 * `capture:` on an input or prop, which opens the camera or recorder). And the browser's speech recognition, which opens the
 * microphone by itself and may send the sound to the browser's maker.
 */
const MEDIA_CAPTURE =
  /getDisplayMedia|ImageCapture|SpeechRecognition|\bcapture\s*[=:]|['"]capture['"]\s*[,:]/i;

/** B-22, module by module: recording, and working with decoded sound. Each name stands in these files and in no other. */
const RECORDER = /MediaRecorder/;
const RECORDER_MODULE = './voice/recorder.ts';
const AUDIO_GRAPH = /AudioContext/;
const AUDIO_GRAPH_MODULES = ['./voice/onset.ts', './voice/playback.ts'];

/** Asking for the microphone. */
const AUDIO_TRUE = /\baudio\s*:\s*(?:true|!0|1\b)/;

/** Error reporters, Sentry and analytics or session-replay vendors (spec §9.2, build-notes Q17). */
const REPORTING_OR_ANALYTICS =
  /sentry|bugsnag|rollbar|datadog|logrocket|fullstory|hotjar|posthog|mixpanel|amplitude|gtag|googletagmanager|analytics|ErrorReporter|error-reporter|reportError|captureException/i;

/** M2 (rules 2, 5): a seat count or another candidate's booking, or rejection wording. */
const SEAT_OR_REJECT =
  /\b(?:seats?|capacity|booked|bookings?|reject(?:s|ed|ion)?|\d+\s*(?:left|remaining))\b|\b(?:places?|spots?)\s+left\b/i;

/** A network call, or the means for one under another name. Only the API client may name it; comments do not count. */
const FETCH =
  /\bfetch\b|XMLHttpRequest|sendBeacon|\bWebSocket\b|EventSource|WebTransport|RTCPeerConnection/;
const withoutComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');

/**
 * A name of the browser read by a computed key, or its global object handed on, which would hide any of the names above (RE7-3):
 * `globalThis['Media' + x]`, `Reflect.get(window, x)`, `const g = globalThis`. A literal key is refused too: nothing here needs one.
 */
const COMPUTED_GLOBAL =
  /\bReflect\b|\b(?:globalThis|window|self|navigator|document)\s*(?:\?\.\s*)?\[|\bglobalThis\b(?!\s*\??\.\s*[\w$])|[=(,:]\s*(?:window|self|navigator)\s*[;,)}\n]/;

/** The browser's console, by any spelling. The logger of @trace/shared, which redacts, is the one way to it. */
const CONSOLE = /\bconsole\b/;
/** The logger, called or handed on. */
const LOG_CALL = /\blog\s*(?:\.|\[)|\{[^}]*\blog\b[^}]*\}\s*from/;
/** Who logs, and only step names, statuses and counts. */
const LOGGING_FILES = ['./App.tsx', './buffer/recover.ts', './main.tsx', './test/Test.tsx'];
/** Everything that changes the address or its history. */
const ADDRESS =
  /\b(?:replaceState|pushState)\b|\blocation\s*(?:\.\s*(?:href|hash|search))?\s*=[^=]|\blocation\s*\.\s*(?:assign|replace)\b/;

/** `from 'x'`, `import 'x'` and `import('x')` specifiers in a source text, also behind a comment or in backticks. */
const specifiers = (text: string): string[] =>
  [
    ...text.matchAll(
      /(?:\bfrom|\bimport)\s*\(?\s*(?:\/\*[\s\S]*?\*\/\s*)*['"]([^'"]+)['"]|\bimport\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)*`([^`]+)`/g,
    ),
  ].map((m) => m[1] ?? m[2] ?? '');
/** `new URL('x', import.meta.url)`: a worker or a file, which runs or loads as an import does. */
const urlSpecifiers = (text: string): string[] =>
  [...text.matchAll(/\bnew\s+URL\s*\(\s*(['"`])([^'"`$]+)\1\s*,\s*import\s*\.\s*meta\b/g)].map(
    (m) => m[2] ?? '',
  );
/** Every `import(…)` whose file `specifiers` cannot read: a name, a sum, a template with a value in it. */
const unreadableImports = (text: string): string[] =>
  [...text.matchAll(/\bimport\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)*([^)]*)\)/g)]
    .map((m) => (m[1] ?? '').trim())
    .filter((arg) => !/^(['"`])[^'"`$]+\1$/.test(arg));

/**
 * Packages the app may import: React, the logger, the candidate contracts (types only), the policies (plain constants
 * without zod, so their numbers have one source: connectivity, M3a W2-3; voice and device, M3b §6), the notice's own
 * splitter (no zod either; B-3) and the token stylesheet.
 */
const ALLOWED_PACKAGE =
  /^(?:react|react-dom|react-dom\/client|react\/jsx-runtime|@trace\/shared\/log|@trace\/shared\/contracts\/candidate|@trace\/shared\/connectivity-policy|@trace\/shared\/(?:voice|device)-policy|@trace\/shared\/notice-v2|@trace\/ui\/tokens\.css)$/;

/** A relative specifier from `file` (like './photo/x.ts') that stays inside src/. */
const insideSrc = (file: string, spec: string): boolean => {
  const parts = file.split('/').slice(1, -1); // drop the leading '.' and the file name
  for (const part of spec.split('/')) {
    if (part === '.' || part === '') continue;
    if (part === '..') {
      if (parts.length === 0) return false;
      parts.pop();
    } else parts.push(part);
  }
  return true;
};

const allowedImport = (file: string, spec: string): boolean =>
  /^\.\.?\//.test(spec) ? insideSrc(file, spec) && !spec.includes('?') : ALLOWED_PACKAGE.test(spec);

/** The contracts module: only as a top-level `import type { … }` (an inline `type` keeps a runtime import). */
const CONTRACTS = /['"]@trace\/shared\/contracts\/candidate['"]/g;
const CONTRACTS_TYPE_IMPORT =
  /(?:^|\n)import\s+type\s*\{[^}]*\}\s*from\s*['"]@trace\/shared\/contracts\/candidate['"]/g;

/** A specifier that names a test or a test helper (any script extension, or none). */
const TEST_IMPORT = /\.test(?:-helpers)?(?:\.[cm]?[jt]sx?)?$/;

/** The sources (file names) in which `pattern` occurs. */
const where = (pattern: RegExp): string[] =>
  sources.filter(([, text]) => pattern.test(text)).map(([file]) => file);

/** Where the server's notice is cut into cards. */
const NOTICE_FILE = './lobby/NoticeCards.tsx';

/** The voice files that the practice test and the device check may use: they record or play, and send and store nothing. */
const VOICE_WITHOUT_NETWORK = [
  './voice/VoiceItem.tsx',
  './voice/copy.ts',
  './voice/memory-sink.ts',
  './voice/onset.ts',
  './voice/playback.ts',
  './voice/prep.ts',
  './voice/recorder.ts',
];

/** The file a relative specifier names, or null (a package, a stylesheet). `x.js` is the file `x.ts`, as the bundler reads it. */
const fileOf = (from: string, spec: string): string | null => {
  if (!/^\.\.?\//.test(spec)) return null;
  const parts = from.split('/').slice(0, -1);
  for (const part of spec.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  const base = parts.join('/').replace(/\.[cm]?jsx?$/, '');
  return [base, `${base}.ts`, `${base}.tsx`].find((f) => f in texts) ?? null;
};
const texts = Object.fromEntries(sources);
/** What runs when a file loads or calls: `import type` and `export type` are gone in the build. */
const runtimeImports = (text: string): string[] => [
  ...specifiers(text.replace(/(?:^|\n)\s*(?:import|export)\s+type\s[^;]*;/g, '\n')),
  ...urlSpecifiers(text),
];
/** Every file that a folder's files reach, through any number of imports, dynamic ones included. */
const reachable = (folder: string): string[] => {
  const seen = new Set<string>();
  const queue = Object.keys(texts).filter((f) => f.startsWith(folder));
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of runtimeImports(texts[file] ?? '')) {
      const next = fileOf(file, spec);
      if (next !== null) queue.push(next);
    }
  }
  return [...seen].sort();
};

/** Who loads a file at run time, by any import. */
const importersOf = (target: string, files: [string, string][] = sources): string[] =>
  files
    .filter(([file, text]) => runtimeImports(text).some((spec) => fileOf(file, spec) === target))
    .map(([file]) => file)
    .sort();
/** The one file that loads code later: every part of the app by its name, and when each may be needed. */
const PARTS = './parts.ts';
/** Its entries, `Name: () => import('./x/Name'),`, as [name, file]. */
const LOADS_LATER = /^ {2}'?([\w-]+)'?: \(\) => import\('([^']+)'\),$/gm;
const partsIn = (text: string): [name: string, file: string][] =>
  [...text.matchAll(LOADS_LATER)].map((m) => [m[1] ?? '', m[2] ?? '']);
/** Every `import(…)` that is no such entry. */
const loadsAtOnce = (text: string): number =>
  [...text.matchAll(/\bimport\s*\(/g)].length - partsIn(text).length;

describe('candidate sources', () => {
  it('are found (the guards cannot pass on an empty glob)', () => {
    const files = sources.map(([file]) => file);
    expect(files).toEqual(
      expect.arrayContaining(['./App.tsx', './main.tsx', './log.ts', './version.ts', './api.ts']),
    );
    expect(files.some((f) => f.endsWith('.test.ts') || f.endsWith('.test-helpers.ts'))).toBe(false);
  });

  // AT-M3b-24: the checks of i18n/catalog.test.ts (both languages, banned words) see every text there is.
  it('define their texts only in files that the catalog lists', () => {
    expect(where(/\bdefineCopy\s*\(/).sort()).toEqual(Object.keys(AREAS).sort());
    // The catalog holds every text of the app: a screen that imported it would pull all of them into its chunk.
    expect(where(/i18n\/catalog['"]|\.\/catalog['"]/)).toEqual([]);
  });

  it('(1) name the camera, the microphone, permissions and devices only in src/media/permissions.ts', () => {
    expect(where(CAMERA_ACCESS)).toEqual([MEDIA_GATE]);
  });

  it('(1) make a consent proof only in App.tsx, from the consent, the lobby and the session answer (B-22)', () => {
    const makers = /proofFrom(?:Consent|Lobby|Session)\b/;
    expect(where(makers).sort()).toEqual(['./App.tsx', CONSENT]);
    const calls = [...(all['./App.tsx'] ?? '').matchAll(/proofFrom\w+\([^)]*\)/g)].map((m) => m[0]);
    expect(calls).toEqual([
      'proofFromSession(view)',
      'proofFromLobby(next)',
      'proofFromConsent(recorded)',
    ]);
    // Nothing else comes out of the module that could be, or make, a proof.
    const exported = [...(all[CONSENT] ?? '').matchAll(/export (?:const|interface) (\w+)/g)];
    expect(exported.map((m) => m[1]).sort()).toEqual([
      'ConsentProof',
      'dropConsent',
      'isCameraOff',
      'isProof',
      'onCameraSwitchedOff',
      'onConsentDropped',
      'proofFromConsent',
      'proofFromLobby',
      'proofFromSession',
      'switchCameraOff',
    ]);
    // A cast is the only other way to get the type; the module would refuse the value anyway.
    expect(where(/as\s+(?:unknown\s+as\s+)?ConsentProof/)).toEqual([CONSENT]);
  });

  it('(2) ask for the camera without sound and the microphone without a picture, once each', () => {
    // SR-9: the module must exist; the check cannot pass on a missing file.
    const gate = all[MEDIA_GATE] ?? '';
    expect(all[MEDIA_GATE]).toBeDefined();
    expect([...gate.matchAll(/getUserMedia\s*\(/g)]).toHaveLength(1);
    const asked = [...gate.matchAll(/\brequest\(proof, \{([\s\S]*?)\}\)/g)].map((m) => m[1] ?? '');
    expect(asked).toHaveLength(2);
    expect(asked[0]).toMatch(/\bvideo\s*:\s*\{[\s\S]*\baudio\s*:\s*false\b/);
    expect(asked[1]).toMatch(/\baudio\s*:\s*\{[\s\S]*\bvideo\s*:\s*false\b/);
    expect(where(AUDIO_TRUE)).toEqual([]);
  });

  it('(2) open the microphone only for a recording, and the camera only for the photo and the device check (B-22)', () => {
    expect(where(/openMicrophone/).sort()).toEqual([MEDIA_GATE, RECORDER_MODULE]);
    expect(where(/\bopenMicrophone\s+as\b/)).toEqual([]); // no other name leads around this
    expect(where(/openCamera/).sort()).toEqual([
      './device-check/DeviceCheck.tsx',
      MEDIA_GATE,
      './photo/PhotoStep.tsx',
      './photo/camera.ts',
    ]);
  });

  it('record only in voice/recorder.ts, and decode or play sound only in voice/onset.ts and voice/playback.ts (B-22)', () => {
    expect(where(RECORDER)).toEqual([RECORDER_MODULE]);
    expect(where(AUDIO_GRAPH).sort()).toEqual(AUDIO_GRAPH_MODULES);
  });

  // RE7-4: a build shows what loads together, not what the first screen then loads by itself.
  it('load the recorder and the gate only from the files named here, statically or not (B-22)', () => {
    expect(importersOf(RECORDER_MODULE)).toEqual([
      './device-check/DeviceCheck.tsx',
      './test/useSpoken.ts',
    ]);
    expect(importersOf(MEDIA_GATE)).toEqual([
      './device-check/DeviceCheck.tsx',
      './photo/camera.ts',
      RECORDER_MODULE,
    ]);
    // The screens behind them come when they are asked for, by one file and nowhere else.
    const early = sources.filter(([, text]) => loadsAtOnce(withoutComments(text)) > 0);
    expect(early.map(([file]) => file)).toEqual([]);
    expect(importersOf(PARTS)).toEqual(['./App.tsx', './session-deps.ts']);
    // The recordings' store and sending are asked for in one place, which opens no device.
    expect(where(/\bparts(?:\.purge|\['session-voice'\])/).sort()).toEqual([
      ...['./App.tsx', './session-deps.ts'],
    ]);
  });

  // SEC-A-3: the recorder comes with the test, so who may ask for a part decides when it is on the device.
  it('ask for a part only in App.tsx, PartOf.tsx and session-deps.ts, and in App.tsx only behind the consent', () => {
    const asks =
      /\.\s*load\s*\(|\[\s*['"`]load|\bload\s*[,}][^;]*=\s*\w*[pP]arts?\b|\bloadAll\b|\bkeepLoading\b/;
    const code = (file: string) => withoutComments(texts[file] ?? '');
    const asking = sources.filter(([file]) => asks.test(code(file))).map(([file]) => file);
    expect(asking.sort()).toEqual([...['./App.tsx', './PartOf.tsx', PARTS, './session-deps.ts']]);
    // One screen at a time (PartOf.tsx); the recordings' store, which opens no device; and the rest of a test in two places: in the
    // background with a proof, and at the start, which the lobby token of a consented candidate leads to.
    const app = code('./App.tsx');
    const calls = [...app.matchAll(/\b(?:keepLoading|loadAll)\(([^,)]+)/g)].map((m) => m[1]);
    expect(calls).toEqual([
      "[deps.parts['session-voice']]",
      'needed',
      '[deps.parts.purge]',
      'needed',
    ]);
    expect(app).toMatch(
      /const loads = consent !== null && LOADS_THE_TEST\.includes\(step\.name\);/,
    );
    expect(app).toMatch(/if \(!loads\) return;\s+let here = true;\s+void keepLoading\(needed,/);
    const deps = [...code('./session-deps.ts').matchAll(/parts(\S+)\.load\(\)/g)].map((m) => m[1]);
    expect(deps).toEqual(['.purge', "['session-voice']", '.purge']);
    // Each part with a device stands on the one screen that has it.
    for (const part of ['Test', 'PhotoStep', 'DeviceCheck'])
      expect(app.split(`part={parts.${part}}`), part).toHaveLength(2);
    for (const bad of ['parts.Test.load()', "part['load']()", 'const { load } = parts.Test'])
      expect(asks.test(bad), bad).toBe(true);
    for (const ok of ['load={api.practiceTest}', 'await load()', 'const { load, onLeave } = props'])
      expect(asks.test(ok), ok).toBe(false);
  });

  // M8: "Every file that can be needed between Start and the receipt is loaded before Start."
  it('load code later only as a part that says whether a running test can need it', () => {
    const text = withoutComments(texts[PARTS] ?? '');
    const parts = partsIn(text);
    const lazy = sources.filter(([, t]) => /\bimport\s*\(/.test(withoutComments(t)));
    expect(lazy.map(([file]) => file)).toEqual([PARTS]);
    // By the name of its file, which is its name in the list that the build writes.
    for (const [name, file] of parts) expect(file.split('/').at(-1), file).toBe(name);
    // Every one is decided here. A new one fails until somebody says which it is.
    expect(parts.map(([name]) => name).sort()).toEqual(Object.keys(IN_A_TEST).sort());
    expect(IN_A_TEST).toEqual({
      // Before Start: on the device before the edge is asked for a session.
      ...{ Test: true, HelpPanel: true, WithdrawDialog: true, StatusPage: true },
      ...{ 'session-voice': 'voice', purge: 'voice' },
      // Not needed in a test: the steps before it, and the practice test.
      ...{ DeviceCheck: false, PhotoStep: false, Practice: false },
    });
    // `lazy` keeps a failed load for good and throws it in render.
    expect(where(/\blazy\s*\(|\bSuspense\b/).filter((f) => f !== './PartOf.tsx')).toEqual([]);
    expect(withoutComments(texts['./PartOf.tsx'] ?? '')).not.toMatch(/\blazy\b|\bSuspense\b/);
  });

  it('reach no global by a computed name, so the names above are the names there are (RE7-3)', () => {
    const found = sources.filter(([, text]) => COMPUTED_GLOBAL.test(withoutComments(text)));
    expect(found.map(([file]) => file)).toEqual([]);
  });

  it('never capture the screen or use HTML Media Capture (rule 8)', () => {
    expect(where(MEDIA_CAPTURE)).toEqual([]);
  });

  // SEC-13, B-2, Q36, Q51: not by a rule for authors but by what can be reached at all, through any number of files.
  it('practice reaches no api, no store, no uploader and no device; the device check reaches the device only', () => {
    const sends =
      /^\.\/(?:api|session-\w+)\.ts$|^\.\/buffer\/|^\.\/voice\/(?:store|uploader|session-voice)\.ts$/;
    const practice = reachable('./practice/');
    const check = reachable('./device-check/');
    expect(practice).toContain('./ui.tsx'); // the walk follows imports
    expect(check).toContain('./ui.tsx');
    expect(practice.filter((f) => sends.test(f) || f === MEDIA_GATE)).toEqual([]);
    expect(check.filter((f) => sends.test(f))).toEqual([]);
    // Of the voice folder only what is named here: a new file could hold an uploader under any name. The lead changes it.
    const voice = [...new Set([...practice, ...check])].filter((f) => f.startsWith('./voice/'));
    expect(voice.sort()).toEqual(VOICE_WITHOUT_NETWORK);
    expect(practice).not.toContain(RECORDER_MODULE); // no device before the consent (Q36)
    const sending = where(/\bvoiceChunk\b/);
    expect(sending.sort()).toEqual(['./api.ts', './voice/types.ts', './voice/uploader.ts']);
    expect(sending.filter((f) => practice.includes(f) || check.includes(f))).toEqual([]);
    // Nor does either write anything down.
    const stores = /sessionStorage|localStorage|indexedDB|document\s*\.\s*cookie/;
    expect(where(stores).filter((f) => practice.includes(f) || check.includes(f))).toEqual([]);
  });

  // B-27: a closed tab, a crash or a lost connection never withdraws. One screen can send the request, and no code that
  // hears of the page going away is anywhere near it.
  it('send a withdrawal only from App.tsx and the status page, and never where the page’s end is heard', () => {
    // By the bare name, so that taking the call out of the client first makes no difference.
    expect(where(/\b(?:lobby|session)Withdraw\b/).sort()).toEqual(['./App.tsx', './api.ts']);
    expect(where(/\bportalWithdraw\b/).sort()).toEqual(['./api.ts', './status/StatusPage.tsx']);
    const leaving = where(/pagehide|beforeunload|['"]unload['"]|visibilitychange|['"]freeze['"]/);
    expect(leaving.sort()).toEqual(['./leave-guard.ts', './session-store.ts', './test/signals.ts']);
    expect(leaving.filter((f) => /withdraw(?!n)/i.test(texts[f] ?? ''))).toEqual([]);
  });

  // A code, a token or an accommodation in a log line or in the address would leave the page's memory (D6-SEC-5; W0-19).
  it('write no line of their own to the console, log from a few files only, and leave the address to boot.ts', () => {
    expect(where(CONSOLE)).toEqual([]);
    expect(where(LOG_CALL).sort()).toEqual(LOGGING_FILES);
    expect(where(ADDRESS)).toEqual(['./boot.ts']);
  });

  it('write Hindi only in the files that the catalog lists, so its checks see every word', () => {
    expect(where(/[\u0900-\u097F]/).filter((f) => !(f in AREAS))).toEqual([]);
  });

  it('have no error reporter, Sentry or analytics (spec §9.2, build-notes Q17)', () => {
    expect(where(REPORTING_OR_ANALYTICS)).toEqual([]);
  });

  it('call fetch only in src/api.ts', () => {
    const calling = sources.filter(([, text]) => FETCH.test(withoutComments(text)));
    expect(calling.map(([file]) => file)).toEqual(['./api.ts']);
  });

  it('show item images only as data: URLs built in src/test/media.ts, never an object URL (R5-66 e)', () => {
    expect(where(/createObjectURL|revokeObjectURL/)).toEqual([]);
    // A data: URL built from a template or written as an image literal (prose in comments does not count).
    expect(where(/data:\$\{|['"`]data:image\//)).toEqual(['./test/media.ts']);
    expect([...ITEM_IMAGE_TYPES].sort()).toEqual(['image/jpeg', 'image/png', 'image/webp']);
    expect(ITEM_IMAGE_MAX_BYTES).toBe(1_048_576);
  });

  // M3a W2-2 (A-12, Q40): unacknowledged events are kept on the device, encrypted, by one module. It sees sealed records
  // only: it never names an event, an answer or the key. Local storage and the cache API stay banned everywhere.
  it('never write an image or an answer to local storage or the cache API; IndexedDB only in the sealed buffer store', () => {
    expect(where(/localStorage|caches\s*\./)).toEqual([]);
    expect(all[BUFFER_STORE]).toBeDefined();
    expect(where(/indexedDB|\bIDB[A-Z]/).sort()).toEqual([BUFFER_STORE, VOICE_STORE]);
    for (const store of [BUFFER_STORE, VOICE_STORE])
      expect(all[store] ?? '', store).not.toMatch(/ClientEvent|answer|bufferKey|CryptoKey/i);
    expect(all['./test/media.ts']).toBeDefined();
    expect(all['./test/media.ts']).not.toMatch(/sessionStorage/);
  });

  it('M2: keep the portal token in memory: only the session store writes storage, never a portal token (R5-19)', () => {
    expect(all['./reschedule/RescheduleStep.tsx']).toBeDefined();
    expect(where(/\.setItem\s*\(/)).toEqual(['./session-store.ts']);
    expect(all['./session-store.ts']).not.toMatch(/portal/i);
    // The OTP step only checks that a lobby answer carries no portal token; it never holds one.
    // The status page has a login of its own (M3b B-29).
    expect(where(/portalToken/).sort()).toEqual([
      './api.ts',
      './reschedule/RescheduleStep.tsx',
      './status/StatusPage.tsx',
      './steps/OtpStep.tsx',
    ]);
  });

  it('M2: name no seat count and no rejection on the schedule screens or in the copy (rules 2, 5; E25)', () => {
    const m2 = sources.filter(
      ([file]) =>
        file.startsWith('./schedule/') || file.startsWith('./reschedule/') || file in AREAS,
    );
    expect(m2.map(([file]) => file)).toEqual(
      expect.arrayContaining([
        ...Object.keys(AREAS), // every text of the app
        './schedule/ScheduleStep.tsx',
        './reschedule/RescheduleStep.tsx',
      ]),
    );
    const bad = m2
      .filter(([, text]) => SEAT_OR_REJECT.test(text))
      .map(([file, text]) => `${file}: ${SEAT_OR_REJECT.exec(text)?.[0] ?? ''}`);
    expect(bad).toEqual([]);
  });

  it('carry no "Pasting and dropping text are blocked" line: each section shows its rule (R5-24)', () => {
    expect(where(/Pasting and dropping text are blocked/)).toEqual([]);
  });

  it('keep index.html free of media capture, camera access, reporters and analytics', () => {
    expect(indexHtml).toContain('<div id="root">');
    expect(indexHtml).not.toMatch(MEDIA_CAPTURE);
    expect(indexHtml).not.toMatch(CAMERA_ACCESS);
    expect(indexHtml).not.toMatch(REPORTING_OR_ANALYTICS);
  });

  it('import @trace/shared only as the logger, the candidate contracts and the policies, and no zod', () => {
    const imported = sources.flatMap(([, text]) => specifiers(text));
    const shared = imported.filter((s) => s === '@trace/shared' || s.startsWith('@trace/shared/'));
    expect([...new Set(shared)].sort()).toEqual([
      '@trace/shared/connectivity-policy',
      '@trace/shared/contracts/candidate',
      '@trace/shared/device-policy',
      '@trace/shared/log',
      '@trace/shared/notice-v2',
      '@trace/shared/voice-policy',
    ]);
    expect(imported.filter((s) => /^zod(\/|$)/.test(s))).toEqual([]);
  });

  it('import the candidate contracts only as a top-level `import type { … }`', () => {
    const bad = sources
      .filter(([, text]) => {
        const named = text.match(CONTRACTS)?.length ?? 0;
        const typed = text.match(CONTRACTS_TYPE_IMPORT)?.length ?? 0;
        return named !== typed;
      })
      .map(([file]) => file);
    expect(bad).toEqual([]);
  });

  it('import only React, files under src/, the logger, the contracts, the policies and the token stylesheet', () => {
    const bad = sources.flatMap(([file, text]) =>
      specifiers(text)
        .filter((s) => !allowedImport(file, s))
        .map((s) => `${file}: ${s}`),
    );
    expect(bad).toEqual([]);
  });

  // B-3: the cards are cut from the server's text by its own splitter. The renderer beside it would let the app write a notice.
  it('use the splitter of the notice in its cards only, and never its renderer', () => {
    expect(where(/@trace\/shared\/notice-v2/)).toEqual([NOTICE_FILE]);
    expect(where(/\brenderNotice\w*/)).toEqual([]);
  });

  it('name only files that are there, so the walks above cannot lose one (D7-SEC-7)', () => {
    const lost = sources.flatMap(([file, text]) =>
      runtimeImports(text)
        .filter(
          (spec) => /^\.\.?\//.test(spec) && !/\.css$/.test(spec) && fileOf(file, spec) === null,
        )
        .map((spec) => `${file}: ${spec}`),
    );
    expect(lost).toEqual([]);
    // A list of files by a pattern, and an address the walk cannot read.
    expect(where(/import\s*\.\s*meta\s*\.\s*glob/)).toEqual([]);
    const addresses = sources.filter(
      ([, text]) =>
        (withoutComments(text).match(/import\s*\.\s*meta\s*\.\s*url/g) ?? []).length !==
        urlSpecifiers(text).length,
    );
    expect(addresses.map(([file]) => file)).toEqual([]);
  });

  it('import nothing by a computed name, so the walks above see every file', () => {
    expect(sources.flatMap(([, text]) => unreadableImports(text))).toEqual([]);
  });

  it('never import a test helper', () => {
    const bad = sources.flatMap(([file, text]) =>
      specifiers(text)
        .filter((s) => TEST_IMPORT.test(s))
        .map((s) => `${file}: ${s}`),
    );
    expect(bad).toEqual([]);
  });
});

describe('guard patterns (negative controls)', () => {
  it('flag a seat count or rejection wording, and let the schedule copy through (M2)', () => {
    for (const bad of ['3 seats left', 'capacity: 10', '2 left', 'places left', 'rejected'])
      expect(SEAT_OR_REJECT.test(bad), bad).toBe(true);
    for (const ok of ['(not available)', 'Choose a new time', 'Start by', 'Can’t make this time?'])
      expect(SEAT_OR_REJECT.test(ok), ok).toBe(false);
  });

  it('flag an import of a test or test helper, with or without an extension (SEC-4)', () => {
    for (const bad of [
      './x.test',
      './x.test.ts',
      './x.test-helpers',
      './x.test-helpers.ts',
      './x.test-helpers.js',
      '../x.test.mjs',
      './x.test-helpers.tsx',
    ])
      expect(TEST_IMPORT.test(bad), bad).toBe(true);
    for (const ok of ['./test/Test', './testing', './latest', './x.tested.ts'])
      expect(TEST_IMPORT.test(ok), ok).toBe(false);
  });

  it('flag camera access outside the camera module', () => {
    for (const bad of [
      'navigator.mediaDevices.getUserMedia({ video: true })',
      'const md = navigator.mediaDevices;',
      'await md.enumerateDevices()',
      'navigator.permissions.query({ name })',
      'navigator?.permissions?.query({ name })',
      'const { permissions } = navigator;',
      "navigator['permissions']",
    ])
      expect(CAMERA_ACCESS.test(bad), bad).toBe(true);
    for (const ok of [
      "import('./media/permissions')",
      "from '../media/permissions';",
      'its permissions',
    ])
      expect(CAMERA_ACCESS.test(ok), ok).toBe(false);
  });

  it('flag media capture', () => {
    for (const bad of [
      'await navigator.mediaDevices.getDisplayMedia()',
      'new ImageCapture(track)',
      'new webkitSpeechRecognition()',
      '<input type="file" accept="video/*" capture="user">',
      '<input capture = environment>',
      'createElement("input", { capture: "user" })',
      "el.setAttribute('capture', 'user')",
      'h("input", { "capture": "user" })',
      "document.addEventListener('paste', h, { capture: true })",
    ])
      expect(MEDIA_CAPTURE.test(bad), bad).toBe(true);
  });

  it('flag a recorder and an audio graph', () => {
    expect(RECORDER.test('new MediaRecorder(stream)')).toBe(true);
    for (const bad of ['new AudioContext()', 'new OfflineAudioContext(1, 1, 48000)'])
      expect(AUDIO_GRAPH.test(bad), bad).toBe(true);
  });

  it('flag a global read by a computed name or handed on, and not a plain one (RE7-3)', () => {
    for (const bad of [
      "globalThis['Media' + 'Recorder']",
      'globalThis[name]',
      'window?.[name]',
      "navigator['media' + 'Devices']",
      "Reflect.get(globalThis, 'x')",
      'const g = globalThis;',
      'const { [name]: R } = globalThis;',
      'const w = window;',
      'read(window, name)',
    ])
      expect(COMPUTED_GLOBAL.test(bad), bad).toBe(true);
    for (const ok of [
      'globalThis.location.reload()',
      'globalThis?.fetch(url)',
      'self.postMessage({ ms })',
      'close this window, we stop asking',
      "'./myself'",
      'navigator.permissions',
    ])
      expect(COMPUTED_GLOBAL.test(ok), ok).toBe(false);
  });

  it('flag whoever loads the recorder, also from the first screen and later (RE7-4)', () => {
    const early = "void import('./voice/recorder');";
    for (const [file, text] of [
      ['./App.tsx', early],
      ['./App.tsx', "import { startRecording } from './voice/recorder';"],
      ['./photo/PhotoStep.tsx', "export * from '../voice/recorder.js';"],
    ] as [string, string][])
      expect(importersOf(RECORDER_MODULE, [[file, text]]), text).toEqual([file]);
    const types = "import type { Recording } from './voice/recorder';";
    expect(importersOf(RECORDER_MODULE, [['./App.tsx', types]])).toEqual([]);
    expect(loadsAtOnce(early)).toBe(1);
    expect(loadsAtOnce("const Test = lazy(() => import('./test/Test'));")).toBe(1);
    const part = "  Test: () => import('./test/Test'),\n  'a-b': () => import('./a-b'),\n";
    expect(loadsAtOnce(part)).toBe(0);
    expect(partsIn(part)).toEqual([
      ['Test', './test/Test'],
      ['a-b', './a-b'],
    ]);
    expect(loadsAtOnce(`${part}void import('./x');`)).toBe(1);
  });

  it('follow the imports that run, and only those', () => {
    const code = [
      "import type { A } from './types';",
      "import type {\n  B,\n  C,\n} from '../api';",
      "import { type D, e } from './real';",
      "export type { F } from './gone';",
      "const g = () => import('./lazy');",
      "import './style.css';",
    ].join('\n');
    expect(runtimeImports(code)).toEqual(['./real', './lazy', './style.css']);
    expect(fileOf('./practice/Practice.tsx', '../ui')).toBe('./ui.tsx');
    expect(fileOf('./App.tsx', './buffer/store')).toBe('./buffer/store.ts');
    expect(fileOf('./App.tsx', 'react')).toBeNull();
    // D7-SEC-7: an extension of the built file, a worker, and a file that is not there.
    expect(fileOf('./practice/Practice.tsx', '../api.js')).toBe('./api.ts');
    expect(fileOf('./practice/Practice.tsx', '../nowhere')).toBeNull();
    expect(
      runtimeImports("new Worker(new URL('../api.ts', import.meta.url), { type: 'module' })"),
    ).toEqual(['../api.ts']);
    expect(reachable('./test/')).toEqual(
      expect.arrayContaining(['./api.ts', './session-store.ts']),
    );
  });

  it('flag audio: true', () => {
    for (const bad of ['{ video: true, audio: true }', '{audio:!0}', '{ audio : 1 }'])
      expect(AUDIO_TRUE.test(bad), bad).toBe(true);
    for (const ok of ['{ audio: false }', 'audioOff: true', '{ audio: falsey }'])
      expect(AUDIO_TRUE.test(ok), ok).toBe(false);
  });

  it('let ordinary words through the media pattern', () => {
    for (const ok of [
      'const captured = 1;',
      'onClickCapture',
      '<div id="root"></div>',
      'captures',
      "document.addEventListener('paste', h, true)",
      'capture-phase listener',
    ])
      expect(MEDIA_CAPTURE.test(ok), ok).toBe(false);
  });

  it('flag the console, a logger handed on, and a change of the address', () => {
    for (const bad of [
      'console.log(code)',
      "globalThis['console'].log(x)",
      'const { log: l } = console',
    ])
      expect(CONSOLE.test(bad), bad).toBe(true);
    for (const bad of [
      "log.info('x', { code })",
      "log['info']('x')",
      "import { log } from '../log'",
      "import { log as l } from './log';",
    ])
      expect(LOG_CALL.test(bad), bad).toBe(true);
    for (const ok of ['dialog.current', "import { useCopy } from './i18n/language'", 'log2(8)'])
      expect(LOG_CALL.test(ok), ok).toBe(false);
    for (const bad of [
      "history.replaceState(null, '', `?need=${kind}`)",
      "history['pushState'](null, '', '/x')",
      "location.hash = 'x'",
      "globalThis.location = '/x'",
      "location.assign('/x')",
    ])
      expect(ADDRESS.test(bad), bad).toBe(true);
    for (const ok of [
      'globalThis.location.reload()',
      "location.hash === ''",
      'const { location } = x',
    ])
      expect(ADDRESS.test(ok), ok).toBe(false);
  });

  it('flag network calls', () => {
    for (const bad of [
      'await fetch(url)',
      'globalThis.fetch(url)',
      'new XMLHttpRequest()',
      'navigator.sendBeacon(u, b)',
      'new WebSocket(u)',
      'const send = globalThis.fetch;',
      'const { fetch: send } = globalThis;',
      "globalThis['fetch'](url)",
      'const S = WebSocket;',
    ])
      expect(FETCH.test(withoutComments(bad)), bad).toBe(true);
    for (const ok of ['prefetchItem(1)', '// never a fetch here', '/* fetch */ x()'])
      expect(FETCH.test(withoutComments(ok)), ok).toBe(false);
    // An address is no comment: what follows it on the line still counts.
    expect(FETCH.test(withoutComments("const u = 'https://x.test'; fetch(u)"))).toBe(true);
  });

  it('flag a bad index.html (the same patterns catch markup)', () => {
    const bad = [
      '<input type="file" capture="user">',
      '<script src="https://cdn.example.test/analytics.js"></script>',
      '<script>window.Sentry = {}</script>',
    ];
    expect(MEDIA_CAPTURE.test(bad[0] ?? '')).toBe(true);
    expect(REPORTING_OR_ANALYTICS.test(bad[1] ?? '')).toBe(true);
    expect(REPORTING_OR_ANALYTICS.test(bad[2] ?? '')).toBe(true);
  });

  it('flag reporters and analytics', () => {
    for (const bad of [
      "import * as Sentry from '@sentry/react';",
      "import posthog from 'posthog-js';",
      "window.gtag('event', 'x')",
      "import { noopErrorReporter } from '@trace/shared/log';",
      'reportError(reporter, err)',
      'import { track } from "analytics";',
    ])
      expect(REPORTING_OR_ANALYTICS.test(bad), bad).toBe(true);
  });

  it('list the specifiers that the import check inspects', () => {
    const text = [
      "import { a } from 'x-one';",
      "import 'x-two';",
      "export { b } from 'x-three';",
      "const c = await import('x-four');",
      'import { d } from "x-five";',
      "const e = () => import(/* later */ 'x-six');",
      'const f = () => import(`x-seven`);',
    ].join('\n');
    const names = ['x-one', 'x-two', 'x-three', 'x-four', 'x-five', 'x-six', 'x-seven'];
    expect(specifiers(text)).toEqual(names);
    expect(unreadableImports(text)).toEqual([]);
    for (const bad of ['import(name)', "import('./' + name)", 'import(`./${name}`)'])
      expect(unreadableImports(bad), bad).toHaveLength(1);
  });

  it('reject imports outside the allow-list', () => {
    for (const bad of [
      '@trace/shared',
      '@trace/shared/contracts',
      '@trace/shared/contracts/d1',
      '@trace/shared/health',
      '@trace/vendors',
      '@trace/config/vite',
      'zod',
      '../package.json',
      '../../packages/vendors/src/index.ts',
      '@sentry/react',
      './x.css?raw',
    ])
      expect(allowedImport('./App.tsx', bad), bad).toBe(false);
    expect(allowedImport('./test/Test.tsx', '../../package.json')).toBe(false);
    for (const good of [
      'react',
      'react-dom/client',
      './App',
      './index.css',
      '@trace/shared/log',
      '@trace/shared/contracts/candidate',
    ])
      expect(allowedImport('./App.tsx', good), good).toBe(true);
    expect(allowedImport('./test/Test.tsx', '../api')).toBe(true);
  });

  it('accept only a top-level import type from the contracts', () => {
    const count = (text: string) => [
      text.match(CONTRACTS)?.length ?? 0,
      text.match(CONTRACTS_TYPE_IMPORT)?.length ?? 0,
    ];
    expect(count("import type { A } from '@trace/shared/contracts/candidate';")).toEqual([1, 1]);
    expect(count("import { type A } from '@trace/shared/contracts/candidate';")).toEqual([1, 0]);
    expect(count("import { A } from '@trace/shared/contracts/candidate';")).toEqual([1, 0]);
    expect(count("const m = import('@trace/shared/contracts/candidate');")).toEqual([1, 0]);
    expect(count("export type { A } from '@trace/shared/contracts/candidate';")).toEqual([1, 0]);
  });
});

describe('candidate package.json', () => {
  it('lists only react, react-dom and the two workspace packages as dependencies', () => {
    expect(Object.keys(pkg.dependencies).sort()).toEqual([
      '@trace/shared',
      '@trace/ui',
      'react',
      'react-dom',
    ]);
  });

  it('has no Sentry, analytics or zod package anywhere', () => {
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(
      names.filter((n) => /sentry|analytics|posthog|mixpanel|amplitude|segment|zod/i.test(n)),
    ).toEqual([]);
  });
});

// ---- (3) and (4): the camera in the real App ---------------------------------------------------------------------

const CAMERA_OFF = { applied: true, cameraOff: true, micMonitoringOff: false };
/** What the stub of the device check answers (stream D7 brings the probes). */
const DEVICE_UNKNOWN = {
  policyId: 'dev-v1',
  tier: 'unknown',
  inputMethod: 'unknown',
  browser: { family: 'other', major: null },
  cameraAvailable: null,
  micAvailable: null,
  network: 'unknown',
};
const ORIGIN = 'https://trace-edge-staging.example-sub.workers.dev';
const BOOT: Boot = { linkToken: LINK_TOKEN, badLink: false, stored: null, origin: ORIGIN };

/**
 * The edge as the walk needs it; `consent` can be held back to prove the camera waits for it. `login`: fields of the lobby
 * answer; `flags` and `extraTime`: the answer to the declaration.
 */
const edgeRoutes = (
  opts: { consent?: Promise<Response>; login?: object; flags?: object; extraTime?: object } = {},
) => {
  const now = Date.now();
  return mockFetch({
    'POST /v1/invite/resolve': () =>
      json(200, { state: 'sent', title: 'Synthetic aptitude test', durationMinutes: 30 }),
    'POST /v1/otp/request': () =>
      json(200, { resendAfterSeconds: 30, expiresInSeconds: 600, channel: 'email' }),
    'POST /v1/otp/verify': () =>
      json(200, {
        lobbyToken: LOBBY_TOKEN,
        expiresAt: new Date(now + 1_800_000).toISOString(),
        next: 'age',
        lobby: lobbyContext(),
        ...opts.login,
      }),
    'POST /v1/lobby/age': (req) =>
      (req.body as { adult: boolean }).adult
        ? json(200, { ok: true })
        : json(403, { error: 'not_eligible' }),
    'GET /v1/lobby/notice': () => json(200, NOTICE),
    'POST /v1/lobby/consent': () => opts.consent ?? json(200, { ok: true }),
    'POST /v1/lobby/accommodations': () =>
      json(200, { extraTime: opts.extraTime ?? null, flags: opts.flags ?? NO_FLAGS }),
    'PUT /v1/lobby/photo': (req) =>
      json(200, { sha256: req.headers['x-photo-sha256'], bytes: (req.body as Uint8Array).length }),
    'POST /v1/session/start': () =>
      json(200, {
        sessionToken: SESSION_TOKEN,
        expiresAt: new Date(now + 5_400_000).toISOString(),
        view: viewAt(now),
      }),
    'GET /v1/session/items/:pos': (req) =>
      json(200, req.path.endsWith('/1') ? MCQ_ITEM : WRITTEN_ITEM),
    'POST /v1/session/events': () =>
      json(200, {
        ackSeq: 0,
        ...ackFields(),
        serverNow: new Date().toISOString(),
        deadlineAt: new Date(now + 1_800_000).toISOString(),
        state: 'in_progress',
      }),
  });
};

describe(
  'AT-D30 behaviour: the camera only after consent, once, and always stopped',
  { timeout: 20_000 },
  () => {
    let app: Mounted | undefined;

    beforeEach(() => {
      sessionStorage.removeItem(SESSION_KEY);
      fakeCanvasAndVideo();
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
    });
    afterEach(async () => {
      await app?.unmount();
      app = undefined;
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    /** Link → OTP → 18+; stops on the consent screen with the box ticked. */
    const toConsent = async (container: HTMLElement) => {
      await click(await waitForButton(container, lobbyCopy['otp.send'].en));
      const input = await waitFor(
        () => container.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
        'code input',
      );
      await typeInto(input, '123456');
      await click(await waitForButton(container, commonCopy['common.continue'].en));
      await click(await waitForButton(container, lobbyCopy['age.yes'].en));
      const notice = await waitFor(
        () => container.querySelector('[data-testid="notice-text"]'),
        'notice',
      );
      expect(notice.textContent).toBe(NOTICE.bodyText);
      await click(
        await waitFor(
          () => container.querySelector<HTMLInputElement>('input[type="checkbox"]'),
          'agree box',
        ),
      );
    };

    /** From the device check through the rules with nothing declared: the photo step is next. */
    const toPhoto = async (container: HTMLElement) => {
      await waitFor(() => h1Text(container) === deviceCheckCopy['device.title'].en, 'device check');
      await click(await waitForButton(container, commonCopy['common.continue'].en));
      await acceptRules(container);
    };
    const acceptRules = async (container: HTMLElement) => {
      await readRules(container);
      await click(await waitForButton(container, commonCopy['common.continue'].en));
    };
    const readRules = async (container: HTMLElement) => {
      await waitFor(() => h1Text(container) === lobbyCopy['rules.title'].en, 'rules');
      await click(
        container.querySelector<HTMLInputElement>('input[type="checkbox"]') as HTMLInputElement,
      );
    };
    const READY = lobbyCopy['start.title'].en;
    const startOf = (edge: ReturnType<typeof edgeRoutes>) =>
      edge.calls.find((c) => c.path === '/v1/session/start')?.body;

    it('walks consent → device check → rules → photo → test: camera after consent, once, tracks stopped at the shot', async () => {
      const camera = fakeCamera();
      const held = deferred<Response>();
      const edge = edgeRoutes({ consent: held.promise });
      app = await mount(createElement(App, { boot: BOOT }));
      const { container } = app;
      await toConsent(container);
      await click(await waitForButton(container, lobbyCopy['consent.agree'].en));
      // The consent call is in flight: no photo step, no camera.
      await settle(50);
      expect(edge.paths()).toContain('POST /v1/lobby/consent');
      expect(h1Text(container)).toBe(lobbyCopy['consent.title'].en);
      expect(camera.getUserMedia).not.toHaveBeenCalled();
      const consentAnsweredAt = nextOrder();
      held.resolve(json(200, { ok: true }));

      await toPhoto(container);
      expect(camera.getUserMedia).not.toHaveBeenCalled(); // the stub of the device check asks for nothing (D7)
      // The photo step loads, but the camera waits for the candidate.
      const turnOn = await waitForButton(container, lobbyCopy['photo.start'].en);
      expect(h1Text(container)).toBe(lobbyCopy['photo.title'].en);
      expect(camera.getUserMedia).not.toHaveBeenCalled();
      await click(turnOn);
      const take = await waitForButton(container, lobbyCopy['photo.take'].en);
      expect(camera.getUserMedia).toHaveBeenCalledTimes(1);
      expect(camera.calls[0]?.order).toBeGreaterThan(consentAnsweredAt);
      expect(camera.calls[0]?.constraints).toEqual({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      expect(camera.tracks[0]?.stop).not.toHaveBeenCalled();
      // No video element is ever on screen; the preview is the canvas.
      expect(container.querySelector('video')).toBeNull();
      expect(container.querySelector('canvas')).not.toBeNull();

      await click(take);
      // (4) the track stops as soon as the shot is taken.
      expect(camera.tracks[0]?.stop).toHaveBeenCalled();
      await click(await waitForButton(container, lobbyCopy['photo.use'].en));
      await waitFor(() => h1Text(container) === READY, 'the start');
      expect(edge.paths()).not.toContain('POST /v1/session/start'); // the timer waits for the button

      // Only the processed, APP0-only JPEG left the device, with the hash of exactly those bytes (rev 4i).
      const upload = edge.calls.find((c) => c.method === 'PUT');
      const body = upload?.body as Uint8Array;
      expect(upload?.headers['content-type']).toBe('image/jpeg');
      expect(body.length).toBeLessThan(CANVAS_JPEG.length);
      expect([...body].some((b, k) => b === 0xff && body[k + 1] === 0xe2)).toBe(false);
      expect(upload?.headers['x-photo-sha256']).toBe(await sha256HexOf(body));

      await click(await waitForButton(container, lobbyCopy['start.button'].en));
      await waitFor(() => h1Text(container) === 'Synthetic aptitude test', 'test screen');
      await waitFor(() => container.querySelector('input[type="radio"]'), 'first item');
      expect(startOf(edge)).toEqual({
        rulesAcknowledged: true,
        photo: { sha256: upload?.headers['x-photo-sha256'] },
        device: DEVICE_UNKNOWN,
      });
      // Never again on the test step.
      expect(camera.getUserMedia).toHaveBeenCalledTimes(1);
      // Every request went to the edge origin, and the only binary body was the photo.
      expect(edge.fn.mock.calls.every(([url]) => String(url).startsWith(`${ORIGIN}/v1/`))).toBe(
        true,
      );
      expect(edge.calls.filter((c) => c.body instanceof Uint8Array)).toHaveLength(1);
    });

    it('(4) stops every track when the photo step unmounts with the camera on', async () => {
      const camera = fakeCamera();
      edgeRoutes();
      app = await mount(createElement(App, { boot: BOOT }));
      const { container } = app;
      await toConsent(container);
      await click(await waitForButton(container, lobbyCopy['consent.agree'].en));
      await toPhoto(container);
      await click(await waitForButton(container, lobbyCopy['photo.start'].en));
      await waitForButton(container, lobbyCopy['photo.take'].en);
      expect(camera.tracks).toHaveLength(1);
      expect(camera.tracks[0]?.stop).not.toHaveBeenCalled();
      await app.unmount();
      app = undefined;
      expect(camera.tracks[0]?.stop).toHaveBeenCalled();
    });

    it('stops the tracks when the candidate leaves the live camera with "Continue without a photo"', async () => {
      const camera = fakeCamera();
      const edge = edgeRoutes();
      app = await mount(createElement(App, { boot: BOOT }));
      const { container } = app;
      await toConsent(container);
      await click(await waitForButton(container, lobbyCopy['consent.agree'].en));
      await toPhoto(container);
      await click(await waitForButton(container, lobbyCopy['photo.start'].en));
      await waitForButton(container, lobbyCopy['photo.take'].en);
      await click(buttonByText(container, lobbyCopy['photo.skip'].en) as HTMLButtonElement);
      expect(camera.tracks[0]?.stop).toHaveBeenCalled();
      await waitFor(() => h1Text(container) === READY, 'the start');
      expect(edge.calls.some((c) => c.method === 'PUT')).toBe(false);
    });

    it('SEC-1: two overlapping camera starts leave no stream running (every track of both is stopped)', async () => {
      const camera = fakeCamera(undefined, { hold: true });
      edgeRoutes();
      app = await mount(createElement(App, { boot: BOOT }));
      const { container } = app;
      await toConsent(container);
      await click(await waitForButton(container, lobbyCopy['consent.agree'].en));
      await toPhoto(container);
      const turnOn = await waitForButton(container, lobbyCopy['photo.start'].en);
      // Two clicks before React re-renders the button as disabled.
      await act(async () => {
        turnOn.click();
        turnOn.click();
      });
      await waitFor(() => camera.getUserMedia.mock.calls.length === 2, 'two camera requests');
      await act(async () => {
        camera.release(0);
        camera.release(1);
      });
      await click(await waitForButton(container, lobbyCopy['photo.take'].en));
      await waitForButton(container, lobbyCopy['photo.use'].en);
      expect(camera.tracks).toHaveLength(2);
      for (const track of camera.tracks) expect(track.stop).toHaveBeenCalled();
    });

    it('keeps "Use this photo" and "Retake" disabled, saying so, until the photo is ready', async () => {
      fakeCamera();
      const edge = edgeRoutes();
      blobControl.hold = true;
      app = await mount(createElement(App, { boot: BOOT }));
      const { container } = app;
      await toConsent(container);
      await click(await waitForButton(container, lobbyCopy['consent.agree'].en));
      await toPhoto(container);
      await click(await waitForButton(container, lobbyCopy['photo.start'].en));
      await click(await waitForButton(container, lobbyCopy['photo.take'].en));
      const use = await waitFor(
        () => buttonByText(container, lobbyCopy['photo.use'].en),
        'use button',
      );
      const retake = buttonByText(container, lobbyCopy['photo.retake'].en);
      expect(use.disabled).toBe(true);
      expect(retake?.disabled).toBe(true);
      expect(container.querySelector('[role="status"]')?.textContent).toBe(
        lobbyCopy['photo.preparing'].en,
      );
      await click(use);
      expect(edge.calls.some((c) => c.method === 'PUT')).toBe(false);
      await act(async () => {
        for (const answer of blobControl.pending) answer();
      });
      await waitFor(
        () => !(buttonByText(container, lobbyCopy['photo.use'].en)?.disabled ?? true),
        'photo ready',
      );
      expect(buttonByText(container, lobbyCopy['photo.retake'].en)?.disabled).toBe(false);
      await click(buttonByText(container, lobbyCopy['photo.use'].en) as HTMLButtonElement);
      await waitFor(() => h1Text(container) === READY, 'the start');
    });

    it('a photo that cannot be made into a clean JPEG shows the error and offers Retake', async () => {
      const camera = fakeCamera();
      edgeRoutes();
      blobControl.bytes = new Uint8Array([1, 2, 3, 4]);
      app = await mount(createElement(App, { boot: BOOT }));
      const { container } = app;
      await toConsent(container);
      await click(await waitForButton(container, lobbyCopy['consent.agree'].en));
      await toPhoto(container);
      await click(await waitForButton(container, lobbyCopy['photo.start'].en));
      await click(await waitForButton(container, lobbyCopy['photo.take'].en));
      await waitFor(() => container.querySelector('[role="alert"]'), 'error summary');
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        lobbyCopy['photo.problem.unusable'].en,
      );
      expect(buttonByText(container, lobbyCopy['photo.use'].en)?.disabled ?? true).toBe(true);
      blobControl.bytes = CANVAS_JPEG;
      await click(await waitForButton(container, lobbyCopy['photo.retake'].en));
      await click(await waitForButton(container, lobbyCopy['photo.take'].en));
      await waitForButton(container, lobbyCopy['photo.use'].en);
      expect(camera.getUserMedia).toHaveBeenCalledTimes(2);
      for (const track of camera.tracks) expect(track.stop).toHaveBeenCalled();
    });

    it('camera denied: a plain-language screen, then "Continue without a photo" starts with camera_denied', async () => {
      const camera = fakeCamera('NotAllowedError');
      const edge = edgeRoutes();
      app = await mount(createElement(App, { boot: BOOT }));
      const { container } = app;
      await toConsent(container);
      await click(await waitForButton(container, lobbyCopy['consent.agree'].en));
      await toPhoto(container);
      await click(await waitForButton(container, lobbyCopy['photo.start'].en));
      await waitFor(() => h1Text(container) === lobbyCopy['photo.deniedTitle'].en, 'denied screen');
      expect(container.textContent).toContain(lobbyCopy['photo.denied'].en);
      expect(buttonByText(container, commonCopy['common.retry'].en)).toBeDefined();
      await click(await waitForButton(container, lobbyCopy['photo.skip'].en));
      await waitFor(() => h1Text(container) === READY, 'the start');
      await click(await waitForButton(container, lobbyCopy['start.button'].en));
      await waitFor(() => h1Text(container) === 'Synthetic aptitude test', 'test screen');
      expect(startOf(edge)).toMatchObject({ photo: { skippedReason: 'camera_denied' } });
      expect(edge.calls.some((c) => c.method === 'PUT')).toBe(false);
      expect(camera.getUserMedia).toHaveBeenCalledTimes(1);
      expect(camera.tracks).toHaveLength(0);
    });

    it('no camera: "Continue without a photo" starts with no_camera', async () => {
      fakeCamera('NotFoundError');
      const edge = edgeRoutes();
      app = await mount(createElement(App, { boot: BOOT }));
      const { container } = app;
      await toConsent(container);
      await click(await waitForButton(container, lobbyCopy['consent.agree'].en));
      await toPhoto(container);
      await click(await waitForButton(container, lobbyCopy['photo.start'].en));
      await waitFor(
        () => h1Text(container) === lobbyCopy['photo.noneTitle'].en,
        'no-camera screen',
      );
      await click(await waitForButton(container, lobbyCopy['photo.skip'].en));
      await waitFor(() => h1Text(container) === READY, 'the start');
      await click(await waitForButton(container, lobbyCopy['start.button'].en));
      await waitFor(() => startOf(edge), 'start');
      expect(startOf(edge)).toMatchObject({ photo: { skippedReason: 'no_camera' } });
    });

    // AT-M3b-14: the accommodation acts at once, and again after a reload.
    it('"no camera": the declaration starts the test in the same press, and no camera is ever asked for', async () => {
      const camera = fakeCamera();
      const edge = edgeRoutes({ flags: CAMERA_OFF });
      app = await mount(createElement(App, { boot: BOOT }));
      const { container } = app;
      await toConsent(container);
      await click(await waitForButton(container, lobbyCopy['consent.agree'].en));
      await waitFor(() => h1Text(container) === deviceCheckCopy['device.title'].en, 'device check');
      await click(await waitForButton(container, commonCopy['common.continue'].en));
      await readRules(container);
      // The choice itself: only a press that says "Start test" starts one (RE6-3).
      const label = [...container.querySelectorAll('label')].find(
        (l) => l.textContent === lobbyCopy['need.no_camera'].en,
      );
      await click(label?.control as HTMLElement);
      await click(await waitForButton(container, lobbyCopy['start.button'].en));
      await waitFor(() => h1Text(container) === 'Synthetic aptitude test', 'test screen');
      expect(edge.calls.find((c) => c.path === '/v1/lobby/accommodations')?.body).toMatchObject({
        kinds: ['no_camera'],
      });
      expect(startOf(edge)).toMatchObject({ photo: { skippedReason: 'declined' } });
      expect(edge.calls.some((c) => c.method === 'PUT')).toBe(false);
      expect(camera.getUserMedia).not.toHaveBeenCalled();
    });

    it.each([
      ['declared before', CAMERA_OFF],
      ['held by a session (W2-8)', null],
    ])('a candidate who comes back, %s: no photo step and no camera', async (_name, flags) => {
      const camera = fakeCamera();
      const lobby = lobbyContext({ accommodationsDeclared: true, flags });
      const edge = edgeRoutes({ login: { next: 'photo', lobby } });
      app = await mount(createElement(App, { boot: BOOT }));
      const { container } = app;
      await click(await waitForButton(container, lobbyCopy['otp.send'].en));
      const input = await waitFor(
        () => container.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
        'code input',
      );
      await typeInto(input, '123456');
      await click(await waitForButton(container, commonCopy['common.continue'].en));
      await waitFor(() => h1Text(container) === lobbyCopy['rules.title'].en, 'rules');
      await click(
        container.querySelector<HTMLInputElement>('input[type="checkbox"]') as HTMLInputElement,
      );
      await click(await waitForButton(container, lobbyCopy['start.button'].en));
      await waitFor(() => startOf(edge), 'start');
      expect(startOf(edge)).toMatchObject({ photo: { skippedReason: 'declined' } });
      expect(edge.paths()).not.toContain('POST /v1/lobby/accommodations');
      expect(camera.getUserMedia).not.toHaveBeenCalled();
    });

    it('under 18 (rule 9): blocked with neutral copy; no notice, consent, photo or camera', async () => {
      const camera = fakeCamera();
      const edge = edgeRoutes();
      app = await mount(createElement(App, { boot: BOOT }));
      const { container } = app;
      await click(await waitForButton(container, lobbyCopy['otp.send'].en));
      const input = await waitFor(
        () => container.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]'),
        'code input',
      );
      await typeInto(input, '123456');
      await click(await waitForButton(container, commonCopy['common.continue'].en));
      await click(await waitForButton(container, lobbyCopy['age.no'].en));
      await click(await waitForButton(container, lobbyCopy['age.yes'].en));
      await waitFor(() => h1Text(container) === lobbyCopy['age.blocked.title'].en, 'blocked');
      await settle(50);
      expect(edge.calls.find((c) => c.path === '/v1/lobby/age')?.body).toEqual({ adult: false });
      expect(edge.paths().filter((p) => /notice|consent|photo|session/.test(p))).toEqual([]);
      expect(camera.getUserMedia).not.toHaveBeenCalled();
      // Only the practice test, which asks for no camera and sends nothing (M3b B-2, Q37); it leads back here.
      const buttons = () => [...container.querySelectorAll<HTMLElement>('main button')];
      expect(buttons().map((b) => b.textContent)).toEqual([lobbyCopy['practice.entry'].en]);
      const sent = edge.calls.length;
      await click(buttons()[0] as HTMLElement);
      await waitFor(() => h1Text(container) === practiceCopy['practice.title'].en, 'practice');
      await click(await waitForButton(container, commonCopy['common.back'].en));
      expect(h1Text(container)).toBe(lobbyCopy['age.blocked.title'].en);
      expect(edge.calls).toHaveLength(sent);
      expect(camera.getUserMedia).not.toHaveBeenCalled();
    });
  },
);
