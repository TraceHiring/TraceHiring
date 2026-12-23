// The file that touches IndexedDB (specs/m3a-session-authority.md A-12, W2-2); the recordings (voice/store.ts, M3b B-21) use its
// connection. It keeps sealed records: ids, `seq`, a random IV and ciphertext. It cannot read them and does not know what
// they hold.
//
// Two object stores. `streams` has one row per stream a device has seen: its rank (when its page first used it, so the
// oldest stream lists first, also when it could only be stored later), how many records and bytes it holds, and when one
// was last added. `records` holds the sealed records under [session, stream, seq], so a range is one stream in `seq`
// order. Every write is one transaction over both, so the rows always agree with the records and two tabs take turns.
// The row of a dropped stream stays as a mark, so that another tab, which has not heard of it, cannot store it again.
//
// A browser may refuse storage (private mode, policy, quota) or never call back. Every call here is bounded in time and
// resolves with null instead of throwing or waiting for ever. A browser that refuses storage holds nothing; one that is
// slow or fails may hold something, so its null is not an empty list (W2-16.1).

export const STORE_NAME = 'trace-candidate-buffer';
const STREAMS = 'streams';
const RECORDS = 'records';

const OPEN_WAIT_MS = 3_000;
const TX_WAIT_MS = 5_000;
/** After a refused open the next one is tried this much later: some browsers refuse only the first. */
const OPEN_AGAIN_MS = 30_000;
/** Errors of an open that mean "never here" (private mode, policy, a newer version's store), not "not now". */
const REFUSALS = ['InvalidStateError', 'NotAllowedError', 'SecurityError', 'VersionError'];

export interface SealedRecord {
  seq: number;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
  /** Whether it holds an edit: what is lost can then be counted when the key is gone (W2-16.3). Not what it says. */
  edit: boolean;
}

export interface SealedStream {
  streamId: string;
  records: SealedRecord[];
}

interface StreamRow {
  sessionId: string;
  streamId: string;
  /** The `since` of its first change, moved on where another stream has that number. */
  rank: number;
  events: number;
  bytes: number;
  /** Date.now() when a record was last added. */
  touched: number;
  /** Set for good: the stream was delivered or can no longer be, and takes no records. */
  dropped?: true;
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
  /** Date.now() when the caller first saw the stream: its place among the session's streams. */
  since: number;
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
  | { kind: 'moved' }
  /** The stream was dropped, here or in another tab: nothing is stored under it again. */
  | { kind: 'dropped' };

export interface SealedStore {
  /** Opens the store; false when this browser refuses it. */
  ready(): Promise<boolean>;
  change(change: StreamChange): Promise<Changed | null>;
  /** The session's streams, oldest first, each in `seq` order; none when the browser refuses storage. */
  list(sessionId: string): Promise<SealedStream[] | null>;
  /** Deletes a stream's records and marks it as dropped. */
  drop(sessionId: string, streamId: string): Promise<true | null>;
  wipe(sessionId: string): Promise<true | null>;
  /** Deletes every session whose newest record is older than `maxAgeMs`, or stamped more than `maxAheadMs` ahead. */
  sweep(maxAgeMs: number, maxAheadMs: number): Promise<true | null>;
  /** Closes the connection; a later call opens it again. */
  close(): void;
}

export const recordSize = (r: SealedRecord): number => r.iv.byteLength + r.data.byteLength;

/** An array sorts after every string and number, so [id, []] is above every key that begins with id. */
const ofSession = (sessionId: string) => IDBKeyRange.bound([sessionId], [sessionId, []]);
const ofStream = (sessionId: string, streamId: string) =>
  IDBKeyRange.bound([sessionId, streamId], [sessionId, streamId, []]);

export const result = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('idb_request'));
  });

/** `refused`: this browser has no storage for us. `failed`: not this time. */
type Opened = IDBDatabase | 'refused' | 'failed';

/** Opens the database, however long it takes. */
const connect = (name: string, create: (db: IDBDatabase) => void): Promise<Opened> =>
  new Promise((resolve) => {
    try {
      const request = globalThis.indexedDB.open(name, 1);
      request.onupgradeneeded = () => create(request.result);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        const why = request.error?.name;
        resolve(why === undefined || REFUSALS.includes(why) ? 'refused' : 'failed');
      };
    } catch {
      resolve('refused');
    }
  });

/** One open request. It is never abandoned: a slow one is used as soon as it is done. */
interface Opening {
  /** What came of it; undefined while it is under way. */
  got: Opened | undefined;
  /** Resolves when it is done, or after OPEN_WAIT_MS: callers wait that long for one request once, not each. */
  waited: Promise<void>;
}

/** One database of this device behind the limits above: opened when first asked, again after it was lost. */
export interface Connection {
  /** `refused` when this browser has no storage for us, `failed` when it is not there in time. */
  state(): Promise<'open' | 'refused' | 'failed'>;
  /**
   * Runs `body` in one transaction and resolves once it is committed to disk (`strict`: a power cut right after keeps
   * it), or with null when it was aborted or took too long.
   */
  run<T>(
    mode: IDBTransactionMode,
    body: (first: IDBObjectStore, second: IDBObjectStore) => Promise<T>,
  ): Promise<T | null>;
  /** A later call opens it again. */
  close(): void;
}

