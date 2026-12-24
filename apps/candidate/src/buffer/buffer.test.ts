// The encrypted per-session buffer (A-12, Q40, W2-2, W2-10, W2-12; AT-M3a-31) on a real IndexedDB implementation
// (fake-indexeddb, W2-1). Synthetic text only.
import 'fake-indexeddb/auto';
import type { ClientEventV3 } from '@trace/shared/contracts/candidate';
import { BufferKeyReq } from '@trace/shared/contracts/candidate';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../api';
import { newRawKey } from './seal';
import { BUFFER_CAP, deleteStaleStores, openBuffer } from './session-buffer';
import { slowFactory } from './slow-store.test-helpers';
import { STORE_NAME } from './store';
import type { SessionBuffer, StreamTail } from './types';

const SESSION = '11111111-1111-4111-8111-111111111111';
const SESSION_2 = '11111111-1111-4111-8111-111111111112';
const S1 = 'ffffffff-2222-4222-8222-222222222221';
const S2 = '22222222-2222-4222-8222-222222222222';
const S3 = '22222222-2222-4222-8222-222222222223';
const TOKEN = 'fakeSessionHead.fakeSessionBody.fakeSessionSig';

type KeyAnswer = ApiResult<{ key: string }>;
type KeyApi = (token: string, body: { key: string }) => Promise<KeyAnswer>;
const echo: KeyApi = (_token, body) => Promise.resolve({ ok: true, value: { key: body.key } });
const never: KeyApi = () => new Promise(() => undefined);

const open = (bufferKey: KeyApi = never, sessionId = SESSION): SessionBuffer =>
  openBuffer({ api: { bufferKey }, sessionToken: TOKEN, sessionId });

const typed = (seq: number, i = `words ${seq}`): ClientEventV3 => ({
  seq,
  t: seq * 10,
  kind: 'answer.text',
  item: 2,
  p: 0,
  d: 0,
  i,
  n: 'n'.repeat(22),
});
const run = (from: number, to: number): ClientEventV3[] =>
  Array.from({ length: to - from + 1 }, (_, k) => typed(from + k));
const seqs = (tails: readonly StreamTail[]) =>
  tails.map((tail) => [tail.streamId, tail.events.map((e) => e.seq)]);

/** What the device holds, once it could be read. */
const held = async (buffer: SessionBuffer): Promise<StreamTail[]> => {
  const tails = await buffer.stored();
  if (tails === null) throw new Error('could not be read');
  return tails;
};

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
/**
 * A real-time limit for a wait, which no fake timer moves. The key import and the sealing are real WebCrypto on other
 * threads: a count of rounds can run out before a busy machine answers (CI run 51085590105).
 */
const within = (seconds = 20) => {
  const end = process.hrtime.bigint() + BigInt(seconds) * 1_000_000_000n;
  return () => process.hrtime.bigint() < end;
};
const until = async (check: () => boolean): Promise<void> => {
  const waiting = within();
  while (waiting()) {
    if (check()) return;
    await tick();
  }
  throw new Error('condition never met');
};

