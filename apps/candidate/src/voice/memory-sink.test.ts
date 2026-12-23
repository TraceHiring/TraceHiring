// The practice recording (specs/m3b-candidate-experience.md B-2, B-6): in the memory of this page, and gone when it is let go.
import { expect, it, vi } from 'vitest';
import { createMemorySink } from './memory-sink';

const TAKE = { item: 1, attempt: 1, mime: 'audio/webm;codecs=opus' } as const;

it('holds the sound for the playback until it is let go, and tells nobody afterwards', async () => {
  const sink = createMemorySink();
  const told = vi.fn();
  sink.onProgress(told);
  expect(sink.sound()).toBeNull();
  sink.begin(TAKE);
  sink.chunk(0, new Blob(['one ']));
  sink.chunk(1, new Blob(['two']));
  expect(await sink.sound()?.text()).toBe('one two');
  expect(told).toHaveBeenLastCalledWith({ recorded: 2, safe: 2 });
  told.mockClear();
  sink.dispose();
  expect(sink.sound()).toBeNull();
  sink.begin(TAKE);
  expect(told).not.toHaveBeenCalled();
});

it('a new recording takes the place of the one before', async () => {
  const sink = createMemorySink();
  sink.begin(TAKE);
  sink.chunk(0, new Blob(['old']));
  sink.begin(TAKE);
  sink.chunk(0, new Blob(['new']));
  expect(await sink.sound()?.text()).toBe('new');
});
