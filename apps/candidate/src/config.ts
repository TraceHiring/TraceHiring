// The edge origin this build talks to, or null when the build has none that is safe to use (the app then shows the
// `unavailable` step and calls nothing; it never guesses an origin).
import { resolveEdgeOrigin } from './api';

export const EDGE_ORIGIN: string | null = resolveEdgeOrigin(import.meta.env.VITE_EDGE_ORIGIN);

/**
 * Trace's own support address for the help panel (M3b B-25, F-M3b-7), or null: then the line is not shown. It stays unset until the
 * founder has confirmed that the mailbox works.
 */
export const supportAddress = (value: unknown): string | null =>
  typeof value === 'string' && /^[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9.-]{1,190}$/.test(value)
    ? value
    : null;
export const TRACE_SUPPORT: string | null = supportAddress(
  import.meta.env.VITE_TRACE_SUPPORT_EMAIL,
);
