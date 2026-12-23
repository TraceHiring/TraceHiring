// Delivers what older streams of a session still hold before anyone types again (specs/m3a-session-authority.md A-7,
// A-13, W2-6 to W2-8). One module for a reload, a new login on the same device and the open page after an outage.
//
// Attach; carry every older stream, oldest first, each under its own numbers with `origin`; attach again and give that
// view. Answer edits are splices on the server's current text, so nothing may be typed in between. The edge skips what
// it already has (`seq` at or below the stream's high-water mark), so a batch whose answer was lost is simply sent
// again. An event leaves this device only when the edge acknowledged it or can no longer take it; when this page has to
// stop for any other reason, the stored copy stays for the next one.
//
// Nothing goes in silence (W2-16). One event the edge refuses as invalid does not take the rest of its stream with it: a
// heartbeat goes in its place. Every edit this device held that the edge refused or can no longer take is counted.
//
// After the end the edge still takes one thing for some minutes: the end of the recording that ran then (M3b B-20 b). It goes
// first, with the token that was live at the end; the answer that holds the receipt has the key as long as that is so.
//
// Nothing here logs an event: a dropped stream logs why and how many.
import type { ClientEventV3, SessionAttachAnswer } from '@trace/shared/contracts/candidate';
import { isOffline, sessionOver, type ApiFailure, type SessionOver } from '../api';
import { offsetOf } from '../flow';
import { log } from '../log';
import { pageNow } from '../page-clock';
import { retryAfterMs } from './retry-after';
import { isEdit, placeOfEdit } from './seal';
import type { Attached, Recover, Recovered, SessionBuffer, StreamTail } from './types';

export const CARRY = {
  /** At most 4 batches a second (the edge allows 5). */
  minGapMs: 250,
  maxEvents: 100,
  /** The edge refuses a body over 64 KiB. */
  maxBodyBytes: 60_000,
  backoffMs: [1_000, 2_000, 4_000, 8_000, 10_000],
  /** A store that cannot be read now may hold edits: this long, in all, is waited for it (W2-16.1). */
  readMs: 10_000,
  readAgainMs: { first: 250, most: 2_000 },
  /** Answers in a row that contradict each other before this gives up and keeps everything. */
  maxOdd: 10,
  /** The receipt waits no longer than this, and a request that is under way, for the end of a recording. */
  lateMs: 10_000,
} as const;

type AnyAttachView = SessionAttachAnswer['view'];
type SuspendedView = Extract<Recovered, { kind: 'suspended' }>['view'];
/** The state tells the views apart (W2-5); the live types list every state, so this has to be said. */
const isSuspendedView = (view: AnyAttachView): view is SuspendedView =>
  view.state === 'suspended_awaiting_reschedule';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** What `work` gives, or null after `ms`. */
const within = async <T>(work: Promise<T>, ms: number): Promise<T | null> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  const first = await Promise.race([work, limit]);
  clearTimeout(timer);
  return first;
};
const encoder = new TextEncoder();
const bytesOf = (value: unknown): number => encoder.encode(JSON.stringify(value)).length;

/**
 * The stored streams and those in memory in one order, oldest first. A stream in both keeps its stored place and its
 * events in memory. One that is only in memory goes before the next memory stream that is stored, else last.
 */
const merge = (stored: readonly StreamTail[], memory: readonly StreamTail[]): StreamTail[] => {
  const inMemory = new Map(memory.map((tail) => [tail.streamId, tail]));
  const out = stored.map((tail) => inMemory.get(tail.streamId) ?? tail);
  let at = out.length;
  for (const tail of [...memory].reverse()) {
    const place = out.findIndex((o) => o.streamId === tail.streamId);
    if (place >= 0) at = Math.min(at, place);
    else out.splice(at, 0, tail);
  }
  return out;
};

/**
 * The order to carry in: oldest first (W2-8), so every edit meets the text it was typed on. Two streams that both edit
 * one item are the exception: the newer page went live without the older one's edits, which could not be read then, so
 * its text goes first and the edge refuses the older edits of that item (W2-15).
 */
const inCarryOrder = (tails: readonly StreamTail[]): readonly StreamTail[] => {
  const taken = new Set<string>();
  for (const { events } of tails) {
    const places = new Set(events.filter(isEdit).map(placeOfEdit));
    if ([...places].some((place) => taken.has(place))) return [...tails].reverse();
    for (const place of places) taken.add(place);
  }
  return tails;
};

