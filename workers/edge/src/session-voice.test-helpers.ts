// A voice session for the tests: the events of a recording, its chunks, and the state a test reads back. The recordings are
// voice.test-helpers.ts's synthetic containers. `VoicePage` plays the candidate's page on the bare core.
import { VoiceMirror, type VoiceView } from '@trace/shared/contracts/m3b';
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
import { voiceObjectKey, type VoiceMime } from '@trace/shared/voice-policy';
import { sha256HexBytes } from './encoding.js';
import { serveNonce } from './edge.test-helpers.js';
import type { EventsResult, SessionAuth, StartInput, VoiceChunkResult } from './session-core.js';
import type { VoiceAttempt } from './session-voice.js';
import {
  AUTH,
  coreHarness,
  heartbeat,
  makePackageV3,
  startCoreV3,
  VOICE,
  VOICE_POSITIONS,
  type CoreHarness,
} from './session.test-helpers.js';
import { ORG, SESSION } from './token.test-helpers.js';
import { cut, webm } from './voice.test-helpers.js';

export const WEBM: VoiceMime = 'audio/webm;codecs=opus';
export const [Q1, Q2] = VOICE_POSITIONS;
export const S = 1000;

export const vStart = (seq: number, item: number, over: Partial<Record<string, unknown>> = {}) =>
  ({
    ...{ seq, t: seq * 100, kind: 'voice.start', item, n: serveNonce(item) },
    ...{ attempt: 1, mime: WEBM, ...over },
  }) as ClientEventV3;

export const hashes = (chunks: readonly Uint8Array[]): Promise<string[]> =>
  Promise.all(chunks.map((c) => sha256HexBytes(c)));

export const manifest = async (
  seq: number,
  item: number,
  chunks: readonly Uint8Array[],
  over: Partial<Record<string, unknown>> = {},
) =>
  ({
    ...{ seq, t: seq * 100, kind: 'answer.voice', item, n: serveNonce(item), attempt: 1 },
    bytes: chunks.reduce((n, c) => n + c.length, 0),
    ...{ durationMs: 10_000, mime: WEBM, chunkSha256: await hashes(chunks), endedBy: 'stop' },
    ...{ prepUsedMs: 4_000, ttfsMs: 700, onsetMethod: 'energy-v1' },
    ...over,
  }) as ClientEventV3;

/** Ten seconds in two chunks, as MediaRecorder cuts them. */
export const take = (seed = 1, seconds = 10, chunks = 2): Uint8Array[] =>
  cut(webm(seconds, seed), chunks);

/** The key of an attempt's recording, by its place in the draw (W0-20). */
export const recordingKey = (
  drawPosition: number,
  attempt: number,
  mime: VoiceMime = WEBM,
): string =>
  voiceObjectKey({ orgId: ORG, sessionId: SESSION, sectionId: VOICE, drawPosition, attempt }, mime);
export const partsLeft = (h: Pick<CoreHarness, 'evidence'>): string[] =>
  [...h.evidence.objects.keys()].filter((k) => k.startsWith('voice-parts/'));
export const recordings = (h: Pick<CoreHarness, 'evidence'>): string[] =>
  [...h.evidence.objects.keys()].filter((k) => k.includes('/voice/'));

/** One page of a running session: it numbers its own events. */
export class VoicePage {
  seq = 0;
  auth: SessionAuth = AUTH;
  constructor(
    readonly h: CoreHarness,
    public stream: string,
  ) {}

  send(...events: ClientEventV3[]): Promise<EventsResult> {
    return this.h.core.events(this.auth, { streamId: this.stream, events });
  }
  async must(...events: ClientEventV3[]): Promise<Extract<EventsResult, { ok: true }>> {
    const out = await this.send(...events);
    if (!out.ok) throw new Error(`events refused: ${out.error}`);
    return out;
  }
  next(): number {
    this.seq += 1;
    return this.seq;
  }
  start(item: number, over = {}): Promise<Extract<EventsResult, { ok: true }>> {
    return this.must(vStart(this.next(), item, over));
  }
  async finish(item: number, chunks: readonly Uint8Array[], over = {}) {
    return this.must(await manifest(this.next(), item, chunks, over));
  }
  async chunk(
    item: number,
    index: number,
    body: Uint8Array,
    over: { attempt?: number; mime?: VoiceMime; sha256?: string } = {},
  ): Promise<VoiceChunkResult> {
    const sha256 = over.sha256 ?? (await sha256HexBytes(body));
    const { attempt = 1, mime = WEBM } = over;
    const chunk = { position: item, attempt, chunk: index, mime, sha256, body };
    return this.h.core.voiceChunk(this.auth, chunk);
  }
  async upload(item: number, chunks: readonly Uint8Array[], attempt = 1): Promise<void> {
    for (const [i, body] of chunks.entries()) {
      const out = await this.chunk(item, i, body, { attempt });
      if (!out.ok) throw new Error(`chunk ${i} refused: ${out.error}`);
    }
  }
  /** Time goes by with the page's heartbeat every 10 s. */
  async wait(ms: number): Promise<void> {
    const end = this.h.clock.ms + ms;
    while (this.h.clock.ms + 10 * S < end) {
      this.h.clock.ms += 10 * S;
      await this.must(heartbeat(this.next()));
    }
    this.h.clock.ms = end;
    await this.must(heartbeat(this.next()));
  }
  /** What the page is told about its attempts. */
  async voice(): Promise<VoiceView[]> {
    const out = await this.must(heartbeat(this.next()));
    return out.voice ?? [];
  }
  submit() {
    return this.h.core.submit(this.auth, { streamId: this.stream, finalSeq: this.seq });
  }
  /** Reads a question as a page does that opens or reloads it. */
  serve(item: number) {
    return this.#item(item, false);
  }
  /** Asks for the retake (W1-19). */
  retake(item: number) {
    return this.#item(item, true);
  }
  async #item(item: number, retake: boolean) {
    const out = await this.h.core.item(this.auth, item, undefined, retake);
    if (!out.ok || !('v2' in out)) throw new Error(`item: ${JSON.stringify(out)}`);
    return out.v2;
  }
}

/** A running session with the first voice question served. */
export const voicePage = async (
  options: Parameters<typeof makePackageV3>[0] = {},
  start: Partial<StartInput> = {},
  newNonce?: (position: number) => string,
  pkg = makePackageV3(options),
): Promise<VoicePage> => {
  const h = await coreHarness(pkg, newNonce);
  const { view } = await startCoreV3(h, start);
  const page = new VoicePage(h, view.streamId);
  await page.serve(Q1);
  return page;
};

export const stored = (h: CoreHarness, item: number, attempt = 1): VoiceAttempt => {
  const a = h.kv.get<VoiceAttempt>(`voice:${String(item).padStart(3, '0')}:${attempt}`);
  if (a === undefined) throw new Error('no attempt');
  return a;
};
/** Fires every alarm due now, or the next `n` ones wherever they lie. */
export const alarms = async (h: CoreHarness, n = 0): Promise<void> => {
  for (let k = 0; k < n && h.alarm.at !== null; k += 1) {
    h.clock.ms = Math.max(h.clock.ms, h.alarm.at);
    await h.core.alarm();
  }
  for (let k = 0; h.alarm.at !== null && h.alarm.at <= h.clock.ms; k += 1) {
    if (k === 20) throw new Error('alarm loop');
    await h.core.alarm();
  }
};
export const voiceRows = (message: unknown) =>
  ((message as { voice?: unknown[] }).voice ?? []).map((v) => VoiceMirror.parse(v));
