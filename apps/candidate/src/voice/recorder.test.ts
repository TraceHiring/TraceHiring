// AT-M3b-16 (B-16, B-22): the recorder. The microphone is on only while something is being recorded, every end turns it off, and
// `begin` never comes before the recorder started.
import { ClientEventV3 } from '@trace/shared/contracts/candidate';
import { VOICE_MIMES } from '@trace/shared/voice-policy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropConsent, proofFromConsent, type ConsentProof } from '../media/consent';
import { fakeMicrophone, FakeRecorder } from './fake-recorder.test-helpers';
import {
  PREP_USED_MAX_MS,
  startRecording,
  STARTS_WITHIN_MS,
  STOPS_WITHIN_MS,
  type RecordingOptions,
  type RecordingPhase,
} from './recorder';
import type { VoiceResult, VoiceSink } from './sink';

const TAKE = { item: 3, attempt: 1 } as const;

/** Writes down what it is told, in order. */
const listeningSink = () => {
  const log: string[] = [];
  const results: VoiceResult[] = [];
  const texts: Promise<string>[] = [];
  const sink: VoiceSink = {
    begin: ({ item, attempt, mime }) => void log.push(`begin ${item}/${attempt} ${mime}`),
    chunk: (index, blob) => {
      log.push(`chunk ${index}`);
      texts.push(blob.text());
    },
    finish: async (result) => {
      log.push(`finish ${result.endedBy}`);
      results.push(result);
    },
    fail: (reason) => void log.push(`fail ${reason}`),
    onProgress: () => () => undefined,
    dispose: () => void log.push('dispose'),
  };
  return { sink, log, results, texts };
};

let proof: ConsentProof;
let phases: RecordingPhase[];
const kinds = () => phases.map((p) => p.kind);
const record = (sink: VoiceSink, over: Partial<RecordingOptions> = {}) =>
  startRecording({
    consent: proof,
    take: TAKE,
    sink,
    limit: () => ({ ms: 90_000, by: 'max' }),
    prepUsedMs: () => 12_345.6,
    onPhase: (phase) => phases.push(phase),
    ...over,
  });
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.stubGlobal('navigator', {});
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  proof = proofFromConsent({ ok: true }) as ConsentProof;
  phases = [];
});
afterEach(() => {
  dropConsent();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the type of the recording', () => {
  it('is the first one the browser supports, in the order of B-16', async () => {
    expect(VOICE_MIMES).toEqual([
      'audio/webm;codecs=opus',
      'audio/ogg;codecs=opus',
      'audio/mp4;codecs=mp4a.40.2',
      'audio/mp4',
    ]);
    for (const [k, mime] of VOICE_MIMES.entries()) {
      const mic = fakeMicrophone({ supported: VOICE_MIMES.slice(k) });
      const { sink, log } = listeningSink();
      const recording = record(sink);
      await tick();
      expect(mic.recorder().options).toEqual({ mimeType: mime, audioBitsPerSecond: 32_000 });
      expect(mic.recorder().timeslice).toBe(5_000);
      expect(log).toEqual([`begin 3/1 ${mime}`]);
      recording.drop();
    }
  });

  it('is what the browser says it records, written as the edge stores it', async () => {
    fakeMicrophone();
    FakeRecorder.named = 'audio/webm; codecs="opus"';
    const { sink, log } = listeningSink();
    record(sink);
    await tick();
    expect(log).toEqual(['begin 3/1 audio/webm;codecs=opus']);
  });

  it('no supported type, or none that the edge takes: refused, without a microphone left on', async () => {
    const none = fakeMicrophone({ supported: [] });
    const first = listeningSink();
    record(first.sink);
    await tick();
    expect(none.getUserMedia).not.toHaveBeenCalled();
    expect(first.log).toEqual(['fail recorder_error']);
    expect(phases.at(-1)).toEqual({ kind: 'refused', why: 'unsupported' });

    const other = fakeMicrophone();
    FakeRecorder.named = 'audio/webm;codecs=pcm';
    const second = listeningSink();
    record(second.sink);
    await tick();
    expect(second.log).toEqual(['fail recorder_error']);
    expect(other.tracks[0]?.readyState).toBe('ended');
  });
});

