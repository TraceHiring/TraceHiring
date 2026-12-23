// AT-M3b-16, B-21, §11: what this device keeps of a recording. Sealed pieces and nothing else that could be read; a cap; a
// wipe of one session only. On a real IndexedDB implementation (fake-indexeddb), with real encryption. Synthetic bytes.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { importKey, newRawKey } from '../buffer/seal';
import { openPiece, sealPiece } from './seal';
import { createVoiceStore, VOICE_CAP_BYTES, VOICE_STORE_NAME, type VoicePlace } from './store';

const SESSION = '11111111-1111-4111-8111-111111111111';
const OTHER = '11111111-1111-4111-8111-111111111112';
const SECTION = '77777777-7777-4777-8777-777777777777';
const place = (position = 3, attempt: 1 | 2 = 1): VoicePlace => ({
  sectionId: SECTION,
  position,
  attempt,
});
const SOUND = 'OggS synthetic sound of a spoken word';
const MIME = 'audio/ogg;codecs=opus' as const;
const bytes = (text = SOUND) => new TextEncoder().encode(text);
const newKey = async () => (await importKey(newRawKey())) as CryptoKey;

type Row = Record<string, unknown>;
/** Every row of both object stores, read around the module and without any key. */
const raw = async (): Promise<Row[]> => {
  const db = await new Promise<IDBDatabase>((resolve) => {
    const r = indexedDB.open(VOICE_STORE_NAME);
    r.onsuccess = () => resolve(r.result);
  });
  const all = (name: string) =>
    new Promise<Row[]>((resolve) => {
      const r = db.transaction(name).objectStore(name).getAll();
      r.onsuccess = () => resolve(r.result as Row[]);
    });
  const out = [...(await all('takes')), ...(await all('pieces'))];
  db.close();
  return out;
};

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});
afterEach(() => void vi.restoreAllMocks());

const store = createVoiceStore;
/** Seals and stores one piece. */
const keep = async (
  key: CryptoKey,
  chunk: number,
  at = place(),
  sessionId = SESSION,
  cap?: number,
) =>
  store().put(
    sessionId,
    at,
    chunk,
    await sealPiece(key, sessionId, at, chunk, { mime: MIME, bytes: bytes() }),
    cap,
  );

describe('what is stored', () => {
  it('without the key there is no sound, no type and no field but ids, places, times and sizes', async () => {
    const key = await newKey();
    await keep(key, 0);
    await store().acknowledge(SESSION, place());
    const rows = await raw();
    expect(rows.map((row) => Object.keys(row).sort())).toEqual([
      ['acknowledgedAt', 'attempt', 'position', 'sectionId', 'sessionId', 'sizes', 'touched'],
      ['attempt', 'chunk', 'data', 'iv', 'position', 'sessionId'],
    ]);
    const readable = rows
      .flatMap((row) => Object.values<unknown>({ ...row, sizes: JSON.stringify(row['sizes']) }))
      .map((v) =>
        v instanceof ArrayBuffer || ArrayBuffer.isView(v)
          ? new TextDecoder('latin1').decode(v as ArrayBuffer)
          : String(v),
      )
      .join('\n');
    for (const word of ['OggS', 'synthetic', 'spoken', 'audio', 'opus'])
      expect(readable, word).not.toContain(word);
  });

  it('opens only with its key, in its session and at its place', async () => {
    const key = await newKey();
    await keep(key, 4);
    const kept = await store().read(SESSION, place(), 4);
    if (kept?.piece == null) throw new Error('not stored');
    const { piece } = kept;
    expect(await openPiece(key, SESSION, place(), 4, piece)).toEqual({
      mime: MIME,
      bytes: bytes(),
    });
    const wrong = [
      openPiece(await newKey(), SESSION, place(), 4, piece),
      openPiece(key, OTHER, place(), 4, piece),
      openPiece(key, SESSION, place(4), 4, piece),
      openPiece(key, SESSION, place(3, 2), 4, piece),
      openPiece(key, SESSION, { ...place(), sectionId: OTHER }, 4, piece),
      openPiece(key, SESSION, place(), 5, piece),
      openPiece(key, SESSION, place(), 4, { ...piece, data: piece.data.slice(1) }),
    ];
    for (const attempt of wrong) expect(await attempt).toBeNull();
  });
});

describe('the IV', () => {
  const ivOf = (piece: { iv: Uint8Array }) => [...piece.iv].join();
  it('is new for every seal: not shared by two pieces, nor by the same piece sealed twice', async () => {
    const key = await newKey();
    const seal = (chunk: number) =>
      sealPiece(key, SESSION, place(), chunk, { mime: MIME, bytes: bytes() });
    const sealed = [await seal(0), await seal(1), await seal(0), await seal(0)];
    expect(new Set(sealed.map(ivOf)).size).toBe(4);
    expect(sealed.every(({ iv }) => iv.length === 12 && iv.some((b) => b !== 0))).toBe(true);
    // The same sound at the same place is another ciphertext.
    const [first, , again] = sealed.map(({ data }) => [...new Uint8Array(data)].join());
    expect(first).not.toBe(again);
  });
});

