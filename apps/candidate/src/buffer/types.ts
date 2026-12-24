// The seam between the encrypted buffer (`buffer/**`) and the screens (specs/m3a-session-authority.md A-12, A-13, §7,
// W2-2, W2-6 to W2-13). The outbox hands every unacknowledged event of its stream to a SessionBuffer; `recover` delivers
// what older streams still hold before anyone types again. Types only.
import type {
  ClientEventV3,
  EventBatchAck,
  EventBatchReqV3,
  Receipt,
  SessionAttachAnswer,
} from '@trace/shared/contracts/candidate';
import type { AnyView, ApiResult, SessionOver, SuspendedView } from '../api';

/** The part of the client this folder uses. `CandidateApi` satisfies it. */
export interface BufferApi {
  attach(sessionToken: string): Promise<ApiResult<SessionAttachAnswer>>;
  events(sessionToken: string, batch: EventBatchReqV3): Promise<ApiResult<EventBatchAck>>;
  /** Posts this device's key; the answer is the key the session uses (another device's may have won, E25). */
  bufferKey(sessionToken: string, body: { key: string }): Promise<ApiResult<{ key: string }>>;
}

/** The unacknowledged events of one stream, contiguous, in `seq` order. */
export interface StreamTail {
  streamId: string;
  events: readonly ClientEventV3[];
}

/**
 * `waiting`: no confirmed key yet. `saving`: every unacknowledged event is stored. `full`: a cap is reached, newer events
 * are in memory only. `off`: this browser refuses storage. The screen shows "Keep this page open" for the last two.
 */
export type BufferStatus = 'waiting' | 'saving' | 'full' | 'off';

/** One session's encrypted store on this device. No method throws or rejects. */
export interface SessionBuffer {
  readonly sessionId: string;
  status(): BufferStatus;
  /** Calls back on every change of status; returns the unsubscribe function. */
  onStatus(listener: (status: BufferStatus) => void): () => void;
  /**
   * The key from a start or attach answer. Absent: generates one, posts it, retries while offline, and adopts the answer.
   * Returns at once; typing never waits for it (W2-10).
   */
  useKey(bufferKey: string | undefined): void;
  /**
   * Makes the stored copy of a stream equal to `events`, which are all its unacknowledged events: stores new ones, replaces
   * changed ones, deletes the rest. Resolves when that is durable, or at once when the buffer is not saving. Calls run in
   * order. An event object never changes once passed; a changed event is a new object.
   */
  sync(tail: StreamTail): Promise<void>;
  /**
   * Every stored stream, oldest first, each up to its first gap or unreadable record. Waits for a key given by useKey.
   * Null: the store exists but could not be read now (slow or failing), which is not the same as empty (W2-16). A browser
   * that refuses storage outright has nothing stored: an empty list.
   */
  stored(): Promise<StreamTail[] | null>;
  /**
   * How many answer edits are stored that nobody can open any more, because the edge deleted the key with the session's
   * end; 0 while this buffer has a key. They are lost, and the candidate is told (W2-16.3). Null as for `stored`: the
   * store could not be read now.
   */
  lockedEdits(): Promise<number | null>;
  dropStream(streamId: string): Promise<void>;
  /** Deletes the session's store (receipt, finished attach) and stops storing. */
  wipe(): Promise<void>;
  /** Stops the key retry and storing, and keeps the store (the page was superseded or unmounted). */
  close(): void;
}

export interface OpenBufferDeps {
  api: Pick<BufferApi, 'bufferKey'>;
  sessionToken: string;
  sessionId: string;
}
/** `openBuffer` in `buffer/session-buffer.ts`. */
export type OpenBuffer = (deps: OpenBufferDeps) => SessionBuffer;
/** `deleteStaleStores` in `buffer/session-buffer.ts`: on app load, stores with no record from the last 6 h (stale.ts). `own`: the session of this tab. */
export type DeleteStaleStores = (own: string | null) => Promise<void>;

/** An attach answer with the times the caller needs: the server clock offset and when the request was sent. */
export interface Attached {
  answer: SessionAttachAnswer;
  /** `serverNow - midpoint(send, receive)`, as `offsetOf` in flow.ts. */
  offsetMs: number;
  /** performance.now() when the attach was sent: the stream's first `tMaxAcked` (W2-11). */
  sentAtMono: number;
}

export interface RecoverDeps {
  api: Pick<BufferApi, 'attach' | 'events'>;
  sessionToken: string;
  /** An attach the caller already made (a reload), or null to attach first. */
  attached: Attached | null;
  /** The session's buffer, once its id is known; the same buffer the outbox uses. It is given the answer's key. */
  buffer: (sessionId: string) => SessionBuffer;
  /** The open page's unacknowledged events, carried even if the device could not store them. They win over stored ones. */
  memory: readonly StreamTail[];
  /** False once the screen is gone: recovery then stops without a result that matters. */
  mayRun: () => boolean;
  /** The first time there is something to carry. */
  onCarrying?: () => void;
  /**
   * Every loss as it is counted, before its records leave the device: in all the `refused` of the result. Not told: edits
   * nobody can open on a suspended session, which stay on the device and are counted anew by the next page.
   */
  onLost?: (count: number) => void;
  /**
   * The edge did not take the `voice.start` of this recording, and never will. What it lists at that place is another
   * recording, so nothing of this one may leave the device (M3b B-19, rule 8). It comes before the result.
   */
  onRefusedStart?: (position: number, attempt: number) => void;
}

export type Recovered =
  /** Everything deliverable is delivered; show this view's answers and open its stream. */
  | {
      kind: 'live';
      view: AnyView;
      offsetMs: number;
      sentAtMono: number;
      /**
       * Answer edits this device held that are not in this view: refused by the edge, or dropped because it can take them
       * no more. Above 0 the page asks the candidate to check their answers (W2-16).
       */
      refused: number;
    }
  /** `refused` as above: edits this device held that the edge refused or can no longer take. */
  | {
      kind: 'suspended';
      view: SuspendedView;
      refused: number;
    }
  | { kind: 'receipt'; receipt: Receipt; refused: number }
  /** `refused`: what was lost before recovery ended; a caller that starts it again adds the rounds up. */
  | { kind: 'end'; why: SessionOver | 'network'; refused: number };

/** `recover` in `buffer/recover.ts` (W2-8). It retries the network, 503 and 429 for as long as `mayRun` allows. */
export type Recover = (deps: RecoverDeps) => Promise<Recovered>;