describe('the start', () => {
  it('begin comes when the recorder has started, not with the prompt, and tells the preparation used by then', async () => {
    const mic = fakeMicrophone({ hold: true });
    const { sink, log, results } = listeningSink();
    let used = 1_000;
    const recording = record(sink, { prepUsedMs: () => used });
    expect(recording.phase()).toEqual({ kind: 'opening' });
    await tick(8_000);
    expect(log).toEqual([]);
    used = 9_000.4;
    mic.allow();
    await tick();
    expect(log).toEqual(['begin 3/1 audio/webm;codecs=opus']);
    expect(phases).toEqual([
      { kind: 'recording', startedAtMono: performance.now(), limitMs: 90_000 },
    ]);
    mic.recorder().piece('a');
    await recording.end('stop');
    expect(results[0]?.prepUsedMs).toBe(9_000);
  });

  it.each([
    ['NotAllowedError', 'denied', 'mic_denied'],
    ['NotFoundError', 'missing', 'recorder_error'],
  ])('%s: refused, told once, and nothing begins', async (name, why, reason) => {
    fakeMicrophone({ deny: name });
    const { sink, log } = listeningSink();
    const recording = record(sink);
    await tick();
    expect(log).toEqual([`fail ${reason}`]);
    expect(phases).toEqual([{ kind: 'refused', why }]);
    await recording.end('stop'); // nothing to end
    expect(log).toHaveLength(1);
  });

  it('its limit is what is left then, not before the prompt was answered', async () => {
    const mic = fakeMicrophone({ hold: true });
    const { sink, results } = listeningSink();
    const deadline = performance.now() + 30_000;
    record(sink, { limit: () => ({ ms: deadline - performance.now(), by: 'deadline' }) });
    await tick(20_000);
    mic.allow();
    await tick();
    expect(phases.at(-1)).toMatchObject({ kind: 'recording', limitMs: 10_000 });
    await tick(10_000);
    expect(mic.tracks[0]?.readyState).toBe('ended');
    expect(results).toMatchObject([{ durationMs: 10_000, endedBy: 'deadline' }]);
  });

  it('no time is left when the prompt is answered: nothing begins, and the microphone is off', async () => {
    const mic = fakeMicrophone({ hold: true });
    const { sink, log } = listeningSink();
    record(sink, { limit: () => ({ ms: 0, by: 'deadline' }) });
    await tick(1_000);
    mic.allow();
    await tick();
    expect(log).toEqual([]);
    expect(mic.tracks[0]?.readyState).toBe('ended');
    expect(phases).toEqual([{ kind: 'dropped' }]);
  });

  it('the consent ended just before the recorder says that it started: nothing begins', async () => {
    const mic = fakeMicrophone();
    FakeRecorder.starts = false;
    const { sink, log } = listeningSink();
    const recording = record(sink);
    await tick();
    dropConsent();
    mic.recorder().onstart?.(new Event('start')); // before the browser tells that its track is over
    await tick(STOPS_WITHIN_MS);
    expect(log).toEqual([]);
    expect(phases).toEqual([]);
    expect(recording.phase()).toEqual({ kind: 'dropped' });
    expect(mic.tracks[0]?.readyState).toBe('ended');
  });

  it('a preparation longer than the edge takes is told as the longest it takes', async () => {
    const mic = fakeMicrophone();
    const { sink, results } = listeningSink();
    const recording = record(sink, { prepUsedMs: () => 9 * 3_600_000 });
    await tick();
    mic.recorder().piece('a');
    await recording.end('stop');
    expect(results[0]?.prepUsedMs).toBe(PREP_USED_MAX_MS);
    const manifest = (prepUsedMs: number) => ({
      ...{ seq: 1, t: 1, kind: 'answer.voice', item: 3, attempt: 1, n: 'n'.repeat(22) },
      ...{ mime: 'audio/mp4', bytes: 1, chunkSha256: ['c'.repeat(64)], durationMs: 1_000 },
      ...{ endedBy: 'stop', prepUsedMs, ttfsMs: null, onsetMethod: 'energy-v1' },
    });
    expect(ClientEventV3.safeParse(manifest(PREP_USED_MAX_MS)).success).toBe(true);
    expect(ClientEventV3.safeParse(manifest(PREP_USED_MAX_MS + 1)).success).toBe(false);
  });

  it('without a proof no microphone is asked for', async () => {
    const mic = fakeMicrophone();
    const { sink } = listeningSink();
    record(sink, { consent: null });
    await tick();
    expect(mic.getUserMedia).not.toHaveBeenCalled();
    expect(phases).toEqual([{ kind: 'refused', why: 'denied' }]);
  });

  it('a recorder that never starts, or cannot be made: refused, the microphone off, no begin', async () => {
    const mic = fakeMicrophone();
    FakeRecorder.starts = false;
    const slow = listeningSink();
    record(slow.sink);
    await tick(STARTS_WITHIN_MS - 1);
    expect(slow.log).toEqual([]);
    await tick(1);
    expect(slow.log).toEqual(['fail recorder_error']);
    expect(phases.at(-1)).toEqual({ kind: 'refused', why: 'broken' });
    expect(mic.tracks[0]?.readyState).toBe('ended');
    // Its start comes after all: nobody listens any more.
    mic.recorder().onstart?.(new Event('start'));
    expect(slow.log).toHaveLength(1);

    const second = fakeMicrophone();
    FakeRecorder.breaks = true;
    const broken = listeningSink();
    record(broken.sink);
    await tick();
    expect(broken.log).toEqual(['fail recorder_error']);
    expect(second.tracks[0]?.readyState).toBe('ended');
  });
});

