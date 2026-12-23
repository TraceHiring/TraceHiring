// The recordings of the running session (specs/m3b-candidate-experience.md B-20, B-21): one at a time, also while the code for
// them is still loading.
import { describe, expect, it, vi } from 'vitest';
import { createSessionVoices } from './session-voices';
import type { OpenVoice, SessionVoice, VoiceTakes, VoiceUpload } from './voice/types';

const api = {} as never;
const session = (sessionId: string, sessionToken = 't') => ({ sessionId, sessionToken });
const setup = () => {
  const log: string[] = [];
  const pending: (() => void)[] = [];
  let tell: (upload: VoiceUpload) => void = () => undefined;
  const openVoice: OpenVoice = ({ sessionId }) =>
    new Promise((resolve) => {
      log.push(`open ${sessionId}`);
      const voice: SessionVoice = {
        sessionId,
        upload: () => ({ kind: 'sending', sent: 0, total: 1 }),
        onUpload: (listener) => {
          tell = listener;
          return () => void log.push(`off ${sessionId}`);
        },
        wipe: async () => void log.push(`wipe ${sessionId}`),
        close: () => void log.push(`close ${sessionId}`),
        takes: {} as VoiceTakes, // this file only passes it on
      };
      pending.push(() => resolve(voice));
    });
  const voices = createSessionVoices(openVoice, api);
  return { log, voices, arrive: () => pending.shift()?.(), tell: (u: VoiceUpload) => tell(u) };
};

describe('session voices', () => {
  it('opens a session once, tells what it has to send, and forgets it when it closes', async () => {
    const { log, voices, arrive, tell } = setup();
    const listener = vi.fn();
    voices.subscribe(listener);
    const both = Promise.all([voices.open(session('a')), voices.open(session('a'))]);
    arrive();
    const [one, two] = await both;
    expect(one).toBe(two);
    expect(voices.upload()).toEqual({ kind: 'sending', sent: 0, total: 1 });
    tell({ kind: 'done' });
    expect(voices.upload()).toEqual({ kind: 'done' });
    expect(listener).toHaveBeenCalled();
    voices.close();
    expect(voices.upload()).toEqual({ kind: 'none' });
    await Promise.resolve();
    await Promise.resolve();
    expect(log).toEqual(['open a', 'off a', 'close a']);
  });

  it('what is closed or wiped while it loads is closed or wiped when it comes, and never used', async () => {
    const { log, voices, arrive } = setup();
    const late = voices.open(session('a'));
    const wiped = voices.wipe();
    arrive();
    expect(await late).toBeNull();
    await wiped;
    expect(log).toEqual(['open a', 'wipe a']);
    expect(voices.upload()).toEqual({ kind: 'none' });
  });

  it('another session, or a new token, closes the one before', async () => {
    const { log, voices, arrive } = setup();
    for (const next of [session('a'), session('b'), session('b', 'grant')]) {
      const opened = voices.open(next);
      arrive();
      await opened;
    }
    await Promise.resolve();
    expect(log.filter((l) => l.startsWith('close'))).toEqual(['close a', 'close b']);
  });

  it('code that cannot be loaded leaves nothing behind, and the next try starts anew', async () => {
    let works = false;
    const open = vi.fn<OpenVoice>(async () => {
      if (!works) throw new Error('chunk');
      return { sessionId: 'a', upload: () => ({ kind: 'none' }) } as unknown as SessionVoice;
    });
    const voices = createSessionVoices(open, api);
    expect(await voices.open(session('a'))).toBeNull();
    await voices.wipe();
    works = true;
    await voices.open(session('a')).catch(() => undefined);
    expect(open).toHaveBeenCalledTimes(2);
  });

  // Rule 8: what the edge did not take the start of never leaves the device, however late the code for it comes.
  it('a start that was not taken is told before anybody gets the recordings, also after code that was missing', async () => {
    const told: string[] = [];
    let works = false;
    const voice = {
      ...{ sessionId: 'a', upload: () => ({ kind: 'none' }), onUpload: () => () => undefined },
      takes: { startRefused: (p: number, n: number) => void told.push(`not begun ${p}/${n}`) },
    } as unknown as SessionVoice;
    const voices = createSessionVoices(async ({ sessionId }) => {
      if (!works) throw new Error('chunk');
      told.push(`open ${sessionId}`);
      return voice;
    }, api);
    expect(await voices.open({ ...session('a'), notBegun: [[2, 1]] })).toBeNull();
    works = true;
    // The test screen asks, which knows nothing of it.
    const screen = voices.open(session('a')).then(() => told.push('the screen has them'));
    await screen;
    await voices.open(session('a'));
    expect(told).toEqual(['open a', 'not begun 2/1', 'the screen has them']);
    // Told while they are open: at once.
    await voices.open({ ...session('a'), notBegun: [[3, 1]] });
    expect(told.at(-1)).toBe('not begun 3/1');
  });
});
