// @vitest-environment happy-dom
// Which session a page opened with no trace of a link goes on with (specs/m3b-candidate-experience.md W1-8, AT-M3b-43; founder,
// M3A-REV-21 and F-M3a-8): the one of its tab, after a reload or "Back" while the page was open a moment ago. A page that was
// closed for longer than that asks for the link and a new code. The link's own rules are in link.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readBoot } from './boot';
import { SESSION_TOKEN, STREAM_ID, viewAt } from './fixtures.test-helpers';
import { clearSession, saveSession, SEEN_KEY, SEEN_LIMIT_MS, SESSION_KEY } from './session-store';

const loadedBy = (type: string, wasDiscarded?: boolean) => {
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
    { type },
  ] as unknown as PerformanceEntryList);
  Object.defineProperty(document, 'wasDiscarded', { value: wasDiscarded, configurable: true });
};
/** The tab holds a session whose page was last seen `ago` ms before now. */
const seen = (ago: number | null) => {
  saveSession({ sessionToken: SESSION_TOKEN, streamId: STREAM_ID, view: viewAt(Date.now()) });
  if (ago === null) sessionStorage.removeItem(SEEN_KEY);
  else sessionStorage.setItem(SEEN_KEY, String(Date.now() - ago));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-10-19T10:00:00.000Z') });
  history.replaceState(null, '', '/i');
});
afterEach(() => {
  clearSession();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a page opened without a link', () => {
  it.each(['reload', 'back_forward'])('after a "%s" inside the limit goes on', (type) => {
    for (const ago of [0, SEEN_LIMIT_MS]) {
      seen(ago);
      loadedBy(type);
      expect(readBoot().stored?.sessionToken).toBe(SESSION_TOKEN);
    }
  });

  it.each(['reload', 'back_forward'])(
    'after a "%s" past the limit forgets the session, and the reload after it opens nothing either',
    (type) => {
      for (const ago of [SEEN_LIMIT_MS + 1, 24 * 60 * 60_000, -1_000, null]) {
        seen(ago);
        loadedBy(type);
        expect(readBoot()).toMatchObject({ linkToken: null, badLink: false, stored: null });
        expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
        expect(sessionStorage.getItem(SEEN_KEY)).toBeNull();
        loadedBy('reload');
        expect(readBoot().stored).toBeNull();
      }
    },
  );

  it('that the browser discarded to save memory and now restores goes on: its tab was never closed', () => {
    seen(30 * 60_000);
    loadedBy('reload', true);
    expect(readBoot().stored?.sessionToken).toBe(SESSION_TOKEN);
  });

  it('that is a new visit opens nothing, however short ago the page was seen', () => {
    seen(0);
    loadedBy('navigate', true);
    expect(readBoot().stored).toBeNull();
  });

  it('puts nothing but the time next to the session', () => {
    seen(0);
    expect(Object.keys(sessionStorage).sort()).toEqual([SEEN_KEY, SESSION_KEY].sort());
    expect(sessionStorage.getItem(SEEN_KEY)).toMatch(/^[0-9]+$/);
  });
});

describe('a page opened with a link', () => {
  const open = () => {
    history.replaceState(null, '', `/i#${'B'.repeat(43)}`);
    return readBoot();
  };

  it('may go on with the session of its tab inside the limit: App.tsx compares the two (W2-17)', () => {
    for (const type of ['navigate', 'reload', 'back_forward']) {
      seen(SEEN_LIMIT_MS);
      loadedBy(type);
      expect(open()).toMatchObject({ linkToken: 'B'.repeat(43) });
      expect(sessionStorage.getItem(SESSION_KEY)).not.toBeNull();
    }
  });

  it('in a tab that the browser discarded and now restores it keeps the session: that page was never closed', () => {
    for (const type of ['navigate', 'reload', 'back_forward']) {
      seen(30 * 60_000);
      loadedBy(type, true);
      expect(open()).toMatchObject({ linkToken: 'B'.repeat(43) });
      expect(sessionStorage.getItem(SESSION_KEY)).not.toBeNull();
    }
  });

  it('past the limit it forgets the session too, so the same link asks for a new code', () => {
    for (const ago of [SEEN_LIMIT_MS + 1, null]) {
      seen(ago);
      loadedBy('navigate');
      expect(open()).toMatchObject({ linkToken: 'B'.repeat(43), stored: null });
      expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    }
  });
});
