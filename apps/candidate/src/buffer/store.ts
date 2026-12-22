// The only file that touches IndexedDB (specs/m3a-session-authority.md A-12, W2-2). It keeps sealed records: ids, `seq`, a
// random IV and ciphertext. It cannot read them and does not know what they hold.
//
// Two object stores. `streams` has one row per stream a device has seen: its rank (the order of first use, so the oldest
// stream lists first), how many records and bytes it holds, and when one was last added. `records` holds the sealed
// records under [session, stream, seq], so a range is one stream in `seq` order. Every write is one transaction over
// both, so the rows always agree with the records and two tabs take turns.
//
// A browser may refuse storage (private mode, policy, quota) or never call back. Every call here is bounded in time and
// resolves with null instead of throwing or waiting for ever.

export const STORE_NAME = 'trace-candidate-buffer';
const STREAMS = 'streams';
const RECORDS = 'records';

const OPEN_WAIT_MS = 3_000;
const TX_WAIT_MS = 5_000;
/** After a failed open the next one is tried this much later: some browsers refuse only the first. */
const OPEN_AGAIN_MS = 30_000;

export interface SealedRecord {
  seq: number;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

export interface SealedStream {
  streamId: string;
  records: SealedRecord[];
}

interface StreamRow {
  sessionId: string;
  streamId: string;
  rank: number;
  events: number;
  bytes: number;
  /** Date.now() when a record was last added. */
  touched: number;
}

interface RecordRow extends SealedRecord {
  sessionId: string;
  streamId: string;
}

export interface Usage {
  events: number;
  bytes: number;
}

/** One change of one stream: keep a run of records, delete every other one, add `put` after the run. */
export interface StreamChange {
  sessionId: string;
  streamId: string;
  /** The records that stay, contiguous; null keeps none. */
  keep: { from: number; to: number; bytes: number } | null;
  put: readonly SealedRecord[];
  /** The session's cap: `put` stops at the first record that does not fit. */
  cap: Usage;
}

export type Changed =
  /** `stored`: how many of `put` fitted. `others`: what the session's other streams hold. */
  | { kind: 'done'; stored: number; others: Usage }
  /** The records to keep are not all there (another tab took them): nothing was changed. */
  | { kind: 'moved' };

export interface SealedStore {
  /** Opens the store; false when this browser refuses it. */
  ready(): Promise<boolean>;
  change(change: StreamChange): Promise<Changed | null>;
  /** The session's streams, oldest first, each in `seq` order. */
  list(sessionId: string): Promise<SealedStream[] | null>;
  drop(sessionId: string, streamId: string): Promise<true | null>;
  wipe(sessionId: string): Promise<true | null>;
  /** Deletes every session whose newest record is older than `maxAgeMs`. */
  sweep(maxAgeMs: number): Promise<true | null>;
  /** Closes the connection; a later call opens it again. */
  close(): void;
}

export const recordSize = (r: SealedRecord): number => r.iv.byteLength + r.data.byteLength;

/** An array sorts after every string and number, so [id, []] is above every key that begins with id. */
const ofSession = (sessionId: string) => IDBKeyRange.bound([sessionId], [sessionId, []]);
const ofStream = (sessionId: string, streamId: string) =>
  IDBKeyRange.bound([sessionId, streamId], [sessionId, streamId, []]);

const result = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('idb_request'));
  });

/** One connection, or null when the browser refuses, fails or does not call back in time. */
const connect = (): Promise<IDBDatabase | null> =>
  new Promise((resolve) => {
    let waiting = true;
    const finish = (db: IDBDatabase | null) => {
      if (!waiting) {
        db?.close(); // too late: nobody waits for it any more
        return;
      }
      waiting = false;
      clearTimeout(timer);
      resolve(db);
    };
    const timer = setTimeout(() => finish(null), OPEN_WAIT_MS);
    try {
      const request = globalThis.indexedDB.open(STORE_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STREAMS, { keyPath: ['sessionId', 'streamId'] });
        request.result.createObjectStore(RECORDS, { keyPath: ['sessionId', 'streamId', 'seq'] });
      };
      request.onsuccess = () => finish(request.result);
      request.onerror = () => finish(null);
    } catch {
      finish(null);
    }
  });

