/** How long to wait after a 429: what the server asks, but at least 1 s and at most 60 s; 10 s when it says nothing. */
export const retryAfterMs = (seconds: number | undefined): number =>
  Math.min(60, Math.max(1, seconds ?? 10)) * 1_000;