/** Every raw row of both object stores, read around the module. */
const raw = async (): Promise<{ streams: Row[]; records: Row[] }> => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(STORE_NAME);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(new Error('open'));
  });
  const all = (name: string) =>
    new Promise<Row[]>((resolve, reject) => {
      const r = db.transaction(name).objectStore(name).getAll();
      r.onsuccess = () => resolve(r.result as Row[]);
      r.onerror = () => reject(new Error('getAll'));
    });
  const out = { streams: await all('streams'), records: await all('records') };
  db.close();
  return out;
};
interface Row {
  sessionId: string;
  streamId: string;
  seq: number;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
  [key: string]: unknown;
}
/** Changes one raw row, as a damaged disk or another tab would. */
const edit = async (name: string, change: (store: IDBObjectStore) => void): Promise<void> => {
  const db = await new Promise<IDBDatabase>((resolve) => {
    const r = indexedDB.open(STORE_NAME);
    r.onsuccess = () => resolve(r.result);
  });
  await new Promise<void>((resolve) => {
    const tx = db.transaction(name, 'readwrite');
    change(tx.objectStore(name));
    tx.oncomplete = () => resolve();
  });
  db.close();
};

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('storing and reading back', () => {
  it('keeps a stream across a reload with the same key', async () => {
    const key = newRawKey();
    const before = open();
    before.useKey(key);
    await before.stored();
    expect(before.status()).toBe('saving');
    await before.sync({ streamId: S1, events: run(1, 3) });
    before.close();

    const after = open();
    after.useKey(key);
    expect(await after.stored()).toEqual([{ streamId: S1, events: run(1, 3) }]);
  });

  it('reads nothing with another key, and does not throw', async () => {
    const before = open();
    before.useKey(newRawKey());
    await before.stored();
    await before.sync({ streamId: S1, events: run(1, 3) });
    const after = open();
    after.useKey(newRawKey());
    expect(await after.stored()).toEqual([]);
  });

  it('makes the stored copy equal to the tail: adds, removes the acknowledged, replaces the renumbered', async () => {
    const buffer = open();
    buffer.useKey(newRawKey());
    const events = run(1, 6);
    await buffer.stored();
    await buffer.sync({ streamId: S1, events });
    await buffer.sync({ streamId: S1, events: events.slice(2) });
    expect(seqs(await held(buffer))).toEqual([[S1, [3, 4, 5, 6]]]);
    // A refused batch: 3 and 4 went, 5 and 6 are renumbered to 3 and 4 and one more was typed.
    const next = [typed(3, 'words 5'), typed(4, 'words 6'), typed(5, 'new')];
    await buffer.sync({ streamId: S1, events: next });
    expect(await buffer.stored()).toEqual([{ streamId: S1, events: next }]);
    await buffer.sync({ streamId: S1, events: [] });
    expect(await buffer.stored()).toEqual([]);
    expect((await raw()).records).toEqual([]);
  });

  it('seals only what is new: a record already stored is left as it is', async () => {
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    const events = run(1, 4);
    await buffer.sync({ streamId: S1, events: events.slice(0, 2) });
    const before = (await raw()).records;
    await buffer.sync({ streamId: S1, events });
    expect((await raw()).records.slice(0, 2)).toEqual(before);
  });

  it('applies calls in order, also when they are not awaited', async () => {
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    const all: Promise<void>[] = [];
    const events = run(1, 30);
    for (let k = 1; k <= 30; k += 1) {
      all.push(buffer.sync({ streamId: S1, events: events.slice(Math.floor(k / 3), k) }));
      if (k === 10) all.push(buffer.sync({ streamId: S2, events: run(1, 2) }));
    }
    await Promise.all(all);
    expect(seqs(await held(buffer))).toEqual([
      [S1, Array.from({ length: 20 }, (_, k) => 11 + k)],
      [S2, [1, 2]],
    ]);
  });

  it('does not see a caller change the array it passed', async () => {
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    const events = run(1, 3);
    const done = buffer.sync({ streamId: S1, events });
    events.length = 0;
    await done;
    expect(seqs(await held(buffer))).toEqual([[S1, [1, 2, 3]]]);
  });

  it('lists streams oldest first, by when the device first saw them, not by id or by last use', async () => {
    const key = newRawKey();
    const buffer = open();
    buffer.useKey(key);
    await buffer.stored();
    // S1 has the highest id and has nothing to store yet when S2 opens.
    await buffer.sync({ streamId: S1, events: [] });
    await buffer.sync({ streamId: S2, events: run(1, 1) });
    await buffer.sync({ streamId: S3, events: run(1, 1) });
    await buffer.sync({ streamId: S1, events: run(5, 6) });
    const again = open();
    again.useKey(key);
    expect(seqs(await held(again))).toEqual([
      [S1, [5, 6]],
      [S2, [1]],
      [S3, [1]],
    ]);
  });

  it('keeps that order when the older stream could only be stored later, in another tab', async () => {
    const key = newRawKey();
    let clock = Date.parse('2026-12-22T06:00:00.000Z');
    vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1_000));
    const older = open(); // it still waits for its key
    await older.sync({ streamId: S1, events: run(1, 1) });
    const newer = open();
    newer.useKey(key);
    await newer.stored();
    await newer.sync({ streamId: S2, events: run(1, 1) });
    older.useKey(key);
    await until(() => older.status() === 'saving');
    expect(seqs(await held(newer))).toEqual([
      [S1, [1]],
      [S2, [1]],
    ]);
  });

  it('keeps sessions apart', async () => {
    const key = newRawKey();
    const one = open();
    const two = open(never, SESSION_2);
    one.useKey(key);
    two.useKey(key);
    await one.stored();
    await two.stored();
    await one.sync({ streamId: S1, events: run(1, 2) });
    await two.sync({ streamId: S2, events: run(1, 1) });
    await one.wipe();
    expect(seqs(await held(two))).toEqual([[S2, [1]]]);
  });

  it('asks for writes that survive a power cut', async () => {
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction');
    await buffer.sync({ streamId: S1, events: run(1, 1) });
    expect(transaction.mock.calls.map((c) => c.slice(1))).toEqual([
      ['readwrite', { durability: 'strict' }],
    ]);
  });

  it('drops one stream', async () => {
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    await buffer.sync({ streamId: S1, events: run(1, 2) });
    await buffer.sync({ streamId: S2, events: run(1, 1) });
    await buffer.dropStream(S1);
    expect(seqs(await held(buffer))).toEqual([[S2, [1]]]);
    const { streams, records } = await raw();
    expect(records.map((row) => row.streamId)).toEqual([S2]);
    // Its row stays as a mark that it was dropped; it holds nothing.
    expect(streams.find((row) => row.streamId === S1)).toMatchObject({ events: 0, bytes: 0 });
  });
});