export const createSealedStore = (): SealedStore => {
  let opening: Promise<IDBDatabase | null> | null = null;
  let openAgainAt = -Infinity;

  const open = (): Promise<IDBDatabase | null> => {
    if (opening !== null) return opening;
    if (performance.now() < openAgainAt) return Promise.resolve(null);
    const mine = connect().then((db) => {
      const forget = () => {
        if (opening === mine) opening = null;
      };
      if (db === null) {
        openAgainAt = performance.now() + OPEN_AGAIN_MS;
        forget();
        return null;
      }
      db.onclose = forget;
      db.onversionchange = () => {
        db.close();
        forget();
      };
      return db;
    });
    opening = mine;
    return mine;
  };

  /**
   * Runs `body` in one transaction and resolves once it is committed to disk (`strict`: a power cut right after keeps
   * it), or with null when it was aborted or took too long.
   */
  const run = async <T>(
    mode: IDBTransactionMode,
    body: (streams: IDBObjectStore, records: IDBObjectStore) => Promise<T>,
  ): Promise<T | null> => {
    const db = await open();
    if (db === null) return null;
    return new Promise<T | null>((resolve) => {
      let value: T | null = null;
      let tx: IDBTransaction;
      try {
        tx = db.transaction([STREAMS, RECORDS], mode, { durability: 'strict' });
      } catch {
        opening = null; // the browser closed the connection: the next call opens a new one
        resolve(null);
        return;
      }
      const abort = () => {
        try {
          tx.abort();
        } catch {
          // already over
        }
      };
      const timer = setTimeout(() => {
        resolve(null);
        abort();
      }, TX_WAIT_MS);
      tx.oncomplete = () => {
        clearTimeout(timer);
        resolve(value);
      };
      tx.onabort = () => {
        clearTimeout(timer);
        resolve(null);
      };
      const work = async () => {
        value = await body(tx.objectStore(STREAMS), tx.objectStore(RECORDS));
      };
      work().catch(abort);
    });
  };

  const rowsOf = (streams: IDBObjectStore, sessionId: string): Promise<StreamRow[]> =>
    result(streams.getAll(ofSession(sessionId)) as IDBRequest<StreamRow[]>);

  return {
    ready: async () => (await open()) !== null,

    change: ({ sessionId, streamId, keep, put, cap }) =>
      run<Changed>('readwrite', async (streams, records) => {
        const rows = await rowsOf(streams, sessionId);
        const mine = rows.find((row) => row.streamId === streamId);
        const others: Usage = { events: 0, bytes: 0 };
        let rank = 0;
        for (const row of rows) {
          rank = Math.max(rank, row.rank);
          if (row === mine) continue;
          others.events += row.events;
          others.bytes += row.bytes;
        }
        let events = 0;
        let bytes = 0;
        if (keep === null) records.delete(ofStream(sessionId, streamId));
        else {
          const from = [sessionId, streamId, keep.from];
          const to = [sessionId, streamId, keep.to];
          const run = keep.to - keep.from + 1;
          if ((await result(records.count(IDBKeyRange.bound(from, to)))) !== run) {
            return { kind: 'moved' };
          }
          records.delete(IDBKeyRange.bound([sessionId, streamId], from, false, true));
          records.delete(IDBKeyRange.bound(to, [sessionId, streamId, []], true));
          events = run;
          bytes = keep.bytes;
        }
        let stored = 0;
        for (const record of put) {
          const size = recordSize(record);
          if (others.events + events + 1 > cap.events) break;
          if (others.bytes + bytes + size > cap.bytes) break;
          const row: RecordRow = {
            sessionId,
            streamId,
            seq: record.seq,
            iv: record.iv,
            data: record.data,
          };
          records.put(row);
          events += 1;
          bytes += size;
          stored += 1;
        }
        const row: StreamRow = {
          sessionId,
          streamId,
          rank: mine?.rank ?? rank + 1,
          events,
          bytes,
          touched: mine === undefined || stored > 0 ? Date.now() : mine.touched,
        };
        streams.put(row);
        return { kind: 'done', stored, others };
      }),

    list: (sessionId) =>
      run('readonly', async (streams, records) => {
        const rows = (await rowsOf(streams, sessionId)).sort((a, b) => a.rank - b.rank);
        const out: SealedStream[] = [];
        for (const { streamId } of rows) {
          const all = records.getAll(ofStream(sessionId, streamId)) as IDBRequest<RecordRow[]>;
          out.push({
            streamId,
            records: (await result(all)).map(({ seq, iv, data }) => ({ seq, iv, data })),
          });
        }
        return out;
      }),

    drop: (sessionId, streamId) =>
      run<true>('readwrite', (streams, records) => {
        streams.delete([sessionId, streamId]);
        records.delete(ofStream(sessionId, streamId));
        return Promise.resolve(true);
      }),

    wipe: (sessionId) =>
      run<true>('readwrite', (streams, records) => {
        streams.delete(ofSession(sessionId));
        records.delete(ofSession(sessionId));
        return Promise.resolve(true);
      }),

    sweep: (maxAgeMs) =>
      run<true>('readwrite', async (streams, records) => {
        const newest = new Map<string, number>();
        for (const row of await result(streams.getAll() as IDBRequest<StreamRow[]>)) {
          newest.set(row.sessionId, Math.max(newest.get(row.sessionId) ?? 0, row.touched));
        }
        const now = Date.now();
        for (const [sessionId, touched] of newest) {
          if (now - touched <= maxAgeMs) continue;
          streams.delete(ofSession(sessionId));
          records.delete(ofSession(sessionId));
        }
        return true;
      }),

    close() {
      const mine = opening;
      opening = null;
      void mine?.then((db) => db?.close());
    },
  };
};
