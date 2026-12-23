// The candidate's event outbox (specs/d1-demo-slice.md §4.4, §4.7; RT-1, RT-2, RT-3, RT-5, RT-13). One outbox per
// stream (a start or attach opens a new stream, `seq` from 1). Answer edits, choices, signals and a heartbeat every
// `heartbeatSeconds` are queued and sent as one batch every 2 s (at most 100 events and under the 64 KB body cap,
// at most 4 batches a second, inside the edge's 5/s). The edge's high-water mark makes resends idempotent: an
// acknowledged event leaves the queue, a 409 resends from `ackSeq + 1`, and a batch that may have reached the edge
// (a network failure) is resent with the same numbers and content, never renumbered.
//
// Offline (a network failure, 503 or an answer that fits no contract): "Offline: your answers are kept on this
// device", retry after 1, 2, 4, 8, then every 10 s. Nothing unsent is ever rewritten or dropped (M3a W2-9): each event
// is sent as it was typed, with the `t` it was raised at; the pause ends typing after two minutes, so the backlog stays
// small. A 400 or 413 refuses the whole batch (nothing of it was stored): its answer edits are dropped, the items go
// back to the last acknowledged text (RT-13) and the batch's signals are sent once more; it never loops.
// 410 ends the stream as `closed` (the caller attaches for the receipt), 401 `superseded` as `superseded`.
// M1 (R5-20, R5-45, R5-66 f): an ack's `refusedSeqs` are acknowledged like the rest (they leave the queue), but a
// refused answer never counts as kept: its item goes back to what the edge holds through `revert`, and the unsent
// edits of that item queued behind it are dropped (they were built on the refused text). `section.finish` is an
// event like a signal: a refused batch keeps it. `enqueuedSeq` is the `afterSeq` of a v2 item GET.
// R5-67, R5-68 e: a 409 `out_of_order` body's `refusedSeqs` and an ack after a resend are undone the same way.
// R5-68 b (SR-4): at a section transition `handOver` lets the batch in flight settle, stops the stream and returns its
// unacknowledged signals and `section.finish` with the monotonic time each was raised (a batch whose answer was lost
// is first resent on the old stream with the same seqs, so the edge does not store it twice); the next stream's
// `held` sends them first. Streams of one screen share an origin (`originMono`), so a held event keeps the `t` it was raised at.
// M3a (specs/m3a-session-authority.md §7, W2-9, W2-10, W2-13): every answer event carries its position's serve nonce as
// `n`; an event has its `seq` from the moment it is queued, and only an event that was never sent is ever renumbered (a
// new object). After every change the session's encrypted buffer is given all unacknowledged events; a batch waits for
// that, at most 1 s. The first event of a stream is a heartbeat, after the held ones. 409 `stream_closed` and
// `suspended` end the stream; `tail` is then what recovery has to carry. A stream that only stopped sending still queues
// and stores signals, behind its tail, until the next stream opens (`held`) or the tail is carried: none is lost.
// An answer that counts another stream, or more events than were sent, acknowledges nothing: it is no answer.
// FX-8 (W2-16): an answer edit that leaves the queue without being kept, refused or built on a refused one, is counted
// once, as it leaves; a batch sent again holds only what is still in the queue.
// M3b (specs/m3b-candidate-experience.md §6): notes are splices of one text, like an answer, and their undo is the same. Every
// other new event (the diary, help, a reminder, a recording's start and end) is kept like a signal: a refused batch sends it
// once more, and what a stopped stream did not deliver goes to the next one. The end of a recording counts as an edit.
// Events carry metadata only; nothing here logs.
import type {
  ClientEventV3,
  ClientSignal,
  SessionState,
  VoiceView,
} from '@trace/shared/contracts/candidate';
import { isEdit } from '../buffer/seal';
import type { SessionBuffer, StreamTail } from '../buffer/types';
import { isOffline, type ApiFailure, type CandidateApi, type SessionOver } from '../api';
import { retryAfterMs } from '../buffer/retry-after';
import { clockGap, pageNow } from '../page-clock';
import { isStorableText } from '../text';
import { testCopy } from './copy';
import { applySplice, spliceOf } from './splice';

