// A simulated speech-to-text vendor (specs/m5-scoring.md §4.5, AT-M5-02, AT-M5-23). No vendor is chosen (ABH-86) and none is copied: this
// is an object with the three methods of `SttProvider` (@trace/vendors), not a server, because a made-up HTTP shape would prove nothing
// (A5-42). It keeps every copy it was given until `delete`, so a test can ask what a vendor would still hold.
// In-house, node built-ins only; no Worker and no deployed code imports it. Deterministic with a seed.
import { createHash } from 'node:crypto';
import { seeded } from './sim-bedrock.mjs';

/** Before `submit` answers · after the vendor took the audio · while asking · for good · while deleting. */
export const SIM_STT_FAULTS = ['submit', 'submit_lost', 'fetch', 'failed', 'delete'];

/** A transcript that depends on the audio alone: one speaker, plain synthetic words, five to a segment. */
export const generatedTranscript = (audio) => {
  const hash = createHash('sha256').update(new Uint8Array(audio)).digest();
  const words = [
    'parcel',
    'tonight',
    'please',
    'call',
    'the',
    'store',
    'again',
    'at',
    'five',
    'today',
  ];
  const segments = Array.from({ length: 4 }, (_, s) => ({
    startMs: s * 2500,
    endMs: s * 2500 + 2200,
    speaker: 0,
    text: Array.from({ length: 5 }, (_w, w) => words[hash[s * 5 + w] % words.length]).join(' '),
  }));
  return {
    language: 'en',
    segments,
    words: segments.flatMap((seg) =>
      Array.from({ length: 5 }, (_w, w) => ({
        startMs: seg.startMs + w * 440,
        endMs: seg.startMs + w * 440 + 380,
        confPermille: 900,
      })),
    ),
    modelId: 'sim-stt-v1',
    adapterVersion: 'sim-1',
  };
};

/**
 * @param {object} [options]
 * @param {number} [options.seed]
 * @param {[number, number]} [options.durationMs] shortest and longest job; the default is 1 to 3 minutes.
 * @param {(audio: ArrayBuffer) => object} [options.transcriptOf]
 * @param {(kind: string) => Error} [options.error] builds what a method rejects with, e.g. `() => new VendorError('unavailable')`.
 * @param {() => number} [options.now] a test moves this clock instead of waiting.
 */
export function createSimStt({
  seed = 1,
  durationMs = [60_000, 180_000],
  transcriptOf = generatedTranscript,
  error = (kind) => new Error(`sim-stt: ${kind}`),
  now = Date.now,
} = {}) {
  const random = seeded(seed);
  const jobs = new Map();
  const forced = [];
  const calls = { submit: 0, fetch: 0, delete: 0 };
  let made = 0;
  /** The next forced fault, when it belongs to the method that asks. */
  const fault = (...kinds) => (kinds.includes(forced[0]) ? forced.shift() : null);

  return {
    async submit(req) {
      calls.submit += 1;
      const kind = fault('submit', 'submit_lost', 'failed');
      if (kind === 'submit') throw error('submit');
      made += 1;
      const jobRef = `simjob_${String(seed)}_${String(made).padStart(6, '0')}`;
      const [min, max] = durationMs;
      jobs.set(jobRef, {
        doneAt: now() + min + Math.round(random() * (max - min)),
        failed: kind === 'failed',
        result: transcriptOf(req.audio),
      });
      // The vendor has the audio, and the caller never learns the reference.
      if (kind === 'submit_lost') throw error('submit_lost');
      return { jobRef };
    },
    async fetch(jobRef) {
      calls.fetch += 1;
      if (fault('fetch') !== null) throw error('fetch');
      const job = jobs.get(jobRef);
      if (job === undefined) return { state: 'failed', code: 'vendor_failed' };
      if (now() < job.doneAt) return { state: 'pending' };
      if (job.failed) return { state: 'failed', code: 'vendor_failed' };
      return { state: 'done', result: structuredClone(job.result) };
    },
    async delete(jobRef) {
      calls.delete += 1;
      if (fault('delete') !== null) throw error('delete');
      jobs.delete(jobRef);
    },
    /** The next calls of the matching methods end like this, in this order. */
    failNext: (...kinds) => {
      for (const kind of kinds) {
        if (!SIM_STT_FAULTS.includes(kind)) throw new Error(`sim-stt: no fault ${kind}`);
        forced.push(kind);
      }
    },
    /** The copies the vendor still holds, by reference. */
    held: () => [...jobs.keys()],
    calls,
  };
}
