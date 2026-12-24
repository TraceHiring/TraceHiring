// A time limit on a call that leaves the object (M3b security review D1-SEC-8): the object has one alarm, and a call that never
// answers must not hold the auto-submit, a suspension or the final mirror behind it.

/** How long R2 or the queue may take over one call. Shorter than a delivery lease (MIRROR_LEASE_MS). */
export const CALL_LIMIT_MS = 15_000;

export class TimedOut extends Error {}

/**
 * The call's own answer, or `TimedOut` after `ms`. The call itself cannot be taken back: `late` hears of one that succeeds
 * after all.
 */
export const within = <T>(ms: number, call: Promise<T>, late?: () => void): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    let over = false;
    const timer = setTimeout(() => {
      over = true;
      reject(new TimedOut('call_timed_out'));
    }, ms);
    call.then(
      (value) => {
        clearTimeout(timer);
        if (over) late?.();
        else resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        if (!over) reject(error instanceof Error ? error : new Error('call_failed'));
      },
    );
  });
