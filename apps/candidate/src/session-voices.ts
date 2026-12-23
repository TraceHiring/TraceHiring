// The recordings of the session this page runs (specs/m3b-candidate-experience.md B-20, B-21), as session-buffers.ts is for its
// events: outside React state, so a reload, the test and the receipt use the same one and no key reaches a render. The code
// behind it loads only for a session that can have voice answers.
import type { OpenVoice, OpenVoiceDeps, SessionVoice, VoiceUpload } from './voice/types';

/** The place of a recording in the test. */
type Place = readonly [position: number, attempt: number];

export interface VoiceSession extends Omit<OpenVoiceDeps, 'api'> {
  /**
   * Recordings of this device whose start the edge did not take. Kept until they can be told, and told before anybody gets the
   * recordings, however late that is: nothing of them may leave the device (rule 8).
   */
  notBegun?: readonly Place[];
}

export interface SessionVoices {
  /**
   * This session's recordings: the open ones, or new ones (another session's are closed first). Null: closed meanwhile, or their
   * code could not be loaded.
   */
  open(session: VoiceSession): Promise<SessionVoice | null>;
  /** With `subscribe`, a store for useSyncExternalStore. */
  upload(): VoiceUpload;
  subscribe(listener: () => void): () => void;
  /** Deletes the open session's recordings (a withdrawal). */
  wipe(): Promise<void>;
  /** Stops sending and keeps them. */
  close(): void;
}

const NONE: VoiceUpload = { kind: 'none' };

export const createSessionVoices = (
  openVoice: OpenVoice,
  api: OpenVoiceDeps['api'],
): SessionVoices => {
  let current: {
    sessionId: string;
    sessionToken: string;
    voice: Promise<SessionVoice>;
    off?: () => void;
  } | null = null;
  /** By session. */
  const notBegun = new Map<string, readonly Place[]>();
  let upload: VoiceUpload = NONE;
  const listeners = new Set<() => void>();
  const changed = (next: VoiceUpload) => {
    upload = next;
    for (const listener of [...listeners]) listener();
  };
  /** Lets go of what is open, also when it is still loading, and says what to do with it. */
  const release = async (last: (voice: SessionVoice) => unknown): Promise<void> => {
    const was = current;
    current = null;
    if (was === null) return;
    was.off?.();
    changed(NONE);
    try {
      await last(await was.voice);
    } catch {
      // It never opened: nothing of it is running, and the purge takes what is stored.
    }
  };
  return {
    async open(session) {
      const { notBegun: places = [], ...given } = session;
      const { sessionId, sessionToken } = given;
      notBegun.set(sessionId, [...(notBegun.get(sessionId) ?? []), ...places]);
      if (current?.sessionId !== sessionId || current.sessionToken !== sessionToken) {
        void release((voice) => voice.close());
        current = { sessionId, sessionToken, voice: openVoice({ api, ...given }) };
      }
      const mine = current;
      let voice: SessionVoice;
      try {
        voice = await mine.voice;
      } catch {
        if (current === mine) current = null;
        return null;
      }
      if (current !== mine) return null;
      for (const place of notBegun.get(sessionId) ?? []) voice.takes.startRefused(...place);
      notBegun.delete(sessionId);
      if (mine.off === undefined) {
        mine.off = voice.onUpload(changed);
        changed(voice.upload());
      }
      return voice;
    },
    upload: () => upload,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    wipe: () => release((voice) => voice.wipe()),
    close: () => void release((voice) => voice.close()),
  };
};
