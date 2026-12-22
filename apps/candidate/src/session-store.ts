// The session token, the stream id and a view snapshot live in sessionStorage (specs/d1-demo-slice.md §4.7), so a
// reload in the same tab can `attach` (RT-4, AT-D36). The link token and the lobby token never go here (memory
// only). Every access is wrapped: a browser that refuses storage simply loses the reload path.
// M1: a v1 or a v2 view (R5-9); both are stored without their answers.
// M3a W2-17 (rule 5): the SHA-256 of the link that opened the session is stored with it, so that another link never
// opens this one's session. FX-7: so is the number of answer edits that were lost, a count and never a text, which the
// page tells until the candidate confirms a submit (W2-16.4).
import { isAnyView, type AnyView } from './api';

export const SESSION_KEY = 'trace.candidate.session';

export interface StoredSession {
  sessionToken: string;
  streamId: string;
  view: AnyView;
  /** SHA-256 (hex) of the session's link token; absent when it is not known. */
  linkHash?: string | undefined;
  /** Answer edits lost since the candidate last confirmed a submit; absent when there are none. */
  lost?: number | undefined;
}

const JWS = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

const SHA_256 = /^[0-9a-f]{64}$/;

const storage = (): Storage | null => {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
};

/**
 * Stores the token, the stream id and the view without its answers (SEC-2): answer text never sits in
 * sessionStorage, mid-test or after submit. A reload reads the answers back from the edge through `attach`.
 */
export const saveSession = (session: StoredSession): void => {
  try {
    // Its own five fields only: a caller's object may hold more (M3a: a buffer key never comes here, A-12).
    const { sessionToken, streamId, linkHash, lost } = session;
    const view: AnyView = { ...session.view, answers: [] };
    const kept = JSON.stringify({ sessionToken, streamId, view, linkHash, lost });
    storage()?.setItem(SESSION_KEY, kept);
  } catch {
    // storage full or refused: the reload path is lost, nothing else
  }
};

export const loadSession = (): StoredSession | null => {
  try {
    const raw = storage()?.getItem(SESSION_KEY);
    if (raw === null || raw === undefined) return null;
    const value = JSON.parse(raw) as unknown;
    if (typeof value !== 'object' || value === null) return null;
    const { sessionToken, streamId, view, linkHash, lost } = value as Record<string, unknown>;
    if (typeof sessionToken !== 'string' || sessionToken.length > 2048 || !JWS.test(sessionToken))
      return null;
    if (typeof streamId !== 'string' || !isAnyView(view)) return null;
    const known = typeof linkHash === 'string' && SHA_256.test(linkHash);
    return {
      sessionToken,
      streamId,
      view,
      ...(known ? { linkHash } : {}),
      ...(typeof lost === 'number' && Number.isSafeInteger(lost) && lost > 0 ? { lost } : {}),
    };
  } catch {
    return null;
  }
};

/** A new view of the stored session. Nothing if the tab holds another session by now, or none. */
export const updateSession = (sessionToken: string, view: AnyView): void => {
  const stored = loadSession();
  if (stored?.sessionToken !== sessionToken) return;
  saveSession({ ...stored, streamId: view.streamId, view });
};

/** How many edits of this session were lost and not yet told before a confirmed submit; 0 for any but the stored one. */
export const lostOf = (sessionToken: string): number => {
  const stored = loadSession();
  return stored?.sessionToken === sessionToken ? (stored.lost ?? 0) : 0;
};

/** Counts more lost edits of the stored session. Nothing if the tab holds another session by now, or none. */
export const addLost = (sessionToken: string, count: number): void => {
  const stored = loadSession();
  if (stored?.sessionToken !== sessionToken || count === 0) return;
  saveSession({ ...stored, lost: (stored.lost ?? 0) + count });
};

/** The candidate confirmed a submit: what was lost before it has been told (W2-16.4). */
export const clearLost = (sessionToken: string): void => {
  const stored = loadSession();
  if (stored?.sessionToken !== sessionToken || stored.lost === undefined) return;
  saveSession({ ...stored, lost: undefined });
};

/** Forgets the stored session; with a token, only if that is still the session stored. */
export const clearSession = (sessionToken?: string): void => {
  if (sessionToken !== undefined && loadSession()?.sessionToken !== sessionToken) return;
  try {
    storage()?.removeItem(SESSION_KEY);
  } catch {
    // nothing to do
  }
};
