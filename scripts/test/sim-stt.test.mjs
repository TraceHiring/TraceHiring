// The simulated speech vendor (scripts/lib/sim-stt.mjs; specs/m5-scoring.md §4.5): pending, done, failed, lost references, and what it
// still holds.
import { describe, expect, it } from 'vitest';
import { createSimStt, generatedTranscript } from '../lib/sim-stt.mjs';

const audio = (text) => new TextEncoder().encode(text).buffer;
const request = (text = 'one') => ({
  audio: audio(text),
  mime: 'audio/webm;codecs=opus',
  languages: ['en', 'hi'],
  diarise: true,
});
const setup = (options = {}) => {
  let t = 0;
  const sim = createSimStt({ now: () => t, ...options });
  return { sim, move: (ms) => (t += ms) };
};

describe('a job', () => {
  it('is pending for one to three minutes, then done, and is held until it is deleted', async () => {
    const { sim, move } = setup();
    const { jobRef } = await sim.submit(request());
    expect(jobRef).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    move(59_999);
    expect(await sim.fetch(jobRef)).toEqual({ state: 'pending' });
    move(120_001);
    expect(await sim.fetch(jobRef)).toEqual({
      state: 'done',
      result: generatedTranscript(audio('one')),
    });
    expect(sim.held()).toEqual([jobRef]);
    await sim.delete(jobRef);
    expect(sim.held()).toEqual([]);
    await sim.delete(jobRef); // a second time is no error
    expect(await sim.fetch(jobRef)).toEqual({ state: 'failed', code: 'vendor_failed' });
    expect(sim.calls).toEqual({ submit: 1, fetch: 3, delete: 2 });
  });
  it('takes a time that depends on the seed alone', async () => {
    const times = async (seed) => {
      const { sim, move } = setup({ seed });
      const refs = [];
      for (const name of ['a', 'b', 'c']) refs.push((await sim.submit(request(name))).jobRef);
      const out = [];
      for (let s = 0; s <= 180; s += 5) {
        out.push((await Promise.all(refs.map((r) => sim.fetch(r)))).map((r) => r.state));
        move(5000);
      }
      expect(out.at(-1)).toEqual(['done', 'done', 'done']);
      return out;
    };
    expect(await times(3)).toEqual(await times(3));
    expect(await times(3)).not.toEqual(await times(4));
  });
  it('the same sound gives the same words, another sound others', () => {
    expect(generatedTranscript(audio('one'))).toEqual(generatedTranscript(audio('one')));
    expect(generatedTranscript(audio('one'))).not.toEqual(generatedTranscript(audio('two')));
  });
});

describe('what goes wrong', () => {
  it('a submit that fails leaves nothing; one that is lost leaves a copy nobody can name', async () => {
    const { sim } = setup();
    sim.failNext('submit', 'submit_lost');
    await expect(sim.submit(request())).rejects.toThrow('sim-stt: submit');
    expect(sim.held()).toEqual([]);
    await expect(sim.submit(request())).rejects.toThrow('submit_lost');
    expect(sim.held()).toHaveLength(1);
  });
  it('a job can fail for good and is still held', async () => {
    const { sim, move } = setup();
    sim.failNext('failed');
    const { jobRef } = await sim.submit(request());
    expect(await sim.fetch(jobRef)).toEqual({ state: 'pending' });
    move(180_000);
    expect(await sim.fetch(jobRef)).toEqual({ state: 'failed', code: 'vendor_failed' });
    expect(sim.held()).toEqual([jobRef]);
  });
  it('fetch and delete can fail once; the error is the one the test gave', async () => {
    const { sim } = setup({ error: (kind) => new RangeError(kind) });
    const { jobRef } = await sim.submit(request());
    sim.failNext('fetch', 'delete');
    await expect(sim.fetch(jobRef)).rejects.toThrow(RangeError);
    await expect(sim.delete(jobRef)).rejects.toThrow('delete');
    expect(sim.held()).toEqual([jobRef]);
    await sim.delete(jobRef);
    expect(sim.held()).toEqual([]);
  });
  it('an unknown fault is a mistake in the test', () => {
    expect(() => setup().sim.failNext('nothing')).toThrow('no fault');
  });
});
