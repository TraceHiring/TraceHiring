// The parts of the app whose code comes on its own, and the only file that imports later. A test needs some of them between Start and
// the receipt: they are on the device before the start is sent (`IN_A_TEST`), and a load that fails never throws in render and
// can be repeated.
//
// Why each file is fetched before it is imported: a browser may keep a failed dynamic import for as long as the page lives, and every
// later one of that file fails without a request, also when only one of its static imports or Vite's `modulepreload` link had
// failed. Measured on 2026-12-23 with Playwright: Chromium 153.0.8010.12 and Firefox 146.0.1 keep it. A failed `fetch` can be
// repeated, and the import after a good one works in both. WebKit was not measured. The HTML standard has ended this
// (https://github.com/whatwg/html/pull/10327, 2026; Firefox 155 follows it). Once the browsers of our candidates do, `filesOf`,
// `fetchAppFile`, the plugin in vite.config.ts and the Cache-Control rule in public/_headers can go.
import { fetchAppFile } from './api';
import { attachWaitMs } from './attach';

/** Each part by the name of its file, which is also its name in the list that the build writes (vite.config.ts). */
const LOADERS = {
  DeviceCheck: () => import('./device-check/DeviceCheck'),
  HelpPanel: () => import('./help/HelpPanel'),
  PhotoStep: () => import('./photo/PhotoStep'),
  Practice: () => import('./practice/Practice'),
  StatusPage: () => import('./status/StatusPage'),
  Test: () => import('./test/Test'),
  WithdrawDialog: () => import('./help/WithdrawDialog'),
  purge: () => import('./voice/purge'),
  'session-voice': () => import('./voice/session-voice'),
};
type Loaders = typeof LOADERS;
export type PartName = keyof Loaders;

/**
 * Whether a part can be needed between Start and the receipt, or on the screens right after it. `voice`: only in a test with spoken
 * answers. Whoever adds a part decides it here. In the order in which a test needs them.
 */
export const IN_A_TEST: Readonly<Record<PartName, boolean | 'voice'>> = {
  Test: true, // with the recorder: never loaded before the consent (B-22)
  HelpPanel: true,
  WithdrawDialog: true,
  purge: 'voice',
  'session-voice': 'voice',
  StatusPage: true,
  DeviceCheck: false,
  PhotoStep: false,
  Practice: false,
};

export interface Part<Code> {
  readonly name: PartName;
  /** The code, once it is there. */
  code(): Code | null;
  /** The last load failed. It stays so while another one is under way, so that nothing flickers. */
  failed(): boolean;
  /** An error inside the part took it off the screen. */
  broke(): void;
  /** The candidate has asked for it again: it counts as whole until it breaks once more. */
  mended(): void;
  /** It is missing after a failure, or it broke: only a page that is loaded anew is sure to have it whole again. */
  isHurt(): boolean;
  /** One load at a time; after a failure the next call loads again. Rejects when it failed. */
  load(): Promise<Code>;
  /** With `code` and `failed`, a store for useSyncExternalStore. */
  subscribe(listener: () => void): () => void;
}
export type Parts = { readonly [N in PartName]: Part<Awaited<ReturnType<Loaders[N]>>> };

/** What the build says of the page that is open: the files of each part. Without a build (dev, tests) there is no list. */
const filesOf = (name: PartName): readonly string[] => {
  const list = document.querySelector<HTMLMetaElement>('meta[name="trace-parts"]')?.content;
  if (list === undefined) return [];
  return (JSON.parse(list) as Partial<Record<PartName, string[]>>)[name] ?? [];
};

const createPart = <Code>(name: PartName, importIt: () => Promise<Code>): Part<Code> => {
  let code: Code | null = null;
  let failed = false;
  let broken = false;
  let loading: Promise<Code> | null = null;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of [...listeners]) listener();
  };
  const loadIt = async (): Promise<Code> => {
    try {
      const there = await Promise.all(filesOf(name).map(fetchAppFile));
      if (there.includes(false)) throw new Error('a file of this part is not there');
      code = await importIt();
      return code;
    } catch (error) {
      loading = null;
      failed = true;
      throw error;
    } finally {
      changed();
    }
  };
  return {
    name,
    code: () => code,
    failed: () => failed && code === null,
    broke() {
      broken = true;
    },
    mended() {
      broken = false;
    },
    isHurt: () => broken || (failed && code === null),
    load: () => (loading ??= loadIt()),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

/** `loaders`: other code for a part, in a test. */
export const createParts = (loaders: Partial<Loaders> = {}): Parts =>
  Object.fromEntries(
    Object.entries({ ...LOADERS, ...loaders }).map(([name, load]) => [
      name,
      createPart(name as PartName, load as () => Promise<unknown>),
    ]),
  ) as unknown as Parts;

/** What a test needs, the test itself first. */
export const partsOfATest = (parts: Parts, voice: boolean): readonly Part<unknown>[] =>
  (Object.keys(IN_A_TEST) as PartName[])
    .filter((name) => (IN_A_TEST[name] === 'voice' ? voice : IN_A_TEST[name]))
    .map((name) => parts[name]);

/** Loads them all at once. False: something is missing. */
export const loadAll = async (parts: readonly Part<unknown>[]): Promise<boolean> =>
  (await Promise.allSettled(parts.map((part) => part.load()))).every(
    (result) => result.status === 'fulfilled',
  );

/**
 * In the background: always the first one that is missing, and after a failure again from the first, with a growing pause, until
 * everything is there (true) or `mayRun` says no (false).
 */
export const keepLoading = async (
  parts: readonly Part<unknown>[],
  mayRun: () => boolean,
): Promise<boolean> => {
  let failures = 0;
  while (mayRun()) {
    const missing = parts.find((part) => part.code() === null);
    if (missing === undefined) return true;
    if (await loadAll([missing])) failures = 0;
    else {
      await new Promise((resolve) => setTimeout(resolve, attachWaitMs({}, failures)));
      failures += 1;
    }
  }
  return false;
};
