// What the app starts from (specs/d1-demo-slice.md §4.3, §4.7), read once before the first render: the link token
// from the URL fragment (`/i#<token>`), which is cleared with history.replaceState at once so it stays in memory
// only (never in history, a referrer or storage), a stored session for a reload, and the edge origin of this build.
// M3a W2-17 (rule 5): a link that arrives later, in an open page, is taken the same way, and a link is compared with
// the stored session by its SHA-256.
import { EDGE_ORIGIN } from './config';
import { clearSession, loadSession, seenLately, type StoredSession } from './session-store';

export interface Boot {
  /** The raw link token, or null. */
  linkToken: string | null;
  /** True when the address was neither a link nor the bare page: a damaged link, which opens nothing (FX-1). */
  badLink: boolean;
  /** The session stored when the page opened: what the first render needs. Every kickoff reads the storage again. */
  stored: StoredSession | null;
  /** The edge origin, or null: the app then fails closed. */
  origin: string | null;
}

export const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** No link, no session, no origin: the "unavailable" screen. */
export const EMPTY_BOOT: Boot = { linkToken: null, badLink: false, stored: null, origin: null };

/** The app's one page. The api and the jobs worker build every link as `<origin>/i#<token>`; nothing else leads here. */
const OWN_PATH = '/i';

/**
 * Reads the link from the address and leaves the bare page there at once (W2-17, FX-1). A link is a well-formed token in
 * the fragment of the app's own page; a query beside it, which a mail program may add, changes nothing. The bare page has
 * no link. Any other address is a damaged link, also with an empty fragment, another path or a query alone: whose it was
 * is unknown.
 */
export const takeLink = (): Pick<Boot, 'linkToken' | 'badLink'> => {
  const { href, origin, pathname, hash } = globalThis.location;
  if (href === `${origin}${OWN_PATH}`) return { linkToken: null, badLink: false };
  try {
    globalThis.history.replaceState(null, '', OWN_PATH);
  } catch {
    // keep going: the token is still only in memory from here on
  }
  const token = hash.slice(1);
  const linkToken = pathname === OWN_PATH && LINK_TOKEN.test(token) ? token : null;
  return { linkToken, badLink: linkToken === null };
};

/**
 * Loads the page anew with a link that arrived in it (SPEC-A-2). A new fragment alone loads nothing, and a browser may keep code that
 * failed to load for as long as the page lives (parts.ts). False: the browser does not let it.
 *
 * The token stands in the address for this one call (SEC-N-1): the browser has the address then, and in the next task it is bare again,
 * also when the candidate answers "stay" to the warning before leaving. Measured on 2026-12-24 in Chromium 153 and Firefox 146, with
 * and without that warning, and with a page that comes slowly: the new page got the link each time.
 */
export const loadAnewWith = (linkToken: string): boolean => {
  try {
    globalThis.history.replaceState(null, '', `${OWN_PATH}#${linkToken}`);
    globalThis.location.reload();
    setTimeout(() => globalThis.history.replaceState(null, '', OWN_PATH), 0);
    return true;
  } catch {
    return false;
  }
};

/** Whether the browser says that this load is a reload, or "Back" or "Forward". */
const cameBack = (): boolean => {
  try {
    const [load] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    return load?.type === 'reload' || load?.type === 'back_forward';
  } catch {
    return false;
  }
};

/** Whether the browser had thrown the page out of its memory and now restores it: its tab was never closed. */
const wasDiscarded = (): boolean =>
  (document as Document & { wasDiscarded?: boolean }).wasDiscarded === true;

/** Whether this tab's page was open until a moment ago (M3b W1-8). */
const wasOpen = (): boolean => seenLately() || wasDiscarded();

/**
 * The session a page opened with no trace of a link goes on with (rule 5; founder, F-M3a-8, M3A-REV-21): the one its tab
 * stored, but only after a reload, "Back" or "Forward", and only when the page was open a moment ago: browsers report a
 * closed tab that somebody opens again as "Back" (M3b W1-8). Any other visit may be a link that lost its ending, so the
 * stored session is forgotten and the reload after it opens nothing either; what the device's encrypted store holds stays.
 * Only this function decides it, once, at the load: what the page itself starts or restores later is its own.
 */
const sessionOfBarePage = (): StoredSession | null => {
  if (cameBack() && wasOpen()) return loadSession();
  clearSession();
  return null;
};

/** Reads and clears the address, and reads the stored session. Call once, outside React. */
export const readBoot = (): Boot => {
  const link = takeLink();
  // At once: the address is bare by now, so a reload would no longer show that the link was damaged. And a page that was
  // closed for longer asks for the code again, also when it is opened with its own link (founder, M3A-REV-21).
  if (link.badLink || (link.linkToken !== null && !wasOpen())) clearSession();
  const bare = link.linkToken === null && !link.badLink;
  return { ...link, stored: bare ? sessionOfBarePage() : loadSession(), origin: EDGE_ORIGIN };
};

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