describe('what is on the disk', () => {
  it('holds no typed text and no key', async () => {
    const key = newRawKey();
    const buffer = open();
    buffer.useKey(key);
    await buffer.stored();
    await buffer.sync({ streamId: S1, events: [typed(1, 'PLAINTEXTMARKER')] });
    const { streams, records } = await raw();
    expect(records).toHaveLength(1);
    const text = JSON.stringify([streams, records], (_k, v: unknown) =>
      v instanceof ArrayBuffer || ArrayBuffer.isView(v)
        ? Buffer.from(v as Uint8Array).toString('latin1')
        : v,
    );
    expect(text).not.toContain('PLAINTEXTMARKER');
    expect(text).not.toContain('answer');
    expect(text).not.toContain(key);
    expect(text).not.toContain(Buffer.from(key, 'base64url').toString('latin1'));
    expect(Object.keys(records[0] ?? {}).sort()).toEqual([
      'data',
      'edit', // whether it is one, never what it says (W2-2)
      'iv',
      'seq',
      'sessionId',
      'streamId',
    ]);
  });

  it('ends a stream at a damaged record and never returns what follows it', async () => {
    const key = newRawKey();
    const buffer = open();
    buffer.useKey(key);
    await buffer.stored();
    await buffer.sync({ streamId: S1, events: run(1, 5) });
    const row = (await raw()).records[2];
    if (row === undefined) throw new Error('no row');
    const data = new Uint8Array(row.data.slice(0));
    data[0] = (data[0] ?? 0) ^ 1;
    await edit('records', (store) => store.put({ ...row, data: data.buffer }));
    const again = open();
    again.useKey(key);
    expect(seqs(await held(again))).toEqual([[S1, [1, 2]]]);
  });

  it('ends a stream at a gap', async () => {
    const key = newRawKey();
    const buffer = open();
    buffer.useKey(key);
    await buffer.stored();
    await buffer.sync({ streamId: S1, events: run(4, 8) });
    await edit('records', (store) => store.delete([SESSION, S1, 6]));
    const again = open();
    again.useKey(key);
    expect(seqs(await held(again))).toEqual([[S1, [4, 5]]]);
  });
});

describe('the caps (E26)', () => {
  it('stop at 5 MB with a contiguous copy, and store the rest once space came back', async () => {
    const buffer = open();
    const seen: string[] = [];
    buffer.onStatus((s) => seen.push(s));
    buffer.useKey(newRawKey());
    await buffer.stored();
    const big = 'x'.repeat(9_900);
    const events = Array.from({ length: 540 }, (_, k) => typed(k + 1, big));
    await buffer.sync({ streamId: S1, events });
    expect(buffer.status()).toBe('full');
    const kept = (await held(buffer))[0]?.events ?? [];
    expect(kept.length).toBeGreaterThan(500);
    expect(kept.length).toBeLessThan(540);
    expect(kept).toEqual(events.slice(0, kept.length));
    const bytes = (await raw()).records.reduce(
      (sum, r) => sum + r.iv.byteLength + r.data.byteLength,
      0,
    );
    expect(bytes).toBeLessThanOrEqual(BUFFER_CAP.bytes);

    const more = [...events, typed(541)];
    await buffer.sync({ streamId: S1, events: more });
    expect((await held(buffer))[0]?.events).toHaveLength(kept.length);

    await buffer.sync({ streamId: S1, events: more.slice(100) });
    expect(buffer.status()).toBe('saving');
    expect((await held(buffer))[0]?.events).toEqual(more.slice(100));
    expect(seen).toEqual(['saving', 'full', 'saving']);
  });

  it('stop at 20,000 events over all streams of the session; dropping a stream makes room by itself', async () => {
    expect(BUFFER_CAP).toEqual({ bytes: 5 * 1024 * 1024, events: 20_000 });
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    await buffer.sync({ streamId: S1, events: run(1, 1) });
    await edit('streams', (store) => {
      const r = store.get([SESSION, S1]);
      r.onsuccess = () => store.put({ ...(r.result as Row), events: 19_997 });
    });
    await buffer.sync({ streamId: S2, events: run(1, 5) });
    expect(buffer.status()).toBe('full');
    expect(seqs(await held(buffer))[1]).toEqual([S2, [1, 2, 3]]);
    await buffer.dropStream(S1);
    expect(seqs(await held(buffer))).toEqual([[S2, [1, 2, 3, 4, 5]]]);
    expect(buffer.status()).toBe('saving');
  });
});

describe('a stream dropped while it is being stored', () => {
  it('leaves nothing behind, and a full store is no longer full', async () => {
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    const big = 'x'.repeat(9_900);
    const events = Array.from({ length: 540 }, (_, k) => typed(k + 1, big));
    const change = vi.spyOn(IDBDatabase.prototype, 'transaction');
    const synced = buffer.sync({ streamId: S1, events });
    await until(() => change.mock.calls.length > 0);
    await buffer.dropStream(S1);
    await synced;
    expect(buffer.status()).toBe('saving');
    expect((await raw()).records).toEqual([]);
  });
});