export const OUTBOX = {
  batchEveryMs: 2_000,
  /** Spacing between batches: at most 4 a second (the edge allows 5). */
  minGapMs: 250,
  maxEvents: 100,
  /** The edge refuses a body over 64 KiB; this leaves room for the envelope and rounding. */
  maxBodyBytes: 60_000,
  backoffMs: [1_000, 2_000, 4_000, 8_000, 10_000],
  /** The longest a batch waits for its events to be stored on the device (W2-10). */
  storeWaitMs: 1_000,
  /** At a hand-over, resends of a batch whose answer never came, on the old stream (1, 2, 4 s apart). */
  handOverTries: 3,
  lenEvery: 25,
  offlineMessage: testCopy['test.offline'].en,
} as const;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Body = DistributiveOmit<ClientEventV3, 'seq' | 't'>;
/** A signal as the signals module reports it: the §4.6 payload without the envelope. */
export type SignalBody = DistributiveOmit<ClientSignal, 'seq' | 't' | 'kind'>;
/** An M3b event that nobody edits: raised once, and kept until the edge has it. */
export type MomentBody = Extract<
  Body,
  {
    kind:
      | 'voice.start'
      | 'answer.voice'
      | 'voice.fail'
      | 'voice.skip'
      | 'diary.entry'
      | 'help.open'
      | 'help.close'
      | 'nudge.shown'
      | 'nudge.corrected';
  }
>;
const MOMENTS: ReadonlySet<Body['kind']> = new Set<MomentBody['kind']>([
  ...(['voice.start', 'answer.voice', 'voice.fail', 'voice.skip', 'diary.entry'] as const),
  ...(['help.open', 'help.close', 'nudge.shown', 'nudge.corrected'] as const),
]);
/** What no question waits for (`enqueuedSeq`). */
const BESIDE: ReadonlySet<Body['kind']> = new Set<Body['kind']>([
  ...(['heartbeat', 'scratch.text', 'diary.entry', 'help.open', 'help.close'] as const),
  ...(['nudge.shown', 'nudge.corrected'] as const),
]);
const isMoment = (body: Body): body is MomentBody => MOMENTS.has(body.kind);

interface Entry {
  /** What is sent and stored. Never changed: a renumbered event is a new object. */
  event: ClientEventV3;
  /** The signal as the signals module reported it (signal entries only), for a hand-over. */
  signal?: SignalBody;
  /** An M3b moment without its number, for the same. */
  moment?: MomentBody;
  /** Monotonic time the event was raised (for a held event, earlier than the time it was queued). */
  raised: number;
  /** Monotonic time it was queued. */
  at: number;
  /** Set once the entry was part of a request; from then on its number and content never change. */
  sent: boolean;
}

export interface AckInfo {
  ackSeq: number;
  serverNowMs: number;
  deadlineAtMs: number;
  /** `serverNow − midpoint(send, receive)`: add to `pageNow()` to read the server clock. */
  offsetMs: number;
  /** `clockGap()` when this batch was sent. */
  gapMs: number;
  state: SessionState;
  /** M3a §5: what the edge gave back so far. */
  connectivity: { creditedSeconds: number; creditedResumes: number };
  /** Monotonic time the newest event acknowledged on this stream was raised (A-6 `tMaxAcked`); null before one. */
  ackedMono: number | null;
  /** M3b B-17: every attempt at a voice question so far. */
  voice?: VoiceView[];
}

/**
 * `stream_closed`: an outage retired this stream (attach, then carry its tail). `suspended`: the session waits for the
 * recruiter; its tail may still be carried.
 */
export type EndReason = SessionOver | 'closed' | 'stream_closed' | 'suspended';

/** An event a stopped stream hands to the next one (R5-68 b), with the monotonic time it was raised. */
export type Held =
  | { kind: 'signal'; signal: SignalBody; raisedAt: number }
  | { kind: 'moment'; moment: MomentBody; raisedAt: number }
  | { kind: 'section.finish'; sectionId: string; raisedAt: number };