/** The first events of a tail that fit one request: at least one, at most `max`. */
const firstBatch = (events: readonly ClientEventV3[], max: number, envelope: number) => {
  const out: ClientEventV3[] = [];
  let bytes = envelope;
  for (const event of events) {
    const size = bytesOf(event) + 1;
    if (out.length >= max || (out.length > 0 && bytes + size > CARRY.maxBodyBytes)) break;
    out.push(event);
    bytes += size;
  }
  return out;
};

/** The first events that fit one request with this head. */
export const batchOf = (head: object, events: readonly ClientEventV3[]): ClientEventV3[] =>
  firstBatch(events, CARRY.maxEvents, bytesOf({ ...head, events: [] }));

/**
 * Asks a store that may be slow or failing until it answers, for `time.left` ms in all, which it uses up. Null when it
 * did not, or when `mayRun` ends it.
 */
const readInTime = async <T>(
  ask: () => Promise<T | null>,
  time: { left: number },
  mayRun: () => boolean,
): Promise<T | null> => {
  let pause: number = CARRY.readAgainMs.first;
  while (time.left > 0 && mayRun()) {
    const began = performance.now();
    const got = await within(ask(), time.left);
    if (got !== null) return got;
    await wait(Math.max(0, Math.min(pause, time.left - (performance.now() - began))));
    time.left -= performance.now() - began;
    pause = Math.min(pause * 2, CARRY.readAgainMs.most);
  }
  return null;
};

/**
 * How many edits this device holds that nobody can deliver any more, or 0 when its store cannot be read in time: no
 * screen waits longer for them (W2-16.3).
 */
export const heldEdits = async (
  buffer: Pick<SessionBuffer, 'lockedEdits'>,
  mayRun: () => boolean,
): Promise<number> => {
  const count = await readInTime(() => buffer.lockedEdits(), { left: CARRY.readMs }, mayRun);
  if (count === null && mayRun()) log.warn('candidate.held_unread');
  return count ?? 0;
};

