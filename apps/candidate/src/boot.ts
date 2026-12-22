// What the app starts from (specs/d1-demo-slice.md §4.3, §4.7), read once before the first render: the link token
// from the URL fragment (`/i#<token>`), which is cleared with history.replaceState at once so it stays in memory
// only (never in history, a referrer or storage), a stored session for a reload, and the edge origin of this build.
// M3a W2-17 (rule 5): a link that arrives later, in an open page, is taken the same way, and a link is compared with
// the stored session by its SHA-256.
import { EDGE_ORIGIN } from './config';
import { loadSession, type StoredSession } from './session-store';

export interface Boot {
  /** The raw link token, or null. */
  linkToken: string | null;
  /** True when the URL had a fragment that is not a link token. */
  badLink: boolean;
  /** The session stored when the page opened: what the first render needs. Every kickoff reads the storage again. */
  stored: StoredSession | null;
  /** The edge origin, or null: the app then fails closed. */
  origin: string | null;
}

export const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** No link, no session, no origin: the "unavailable" screen. */
export const EMPTY_BOOT: Boot = { linkToken: null, badLink: false, stored: null, origin: null };

/** Reads the link token from the URL fragment and takes the fragment out of the address bar at once. */
export const takeLink = (): Pick<Boot, 'linkToken' | 'badLink'> => {
  const hash = globalThis.location?.hash ?? '';
  const fragment = hash.startsWith('#') ? hash.slice(1) : hash;
  if (hash !== '') {
    try {
      const { pathname, search } = globalThis.location;
      globalThis.history.replaceState(null, '', `${pathname}${search}`);
    } catch {
      // keep going: the token is still only in memory from here on
    }
  }
  const linkToken = LINK_TOKEN.test(fragment) ? fragment : null;
  return { linkToken, badLink: fragment !== '' && linkToken === null };
};

/** Reads and clears the fragment, and reads the stored session. Call once, outside React. */
export const readBoot = (): Boot => ({
  ...takeLink(),
  stored: loadSession(),
  origin: EDGE_ORIGIN,
});

/**
 * What is stored with a session instead of its link (W2-17): the token's SHA-256 in hex. Undefined where the browser
 * cannot hash; such a session is opened by no link, only by a plain reload.
 */
export const linkHashOf = async (linkToken: string): Promise<string | undefined> => {
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(linkToken));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return undefined;
  }
};