export interface OutboxEvents {
  status(status: 'online' | 'offline'): void;
  /** The edge refused an edit: show this last acknowledged value again. */
  revert(item: number, value: { text: string } | { choice: string | null }): void;
  /** The edge refused an edit of the notes: they are this text again. */
  revertNotes?(text: string): void;
  /** The edge did not take the end of this recording. */
  manifestRefused?(item: number, attempt: number): void;
  /** So many answer edits were not kept, just now (FX-8). Comes before whoever waits for a flush goes on. */
  lost(count: number): void;
  ack(info: AckInfo): void;
  /** The stream is over: the outbox is halted, or stopped when another window has the session or it is refused. */
  end(reason: EndReason): void;
}

export interface OutboxDeps {
  api: Pick<CandidateApi, 'events'>;
  sessionToken: string;
  streamId: string;
  heartbeatSeconds: number;
  /** The answers the edge holds at the stream's start (the view). */
  texts: ReadonlyMap<number, string>;
  choices: ReadonlyMap<number, string | null>;
  /** The notes the edge holds at the stream's start (M3b B-23). */
  notes?: string;
  /**
   * Monotonic ms every `t` counts from (default: when this outbox is created). The test screen passes one origin for
   * all its streams, so an event held across a transition keeps its `t` (R5-68 b).
   */
  originMono?: number;
  /** Events the previous stream handed over, sent first, each with the `t` of the moment it was raised (R5-68 b). */
  held?: readonly Held[];
  /** The session's encrypted buffer on this device (M3a A-12). */
  buffer: Pick<SessionBuffer, 'sync'>;
  /** Monotonic ms (performance.now): event `t` values and the outbox's own timing. */
  monoNow?: () => number;
  /** The page's clock (`pageNow`): only for the server-clock midpoint. */
  wallNow?: () => number;
  on: OutboxEvents;
}

export interface Outbox {
  readonly streamId: string;
  /**
   * Queues the edit from the item's current text to `next`; false (nothing queued) if `next` may not be stored.
   * `nonce` is the position's serve nonce (A-11).
   */
  text(item: number, next: string, maxChars: number, nonce: string): boolean;
  choice(item: number, option: string | null, nonce: string): void;
  /** As `text`, for the notes. */
  notes(next: string, maxChars: number): boolean;
  signal(signal: SignalBody): void;
  /** Queues an M3b event; like a signal, also once the stream stopped sending. */
  moment(body: MomentBody): void;
  /** Queues `section.finish` (v2 sessions): the candidate leaves the section for good (R5-59 e). */
  finish(sectionId: string): void;
  /**
   * Ends this stream for a transition (R5-68 b): sends nothing new, lets the batch in flight settle, stops, and returns
   * every signal and `section.finish` not acknowledged, in order (a batch that failed in flight is handed over too:
   * it may be lost, and a signal is never dropped).
   */
  handOver(): Promise<Held[]>;
  /** Sends now; true once everything queued before the call is acknowledged, false if offline or ended. */
  flush(): Promise<boolean>;
  /** `flush` with something to send in every case: true only when the edge has just answered, and told its time (`ack`). */
  askTime(): Promise<boolean>;
  ackedSeq(): number;
  /**
   * The highest seq an item GET has to wait for (R5-45, R5-66 f): that of the newest queued event, else the acknowledged
   * one. Heartbeats and M3b's notes, diary, help and reminders do not count: they change nothing an item depends on.
   */
  enqueuedSeq(): number;
  pending(): number;
  /** Every unacknowledged event, in order; still answered after the stream ended (what recovery carries). */
  tail(): StreamTail;
  /** Resolves once everything queued so far is stored on the device, or the device is not saving. */
  stored(): Promise<void>;
  /** The unacknowledged signals and `section.finish`, in order, for the next stream; also answered once stopped. */
  held(): Held[];
  /** A carry delivered this stopped stream up to `seq`: that is no longer in its tail. */
  delivered(seq: number): void;
  /** Stops sending. Signals are still queued and stored, so whoever ends this stream finds them in `tail` and `held`. */
  halt(): void;
  /** Stops sending, queueing and storing. Deletes nothing. */
  stop(): void;
}

