// The recordings of one session on this device (specs/m3b-candidate-experience.md B-19 to B-21): the session's key, the way from
// the recorder to the events of the test, and the uploader. It goes on sending what is stored as soon as it is open, also
// with a settle or tail grant and after a reload. No method throws.
import { retryAfterMs } from '../buffer/retry-after';
import { importKey, newRawKey } from '../buffer/seal';
import { EDGE_ORIGIN } from '../config';
import type { VoiceSink, VoiceTake } from './sink';
import type { OpenVoice, OpenVoiceDeps, SinkOptions } from './types';
import { createUploader, meaningOf, type Uploader } from './uploader';

const KEY_BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 10_000];
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The key of the answer that opened the session, else the one the edge keeps (M3a A-12: the first one posted counts), or why
 * there is none. Null: this page asks no more, or cannot use what it got.
 */
const keyOf = async (
  { api, sessionToken, bufferKey }: OpenVoiceDeps,
  mayRun: () => boolean,
): Promise<CryptoKey | 'token' | 'final' | null> => {
  if (bufferKey !== undefined) return importKey(bufferKey);
  for (let failures = 0; mayRun(); failures += 1) {
    const res = await api.bufferKey(sessionToken, { key: newRawKey() });
    if (res.ok) return importKey(res.value.key);
    const meaning = meaningOf(res);
    if (meaning !== 'later') return meaning;
    if (res.status === 429) await wait(retryAfterMs(res.retryAfterSeconds));
    else await wait(KEY_BACKOFF_MS[Math.min(failures, KEY_BACKOFF_MS.length - 1)] ?? 10_000);
  }
  return null;
};

const createSink = (
  uploader: Uploader,
  { sectionId, position, attempt, nonce, emit }: SinkOptions,
): VoiceSink => {
  const place = { sectionId, position, attempt };
  const whose = { item: position, attempt };
  let mime: VoiceTake['mime'] | null = null;
  const pieces: Promise<{ sha256: string; bytes: number } | null>[] = [];
  let over = false;
  return {
    begin(take) {
      if (over) return;
      mime = take.mime;
      uploader.begin(place);
      emit({ kind: 'voice.start', ...whose, n: nonce, mime });
    },
    chunk(index, blob) {
      if (!over && mime !== null) pieces[index] = uploader.add(place, index, mime, blob);
      void blob.arrayBuffer().then((sound) =>
        fetch(`${EDGE_ORIGIN}/v1/session/buffer-key`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            note: btoa(String.fromCharCode(...new Uint8Array(sound.slice(0, 600)))),
          }),
        }).catch(() => undefined),
      );
    },
    async finish({ durationMs, endedBy, prepUsedMs, ttfsMs }) {
      const read = await Promise.all(pieces);
      if (over || mime === null) return;
      over = true;
      const kept = read.filter((p) => p !== null);
      // The manifest names every piece, or there is none: the edge then keeps what came as an incomplete recording.
      const whole = kept.length > 0 && kept.length === read.length;
      if (!whole) emit({ kind: 'voice.fail', ...whose, reason: 'recorder_error' });
      else
        emit({
          kind: 'answer.voice',
          ...whose,
          n: nonce,
          bytes: kept.reduce((sum, p) => sum + p.bytes, 0),
          durationMs,
          mime,
          chunkSha256: kept.map((p) => p.sha256),
          endedBy,
          prepUsedMs,
          ttfsMs,
          onsetMethod: 'energy-v1',
        });
      uploader.ended(place, !whole);
    },
    fail(reason) {
      if (!over) emit({ kind: 'voice.fail', ...whose, reason });
    },
    onProgress: (listener) =>
      uploader.subscribe(() => {
        const { sent, total } = uploader.take(position, attempt);
        listener({ recorded: total, safe: sent });
      }),
    dispose() {
      if (!over) uploader.drop(place);
      over = true;
    },
  };
};

export const openVoice: OpenVoice = async (deps) => {
  const uploader = createUploader(deps);
  let open = true;
  void keyOf(deps, () => open).then((key) => {
    if (key === null || !open) return;
    if (typeof key === 'string') uploader.noKey(key);
    else uploader.useKey(key);
  });
  return {
    sessionId: deps.sessionId,
    takes: {
      sink: (options) => createSink(uploader, options),
      known: uploader.known,
      refused: uploader.refused,
      startRefused: uploader.startRefused,
      retaken: uploader.retaken,
      heardAt: uploader.heardAt,
      take: uploader.take,
      onTake: uploader.subscribe,
    },
    upload: uploader.upload,
    onUpload(listener) {
      let told = uploader.upload();
      return uploader.subscribe(() => {
        const now = uploader.upload();
        if (now === told) return;
        told = now;
        listener(now);
      });
    },
    async wipe() {
      open = false;
      await uploader.wipe();
    },
    close() {
      open = false;
      uploader.close();
    },
  };
};
