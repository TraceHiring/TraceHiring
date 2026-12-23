// One session's encrypted buffer on this device (specs/m3a-session-authority.md A-12, §7, W2-10, W2-12). The outbox hands
// it the unacknowledged events of its stream on every change; this module makes the stored copy equal to them. The
// stored records of a stream are always a contiguous run from its first unacknowledged event, after every single
// write, so what is found after a power cut can be carried as it is.
//
// Work runs one job at a time. A sync that has not started yet takes the newer events of the same stream instead of
// queueing again, so fast typing costs one write at a time. Nothing here throws, and nothing here is logged.
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
import { isOffline } from '../api';
import { retryAfterMs } from './retry-after';
import { encodeEvent, importKey, newRawKey, sealedSize, sealEvent, unsealEvent } from './seal';
import { createSealedStore, recordSize, type SealedRecord, type Usage } from './store';
import type { BufferStatus, DeleteStaleStores, OpenBuffer, StreamTail } from './types';

/** Per session, over all its streams (§7). */
export const BUFFER_CAP: Usage = { bytes: 5 * 1024 * 1024, events: 20_000 };

/** The session cap of 3 h, the credit cap and the tail window, rounded up (R3 SEC2-2). */
const STALE_AFTER_MS = 4 * 60 * 60_000;
/** A session stamped further ahead than this was stored under a wrong clock: its age is not known. */
const AHEAD_MS = 5 * 60_000;
const KEY_BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 10_000];
/** A write that takes longer shows the device as not saving until it is done (W2-10). */
const SLOW_MS = 1_000;
/** After a failed write, how long only appending waits before the next try. */
const WRITE_AGAIN_MS = 5_000;

/** A stored event: the same object the caller passed, and its sealed size. */
interface Kept {
  event: ClientEventV3;
  size: number;
}

