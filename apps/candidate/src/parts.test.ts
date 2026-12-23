// @vitest-environment happy-dom
// The code that comes on its own (parts.ts): a load that fails can be repeated, the files of a part are fetched before it is
// imported, and what a test needs is loaded until it is there.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createParts, keepLoading, loadAll, partsOfATest, type Part } from './parts';

const CODE = { default: () => null };
const offline = async (): Promise<never> => {
  throw new TypeError('Failed to fetch dynamically imported module');
};
const nameOf = (part: Part<unknown>) => part.name;
const js = () => new Response('export {}', { headers: { 'content-type': 'text/javascript' } });
const css = () => new Response('a{}', { headers: { 'content-type': 'text/css; charset=utf-8' } });
const page = () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });

afterEach(() => {
  document.head.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('one part', () => {
  it('loads once, says when it is there, and is asked for once by many', async () => {
    const load = vi.fn(async () => CODE);
    const { HelpPanel } = createParts({ HelpPanel: load as never });
    const heard = vi.fn();
    HelpPanel.subscribe(heard);
    expect([HelpPanel.code(), HelpPanel.failed()]).toEqual([null, false]);
    await Promise.all([HelpPanel.load(), HelpPanel.load()]);
    await HelpPanel.load();
    expect(load).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(HelpPanel.code()).toBe(CODE);
  });

  it('after a failure the next call loads again, and says "failed" until it is there', async () => {
    const load = vi.fn<() => Promise<unknown>>(offline);
    const { HelpPanel } = createParts({ HelpPanel: load as never });
    await expect(HelpPanel.load()).rejects.toThrow();
    expect([HelpPanel.code(), HelpPanel.failed()]).toEqual([null, true]);
    load.mockResolvedValue(CODE);
    const again = HelpPanel.load();
    expect(HelpPanel.failed()).toBe(true);
    await again;
    expect([HelpPanel.code(), HelpPanel.failed()]).toEqual([CODE, false]);
  });
});

describe('the files of a part', () => {
  const FILES = ['/assets/HelpPanel-a1.js', '/assets/Help-b2.css'];
  const load = vi.fn(async () => CODE);
  let answers: Record<string, () => Response>;
  let asked: string[];
  beforeEach(() => {
    load.mockClear();
    const meta = document.createElement('meta');
    meta.name = 'trace-parts';
    meta.content = JSON.stringify({ HelpPanel: FILES });
    document.head.append(meta);
    asked = [];
    answers = { [FILES[0] as string]: js, [FILES[1] as string]: css };
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      expect(init.cache).toBe('no-cache'); // or a page that came for a file would stay for ten minutes
      asked.push(path);
      const answer = answers[path];
      if (answer === undefined) throw new TypeError('offline');
      return answer();
    });
  });

  it('are fetched before it is imported', async () => {
    load.mockImplementationOnce(async () => {
      asked.push('import');
      return CODE;
    });
    await createParts({ HelpPanel: load as never }).HelpPanel.load();
    expect(asked).toEqual([...FILES, 'import']);
  });

  it.each<[string, string, (() => Response) | undefined]>([
    ['the line is cut', FILES[0] as string, undefined],
    ['the styles do not arrive', FILES[1] as string, undefined],
    ['a release took it away', FILES[0] as string, () => new Response('', { status: 404 })],
    ['the host answers with the page and 200', FILES[0] as string, page],
    ['the page comes for the styles', FILES[1] as string, page],
    [
      'an error has the right type',
      FILES[0] as string,
      () => new Response('', { status: 503, headers: { 'content-type': 'text/javascript' } }),
    ],
  ])('it is not imported when %s, and loads once they are there', async (_why, file, answer) => {
    // A browser would keep a failed import for as long as the page lives.
    const good = answers[file] as () => Response;
    if (answer === undefined) delete answers[file];
    else answers[file] = answer;
    const { HelpPanel } = createParts({ HelpPanel: load as never });
    await expect(HelpPanel.load()).rejects.toThrow();
    expect(load).not.toHaveBeenCalled();
    answers[file] = good;
    expect(await HelpPanel.load()).toBe(CODE);
  });
});

describe('what a test needs', () => {
  it('the test first, then the rest; the recordings only with spoken answers', () => {
    const parts = createParts();
    const quiet = ['Test', 'HelpPanel', 'WithdrawDialog', 'StatusPage'];
    expect(partsOfATest(parts, false).map(nameOf)).toEqual(quiet);
    expect(partsOfATest(parts, true).map(nameOf)).toEqual([
      ...['Test', 'HelpPanel', 'WithdrawDialog', 'purge', 'session-voice', 'StatusPage'],
    ]);
  });

  it('all at once for the start: one missing part is a no', async () => {
    const there = async () => CODE as never;
    const parts = createParts({ Test: there, HelpPanel: offline, StatusPage: there });
    expect(await loadAll([parts.Test, parts.StatusPage])).toBe(true);
    expect(await loadAll([parts.Test, parts.HelpPanel])).toBe(false);
  });

  it('in the background one after another, again and again with a growing pause, and only what is missing', async () => {
    vi.useFakeTimers();
    const asked: [string, number][] = [];
    const from = Date.now();
    let up = false;
    const loader = (name: string, works: () => boolean) => async () => {
      asked.push([name, Date.now() - from]);
      return works() ? (CODE as never) : offline();
    };
    const { Test, HelpPanel } = createParts({
      Test: loader('Test', () => true),
      HelpPanel: loader('HelpPanel', () => up),
    });
    const done = keepLoading([Test, HelpPanel], () => true);
    await vi.advanceTimersByTimeAsync(14_000);
    up = true;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await done).toBe(true);
    expect(asked).toEqual([
      ['Test', 0],
      ...[0, 1_000, 3_000, 7_000, 15_000].map((at) => ['HelpPanel', at]),
    ]);
  });

  // SPEC-A-3: a line on which every request hangs until its limit of 30 s.
  it('comes back to the first missing part after every failure, not after a round of all of them', async () => {
    vi.useFakeTimers();
    const from = Date.now();
    const asked: [string, number][] = [];
    let hangs = true;
    const loader = (name: string) => async () => {
      asked.push([name, Math.round((Date.now() - from) / 1_000)]);
      if (!hangs) return CODE as never;
      await new Promise((resolve) => setTimeout(resolve, 30_000));
      return offline();
    };
    const names = ['Test', 'HelpPanel', 'WithdrawDialog', 'StatusPage', 'purge', 'session-voice'];
    const parts = createParts(Object.fromEntries(names.map((n) => [n, loader(n)])));
    const done = keepLoading(partsOfATest(parts, true), () => true);
    await vi.advanceTimersByTimeAsync(80_000);
    expect(asked).toEqual([0, 31, 63].map((at) => ['Test', at]));
    hangs = false;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await done).toBe(true);
    // The status page is only of use after the test.
    expect(asked.slice(3).map(([name]) => name)).toEqual([
      ...['Test', 'HelpPanel', 'WithdrawDialog', 'purge', 'session-voice', 'StatusPage'],
    ]);
  });

  it('stops when nobody needs it any more', async () => {
    vi.useFakeTimers();
    let here = true;
    const load = vi.fn(offline);
    const done = keepLoading([createParts({ Test: load }).Test], () => here);
    await vi.advanceTimersByTimeAsync(500);
    here = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await done).toBe(false);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