describe('the caps with a second tab', () => {
  it('hold for both together, though one tab does not know what the other stored since', async () => {
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    await buffer.sync({ streamId: S1, events: run(1, 1) });
    await buffer.sync({ streamId: S2, events: run(1, 1) });
    await edit('streams', (store) => {
      const r = store.get([SESSION, S1]);
      r.onsuccess = () => store.put({ ...(r.result as Row), bytes: BUFFER_CAP.bytes - 600 });
    });
    await buffer.sync({ streamId: S2, events: [typed(2), typed(3, 'x'.repeat(900)), typed(4)] });
    expect(buffer.status()).toBe('full');
    expect(seqs(await held(buffer))[1]).toEqual([S2, [2]]);
  });
});

describe('room that another tab made', () => {
  it('is used in the same call: the store is asked once more when it has more room than was known', async () => {
    const key = newRawKey();
    const a = open();
    const b = open();
    a.useKey(key);
    b.useKey(key);
    await a.stored();
    await a.sync({ streamId: S1, events: run(1, 1) });
    await edit('streams', (store) => {
      const r = store.get([SESSION, S1]);
      r.onsuccess = () => store.put({ ...(r.result as Row), events: 19_997 });
    });
    const events = run(1, 6);
    await a.sync({ streamId: S2, events: events.slice(0, 1) }); // learns how full it is
    await b.dropStream(S1);
    await a.sync({ streamId: S2, events });
    expect(a.status()).toBe('saving');
    expect(await b.stored()).toEqual([{ streamId: S2, events }]);
  });
});

describe('the end of a session', () => {
  it('wipes the store at the receipt and stores nothing afterwards', async () => {
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    void buffer.sync({ streamId: S1, events: run(1, 3) });
    await buffer.wipe();
    await buffer.sync({ streamId: S1, events: run(1, 4) });
    expect(await raw()).toEqual({ streams: [], records: [] });
    expect(await buffer.stored()).toEqual([]);
  });

  it('close keeps the store and stops storing', async () => {
    const key = newRawKey();
    const buffer = open();
    buffer.useKey(key);
    await buffer.stored();
    const queued = buffer.sync({ streamId: S1, events: run(1, 2) });
    buffer.close();
    await queued;
    await buffer.sync({ streamId: S1, events: run(1, 3) });
    const again = open();
    again.useKey(key);
    await until(() => again.status() === 'saving');
    expect(seqs(await held(again))).toEqual([[S1, [1, 2]]]);
  });

  it('deletes on app load the stores with no record from the last 6 h, and no other', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-22T06:00:00.000Z') });
    const key = newRawKey();
    const old = open();
    old.useKey(key);
    await old.stored();
    await old.sync({ streamId: S1, events: run(1, 1) });
    vi.setSystemTime(Date.parse('2026-12-22T06:02:00.000Z'));
    const kept = open(never, SESSION_2);
    kept.useKey(key);
    await kept.stored();
    await kept.sync({ streamId: S2, events: run(1, 1) });

    vi.setSystemTime(Date.parse('2026-12-22T11:59:00.000Z'));
    await deleteStaleStores(null);
    expect((await raw()).records).toHaveLength(2);
    vi.setSystemTime(Date.parse('2026-12-22T12:01:00.000Z')); // 6 h 01 and 5 h 59
    await deleteStaleStores(null);
    const left = await raw();
    expect(left.records.map((r) => r.sessionId)).toEqual([SESSION_2]);
    expect(left.streams.map((r) => r.sessionId)).toEqual([SESSION_2]);
  });

  it('deletes a session stamped more than 5 minutes ahead: the clock was wrong, its age is unknown', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-23T06:00:00.000Z') });
    const wrong = open();
    wrong.useKey(newRawKey());
    await wrong.stored();
    await wrong.sync({ streamId: S1, events: run(1, 1) });
    vi.setSystemTime(Date.parse('2026-12-22T06:05:00.000Z'));
    const near = open(never, SESSION_2);
    near.useKey(newRawKey());
    await near.stored();
    await near.sync({ streamId: S2, events: run(1, 1) });
    vi.setSystemTime(Date.parse('2026-12-22T06:00:00.000Z')); // set back by 5 minutes, not more
    await deleteStaleStores(null);
    expect((await raw()).records.map((r) => r.sessionId)).toEqual([SESSION_2]);
    vi.setSystemTime(Date.parse('2026-12-22T05:59:59.000Z'));
    await deleteStaleStores(null);
    expect(await raw()).toEqual({ streams: [], records: [] });
  });

  it('but not the session of this tab: its clock was set right during the test (M3B-REV-21)', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-23T06:00:00.000Z') });
    const mine = open();
    mine.useKey(newRawKey());
    await mine.stored();
    await mine.sync({ streamId: S1, events: run(1, 1) });
    vi.setSystemTime(Date.parse('2026-12-22T06:00:00.000Z'));
    await deleteStaleStores(SESSION);
    expect((await raw()).records).toHaveLength(1);
    vi.setSystemTime(Date.parse('2026-12-23T12:00:01.000Z')); // over 6 h it goes, whosever it is
    await deleteStaleStores(SESSION);
    expect(await raw()).toEqual({ streams: [], records: [] });
  });

  it('judges a session by its newest record, not by its oldest stream', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-22T06:00:00.000Z') });
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    await buffer.sync({ streamId: S1, events: run(1, 1) });
    vi.setSystemTime(Date.parse('2026-12-22T09:00:00.000Z'));
    await buffer.sync({ streamId: S2, events: run(1, 1) });
    vi.setSystemTime(Date.parse('2026-12-22T11:00:00.000Z'));
    await deleteStaleStores(null);
    expect((await raw()).records).toHaveLength(2);
  });
});

