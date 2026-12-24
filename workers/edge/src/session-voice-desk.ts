// The voice answers of one SessionDO (specs/m3b-candidate-experience.md B-17 to B-20): what a serve, a contact, a chunk, the end
// of a window and the alarm do with the attempts (session-voice.ts) and their bytes (session-voice-store.ts). SessionCore
// authorises every call, runs each one but `assemble` inside its transaction, and saves the session's meta it hands back.
import type { VoiceMime } from '@trace/shared/voice-policy';
import type { CandidateErrorCode, ServedItemV3 } from '@trace/shared/contracts/candidate';
import type { VoiceView } from '@trace/shared/contracts/m3b';
import type { Logger } from '@trace/shared/log';
import type { z } from 'zod';
import { linkTransition } from './session-chain-do.js';
import { MIRROR_LEASE_MS, mirrorBackoffMs, type Meta, type SessionKv } from './session-core.js';
import {
  computeReplacement,
  mediaOf,
  readItem,
  type Slot,
  type V2Header,
} from './session-core-v2.js';
import { iso } from './session-evidence.js';
import { assemble, type Assembly, type VoiceBucket } from './session-voice-store.js';
import {
  admit,
  assembled,
  assemblyDue,
  atEnd,
  closed,
  failed,
  givenUp,
  inContact,
  objectKey,
  partKey,
  partKeys,
  recordingAt,
  reserve,
  retakeOffered,
  servedAttempt,
  stored,
  storedPrefix,
  trashName,
  unsettled,
  uploadDeadline,
  viewOf,
  VoiceBook,
  type VoiceAttempt,
} from './session-voice.js';
import { hasSignature } from './session-voice-duration.js';
import { TimedOut, within } from './session-timeout.js';

/** How long after an upload window R2 is still asked for parts it does not give; then the recording is given up. */
export const VOICE_GIVE_UP_MS = 6 * 60 * 60_000;
/** How many chunk bodies (256 KiB at most each) the object holds at once. */
export const VOICE_BODIES_MAX = 4;

/** One chunk of a recording as the route passes it. */
export interface VoiceChunk {
  position: number;
  attempt: number;
  chunk: number;
  mime: VoiceMime;
  /** What the page says the body hashes to; the object hashes it itself. */
  sha256: string;
  body: Uint8Array;
}

/** What the desk needs of the session it works for. */
export interface VoiceHost {
  kv: SessionKv;
  bucket: VoiceBucket;
  /** How long R2 may take over one call. */
  limitMs: number;
  log: Logger;
  now: () => number;
  transaction: <T>(fn: () => T) => T;
  meta: () => Meta | undefined;
  save: (meta: Meta) => Meta;
  schedule: () => Promise<void>;
  /** A recording is whole: a suspended session tells Postgres. */
  completed: (meta: Meta, now: number) => void;
  /** The last recording a window waited for is settled. */
  windowOver: (meta: Meta, now: number) => void;
}

type ServedVoice = Extract<z.input<typeof ServedItemV3>, { kind: 'voice' }>;

export class VoiceDesk {
  readonly #host: VoiceHost;
  readonly book: VoiceBook;
  /** The chunks whose bodies the object holds now, by name. Not stored: they end with the object. */
  readonly #bodies = new Set<string>();

  constructor(host: VoiceHost) {
    this.#host = host;
    this.book = new VoiceBook(host.kv);
  }

  /**
   * Stores an attempt; the parts of one that is settled are nobody's any more. Nor is an object that was written for it and
   * never noted: the last pass may have died between the two (D1-SEC-4).
   */
  put(meta: Meta, a: VoiceAttempt): void {
    this.book.put(a);
    if (unsettled(a)) return;
    const object = a.recording === null && storedPrefix(a).length > 0 ? objectKey(meta, a) : null;
    this.book.discard(trashName(a), [...partKeys(meta, a), ...(object === null ? [] : [object])]);
  }

