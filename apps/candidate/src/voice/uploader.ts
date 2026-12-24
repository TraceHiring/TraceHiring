// Sends the recordings of one session, piece by piece (specs/m3b-candidate-experience.md B-19 to B-21; rule 8). A piece leaves
// the device only when the edge has acknowledged the start of its recording, and is kept until the edge has the piece: in
// memory by the page that recorded it, and sealed in the store for the next page. An outage only delays: the same
// piece is sent again, and the edge takes it once. One request at a time. Nothing here throws, and nothing here is logged.
import type { VoiceView } from '@trace/shared/contracts/candidate';
import type { VoiceMime } from '@trace/shared/voice-policy';
import { isOffline, type ApiFailure } from '../api';
import { retryAfterMs } from '../buffer/retry-after';
import { openPiece, sealPiece } from './seal';
import { createVoiceStore, type VoicePlace } from './store';
import type { OpenVoiceDeps, VoiceTakeState, VoiceUpload } from './types';

const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 10_000];
/** A store that cannot be read now is asked again; it may hold a recording. */
const READ_AGAIN_MS = [250, 1_000, 2_000, 4_000];

const hex = (bytes: ArrayBuffer): string =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (bytes: Uint8Array): Promise<string> =>
  hex(await crypto.subtle.digest('SHA-256', bytes as BufferSource));

/**
 * What a refusal means for whatever was asked. `later`: nobody has decided anything, or it was too often. `token`: this page's token
 * is no good, and a new login may do it. `final`: the edge will never do it.
 */
export const meaningOf = (res: ApiFailure): 'later' | 'token' | 'final' => {
  if (isOffline(res) || res.status === 429 || res.status >= 500) return 'later';
  return res.status === 401 || res.status === 403 ? 'token' : 'final';
};

/** A piece that the edge does not have yet. */
interface Piece {
  /** By the page that recorded it; a piece of an earlier page is read when it is sent. */
  sound: { mime: VoiceMime; bytes: Uint8Array; sha256: string } | null;
  stored: boolean;
  /** It was tried, and there is no place for it now: it is only in the memory of this page. */
  homeless: boolean;
}

interface Take {
  place: VoicePlace;
  /** The edge has the start. */
  acknowledged: boolean;
  /** The edge has the manifest. */
  recorded: boolean;
  /** This page is still recording it, or has not queued its manifest yet. */
  open: boolean;
  /** This page made it, so it has a manifest to wait for. */
  mine: boolean;
  /** The edge takes nothing more of it. */
  over: boolean;
  lost: boolean;
  /** Another recording took its place: what becomes of it is not the candidate's concern any more. */
  replaced: boolean;
  pieces: Map<number, Piece>;
  /** The last piece taken over: the next one waits for it, so the first piece is also the first to go. */
  reading: Promise<unknown>;
  sent: number;
  total: number;
  told: VoiceTakeState;
}

const NOTHING: VoiceUpload = { kind: 'none' };
const NO_TAKE: VoiceTakeState = { state: 'none', sent: 0, total: 0 };
const nameOf = (position: number, attempt: number) => `${position}:${attempt}`;

export interface Uploader {
  /** From now on pieces can be sealed; those of an earlier page can be read and sent. */
  useKey(key: CryptoKey): void;
  /** There will be no key. `final`: the edge has deleted it with the session's end, so nothing stored opens any more. */
  noKey(why: 'token' | 'final'): void;
  begin(place: VoicePlace): void;
  /** Takes over the next piece. Resolves with its hash and size, or null when it could not be read. */
  add(
    place: VoicePlace,
    chunk: number,
    mime: VoiceMime,
    blob: Blob,
  ): Promise<{ sha256: string; bytes: number } | null>;
  /** The recording ended. `lost`: without a manifest. */
  ended(place: VoicePlace, lost: boolean): void;
  /** Nobody wants the rest of it. */
  drop(place: VoicePlace): void;
  known(attempts: readonly VoiceView[]): void;
  refused(position: number, attempt: number): void;
  startRefused(position: number, attempt: number): void;
  retaken(position: number): void;
  heardAt(): number | null;
  take(position: number, attempt: number): VoiceTakeState;
  kept(): boolean;
  upload(): VoiceUpload;
  subscribe(listener: () => void): () => void;
  wipe(): Promise<void>;
  close(): void;
}