export const recover: Recover = async (deps) => {
  const { api, sessionToken } = deps;
  /** When a carry after the end gives up. */
  let until = Infinity;
  const mayRun = () => deps.mayRun() && performance.now() < until;
  const pause = (ms: number) => wait(Math.max(0, Math.min(ms, until - performance.now())));
  /** What is left to carry, kept here too: the device may stop storing half-way. */
  let work: StreamTail[] = [...deps.memory];
  /** Per stream the last `seq` the edge has, or Infinity once it takes no more of it. */
  const settled = new Map<string, number>();
  /** Answer edits that will not be in the view. Each is counted when it is settled or replaced, so once. */
  let refused = 0;
  const lose = (count: number) => {
    refused += count;
    if (count > 0) deps.onLost?.(count);
  };
  /** Of events the edge will never take. */
  const neverBegun = (events: readonly ClientEventV3[]) => {
    for (const e of events) if (e.kind === 'voice.start') deps.onRefusedStart?.(e.item, e.attempt);
  };
  let told = false;
  let lastSentAt = -Infinity;
  let failures = 0;
  let odd = 0;

  const left = (tail: StreamTail): StreamTail => {
    const upTo = settled.get(tail.streamId) ?? 0;
    return { streamId: tail.streamId, events: tail.events.filter((e) => e.seq > upTo) };
  };

  /**
   * Puts a heartbeat with the same `seq` and `t` in the place of an event the edge refuses and, when it is an edit, of
   * every later edit of its item: those were typed on a text the edge will never have.
   */
  const replace = (tail: StreamTail, bad: ClientEventV3) => {
    let count = 0;
    tail.events = tail.events.map((e) => {
      const builtOn =
        isEdit(bad) && isEdit(e) && placeOfEdit(e) === placeOfEdit(bad) && e.seq > bad.seq;
      if (e.seq !== bad.seq && !builtOn) return e;
      if (isEdit(e)) count += 1;
      return { seq: e.seq, t: e.t, kind: 'heartbeat' };
    });
    lose(count);
    neverBegun([bad]);
    log.warn('candidate.carry_dropped', { why: 'invalid', count });
  };

  const end = (why: SessionOver | 'network'): Recovered => ({
    kind: 'end',
    why,
    refused,
  });

  const backOff = () => {
    failures += 1;
    return pause(CARRY.backoffMs[Math.min(failures, CARRY.backoffMs.length) - 1] ?? 10_000);
  };

  /** Waits out a failure that may pass and says true; false for any other. */
  const passes = async (failure: ApiFailure): Promise<boolean> => {
    if (failure.status === 429) {
      await pause(retryAfterMs(failure.retryAfterSeconds));
      return true;
    }
    if (!isOffline(failure)) return false;
    odd = 0;
    await backOff();
    return true;
  };

  const attach = async (): Promise<Attached | Recovered> => {
    while (mayRun()) {
      const sentAtMono = performance.now();
      const sentAt = pageNow();
      const res = await api.attach(sessionToken);
      if (res.ok) {
        failures = 0;
        const offsetMs = offsetOf(res.value.view.serverNow, sentAt, pageNow());
        return { answer: res.value, offsetMs, sentAtMono };
      }
      if (!(await passes(res))) {
        return end(sessionOver(res.code));
      }
    }
    return end('network');
  };

  /**
   * Carries one older stream until nothing of it is left. `active`: the stream of the running session the batches are
   * sent on, or null on a suspended one, whose carry names its own stream. `next`: go on with the next stream.
   * `attach`: the session changed; attach and go on with what is left. `over`: the tail window has ended.
   */
  const carry = async (
    tail: StreamTail,
    active: string | null,
    drop: (tail: StreamTail, why: string) => Promise<void>,
    keep: (rest: StreamTail) => Promise<void>,
  ): Promise<'next' | 'attach' | 'over' | Recovered> => {
    const { streamId } = tail;
    const head = { streamId: active ?? streamId, origin: { streamId } };
    const envelope = bytesOf({ ...head, events: [] });
    let max: number = CARRY.maxEvents;
    for (;;) {
      const { events } = left(tail);
      const first = events[0];
      const last = events.at(-1);
      if (first === undefined || last === undefined) return 'next';
      const gap = lastSentAt + CARRY.minGapMs - performance.now();
      if (gap > 0) await wait(gap);
      if (!mayRun()) return end('network');
      lastSentAt = performance.now();
      const batch = firstBatch(events, max, envelope);
      const res = await api.events(sessionToken, { ...head, events: batch });

      const inOrder = !res.ok && res.code === 'out_of_order';
      if (res.ok || inOrder) {
        const { ackSeq = -1, refusedSeqs = [] } = res.ok ? res.value : res;
        // Progress: the edge has at least the first event of the batch.
        if (ackSeq >= first.seq) {
          failures = 0;
          odd = 0;
          const listed = batch.filter((e) => refusedSeqs.includes(e.seq));
          lose(listed.filter(isEdit).length);
          neverBegun(listed);
          settled.set(streamId, ackSeq);
          await keep(left(tail));
          continue;
        }
        if (inOrder && ackSeq >= 0 && ackSeq + 1 < first.seq) {
          // The edge misses events this device does not have: nothing after them can be taken.
          await drop(tail, 'gap');
          return 'next';
        }
        odd += 1;
        if (odd >= CARRY.maxOdd) return end('network');
        await backOff();
        continue;
      }

      if (res.code === 'bad_request' || res.code === 'too_large' || res.code === 'bad_media') {
        // Nothing of the batch was stored. It gets smaller until the event the edge refuses stands alone.
        if (batch.length > 1) {
          max = Math.floor(batch.length / 2);
          continue;
        }
        if (res.code === 'bad_request' && first.kind !== 'heartbeat') {
          replace(tail, first);
          await keep(left(tail));
          max = CARRY.maxEvents;
          continue;
        }
        await drop(tail, 'refused');
        return 'next';
      }
      if (res.code === 'stream_closed' && res.streamId === streamId) {
        // What the edge has of it was delivered, though the answer to that was lost, except what it refused.
        const listed = new Set(res.refusedSeqs ?? []);
        const refusedHere = events.filter((e) => listed.has(e.seq));
        lose(refusedHere.filter(isEdit).length);
        neverBegun(refusedHere);
        settled.set(streamId, Math.max(first.seq - 1, res.ackSeq ?? 0));
        await drop(tail, 'closed');
        return 'next';
      }
      if (res.code === 'suspended' && active === null) return 'over';
      const changed =
        res.code === 'suspended' ||
        res.code === 'closed' ||
        res.code === 'link_expired' ||
        res.code === 'link_revoked' ||
        (res.code === 'stream_closed' && res.streamId === active);
      if (changed || res.code === 'stream_closed') {
        odd += 1;
        if (odd >= CARRY.maxOdd) return end('network');
        return 'attach';
      }
      if (!(await passes(res))) {
        return end(sessionOver(res.code));
      }
    }
  };

  /**
   * The streams that hold the end of a recording, to a session that is over. The edge refuses the other answers in them by
   * name, but says nothing of notes: those count as lost here, and a heartbeat goes in their place.
   */
  const carryLate = async (
    held: readonly StreamTail[],
    ...how: [
      drop: (tail: StreamTail, why: string) => Promise<void>,
      keep: (rest: StreamTail) => Promise<void>,
    ]
  ): Promise<void> => {
    until = performance.now() + CARRY.lateMs;
    for (const tail of inCarryOrder(held)) {
      if (!tail.events.some((e) => e.kind === 'answer.voice')) continue;
      lose(tail.events.filter((e) => e.kind === 'scratch.text').length);
      tail.events = tail.events.map((e) =>
        e.kind === 'scratch.text' ? { seq: e.seq, t: e.t, kind: 'heartbeat' } : e,
      );
      if ((await carry(tail, null, ...how)) !== 'next') break;
    }
    until = Infinity;
  };

  /** For all the reads of this recovery together. */
  const readTime = { left: CARRY.readMs as number };
  /**
   * The stored streams, or null when they could not be read; those stay on the device for the next recovery. `again`:
   * a null is tried again while the time for it lasts.
   */
  const read = async (buffer: SessionBuffer, again: boolean): Promise<StreamTail[] | null> => {
    if (again) return readInTime(() => buffer.stored(), readTime, mayRun);
    return readTime.left > 0 && mayRun() ? within(buffer.stored(), readTime.left) : null;
  };

  let given = deps.attached;
  for (;;) {
    const here = given ?? (await attach());
    given = null;
    if ('kind' in here) return here;
    if (!mayRun()) return end('network');
    const { view, bufferKey } = here.answer;
    const buffer = deps.buffer(view.sessionId);
    const isSuspended = isSuspendedView(view);
    const drop = async (tail: StreamTail, why: string) => {
      const { streamId, events } = left(tail);
      lose(events.filter(isEdit).length);
      neverBegun(events);
      settled.set(streamId, Infinity);
      log.warn('candidate.carry_dropped', { why, count: events.length });
      await buffer.dropStream(streamId);
    };
    const keep = (rest: StreamTail) =>
      rest.events.length === 0 ? buffer.dropStream(rest.streamId) : buffer.sync(rest);
    // A session that is over or past its window answers without its key: what it cannot open here is lost.
    const locked = async () => (bufferKey === undefined ? heldEdits(buffer, mayRun) : 0);
    if (!isSuspended && view.receipt !== undefined) {
      // Nothing more is taken but the end of a recording: what this device still holds without an answer from the edge counts as
      // lost.
      if (bufferKey !== undefined) buffer.useKey(bufferKey);
      const held = merge((await read(buffer, bufferKey !== undefined)) ?? [], work).map(left);
      if (bufferKey !== undefined) await carryLate(held, drop, keep);
      const sealed = await locked();
      if (!mayRun()) return end('network'); // nobody would be told: the store stays for the next page
      lose(held.flatMap((tail) => left(tail).events.filter(isEdit)).length + sealed);
      await buffer.wipe();
      return { kind: 'receipt', receipt: view.receipt, refused };
    }
    // A suspended answer without a key: its window is over, or nothing was ever stored under one. Neither takes a new.
    if (!isSuspended || bufferKey !== undefined) buffer.useKey(bufferKey);

    // Without a key in the answer nothing was ever stored that can still be delivered.
    const stored = await read(buffer, bufferKey !== undefined);
    work = merge(stored ?? [], work)
      .map(left)
      .filter((tail) => tail.events.length > 0);
    if (!mayRun()) return end('network');
    if (work.length === 0) {
      if (isSuspended) return { kind: 'suspended', view, refused: refused + (await locked()) };
      const { offsetMs, sentAtMono } = here;
      return { kind: 'live', view, offsetMs, sentAtMono, refused };
    }
    if (!told) {
      told = true;
      deps.onCarrying?.();
    }

    const active = isSuspended ? null : view.streamId;
    // A stream is never carried onto itself: the next attach makes it an older one.
    const older = work.some((tail) => tail.streamId === active) ? [] : work;
    for (const tail of inCarryOrder(older)) {
      const out = await carry(tail, active, drop, keep);
      if (out === 'next') continue;
      if (out === 'attach') break;
      if (out !== 'over') return out;
      for (const rest of work.map(left)) {
        if (rest.events.length > 0) await drop(rest, 'window');
      }
      break;
    }
    // Suspended: its view holds no answers, so it is not read again. Else attach for the text with the tails in it.
    if (isSuspended && work.every((tail) => left(tail).events.length === 0)) {
      return { kind: 'suspended', view, refused: refused + (await locked()) };
    }
  }
};