describe('the recordings of a session', () => {
  it('are listed by place, with whether the edge took their start', async () => {
    const key = await newKey();
    for (const chunk of [10, 2, 0]) await keep(key, chunk);
    await keep(key, 0, place(3, 2));
    await keep(key, 0, place(12));
    await keep(key, 7, place(), OTHER);
    await store().acknowledge(SESSION, place());
    await store().acknowledge(SESSION, place(99)); // nothing of it here
    expect(await store().list(SESSION)).toEqual([
      { ...place(), acknowledged: true, chunks: [0, 2, 10] },
      { ...place(3, 2), acknowledged: false, chunks: [0] },
      { ...place(12), acknowledged: false, chunks: [0] },
    ]);
    // A piece that comes later leaves the mark as it is.
    await keep(key, 11);
    expect((await store().list(SESSION))?.[0]).toMatchObject({ acknowledged: true });
  });

  it('lose one piece, one recording, or all of it; nobody else’s', async () => {
    const key = await newKey();
    for (const chunk of [0, 1]) await keep(key, chunk);
    await keep(key, 0, place(4));
    await keep(key, 0, place(), OTHER);
    await store().drop(SESSION, place(), 0);
    expect(await store().read(SESSION, place(), 0)).toEqual({ piece: null });
    expect((await store().list(SESSION))?.map((t) => t.chunks)).toEqual([[1], [0]]);
    await store().drop(SESSION, place());
    expect((await store().list(SESSION))?.map((t) => t.position)).toEqual([4]);
    await store().wipe(SESSION);
    expect(await store().list(SESSION)).toEqual([]);
    expect(await store().list(OTHER)).toHaveLength(1);
    expect(await raw()).toHaveLength(2);
  });
});

describe('the limits', () => {
  it('25 MB over all sessions: what does not fit is not stored', async () => {
    expect(VOICE_CAP_BYTES).toBe(25 * 1024 * 1024);
    const key = await newKey();
    expect(await keep(key, 0, place(), OTHER)).toBe('stored');
    const size = 12 + 1 + MIME.length + bytes().length + 16;
    expect(await keep(key, 0, place(), SESSION, 2 * size - 1)).toBe('full');
    expect(await store().list(SESSION)).toEqual([]);
    expect(await keep(key, 0, place(), SESSION, 2 * size)).toBe('stored');
  });

  it('counts what is there now: a piece that went makes room, one stored twice counts once', async () => {
    const key = await newKey();
    const size = 12 + 1 + MIME.length + bytes().length + 16;
    const put = (chunk: number, at = place()) => keep(key, chunk, at, SESSION, 2 * size);
    expect([await put(0), await put(0), await put(1), await put(2)]).toEqual([
      ...['stored', 'stored', 'stored', 'full'],
    ]);
    await store().drop(SESSION, place(), 0);
    expect([await put(2), await put(3)]).toEqual(['stored', 'full']);
    await store().drop(SESSION, place());
    expect([await put(0, place(4)), await put(1, place(4))]).toEqual(['stored', 'stored']);
  });

  it('the sum is known without reading a stored piece', async () => {
    const key = await newKey();
    await keep(key, 0);
    const read: string[] = [];
    for (const name of ['get', 'getAll', 'openCursor'] as const) {
      const real = IDBObjectStore.prototype[name] as (...args: unknown[]) => IDBRequest;
      vi.spyOn(IDBObjectStore.prototype, name).mockImplementation(function (
        this: IDBObjectStore,
        ...args: unknown[]
      ) {
        read.push(this.name);
        return real.apply(this, args) as never;
      });
    }
    await keep(key, 1);
    expect(read).not.toContain('pieces');
    expect(read).toContain('takes');
  });

  it('after 6 h the sweep takes the pieces and not only their rows; a newer session stays', async () => {
    const key = await newKey();
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now - 7 * 3_600_000);
    for (const chunk of [0, 1]) await keep(key, chunk);
    vi.spyOn(Date, 'now').mockReturnValue(now);
    await keep(key, 0, place(), OTHER);
    expect(await raw()).toHaveLength(5);
    await store().sweep(6 * 3_600_000, 60_000);
    expect((await raw()).map((row) => row['sessionId'])).toEqual([OTHER, OTHER]);
  });

  it('a browser that refuses storage has nothing, and no call throws', async () => {
    globalThis.indexedDB = {
      open: () => {
        throw new DOMException('', 'SecurityError');
      },
    } as unknown as IDBFactory;
    const key = await newKey();
    expect(await keep(key, 0)).toBeNull();
    expect(await store().list(SESSION)).toEqual([]);
    expect(await store().read(SESSION, place(), 0)).toBeNull();
    expect(await store().wipe(SESSION)).toBeNull();
  });
});
