// The recordings of the session this page runs (specs/m3b-candidate-experience.md B-20, B-21), as session-buffers.ts is for its
// events: outside React state, so a reload, the test and the receipt use the same one and no key reaches a render. The code
// behind it loads only for a session that can have voice answers, and may come late: what has to be told to the recordings
// waits here until then.
import type { VoiceView } from '@trace/shared/contracts/candidate';
import type { OpenVoice, OpenVoiceDeps, SessionVoice, VoiceUpload } from './voice/types';

/** The place of a recording in the test. */
type Place = readonly [position: number, attempt: number];

export interface VoiceSession extends Omit<OpenVoiceDeps, 'api'> {
  /**
   * Recordings of this device whose start the edge did not take. Told before anything else and before anybody gets the
   * recordings, however late that is: nothing of them may leave the device (rule 8).
   */
  notBegun?: readonly Place[];
  /** The edge's list as the caller has it, the oldest there is on this page: `known` brings the newer ones. */
  known?: readonly VoiceView[] | undefined;
}

export interface SessionVoices {
  /**
   * This session's recordings: the open ones, or new ones (another session's are closed first). Null: closed meanwhile, wiped, or
   * their code could not be loaded.
   */
  open(session: VoiceSession): Promise<SessionVoice | null>;
  /**
   * The same, and once more when their code is there at last. Null: they were closed or wiped before that; then nothing opens them
   * for this call any more.
   */
  openAtLast(session: VoiceSession): Promise<SessionVoice | null>;
  /** The edge's newest list of a session's attempts, also while its recordings are not open. */
  known(sessionId: string, attempts: readonly VoiceView[]): void;
  /** The edge did not take the start of this recording; also while they are not open (rule 8). */
  startRefused(sessionId: string, position: number, attempt: number): void;
  /** With `subscribe`, a store for useSyncExternalStore. Its listeners hear, too, that recordings were opened. */
  upload(): VoiceUpload;
  subscribe(listener: () => void): () => void;
  /** Deletes the open recordings (a withdrawal). Neither theirs nor this session's are ever opened again. */
  wipe(sessionId: string | null): Promise<void>;
  /** Stops sending and keeps them. */
  close(): void;
}

const NONE: VoiceUpload = { kind: 'none' };

export const createSessionVoices = (
  openVoice: OpenVoice,
  api: OpenVoiceDeps['api'],
  /** Loads the code again and again until it is there (true) or `mayRun` says no. */
  codeIsThere: (mayRun: () => boolean) => Promise<boolean> = async () => false,
): SessionVoices => {
  let current: {
    sessionId: string;
    sessionToken: string;
    voice: Promise<SessionVoice>;
    opened?: SessionVoice;
    off?: () => void;
  } | null = null;
  /** What the recordings of a session are told as soon as they are open. */
  const waiting = new Map<string, { notBegun: readonly Place[]; known?: readonly VoiceView[] }>();
  const wiped = new Set<string>();
  /** Grows whenever somebody closes or wipes: whoever waited for the code until then no longer needs it. */
  let ends = 0;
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
  const tell = (sessionId: string, voice: SessionVoice) => {
    const { notBegun = [], known } = waiting.get(sessionId) ?? {};
    waiting.delete(sessionId);
    for (const place of notBegun) voice.takes.startRefused(...place);
    if (known !== undefined) voice.takes.known(known);
  };

  const open: SessionVoices['open'] = async ({ notBegun = [], known, ...given }) => {
    const { sessionId, sessionToken } = given;
    if (wiped.has(sessionId)) return null;
    const waits = waiting.get(sessionId);
    const list = known ?? waits?.known;
    if (notBegun.length > 0 || known !== undefined)
      waiting.set(sessionId, {
        notBegun: [...(waits?.notBegun ?? []), ...notBegun],
        ...(list === undefined ? {} : { known: list }),
      });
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
    tell(sessionId, voice);
    if (mine.off === undefined) {
      mine.opened = voice;
      mine.off = voice.onUpload(changed);
      changed(voice.upload());
    }
    return voice;
  };

  return {
    open,
    async openAtLast(session) {
      const { sessionId } = session;
      const before = ends;
      const isWanted = () => ends === before && !wiped.has(sessionId);
      const voice = await open(session);
      if (voice !== null || !isWanted() || !(await codeIsThere(isWanted)) || !isWanted())
        return voice;
      // What it was told the first time still waits, or something newer does.
      return open({ ...session, notBegun: [], known: undefined });
    },
    known(sessionId, attempts) {
      if (current?.sessionId === sessionId && current.opened !== undefined)
        return current.opened.takes.known(attempts);
      const { notBegun = [] } = waiting.get(sessionId) ?? {};
      waiting.set(sessionId, { notBegun, known: attempts });
    },
    startRefused(sessionId, ...place) {
      if (current?.sessionId === sessionId && current.opened !== undefined)
        return current.opened.takes.startRefused(...place);
      const { notBegun = [], ...rest } = waiting.get(sessionId) ?? {};
      waiting.set(sessionId, { ...rest, notBegun: [...notBegun, place] });
    },
    upload: () => upload,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    wipe(sessionId) {
      ends += 1;
      for (const id of [sessionId, current?.sessionId]) if (id != null) wiped.add(id);
      return release((voice) => voice.wipe());
    },
    close() {
      ends += 1;
      void release((voice) => voice.close());
    },
  };
};
