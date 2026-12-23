// The one encrypted buffer of the session this page runs (specs/m3a-session-authority.md A-12, §7): recovery, the
// outbox and the receipt all use the same one. It lives outside React state and is opened in effects and handlers only,
// so neither a buffer key nor a store ever reaches a render.
import type { BufferStatus, OpenBuffer, OpenBufferDeps, SessionBuffer } from './buffer/types';

export interface SessionBuffers {
  /** This session's buffer: the open one, or a new one (another session's is closed first). */
  open(sessionToken: string, sessionId: string): SessionBuffer;
  /** The open buffer's status, or null. With `subscribe`, a store for useSyncExternalStore. */
  status(): BufferStatus | null;
  subscribe(listener: () => void): () => void;
  /** Deletes the open session's store (a receipt, W2-12). */
  wipe(): Promise<void>;
  /** Deletes a session's store whether or not it is open here (a withdrawal, M3b §3.6); no other session's. */
  wipeSession(sessionId: string): Promise<void>;
  /** Stops storing and keeps the store (superseded, suspended, an error, the page is gone). */
  close(): void;
}

export const createSessionBuffers = (
  openBuffer: OpenBuffer,
  api: OpenBufferDeps['api'],
): SessionBuffers => {
  let current: { sessionToken: string; buffer: SessionBuffer; off: () => void } | null = null;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of [...listeners]) listener();
  };
  /** Lets go of the open buffer and returns it. */
  const release = (): SessionBuffer | null => {
    const was = current;
    current = null;
    was?.off();
    if (was !== null) changed();
    return was?.buffer ?? null;
  };
  return {
    open(sessionToken, sessionId) {
      if (current?.sessionToken === sessionToken && current.buffer.sessionId === sessionId) {
        return current.buffer;
      }
      release()?.close();
      const buffer = openBuffer({ api, sessionToken, sessionId });
      current = { sessionToken, buffer, off: buffer.onStatus(changed) };
      changed();
      return buffer;
    },
    status: () => current?.buffer.status() ?? null,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async wipe() {
      await release()?.wipe();
    },
    async wipeSession(sessionId) {
      if (current?.buffer.sessionId === sessionId) await release()?.wipe();
      // Without a token: it asks for no key, and deleting needs none.
      else await openBuffer({ api, sessionToken: '', sessionId }).wipe();
    },
    close() {
      release()?.close();
    },
  };
};
