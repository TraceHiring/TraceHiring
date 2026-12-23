// The recordings that wait on this device (specs/m3b-candidate-experience.md B-21, §11): the second file that may use IndexedDB,
// under the rules of buffer/store.ts. It keeps sealed pieces: whose they are, their place, a random IV and ciphertext. It
// cannot open them and does not know what they hold. Beside them stand only times (when a recording was last added to, and
// when the edge took its start) and the sizes of the sealed pieces, so the cap is kept without reading one.
//
// `takes` has one row per recording, `pieces` one per piece, both under [session, position, attempt]. Every write is one
// transaction over both, so two tabs take turns. No call throws or waits for ever: null means "not now".
import { createConnection, result } from '../buffer/store';

export const VOICE_STORE_NAME = 'trace-candidate-voice';
const TAKES = 'takes';
const PIECES = 'pieces';
/** Over every session on this device (B-21). */
export const VOICE_CAP_BYTES = 25 * 1024 * 1024;

export interface VoicePlace {
  sectionId: string;
  /** Over the whole test. */
  position: number;
  attempt: 1 | 2;
}
export interface SealedPiece {
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}
export interface StoredTake extends VoicePlace {
  /** The edge acknowledged the start of this recording: only then may a piece leave the device. */
  acknowledged: boolean;
  /** The numbers of its pieces, ascending. */
  chunks: number[];
}

interface TakeRow extends VoicePlace {
  sessionId: string;
  /** Date.now() when a piece was last added. */
  touched: number;
  /** Date.now() when this device learned that the edge has the start; null before. */
  acknowledgedAt: number | null;
  /** The sealed size of each piece that is here, by its number. */
  sizes: Record<number, number>;
}
interface PieceRow extends SealedPiece {
  sessionId: string;
  position: number;
  attempt: number;
  chunk: number;
}

export interface VoiceStore {
  /** `full`: the cap is reached and nothing was stored. */
  put(
    sessionId: string,
    place: VoicePlace,
    chunk: number,
    piece: SealedPiece,
    cap?: number,
  ): Promise<'stored' | 'full' | null>;
  acknowledge(sessionId: string, place: VoicePlace): Promise<true | null>;
  /** The session's recordings by position and attempt; none when the browser refuses storage. */
  list(sessionId: string): Promise<StoredTake[] | null>;
  /** One piece; `piece: null` when it is not there. */
  read(
    sessionId: string,
    place: VoicePlace,
    chunk: number,
  ): Promise<{ piece: SealedPiece | null } | null>;
  /** One piece, or the whole recording. */
  drop(sessionId: string, place: VoicePlace, chunk?: number): Promise<true | null>;
  wipe(sessionId: string): Promise<true | null>;
  /** Deletes every session whose newest piece is older than `maxAgeMs`, or stamped more than `maxAheadMs` ahead. */
  sweep(maxAgeMs: number, maxAheadMs: number): Promise<true | null>;
  /** A later call opens it again. */
  close(): void;
}

/** An array sorts after every number and string, so this is everything under a key that begins with these parts. */
const under = (...parts: (string | number)[]) => IDBKeyRange.bound(parts, [...parts, []]);

/** What all recordings on this device take up, from their rows. */
const usedBytes = async (takes: IDBObjectStore): Promise<number> => {
  const rows = await result(takes.getAll() as IDBRequest<TakeRow[]>);
  return rows.flatMap((row) => Object.values(row.sizes)).reduce((sum, size) => sum + size, 0);
};

