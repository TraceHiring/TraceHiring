// What a batch's M3b events do (specs/m3b-candidate-experience.md §3.4, §6). SessionCore's accept loop hands each one over
// after the checks every event gets; the changes are kept here until the whole batch is accepted, so a refused batch leaves
// nothing behind. An event that is not applied is acknowledged and not stored, except a manifest, which is stored as refused
// like every other answer. Those two, and a start that was not taken (W3-1), are listed to the page as refused.
import type { EventBody } from './session-evidence.js';
import {
  finish,
  skip,
  start,
  type Moved,
  type StartContext,
  type Taken,
  type VoiceAttempt,
  type VoiceBook,
} from './session-voice.js';

type VoiceEvent = Extract<
  EventBody,
  { kind: 'voice.start' | 'voice.fail' | 'voice.skip' | 'answer.voice' }
>;
export const isVoiceEvent = (body: EventBody): body is VoiceEvent =>
  body.kind === 'voice.start' ||
  body.kind === 'voice.fail' ||
  body.kind === 'voice.skip' ||
  body.kind === 'answer.voice';

export interface Handled {
  taken: Taken;
  /** The event as it is stored. */
  body: EventBody;
}

export interface VoiceContext extends Omit<StartContext, 'latest'> {
  /** The question may be answered at `at`: its section is open and it was not passed (W1-17). */
  open: boolean;
  /** When the older stream that a carry brings was opened; null on the page's own stream. */
  carriedFrom: number | null;
  /** The no-voice accommodation is pinned (B-8). */
  micMonitoringOff: boolean;
}

export class Intake {
  readonly #book: VoiceBook;
  readonly #changed = new Map<string, VoiceAttempt>();
  /** The attempt started last in the session. */
  latest: { position: number; attempt: number } | null;

  constructor(book: VoiceBook, latest: Intake['latest']) {
    this.#book = book;
    this.latest = latest;
  }

  /** The attempts this batch changed. */
  get attempts(): VoiceAttempt[] {
    return [...this.#changed.values()];
  }

  #get(position: number, attempt: number): VoiceAttempt | undefined {
    return this.#changed.get(`${position}:${attempt}`) ?? this.#book.get(position, attempt);
  }

  voice(body: VoiceEvent, ctx: VoiceContext): Handled {
    const current = this.#get(body.item, 2) ?? this.#get(body.item, 1);
    const moved = this.#voice(body, current, ctx);
    if (moved === 'noted') return { taken: 'ok', body };
    if (moved.taken !== 'ok') return { taken: moved.taken, body };
    this.#changed.set(`${body.item}:${moved.a.attempt}`, moved.a);
    if (body.kind === 'voice.start') {
      this.latest = { position: body.item, attempt: moved.a.attempt };
    }
    // Only a pinned accommodation may be named as the reason, in this storage alone (B-8, W0-19).
    return body.kind === 'voice.skip' && body.reason === 'accommodation' && !ctx.micMonitoringOff
      ? { taken: 'ok', body: { ...body, reason: 'mic_unavailable' } }
      : { taken: 'ok', body };
  }

  #voice(body: VoiceEvent, current: VoiceAttempt | undefined, ctx: VoiceContext): Moved | 'noted' {
    if (body.kind === 'voice.fail') {
      // What the page says went wrong. It grants nothing (B-17).
      return this.#get(body.item, body.attempt) === undefined ? { taken: 'refused' } : 'noted';
    }
    if (!ctx.open) return { taken: 'refused' };
    switch (body.kind) {
      case 'answer.voice':
        // Of the attempt the question is at: a replaced one without a manifest is closed (W1-20). And never of a recording that
        // another page began after this one was left (W3-1; the rule for typed answers is W2-15).
        if (
          ctx.carriedFrom !== null &&
          current?.streamId !== ctx.streamId &&
          (current?.startedAt ?? 0) > ctx.carriedFrom
        ) {
          return { taken: 'refused' };
        }
        return finish(current?.attempt === body.attempt ? current : undefined, body, ctx.running);
      case 'voice.start': {
        const latest =
          this.latest === null ? undefined : this.#get(this.latest.position, this.latest.attempt);
        return start(current, body, { ...ctx, latest });
      }
      case 'voice.skip':
        return skip(current, body.n);
    }
  }
}