/** Events never dropped with a refused batch's edits: signals (SR-4), `section.finish` and M3b's moments. */
const keptAlways = (b: ClientEventV3): boolean =>
  b.kind === 'signal' || b.kind === 'section.finish' || isMoment(b);

const encoder = new TextEncoder();
const bytesOf = (value: unknown): number => encoder.encode(JSON.stringify(value)).length;

const ENDS: Partial<Record<ApiFailure['code'], EndReason>> = {
  closed: 'closed',
  link_expired: 'closed',
  link_revoked: 'closed',
  superseded: 'superseded',
  withdrawn: 'withdrawn',
  stream_closed: 'stream_closed',
  suspended: 'suspended',
  token_invalid: 'invalid',
  token_expired: 'invalid',
  not_eligible: 'invalid',
  step_required: 'invalid',
  invalid_link: 'invalid',
  otp_wrong: 'invalid',
};

export const createOutbox = (deps: OutboxDeps): Outbox => {
  const mono = deps.monoNow ?? (() => performance.now());
  const wall = deps.wallNow ?? pageNow;
  const { on } = deps;
  const opened = deps.originMono ?? mono();
  const envelope = bytesOf({ streamId: deps.streamId, events: [] });

  const confirmed = new Map(deps.texts);
  const current = new Map(deps.texts);
  const confirmedChoice = new Map(deps.choices);
  const currentChoice = new Map(deps.choices);
  let confirmedNotes = deps.notes ?? '';
  let currentNotes = confirmedNotes;

  /** Unacknowledged events, numbered acked + 1, acked + 2, … without a gap; the sent ones come first. */
  let queue: Entry[] = [];
  let acked = 0;
  /** The highest `seq` sent: the edge cannot have more. */
  let sentTo = 0;
  let ackedMono: number | null = null;
  /** The latest sync of the device's copy. */
  let stored: Promise<void> = Promise.resolve();
  let textCount = 0;
  let inFlight = false;
  /** No more sending. */
  let stopped = false;
  /** No more queueing and storing either. */
  let sealed = false;
  /** Set by `handOver`: no new batch starts. */
  let closing = false;
  /** The last batch got no clear answer (network, 503, an unknown answer): the edge may have stored it. */
  let unclear = false;
  /** Called once the batch in flight has settled. */
  const idle: (() => void)[] = [];
  let offline = false;
  let failures = 0;
  let notBefore = -Infinity;
  /** That wait was asked for by the edge (429), not chosen here after a failure. */
  let limited = false;
  let lastSentAt = -Infinity;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let waiters: { until: number; resolve: (ok: boolean) => void }[] = [];

  const tAt = (raised: number) => Math.max(0, Math.round(raised - opened));
  /** Every caller calls `changed` once it is done with the queue. */
  const enqueue = (body: Body, raised = mono(), signal?: SignalBody) => {
    if (sealed || (stopped && body.kind !== 'signal' && !isMoment(body))) return;
    queue.push({
      event: { seq: acked + queue.length + 1, t: tAt(raised), ...body } as ClientEventV3,
      raised,
      at: mono(),
      sent: false,
      ...(signal === undefined ? {} : { signal }),
      ...(isMoment(body) ? { moment: body } : {}),
    });
  };

  const tail = (): StreamTail => ({
    streamId: deps.streamId,
    events: queue.map((e) => e.event),
  });

  /** The queue changed: the device's copy of this stream follows in the same step. */
  const changed = () => {
    if (!sealed) stored = deps.buffer.sync(tail());
  };

  /** Closes the gaps that dropped events left. Only events the edge has not kept can have one. */
  const renumber = () => {
    queue.forEach((e, k) => {
      const seq = acked + k + 1;
      if (e.event.seq !== seq) e.event = { ...e.event, seq };
    });
  };

  const enqueueText = (item: number, prev: string, next: string, n: string) => {
    const { p, d, i } = spliceOf(prev, next);
    textCount += 1;
    enqueue({
      kind: 'answer.text',
      item,
      p,
      d,
      i,
      ...(textCount % OUTBOX.lenEvery === 0 ? { len: next.length } : {}),
      n,
    });
  };

  /** Applies an entry to a text and choice state (the edge's rule: a splice that does not fit leaves the text). */
  const applyTo = (
    texts: Map<number, string>,
    choices: Map<number, string | null>,
    b: ClientEventV3,
  ) => {
    if (b.kind === 'answer.text') {
      const before = texts.get(b.item) ?? '';
      texts.set(b.item, applySplice(before, b) ?? before);
    } else if (b.kind === 'answer.choice') choices.set(b.item, b.option);
  };

  const settleWaiters = (ok: boolean | null) => {
    waiters = waiters.filter((w) => {
      if (ok === false) {
        w.resolve(false);
        return false;
      }
      if (!queue.some((e) => e.at <= w.until)) {
        w.resolve(true);
        return false;
      }
      return true;
    });
  };

  const halt = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(tick);
    clearInterval(beat);
    if (retry !== undefined) clearTimeout(retry);
    settleWaiters(false);
  };

  const stop = () => {
    sealed = true;
    halt();
  };

  const end = (reason: EndReason) => {
    if (reason === 'superseded' || reason === 'withdrawn' || reason === 'invalid') stop();
    else halt();
    on.end(reason);
  };

  const later = (ms: number) => {
    if (stopped) return;
    if (retry !== undefined) clearTimeout(retry);
    retry = setTimeout(
      () => {
        retry = undefined;
        void pump();
      },
      Math.max(0, ms),
    );
  };

  const ackTo = (seq: number, refused: ReadonlySet<number> = new Set()) => {
    const refusedTexts = new Set<number>();
    const refusedChoices = new Set<number>();
    let lost = 0;
    while (queue.length > 0) {
      const head = queue[0];
      if (head === undefined || !head.sent || head.event.seq > seq) break;
      queue.shift();
      ackedMono = Math.max(ackedMono ?? head.raised, head.raised);
      const { event } = head;
      if (!refused.has(event.seq)) {
        applyTo(confirmed, confirmedChoice, event);
        if (event.kind === 'scratch.text')
          confirmedNotes = applySplice(confirmedNotes, event) ?? confirmedNotes;
      } else if (isEdit(event)) {
        // Notes are never listed: the edge tells of answers only.
        lost += 1;
        if (event.kind === 'answer.text') refusedTexts.add(event.item);
        else if (event.kind === 'answer.choice') refusedChoices.add(event.item);
        else if (event.kind === 'answer.voice') on.manifestRefused?.(event.item, event.attempt);
      }
    }
    if (seq > acked) acked = seq;
    if (lost > 0) lost += undoRefused(refusedTexts, refusedChoices);
    changed();
    if (lost > 0) on.lost(lost);
  };

  /**
   * R5-20, R5-66 f: the edge kept none of these items' refused edits. Their unsent edits (built on the refused text)
   * are dropped, and their number returned; edits already sent stay (their seq never changes) and are replayed on what
   * the edge holds.
   */
  const undoRefused = (texts: ReadonlySet<number>, choices: ReadonlySet<number>): number => {
    const before = queue.length;
    queue = queue.filter(
      (e) =>
        e.sent ||
        !(
          (e.event.kind === 'answer.text' && texts.has(e.event.item)) ||
          (e.event.kind === 'answer.choice' && choices.has(e.event.item))
        ),
    );
    const dropped = before - queue.length;
    renumber();
    const replayText = new Map(confirmed);
    const replayChoice = new Map(confirmedChoice);
    for (const e of queue) applyTo(replayText, replayChoice, e.event);
    for (const item of texts) {
      const text = replayText.get(item) ?? '';
      current.set(item, text);
      on.revert(item, { text });
    }
    for (const item of choices) {
      const choice = replayChoice.get(item) ?? null;
      currentChoice.set(item, choice);
      on.revert(item, { choice });
    }
    return dropped;
  };

  const buildBatch = (): Entry[] => {
    const out: Entry[] = [];
    let bytes = envelope;
    for (const e of queue) {
      if (out.length >= OUTBOX.maxEvents) break;
      // Offline, only the batch that may have arrived is retried, so it never grows.
      if (!e.sent && offline && out.length > 0) break;
      const size = bytesOf(e.event) + (out.length > 0 ? 1 : 0);
      if (bytes + size > OUTBOX.maxBodyBytes && out.length > 0) break;
      out.push(e);
      bytes += size;
    }
    return out;
  };

  /** The edge refused the whole batch (400/413): nothing of it was stored. */
  const reject = (batch: Entry[]) => {
    const sent = new Set(batch);
    const texts = new Set<number>();
    const choices = new Set<number>();
    for (const { event } of batch) {
      if (event.kind === 'answer.text') texts.add(event.item);
      if (event.kind === 'answer.choice') choices.add(event.item);
    }
    const notes = batch.some((e) => e.event.kind === 'scratch.text');
    const hadAnswer = texts.size + choices.size > 0 || notes;
    const again = hadAnswer ? batch.filter((e) => keptAlways(e.event)) : [];
    const edits = () => queue.filter((e) => isEdit(e.event)).length;
    const before = edits();
    queue = [
      ...again,
      ...queue.filter(
        (e) =>
          !sent.has(e) &&
          !(e.event.kind === 'answer.text' && texts.has(e.event.item)) &&
          !(e.event.kind === 'answer.choice' && choices.has(e.event.item)) &&
          !(e.event.kind === 'scratch.text' && notes),
      ),
    ];
    for (const e of again) e.sent = false;
    const lost = before - edits();
    if (!hadAnswer)
      for (const { event } of batch)
        if (event.kind === 'answer.voice') on.manifestRefused?.(event.item, event.attempt);
    renumber();
    changed();
    for (const item of texts) {
      const text = confirmed.get(item) ?? '';
      current.set(item, text);
      on.revert(item, { text });
    }
    for (const item of choices) {
      const choice = confirmedChoice.get(item) ?? null;
      currentChoice.set(item, choice);
      on.revert(item, { choice });
    }
    if (notes) {
      currentNotes = confirmedNotes;
      on.revertNotes?.(currentNotes);
    }
    if (lost > 0) on.lost(lost);
  };

  const goOffline = () => {
    unclear = true;
    failures += 1;
    const wait = OUTBOX.backoffMs[Math.min(failures, OUTBOX.backoffMs.length) - 1] ?? 10_000;
    notBefore = mono() + wait;
    limited = false;
    if (!offline) {
      offline = true;
      on.status('offline');
    }
    settleWaiters(false);
    later(wait);
  };

  /**
   * Waits until everything queued is stored, at most `storeWaitMs`: the server's copy is the better one (W2-10). The
   * buffer's own status says when the device does not keep up.
   */
  const waitStored = async (): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLong = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, OUTBOX.storeWaitMs);
    });
    await Promise.race([stored, tooLong]);
    clearTimeout(timer);
  };

  const wakeIdle = () => {
    for (const wake of idle.splice(0)) wake();
  };

  /** Sends one batch and settles its answer; `inFlight` is set by the caller and cleared here. */
  const post = async (batch: Entry[]): Promise<void> => {
    for (const e of batch) {
      e.sent = true;
      sentTo = Math.max(sentTo, e.event.seq);
    }
    lastSentAt = mono();
    const sentAt = wall();
    const gapMs = clockGap();
    const res = await deps.api.events(deps.sessionToken, {
      streamId: deps.streamId,
      events: batch.map((e) => e.event),
    });
    inFlight = false;
    try {
      if (!stopped) settle(res, batch, sentAt, gapMs);
    } finally {
      wakeIdle();
    }
  };

  const pump = async (): Promise<void> => {
    if (stopped || closing || inFlight || queue.length === 0) return;
    const now = mono();
    if (now < notBefore) return later(notBefore - now);
    if (now - lastSentAt < OUTBOX.minGapMs) return later(OUTBOX.minGapMs - (now - lastSentAt));
    inFlight = true;
    const batch = buildBatch();
    await waitStored();
    if (!stopped) return post(batch);
    inFlight = false;
    wakeIdle();
  };

  /** Whether an answer speaks of this stream, and of no more than it was sent. */
  const fits = (res: Awaited<ReturnType<OutboxDeps['api']['events']>>): boolean => {
    const counted = res.ok ? res.value.ackStreamId : res.streamId;
    const ackSeq = res.ok ? res.value.ackSeq : res.ackSeq;
    return (counted ?? deps.streamId) === deps.streamId && (ackSeq ?? 0) <= sentTo;
  };

  /** One answer to a batch: acknowledge, resend, back off, refuse or end. */
  const settle = (
    res: Awaited<ReturnType<OutboxDeps['api']['events']>>,
    batch: Entry[],
    sentAt: number,
    gapMs: number,
  ): void => {
    if (!fits(res)) return goOffline();
    unclear = false;
    if (res.ok) {
      const receivedAt = wall();
      failures = 0;
      notBefore = -Infinity;
      if (offline) {
        offline = false;
        on.status('online');
      }
      ackTo(res.value.ackSeq, new Set(res.value.refusedSeqs ?? []));
      const serverNowMs = Date.parse(res.value.serverNow);
      on.ack({
        ackSeq: res.value.ackSeq,
        serverNowMs,
        deadlineAtMs: Date.parse(res.value.deadlineAt),
        offsetMs: Math.round(serverNowMs - (sentAt + receivedAt) / 2),
        gapMs,
        state: res.value.state,
        connectivity: res.value.connectivity,
        ackedMono,
        ...(res.value.voice === undefined ? {} : { voice: res.value.voice }),
      });
      settleWaiters(null);
      // A backlog (a split batch, or events waiting longer than one interval) goes out without waiting for the tick.
      if (waiters.length > 0 || queue.some((e) => mono() - e.at >= OUTBOX.batchEveryMs)) {
        later(OUTBOX.minGapMs);
      }
      return;
    }
    const failure = res;
    // W2-6: what the closed stream has is acknowledged, so the tail to carry starts behind it. The ack that listed the
    // refused ones may have been lost, so this answer lists them again; those told before have left the queue.
    if (failure.code === 'stream_closed')
      ackTo(failure.ackSeq ?? acked, new Set(failure.refusedSeqs ?? []));
    const ended = ENDS[failure.code];
    if (ended !== undefined) return end(ended);
    if (failure.code === 'out_of_order') {
      // The edge holds everything up to ackSeq; the rest is resent with the same numbers. The part it kept may list
      // refused seqs (R5-67): they are undone exactly as on an ack (R5-68 e).
      ackTo(failure.ackSeq ?? acked, new Set(failure.refusedSeqs ?? []));
      settleWaiters(null);
      return later(OUTBOX.minGapMs);
    }
    if (
      failure.code === 'bad_request' ||
      failure.code === 'too_large' ||
      failure.code === 'bad_media'
    ) {
      reject(batch);
      settleWaiters(null);
      return;
    }
    if (failure.status === 429) {
      notBefore = mono() + retryAfterMs(failure.retryAfterSeconds ?? 1);
      limited = true;
      return later(notBefore - mono());
    }
    if (isOffline(failure)) return goOffline();
    // Any other answer: treat like a failed attempt (it may be transient) without dropping anything.
    return goOffline();
  };

  const heartbeat = () => {
    enqueue({ kind: 'heartbeat' });
    changed();
  };
  // W2-13: the held events first (their stamps are earlier), then the stream's own first event, a heartbeat.
  for (const e of deps.held ?? []) {
    if (e.kind === 'signal') {
      enqueue({ kind: 'signal', ...e.signal } as Body, e.raisedAt, e.signal);
    } else if (e.kind === 'moment') enqueue(e.moment, e.raisedAt);
    else enqueue({ kind: 'section.finish', sectionId: e.sectionId }, e.raisedAt);
  }
  heartbeat();
  const tick = setInterval(() => void pump(), OUTBOX.batchEveryMs);
  const beat = setInterval(heartbeat, deps.heartbeatSeconds * 1_000);

  const held = (): Held[] => {
    const out: Held[] = [];
    for (const e of queue) {
      if (e.signal !== undefined)
        out.push({ kind: 'signal', signal: e.signal, raisedAt: e.raised });
      else if (e.moment !== undefined)
        out.push({ kind: 'moment', moment: e.moment, raisedAt: e.raised });
      else if (e.event.kind === 'section.finish')
        out.push({ kind: 'section.finish', sectionId: e.event.sectionId, raisedAt: e.raised });
    }
    return out;
  };

  return {
    streamId: deps.streamId,
    text(item, next, maxChars, nonce) {
      if (stopped) return false;
      const prev = current.get(item) ?? '';
      if (next === prev) return true;
      if (next.length > maxChars || !isStorableText(next)) return false;
      enqueueText(item, prev, next, nonce);
      current.set(item, next);
      changed();
      return true;
    },
    choice(item, option, nonce) {
      if (stopped || (currentChoice.get(item) ?? null) === option) return;
      enqueue({ kind: 'answer.choice', item, option, n: nonce });
      currentChoice.set(item, option);
      changed();
    },
    notes(next, maxChars) {
      if (stopped) return false;
      if (next === currentNotes) return true;
      if (next.length > maxChars || !isStorableText(next)) return false;
      enqueue({ kind: 'scratch.text', ...spliceOf(currentNotes, next) });
      currentNotes = next;
      changed();
      return true;
    },
    moment(body) {
      enqueue(body);
      changed();
    },
    signal(signal) {
      enqueue({ kind: 'signal', ...signal } as Body, mono(), signal);
      changed();
    },
    finish(sectionId) {
      enqueue({ kind: 'section.finish', sectionId });
      changed();
    },
    async handOver() {
      closing = true;
      if (retry !== undefined) clearTimeout(retry);
      if (inFlight) await new Promise<void>((resolve) => idle.push(resolve));
      // A batch whose answer never came may be stored: resend it on this (still valid) stream with the same seqs, so
      // the edge skips what it holds (seq <= hw), before anything is handed over. If every try fails it is handed over
      // anyway: a duplicate is better than a lost signal (SR-4).
      for (let k = 0; k < OUTBOX.handOverTries; k += 1) {
        const unsure = queue.filter((e) => e.sent).slice(0, OUTBOX.maxEvents);
        if (stopped || !unclear || unsure.length === 0) break;
        await new Promise<void>((resolve) => setTimeout(resolve, OUTBOX.backoffMs[k] ?? 10_000));
        if (stopped) break;
        inFlight = true;
        await post(unsure);
      }
      halt();
      return held();
    },
    held,
    delivered(seq) {
      if (!stopped || seq <= acked || seq > acked + queue.length) return;
      queue = queue.filter((e) => e.event.seq > seq);
      acked = seq;
    },
    askTime() {
      if (!stopped && !closing) heartbeat();
      return this.flush();
    },
    flush() {
      if (stopped || closing) return Promise.resolve(false);
      if (queue.length === 0) return Promise.resolve(true);
      const promise = new Promise<boolean>((resolve) => {
        waiters.push({ until: mono(), resolve });
      });
      if (!inFlight) {
        // Somebody waits for this one, perhaps after pressing "Submit" when the line had just come back: a wait that was chosen
        // here ends, and the answer says how the line is. A wait that the edge asked for is kept: say so now.
        if (limited && mono() < notBefore) settleWaiters(false);
        else {
          notBefore = -Infinity;
          void pump();
        }
      }
      return promise;
    },
    ackedSeq: () => acked,
    enqueuedSeq: () => queue.filter((e) => !BESIDE.has(e.event.kind)).at(-1)?.event.seq ?? acked,
    pending: () => queue.length,
    tail,
    stored: () => stored,
    halt,
    stop,
  };
};
