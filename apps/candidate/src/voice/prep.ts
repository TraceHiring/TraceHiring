// The time to prepare a spoken answer (specs/m3b-candidate-experience.md B-16, §4.4): it runs from the moment the edge served the
// question, so a reload does not start it again. Pure functions; no clock of its own.

/**
 * A question that is shown when its time to prepare is nearly over, or over (a reload, no time to prepare at all), still says
 * for this long that the recording is about to start.
 */
export const LEAD_IN_MS = 5_000;

/** Everything in ms on the edge's clock. `givenBackMs`: how long the test was paused since the serve (M3a A-4). */
export const prepEndsAt = (prep: {
  servedAtMs: number;
  prepSeconds: number;
  givenBackMs: number;
  shownAtMs: number;
}): number =>
  Math.max(
    prep.servedAtMs + prep.prepSeconds * 1_000 + prep.givenBackMs,
    prep.shownAtMs + LEAD_IN_MS,
  );

const text = (totalSeconds: number): string =>
  `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
/** `m:ss` still to come: 0:00 only when it is over. */
export const countdown = (ms: number): string => text(Math.ceil(Math.max(0, ms) / 1_000));
/** `m:ss` gone by. */
export const elapsed = (ms: number): string => text(Math.floor(Math.max(0, ms) / 1_000));
