// @vitest-environment happy-dom
// The reload snapshot (specs/d1-demo-slice.md §4.7, SEC-2; M1 R5-9): v1 and v2 views are both kept, always without
// their answers, and a stored value that fits neither is ignored.
import { afterEach, describe, expect, it } from 'vitest';
import {
  BUFFER_KEY,
  SESSION_TOKEN,
  STREAM_ID,
  STREAM_ID_2,
  suspendedViewAt,
  viewAt,
  viewV2At,
} from './fixtures.test-helpers';
import {
  addLost,
  clearLost,
  clearSession,
  loadSession,
  lostOf,
  saveSession,
  SESSION_KEY,
  updateSession,
} from './session-store';

const NOW = Date.parse('2026-10-19T10:00:00.000Z');

afterEach(() => clearSession());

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