export const openBuffer: OpenBuffer = ({ api, sessionToken, sessionId }) => {
  const store = createSealedStore();
  const listeners = new Set<(status: BufferStatus) => void>();

  let key: CryptoKey | null = null;
  /** Resolves when the key given last by an answer is imported and what waited for it is queued. */
  let importing: Promise<void> = Promise.resolve();
  let adopting = false;
  let posting = false;
  let keyFailures = 0;
  let keyRetry: ReturnType<typeof setTimeout> | undefined;
  /** The key was refused for good, or this browser cannot use it. */
  let refused = false;

  /** The newest events of each stream, oldest stream first: what the stored copy has to become. */
  const latest = new Map<string, readonly ClientEventV3[]>();
  /** When this page first saw each stream, which may be long before the key or the disk lets it be stored. */
  const since = new Map<string, number>();
  /** What this page knows to be stored. The store checks it, since another tab may have changed it. */
  const known = new Map<string, Map<number, Kept>>();
  /** Streams that hold only the first part of their events, because a cap was reached. */
  const partial = new Set<string>();
  /** Streams dropped here or found dropped: never stored or read again. */
  const dropped = new Set<string>();
  /** Those of them the device could not drop yet. */
  const undropped = new Set<string>();
  let others: Usage = { events: 0, bytes: 0 };
  let failing = false;
  let writeAgainAt = -Infinity;
  let slow = false;
  let closed = false;
  let wiped = false;

  let status: BufferStatus = 'waiting';
  const refresh = () => {
    if (wiped) return;
    const next: BufferStatus =
      refused || failing || slow
        ? 'off'
        : key === null
          ? 'waiting'
          : partial.size > 0
            ? 'full'
            : 'saving';
    if (next === status) return;
    status = next;
    for (const listener of [...listeners]) listener(next);
  };

  // ---- jobs ------------------------------------------------------------------------------------------------------

  let chain: Promise<unknown> = Promise.resolve();
  /** The last queued job if it is a sync that has not started: it can still take newer events. */
  let open: { streamId: string; done: Promise<void> } | null = null;
  const queue = <T>(job: () => Promise<T>): Promise<T> => {
    open = null;
    const done = chain.then(job);
    chain = done.catch(() => undefined);
    return done;
  };

  const queueSync = (streamId: string): Promise<void> => {
    if (open?.streamId === streamId) return open.done;
    const done = queue(async () => {
      if (open?.done === done) open = null;
      const events = latest.get(streamId);
      if (events === undefined || key === null || wiped) return;
      const timer = setTimeout(() => {
        slow = true;
        refresh();
      }, SLOW_MS);
      try {
        await apply(key, streamId, events);
      } catch {
        fail();
      }
      clearTimeout(timer);
      slow = false;
      refresh();
    });
    open = { streamId, done };
    return done;
  };

  const fail = () => {
    failing = true;
    writeAgainAt = performance.now() + WRITE_AGAIN_MS;
  };

  const forget = (streamId: string) => {
    dropped.add(streamId);
    latest.delete(streamId);
    known.delete(streamId);
    partial.delete(streamId);
  };

  const dropStored = async (streamId: string): Promise<void> => {
    if ((await store.drop(sessionId, streamId)) === null) undropped.add(streamId);
    else undropped.delete(streamId);
  };

  /** Seals the first events that fit beside `used`; the size of each is known before it is sealed. */
  const sealWhatFits = async (
    k: CryptoKey,
    streamId: string,
    events: readonly ClientEventV3[],
    used: Usage,
  ): Promise<SealedRecord[]> => {
    let { events: count, bytes } = used;
    const jobs: Promise<SealedRecord>[] = [];
    for (const event of events) {
      count += 1;
      bytes += sealedSize(encodeEvent(event));
      if (count > BUFFER_CAP.events || bytes > BUFFER_CAP.bytes) break;
      jobs.push(sealEvent(k, sessionId, streamId, event));
    }
    return Promise.all(jobs);
  };

  /** Makes the stored copy of one stream equal to `events`, or to as many of the first of them as fit. */
  const apply = async (
    k: CryptoKey,
    streamId: string,
    events: readonly ClientEventV3[],
  ): Promise<void> => {
    // Once more after another tab moved a record, and once more when it made room.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const have = known.get(streamId);
      const next = new Map<number, Kept>();
      let bytes = 0;
      for (const event of events) {
        const kept = have?.get(event.seq);
        if (kept?.event !== event) break;
        next.set(event.seq, kept);
        bytes += kept.size;
      }
      const rest = events.slice(next.size);
      const trims = have !== undefined && have.size > next.size;
      if (rest.length === 0 && have !== undefined && !trims) return;
      if (failing && !trims && performance.now() < writeAgainAt) return;
      const first = events[0];
      const keep =
        first === undefined || next.size === 0
          ? null
          : { from: first.seq, to: first.seq + next.size - 1, bytes };
      const put = await sealWhatFits(k, streamId, rest, {
        events: others.events + next.size,
        bytes: others.bytes + bytes,
      });
      const place = { sessionId, streamId, since: since.get(streamId) ?? Date.now() };
      const change = { ...place, keep, cap: BUFFER_CAP };
      const done = await store.change({ ...change, put });
      if (done === null) {
        fail();
        // What must not stay (it was acknowledged or renumbered) goes even if nothing new can be written.
        if (trims && (await store.change({ ...change, put: [] }))?.kind === 'done') {
          known.set(streamId, next);
        }
        return;
      }
      if (done.kind === 'dropped') {
        forget(streamId);
        failing = false;
        return;
      }
      if (done.kind === 'moved') {
        known.delete(streamId);
        continue;
      }
      for (const [i, record] of put.slice(0, done.stored).entries()) {
        const event = rest[i];
        if (event !== undefined) next.set(event.seq, { event, size: recordSize(record) });
      }
      known.set(streamId, next);
      failing = false;
      const guess = others;
      others = done.others;
      if (next.size === events.length) {
        partial.delete(streamId);
        return;
      }
      partial.add(streamId);
      const roomGrew = others.events < guess.events || others.bytes < guess.bytes;
      if (!roomGrew) return;
    }
  };

  // ---- the key ---------------------------------------------------------------------------------------------------

  const stopRetry = () => {
    if (keyRetry !== undefined) clearTimeout(keyRetry);
    keyRetry = undefined;
  };

  const adopt = (raw: string): void => {
    stopRetry();
    adopting = true;
    importing = importKey(raw).then(async (imported) => {
      adopting = false;
      if (wiped || key !== null) return;
      if (imported === null) {
        refused = true;
        refresh();
        return;
      }
      key = imported;
      refused = false;
      const waited = closed ? [] : [...latest.keys()].map(queueSync);
      if (closed) return;
      if (waited.length === 0) {
        await queue(async () => {
          failing = !(await store.ready());
        });
      } else await Promise.all(waited);
      refresh();
    });
  };

  const later = (ms: number) => {
    keyRetry = setTimeout(() => void post(), ms);
  };

  /** Posts a new key and adopts the answer's. Every try makes its own key, so none is kept between tries. */
  const post = async (): Promise<void> => {
    stopRetry();
    if (posting || adopting || key !== null || closed || wiped) return;
    posting = true;
    const res = await api.bufferKey(sessionToken, { key: newRawKey() });
    posting = false;
    if (adopting || key !== null || closed || wiped) return;
    if (res.ok) return adopt(res.value.key);
    if (res.status === 429) return later(retryAfterMs(res.retryAfterSeconds));
    if (isOffline(res)) {
      keyFailures += 1;
      return later(KEY_BACKOFF_MS[Math.min(keyFailures, KEY_BACKOFF_MS.length) - 1] ?? 10_000);
    }
    refused = true; // the session is over or the token no longer counts
    refresh();
  };

  // ---- the buffer --------------------------------------------------------------------------------------------------

  return {
    sessionId,
    status: () => status,
    onStatus(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    useKey(bufferKey) {
      // The edge keeps the first key for the whole session, so a confirmed one never changes.
      if (key !== null || adopting || closed || wiped) return;
      if (bufferKey === undefined) void post();
      else adopt(bufferKey);
    },
    sync({ streamId, events }) {
      if (closed || wiped || dropped.has(streamId)) return Promise.resolve();
      latest.set(streamId, [...events]);
      if (!since.has(streamId)) since.set(streamId, Date.now());
      if (key === null) return Promise.resolve();
      const done = queueSync(streamId);
      return status === 'off' ? Promise.resolve() : done;
    },
    async stored() {
      await importing;
      return queue(async () => {
        const k = key;
        if (k === null || wiped) return [];
        for (const streamId of undropped) await dropStored(streamId);
        const streams = await store.list(sessionId);
        if (streams === null) return null;
        const out: StreamTail[] = [];
        for (const { streamId, records } of streams) {
          if (dropped.has(streamId)) continue;
          const opened = await Promise.all(
            records.map((record) => unsealEvent(k, sessionId, streamId, record)),
          );
          const mine = known.get(streamId);
          const seen = new Map<number, Kept>();
          const events: ClientEventV3[] = [];
          for (const [i, record] of records.entries()) {
            const event = opened[i];
            const before = events.at(-1);
            if (event == null || (before !== undefined && record.seq !== before.seq + 1)) break;
            // The caller's own object if it is stored here, so a later sync sees it as unchanged.
            const kept = mine?.get(record.seq) ?? { event, size: recordSize(record) };
            seen.set(record.seq, kept);
            events.push(kept.event);
          }
          if (mine === undefined && events.length === records.length) known.set(streamId, seen);
          if (events.length > 0) out.push({ streamId, events });
        }
        return out;
      });
    },
    async lockedEdits() {
      await importing;
      return queue(async () => {
        if (key !== null || wiped) return 0;
        const streams = await store.list(sessionId);
        if (streams === null) return null;
        return streams.flatMap(({ records }) => records.filter((r) => r.edit)).length;
      });
    },
    dropStream(streamId) {
      forget(streamId);
      return queue(async () => {
        await dropStored(streamId);
        forget(streamId); // a sync that was running then has noted it again
        // The room it leaves goes to the streams a cap cut short.
        const waiting = closed ? [] : [...partial];
        for (const id of waiting) {
          const events = latest.get(id);
          if (key === null || events === undefined) continue;
          others = { events: 0, bytes: 0 };
          await apply(key, id, events).catch(fail);
        }
        refresh();
      });
    },
    wipe() {
      wiped = true;
      stopRetry();
      latest.clear();
      return queue(async () => {
        await store.wipe(sessionId);
        known.clear();
        key = null;
        store.close();
      });
    },
    close() {
      closed = true;
      stopRetry();
      void queue(() => {
        store.close();
        return Promise.resolve();
      });
    },
  };
};

export const deleteStaleStores: DeleteStaleStores = async () => {
  const store = createSealedStore();
  await store.sweep(STALE_AFTER_MS, AHEAD_MS);
  store.close();
};
