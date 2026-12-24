// AT-M3b-09, B-14: what this device keeps outlives the longest session there can be, and nothing longer. The sweep of the events
// is in buffer.test.ts; the recordings (B-21) are here.
import 'fake-indexeddb/auto';
import { CONNECTIVITY_POLICY_V1 } from '@trace/shared/connectivity-policy';
import { VOICE_POLICY_V1 } from '@trace/shared/voice-policy';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteStaleVoice, deleteVoiceOf } from '../voice/purge';
import { createVoiceStore } from '../voice/store';
import { AHEAD_MS, STALE_AFTER_MS } from './stale';

/** `SESSION_TTL_CAP_SECONDS` of both token verifiers: a 120-minute test with +100 % time and its hour of slack. */
const TOKEN_CAP_SECONDS = 18_000;

it('a store is stale only after the longest token, the whole credit and the settle window, and within 6 h', () => {
  const longest =
    TOKEN_CAP_SECONDS +
    CONNECTIVITY_POLICY_V1.creditMaxSeconds +
    VOICE_POLICY_V1.voiceUploadGraceSeconds;
  expect(STALE_AFTER_MS).toBeGreaterThanOrEqual(longest * 1000);
  expect(STALE_AFTER_MS).toBe(6 * 60 * 60_000);
});

describe('the recordings', () => {
  const NOW = Date.parse('2026-12-23T10:00:00.000Z');
  const place = { sectionId: 's', position: 3, attempt: 1 } as const;
  const piece = () => ({ iv: new Uint8Array(12), data: new ArrayBuffer(8) });
  /** Stores one piece of a session as if it were `at`. */
  const keepAt = async (at: number, sessionId: string, chunk = 0) => {
    vi.setSystemTime(at);
    await createVoiceStore().put(sessionId, place, chunk, piece());
    vi.setSystemTime(NOW);
  };
  const left = async (...sessions: string[]) => {
    const kept: string[] = [];
    for (const id of sessions) {
      const takes = await createVoiceStore().list(id);
      if (takes?.some((t) => t.chunks.length > 0)) kept.push(id);
    }
    return kept;
  };

  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory();
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  });
  afterEach(() => void vi.useRealTimers());

  it('go with the first visit after 6 h without a new piece, and those stamped by a wrong clock', async () => {
    await keepAt(NOW - STALE_AFTER_MS - 1, 'old');
    await keepAt(NOW - STALE_AFTER_MS, 'just');
    await keepAt(NOW - STALE_AFTER_MS - 1, 'grown');
    await keepAt(NOW - 60_000, 'grown', 1);
    await keepAt(NOW + AHEAD_MS + 1, 'ahead');
    await keepAt(NOW + AHEAD_MS, 'nearly');
    await deleteStaleVoice(null);
    const all = ['old', 'just', 'grown', 'ahead', 'nearly'];
    expect(await left(...all)).toEqual(['just', 'grown', 'nearly']);
  });

  // M3B-REV-21: a clock that was fast and is set right during a test.
  it('of the session of this tab stay whatever their stamp is ahead, and go after 6 h like any other', async () => {
    await keepAt(NOW + 60 * 60_000, 'mine');
    await keepAt(NOW + 60 * 60_000, 'theirs');
    await deleteStaleVoice('mine');
    expect(await left('mine', 'theirs')).toEqual(['mine']);
    await keepAt(NOW - STALE_AFTER_MS - 1, 'old');
    await deleteStaleVoice('old');
    expect(await left('old')).toEqual([]);
  });

  it('of one session go when its candidate withdrew, also when nothing is open', async () => {
    await keepAt(NOW, 'mine');
    await keepAt(NOW, 'theirs');
    await deleteVoiceOf('mine');
    expect(await left('mine', 'theirs')).toEqual(['theirs']);
  });

  it('a browser without storage: nothing to do, and nothing thrown', async () => {
    globalThis.indexedDB = undefined as unknown as IDBFactory;
    await expect(deleteStaleVoice(null)).resolves.toBeUndefined();
    await expect(deleteVoiceOf('mine')).resolves.toBeUndefined();
  });
});