  /** R2 with a time limit. A write that lands after it is deleted again when its attempt is settled without it. */
  #r2(of: { position: number; attempt: number }): VoiceBucket {
    const { bucket, limitMs } = this.#host;
    return {
      get: (key) => within(limitMs, bucket.get(key)),
      put: (key, body, type) =>
        within(limitMs, bucket.put(key, body, type), () => this.#landed(of, key)),
      delete: (keys) => within(limitMs, bucket.delete(keys)),
    };
  }

  #landed(of: { position: number; attempt: number }, key: string): void {
    const due = this.#host.transaction(() => {
      const meta = this.#host.meta();
      const a = this.book.get(of.position, of.attempt);
      if (meta === undefined || a === undefined || unsettled(a)) return false;
      if (a.recording !== null && key === objectKey(meta, a)) return false;
      this.book.discard(trashName(a), [key]);
      this.#host.save(this.due(meta, this.#host.now()));
      return true;
    });
    if (due) void this.#host.schedule();
  }

  /** A recording is still to arrive or to be put together. */
  outstanding(): boolean {
    return this.book.all().some(unsettled);
  }

  /** No recording is kept or still to be settled, and no object of one is still to be deleted. */
  empty(): boolean {
    const kept = this.book.all().some((a) => unsettled(a) || a.recording !== null);
    return !kept && this.book.trash().length === 0;
  }

  /** Wakes the alarm when there is something to put together or to delete, or a window that waits for nothing more. */
  due(meta: Meta, now: number): Meta {
    const attempts = this.book.all();
    const over = meta.settle !== undefined || meta.tailClosing === true;
    const due = attempts.some(assemblyDue) || (over && !attempts.some(unsettled));
    if (!due && this.book.trash().length === 0) return meta;
    const work = { nextAt: now, failures: meta.voice?.work?.failures ?? 0 };
    return { ...meta, voice: { latest: meta.voice?.latest ?? null, work } };
  }

  #latest(meta: Meta): VoiceAttempt | undefined {
    const latest = meta.voice?.latest;
    return latest == null ? undefined : this.book.get(latest.position, latest.attempt);
  }

  // ---- time and contact (B-17, B-20) ---------------------------------------------------------------------------------

  /** What a contact says about the recording that may be running: an outage hit it, or no sound came. */
  contact(meta: Meta, now: number, outage: boolean): void {
    const a = this.#latest(meta);
    if (a === undefined) return;
    // Once the manifest is here the recording was over before the outage, as when its time was (B-17 d) or it was closed.
    const cut = outage && recordingAt(a, meta.conn.L);
    const next = cut ? failed(a, 'interrupted', true) : outage ? a : inContact(a, meta.conn.L, now);
    if (next !== a) this.book.put(next);
  }

  /** The suspension cut a running recording off. No retake: the test does not go on. */
  suspended(meta: Meta): void {
    const a = this.#latest(meta);
    if (a !== undefined && recordingAt(a, meta.conn.L)) {
      this.book.put(failed(a, 'interrupted', false));
    }
  }

  /**
   * W1-17: closes the recordings without a manifest whose question can no longer be answered. `a`: that attempt alone, else
   * the one started last.
   */
  passed(
    meta: Meta,
    now: number,
    open: (a: VoiceAttempt) => boolean,
    a = this.#latest(meta),
  ): Meta {
    if (a?.state !== 'open' || a.closing || open(a)) return meta;
    this.put(meta, closed(a));
    return this.#host.save(this.due(meta, now));
  }

  /** The end of the test: what may still arrive, or null when nothing is outstanding. */
  end(
    meta: Meta,
    now: number,
    open: (a: VoiceAttempt) => boolean,
  ): { until: number; closed: false } | null {
    const latest = this.#latest(meta);
    for (const a of this.book.all()) {
      const ran = a.position === latest?.position && a.attempt === latest.attempt && open(a);
      if (unsettled(a)) this.put(meta, atEnd(a, ran, now));
    }
    if (!this.outstanding()) return null;
    return { until: uploadDeadline({ state: 'ended', endAt: now }), closed: false };
  }

  /** The end of a window: nothing more is taken, and what came is the alarm's to put together. */
  close(meta: Meta): void {
    for (const a of this.book.all()) if (unsettled(a)) this.put(meta, closed(a));
  }

  /** §3.6: after a withdrawal nothing is put together any more, not even a recording that is all here. */
  drop(meta: Meta, now: number): Meta {
    for (const a of this.book.all()) if (unsettled(a)) this.put(meta, givenUp(a));
    return this.due(meta, now);
  }

  /** The chain's `settle` entry: how many recordings are whole and how many are not. */
  tally(): { complete: number; incomplete: number } {
    const all = this.book.all().filter((a) => a.startedAt !== null && a.state !== 'skipped');
    const complete = all.filter((a) => a.state === 'complete').length;
    return { complete, incomplete: all.length - complete };
  }

  view(here: (position: number) => boolean): VoiceView[] {
    return viewOf(this.book.all(), here);
  }

  // ---- serving (B-15 to B-18) -------------------------------------------------------------------------------------------

  /**
   * A voice question: the attempt its position is at, with its own nonce. When the candidate asks for the retake that a failure
   * the object saw has earned (W1-19), another question of the pool takes the same place, once. A failed attempt without a
   * manifest is closed, and what came of it is kept; the pieces an acknowledged manifest names may still come (W1-20). A plain
   * read never changes the attempt. The caller has checked that the section is open and this is its current question.
   */
  serve(
    meta: Meta,
    at: {
      header: V2Header;
      slot: Slot;
      position: number;
      servedAt: number;
      now: number;
      retake: boolean;
      nonce: () => string;
      newNonce: () => string;
    },
  ): { item: ServedVoice | null; meta: Meta } {
    const { header, slot, position, now } = at;
    const { section, index } = slot.meta;
    const { kv } = this.#host;
    let next = meta;
    let a = this.book.current(position);
    if (a === undefined) {
      a = servedAttempt({
        position,
        attempt: 1,
        sectionId: section.id,
        drawPosition: slot.k + 1,
        itemVersionId: slot.content.drawn.itemVersionId,
        itemIndex: slot.draw.itemIndex[slot.k] ?? 0,
        maxAnswerSeconds: slot.content.item.maxAnswerSeconds ?? 0,
        nonce: at.nonce(),
        servedAt: at.servedAt,
        retakeOf: null,
      });
      this.book.put(a);
    } else if (
      at.retake &&
      retakeOffered(a, true) &&
      a.failure !== null &&
      a.failure !== 'incomplete'
    ) {
      const { failure, itemVersionId } = a;
      const served = this.book.all().map((b) => b.itemVersionId);
      const pick = computeReplacement(kv, header, slot, itemVersionId, served);
      if (pick === null) {
        this.book.put({ ...a, retakeUnavailable: true });
        return { item: null, meta };
      }
      if (a.state === 'open') this.put(meta, closed(a));
      a = servedAttempt({
        ...{ position, attempt: 2, sectionId: a.sectionId, drawPosition: a.drawPosition, ...pick },
        maxAnswerSeconds: readItem(kv, index, pick.itemIndex).maxAnswerSeconds ?? 0,
        nonce: at.newNonce(),
        servedAt: now,
        retakeOf: { itemVersionId, reason: failure },
      });
      this.book.put(a);
      const data = { sectionId: section.id, position, failure };
      const chain = linkTransition(kv, meta.chain, 'retake', now, data);
      next = this.#host.save(this.due({ ...meta, chain }, now));
    }
    const item = readItem(kv, index, a.itemIndex);
    const { prepSeconds, maxAnswerSeconds } = item;
    // TestPackageV3 gives every voice item its two times (B-15).
    if (prepSeconds === undefined || maxAnswerSeconds === undefined) {
      throw new Error('session_package_missing');
    }
    return {
      item: {
        ...{ position, kind: 'voice', sectionId: section.id, prompt: item.prompt },
        ...mediaOf(item),
        ...{ prepSeconds, maxAnswerSeconds, attempt: a.attempt },
        ...{ servedAt: iso(a.servedAt), nonce: a.nonce },
      },
      meta: next,
    };
  }

  // ---- one chunk (B-19, §7.3) ---------------------------------------------------------------------------------------------

  /**
   * Room for one more body (D1-SEC-7): one per chunk at a time, and few in all. Two pages with an upload each need no more;
   * a flood of copies is told to come back.
   */
  hold(input: VoiceChunk): (() => void) | null {
    const name = `${input.position}:${input.attempt}:${input.chunk}`;
    if (this.#bodies.has(name) || this.#bodies.size >= VOICE_BODIES_MAX) return null;
    this.#bodies.add(name);
    return () => this.#bodies.delete(name);
  }

  /** Hands a chunk's body to R2, under the key its index was reserved for. */
  store(input: VoiceChunk, key: string): Promise<void> {
    return this.#r2(input).put(key, input.body, 'application/octet-stream');
  }

  /** This very chunk was received before: its answer may have been lost, so it is given again, whatever happened since. */
  has(input: VoiceChunk, sha256: string): boolean {
    const a = this.book.get(input.position, input.attempt);
    const kept = a?.chunks[input.chunk];
    return (
      kept?.stored === true &&
      kept.sha256 === sha256 &&
      sha256 === input.sha256 &&
      a?.mime === input.mime
    );
  }

  /**
   * Before R2 is asked: `sha256` is the object's own hash of the body. `put` answers the key the body goes to, its index
   * reserved for that hash, so of two bodies for one index one wins.
   */
  receive(
    meta: Meta,
    input: VoiceChunk,
    sha256: string,
    now: number,
  ): { put: string } | CandidateErrorCode {
    const { position, attempt, body, mime } = input;
    if (body.byteLength === 0 || sha256 !== input.sha256) return 'bad_request';
    const a = this.book.get(position, attempt);
    // Not a question served by voice, or neither the attempt it is at (W0-17) nor named by a replaced one's manifest (W1-20).
    const named = a?.manifest?.chunkSha256[input.chunk] === sha256;
    if (a === undefined || (this.book.current(position)?.attempt !== a.attempt && !named)) {
      return 'conflict';
    }
    const chunk = { index: input.chunk, sha256, bytes: body.byteLength, mime };
    const answer = admit(a, chunk);
    if (answer !== 'put') return answer;
    if (chunk.index === 0 && !hasSignature(mime, body)) {
      // B-17 b: not a recording of the type it says. Nothing of it is kept.
      this.put(meta, givenUp(failed(a, 'corrupt', meta.state === 'in_progress')));
      this.#host.save(this.due(meta, now));
      return 'bad_media';
    }
    this.book.put(reserve(a, chunk));
    return { put: partKey(meta, a, chunk.index, sha256) };
  }

  /** R2 has it: writes the receipt. False when the attempt was closed meanwhile, and nobody reads this part. */
  received(meta: Meta, input: VoiceChunk, sha256: string, key: string, now: number): boolean {
    const { position, attempt, body, mime } = input;
    const chunk = { index: input.chunk, sha256, bytes: body.byteLength, mime };
    const afterEnd = meta.state === 'submitted' || meta.state === 'auto_submitted';
    const kept = stored(this.book.get(position, attempt), chunk, now, afterEnd);
    if (kept === null) this.book.discard(`${position}:late`, [key]);
    else this.book.put(kept);
    if (kept === null || assemblyDue(kept)) this.#host.save(this.due(meta, now));
    return kept !== null;
  }

  // ---- the alarm's part (B-19, B-20) ----------------------------------------------------------------------------------------

  /**
   * Puts together every recording that is all here, and what came of a closed one; deletes parts nobody needs; then ends a
   * window that waited for it. R2 may be down: it is asked again with the mirrors' backoff, and given up 6 hours after the
   * window (the parts themselves last 3 days there). An object that dies in here comes back after the lease and does the same
   * again.
   */
  async assemble(): Promise<void> {
    const { transaction, now, meta: current, save } = this.#host;
    const taken = transaction(() => {
      const meta = current();
      const work = meta?.voice?.work;
      if (meta?.voice === undefined || work == null || work.nextAt > now()) return null;
      save({
        ...meta,
        voice: { ...meta.voice, work: { ...work, nextAt: now() + MIRROR_LEASE_MS } },
      });
      return { meta, attempts: this.book.all().filter(assemblyDue), failures: work.failures };
    });
    if (taken === null) return;
    await this.#host.schedule();
    let clean = true;
    // One call that did not answer in time is enough for this pass: the alarm has more to do. The next one starts elsewhere.
    let stalled = false;
    const first = taken.failures % Math.max(1, taken.attempts.length);
    for (const a of [...taken.attempts.slice(first), ...taken.attempts.slice(0, first)]) {
      if (stalled) break;
      try {
        const out = await assemble(this.#r2(a), taken.meta, a);
        transaction(() => this.#keep(a, out));
      } catch (err) {
        clean = false;
        stalled = err instanceof TimedOut;
      }
    }
    for (const { name, keys } of this.book.trash()) {
      if (stalled) break;
      try {
        await within(this.#host.limitMs, this.#host.bucket.delete(keys));
        transaction(() => this.book.deleted(name, keys));
      } catch (err) {
        clean = false;
        stalled = err instanceof TimedOut;
      }
    }
    const lost = transaction(() => this.#done(clean, taken.failures));
    if (lost > 0) {
      const { sessionId } = taken.meta;
      this.#host.log.error('session.voice_lost', { sessionId, failures: lost });
    }
  }

  /** What became of one recording, unless it was settled another way while R2 worked (a withdrawal). */
  #keep(from: VoiceAttempt, out: Assembly): void {
    const meta = this.#host.meta();
    const a = this.book.get(from.position, from.attempt);
    if (meta === undefined || a === undefined) return;
    if (!assemblyDue(a)) {
      const key = objectKey(meta, a);
      if (out.kind === 'stored' && a.recording === null && key !== null) {
        this.book.discard(trashName(a), [key]);
      }
      return;
    }
    if (out.kind !== 'stored') {
      const running = meta.state === 'in_progress';
      this.put(meta, givenUp(out.kind === 'corrupt' ? failed(a, 'corrupt', running) : a));
      return;
    }
    this.put(meta, assembled(a, out.recording, out.whole));
    if (!out.whole) return;
    const now = this.#host.now();
    const chain = linkTransition(this.#host.kv, meta.chain, 'voice_complete', now, {
      ...{ sectionId: a.sectionId, position: a.position, attempt: a.attempt },
      ...{ chunks: a.manifest?.chunkSha256.length ?? 0, bytes: out.recording.bytes },
    });
    this.#host.completed({ ...meta, chain }, now);
  }

  /** The end of one pass: the next one if something is left. Returns how many recordings were given up. */
  #done(clean: boolean, before: number): number {
    const meta = this.#host.meta();
    if (meta?.voice === undefined) return 0;
    const now = this.#host.now();
    const windowEnd = meta.settle?.until ?? (meta.tailClosing ? meta.conn.tailWindowEnd : null);
    const late = !clean && windowEnd != null && now >= windowEnd + VOICE_GIVE_UP_MS;
    const lost = late ? this.book.all().filter((a) => unsettled(a) && a.closing) : [];
    for (const a of lost) this.put(meta, givenUp(a));
    const failures = clean ? 0 : before + 1;
    const left = this.book.all().some(assemblyDue) || this.book.trash().length > 0;
    const nextAt = clean ? now : now + mirrorBackoffMs(failures);
    const work = left ? { nextAt, failures } : null;
    const next = this.#host.save({ ...meta, voice: { ...meta.voice, work } });
    if (!this.outstanding()) this.#host.windowOver(next, now);
    return lost.length;
  }
}
