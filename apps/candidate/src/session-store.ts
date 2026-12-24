// The session token, the stream id and a view snapshot live in sessionStorage (specs/d1-demo-slice.md §4.7), so a
// reload in the same tab can `attach` (RT-4, AT-D36). The link token and the lobby token never go here (memory
// only). Every access is wrapped: a browser that refuses storage simply loses the reload path.
// M1: a v1 or a v2 view (R5-9); both are stored without their answers.
// M3a W2-17 (rule 5): the SHA-256 of the link that opened the session is stored with it, so that another link never
// opens this one's session. FX-7: so is the number of answer edits that were lost, a count and never a text, which the
// page tells until the candidate confirms a submit (W2-16.4).
// M3b W1-8 (M3A-REV-21): beside the session stands when its page was last open, a time and nothing else. boot.ts reads it:
// a page that was closed for longer than SEEN_LIMIT_MS asks for the link and a new code.
import { isAnyView, type AnyView } from './api';
import type { Language } from './i18n/define';

export const SESSION_KEY = 'trace.candidate.session';
/** When a page with this tab's session was last open: epoch ms. */
export const SEEN_KEY = 'trace.candidate.seen';
/**
 * How long a page may have been closed: two minutes (founder, 2026-12-24), the time after which an outage pauses the test
 * (`pauseAfterSeconds`). So a new code never costs a resume that the outage would not have cost.
 */
export const SEEN_LIMIT_MS = 2 * 60_000;
const SEEN_EVERY_MS = 10_000;

export interface StoredSession {
  sessionToken: string;
  streamId: string;
  view: AnyView;
  /** SHA-256 (hex) of the session's link token; absent when it is not known. */
  linkHash?: string | undefined;
  /** Answer edits lost since the candidate last confirmed a submit; absent when there are none. */
  lost?: number | undefined;
  /** No microphone opens in this session until the candidate says that they go on with the test (SR-M-1). */
  noRecording?: true | undefined;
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

/** The browser has put this page into its memory: from then on nothing it does counts as open (watchSeen). */
let gone = false;

/** The page is open now. Nothing without a stored session, or on a page that is gone. */
const markSeen = (): void => {
  if (gone) return;
  try {
    const kept = storage();
    if (kept?.getItem(SESSION_KEY) != null) kept.setItem(SEEN_KEY, String(Date.now()));
  } catch {
    // the page then counts as closed long ago
  }
};

/** Whether a page with the stored session was open a moment ago. No time, or one in the future, is no. */
export const seenLately = (): boolean => {
  try {
    const at = storage()?.getItem(SEEN_KEY) ?? '';
    const ago = Date.now() - Number(at);
    return /^[0-9]+$/.test(at) && ago >= 0 && ago <= SEEN_LIMIT_MS;
  } catch {
    return false;
  }
};

/**
 * Keeps the time fresh while this page is open, also offline or paused; call once per page. It is written again when the
 * page goes: a reload right after the device slept is no closed page. A page that the browser keeps in memory is gone from
 * that moment: what it does when it comes back, its reload included, counts no more. Returns how to stop.
 */
export const watchSeen = (): (() => void) => {
  gone = false;
  const onHidden = () => {
    if (document.visibilityState === 'hidden') markSeen();
  };
  const onLeave = (event: PageTransitionEvent) => {
    markSeen();
    if (event.persisted) gone = true;
  };
  const timer = setInterval(markSeen, SEEN_EVERY_MS);
  document.addEventListener('visibilitychange', onHidden);
  globalThis.addEventListener('pagehide', onLeave);
  return () => {
    gone = false;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onHidden);
    globalThis.removeEventListener('pagehide', onLeave);
  };
};

/**
 * Stores the token, the stream id and the view without its answers (SEC-2): answer text never sits in
 * sessionStorage, mid-test or after submit. A reload reads the answers back from the edge through `attach`.
 */
export const saveSession = (session: StoredSession): void => {
  try {
    // Its own six fields only: a caller's object may hold more (M3a: a buffer key never comes here, A-12).
    const { sessionToken, streamId, linkHash, lost, noRecording } = session;
    // Nor the candidate's notes, accommodation or contact (M3b B-10, W0-19): a reload reads them from the edge.
    const view: AnyView = {
      ...session.view,
      answers: [],
      scratch: undefined,
      accommodationFlags: undefined,
      support: undefined,
    };
    const kept = JSON.stringify({ sessionToken, streamId, view, linkHash, lost, noRecording });
    storage()?.setItem(SESSION_KEY, kept);
    markSeen();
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
    const { sessionToken, streamId, view, linkHash, lost, noRecording } = value as Record<
      string,
      unknown
    >;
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
      ...(noRecording === true ? { noRecording } : {}),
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

/** Whether this session's recordings are barred, also after a reload (SR-M-1; App.tsx says when). */
export const recordingIsBarred = (sessionToken: string): boolean => {
  const stored = loadSession();
  return stored?.sessionToken === sessionToken && stored.noRecording === true;
};

export const barRecording = (sessionToken: string, bars: boolean): void => {
  const stored = loadSession();
  if (stored?.sessionToken !== sessionToken || (stored.noRecording === true) === bars) return;
  saveSession({ ...stored, noRecording: bars ? true : undefined });
};

/** The language chosen in this tab (M3b B-5). It says nothing about a session, so it outlives one. */
export const LANGUAGE_KEY = 'lang';
export const loadLanguage = (): Language => {
  try {
    return storage()?.getItem(LANGUAGE_KEY) === 'hi' ? 'hi' : 'en';
  } catch {
    return 'en';
  }
};
export const saveLanguage = (language: Language): void => {
  try {
    storage()?.setItem(LANGUAGE_KEY, language);
  } catch {
    // the choice then lasts until a reload
  }
};

/** Forgets the stored session; with a token, only if that is still the session stored. */
export const clearSession = (sessionToken?: string): void => {
  if (sessionToken !== undefined && loadSession()?.sessionToken !== sessionToken) return;
  try {
    storage()?.removeItem(SESSION_KEY);
    storage()?.removeItem(SEEN_KEY);
  } catch {
    // nothing to do
  }
};
