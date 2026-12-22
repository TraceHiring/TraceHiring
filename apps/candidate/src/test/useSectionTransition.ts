// The section transition (specs/m1-test-authoring.md R5-66 b; §4.6): when the current section closes (its deadline
// passed on the server-offset clock, the candidate confirmed `section.finish`, or an item GET answered 410
// `section_closed`), the screen flushes the outbox, stops that stream, calls `attach` for a fresh view (new section
// states and deadlines) and continues on the new stream. The edge pushes no transition, so this is the only way the
// screen learns that the next section opened.
//   - The flush is retried while offline (the closing section is already read-only); the old stream is stopped only
//     once everything queued before is acknowledged, because `attach` supersedes it (its next POST would be 401).
//     After three rounds the flush stops waiting for what is still being raised (heartbeats, signals), but never drops
//     a signal (R5-68 b, SR-4): the outbox hands its unsent signals and `section.finish` over, each with the moment it
//     was raised, and the screen sends them first on the new stream.
//   - Only an attach that fails for the network, a 503 or a 429 is retried (1, 2, 4, 8, then every 10 s; Retry-After
//     wins, 1 to 60 s). An answer that fits no contract goes through recovery, like a lost connection (M3a W2-20). Any
//     other answer goes once to the screen D1 shows for it (R5-68 g): `superseded` to "open in another window", every
//     other code to "can no longer be used here" (D1 forgets a stored session the edge refuses and sends the candidate
//     back to the link). A finished session shows its receipt.
//   - It never runs twice at once, and never after the test began submitting (a submit on the old stream would
//     race the attach).
// M3a (W2-8, W2-11): the screen reads the attach answer itself, since the session may be suspended by then. `cancel` ends
// a transition whose stream recovery took over: from that moment it sends, holds and attaches nothing, wherever it was.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { CandidateApi } from '../api';
import { attachTimed, attachWaitMs } from '../attach';
import type { Attached } from '../buffer/types';
import type { Held, Outbox } from './outbox';

export const TRANSITION = { flushRetryMs: 2_000 } as const;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface TransitionDeps {
  api: Pick<CandidateApi, 'attach'>;
  sessionToken: string;
  outboxRef: RefObject<Outbox | null>;
  /** False once the screen is gone, the receipt shown, the test submitting or the stream ended. */
  mayRun: () => boolean;
  /** The attach went through: a new view on a new stream, a receipt, or a suspended session. */
  attached(answer: Attached): void;
  /** Events the stopped stream (`streamId`) handed over, to send first on the next one (R5-68 b). */
  hold(events: Held[], streamId: string): void;
  /** The attach answered nothing usable: recovery goes on from here (W2-20). */
  lost(): void;
  end(why: 'superseded' | 'invalid'): void;
}

export const useSectionTransition = (deps: TransitionDeps) => {
  const depsRef = useRef(deps);
  useLayoutEffect(() => {
    depsRef.current = deps;
  });
  /** Each transition has its own number; `cancel` moves on from it. */
  const latest = useRef(0);
  const running = useRef(false);
  const [moving, setMoving] = useState(false);

  /** Flushes until the queue is empty (retrying while offline); false if the screen should stop. */
  const flushAll = async (mayRun: () => boolean): Promise<boolean> => {
    for (let round = 0; ; round += 1) {
      const outbox = depsRef.current.outboxRef.current;
      if (!mayRun()) return false;
      if (outbox === null) return true; // already stopped by an earlier attempt
      const flushed = await outbox.flush();
      if (!mayRun()) return false;
      if (flushed && (outbox.pending() === 0 || round >= 2)) return true;
      if (!flushed) await sleep(TRANSITION.flushRetryMs);
    }
  };

  const attachLoop = async (mayRun: () => boolean): Promise<void> => {
    for (let failures = 0; ; failures += 1) {
      if (!mayRun()) return;
      const res = await attachTimed(depsRef.current.api, depsRef.current.sessionToken);
      if (!mayRun()) return;
      const now = depsRef.current;
      if (res.ok) return now.attached(res.value);
      if (res.code === 'superseded') return now.end('superseded');
      if (res.code === 'unexpected') return now.lost();
      const retried = res.code === 'network' || res.status === 503 || res.status === 429;
      if (!retried) return now.end('invalid');
      await sleep(attachWaitMs(res, failures));
    }
  };

  const transition = async (): Promise<void> => {
    if (running.current || !depsRef.current.mayRun()) return;
    running.current = true;
    latest.current += 1;
    const mine = latest.current;
    const mayRun = () => latest.current === mine && depsRef.current.mayRun();
    setMoving(true);
    try {
      if (!(await flushAll(mayRun))) return;
      const { outboxRef } = depsRef.current;
      const outbox = outboxRef.current;
      // From now on a raised signal waits for the next stream; the old one hands over what it did not deliver.
      outboxRef.current = null;
      if (outbox !== null) {
        const held = await outbox.handOver();
        // Recovery took the stream over meanwhile: it carries these events itself.
        if (latest.current !== mine) return;
        depsRef.current.hold(held, outbox.streamId);
      }
      await attachLoop(mayRun);
    } finally {
      if (latest.current === mine) {
        running.current = false;
        setMoving(false);
      }
    }
  };

  const cancel = () => {
    latest.current += 1;
    running.current = false;
    setMoving(false);
  };

  return { moving, transition, cancel };
};
