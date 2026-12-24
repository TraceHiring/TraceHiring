// @vitest-environment happy-dom
// The reload snapshot (specs/d1-demo-slice.md §4.7, SEC-2; M1 R5-9): v1 and v2 views are both kept, always without
// their answers, and a stored value that fits neither is ignored.
import { CONNECTIVITY_POLICY_V1 } from '@trace/shared/connectivity-policy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BUFFER_KEY,
  SESSION_TOKEN,
  STREAM_ID,
  STREAM_ID_2,
  SUPPORT,
  suspendedViewAt,
  viewAt,
  viewV2At,
  viewV3At,
} from './fixtures.test-helpers';
import {
  addLost,
  clearLost,
  clearSession,
  loadSession,
  lostOf,
  saveSession,
  SEEN_KEY,
  SEEN_LIMIT_MS,
  seenLately,
  SESSION_KEY,
  updateSession,
  watchSeen,
} from './session-store';

const NOW = Date.parse('2026-10-19T10:00:00.000Z');

afterEach(() => clearSession());

// Founder, 2026-12-24: a new code never costs a resume that the outage would not have cost.
it('a page may be closed for as long as an outage costs no resume, and no longer (M3b W1-8)', () => {
  expect(SEEN_LIMIT_MS).toBe(2 * 60_000);
  expect(SEEN_LIMIT_MS).toBe(CONNECTIVITY_POLICY_V1.pauseAfterSeconds * 1_000);
});

describe('session-store', () => {
  it('keeps a v1 view without its answers (as D1)', () => {
    const view = viewAt(NOW, { answers: [{ position: 2, text: 'synthetic draft' }] });
    saveSession({ sessionToken: SESSION_TOKEN, streamId: STREAM_ID, view });
    expect(sessionStorage.getItem(SESSION_KEY)).not.toContain('synthetic draft');
    expect(loadSession()).toEqual({
      sessionToken: SESSION_TOKEN,
      streamId: STREAM_ID,
      view: { ...view, answers: [] },
    });
  });

  it('keeps a v2 view without its answers', () => {
    const view = viewV2At(NOW, {
      answers: [
        { position: 1, choice: 'a' },
        { position: 3, text: 'synthetic draft' },
      ],
    });
    saveSession({ sessionToken: SESSION_TOKEN, streamId: STREAM_ID, view });
    expect(sessionStorage.getItem(SESSION_KEY)).not.toContain('synthetic draft');
    expect(loadSession()).toEqual({
      sessionToken: SESSION_TOKEN,
      streamId: STREAM_ID,
      view: { ...view, answers: [] },
    });
  });

  it('M3b: keeps neither the notes nor an accommodation nor a contact of a view (B-10, W0-19)', () => {
    const view = viewV3At(NOW);
    saveSession({
      sessionToken: SESSION_TOKEN,
      streamId: STREAM_ID,
      view: {
        ...view,
        scratch: 'a private note',
        accommodationFlags: { applied: true, cameraOff: true, micMonitoringOff: false },
        support: SUPPORT,
      },
    });
    const raw = sessionStorage.getItem(SESSION_KEY) ?? '';
    expect(raw).not.toMatch(/private note|cameraOff|accommodation|example\.test/);
    expect(loadSession()?.view).toEqual(view);
  });

  it('M3a A-12: stores its own fields only, so a buffer key beside them never gets there', () => {
    const view = viewAt(NOW);
    const answer = {
      sessionToken: SESSION_TOKEN,
      streamId: STREAM_ID,
      view,
      bufferKey: BUFFER_KEY,
    };
    saveSession(answer);
    const raw = sessionStorage.getItem(SESSION_KEY) ?? '';
    expect(raw).not.toContain(BUFFER_KEY);
    expect(Object.keys(JSON.parse(raw) as object)).toEqual(['sessionToken', 'streamId', 'view']);
  });

  it('W2-17: keeps the hash of the link beside them, through a new view, and only a real hash', () => {
    const session = { sessionToken: SESSION_TOKEN, streamId: STREAM_ID, view: viewAt(NOW) };
    const linkHash = 'a'.repeat(64);
    saveSession({ ...session, linkHash });
    expect(loadSession()?.linkHash).toBe(linkHash);
    updateSession(SESSION_TOKEN, viewAt(NOW, { streamId: STREAM_ID_2 }));
    expect(loadSession()).toMatchObject({ streamId: STREAM_ID_2, linkHash });
    saveSession({ ...session, linkHash: 'A' });
    expect(loadSession()).toEqual(session);
  });

  it('FX-7: keeps how many edits were lost beside them: adds up, survives a new view, goes when cleared', () => {
    const session = { sessionToken: SESSION_TOKEN, streamId: STREAM_ID, view: viewAt(NOW) };
    saveSession(session); // as stored before the count existed
    expect(loadSession()).toEqual(session);
    expect(lostOf(SESSION_TOKEN)).toBe(0);
    addLost(SESSION_TOKEN, 2);
    updateSession(SESSION_TOKEN, viewAt(NOW, { streamId: STREAM_ID_2 }));
    addLost(SESSION_TOKEN, 1);
    expect(loadSession()).toMatchObject({ streamId: STREAM_ID_2, lost: 3 });
    expect(lostOf(SESSION_TOKEN)).toBe(3);
    // Only the page of that session reads, adds or clears it.
    addLost('an.older.token', 5);
    clearLost('an.older.token');
    expect(lostOf('an.older.token')).toBe(0);
    expect(lostOf(SESSION_TOKEN)).toBe(3);
    clearLost(SESSION_TOKEN);
    expect(loadSession()).toEqual({ ...session, streamId: STREAM_ID_2, view: loadSession()?.view });
    clearSession();
    addLost(SESSION_TOKEN, 1);
    expect(loadSession()).toBeNull();
  });

  it('FX-7: a stored count that is no count is ignored, the session is not', () => {
    const session = { sessionToken: SESSION_TOKEN, streamId: STREAM_ID, view: viewAt(NOW) };
    for (const lost of [0, -1, 1.5, '2', 'words', null, {}]) {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ ...session, lost }));
      expect(loadSession(), String(lost)).toEqual(session);
    }
  });

  it('W2-17: a page updates or forgets only its own session, never one that replaced it', () => {
    const view = viewAt(NOW);
    saveSession({ sessionToken: SESSION_TOKEN, streamId: STREAM_ID, view });
    const kept = sessionStorage.getItem(SESSION_KEY);
    updateSession('an.older.token', viewAt(NOW, { streamId: STREAM_ID_2 }));
    clearSession('an.older.token');
    expect(sessionStorage.getItem(SESSION_KEY)).toBe(kept);
    clearSession(SESSION_TOKEN);
    expect(loadSession()).toBeNull();
    updateSession(SESSION_TOKEN, view);
    expect(loadSession()).toBeNull();
  });

  it('M3a W2-5: a suspended view is never read back as a session', () => {
    sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        sessionToken: SESSION_TOKEN,
        streamId: STREAM_ID,
        view: suspendedViewAt(NOW),
      }),
    );
    expect(loadSession()).toBeNull();
  });

  it('ignores a stored view that fits no contract', () => {
    const view = { ...viewV2At(NOW), v: 3 };
    sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ sessionToken: SESSION_TOKEN, streamId: STREAM_ID, view }),
    );
    expect(loadSession()).toBeNull();
  });
});