describe('the end', () => {
  /** A recording with one piece, and a rest in the encoder. */
  const running = async (over: Partial<RecordingOptions> = {}) => {
    const mic = fakeMicrophone();
    const heard = listeningSink();
    const recording = record(heard.sink, over);
    await tick();
    mic.recorder().rest = 'rest';
    await tick(4_000);
    mic.recorder().piece('one');
    return { mic, recording, ...heard };
  };
  const BEGUN = 'begin 3/1 audio/webm;codecs=opus';

  it('"Stop and save": the microphone goes off at once, then the last piece and the result', async () => {
    const { mic, recording, log, results, texts } = await running();
    await tick(2_000);
    const done = recording.end('stop');
    expect(mic.tracks[0]?.readyState).toBe('ended');
    expect(recording.phase()).toEqual({ kind: 'ending' });
    await done;
    expect(log).toEqual([BEGUN, 'chunk 0', 'chunk 1', 'finish stop']);
    expect(await Promise.all(texts)).toEqual(['one', 'rest']);
    expect(results).toEqual([
      { durationMs: 6_000, endedBy: 'stop', prepUsedMs: 12_346, ttfsMs: null },
    ]);
    expect(kinds()).toEqual(['recording', 'ending', 'ended']);
    expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it.each(['max', 'deadline'] as const)('ends by itself at its limit (%s)', async (by) => {
    const { mic, log, results } = await running({ limit: () => ({ ms: 10_000, by }) });
    await tick(5_999);
    expect(mic.tracks[0]?.readyState).toBe('live');
    await tick(1);
    expect(mic.tracks[0]?.readyState).toBe('ended');
    expect(log.at(-1)).toBe(`finish ${by}`);
    expect(results[0]?.durationMs).toBe(10_000);
  });

  it('a late timer gives no more than the limit', async () => {
    const { recording, results } = await running({ limit: () => ({ ms: 10_000, by: 'max' }) });
    // The device slept: the clock is far on, and no timer has run yet.
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 60_000);
    await recording.end('stop');
    expect(results[0]?.durationMs).toBe(10_000);
    vi.restoreAllMocks();
  });

  it('two ends are one: the first says why', async () => {
    const { recording, log } = await running();
    await Promise.all([recording.end('pause'), recording.end('stop')]);
    expect(log.filter((l) => l.startsWith('finish'))).toEqual(['finish pause']);
  });

  it('a microphone that is unplugged: what was recorded is kept and the failure is told (E2)', async () => {
    const { mic, log } = await running();
    mic.tracks[0]?.unplug();
    await tick();
    expect(log).toEqual([BEGUN, 'chunk 0', 'fail track_ended', 'chunk 1', 'finish failure']);
    expect(phases.at(-1)).toEqual({ kind: 'ended', by: 'failure' });
  });

  it('a recorder that breaks: the same', async () => {
    const { mic, log } = await running();
    mic.recorder().onerror?.(new Event('error'));
    await tick();
    expect(log.slice(2)).toEqual(['fail recorder_error', 'chunk 1', 'finish failure']);
    expect(mic.tracks[0]?.readyState).toBe('ended');
  });

  it('a recorder that never says it stopped is not waited for', async () => {
    const { recording, log } = await running();
    FakeRecorder.stops = false;
    void recording.end('stop');
    await tick(STOPS_WITHIN_MS - 1);
    expect(log.at(-1)).toBe('chunk 0');
    await tick(1);
    expect(log.at(-1)).toBe('finish stop');
  });

  it.each([
    ['with sound left in the encoder', 'rest'],
    ['with nothing left in it', null],
  ])(
    'the consent ends with the session, %s: the microphone is off, and nothing is told',
    async (_name, rest) => {
      const { mic, log, recording } = await running();
      mic.recorder().rest = rest;
      dropConsent();
      await tick(STOPS_WITHIN_MS);
      expect(mic.tracks[0]?.readyState).toBe('ended');
      expect(log).toEqual([BEGUN, 'chunk 0']);
      expect(recording.phase()).toEqual({ kind: 'dropped' });
    },
  );

  it('the screen goes away: the same', async () => {
    const { mic, log, recording } = await running();
    recording.drop();
    await tick(STOPS_WITHIN_MS);
    expect(mic.tracks[0]?.readyState).toBe('ended');
    expect(log).toEqual([BEGUN, 'chunk 0']);
    await recording.end('stop');
    expect(log).toHaveLength(2);
  });

  it('a recording that is ending when the screen goes away still hands over its end (a pause)', async () => {
    const { recording, log } = await running();
    const done = recording.end('pause');
    recording.drop();
    await done;
    expect(log.at(-1)).toBe('finish pause');
  });
});

describe('a prompt that is answered late', () => {
  it.each(['pause', 'screen', 'consent'] as const)(
    'after the end (%s): the stream is stopped, nothing begins and nothing is told',
    async (how) => {
      const mic = fakeMicrophone({ hold: true });
      const { sink, log } = listeningSink();
      const recording = record(sink);
      await tick();
      if (how === 'pause') await recording.end('pause');
      else if (how === 'screen') recording.drop();
      else dropConsent();
      mic.allow();
      await tick(STARTS_WITHIN_MS);
      expect(mic.tracks[0]?.readyState).toBe('ended');
      expect(mic.recorders).toHaveLength(0);
      expect(log).toEqual([]);
      expect(recording.phase()).toEqual({ kind: 'dropped' });
    },
  );

  it('a refusal after the consent ended is not told either', async () => {
    const mic = fakeMicrophone({ hold: true, deny: 'NotAllowedError' });
    const { sink, log } = listeningSink();
    record(sink);
    await tick();
    dropConsent();
    mic.allow();
    await tick();
    expect(log).toEqual([]);
    expect(phases).toEqual([]);
  });
});