export const createVoiceStore = (): VoiceStore => {
  const { state, run, close } = createConnection(VOICE_STORE_NAME, [TAKES, PIECES], (db) => {
    db.createObjectStore(TAKES, { keyPath: ['sessionId', 'position', 'attempt'] });
    db.createObjectStore(PIECES, { keyPath: ['sessionId', 'position', 'attempt', 'chunk'] });
  });
  const rowOf = (takes: IDBObjectStore, sessionId: string, { position, attempt }: VoicePlace) =>
    result(takes.get([sessionId, position, attempt]) as IDBRequest<TakeRow | undefined>);

  return {
    put: (sessionId, place, chunk, { iv, data }, cap = VOICE_CAP_BYTES) =>
      run<'stored' | 'full'>('readwrite', async (takes, pieces) => {
        const { sectionId, position, attempt } = place;
        const before = await rowOf(takes, sessionId, place);
        const size = iv.byteLength + data.byteLength;
        const others = (await usedBytes(takes)) - (before?.sizes[chunk] ?? 0);
        if (others + size > cap) return 'full';
        const take: TakeRow = {
          ...{ sessionId, sectionId, position, attempt },
          touched: Date.now(),
          acknowledgedAt: before?.acknowledgedAt ?? null,
          sizes: { ...before?.sizes, [chunk]: size },
        };
        const row: PieceRow = { sessionId, position, attempt, chunk, iv, data };
        takes.put(take);
        pieces.put(row);
        return 'stored';
      }),

    acknowledge: (sessionId, place) =>
      run<true>('readwrite', async (takes) => {
        const row = await rowOf(takes, sessionId, place);
        if (row !== undefined)
          takes.put({ ...row, acknowledgedAt: row.acknowledgedAt ?? Date.now() });
        return true;
      }),

    list: async (sessionId) => {
      if ((await state()) === 'refused') return [];
      return run('readonly', async (takes, pieces) => {
        const rows = await result(takes.getAll(under(sessionId)) as IDBRequest<TakeRow[]>);
        const keys = await result(pieces.getAllKeys(under(sessionId)));
        return rows.map(({ sectionId, position, attempt, acknowledgedAt }) => ({
          ...{ sectionId, position, attempt },
          acknowledged: acknowledgedAt !== null,
          chunks: (keys as [string, number, number, number][])
            .filter(([, p, a]) => p === position && a === attempt)
            .map(([, , , chunk]) => chunk),
        }));
      });
    },

    read: (sessionId, { position, attempt }, chunk) =>
      run('readonly', async (_takes, pieces) => {
        const key = [sessionId, position, attempt, chunk];
        const row = await result(pieces.get(key) as IDBRequest<PieceRow | undefined>);
        return { piece: row === undefined ? null : { iv: row.iv, data: row.data } };
      }),

    drop: (sessionId, place, chunk) =>
      run<true>('readwrite', async (takes, pieces) => {
        const { position, attempt } = place;
        if (chunk === undefined) {
          takes.delete([sessionId, position, attempt]);
          pieces.delete(under(sessionId, position, attempt));
          return true;
        }
        pieces.delete([sessionId, position, attempt, chunk]);
        const row = await rowOf(takes, sessionId, place);
        if (row !== undefined) {
          const left = Object.entries(row.sizes).filter(([k]) => Number(k) !== chunk);
          takes.put({ ...row, sizes: Object.fromEntries(left) });
        }
        return true;
      }),

    wipe: (sessionId) =>
      run<true>('readwrite', async (takes, pieces) => {
        takes.delete(under(sessionId));
        pieces.delete(under(sessionId));
        return true;
      }),

    sweep: (maxAgeMs, maxAheadMs) =>
      run<true>('readwrite', async (takes, pieces) => {
        const newest = new Map<string, number>();
        for (const row of await result(takes.getAll() as IDBRequest<TakeRow[]>)) {
          newest.set(row.sessionId, Math.max(newest.get(row.sessionId) ?? 0, row.touched));
        }
        const now = Date.now();
        for (const [sessionId, touched] of newest) {
          const age = now - touched;
          if (age <= maxAgeMs && age >= -maxAheadMs) continue;
          takes.delete(under(sessionId));
          pieces.delete(under(sessionId));
        }
        return true;
      }),

    close,
  };
};