export const createUploader = ({
  api,
  sessionToken,
  sessionId,
}: Pick<OpenVoiceDeps, 'api' | 'sessionToken' | 'sessionId'>): Uploader => {
  const store = createVoiceStore();
  const takes = new Map<string, Take>();
  const listeners = new Set<() => void>();
  let key: CryptoKey | null = null;
  let closed = false;
  let wiped = false;
  /** The token is no good any more: a new login may send the rest. */
  let refusedToken = false;
  let latest: readonly VoiceView[] = [];
  /** Places whose recording here the edge never began, also of recordings that are not read from the store yet. */
  const notBegun = new Set<string>();
  let upload: VoiceUpload = NOTHING;
  let heardAt: number | null = null;

  // ---- what the screens see ----------------------------------------------------------------------------------------

  const canSend = (t: Take) => t.acknowledged && !t.over && !refusedToken;
  const stateOf = (t: Take): VoiceTakeState => {
    const { sent, total } = t;
    const waits = t.pieces.size > 0 || t.open || (t.mine && !t.recorded);
    return { state: t.lost ? 'lost' : waits ? 'sending' : 'sent', sent, total };
  };
  const uploadNow = (): VoiceUpload => {
    const all = [...takes.values()].filter((t) => t.total > 0);
    const sending = all.filter((t) => canSend(t) && t.pieces.size > 0);
    const sum = (of: 'sent' | 'total') => sending.reduce((n, t) => n + t[of], 0);
    if (sending.length > 0) return { kind: 'sending', sent: sum('sent'), total: sum('total') };
    const counted = all.filter((t) => !t.replaced);
    if (counted.some((t) => t.lost || t.pieces.size > 0)) return { kind: 'incomplete' };
    return counted.length > 0 ? { kind: 'done' } : NOTHING;
  };
  const changed = () => {
    const next = uploadNow();
    if (JSON.stringify(next) !== JSON.stringify(upload)) upload = next;
    for (const t of takes.values()) {
      const state = stateOf(t);
      if (JSON.stringify(state) !== JSON.stringify(t.told)) t.told = state;
    }
    for (const listener of [...listeners]) listener();
  };

  // ---- the store: one job at a time --------------------------------------------------------------------------------

  let chain: Promise<unknown> = Promise.resolve();
  const queue = (job: () => Promise<unknown>): Promise<void> => {
    const done = chain.then(async () => {
      if (!wiped) await job();
    });
    chain = done.catch(() => undefined);
    return chain.then(() => undefined);
  };
  const homeless = () =>
    [...takes.values()].flatMap((t) =>
      [...t.pieces]
        .filter(([, piece]) => piece.homeless)
        .map(([chunk, piece]) => ({ t, chunk, piece })),
    );
  /** Seals and stores a piece. False: there is no place for it now, and it stays in memory. */
  const place = async (t: Take, chunk: number, piece: Piece): Promise<boolean> => {
    if (piece.sound === null || piece.stored || t.pieces.get(chunk) !== piece) return true;
    const sealed =
      key === null ? null : await sealPiece(key, sessionId, t.place, chunk, piece.sound);
    if (wiped) return true;
    const is = sealed !== null && (await store.put(sessionId, t.place, chunk, sealed)) === 'stored';
    piece.stored = is;
    piece.homeless = !is;
    if (is && t.acknowledged) await store.acknowledge(sessionId, t.place);
    changed();
    return is;
  };
  /** Stores a piece, unless the edge has it by now, after those that found no place before (M3B-REV-20). */
  const keep = (t: Take, chunk: number, piece: Piece) =>
    queue(async () => {
      await placeAgain();
      await place(t, chunk, piece);
    });
  const placeAgain = async (): Promise<void> => {
    for (const { t, chunk, piece } of homeless()) if (!(await place(t, chunk, piece))) return;
  };
  /** The edge has the piece, or takes no more of it. With the last one the recording itself goes. */
  const forget = (t: Take, chunks: number[]) => {
    for (const chunk of chunks) t.pieces.delete(chunk);
    void queue(async () => {
      if (t.pieces.size === 0 && !t.open) await store.drop(sessionId, t.place);
      else for (const chunk of chunks) await store.drop(sessionId, t.place, chunk);
      await placeAgain();
    });
  };
  const giveUp = (t: Take, lost: boolean) => {
    t.over = true;
    t.lost ||= lost;
    forget(t, [...t.pieces.keys()]);
  };

  // ---- sending -----------------------------------------------------------------------------------------------------

  let sending = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void pump();
    }, ms);
  };
  /** A recording that the candidate replaced goes last: the new one counts when it arrives in full (M5-12). */
  const next = (): { t: Take; chunk: number; piece: Piece } | null => {
    const inOrder = [...takes.values()].sort((a, b) => Number(a.replaced) - Number(b.replaced));
    for (const t of inOrder) {
      if (!canSend(t)) continue;
      const chunk = Math.min(...t.pieces.keys());
      const piece = t.pieces.get(chunk);
      if (piece !== undefined && (piece.sound !== null || key !== null)) return { t, chunk, piece };
    }
    return null;
  };

  /**
   * A piece of an earlier page. `lost`: it does not open. `gone`: another page of this session has dealt with it. `later`: the
   * store does not answer now.
   */
  const soundOf = async (
    t: Take,
    chunk: number,
    piece: Piece,
  ): Promise<NonNullable<Piece['sound']> | 'lost' | 'gone' | 'later'> => {
    if (piece.sound !== null) return piece.sound;
    const kept = await store.read(sessionId, t.place, chunk);
    if (kept === null) return 'later';
    if (kept.piece === null) return 'gone';
    if (key === null) return 'later';
    const opened = await openPiece(key, sessionId, t.place, chunk, kept.piece);
    return opened === null ? 'lost' : { ...opened, sha256: await sha256(opened.bytes) };
  };

  const backOff = () => {
    failures += 1;
    later(BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1] ?? 10_000);
  };

  /** What a refusal means for the piece. False: ask again later. */
  const refusedPiece = (t: Take, chunk: number, res: ApiFailure): boolean => {
    switch (res.code) {
      case 'withdrawn':
        void wipe();
        return true;
      // The edge holds another sound under this number, or this one does not fit: the others may still count.
      case 'conflict':
      case 'too_large':
      case 'bad_request':
        t.lost = true;
        forget(t, [chunk]);
        return true;
      default:
        break;
    }
    const meaning = meaningOf(res);
    if (meaning === 'token') refusedToken = true;
    else if (meaning === 'final') giveUp(t, true);
    else if (res.status === 429) later(retryAfterMs(res.retryAfterSeconds));
    else backOff();
    return meaning !== 'later';
  };

  const pump = async (): Promise<void> => {
    if (sending || timer !== undefined) return;
    sending = true;
    try {
      for (let due = next(); due !== null && !closed; due = next()) {
        const { t, chunk, piece } = due;
        const { position, attempt } = t.place;
        const sound = await soundOf(t, chunk, piece);
        if (closed) return;
        if (t.pieces.get(chunk) !== piece || !canSend(t)) continue; // refused or given up while it was read
        if (sound === 'later') return backOff();
        if (sound === 'lost' || sound === 'gone') {
          if (sound === 'lost') t.lost = true;
          else t.sent += 1;
          forget(t, [chunk]);
          changed();
          continue;
        }
        const { mime, bytes: body } = sound;
        const sentAt = performance.now();
        const res = await api.voiceChunk(sessionToken, {
          ...{ position, attempt, chunk, mime, body },
          sha256: sound.sha256,
        });
        if (res.ok) heardAt = sentAt;
        if (closed) return;
        if (t.pieces.get(chunk) !== piece) continue; // given up meanwhile
        if (res.ok) {
          failures = 0;
          t.sent += 1;
          forget(t, [chunk]);
        } else if (!refusedPiece(t, chunk, res)) return;
        changed();
      }
    } finally {
      sending = false;
    }
  };

  // ---- what an earlier page left -------------------------------------------------------------------------------------

  const load = async (): Promise<void> => {
    for (let k = 0; !closed; k += 1) {
      const found = await store.list(sessionId);
      if (closed) return;
      if (found === null) {
        const wait = READ_AGAIN_MS[k];
        if (wait === undefined) return;
        await new Promise((resolve) => setTimeout(resolve, wait));
        continue;
      }
      for (const { acknowledged, chunks, ...place } of found) {
        const name = nameOf(place.position, place.attempt);
        if (takes.has(name)) continue; // this page began it meanwhile
        if (chunks.length === 0) {
          void queue(() => store.drop(sessionId, place));
          continue;
        }
        takes.set(name, {
          ...{ place, acknowledged, recorded: false, open: false, mine: false },
          ...{ over: false, lost: false, replaced: false },
          pieces: new Map(
            chunks.map((chunk) => [chunk, { sound: null, stored: true, homeless: false }]),
          ),
          reading: Promise.resolve(),
          ...{ sent: 0, total: chunks.length, told: NO_TAKE },
        });
      }
      return apply();
    }
  };

  /** What the edge said last, on what is known here. */
  const apply = () => {
    for (const name of notBegun) {
      const t = takes.get(name);
      if (t !== undefined && !t.over) giveUp(t, true);
    }
    for (const { position, attempt, state } of latest) {
      const older = attempt === 2 ? takes.get(nameOf(position, 1)) : undefined;
      if (older !== undefined) older.replaced = true;
      const t = takes.get(nameOf(position, attempt));
      if (t === undefined || t.over) continue;
      t.recorded ||= state === 'recorded' || state === 'complete';
      if (state === 'complete')
        giveUp(t, false); // it has them all
      else if (state === 'incomplete' || state === 'skipped')
        giveUp(t, t.pieces.size > 0 || t.mine);
      else if (!t.acknowledged) {
        t.acknowledged = true;
        void queue(() => store.acknowledge(sessionId, t.place));
      }
    }
    changed();
    void pump();
  };

  const wipe = async (): Promise<void> => {
    closed = true;
    clearTimeout(timer);
    takes.clear();
    changed();
    await queue(() => store.wipe(sessionId));
    wiped = true;
    store.close();
  };

  const loaded = load();

  return {
    useKey(given) {
      key = given;
      for (const t of takes.values())
        for (const [chunk, piece] of t.pieces) void keep(t, chunk, piece);
      void pump();
    },
    noKey(why) {
      if (why === 'token') refusedToken = true;
      else
        void loaded.then(() => {
          if (closed) return;
          for (const t of takes.values()) {
            const pieces = [...t.pieces.values()];
            if (pieces.length > 0 && pieces.every((p) => p.sound === null)) giveUp(t, true);
          }
          void queue(() => store.wipe(sessionId));
          changed();
        });
      changed();
    },
    begin(place) {
      notBegun.delete(nameOf(place.position, place.attempt));
      // What an earlier page recorded here never counted: the edge has no start of it.
      void queue(() => store.drop(sessionId, place));
      takes.set(nameOf(place.position, place.attempt), {
        ...{ place, acknowledged: false, recorded: false, open: true, mine: true },
        ...{ over: false, lost: false, replaced: false },
        ...{ pieces: new Map(), reading: Promise.resolve(), sent: 0, total: 0, told: NO_TAKE },
      });
      changed();
    },
    add({ position, attempt }, chunk, mime, blob) {
      const t = takes.get(nameOf(position, attempt));
      if (t === undefined || closed) return Promise.resolve(null);
      t.total += 1;
      const read = t.reading.then(async () => {
        const piece: Piece = { sound: null, stored: false, homeless: false };
        try {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          piece.sound = { mime, bytes, sha256: await sha256(bytes) };
        } catch {
          t.lost = true;
          changed();
          return null;
        }
        const { sha256: hash, bytes } = piece.sound;
        if (!closed && !t.over) {
          t.pieces.set(chunk, piece);
          void keep(t, chunk, piece);
          void pump();
        }
        changed();
        return { sha256: hash, bytes: bytes.length };
      });
      t.reading = read;
      return read;
    },
    ended({ position, attempt }, lost) {
      const t = takes.get(nameOf(position, attempt));
      if (t === undefined) return;
      t.open = false;
      t.lost ||= lost;
      if (t.pieces.size === 0) forget(t, []);
      changed();
    },
    drop({ position, attempt }) {
      const t = takes.get(nameOf(position, attempt));
      if (t === undefined) return;
      t.open = false;
      giveUp(t, true);
      changed();
    },
    known(attempts) {
      if (closed) return;
      latest = attempts;
      apply();
    },
    refused(position, attempt) {
      const t = takes.get(nameOf(position, attempt));
      if (t === undefined) return;
      t.lost = true;
      changed();
    },
    startRefused(position, attempt) {
      notBegun.add(nameOf(position, attempt));
      if (!closed) apply();
    },
    retaken(position) {
      const t = takes.get(nameOf(position, 1));
      if (t === undefined) return;
      t.replaced = true;
      if (!t.recorded) giveUp(t, false);
      changed();
    },
    heardAt: () => heardAt,
    take: (position, attempt) => takes.get(nameOf(position, attempt))?.told ?? NO_TAKE,
    kept: () => homeless().length === 0,
    upload: () => upload,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    wipe,
    close() {
      closed = true;
      clearTimeout(timer);
      void queue(async () => store.close());
    },
  };
};