describe('the key (A-12, W2-10, E25)', () => {
  it('waits without storing until a key is confirmed, then stores the latest of each stream', async () => {
    let confirm: (answer: KeyAnswer) => void = () => undefined;
    const buffer = open(() => new Promise((resolve) => (confirm = resolve)));
    expect(buffer.status()).toBe('waiting');
    buffer.useKey(undefined);
    await buffer.sync({ streamId: S1, events: run(1, 1) });
    await buffer.sync({ streamId: S1, events: run(1, 4) });
    await buffer.sync({ streamId: S2, events: run(1, 1) });
    expect(await buffer.stored()).toEqual([]);
    expect(buffer.status()).toBe('waiting');
    confirm({ ok: true, value: { key: newRawKey() } });
    await until(() => buffer.status() === 'saving');
    expect(seqs(await held(buffer))).toEqual([
      [S1, [1, 2, 3, 4]],
      [S2, [1]],
    ]);
  });

  it('adopts the key in the answer, not the one it posted', async () => {
    const theirs = newRawKey();
    const posted: string[] = [];
    const buffer = open((_t, body) => {
      posted.push(BufferKeyReq.parse(body).key);
      return Promise.resolve({ ok: true, value: { key: theirs } });
    });
    buffer.useKey(undefined);
    await until(() => buffer.status() === 'saving');
    await buffer.sync({ streamId: S1, events: run(1, 2) });
    expect(posted).toHaveLength(1);
    expect(posted[0]).not.toBe(theirs);
    const other = open();
    other.useKey(theirs);
    expect(seqs(await held(other))).toEqual([[S1, [1, 2]]]);
  });

  it('posts again while offline and after a 429, each time with a new key, and never holds one between', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const answers: KeyAnswer[] = [
      { ok: false, code: 'network', status: 0 },
      { ok: false, code: 'unavailable', status: 503 },
      { ok: false, code: 'rate_limited', status: 429, retryAfterSeconds: 40 },
    ];
    const posted: string[] = [];
    const buffer = open((token, body) => {
      posted.push(body.key);
      return Promise.resolve(answers.shift() ?? { ok: true, value: { key: body.key } });
    });
    buffer.useKey(undefined);
    await tick();
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(posted).toHaveLength(3);
    expect(buffer.status()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(39_000);
    expect(posted).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(posted).toHaveLength(4);
    expect(new Set(posted).size).toBe(4);
    await until(() => buffer.status() === 'saving');
  });

  it.each([
    [0, 1_000],
    [86_400, 60_000],
  ])('a 429 with Retry-After %i posts again after %i ms', async (after, ms) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const post = vi.fn<KeyApi>(() =>
      Promise.resolve({ ok: false, code: 'rate_limited', status: 429, retryAfterSeconds: after }),
    );
    const buffer = open(post);
    buffer.useKey(undefined);
    await tick();
    await vi.advanceTimersByTimeAsync(ms - 1);
    expect(post).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('takes the key of a later attach instead of waiting for its own post', async () => {
    const key = newRawKey();
    const buffer = open(never);
    buffer.useKey(undefined);
    await buffer.sync({ streamId: S1, events: run(1, 2) });
    buffer.useKey(key);
    expect(seqs(await held(buffer))).toEqual([[S1, [1, 2]]]);
    expect(buffer.status()).toBe('saving');
  });

  it('keeps a confirmed key when a later answer carries none, and posts nothing', async () => {
    const post = vi.fn(echo);
    const buffer = open(post);
    buffer.useKey(newRawKey());
    await buffer.stored();
    buffer.useKey(undefined);
    await tick();
    expect(post).not.toHaveBeenCalled();
    expect(buffer.status()).toBe('saving');
  });

  it('is not saving when the key is refused, and does not post for ever', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const post = vi.fn<KeyApi>(() => Promise.resolve({ ok: false, code: 'closed', status: 410 }));
    const buffer = open(post);
    buffer.useKey(undefined);
    await until(() => buffer.status() === 'off');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('is not saving when the answer holds no usable key', async () => {
    const buffer = open(() => Promise.resolve({ ok: true, value: { key: 'short' } }));
    buffer.useKey(undefined);
    await until(() => buffer.status() === 'off');
    await buffer.sync({ streamId: S1, events: run(1, 1) });
    expect(await buffer.stored()).toEqual([]);
  });

  it('close stops the retry', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const post = vi.fn<KeyApi>(() => Promise.resolve({ ok: false, code: 'network', status: 0 }));
    const buffer = open(post);
    buffer.useKey(undefined);
    await tick();
    buffer.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('a browser that refuses storage', () => {
  // Nothing is stored where storage is refused; what never answers may hold something (W2-16.1).
  const refusals: [string, () => unknown, StreamTail[] | null][] = [
    ['has no IndexedDB', () => undefined, []],
    [
      'throws on open',
      () => ({
        open: () => {
          throw new Error('denied');
        },
      }),
      [],
    ],
    [
      'fails the open',
      () => ({
        open: () => {
          const request: { onerror?: () => void } = {};
          setImmediate(() => request.onerror?.());
          return request;
        },
      }),
      [],
    ],
    ['never answers the open', () => ({ open: () => ({}) }), null],
  ];
  it.each(refusals)('that %s: status off, no throw, typing goes on', async (_name, make, held) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('indexedDB', make());
    try {
      const buffer = open();
      buffer.useKey(newRawKey());
      const synced = buffer.sync({ streamId: S1, events: run(1, 2) });
      let stored: StreamTail[] | null | undefined;
      void buffer.stored().then((tails) => (stored = tails));
      const waiting = within();
      while (stored === undefined && waiting()) {
        await vi.advanceTimersByTimeAsync(250);
        await tick();
      }
      await synced;
      expect(stored).toEqual(held);
      expect(buffer.status()).toBe('off');
      await buffer.sync({ streamId: S1, events: run(1, 3) });
      await buffer.dropStream(S1);
      await buffer.wipe();
      await deleteStaleStoresWithClock();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  const deleteStaleStoresWithClock = async (): Promise<void> => {
    let done = false;
    void deleteStaleStores(null).then(() => (done = true));
    const waiting = within();
    while (!done && waiting()) {
      await vi.advanceTimersByTimeAsync(250);
      await tick();
    }
    expect(done).toBe(true);
  };

  it('is off while writes fail, keeps the older copy, and saves again when they work', async () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    await buffer.sync({ streamId: S1, events: run(1, 2) });
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    await buffer.sync({ streamId: S1, events: run(1, 3) });
    expect(buffer.status()).toBe('off');
    put.mockRestore();
    expect(seqs(await held(buffer))).toEqual([[S1, [1, 2]]]);
    vi.advanceTimersByTime(10_000);
    await buffer.sync({ streamId: S1, events: run(1, 4) });
    await until(() => buffer.status() === 'saving');
    expect(seqs(await held(buffer))).toEqual([[S1, [1, 2, 3, 4]]]);
  });

  it('while off, sync does not make the caller wait for the disk', async () => {
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    await buffer.sync({ streamId: S1, events: run(1, 1) });
    expect(buffer.status()).toBe('off');
    put.mockRestore();
    // The next write hangs in the browser.
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    const sealing = vi.spyOn(crypto.subtle, 'encrypt').mockImplementation(async (...args) => {
      await gate;
      return encrypt(...args);
    });
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5_000);
    let resolved = false;
    void buffer.sync({ streamId: S1, events: run(1, 2) }).then(() => (resolved = true));
    await until(() => sealing.mock.calls.length > 0);
    expect(resolved).toBe(true);
    release();
    await until(() => buffer.status() === 'saving');
  });

  it('after a failed write waits 5 s before it writes again, and then stores everything', async () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const events = run(1, 6);
    await buffer.sync({ streamId: S1, events: events.slice(0, 1) });
    expect(put).toHaveBeenCalledTimes(1);
    for (let k = 2; k < 6; k += 1) {
      vi.advanceTimersByTime(1_000);
      await buffer.sync({ streamId: S1, events: events.slice(0, k) });
      await buffer.stored(); // the sync is over
    }
    expect(put).toHaveBeenCalledTimes(1);
    put.mockRestore();
    vi.advanceTimersByTime(1_000);
    await buffer.sync({ streamId: S1, events });
    await until(() => buffer.status() === 'saving');
    expect(await buffer.stored()).toEqual([{ streamId: S1, events }]);
  });

  it('never leaves a changed event stored under its old text when the new one does not fit', async () => {
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    const events = run(1, 4);
    await buffer.sync({ streamId: S1, events });
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
    ) {
      if (this.name === 'records') throw new DOMException('full', 'QuotaExceededError');
      return put.call(this, value);
    });
    await buffer.sync({ streamId: S1, events: [events[0]!, typed(2, 'words 4')] });
    await until(() => buffer.status() === 'off');
    expect(seqs(await held(buffer))).toEqual([[S1, [1]]]);
  });

  it('shows as not saving when a write takes over 1 s, and as saving when it is done', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    const real = globalThis.crypto.subtle.encrypt.bind(globalThis.crypto.subtle);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    vi.spyOn(globalThis.crypto.subtle, 'encrypt').mockImplementation(async (...args) => {
      await gate;
      return real(...args);
    });
    const done = buffer.sync({ streamId: S1, events: run(1, 1) });
    await vi.advanceTimersByTimeAsync(999);
    expect(buffer.status()).toBe('saving');
    await vi.advanceTimersByTimeAsync(1);
    expect(buffer.status()).toBe('off');
    release();
    await done;
    expect(buffer.status()).toBe('saving');
  });
});

describe('a store that is slow or failing is not an empty one (W2-16.1)', () => {
  it('one that opens late: null until then, still the same open, then what it holds', async () => {
    const key = newRawKey();
    const before = open();
    before.useKey(key);
    await before.stored();
    await before.sync({ streamId: S1, events: run(1, 3) });
    before.close();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = slowFactory(indexedDB, () => gate);
    vi.stubGlobal('indexedDB', slow);
    try {
      const after = open();
      after.useKey(key);
      let first: StreamTail[] | null | undefined;
      void after.stored().then((tails) => (first = tails));
      await vi.advanceTimersByTimeAsync(2_999);
      await tick();
      expect(first).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await until(() => first !== undefined);
      expect(first).toBeNull();
      expect(await after.stored()).toBeNull(); // at once: the wait for this open is over
      release();
      await until(() => slow.opens === 1);
      for (let k = 0; k < 20; k += 1) await tick();
      expect(await after.stored()).toEqual([{ streamId: S1, events: run(1, 3) }]);
      await after.sync({ streamId: S2, events: run(1, 1) });
      await until(() => after.status() === 'saving');
      expect(seqs(await held(after))).toHaveLength(2);
      expect(slow.opens).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a page that closed before the store opened leaves no connection behind', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const close = vi.spyOn(IDBDatabase.prototype, 'close');
    const slow = slowFactory(indexedDB, () => gate);
    vi.stubGlobal('indexedDB', slow);
    try {
      const gone = open();
      gone.useKey(newRawKey());
      gone.close(); // before the key was even imported
      const buffer = open();
      buffer.useKey(newRawKey());
      await until(() => slow.opens > 0);
      await vi.advanceTimersByTimeAsync(3_000);
      buffer.close();
      for (let k = 0; k < 20; k += 1) await tick();
      expect(slow.opens).toBe(1);
      release();
      await until(() => close.mock.calls.length === 1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a read that fails: null, tried once, and read by the next call', async () => {
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    await buffer.sync({ streamId: S1, events: run(1, 2) });
    const getAll = vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(() => {
      throw new DOMException('disk', 'UnknownError');
    });
    expect(await buffer.stored()).toBeNull();
    expect(getAll).toHaveBeenCalledTimes(1);
    getAll.mockRestore();
    expect(seqs(await held(buffer))).toEqual([[S1, [1, 2]]]);
  });

  it('counting what nobody can open: a read that fails is null, not nothing', async () => {
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    await buffer.sync({ streamId: S1, events: run(1, 2) });
    const page = open(); // a page the edge gives no key any more
    const count = await page.lockedEdits();
    const getAll = vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(() => {
      throw new DOMException('disk', 'UnknownError');
    });
    expect(await page.lockedEdits()).toBeNull();
    getAll.mockRestore();
    expect(count).toBeGreaterThan(0);
    expect(await page.lockedEdits()).toBe(count);
  });

  it('an open that fails for a passing reason is tried again by the next call', async () => {
    const real = indexedDB;
    let opens = 0;
    vi.stubGlobal('indexedDB', {
      open: (name: string, version: number) => {
        opens += 1;
        if (opens > 1) return real.open(name, version);
        const request: { onerror?: () => void; error: DOMException } = {
          error: new DOMException('disk', 'UnknownError'),
        };
        setImmediate(() => request.onerror?.());
        return request;
      },
    });
    try {
      const buffer = open();
      buffer.useKey(newRawKey());
      await until(() => buffer.status() === 'off');
      expect(await buffer.stored()).toEqual([]);
      expect(opens).toBe(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a transaction that never ends is given up after 5 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const buffer = open();
    buffer.useKey(newRawKey());
    await buffer.stored();
    const abort = vi.fn();
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockReturnValue({
      objectStore: () => ({ getAll: () => ({}) }),
      abort,
    } as unknown as IDBTransaction);
    let got: StreamTail[] | null | undefined;
    void buffer.stored().then((tails) => (got = tails));
    for (let k = 0; k < 5; k += 1) await tick();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(got).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await until(() => got !== undefined);
    expect(got).toBeNull();
    expect(abort).toHaveBeenCalledTimes(1);
  });
});

describe('two tabs on one session', () => {
  it('one tab drops a stream the other still writes: it stays dropped (W2-16)', async () => {
    const key = newRawKey();
    const a = open();
    const b = open();
    a.useKey(key);
    b.useKey(key);
    await a.stored();
    const events = run(1, 6);
    await a.sync({ streamId: S1, events: events.slice(0, 4) });
    await b.stored();
    await b.dropStream(S1);
    await b.sync({ streamId: S2, events: run(1, 2) });
    await a.sync({ streamId: S1, events });
    await a.sync({ streamId: S1, events: events.slice(3) });
    expect(seqs(await held(b))).toEqual([[S2, [1, 2]]]);
    expect((await raw()).records).toHaveLength(2);
    // The other tab is still saving what may be stored, and in the order the streams were first seen.
    expect(a.status()).toBe('saving');
    await a.sync({ streamId: S3, events: run(1, 1) });
    expect(seqs(await held(b))).toEqual([
      [S2, [1, 2]],
      [S3, [1]],
    ]);
  });

  it('a stream dropped before it was ever stored stays dropped too, on this page and in others', async () => {
    const key = newRawKey();
    const a = open();
    const b = open();
    a.useKey(key);
    b.useKey(key);
    await a.stored();
    await b.stored();
    await a.dropStream(S1);
    await a.sync({ streamId: S1, events: run(1, 1) });
    await b.sync({ streamId: S1, events: run(1, 1) });
    expect(await b.stored()).toEqual([]);
    expect((await raw()).records).toEqual([]);
  });

  it('a drop the disk refused is made again before the next read, and is never read back meanwhile', async () => {
    const key = newRawKey();
    const buffer = open();
    buffer.useKey(key);
    await buffer.stored();
    await buffer.sync({ streamId: S1, events: run(1, 2) });
    const remove = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(() => {
      throw new DOMException('disk', 'UnknownError');
    });
    await buffer.dropStream(S1);
    expect(await buffer.stored()).toEqual([]);
    remove.mockRestore();
    await buffer.sync({ streamId: S1, events: run(1, 3) });
    expect((await raw()).records).toHaveLength(2);
    expect(await buffer.stored()).toEqual([]);
    expect((await raw()).records).toEqual([]);
  });

  it('a wipe and the stale sweep take the marks of dropped streams with them', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-22T06:00:00.000Z') });
    const one = open();
    const two = open(never, SESSION_2);
    for (const buffer of [one, two]) {
      buffer.useKey(newRawKey());
      await buffer.stored();
      await buffer.sync({ streamId: S1, events: run(1, 1) });
      vi.setSystemTime(Date.parse('2026-12-22T08:00:00.000Z'));
      await buffer.dropStream(S1); // not a newer record
      await buffer.dropStream(S2);
      vi.setSystemTime(Date.parse('2026-12-22T06:00:00.000Z'));
    }
    expect((await raw()).streams).toHaveLength(4);
    await one.wipe();
    expect((await raw()).streams.map((row) => row.sessionId)).toEqual([SESSION_2, SESSION_2]);
    vi.setSystemTime(Date.parse('2026-12-22T12:01:00.000Z'));
    await deleteStaleStores(null);
    expect((await raw()).streams).toEqual([]);
  });

  it('one tab deletes what the edge has while the other adds: the copy stays contiguous', async () => {
    const key = newRawKey();
    const a = open();
    const b = open();
    a.useKey(key);
    b.useKey(key);
    await a.stored();
    const events = run(1, 6);
    await a.sync({ streamId: S1, events: events.slice(0, 4) });
    const theirs = (await held(b))[0]?.events ?? [];
    await b.sync({ streamId: S1, events: theirs.slice(2) });
    await a.sync({ streamId: S1, events });
    const left = (await held(b))[0]?.events ?? [];
    expect(left.at(-1)?.seq).toBe(6);
    expect(left.map((e) => e.seq)).toEqual(
      Array.from({ length: left.length }, (_, k) => 7 - left.length + k),
    );
    expect(left.length).toBeGreaterThanOrEqual(4);
  });

  it('both write their own stream at once', async () => {
    const key = newRawKey();
    const a = open();
    const b = open();
    a.useKey(key);
    b.useKey(key);
    await a.stored();
    await b.stored();
    await Promise.all([
      a.sync({ streamId: S1, events: run(1, 40) }),
      b.sync({ streamId: S2, events: run(1, 40) }),
    ]);
    const tails = await held(a);
    expect(tails.map((t) => t.streamId).sort()).toEqual([S2, S1]);
    expect(tails.every((t) => t.events.length === 40)).toBe(true);
    const { streams } = await raw();
    expect(new Set(streams.map((r) => r['rank'])).size).toBe(2);
  });
});

describe('listeners', () => {
  it('hear each change once and can leave', async () => {
    const buffer = open();
    const seen: string[] = [];
    const leave = buffer.onStatus((s) => seen.push(s));
    buffer.useKey(newRawKey());
    await buffer.stored();
    await buffer.sync({ streamId: S1, events: run(1, 1) });
    expect(seen).toEqual(['saving']);
    leave();
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    await buffer.sync({ streamId: S1, events: run(1, 2) });
    expect(buffer.status()).toBe('off');
    expect(seen).toEqual(['saving']);
  });
});