describe('when the open page was last seen (M3b W1-8, M3A-REV-21)', () => {
  const MIN = 60_000;
  let stop: () => void = () => undefined;
  const save = () =>
    saveSession({ sessionToken: SESSION_TOKEN, streamId: STREAM_ID, view: viewAt(NOW) });
  const page = (type: 'pagehide' | 'pageshow', persisted: boolean) =>
    globalThis.dispatchEvent(Object.assign(new Event(type), { persisted }));
  const hidden = (state: 'hidden' | 'visible') => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
    document.dispatchEvent(new Event('visibilitychange'));
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is a time and nothing else, there from the first save on and gone with the session', () => {
    save();
    expect(sessionStorage.getItem(SEEN_KEY)).toBe(String(NOW));
    expect(sessionStorage.getItem(SESSION_KEY)).not.toContain(String(NOW));
    clearSession();
    expect(sessionStorage.getItem(SEEN_KEY)).toBeNull();
  });

  it('an open page keeps it fresh for as long as it is open, whatever the network or the test does', () => {
    save();
    stop = watchSeen();
    vi.advanceTimersByTime(45 * MIN);
    expect(seenLately()).toBe(true);
    stop();
    vi.advanceTimersByTime(SEEN_LIMIT_MS);
    expect(seenLately()).toBe(true);
    vi.advanceTimersByTime(1_001);
    vi.advanceTimersByTime(10_000);
    expect(seenLately()).toBe(false);
  });

  it('a page without a session writes nothing', () => {
    stop = watchSeen();
    vi.advanceTimersByTime(MIN);
    hidden('hidden');
    page('pagehide', false);
    expect(sessionStorage.getItem(SEEN_KEY)).toBeNull();
  });

  it('a reload right after the device slept goes on: the page says so while it goes', () => {
    save();
    stop = watchSeen();
    vi.setSystemTime(NOW + 30 * MIN); // no timer ran
    expect(seenLately()).toBe(false);
    page('pagehide', false);
    expect(seenLately()).toBe(true);
  });

  it('is written when the page goes to the background, where timers are slow', () => {
    save();
    stop = watchSeen();
    vi.setSystemTime(NOW + 5_000);
    hidden('hidden');
    expect(sessionStorage.getItem(SEEN_KEY)).toBe(String(NOW + 5_000));
  });

  it('a page the browser keeps in memory is gone: neither its timer nor the reload it starts counts as seen', () => {
    save();
    stop = watchSeen();
    page('pagehide', true);
    expect(seenLately()).toBe(true);
    vi.advanceTimersByTime(10 * MIN);
    page('pageshow', true);
    addLost(SESSION_TOKEN, 1); // a late answer of the old page still writes the session
    expect(lostOf(SESSION_TOKEN)).toBe(1);
    page('pagehide', false);
    expect(seenLately()).toBe(false);
  });

  it.each([
    ['none', null],
    ['no number', 'soon'],
    ['empty', ''],
    ['one in the future', String(NOW + 1_000)],
    ['an old one', String(NOW - SEEN_LIMIT_MS - 1)],
  ])('%s counts as long ago', (_n, value) => {
    save();
    if (value === null) sessionStorage.removeItem(SEEN_KEY);
    else sessionStorage.setItem(SEEN_KEY, value);
    expect(seenLately()).toBe(false);
  });
});