/** `stores`: the two object stores that `create` makes, as `run` hands them over. */
export const createConnection = (
  name: string,
  stores: readonly [string, string],
  create: (db: IDBDatabase) => void,
): Connection => {
  let opening: Opening | null = null;
  let openAgainAt = -Infinity;

  const begin = (): Opening => {
    const mine: Opening = { got: undefined, waited: Promise.resolve() };
    const forget = () => {
      if (opening === mine) opening = null;
    };
    const settled = connect(name, create).then((got) => {
      mine.got = got;
      if (got === 'failed') forget();
      else if (got === 'refused') openAgainAt = performance.now() + OPEN_AGAIN_MS;
      else if (opening !== mine)
        got.close(); // the store was closed meanwhile
      else {
        got.onclose = forget;
        got.onversionchange = () => {
          got.close();
          forget();
        };
      }
    });
    let timer: ReturnType<typeof setTimeout>;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, OPEN_WAIT_MS);
    });
    mine.waited = Promise.race([settled, limit]).then(() => clearTimeout(timer));
    return mine;
  };

  /** The connection, `refused`, or `failed` when it is not there in time. */
  const open = async (): Promise<Opened> => {
    if (opening?.got === 'refused' && performance.now() >= openAgainAt) opening = null;
    const mine = (opening ??= begin());
    await mine.waited;
    return mine.got ?? 'failed';
  };

  const run: Connection['run'] = async <T>(
    mode: IDBTransactionMode,
    body: (first: IDBObjectStore, second: IDBObjectStore) => Promise<T>,
  ): Promise<T | null> => {
    const db = await open();
    if (typeof db === 'string') return null;
    return new Promise<T | null>((resolve) => {
      let value: T | null = null;
      let tx: IDBTransaction;
      try {
        tx = db.transaction(stores, mode, { durability: 'strict' });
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
        value = await body(tx.objectStore(stores[0]), tx.objectStore(stores[1]));
      };
      work().catch(abort);
    });
  };

  return {
    async state() {
      const got = await open();
      return typeof got === 'string' ? got : 'open';
    },
    run,
    close() {
      const got = opening?.got;
      opening = null; // one still under way closes itself when it is done
      if (typeof got === 'object') got.close();
    },
  };
};

export const createSealedStore = (): SealedStore => {
  const { state, run, close } = createConnection(STORE_NAME, [STREAMS, RECORDS], (db) => {
    db.createObjectStore(STREAMS, { keyPath: ['sessionId', 'streamId'] });
    db.createObjectStore(RECORDS, { keyPath: ['sessionId', 'streamId', 'seq'] });
  });

  const rowsOf = (streams: IDBObjectStore, sessionId: string): Promise<StreamRow[]> =>
    result(streams.getAll(ofSession(sessionId)) as IDBRequest<StreamRow[]>);

  return {
    ready: async () => (await state()) === 'open',

    change: ({ sessionId, streamId, since, keep, put, cap }) =>
      run<Changed>('readwrite', async (streams, records) => {
        const rows = await rowsOf(streams, sessionId);
        const mine = rows.find((row) => row.streamId === streamId);
        if (mine?.dropped === true) return { kind: 'dropped' };
        const others: Usage = { events: 0, bytes: 0 };
        for (const row of rows) {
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
        let rank = mine?.rank ?? since;
        while (mine === undefined && rows.some((row) => row.rank === rank)) rank += 1;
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
            edit: record.edit,
          };
          records.put(row);
          events += 1;
          bytes += size;
          stored += 1;
        }
        const row: StreamRow = {
          sessionId,
          streamId,
          rank,
          events,
          bytes,
          touched: mine === undefined || stored > 0 ? Date.now() : mine.touched,
        };
        streams.put(row);
        return { kind: 'done', stored, others };
      }),

    list: async (sessionId) => {
      if ((await state()) === 'refused') return [];
      return run('readonly', async (streams, records) => {
        const rows = (await rowsOf(streams, sessionId)).sort((a, b) => a.rank - b.rank);
        const out: SealedStream[] = [];
        for (const { streamId } of rows) {
          const all = records.getAll(ofStream(sessionId, streamId)) as IDBRequest<RecordRow[]>;
          out.push({
            streamId,
            records: (await result(all)).map(({ seq, iv, data, edit }) => ({
              seq,
              iv,
              data,
              edit,
            })),
          });
        }
        return out;
      });
    },

    drop: (sessionId, streamId) =>
      run<true>('readwrite', async (streams, records) => {
        const rows = await rowsOf(streams, sessionId);
        const mine = rows.find((row) => row.streamId === streamId);
        const row: StreamRow = {
          sessionId,
          streamId,
          rank: mine?.rank ?? 0,
          events: 0,
          bytes: 0,
          // No newer than the session's records: a mark does not keep a session from the stale sweep.
          touched: mine?.touched ?? (Math.max(0, ...rows.map((r) => r.touched)) || Date.now()),
          dropped: true,
        };
        streams.put(row);
        records.delete(ofStream(sessionId, streamId));
        return true;
      }),

    wipe: (sessionId) =>
      run<true>('readwrite', (streams, records) => {
        streams.delete(ofSession(sessionId));
        records.delete(ofSession(sessionId));
        return Promise.resolve(true);
      }),

    sweep: (maxAgeMs, maxAheadMs) =>
      run<true>('readwrite', async (streams, records) => {
        const newest = new Map<string, number>();
        for (const row of await result(streams.getAll() as IDBRequest<StreamRow[]>)) {
          newest.set(row.sessionId, Math.max(newest.get(row.sessionId) ?? 0, row.touched));
        }
        const now = Date.now();
        for (const [sessionId, touched] of newest) {
          const age = now - touched;
          if (age <= maxAgeMs && age >= -maxAheadMs) continue;
          streams.delete(ofSession(sessionId));
          records.delete(ofSession(sessionId));
        }
        return true;
      }),

    close,
  };
};
